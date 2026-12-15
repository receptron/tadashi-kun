import { chmod, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export type FileOps = {
  realpath: (file: string) => Promise<string>;
  stat: (file: string) => Promise<{ mode: number }>;
  writeFile: (file: string, text: string, options: { flag: string; mode: number }) => Promise<void>;
  chmod: (file: string, mode: number) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  rm: (file: string, options: { force: boolean }) => Promise<void>;
};

export const nodeFileOps: FileOps = {
  realpath,
  stat,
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

// A link is followed, so the file it points at is the one replaced and the link stays a link.
const destinationOf = async (file: string, ops: FileOps): Promise<string> => {
  try {
    return await ops.realpath(file);
  } catch (error) {
    if (isMissing(error)) return file;
    throw error;
  }
};

const modeOf = async (file: string, ops: FileOps): Promise<number | null> => {
  try {
    return (await ops.stat(file)).mode & PERMISSION_BITS;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
};

// Written beside the file and renamed over it, so a stop mid-write (Ctrl+C after an answer)
// leaves the previous complete file instead of a cut-off one that can no longer be read.
export const replaceFile = async (
  file: string,
  text: string,
  ops: FileOps = nodeFileOps,
): Promise<void> => {
  const destination = await destinationOf(file, ops);
  const existingMode = await modeOf(destination, ops);
  const partial = path.join(
    path.dirname(destination),
    `.${path.basename(destination)}.${process.pid}.tmp`,
  );
  // A temp file left by a stopped run with the same process id would block the exclusive create.
  await ops.rm(partial, { force: true });
  try {
    // Created no wider than the file it replaces, then given exactly that file's permissions.
    await ops.writeFile(partial, text, { flag: "wx", mode: existingMode ?? DEFAULT_MODE });
    if (existingMode !== null) await ops.chmod(partial, existingMode);
    await ops.rename(partial, destination);
  } catch (error) {
    await ops.rm(partial, { force: true });
    throw error;
  }
};
