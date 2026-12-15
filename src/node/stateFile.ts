import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, chmod, lstat, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

type FileInfo = { mode: number; nlink: number; uid: number; gid: number; isFile: () => boolean };

export type FileOps = {
  lstat: (file: string) => Promise<FileInfo>;
  writable: (file: string) => Promise<boolean>;
  realpath: (file: string) => Promise<string>;
  writeFile: (file: string, text: string, options: { flag: string; mode: number }) => Promise<void>;
  chmod: (file: string, mode: number) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  rm: (file: string, options: { force: boolean }) => Promise<void>;
  uniqueName: () => string;
};

const UNIQUE_CHARS = 12;
const NAME_ATTEMPTS = 5;
const PERMISSION_BITS = 0o777;
// What writeFile gives a new file; the user's umask narrows it, as it did before.
const DEFAULT_MODE = 0o666;
const PRIVATE_MODE = 0o600;

const isWritable = async (file: string): Promise<boolean> => {
  try {
    await access(file, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

export const nodeFileOps: FileOps = {
  lstat,
  writable: isWritable,
  realpath,
  writeFile: (file, text, options) => writeFile(file, text, { ...options, encoding: "utf8" }),
  chmod,
  rename,
  rm,
  uniqueName: () => `.tadashi-${randomUUID().slice(0, UNIQUE_CHARS)}.tmp`,
};

const codeOf = (error: unknown): unknown =>
  error instanceof Error && "code" in error ? error.code : undefined;

const writeInPlace = (file: string, text: string, ops: FileOps): Promise<void> =>
  ops.writeFile(file, text, { flag: "w", mode: DEFAULT_MODE });

// Only a plain writable file with one name, or no file yet, may be swapped; a link, a read-only
// file or a second name is written in place as before, so every name still sees the same file.
const swappable = async (file: string, ops: FileOps): Promise<FileInfo | null | false> => {
  try {
    const info = await ops.lstat(file);
    return info.isFile() && info.nlink === 1 && (await ops.writable(file)) ? info : false;
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
};

// Created exclusively under a fresh name, so no file that was already there is ever touched.
// null when the folder will not take a new file; the caller then writes in place.
const createBeside = async (
  directory: string,
  text: string,
  mode: number,
  ops: FileOps,
  attempt = 1,
): Promise<string | null> => {
  const partial = path.join(directory, ops.uniqueName());
  try {
    await ops.writeFile(partial, text, { flag: "wx", mode });
    return partial;
  } catch (error) {
    if (codeOf(error) !== "EEXIST") return null;
    if (attempt >= NAME_ATTEMPTS) throw error;
    return createBeside(directory, text, mode, ops, attempt + 1);
  }
};

const sameOwner = (a: FileInfo, b: FileInfo): boolean => a.uid === b.uid && a.gid === b.gid;

// The new file gets this process's owner and the folder's group, which may not be the old file's;
// then the same permission bits would let different people read it, so it is written in place.
const finishSwap = async (
  partial: string,
  destination: string,
  existing: FileInfo | null,
  ops: FileOps,
): Promise<boolean> => {
  if (existing !== null) {
    if (!sameOwner(await ops.lstat(partial), existing)) return false;
    await ops.chmod(partial, existing.mode & PERMISSION_BITS);
  }
  await ops.rename(partial, destination);
  return true;
};

const swapIn = async (
  file: string,
  text: string,
  existing: FileInfo | null,
  ops: FileOps,
): Promise<boolean> => {
  // The real folder, so the temp file and the file it replaces are always side by side.
  const directory = await ops.realpath(path.dirname(file));
  const mode = existing === null ? DEFAULT_MODE : PRIVATE_MODE;
  const partial = await createBeside(directory, text, mode, ops);
  if (partial === null) return false;
  const destination = path.join(directory, path.basename(file));
  try {
    const swapped = await finishSwap(partial, destination, existing, ops);
    if (!swapped) await ops.rm(partial, { force: true });
    return swapped;
  } catch (error) {
    await ops.rm(partial, { force: true });
    throw error;
  }
};

// A plain file is written beside itself and renamed over, so a stop mid-write (Ctrl+C after an
// answer) leaves the previous complete file instead of a cut-off one that can no longer be read.
export const replaceFile = async (
  file: string,
  text: string,
  ops: FileOps = nodeFileOps,
): Promise<void> => {
  const existing = await swappable(file, ops);
  if (existing !== false && (await swapIn(file, text, existing, ops))) return;
  await writeInPlace(file, text, ops);
};
