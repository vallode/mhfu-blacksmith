/** A plain quest file (events.ts) of `size` bytes with this ID, its other bytes `fill`. */
export function questFile(id: number, size = 2500, fill = 0x33): Uint8Array {
  const q = new Uint8Array(size).fill(fill);
  const view = new DataView(q.buffer);
  view.setUint32(0, 0x4c, true);
  view.setUint32(4, 0x47444e32, true);
  view.setUint16(100, id, true);
  return q;
}
