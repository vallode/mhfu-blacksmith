/**
 * Draws `assets/ICON0.PNG`, the disc's cover art: `assets/ICON0-base.PNG`
 * with Whetstone's version in the bottom right corner.
 */
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const asset = (name: string) => fileURLToPath(new URL(`../assets/${name}`, import.meta.url));

export async function writeIcon(version: string): Promise<void> {
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="80">
    <text x="142" y="77" text-anchor="end" font-family="sans-serif" font-size="9" font-weight="bold"
      fill="#d6d0be" stroke="#080806" stroke-width="2" paint-order="stroke">${version}</text>
  </svg>`;
  await sharp(asset("ICON0-base.PNG"))
    .composite([{ input: Buffer.from(text) }])
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(asset("ICON0.PNG"));
}
