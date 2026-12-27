import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Site {
  at(page: string): string;
  close(): void;
}

export async function startSite(): Promise<Site> {
  const server = createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      '<!doctype html><title>page</title><input autocomplete="one-time-code"><a href="/cible">lien</a>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { at: (page) => `http://127.0.0.1:${port}/${page}`, close: () => server.close() };
}
