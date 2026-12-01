import fs from "node:fs";

/** The GLB's JSON chunk and BIN chunk. */
function readGlb(file: string) {
  const b = fs.readFileSync(file);
  let off = 12;
  let json: {
    images?: unknown;
    textures?: unknown;
    samplers?: unknown;
    materials?: unknown;
    extensionsUsed?: string[];
    extensionsRequired?: string[];
    meshes?: { primitives?: { material?: number }[] }[];
  } | null = null;
  let bin: Buffer = Buffer.alloc(0);
  while (off < b.length) {
    const len = b.readUInt32LE(off);
    const type = b.readUInt32LE(off + 4);
    const body = b.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(body.toString("utf8"));
    if (type === 0x004e4942) bin = body;
    off += 8 + len;
  }
  if (!json) throw new Error(`${file}: no JSON chunk`);
  return { json, bin };
}

/** A GLB with textures and materials removed, so three's loader needs no Image. */
export function glbWithoutTextures(file: string): ArrayBuffer {
  const { json, bin } = readGlb(file);
  delete json.images;
  delete json.textures;
  delete json.samplers;
  delete json.materials;
  json.extensionsUsed = (json.extensionsUsed ?? []).filter(
    (e) => e !== "EXT_texture_webp" && e !== "KHR_texture_transform",
  );
  json.extensionsRequired = (json.extensionsRequired ?? []).filter(
    (e) => e !== "EXT_texture_webp" && e !== "KHR_texture_transform",
  );
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) delete prim.material;
  }
  let jsonBytes = Buffer.from(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const binBytes = Buffer.concat([bin, Buffer.alloc(binPad)]);
  const total = 12 + 8 + jsonBytes.length + 8 + binBytes.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBytes.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonBytes.copy(out, 20);
  const binStart = 20 + jsonBytes.length;
  out.writeUInt32LE(binBytes.length, binStart);
  out.writeUInt32LE(0x004e4942, binStart + 4);
  binBytes.copy(out, binStart + 8);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
