import path from "node:path";

/** A command typed wrong: its message is shown alone, with no stack. */
export class Usage extends Error {}

/** `parseArgs`' complaint about an option, as a `Usage`. */
export function badOption(error: unknown): Usage {
  return new Usage(`${(error as Error).message.split(". ")[0]!.replace(/\.$/, "")}.`);
}

/** A path as typed, though pnpm runs this from the package's folder. */
export const typed = (file: string) => path.resolve(process.env.INIT_CWD ?? ".", file);
