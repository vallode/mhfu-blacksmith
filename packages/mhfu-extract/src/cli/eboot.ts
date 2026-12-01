/**
 * `unpack`'s EBOOT.BIN decryption, which tries, in order:
 *
 *   1. `--eboot <path>` — a pre-decrypted dump the caller supplies (e.g.
 *      from PPSSPP's Debug -> Dump Decrypted EBOOT.BIN).
 *   2. The shared in-process decryption (container/eboot.ts), which also
 *      passes an already-decrypted ELF through.
 *   3. An external `pspdecrypt` binary on PATH (GPL-3.0,
 *      https://github.com/John-K/pspdecrypt) — validated against real JP
 *      and EU EBOOTs, see README — for a module prx.ts can't open.
 */
import { execFile } from "node:child_process";
import { access, constants, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { promisify } from "node:util";
import { assertElf, decryptEboot, EbootDecryptionError } from "../container/eboot.js";

const execFileAsync = promisify(execFile);

export interface UnpackEbootOptions {
  /** Path to an already-decrypted EBOOT dump. Skips decryption entirely. */
  overridePath?: string;
  /** Name or path of the pspdecrypt binary. Defaults to "pspdecrypt" (resolved via PATH). */
  pspdecryptBin?: string;
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return typeof err === "object" && err !== null && "code" in err;
}

export async function unpackEboot(raw: Buffer, options: UnpackEbootOptions = {}): Promise<Buffer> {
  if (options.overridePath) {
    const buf = await readFile(options.overridePath);
    assertElf(buf, `--eboot override at ${options.overridePath}`);
    return buf;
  }
  try {
    return await decryptEboot(raw);
  } catch (err) {
    // Unrecognized magic won't decrypt any other way either.
    if (err instanceof EbootDecryptionError && /unrecognized magic/.test(err.message)) throw err;
  }
  return decryptViaPspdecrypt(raw, options.pspdecryptBin ?? "pspdecrypt");
}

function isBareCommandName(bin: string): boolean {
  if (bin.includes("/")) return false;
  if (process.platform === "win32" && (bin.includes("\\") || bin.includes(":"))) return false;
  return true;
}

/**
 * Resolve a bare command name across PATH on POSIX before spawning.
 *
 * `posix_spawnp` / `execvp` returns EPERM (e.g. macOS Seatbelt sandbox) or
 * EACCES instead of ENOENT when any PATH directory is unreadable — and on
 * macOS Seatbelt aborts the PATH scan on EPERM before checking later entries.
 * Probing each PATH directory directly skips unreadable directories while still
 * preserving existing non-executable matches so they fail with EACCES instead
 * of being misreported as missing.
 */
async function resolveExecutable(
  bin: string,
  envPath: string | undefined = process.env.PATH,
): Promise<string | null> {
  if (!bin) return null;
  if (!isBareCommandName(bin) || process.platform === "win32" || envPath === undefined) {
    return bin;
  }
  let firstNonExecutable: string | null = null;
  for (const dir of envPath.split(delimiter)) {
    const candidate = resolve(dir || ".", bin);
    let info;
    try {
      info = await stat(candidate);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;
    if ((info.mode & 0o111) !== 0) {
      try {
        await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        // Exists as a file, but isn't executable by the current user.
      }
    }
    firstNonExecutable ??= candidate;
  }
  return firstNonExecutable;
}

function notFoundError(bin: string): EbootDecryptionError {
  return new EbootDecryptionError(
    `EBOOT.BIN is KIRK-encrypted and no decryption path succeeded: "${bin}" was not found on PATH.\n` +
      `Either build pspdecrypt (GPL-3.0, https://github.com/John-K/pspdecrypt) and put it on PATH, or pass ` +
      `--eboot <path> pointing at a pre-decrypted dump (e.g. via PPSSPP's Debug -> Dump Decrypted EBOOT.BIN). See README.`,
  );
}

async function decryptViaPspdecrypt(raw: Buffer, bin: string): Promise<Buffer> {
  const executable = await resolveExecutable(bin);
  if (executable === null) {
    throw notFoundError(bin);
  }
  const dir = await mkdtemp(join(tmpdir(), "mhfu-extract-eboot-"));
  const inPath = join(dir, "EBOOT.BIN");
  const outPath = join(dir, "EBOOT.dec");
  try {
    await writeFile(inPath, raw);
    try {
      await execFileAsync(executable, ["-o", outPath, inPath]);
    } catch (err) {
      if (isErrnoException(err) && err.code === "ENOENT") {
        throw notFoundError(bin);
      }
      throw err;
    }
    const decrypted = await readFile(outPath);
    assertElf(decrypted, `${bin} output`);
    return decrypted;
  } catch (err) {
    if (err instanceof EbootDecryptionError) throw err;
    throw new EbootDecryptionError(
      `"${bin}" failed to decrypt EBOOT.BIN: ${err instanceof Error ? err.message : err}`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
