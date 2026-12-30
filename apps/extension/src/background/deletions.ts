import { envelopeId } from './forwarding';

export const ANSWER_MS = 10_000;

export interface Deletion {
  env: string;
  ids: string[];
  user: string;
}

export interface DeletionHost {
  write(task: () => Promise<void>): Promise<void>;
  save(list: readonly Deletion[]): Promise<void>;
  queued(): Promise<string[]>;
  queue(env: string): Promise<unknown>;
  erase(ids: readonly string[]): Promise<void>;
  refused(deletion: Deletion, error: unknown): void;
  changed(): void;
  log(message: string, error?: unknown): void;
}

type Settle = (outcome: { error?: unknown }) => void;

export class Deletions {
  private list: readonly Deletion[] = [];
  private readonly awaited = new Map<string, Settle>();

  constructor(
    private readonly host: DeletionHost,
    private readonly answerMs = ANSWER_MS,
  ) {}

  load(list: readonly Deletion[]): void {
    this.list = list;
  }

  waiting(): string[] {
    return this.list.filter((d) => !this.awaited.has(envelopeId(d.env))).flatMap((d) => d.ids);
  }

  async send(deletion: Deletion): Promise<void> {
    const id = envelopeId(deletion.env);
    const outcome = new Promise<{ error?: unknown }>((resolve) => {
      const timer = setTimeout(() => this.settle(id), this.answerMs);
      this.awaited.set(id, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
    });
    try {
      await this.edit((list) => [...list, deletion]);
      await this.host.queue(deletion.env);
    } catch (error) {
      await this.remove(id);
      this.settle(id, { error });
    }
    const result = await outcome;
    this.host.changed();
    if ('error' in result) throw result.error;
  }

  async resume(): Promise<void> {
    if (this.list.length === 0) return;
    const queued = new Set((await this.host.queued()).map(envelopeId));
    for (const { env } of this.list) {
      const id = envelopeId(env);
      if (!queued.has(id) && !this.awaited.has(id)) await this.host.queue(env);
    }
  }

  async accepted(msgId: string): Promise<void> {
    const deletion = this.find(msgId);
    if (!deletion) return;
    try {
      await this.host.erase(deletion.ids);
    } catch (error) {
      this.host.log('message supprimé chez l’autre, pas encore ici', error);
      this.settle(msgId, { error });
      return;
    }
    await this.remove(msgId);
    this.settle(msgId);
  }

  async refused(msgId: string, error: unknown): Promise<void> {
    const deletion = this.find(msgId);
    if (!deletion) return;
    await this.remove(msgId);
    if (this.awaited.has(msgId)) this.settle(msgId, { error });
    else this.host.refused(deletion, error);
  }

  interrupted(): void {
    for (const id of [...this.awaited.keys()]) this.settle(id);
  }

  reset(): void {
    this.list = [];
    this.interrupted();
  }

  private find(msgId: string): Deletion | undefined {
    return this.list.find((d) => envelopeId(d.env) === msgId);
  }

  private settle(id: string, result: { error?: unknown } = {}): void {
    const settle = this.awaited.get(id);
    this.awaited.delete(id);
    settle?.(result);
  }

  private async remove(msgId: string): Promise<void> {
    const others = (list: readonly Deletion[]) => list.filter((d) => envelopeId(d.env) !== msgId);
    try {
      await this.edit(others);
    } catch (e) {
      this.list = others(this.list);
      this.host.log('suite d’une suppression non rangée', e);
    }
  }

  private edit(change: (list: readonly Deletion[]) => readonly Deletion[]): Promise<void> {
    return this.host.write(async () => {
      const next = change(this.list);
      await this.host.save(next);
      this.list = next;
    });
  }
}
