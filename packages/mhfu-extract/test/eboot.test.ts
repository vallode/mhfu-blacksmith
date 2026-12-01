import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { unpackEboot } from "../src/cli/eboot.js";
import { decryptEboot, EbootDecryptionError } from "../src/container/eboot.js";
import { encryptGameEboot } from "./prx-fixture.js";

const ELF_HEADER = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0]);
const PSP_HEADER = Buffer.from([0x7e, 0x50, 0x53, 0x50, 0, 0, 0, 0]);

test("decryptEboot passes through an already-decrypted ELF unchanged", async () => {
  const result = await decryptEboot(ELF_HEADER);
  assert.equal(result, ELF_HEADER);
});

test("unpackEboot reads an --eboot override path, validating it's an ELF", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mhfu-extract-test-"));
  try {
    const path = join(dir, "dump.elf");
    await writeFile(path, ELF_HEADER);
    const result = await unpackEboot(PSP_HEADER, { overridePath: path });
    assert.deepEqual(result, ELF_HEADER);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("unpackEboot rejects an override path that isn't a decrypted ELF", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mhfu-extract-test-"));
  try {
    const path = join(dir, "not-an-elf.bin");
    await writeFile(path, Buffer.from("not an elf"));
    await assert.rejects(
      () => unpackEboot(PSP_HEADER, { overridePath: path }),
      EbootDecryptionError,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("decryptEboot rejects unrecognized magic", async () => {
  await assert.rejects(() => decryptEboot(Buffer.from("nope")), EbootDecryptionError);
});

test("unpackEboot surfaces a clear error when pspdecrypt isn't found", async () => {
  await assert.rejects(
    () => unpackEboot(PSP_HEADER, { pspdecryptBin: "definitely-not-a-real-binary-xyz" }),
    (err: unknown) => {
      assert.ok(err instanceof EbootDecryptionError);
      assert.match(err.message, /not found on PATH/);
      return true;
    },
  );
});

test("decryptEboot decrypts a game EBOOT in-process, without pspdecrypt", async () => {
  const elf = Buffer.concat([ELF_HEADER, Buffer.alloc(3000, 7)]);
  const result = await unpackEboot(encryptGameEboot(elf), {
    pspdecryptBin: "definitely-not-a-real-binary-xyz",
  });
  assert.deepEqual(result, elf);
});

test("decryptEboot says why it couldn't decrypt", async () => {
  const raw = encryptGameEboot(Buffer.concat([ELF_HEADER, Buffer.alloc(100)]));
  raw.writeUInt32LE(0x12345678, 0xd0);
  await assert.rejects(
    () => decryptEboot(raw),
    /Couldn't decrypt EBOOT.BIN: Unknown EBOOT tag 0x12345678/,
  );
});

async function withPath<T>(pathValue: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.PATH;
  process.env.PATH = pathValue;
  try {
    return await fn();
  } finally {
    if (previous === undefined) {
      delete process.env.PATH;
    } else {
      process.env.PATH = previous;
    }
  }
}

test(
  "unpackEboot reports not found on PATH even when a PATH directory is unreadable",
  { skip: process.platform === "win32" },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "mhfu-extract-path-"));
    const unreadable = join(root, "unreadable");
    await mkdir(unreadable);
    await chmod(unreadable, 0o000);
    try {
      await withPath([unreadable, root].join(delimiter), () =>
        assert.rejects(
          () => unpackEboot(PSP_HEADER, { pspdecryptBin: "definitely-not-a-real-binary-xyz" }),
          (err: unknown) => {
            assert.ok(err instanceof EbootDecryptionError);
            assert.match(err.message, /not found on PATH/);
            return true;
          },
        ),
      );
    } finally {
      await chmod(unreadable, 0o755);
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "unpackEboot reports an execution error when pspdecrypt exists without execute permission",
  { skip: process.platform === "win32" },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "mhfu-extract-noexec-"));
    const binPath = join(dir, "fake-pspdecrypt");
    await writeFile(binPath, "#!/bin/sh\nexit 0\n", { mode: 0o644 });
    try {
      await withPath(dir, () =>
        assert.rejects(
          () => unpackEboot(PSP_HEADER, { pspdecryptBin: "fake-pspdecrypt" }),
          (err: unknown) => {
            assert.ok(err instanceof EbootDecryptionError);
            assert.doesNotMatch(err.message, /not found on PATH/);
            assert.match(err.message, /failed to decrypt EBOOT\.BIN:.*EACCES/);
            return true;
          },
        ),
      );
      await assert.rejects(
        () => unpackEboot(PSP_HEADER, { pspdecryptBin: binPath }),
        (err: unknown) => {
          assert.ok(err instanceof EbootDecryptionError);
          assert.doesNotMatch(err.message, /not found on PATH/);
          assert.match(err.message, /failed to decrypt EBOOT\.BIN:.*EACCES/);
          return true;
        },
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test(
  "unpackEboot finds an executable pspdecrypt on PATH after unreadable or non-executable entries",
  { skip: process.platform === "win32" },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "mhfu-extract-resolve-"));
    const unreadable = join(root, "unreadable");
    const nonexec = join(root, "nonexec");
    const valid = join(root, "valid");
    await mkdir(unreadable);
    await mkdir(nonexec);
    await mkdir(valid);
    await writeFile(join(nonexec, "fake-pspdecrypt"), "#!/bin/sh\nexit 1\n", { mode: 0o644 });
    await writeFile(
      join(valid, "fake-pspdecrypt"),
      "#!/bin/sh\nprintf '\\177ELF\\000\\000\\000\\000' > \"$2\"\n",
      { mode: 0o755 },
    );
    await chmod(unreadable, 0o000);
    try {
      const result = await withPath([unreadable, nonexec, valid].join(delimiter), () =>
        unpackEboot(PSP_HEADER, { pspdecryptBin: "fake-pspdecrypt" }),
      );
      assert.deepEqual(result, ELF_HEADER);
    } finally {
      await chmod(unreadable, 0o755);
      await rm(root, { recursive: true, force: true });
    }
  },
);
