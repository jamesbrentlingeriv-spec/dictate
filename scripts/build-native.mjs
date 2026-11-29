import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

if (process.platform !== 'linux') {
  console.log('Skipping Linux native helper build on non-Linux platform.');
  process.exit(0);
}

const srcPath = path.join(rootDir, 'native', 'linux-paste.c');
const outDir = path.join(rootDir, 'build', 'bin');
const outPath = path.join(outDir, 'linux-paste');

fs.mkdirSync(outDir, { recursive: true });

console.log(`Compiling ${srcPath} -> ${outPath}`);
execFileSync('gcc', ['-O2', '-Wall', '-Wextra', '-o', outPath, srcPath, '-ldl'], {
  stdio: 'inherit'
});
fs.chmodSync(outPath, 0o755);
console.log('Built native Linux X11 paste helper successfully.');
