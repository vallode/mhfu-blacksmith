/** FNV-1a (32-bit) over `bytes`, each taken as its low 8 bits. */
export function fnv1a(bytes: Iterable<number>): number {
  let hash = 0x811c9dc5;
  if (bytes instanceof Uint8Array || Array.isArray(bytes)) {
    // By index: megabytes go through here, and an iterator is several times slower.
    const data: ArrayLike<number> = bytes;
    for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ (data[i]! & 0xff), 0x01000193);
  } else {
    for (const byte of bytes) hash = Math.imul(hash ^ (byte & 0xff), 0x01000193);
  }
  return hash >>> 0;
}
