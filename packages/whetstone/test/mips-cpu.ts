/** Options for a `Cpu`. */
export type CpuOptions = {
  /** Names for addresses (the blob's symbols, game functions), so errors say what they ran. */
  symbols?: ReadonlyMap<string, number> | Readonly<Record<string, number>>;
  /**
   * Throws on what the game's code never does on purpose: a load or store below
   * `0x08000000` outside VRAM (a null or stray pointer) and a division by zero.
   */
  strict?: boolean;
};

/** The game's memory starts here: anything lower is a null or stray pointer. */
export const USER_MEMORY = 0x08000000;
/** VRAM, which the game's code does read and write. */
export const VRAM = 0x04000000;
export const VRAM_END = 0x04200000;
/** Zero words in a row that mean the code ran off into memory nothing wrote. */
const ZERO_RUN = 32;
const hex = (n: number) => `0x${(n >>> 0).toString(16).padStart(8, "0")}`;
/** What unwritten pages read as: never written to. */
const ZERO_PAGE = Buffer.alloc(0x10000);
const ZERO_WORDS = new Int32Array(0x4000);

/**
 * Just enough of a MIPS CPU to run patch and blob code in tests: the integer
 * ops they use (multiply, divide, variable shifts and nor too), with delay slots
 * and branch-likely, and the single-precision FPU (`blob/hitboxes.c`), over
 * sparse 64 KB pages. Game functions
 * the code calls are JavaScript (`native`): they get the CPU and return
 * `$v0`.
 *
 * Mistakes say where they are: execution that reaches memory nothing wrote
 * (a `jal` to a game function the test didn't stub) throws `call to unstubbed
 * …, from ra …`, and a runaway names its pc and `$ra`, by `symbols` when given.
 * Reading memory nothing wrote gives zeros without making a page.
 */
export class Cpu {
  strict: boolean;
  private names: [number, string][] = [];
  readonly reg = new Int32Array(32);
  hi = 0;
  lo = 0;
  /** FPU registers, as floats and as raw bits, and the condition flag. */
  readonly fbits = new Uint32Array(32);
  readonly f = new Float32Array(this.fbits.buffer);
  fcc = false;
  /** Addresses that run JavaScript instead of code, then return to `$ra`. */
  readonly native = new Map<number, (cpu: Cpu) => number>();
  /** Every native call, in order: its address and `$a0`–`$a2`. */
  readonly calls: { address: number; args: number[] }[] = [];
  /** Whether `calls` is kept: off for harnesses that run thousands of frames and never read it. */
  logCalls = true;
  /** The instructions the last `call` ran, or ran before it threw; a native routine counts as one. */
  steps = 0;
  /** By the address's top half. Filled, so it's a plain array: each instruction looks one up. */
  private readonly pages = new Array<Buffer | undefined>(0x10000).fill(undefined);
  /** The same pages as words, for aligned loads, stores and instruction fetch. */
  private readonly words = new Array<Int32Array | undefined>(0x10000).fill(undefined);

  constructor({ symbols, strict = false }: CpuOptions = {}) {
    this.strict = strict;
    if (symbols) this.nameAll(symbols);
  }

  /** Adds names for addresses, which error messages use. */
  nameAll(symbols: ReadonlyMap<string, number> | Readonly<Record<string, number>>): void {
    const entries = symbols instanceof Map ? [...symbols] : Object.entries(symbols);
    for (const [name, address] of entries) this.names.push([address >>> 0, name]);
    this.names.sort((a, b) => a[0] - b[0]);
  }

