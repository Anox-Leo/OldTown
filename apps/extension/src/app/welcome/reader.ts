import { Injectable } from '@angular/core';

import type { Frame } from './scanner';

export interface Invitation {
  text: string;
  host: string | undefined;
  guest: string | undefined;
}

interface Decoder {
  decodeQr(luma: Uint8Array, width: number, height: number): string | undefined;
  parseInvite(text: string): string;
}

@Injectable({ providedIn: 'root' })
export class ReaderService {
  private loading: Promise<Decoder> | undefined;

  load(): Promise<Decoder> {
    this.loading ??= loadDecoder().catch((e: unknown) => {
      this.loading = undefined;
      throw e;
    });
    return this.loading;
  }

  async decoder(): Promise<(frame: Frame) => string | undefined> {
    const { decodeQr } = await this.load();
    return ({ luma, width, height }) => {
      try {
        return decodeQr(luma, width, height);
      } catch {
        return undefined;
      }
    };
  }

  async invitation(text: string): Promise<Invitation | undefined> {
    const { parseInvite } = await this.load();
    let found: { host?: string; guest?: string; known: boolean };
    try {
      found = JSON.parse(parseInvite(text)) as typeof found;
    } catch {
      return undefined;
    }
    if (!found.known) return undefined;
    return { text, host: found.host, guest: found.guest };
  }
}

async function loadDecoder(): Promise<Decoder> {
  const wasm = await import('../../wasm/ot_wasm.js');
  await wasm.default({ module_or_path: chrome.runtime.getURL('wasm/ot_wasm_bg.wasm') });
  return { decodeQr: wasm.decodeQr, parseInvite: wasm.parseInvite };
}
