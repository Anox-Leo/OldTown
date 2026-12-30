import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE = fileURLToPath(new URL('..', import.meta.url));
export const CODE = 'ot2-aeaqcaibaeaqcaibaebaeaqcaibaeaqcaibaeaqcaibpwa452idw7v37vlnsg4as4rlli';
export const OTHER_NETWORK = 'ot2-aeaqcaibaeaqcaibaebaeaqcaibaeaqcaibaeaqcaibagaydambqgaydambqgaydambqg';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.json': 'application/json',
};

export function readHeaders() {
  const rules = [];
  for (const line of fs.readFileSync(path.join(SITE, '_headers'), 'utf8').split('\n')) {
    if (line.startsWith('/')) rules.push({ path: line.trim(), headers: {} });
    else if (line.trim()) {
      const [, name, value] = /^\s+([^:]+): (.+)$/.exec(line);
      rules.at(-1).headers[name] = value;
    }
  }
  return rules;
}

export function headersFor(url) {
  const matches = (rule) => (rule.endsWith('*') ? url.startsWith(rule.slice(0, -1)) : url === rule);
  return Object.assign(
    {},
    ...readHeaders()
      .filter((r) => matches(r.path))
      .map((r) => r.headers),
  );
}

export function serve({ port = 0, withHeaders = true, frame = '' } = {}) {
  const server = http.createServer((request, response) => {
    const url = decodeURIComponent(new URL(`http://localhost${request.url}`).pathname);
    if (frame && url === '/hote') {
      response.writeHead(200, { 'Content-Type': TYPES['.html'] });
      response.end(`<iframe src="${frame}"></iframe>`);
      return;
    }
    const file = path.join(SITE, url.endsWith('/') ? `${url}index.html` : url);
    const hidden =
      url.startsWith('/tests/') ||
      url === '/CLAUDE.md' ||
      url === '/publish.mjs' ||
      !file.startsWith(SITE);
    const found = !hidden && fs.existsSync(file) && fs.statSync(file).isFile();
    const body = fs.readFileSync(found ? file : path.join(SITE, '404.html'));
    response.writeHead(found ? 200 : 404, {
      'Content-Type': found ? (TYPES[path.extname(file)] ?? 'text/plain') : TYPES['.html'],
      ...(withHeaders ? headersFor(url) : {}),
    });
    response.end(body);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
