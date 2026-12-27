import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const PAGE = `<!doctype html><title>page</title><h1>page</h1>
<input autocomplete="one-time-code"><a href="/cible">lien</a><img src="/image.png">`;

export interface Site {
  at(page: string): string;
  close(): void;
}

export async function startSite(): Promise<Site> {
  const icon = readFileSync(path.resolve(__dirname, '../public/icons/icon-48.png'));
  const server = createServer((req, res) => {
    const image = req.url === '/image.png';
    res.setHeader('Content-Type', image ? 'image/png' : 'text/html; charset=utf-8');
    res.end(image ? icon : PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { at: (page) => `http://127.0.0.1:${port}/${page}`, close: () => server.close() };
}
