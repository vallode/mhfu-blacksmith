/**
 * Faster loading (`boot.fastLoads`): DATA.BIN is written without its
 * cipher, and the game is patched to read it so, as FUComplete's disc does.
 *
 * What the game does (EU and US share these addresses; JP's are in
 * `PLAIN_DATA_SITES`; found on all three EBOOTs and FUComplete's):
 *
 * - The loader (its object is `*0x089CC434`) reads DATA.BIN 128 KB at a time
 *   on one thread, and a second thread takes each chunk off the cipher
 *   (0x0884E998 → `jal 0x0884EA1C` at 0x0884E9F8) before the next read
 *   starts. It does so only when the request's "encrypted" byte is set,
 *   copied from the loader's (`loader + 0x30000 - 0x434`, set to 1 at
 *   0x0884DB70 as the loader starts).
 * - The same byte turns on a check: 5% of requests (0x0884EFA4, a random
 *   number mod 100 under 5) SHA-1 the file once it's off the cipher and
 *   compare it with a table of each file's hash in the EBOOT (0x08979804,
 *   20 bytes a file). A file that doesn't match sends the loader back to
 *   the disc (state 7) and is read again. Files Whetstone edits never
 *   match, so it already costs a re-read now and then.
 * - Three calls take bytes off the cipher whatever the byte says: the
 *   table of contents and the table after it as the loader starts
 *   (0x0884D964, 0x0884D9B4), and a synchronous read (0x0884EEC8).
 * - With a data install, the loader reads files from
 *   `ms0:/PSP/SAVEDATA/ULES01213DAT/%08d` instead of the disc, when the
 *   byte at `*0x089CC438 + 0x70000 - 0x5222` (read at 0x0884DEE4) says it's
 *   there. Those files are copies of the original disc's, so a disc stored
 *   plain can't use them.
 *
 * The patch clears the "encrypted" byte (`sb $zero`), which skips the
 * chunks' cipher and the hash check; NOPs the three other calls and the
 * chunk call too, as FUComplete does; and reads the install's byte as 0,
 * FUComplete's own patch, so every file comes from the disc. Then
 * `write.ts` writes DATA.BIN plain (`Edits.plainDataBin`).
 *
 * FUComplete already does all of it but the "encrypted" byte, and its
 * DATA.BIN is plain: its disc is left as it is.
 */
import type { Region } from "mhfu-extract/src/container/sfo.js";
import type { Edits } from "../edits.js";
import type { Report } from "../report.js";
import { codeSegment } from "./mips.js";

const NOP = 0x00000000;
/** `ori $v0, $zero, 0`: the install's byte read as 0, FUComplete's word. */
const NO_INSTALL = 0x34020000;

export interface Site {
  /** What the word does, for the log. */
  what: string;
  address: number;
  /** The word the game has there. */
  from: number;
  to: number;
}

interface Addresses {
  /** The cipher function the calls go to. */
  decrypt: number;
  toc: number;
  list: number;
  chunk: number;
  sync: number;
  /** The store of the "encrypted" byte, `sb $a0, -off($v1)`, and its offset. */
  flag: number;
  flagOffset: number;
  /** The read of the install's byte, `lb $v0, -0x5222($v0)`. */
  install: number;
}

function sites(a: Addresses): Site[] {
  const jal = (0x0c000000 | ((a.decrypt >>> 2) & 0x03ffffff)) >>> 0;
  const store = (rt: number) => (0xa0600000 | (rt << 16) | (-a.flagOffset & 0xffff)) >>> 0;
  return [
    { what: "the table of contents' cipher", address: a.toc, from: jal, to: NOP },
    { what: "the cipher of the table after it", address: a.list, from: jal, to: NOP },
    { what: "each chunk's cipher", address: a.chunk, from: jal, to: NOP },
    { what: "the synchronous read's cipher", address: a.sync, from: jal, to: NOP },
    // The same store, of $zero: the byte stays 0.
    { what: 'the "encrypted" byte', address: a.flag, from: store(4), to: store(0) },
    { what: "the data install's byte", address: a.install, from: 0x8042adde, to: NO_INSTALL },
  ];
}

