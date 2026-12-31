export const CLANG_VERSION: string;
export const SMALL: RegExp;
export function compileSource(text: string, name: string, extra?: string[]): Buffer;
export function buildBlobs(
  packageDir: string,
  blobs: Record<string, [string[], string, string[]?]>,
): Promise<void>;
