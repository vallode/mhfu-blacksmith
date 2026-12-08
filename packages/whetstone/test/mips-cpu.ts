/**
 * Just enough of a MIPS CPU to run patch and blob code in tests: the integer
 * ops they use (multiply, divide, variable shifts and nor too), with delay slots
 * and branch-likely, and the single-precision FPU (`blob/hitboxes.c`), over
 * sparse 64 KB pages. Game functions
 * the code calls are JavaScript (`native`): they get the CPU and return
 * `$v0`.
 */
export class Cpu {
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
  /** By the address's top half. Filled, so it's a plain array: each instruction looks one up. */
  private readonly pages = new Array<Buffer | undefined>(0x10000).fill(undefined);

  private page(address: number): Buffer {
    const key = address >>> 16;
    return (this.pages[key] ??= Buffer.alloc(0x10000));
  }
  u8(address: number): number {
    return this.page(address)[address & 0xffff]!;
  }
  u16(address: number): number {
    return this.page(address).readUInt16LE(address & 0xffff);
  }
  u32(address: number): number {
    return this.page(address).readUInt32LE(address & 0xffff);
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

  /** Calls `entry` with `args` in `$a0`… and runs until it returns; returns `$v0`. */
  call(entry: number, args: readonly number[] = [], limit = 50_000_000): number {
    const RETURN = 0x0bad0000;
    args.forEach((value, k) => (this.reg[4 + k] = value));
    this.reg[29] ||= 0x09fff000;
    this.reg[31] = RETURN;
    let pc = entry >>> 0;
    let next = pc + 4;
    let steps = 0;
    // No closures inside the loop: tsx names each one as it's made (esbuild's
    // keepNames), which took most of the time when every instruction made three.
    const r = this.reg;
    const u = (n: number) => r[n]! >>> 0;
    const set = (n: number, v: number) => {
      if (n !== 0) r[n] = v | 0;
    };
    while (pc !== RETURN) {
      if (++steps > limit) throw new Error("runaway");
      const handler = this.native.get(pc);
      if (handler) {
        this.calls.push({ address: pc, args: [u(4), u(5), u(6)] });
        set(2, handler(this));
        pc = u(31);
        next = pc + 4;
        continue;
      }
      const w = this.u32(pc);
      const op = w >>> 26;
      const rs = (w >>> 21) & 31;
      const rt = (w >>> 16) & 31;
      const rd = (w >>> 11) & 31;
      const sa = (w >>> 6) & 31;
      const imm = w & 0xffff;
      const simm = (imm << 16) >> 16;
      let target: number | null = null;
      const at = (u(rs) + simm) >>> 0;
      if (op === 0) {
        const funct = w & 63;
        if (funct === 0x00) set(rd, u(rt) << sa);
        else if (funct === 0x02) set(rd, u(rt) >>> sa);
        else if (funct === 0x03) set(rd, r[rt]! >> sa);
        else if (funct === 0x04) set(rd, u(rt) << (u(rs) & 31));
        else if (funct === 0x06) set(rd, u(rt) >>> (u(rs) & 31));
        else if (funct === 0x07) set(rd, r[rt]! >> (u(rs) & 31));
        else if (funct === 0x08) target = u(rs);
        else if (funct === 0x09) {
          target = u(rs);
          set(rd, pc + 8);
        } else if (funct === 0x0a) {
          if (r[rt] === 0) set(rd, u(rs)); // movz
        } else if (funct === 0x0b) {
          if (r[rt] !== 0) set(rd, u(rs)); // movn
        } else if (funct === 0x10) set(rd, this.hi);
        else if (funct === 0x11) this.hi = r[rs]!;
        else if (funct === 0x12) set(rd, this.lo);
        else if (funct === 0x13) this.lo = r[rs]!;
        else if (funct === 0x18) {
          const p = BigInt(r[rs]!) * BigInt(r[rt]!);
          this.lo = Number(BigInt.asIntN(32, p));
          this.hi = Number(BigInt.asIntN(32, p >> 32n));
        } else if (funct === 0x19) {
          const p = BigInt(u(rs)) * BigInt(u(rt));
          this.lo = Number(p & 0xffffffffn) | 0;
          this.hi = Number(p >> 32n) | 0;
        } else if (funct === 0x1a) {
          if (r[rt] !== 0) {
            this.lo = Math.trunc(r[rs]! / r[rt]!) | 0;
            this.hi = (r[rs]! % r[rt]!) | 0;
          }
        } else if (funct === 0x1b) {
          if (u(rt) !== 0) {
            this.lo = Math.floor(u(rs) / u(rt)) | 0;
            this.hi = (u(rs) % u(rt)) | 0;
          }
        } else if (funct === 0x21) set(rd, u(rs) + u(rt));
        else if (funct === 0x23) set(rd, u(rs) - u(rt));
        else if (funct === 0x24) set(rd, u(rs) & u(rt));
        else if (funct === 0x25) set(rd, u(rs) | u(rt));
        else if (funct === 0x26) set(rd, u(rs) ^ u(rt));
        else if (funct === 0x27) set(rd, ~(u(rs) | u(rt)));
        else if (funct === 0x2a) set(rd, r[rs]! < r[rt]! ? 1 : 0);
        else if (funct === 0x2b) set(rd, u(rs) < u(rt) ? 1 : 0);
        else throw new Error(`funct ${funct.toString(16)} at ${pc.toString(16)}`);
      } else if (op === 0x01) {
        if (rt === 0x00 && r[rs]! < 0) target = pc + 4 + simm * 4;
        else if (rt === 0x01 && r[rs]! >= 0) target = pc + 4 + simm * 4;
        else if (rt !== 0x00 && rt !== 0x01) throw new Error(`regimm ${rt} at ${pc.toString(16)}`);
      } else if (op === 0x02 || op === 0x03) {
        if (op === 0x03) r[31] = pc + 8;
        target = ((pc + 4) & 0xf0000000) | ((w & 0x03ffffff) << 2);
      } else if (op === 0x04 || op === 0x05) {
        if ((r[rs] === r[rt]) === (op === 0x04)) target = pc + 4 + simm * 4;
      } else if (op === 0x14 || op === 0x15) {
        // beql, bnel: when not taken, the delay slot doesn't run.
        if ((r[rs] === r[rt]) === (op === 0x14)) target = pc + 4 + simm * 4;
        else {
          pc = next + 4;
          next = pc + 4;
          continue;
        }
      } else if (op === 0x06 || op === 0x07) {
        if (r[rs]! <= 0 === (op === 0x06)) target = pc + 4 + simm * 4;
      } else if (op === 0x09) set(rt, u(rs) + simm);
      else if (op === 0x0a) set(rt, r[rs]! < simm ? 1 : 0);
      else if (op === 0x0b) set(rt, u(rs) < simm >>> 0 ? 1 : 0);
      else if (op === 0x0c) set(rt, u(rs) & imm);
      else if (op === 0x0d) set(rt, u(rs) | imm);
      else if (op === 0x0e) set(rt, u(rs) ^ imm);
      else if (op === 0x0f) set(rt, imm << 16);
      else if (op === 0x1f && (w & 63) === 0x20 && sa === 0x18)
        set(rd, (u(rt) << 16) >> 16); // seh
      else if (op === 0x1f && (w & 63) === 0x20 && sa === 0x10)
        set(rd, (u(rt) << 24) >> 24); // seb
      else if (op === 0x20) set(rt, (this.u8(at) << 24) >> 24);
      else if (op === 0x21) set(rt, (this.u16(at) << 16) >> 16);
      else if (op === 0x23) set(rt, this.u32(at));
      else if (op === 0x24) set(rt, this.u8(at));
      else if (op === 0x25) set(rt, this.u16(at));
      else if (op === 0x22 || op === 0x26 || op === 0x2a || op === 0x2e) {
        // lwl, lwr, swl, swr (little-endian): clang merges byte loads and stores into them.
        const word = at & ~3;
        const k = at & 3;
        const m = this.u32(word);
        if (op === 0x22) set(rt, (u(rt) & (0x00ffffff >>> (k * 8))) | (m << ((3 - k) * 8)));
        else if (op === 0x26) {
          set(rt, (k === 0 ? 0 : u(rt) & (0xffffffff << ((4 - k) * 8))) | (m >>> (k * 8)));
        } else if (op === 0x2a) {
          this.setU32(
            word,
            (k === 3 ? 0 : m & (0xffffffff << ((k + 1) * 8))) | (u(rt) >>> ((3 - k) * 8)),
          );
        } else this.setU32(word, (m & (0x00ffffff >>> ((3 - k) * 8))) | (u(rt) << (k * 8)));
      } else if (op === 0x28) this.setU8(at, u(rt));
      else if (op === 0x29) this.setU16(at, u(rt));
      else if (op === 0x2b) this.setU32(at, u(rt));
      else if (op === 0x31) this.fbits[rt] = this.u32(at);
      else if (op === 0x39) this.setU32(at, this.fbits[rt]!);
      else if (op === 0x11) {
        const f = this.f;
        const fs = rd;
        const fd = sa;
        const funct = w & 63;
        if (rs === 0x00) set(rt, this.fbits[fs]!);
        else if (rs === 0x04) this.fbits[fs] = u(rt);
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
          } else throw new Error(`fpu funct ${funct.toString(16)} at ${pc.toString(16)}`);
        } else if (rs === 0x14 && funct === 0x20) f[fd] = this.fbits[fs]! | 0;
        else throw new Error(`cop1 ${rs} at ${pc.toString(16)}`);
      } else throw new Error(`op ${op.toString(16)} at ${pc.toString(16)}`);
      pc = next;
      next = target !== null ? target >>> 0 : pc + 4;
    }
    return this.reg[2]! >>> 0;
  }
}
