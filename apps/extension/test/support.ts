import { readFileSync } from 'node:fs';
import path from 'node:path';

import { initSync } from '../src/wasm/ot_wasm.js';
import type { ClientStorage } from '../src/background/client';
import type { FileStorage } from '../src/background/engine';
import type { KeyValue } from '../src/background/secrets';
import type { ByteSource } from '../src/background/transfer';
import type { FileSink } from '../src/shared/opfs';
import { ROOT } from './processes';

export { Peer, ROOT, Relay, binary, eventually } from './processes';

let wasmReady = false;

export function loadWasm(): void {
  if (wasmReady) return;
  const file = path.join(__dirname, '../src/wasm/ot_wasm_bg.wasm');
  initSync({ module: readFileSync(file) });
  wasmReady = true;
}

export function golden(name: string): string {
  return readFileSync(
    path.join(ROOT, `crates/ot-proto/tests/golden/${name}.json`),
    'utf8',
  ).trimEnd();
}

export function vector(name: string): Record<string, unknown> {
  const file = path.join(ROOT, `crates/ot-crypto/tests/vectors/${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
}

export class MemoryKV implements KeyValue {
  readonly items = new Map<string, unknown>();

  async get(keys: string | string[] | null): Promise<Record<string, unknown>> {
    const wanted = keys === null ? [...this.items.keys()] : Array.isArray(keys) ? keys : [keys];
    const out: Record<string, unknown> = {};
    for (const k of wanted) if (this.items.has(k)) out[k] = structuredClone(this.items.get(k));
    return out;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    for (const [k, v] of Object.entries(items)) this.items.set(k, structuredClone(v));
  }

  async remove(keys: string | string[]): Promise<void> {
    for (const k of Array.isArray(keys) ? keys : [keys]) this.items.delete(k);
  }
}

export class MemoryClientStorage implements ClientStorage {
  outbox: string[] = [];
  seen: string[] = [];
  async loadOutbox(): Promise<string[]> {
    return [...this.outbox];
  }
  async saveOutbox(envelopes: string[]): Promise<void> {
    this.outbox = [...envelopes];
  }
  async loadSeen(): Promise<string[]> {
    return [...this.seen];
  }
  async saveSeen(ids: string[]): Promise<void> {
    this.seen = [...ids];
  }
}

export class MemFiles implements FileStorage {
  readonly files = new Map<string, Uint8Array>();
  reads = 0;
  failAfter = Infinity;

  async source(p: string): Promise<ByteSource> {
    const data = this.files.get(p);
    if (!data) throw new Error(`absent : ${p}`);
    return {
      size: data.length,
      read: async (offset, length) => {
        if (++this.reads > this.failAfter) throw new Error('service worker arrêté');
        return data.slice(offset, offset + length);
      },
    };
  }

  async create(p: string): Promise<FileSink> {
    let written = new Uint8Array();
    return {
      write: async (data) => {
        const next = new Uint8Array(written.length + data.length);
        next.set(written);
        next.set(data, written.length);
        written = next;
        this.files.set(p, written);
      },
      close: async () => void this.files.set(p, written),
      abort: async () => void this.files.delete(p),
    };
  }

  async getChunk(blobId: string, index: number): Promise<Uint8Array | undefined> {
    return this.files.get(`cache/${blobId}/${index}`);
  }

  async putChunk(blobId: string, index: number, sealed: Uint8Array): Promise<void> {
    this.files.set(`cache/${blobId}/${index}`, sealed);
  }

  async removeCache(blobId: string): Promise<void> {
    for (const k of [...this.files.keys()]) {
      if (k.startsWith(`cache/${blobId}/`)) this.files.delete(k);
    }
  }

  async listCache(): Promise<string[]> {
    const ids = [...this.files.keys()]
      .filter((k) => k.startsWith('cache/'))
      .map((k) => k.split('/')[1] ?? '');
    return [...new Set(ids)];
  }

  async remove(p: string): Promise<void> {
    for (const k of [...this.files.keys()]) {
      if (k === p || k.startsWith(`${p}/`)) this.files.delete(k);
    }
  }
}
