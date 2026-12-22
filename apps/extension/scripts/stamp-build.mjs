import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [built, deployed] = process.argv.slice(2);
const hash = createHash('sha256');
for (const file of readdirSync(built, { recursive: true }).sort()) {
  const full = path.join(built, file);
  if (statSync(full).isFile()) hash.update(file).update(readFileSync(full));
}

const manifest = JSON.parse(readFileSync(path.join(built, 'manifest.json'), 'utf8'));
manifest.version_name = `${manifest.version} (${hash.digest('hex').slice(0, 8)})`;
const target = path.join(deployed, 'manifest.json');
writeFileSync(`${target}.new`, `${JSON.stringify(manifest, null, 2)}\n`);
renameSync(`${target}.new`, target);
