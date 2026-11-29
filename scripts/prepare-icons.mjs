import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const iconsDir = path.join(rootDir, 'build', 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

const mapping = [
  ['public/favicon-16x16.png', '16x16.png'],
  ['public/favicon-32x32.png', '32x32.png'],
  ['public/android-chrome-192x192.png', '192x192.png'],
  ['public/android-chrome-512x512.png', '512x512.png']
];

for (const [srcRel, dstName] of mapping) {
  const src = path.join(rootDir, srcRel);
  const dst = path.join(iconsDir, dstName);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
  }
}

console.log(`Prepared Linux icon set in ${iconsDir}`);
