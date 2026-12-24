import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { comments } from './comments.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
test('le lexer distingue commentaires, chaînes, gabarits et expressions régulières', () => {
  const src = [
    "const a = '// pas'; // oui",
    'const b = `/* pas ${"//"} ${`${1} // pas`}`;',
    'const c = x.replace(/\\/\\//g, "") / 2; /* oui */',
    'const d = /[/]/.test(e);',
    'return /a/;',
    '/* oui',
    '*/',
  ].join('\n');
  assert.deepEqual(comments(src), [1, 3, 6]);
});

test('aucun commentaire dans les scripts du générateur', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.mjs'));
  assert.ok(files.length >= 4);
  const offenders = files.flatMap((f) =>
    comments(fs.readFileSync(path.join(DIR, f), 'utf8')).map((l) => `${f}:${l}`),
  );
  assert.deepEqual(offenders, []);
});