  /** `0x…`, with the nearest name at or below it (`rf_init+0x10`) when there is one. */
  describe(address: number): string {
    address >>>= 0;
    let lo = 0;
    let hi = this.names.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.names[mid]![0] <= address) ((best = mid), (lo = mid + 1));
      else hi = mid - 1;
    }
    if (best < 0 || address - this.names[best]![0] >= 0x10000) return hex(address);
    const [at, name] = this.names[best]!;
    return `${hex(address)} (${name}${at === address ? "" : `+0x${(address - at).toString(16)}`})`;
  }

  /** Whether anything was written in `address`'s 64 KB page. */
  written(address: number): boolean {
    return this.pages[address >>> 16] !== undefined;
  }

  /** An error at `pc`, named, with `$ra`. */
  private fault(what: string, pc: number): Error {
    return new Error(`${what} at ${this.describe(pc)}, ra ${this.describe(this.reg[31]!)}`);
  }

  private read(address: number): Buffer {
    return this.pages[address >>> 16] ?? ZERO_PAGE;
  }

  /** `address`'s 64 KB page is the same memory through the uncached mirror too; elsewhere the two are apart. */
  mirror(address: number): void {
    const key = address >>> 16;
    const page = this.page(address);
    this.pages[key | 0x4000] = page;
    this.words[key | 0x4000] = this.words[key];
  }
  private page(address: number): Buffer {
    const key = address >>> 16;
    let page = this.pages[key];
    if (!page) {
      page = this.pages[key] = Buffer.alloc(0x10000);
      this.words[key] = new Int32Array(page.buffer, page.byteOffset, 0x4000);
    }
    return page;
  }
  private word(address: number): Int32Array {
    const w = this.words[address >>> 16];
    if (w) return w;
    this.page(address);
    return this.words[address >>> 16]!;
  }
  u8(address: number): number {
    return this.read(address)[address & 0xffff]!;
  }
  u16(address: number): number {
    return this.read(address).readUInt16LE(address & 0xffff);
  }
  u32(address: number): number {
    return this.read(address).readUInt32LE(address & 0xffff);
  }
  setU8(address: number, value: number): void {
    this.page(address)[address & 0xffff] = value & 0xff;
  }
  setU16(address: number, value: number): void {
    this.page(address).writeUInt16LE(value & 0xffff, address & 0xffff);
  }
  setU32(address: number, value: number): void {
    this.page(address).writeUInt32LE(value >>> 0, address & 0xffff);
  }
  load(address: number, words: readonly number[]): void {
    words.forEach((w, k) => this.setU32(address + k * 4, w));
  }
  write(address: number, data: Buffer): void {
    data.forEach((b, k) => this.setU8(address + k, b));
  }
  fill(address: number, bytes: number, byte: number): void {
    for (let k = 0; k < bytes; k++) this.setU8(address + k, byte);
  }
  bytes(address: number, n: number): Buffer {
    const out = Buffer.alloc(n);
    for (let k = 0; k < n; k++) out[k] = this.u8(address + k);
    return out;
  }
  string(address: number): string {
    let out = "";
    for (let c = this.u8(address); c !== 0; c = this.u8(++address)) out += String.fromCharCode(c);
    return out;
  }

  /** Where `call` puts the stack when `$sp` is unset; it grows down. */
  static readonly STACK = 0x09fff000;

  /** Calls `entry` with `args` in `$a0`… and runs until it returns; returns `$v0`. */
  call(entry: number, args: readonly number[] = [], limit = 50_000_000): number {
    const RETURN = 0x0bad0000;
    args.forEach((value, k) => (this.reg[4 + k] = value));
    this.reg[29] ||= Cpu.STACK;
    this.reg[31] = RETURN;
    let pc = entry >>> 0;
    let next = pc + 4;
    let steps = 0;
    // No closures in the loop, nor calls it can't inline: tsx names each
    // closure as it's made (esbuild's keepNames), and this runs per instruction.
    // A native routine is only reached by a jump, so the map is looked up then.
    const r = this.reg;
    const native = this.native;
    const words = this.words;
    let jumped = true;
    const strict = this.strict;
    // Zero words in a row at consecutive addresses, from `zeroFrom`.
    let zeros = 0;
    let zeroFrom = 0;
    try {
      while (pc !== RETURN) {
        if (++steps > limit) throw this.fault(`runaway: ${limit} steps`, pc);
        if (jumped) {
          jumped = false;
          const handler = native.get(pc);
          if (handler) {
            if (this.logCalls) {
              this.calls.push({ address: pc, args: [r[4]! >>> 0, r[5]! >>> 0, r[6]! >>> 0] });
            }
            r[2] = handler(this) | 0;
            pc = r[31]! >>> 0;
            next = pc + 4;
            jumped = true;
            continue;
          }
        }
        const code = words[pc >>> 16];
        if (code === undefined) {
          throw new Error(
            `call to unstubbed ${this.describe(pc)}, from ra ${this.describe(r[31]!)}`,
          );
        }
        const w = code[(pc & 0xffff) >>> 2]! >>> 0;
        if (w === 0) {
          if (zeros > 0 && pc === zeroFrom + zeros * 4) zeros++;
          else ((zeros = 1), (zeroFrom = pc));
          if (zeros >= ZERO_RUN) {
            throw new Error(
              `ran into zeroed memory at ${this.describe(zeroFrom)} (an unstubbed call?), from ra ${this.describe(r[31]!)}`,
            );
          }
        } else zeros = 0;
        const op = w >>> 26;
        const rs = (w >>> 21) & 31;
        const rt = (w >>> 16) & 31;
        const rd = (w >>> 11) & 31;
        const sa = (w >>> 6) & 31;
        const imm = w & 0xffff;
        const simm = (imm << 16) >> 16;
        let target = -1;
        // Results go to `v` for register `to`; $zero stays 0.
        let to = 0;
        let v = 0;
        if (op === 0) {
          const funct = w & 63;
          to = rd;
          if (funct === 0x00) v = r[rt]! << sa;
          else if (funct === 0x02) v = r[rt]! >>> sa;
          else if (funct === 0x03) v = r[rt]! >> sa;
          else if (funct === 0x04) v = r[rt]! << (r[rs]! & 31);
          else if (funct === 0x06) v = r[rt]! >>> (r[rs]! & 31);
          else if (funct === 0x07) v = r[rt]! >> (r[rs]! & 31);
          else if (funct === 0x08) {
            target = r[rs]! >>> 0;
            to = 0;
          } else if (funct === 0x09) {
            target = r[rs]! >>> 0;
            v = pc + 8;
          } else if (funct === 0x0a) {
            if (r[rt] === 0)
              v = r[rs]!; // movz
            else to = 0;
          } else if (funct === 0x0b) {
            if (r[rt] !== 0)
              v = r[rs]!; // movn
            else to = 0;
          } else if (funct === 0x10) v = this.hi;
          else if (funct === 0x11) {
            this.hi = r[rs]!;
            to = 0;
          } else if (funct === 0x12) v = this.lo;
          else if (funct === 0x13) {
            this.lo = r[rs]!;
            to = 0;
          } else {
            to = 0;
            if (funct === 0x18) {
              const p = BigInt(r[rs]!) * BigInt(r[rt]!);
              this.lo = Number(BigInt.asIntN(32, p));
              this.hi = Number(BigInt.asIntN(32, p >> 32n));
            } else if (funct === 0x19) {
              const p = BigInt(r[rs]! >>> 0) * BigInt(r[rt]! >>> 0);
              this.lo = Number(p & 0xffffffffn) | 0;
              this.hi = Number(p >> 32n) | 0;
            } else if (funct === 0x1a) {
              if (strict && r[rt] === 0) throw this.fault("division by zero", pc);
              if (r[rt] !== 0) {
                this.lo = Math.trunc(r[rs]! / r[rt]!) | 0;
                this.hi = (r[rs]! % r[rt]!) | 0;
              }
            } else if (funct === 0x1b) {
              const a = r[rs]! >>> 0;
              const b = r[rt]! >>> 0;
              if (strict && b === 0) throw this.fault("division by zero", pc);
              if (b !== 0) {
                this.lo = Math.floor(a / b) | 0;
                this.hi = (a % b) | 0;
              }
            } else {
              to = rd;
              if (funct === 0x21) v = r[rs]! + r[rt]!;
              else if (funct === 0x23) v = r[rs]! - r[rt]!;
              else if (funct === 0x24) v = r[rs]! & r[rt]!;
              else if (funct === 0x25) v = r[rs]! | r[rt]!;
              else if (funct === 0x26) v = r[rs]! ^ r[rt]!;
              else if (funct === 0x27) v = ~(r[rs]! | r[rt]!);
              else if (funct === 0x2a) v = r[rs]! < r[rt]! ? 1 : 0;
              else if (funct === 0x2b) v = r[rs]! >>> 0 < r[rt]! >>> 0 ? 1 : 0;
              else throw this.fault(`funct ${funct.toString(16)}`, pc);
            }
          }
        } else if (op === 0x09) {
          to = rt;
          v = r[rs]! + simm;
        } else if (op === 0x23 || op === 0x24 || op === 0x25 || op === 0x20 || op === 0x21) {
          const at = (r[rs]! + simm) >>> 0;
          if (strict && at < USER_MEMORY && (at < VRAM || at >= VRAM_END)) {
            throw this.fault(`load from ${hex(at)}`, pc);
          }
          to = rt;
          if (op === 0x23) {
            v =
              (at & 3) === 0
                ? (words[at >>> 16] ?? ZERO_WORDS)[(at & 0xffff) >>> 2]!
                : this.u32(at);
          } else if (op === 0x24) v = this.read(at)[at & 0xffff]!;
          else if (op === 0x25) v = this.u16(at);
          else if (op === 0x20) v = (this.read(at)[at & 0xffff]! << 24) >> 24;
          else v = (this.u16(at) << 16) >> 16;
        } else if (op === 0x2b || op === 0x28 || op === 0x29) {
          const at = (r[rs]! + simm) >>> 0;
          if (strict && at < USER_MEMORY && (at < VRAM || at >= VRAM_END)) {
            throw this.fault(`store from ${hex(at)}`, pc);
          }
          if (op === 0x2b) {
            if ((at & 3) === 0) (words[at >>> 16] ?? this.word(at))[(at & 0xffff) >>> 2] = r[rt]!;
            else this.setU32(at, r[rt]!);
          } else if (op === 0x28) this.page(at)[at & 0xffff] = r[rt]! & 0xff;
          else this.setU16(at, r[rt]!);
        } else if (op === 0x04 || op === 0x05) {
          if ((r[rs] === r[rt]) === (op === 0x04)) target = pc + 4 + simm * 4;
        } else if (op === 0x01) {
          // bltz, bgez, and their likely forms, which skip the delay slot when not taken.
          if (rt > 0x03) throw this.fault(`regimm ${rt}`, pc);
          if (r[rs]! < 0 === ((rt & 1) === 0)) target = pc + 4 + simm * 4;
          else if (rt & 2) {
            pc = next + 4;
            next = pc + 4;
            jumped = true;
            continue;
          }
        } else if (op === 0x02 || op === 0x03) {
          if (op === 0x03) r[31] = pc + 8;
          target = ((pc + 4) & 0xf0000000) | ((w & 0x03ffffff) << 2);
        } else if (op === 0x14 || op === 0x15) {
          // beql, bnel: when not taken, the delay slot doesn't run.
          if ((r[rs] === r[rt]) === (op === 0x14)) target = pc + 4 + simm * 4;
          else {
            pc = next + 4;
            next = pc + 4;
            jumped = true;
            continue;
          }
        } else if (op === 0x06 || op === 0x07) {
          if (r[rs]! <= 0 === (op === 0x06)) target = pc + 4 + simm * 4;
        } else if (op === 0x16 || op === 0x17) {
          // blezl, bgtzl, likewise.
          if (r[rs]! <= 0 === (op === 0x16)) target = pc + 4 + simm * 4;
          else {
            pc = next + 4;
            next = pc + 4;
            jumped = true;
            continue;
          }
        } else if (op === 0x0a) {
          to = rt;
          v = r[rs]! < simm ? 1 : 0;
        } else if (op === 0x0b) {
          to = rt;
          v = r[rs]! >>> 0 < simm >>> 0 ? 1 : 0;
        } else if (op === 0x0c) {
          to = rt;
          v = r[rs]! & imm;
        } else if (op === 0x0d) {
          to = rt;
          v = r[rs]! | imm;
        } else if (op === 0x0e) {
          to = rt;
          v = r[rs]! ^ imm;
        } else if (op === 0x0f) {
          to = rt;
          v = imm << 16;
        } else if (op === 0x1f && (w & 63) === 0x20 && sa === 0x18) {
          to = rd;
          v = (r[rt]! << 16) >> 16; // seh
        } else if (op === 0x1f && (w & 63) === 0x20 && sa === 0x10) {
          to = rd;
          v = (r[rt]! << 24) >> 24; // seb
        } else if (op === 0x22 || op === 0x26 || op === 0x2a || op === 0x2e) {
          // lwl, lwr, swl, swr (little-endian): clang merges byte loads and stores into them.
          const at = (r[rs]! + simm) >>> 0;
          if (strict && at < USER_MEMORY && (at < VRAM || at >= VRAM_END)) {
            throw this.fault(`${op < 0x28 ? "load" : "store"} from ${hex(at)}`, pc);
          }
          const word = at & ~3;
          const k = at & 3;
          const m = this.u32(word);
          const u = r[rt]! >>> 0;
          if (op === 0x22) {
            to = rt;
            v = (u & (0x00ffffff >>> (k * 8))) | (m << ((3 - k) * 8));
          } else if (op === 0x26) {
            to = rt;
            v = (k === 0 ? 0 : u & (0xffffffff << ((4 - k) * 8))) | (m >>> (k * 8));
          } else if (op === 0x2a) {
            this.setU32(
              word,
              (k === 3 ? 0 : m & (0xffffffff << ((k + 1) * 8))) | (u >>> ((3 - k) * 8)),
            );
          } else this.setU32(word, (m & (0x00ffffff >>> ((3 - k) * 8))) | (u << (k * 8)));
        } else if (op === 0x31 || op === 0x39) {
          const at = (r[rs]! + simm) >>> 0;
          if (strict && at < USER_MEMORY && (at < VRAM || at >= VRAM_END)) {
            throw this.fault(`${op === 0x31 ? "load" : "store"} from ${hex(at)}`, pc);
          }
          if (op === 0x31) this.fbits[rt] = this.u32(at);
          else this.setU32(at, this.fbits[rt]!);
        } else if (op === 0x11) {
          const f = this.f;
          const fs = rd;
          const fd = sa;
          const funct = w & 63;
          if (rs === 0x00) {
            to = rt;
            v = this.fbits[fs]!;
          } else if (rs === 0x04) this.fbits[fs] = r[rt]! >>> 0;
          else if (rs === 0x08) {
            // bc1f, bc1t, and their likely forms, which skip the delay slot when not taken.
            if (this.fcc === ((rt & 1) === 1)) target = pc + 4 + simm * 4;
            else if (rt & 2) {
              pc = next + 4;
              next = pc + 4;
              continue;
            }
          } else if (rs === 0x10) {
            const a = f[fs]!;
            const b = f[rt]!;
            if (funct === 0x00) f[fd] = a + b;
            else if (funct === 0x01) f[fd] = a - b;
            else if (funct === 0x02) f[fd] = a * b;
            else if (funct === 0x03) f[fd] = a / b;
            else if (funct === 0x04) f[fd] = Math.sqrt(a);
            else if (funct === 0x05) f[fd] = Math.abs(a);
            else if (funct === 0x06) f[fd] = a;
            else if (funct === 0x07) f[fd] = -a;
            else if (funct === 0x0d || funct === 0x24) {
              // trunc.w.s; cvt.w.s truncates too, as the game sets the FPU.
              const t = Math.trunc(a);
              this.fbits[fd] =
                Number.isNaN(a) || t >= 2 ** 31 || t < -(2 ** 31) ? 0x7fffffff : t >>> 0;
            } else if (funct >= 0x30) {
              const unordered = Number.isNaN(a) || Number.isNaN(b);
              this.fcc =
                (unordered && (funct & 1) !== 0) ||
                (!unordered && a === b && (funct & 2) !== 0) ||
                (!unordered && a < b && (funct & 4) !== 0);
            } else throw this.fault(`fpu funct ${funct.toString(16)}`, pc);
          } else if (rs === 0x14 && funct === 0x20) f[fd] = this.fbits[fs]! | 0;
          else throw this.fault(`cop1 ${rs}`, pc);
        } else throw this.fault(`op ${op.toString(16)}`, pc);
        if (to !== 0) r[to] = v | 0;
        // The delay slot runs next, then the jump's target: a pc out of sequence.
        jumped = next !== pc + 4;
        pc = next;
        next = target !== -1 ? target >>> 0 : pc + 4;
      }
    } finally {
      this.steps = steps;
    }
    return this.reg[2]! >>> 0;
  }
}
