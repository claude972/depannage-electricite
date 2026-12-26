// Refait les copies légères des photos publiques et l’image de partage (à relancer si une photo change) :
//   node scripts/photos-publiques.mjs
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = fileURLToPath(new URL("../public/", import.meta.url));
for (const name of ["hero-photo-1", "hero-photo-2", "section-real-panel", "section-outlet", "section-socket"])
  for (const width of [480, 960])
    await sharp(`${root}home/${name}.jpg`).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 74 }).toFile(`${root}home/${name}-${width}.webp`);

const logo = await sharp(`${root}brand/domdepannage-logo.png`).resize({ width: 640, kernel: "lanczos3" }).png().toBuffer();
await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#ffffff" } })
  .composite([{ input: logo, gravity: "centre" }]).png({ palette: true, compressionLevel: 9 }).toFile(`${root}brand/partage.png`);
