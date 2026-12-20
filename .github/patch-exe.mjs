import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rcedit } from 'rcedit';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exePath = process.argv[2];
if (!exePath) throw new Error('Usage: node .github/patch-exe.mjs <Klever.exe>');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
const version = `${pkg.version}.0`;
await rcedit(exePath, {
  icon: path.join(root, 'icon.ico'),
  'version-string': {
    FileDescription: 'Клевер',
    ProductName: 'Клевер',
    CompanyName: pkg.author || 'swagraver-max',
    LegalCopyright: pkg.author || 'swagraver-max',
    OriginalFilename: 'Klever.exe',
    InternalName: 'Klever',
    Comments: 'Клевер — браузер для Windows'
  },
  'file-version': version,
  'product-version': version
});
console.log(`Patched ${exePath} as Клевер ${version}`);
