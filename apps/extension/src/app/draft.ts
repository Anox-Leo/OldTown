import { Injectable, signal } from '@angular/core';

import { MAX_POST_FILES, isPhoto, isVideo } from '../shared/post';
import type { Quote } from '../shared/api';
import { unquoted } from '../shared/deletion';
import type { UserError } from '../shared/user-error';

export interface Attached {
  id: string;
  file: File;
  video: boolean;
  url?: string;
}

const joined = (first: string, then: string) => {
  if (!then.trim()) return first;
  return first.trim() ? `${first}\n${then}` : then;
};

export class Draft {
  readonly text = signal('');
  readonly files = signal<readonly Attached[]>([]);
  readonly reply = signal<Quote | undefined>(undefined);
  readonly busy = signal(false);
  readonly notice = signal<string | undefined>(undefined);
  readonly error = signal<UserError | undefined>(undefined);
  private late = '';
  private lateReply?: Quote;

  constructor(private readonly gone: ReadonlySet<string> = new Set()) {}

  async during(work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await work();
    } finally {
      this.busy.set(false);
      const late = this.late;
      this.late = '';
      this.append(late);
      const reply = this.lateReply;
      this.lateReply = undefined;
      this.answer(reply);
    }
  }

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
    if (this.busy()) this.late = joined(this.late, text);
    else this.text.update((mine) => joined(mine, text));
  }

  answer(quote: Quote | undefined): void {
    if (!quote) return;
    if (this.busy()) this.lateReply = quote;
    else this.reply.set(unquoted(quote, this.gone));
  }

  forgetQuoted(): void {
    this.reply.update((quote) => unquoted(quote, this.gone));
  }

  putBack(text: string, files: readonly Attached[], reply?: Quote): void {
    this.text.update((now) => joined(text, now));
    this.files.update((list) => [...files, ...list]);
    this.reply.update((now) => now ?? unquoted(reply, this.gone));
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
  private readonly gone = new Set<string>();

  of(channel: string): Draft {
    let draft = this.drafts.get(channel);
    if (!draft) this.drafts.set(channel, (draft = new Draft(this.gone)));
    return draft;
  }

  forget(ids: ReadonlySet<string>): void {
    for (const id of ids) this.gone.add(id);
    for (const draft of this.drafts.values()) draft.forgetQuoted();
  }

  clear(): void {
    this.drafts.clear();
  }
}
