/** Text files the build embeds (esbuild's text loader). */
declare module "*.csv" {
  const text: string;
  export default text;
}

/** Synchronous file reads, available in workers. */
declare class FileReaderSync {
  readAsArrayBuffer(blob: Blob): ArrayBuffer;
}

/** The commit the build was made from (build.mjs), sent with analytics events. */
declare const BUILD_ID: string;
