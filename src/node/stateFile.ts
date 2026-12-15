import { constants } from "node:fs";
import { access, chmod, lstat, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export type FileOps = {
  lstat: (file: string) => Promise<{ mode: number; nlink: number; isFile: () => boolean }>;
  writable: (file: string) => Promise<boolean>;
  realpath: (file: string) => Promise<string>;
  writeFile: (file: string, text: string, options: { flag: string; mode: number }) => Promise<void>;
  chmod: (file: string, mode: number) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  rm: (file: string, options: { force: boolean }) => Promise<void>;
};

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
};

const PERMISSION_BITS = 0o777;
// What writeFile gives a new file; the user's umask narrows it, as it did before.
const DEFAULT_MODE = 0o666;

const isMissing = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

type Approach = { swap: false } | { swap: true; mode: number | null };

// Swapping is kept to the one shape where it changes nothing but safety: no file yet, or a plain
// writable file with a single name. A link, a read-only file or a second name is written in place,
// exactly as before, so its permissions and every name still see the same file.
const approachFor = async (file: string, ops: FileOps): Promise<Approach> => {
  try {
    const info = await ops.lstat(file);
    const plain = info.isFile() && info.nlink === 1 && (await ops.writable(file));
    return plain ? { swap: true, mode: info.mode & PERMISSION_BITS } : { swap: false };
  } catch (error) {
    if (isMissing(error)) return { swap: true, mode: null };
    throw error;
  }
};

const swapIn = async (
  file: string,
  text: string,
  mode: number | null,
  ops: FileOps,
): Promise<void> => {
  // The real folder, so the temp file and the file it replaces are always side by side.
  const directory = await ops.realpath(path.dirname(file));
  const destination = path.join(directory, path.basename(file));
  const partial = path.join(directory, `.tadashi-${process.pid}.tmp`);
  // A temp file left by a stopped run with the same process id would block the exclusive create.
  await ops.rm(partial, { force: true });
  try {
    await ops.writeFile(partial, text, { flag: "wx", mode: mode ?? DEFAULT_MODE });
    if (mode !== null) await ops.chmod(partial, mode);
    await ops.rename(partial, destination);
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
  const approach = await approachFor(file, ops);
  if (!approach.swap) return ops.writeFile(file, text, { flag: "w", mode: DEFAULT_MODE });
  return swapIn(file, text, approach.mode, ops);
};