/** The words to change on each region's EBOOT. */
const EU_SITES = sites({
  decrypt: 0x0884ea1c,
  toc: 0x0884d964,
  list: 0x0884d9b4,
  chunk: 0x0884e9f8,
  sync: 0x0884eec8,
  flag: 0x0884db70,
  flagOffset: 0x434,
  install: 0x0884dee4,
});
export const PLAIN_DATA_SITES: Record<Region, readonly Site[]> = {
  eu: EU_SITES,
  us: EU_SITES,
  jp: sites({
    decrypt: 0x0884e960,
    toc: 0x0884d868,
    list: 0x0884d8b8,
    chunk: 0x0884e93c,
    sync: 0x0884ee0c,
    flag: 0x0884da74,
    flagOffset: 0x60c,
    install: 0x0884de28,
  }),
};

export type PlainDataResult =
  { applied: true; words: number } | { applied: false; why: string; fuComplete?: boolean };

/** What `patchPlainData` would do, with nothing written: how `run.ts` knows whether DATA.BIN's cipher is to come off. */
export function checkPlainData(
  vanillaEboot: Buffer,
  region: Region,
  fuComplete: boolean,
  dataBinEncrypted: boolean,
): PlainDataResult {
  if (fuComplete || !dataBinEncrypted) {
    return { applied: false, why: "FUComplete's DATA.BIN is plain already", fuComplete: true };
  }
  const segment = codeSegment(vanillaEboot);
  if (!segment) return { applied: false, why: "the EBOOT isn't an ELF" };
  const at = (address: number) => segment.offset + address - segment.vaddr;
  const list = PLAIN_DATA_SITES[region];
  for (const site of list) {
    const offset = at(site.address);
    if (offset < segment.offset || offset + 4 > segment.offset + segment.size) {
      return {
        applied: false,
        why: `the EBOOT has no ${site.what} at 0x${site.address.toString(16)}`,
      };
    }
    const word = vanillaEboot.readUInt32LE(offset);
    if (word !== site.from) {
      return {
        applied: false,
        why: `${site.what} at 0x${site.address.toString(16).toUpperCase()} isn't the game's (0x${word.toString(16)})`,
      };
    }
  }
  return { applied: true, words: list.length };
}

/**
 * Patches the EBOOT to read DATA.BIN plain and has it written so, or says
 * why not. FUComplete's disc reads it plain already: nothing changes.
 */
export function patchPlainData(
  vanillaEboot: Buffer,
  region: Region,
  fuComplete: boolean,
  dataBinEncrypted: boolean,
  edits: Edits,
): PlainDataResult {
  const result = checkPlainData(vanillaEboot, region, fuComplete, dataBinEncrypted);
  if (!result.applied) return result;
  const segment = codeSegment(vanillaEboot)!;
  const eboot = edits.eboot();
  for (const site of PLAIN_DATA_SITES[region]) {
    eboot.writeUInt32LE(site.to, segment.offset + site.address - segment.vaddr);
  }
  edits.plainDataBin = true;
  return result;
}

export function plainDataReport(result: PlainDataResult): Report {
  if (result.applied) {
    return {
      title: "Faster loading",
      notes: [
        "DATA.BIN is stored without its cipher, and the game reads it as it is: no time spent deciphering each file as it loads, and no random hash check of loaded files.",
        "Files always come from the disc: a data install on the memory stick isn't used (it holds the unpatched game's files).",
        `${result.words} words changed in the EBOOT.`,
      ],
      lines: [],
      summary: "Faster loading: DATA.BIN stored plain",
    };
  }
  if (result.fuComplete) {
    return {
      title: "Faster loading",
      notes: [
        "FUComplete's DATA.BIN is stored plain and read as it is already: nothing to change.",
      ],
      lines: [],
      summary: "Faster loading: FUComplete's already",
    };
  }
  return {
    title: "Faster loading",
    notes: [`DATA.BIN keeps its cipher: ${result.why}.`],
    lines: [],
    summary: `Faster loading: not applied (${result.why})`,
  };
}
