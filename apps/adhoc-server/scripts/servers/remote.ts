/** Running deploy/'s scripts on a machine, over SSH. */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerEntry } from "./list.js";

const known = mkdtempSync(join(tmpdir(), "adhoc-servers-"));
process.on("exit", () => rmSync(known, { recursive: true, force: true }));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.once(signal, () => {
    console.error("\nStopped here. What a machine had begun goes on there: see `servers status`.");
    process.exit(130);
  });

interface Ran {
  code: number;
  out: string;
  err: string;
}

/** For what only looks, or is over at once. */
const SOON = 90_000;
/** For setup.sh and patch.sh, which wait for others' locks and download. */
const LONG = 45 * 60_000;

function run(
  command: string,
  args: string[],
  input: string | Buffer,
  timeout: number,
): Promise<Ran> {
  return new Promise((resolve, reject) => {
    // ssh's own failure is 255; so is one that's given up on here.
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      err.push(Buffer.from(`\nno answer in ${timeout / 1000} s`));
      child.kill("SIGKILL");
    }, timeout);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (data: Buffer) => out.push(data));
    child.stderr.on("data", (data: Buffer) => err.push(data));
    // One that ends without reading it all says why in its exit code.
    child.stdin.on("error", () => {});
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        code: code ?? 255,
        out: Buffer.concat(out).toString(),
        err: Buffer.concat(err).toString(),
      });
    });
    child.stdin.end(input);
  });
}

async function ssh(
  server: ServerEntry,
  command: string,
  input: string | Buffer = "",
  timeout = SOON,
): Promise<Ran> {
  // Only the key in the list: nothing depends on who runs this having been there before.
  const hosts = join(known, server.name);
  writeFileSync(hosts, `${server.host} ${server.hostKey}\n`);
  const options = [
    `UserKnownHostsFile=${hosts}`,
    "GlobalKnownHostsFile=/dev/null",
    "HostKeyAlgorithms=ssh-ed25519",
    "StrictHostKeyChecking=yes",
    "BatchMode=yes",
    "ConnectTimeout=15",
    "ServerAliveInterval=10",
    "ServerAliveCountMax=6",
    "LogLevel=ERROR",
    // Whatever ~/.ssh/config says: another connection's checks aren't these.
    "ControlMaster=no",
    "ControlPath=none",
    "RequestTTY=no",
    "ForwardAgent=no",
    "ClearAllForwardings=yes",
    "RemoteCommand=none",
  ].flatMap((option) => ["-o", option]);
  return run("ssh", [...options, `root@${server.host}`, command], input, timeout);
}

const failed = (what: string, { code, out, err }: Ran) =>
  new Error(
    `${what} failed (${code}): ${(err.trim() || out.trim()).split("\n").slice(-8).join("\n")}`,
  );

/** The connection went while something ran: whether it did what it was to isn't known. */
export class Lost extends Error {}

/** The name setup.sh and the like run under on a machine, one at a time. */
const UNIT = "adhoc-servers";

/** A copy of deploy/ on a machine, for as long as `use` takes. */
export class Machine {
  /** Left there: something may still be using it, or it's gone. (The next run removes it.) */
  private leave = false;

  private constructor(
    readonly server: ServerEntry,
    private readonly dir: string,
  ) {}

  static async with<T>(
    server: ServerEntry,
    deployDir: string,
    use: (machine: Machine) => Promise<T>,
  ): Promise<T> {
    const packed = spawnSync("tar", ["-cf", "-", "-C", deployDir, "."], {
      // macOS's tar would add a ._ file for each.
      env: { ...process.env, COPYFILE_DISABLE: "1" },
      maxBuffer: 1 << 26,
    });
    if (packed.error) throw packed.error;
    if (packed.status !== 0) throw new Error(`packing deploy/ failed: ${packed.stderr.toString()}`);
    const made = await ssh(
      server,
      // In memory, for a secret in it. (tar gives the folder deploy/'s own age and mode. Those left by a lost connection go too.)
      'find /run -maxdepth 1 -name "adhoc-deploy.*" -mmin +180 -exec rm -rf {} +; d="$(mktemp -d /run/adhoc-deploy.XXXXXX)" && tar --warning=no-unknown-keyword -xf - --no-same-owner -C "$d" && chmod 700 "$d" && touch "$d" && echo "$d"',
      packed.stdout,
    );
    const dir = made.out.trim();
    if (made.code !== 0 || !/^\/run\/adhoc-deploy\.\w+$/.test(dir))
      throw failed(`copying deploy/ to ${server.name}`, made);
    const machine = new Machine(server, dir);
    try {
      return await use(machine);
    } finally {
      if (!machine.leave) await ssh(server, `rm -rf ${dir}`);
    }
  }

  /** What deploy/facts.sh says. */
  async facts(salt: string): Promise<string> {
    const ran = await ssh(this.server, `sh ${this.dir}/facts.sh ${salt}`);
    if (ran.code !== 0) throw failed(`looking at ${this.server.name}`, ran);
    return ran.out;
  }

  /**
   * Runs one of deploy/'s scripts that change something, as root, and gives what it printed. It's a
   * service of its own there: once begun it goes on to its end, whatever becomes of the connection
   * or of this, and a second one doesn't start beside it. `settings` are service.sh's to set: through
   * stdin, so no secret is in a command line, and only if they came whole. One that's undefined is taken out.
   */
  async change(
    script: string,
    args: string[] = [],
    settings: Record<string, string | undefined> = {},
  ): Promise<string> {
    const text = Object.entries(settings)
      .map(([name, value]) => (value === undefined ? `${name}\n` : `${name}=${value}\n`))
      .join("");
    const file = `${this.dir}/settings`;
    const send = `(umask 077 && cat > ${file}) && if [ "$(wc -c < ${file})" -ne ${Buffer.byteLength(text)} ]; then rm -f ${file}; exit 1; fi && `;
    const log = `${this.dir}/log`;
    const ran = await ssh(
      this.server,
      [
        `${text && send}systemd-run --quiet --wait --collect --unit=${UNIT}`,
        `-p UMask=0022 -p StandardOutput=append:${log} -p StandardError=append:${log}`,
        `/bin/sh ${this.dir}/${script}`,
        ...args,
        // 255 is ssh's own: sshd -t says it too.
        "|| exit $(($? == 255 ? 1 : $?))",
      ].join(" "),
      text,
      LONG,
    );
    if (ran.code === 255) {
      this.leave = true;
      throw new Lost(
        `Lost ${this.server.name} during ${script}. If that had begun, it goes on there by itself (it writes to ${log}). Once it's done, run this again: it does what's left. ${ran.err.trim()}`,
      );
    }
    const said = await ssh(this.server, `cat ${log} 2> /dev/null || true`);
    if (ran.code !== 0)
      throw failed(`${script} on ${this.server.name}`, {
        ...ran,
        err: `${said.out}${ran.err}`.replace(/ was already loaded.*/, " is still running there"),
      });
    return said.out;
  }

  /** With reboot.sh, which looks first: gives why it didn't. */
  async reboot(dropPlayers: boolean): Promise<string | undefined> {
    const ran = await ssh(
      this.server,
      `sh ${this.dir}/reboot.sh${dropPlayers ? " --drop-players" : ""}`,
    );
    if (ran.code === 75) return ran.out.trim();
    // Then the connection goes. Without that word it never got there.
    if (ran.code !== 255 || !ran.out.includes("rebooting"))
      throw failed(`rebooting ${this.server.name}`, ran);
    this.leave = true;
    return undefined;
  }
}
