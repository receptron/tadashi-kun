import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, chmod, lstat, open, rename, rm, writeFile } from "node:fs/promises";
import { besidePath } from "./besidePath.js";

type FileInfo = { mode: number; nlink: number; uid: number; gid: number; isFile: () => boolean };

type OpenedFile = { write: (text: string) => Promise<void>; close: () => Promise<void> };

export type FileOps = {
  lstat: (file: string) => Promise<FileInfo>;
  writable: (file: string) => Promise<boolean>;
  createExclusive: (file: string, mode: number) => Promise<OpenedFile>;
  writeInPlace: (file: string, text: string) => Promise<void>;
  chmod: (file: string, mode: number) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  rm: (file: string, options: { force: boolean }) => Promise<void>;
  uniqueName: () => string;
};

// No longer than the shortest answers file name (x.tadashi.json), so a folder deep enough to hold
// the answers file can hold the temp file beside it.
const UNIQUE_CHARS = 12;
const NAME_ATTEMPTS = 5;
const PERMISSION_BITS = 0o777;
// What writeFile gives a new file; the user's umask narrows it, as it did before.
const DEFAULT_MODE = 0o666;
const PRIVATE_MODE = 0o600;
// Only these mean "this folder or file may not be swapped"; anything else (a full disk, an I/O
// error) is a real failure, and writing in place then could destroy the last good save.
const REFUSED = new Set(["EACCES", "EPERM", "EROFS"]);

const codeOf = (error: unknown): unknown =>
  error instanceof Error && "code" in error ? error.code : undefined;

const isRefused = (error: unknown): boolean => {
  const code = codeOf(error);
  return typeof code === "string" && REFUSED.has(code);
};

// Only a refusal means "not writable"; any other error is a real failure and is passed on.
const isWritable = async (file: string): Promise<boolean> => {
  try {
    await access(file, constants.W_OK);
    return true;
  } catch (error) {
    if (isRefused(error)) return false;
    throw error;
  }
};

const createExclusive = async (file: string, mode: number): Promise<OpenedFile> => {
  const handle = await open(file, "wx", mode);
  return { write: (text) => handle.writeFile(text, "utf8"), close: () => handle.close() };
};

export const nodeFileOps: FileOps = {
  lstat,
  writable: isWritable,
  createExclusive,
  writeInPlace: (file, text) => writeFile(file, text, "utf8"),
  chmod,
  rename,
  rm,
  uniqueName: () => `.${randomUUID().replaceAll("-", "").slice(0, UNIQUE_CHARS)}`,
};

// Only a plain writable file with one name, or no file yet, may be swapped; a link, a read-only
// file or a second name is written in place as before, so every name still sees the same file.
const existingInfo = async (file: string, ops: FileOps): Promise<FileInfo | null> => {
  try {
    return await ops.lstat(file);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
};

const swappable = async (file: string, ops: FileOps): Promise<FileInfo | null | false> => {
  const info = await existingInfo(file, ops);
  if (info === null) return null;
  return info.isFile() && info.nlink === 1 && (await ops.writable(file)) ? info : false;
};

// Created exclusively under a fresh name, so no file that was already there is ever touched.
// null when the folder refuses a new file; the caller then writes in place, as before.
const openBeside = async (
  file: string,
  mode: number,
  ops: FileOps,
  attempt = 1,
): Promise<{ partial: string; opened: OpenedFile } | null> => {
  const partial = besidePath(file, ops.uniqueName());
  try {
    return { partial, opened: await ops.createExclusive(partial, mode) };
  } catch (error) {
    if (isRefused(error)) return null;
    if (codeOf(error) !== "EEXIST" || attempt >= NAME_ATTEMPTS) throw error;
    return openBeside(file, mode, ops, attempt + 1);
  }
};

const writeAll = async (opened: OpenedFile, text: string): Promise<void> => {
  try {
    await opened.write(text);
  } finally {
    await opened.close();
  }
};

// Asked last, just before the rename, so a check made then is as late as it can be.
type Ready = () => Promise<boolean>;
const alwaysReady: Ready = async () => true;

const sameOwner = (a: FileInfo, b: FileInfo): boolean => a.uid === b.uid && a.gid === b.gid;

// The new file gets this process's owner and the folder's group, which may not be the old file's;
// then the same permission bits would let different people read it, so it is written in place.
// A file that may be written but not replaced (deletion denied) is written in place too.
const finishSwap = async (
  partial: string,
  destination: string,
  existing: FileInfo | null,
  ops: FileOps,
  ready: Ready,
): Promise<boolean> => {
  if (existing !== null) {
    if (!sameOwner(await ops.lstat(partial), existing)) return false;
    await ops.chmod(partial, existing.mode & PERMISSION_BITS);
  }
  if (!(await ready())) return false;
  try {
    await ops.rename(partial, destination);
    return true;
  } catch (error) {
    if (existing !== null && isRefused(error)) return false;
    throw error;
  }
};

const swapIn = async (
  file: string,
  text: string,
  existing: FileInfo | null,
  ops: FileOps,
  ready: Ready = alwaysReady,
): Promise<boolean> => {
  const beside = await openBeside(file, existing === null ? DEFAULT_MODE : PRIVATE_MODE, ops);
  if (beside === null) return false;
  try {
    await writeAll(beside.opened, text);
    const swapped = await finishSwap(beside.partial, file, existing, ops, ready);
    if (!swapped) await ops.rm(beside.partial, { force: true });
    return swapped;
  } catch (error) {
    await ops.rm(beside.partial, { force: true });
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
  await ops.writeInPlace(file, text);
};

// The same owner and permission bits as when the swap began, so a chmod or chown made while the
// new text was written is not undone by the rename.
const stillSwappable = async (file: string, existing: FileInfo, ops: FileOps): Promise<boolean> => {
  const now = await swappable(file, ops);
  return (
    now !== false &&
    now !== null &&
    sameOwner(now, existing) &&
    (now.mode & PERMISSION_BITS) === (existing.mode & PERMISSION_BITS)
  );
};

// For an addition to a save that is already there: only ever swapped in whole, never written in
// place, so a failure leaves the previous save exactly as it was. false when it was not swapped.
// stillWanted is asked again just before the rename; a change between that and the rename itself
// can still be overwritten, as nothing here can lock the file.
export const replaceFileBySwap = async (
  file: string,
  text: string,
  stillWanted: () => Promise<boolean>,
  ops: FileOps = nodeFileOps,
): Promise<boolean> => {
  const existing = await swappable(file, ops);
  if (existing === false || existing === null) return false;
  return swapIn(
    file,
    text,
    existing,
    ops,
    async () => (await stillSwappable(file, existing, ops)) && (await stillWanted()),
  );
};
