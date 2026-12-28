import { Injectable, signal } from '@angular/core';

import { MAX_POST_FILES, isPhoto, isVideo } from '../shared/post';
import type { UserError } from '../shared/user-error';

export interface Attached {
  id: string;
  file: File;
  video: boolean;
  url?: string;
}

export class Draft {
  readonly text = signal('');
  readonly files = signal<readonly Attached[]>([]);
  readonly busy = signal(false);
  readonly notice = signal<string | undefined>(undefined);
  readonly error = signal<UserError | undefined>(undefined);

  add(files: readonly File[]): void {
    const room = MAX_POST_FILES - this.files().length;
    const added = files.slice(0, Math.max(room, 0)).map((file): Attached => ({
      id: crypto.randomUUID(),
      file,
      video: isVideo(file.type),
      url: isPhoto(file.type) ? URL.createObjectURL(file) : undefined,
    }));
    this.files.update((list) => [...list, ...added]);
  }

  append(text: string): void {
    if (text.trim()) this.text.update((mine) => (mine.trim() ? `${mine}\n${text}` : text));
  }

  drop(gone: readonly Attached[]): void {
    this.files.update((list) => list.filter((f) => !gone.includes(f)));
  }

  release(gone: readonly Attached[]): void {
    const kept = this.files();
    for (const f of gone) if (f.url && !kept.includes(f)) URL.revokeObjectURL(f.url);
  }
}

@Injectable({ providedIn: 'root' })
export class Drafts {
  private readonly drafts = new Map<string, Draft>();

  of(channel: string): Draft {
    let draft = this.drafts.get(channel);
    if (!draft) this.drafts.set(channel, (draft = new Draft()));
    return draft;
  }

  clear(): void {
    this.drafts.clear();
  }
}
