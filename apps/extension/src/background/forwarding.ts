import {
  type ForwardItem,
  type Item,
  type Quote,
  type TransferView,
  filesOf,
  parseChannel,
} from '../shared/api';
import { OtFailure, detailOf, failedWith } from '../shared/failure';
import { forwardOrder } from '../shared/forward';
import { postSummary } from '../shared/post';
import { type ErrorKind, kindOf } from '../shared/user-error';

export const FORWARD_COPIES = 'outgoing/forward';
const MESSAGE = 'Message';
const AWAKE_MS = 10_000;
const MAX_SLOWDOWNS = 5;
const PASSING: readonly ErrorKind[] = ['interrupted', 'internal'];

export interface Pace {
  burst: number;
  perMinute: number;
  restMs: number;
  slowedMs: number;
  doubtMs: number;
}

export const DEFAULT_PACE: Pace = {
  burst: 60,
  perMinute: 60,
  restMs: 10_000,
  slowedMs: 60_000,
  doubtMs: 1_000,
};

export interface ForwardFile {
  msgId: string;
  blobId: string;
  name: string;
  mime: string;
  size: number;
  thumb?: string;
  durationMs?: number;
  mine?: boolean;
  cached?: boolean;
  alone?: boolean;
}

export interface ForwardMessage {
  msgId?: string;
  name: string;
  text?: string;
  files: ForwardFile[];
  gone?: boolean;
  reply?: Quote;
}

export interface SealedForward {
  item: Item;
  envs: string[];
}

export interface ForwardStep {
  id: string;
  to: string;
  message: string;
  paths: string[];
  sealed?: SealedForward;
  error?: string;
  errorKind?: ErrorKind;
}

export interface ForwardPlan {
  messages: Record<string, ForwardMessage>;
  steps: ForwardStep[];
}

const EMPTY: ForwardPlan = { messages: {}, steps: [] };

function partOf(item: Item, only: string[] | undefined): ForwardMessage {
  const files = filesOf(item).filter((f) => !only || only.includes(f.blobId));
  const text = only || item.file || !item.body.trim() ? undefined : item.body;
  const [first] = files;
  const name = !first ? MESSAGE : files.length === 1 ? first.name : postSummary(files);
  if (only && files.length < new Set(only).size) return { msgId: item.msgId, name, files: [] };
  return {
    msgId: item.msgId,
    name,
    ...(text === undefined ? {} : { text }),
    files: files.map((f) => ({
      msgId: item.msgId,
      blobId: f.blobId,
      name: f.name,
      mime: f.mime,
      size: f.size,
      ...(f.thumb ? { thumb: f.thumb } : {}),
      ...(f.durationMs !== undefined ? { durationMs: f.durationMs } : {}),
      ...(item.outgoing ? { mine: true } : {}),
      ...(f.cached ? { cached: true } : {}),
      ...(item.file ? { alone: true } : {}),
    })),
  };
}

export function forwardParts(
  items: readonly ForwardItem[],
  history: readonly Item[],
): ForwardMessage[] {
  const wanted = new Map(items.map((i) => [i.msgId, i.blobIds]));
  const found = forwardOrder(history.filter((i) => wanted.has(i.msgId)));
  const lost = wanted.size - found.length;
  return [
    ...Array.from({ length: lost }, (): ForwardMessage => ({ name: MESSAGE, files: [] })),
    ...found.map((i) => partOf(i, wanted.get(i.msgId))),
  ];
}

export function forwardPlan(
  messages: readonly ForwardMessage[],
  channels: readonly string[],
  note: string,
  newId: () => string = () => crypto.randomUUID(),
): ForwardPlan {
  const text = note.trim();
  const all = [...messages, ...(text ? [{ name: MESSAGE, text, files: [] }] : [])].map(
    (m): [string, ForwardMessage] => [newId(), m],
  );
  return {
    messages: Object.fromEntries(all),
    steps: [...new Set(channels)].flatMap((to) =>
      all.map(([message, m]) => ({
        id: `forward-${newId()}`,
        to,
        message,
        paths: m.files.map(() => `${FORWARD_COPIES}/${newId()}`),
      })),
    ),
  };
}

function join(a: ForwardPlan, b: ForwardPlan): ForwardPlan {
  return { messages: { ...a.messages, ...b.messages }, steps: [...a.steps, ...b.steps] };
}

function withSteps(plan: ForwardPlan, steps: ForwardStep[]): ForwardPlan {
  const used = new Set(steps.map((s) => s.message));
  const messages = Object.entries(plan.messages).filter(([key]) => used.has(key));
  return { messages: Object.fromEntries(messages), steps };
}

function without(plan: ForwardPlan, id: string): ForwardPlan {
  return withSteps(
    plan,
    plan.steps.filter((s) => s.id !== id),
  );
}

function patched(plan: ForwardPlan, id: string, change: Partial<ForwardStep>): ForwardPlan {
  if (!plan.steps.some((s) => s.id === id)) return plan;
  return { ...plan, steps: plan.steps.map((s) => (s.id === id ? { ...s, ...change } : s)) };
}

function deletedElsewhere(): OtFailure {
  return new OtFailure('file_expired', 'message supprimé pendant son transfert');
}

const NO_ERROR = { error: undefined, errorKind: undefined };

export function envelopeId(env: string): string {
  return (JSON.parse(env) as { msg_id: string }).msg_id;
}

export class ForwardRun {
  done = 0;
  over = false;
  readonly kept: string[] = [];
  copying: Promise<void> = Promise.resolve();
  private stop: (e: Error) => void = () => undefined;
  readonly stopped = new Promise<never>((_, reject) => (this.stop = reject));

  constructor(
    readonly id: string,
    private readonly onProgress: () => void,
  ) {
    this.stopped.catch(() => undefined);
  }

  progress(done: number): void {
    this.done = done;
    this.onProgress();
  }

  cancel(): void {
    this.over = true;
    this.stop(new OtFailure('interrupted', 'transfert annulé'));
  }

  check(): void {
    if (this.over) throw new OtFailure('interrupted', 'transfert annulé');
  }
}

export interface ForwardHost {
  write(task: () => Promise<void>): Promise<void>;
  history(): Promise<Item[]>;
  save(plan: ForwardPlan | undefined): Promise<void>;
  online(): boolean;
  informed(): boolean;
  seal(message: ForwardMessage, step: ForwardStep, run: ForwardRun): Promise<SealedForward>;
  commit(sealed: SealedForward, paths: readonly string[]): Promise<void>;
  withdraw(item: Item): Promise<void>;
  settle(item: Item): Promise<void>;
  limited(): boolean;
  release(kept: readonly string[]): void;
  erase(path: string): Promise<void>;
  abandon(path: string, size: number): Promise<void>;
  prune(): void;
  changed(): void;
  stayAwake(): void;
  log(message: string, error?: unknown): void;
}

export class Forwarding {
  private plan = EMPTY;
  private active?: ForwardRun;
  private working = false;
  private closed = false;
  private readonly queued = new Set<string>();
  private readonly dropped = new Set<string>();
  private swept: Promise<void> = Promise.resolve();
  private readonly pace: Pace;
  private budget: { left: number; at: number };
  private resting = false;
  private rest?: ReturnType<typeof setTimeout>;
  private slowdowns = 0;

  constructor(
    private readonly host: ForwardHost,
    pace: Partial<Pace> = {},
  ) {
    this.pace = { ...DEFAULT_PACE, ...pace };
    this.budget = { left: this.pace.burst, at: Date.now() };
  }

  load(plan: ForwardPlan): void {
    this.plan = plan;
  }

  sweep(): Promise<void> {
    this.swept = this.erase([FORWARD_COPIES]);
    return this.swept;
  }

  busy(): boolean {
    return this.working;
  }

  has(id: string): boolean {
    return this.step(id) !== undefined;
  }

  blobIds(): string[] {
    return [
      ...Object.values(this.plan.messages).flatMap((m) => m.files),
      ...this.plan.steps.flatMap((s) => (s.sealed ? filesOf(s.sealed.item) : [])),
    ].map((f) => f.blobId);
  }

  fileSources(): Set<string> {
    const files = Object.values(this.plan.messages).flatMap((m) => m.files);
    return new Set(files.map((f) => f.msgId));
  }

  views(): TransferView[] {
    return this.plan.steps.flatMap((s): TransferView[] => {
      const { name, files } = this.messageOf(s);
      const run = this.active?.id === s.id ? this.active : undefined;
      const waiting = !s.errorKind && !run && this.blocked(s);
      if (!s.errorKind && !waiting && (s.sealed || files.length === 0)) return [];
      return [
        {
          id: s.id,
          direction: 'up',
          name,
          done: run?.done ?? 0,
          total: files.reduce((n, f) => n + f.size, 0),
          channel: s.to,
          ...(s.errorKind ? { error: s.error, errorKind: s.errorKind } : {}),
          ...(waiting ? { error: 'en attente de la connexion', errorKind: 'offline' } : {}),
        },
      ];
    });
  }

  add(items: readonly ForwardItem[], to: readonly string[], note: string): Promise<void> {
    return this.append(async () =>
      forwardPlan(forwardParts(items, await this.host.history()), to, note),
    );
  }

  hold(text: string, to: string, reply?: Quote): Promise<void> {
    const message = { name: MESSAGE, text, files: [], ...(reply ? { reply } : {}) };
    return this.append(async () => forwardPlan([message], [to], ''));
  }

  async requote(change: (quote: Quote) => Quote): Promise<void> {
    const quotes = Object.values(this.plan.messages).flatMap((m) => m.reply ?? []);
    if (quotes.every((q) => change(q) === q)) return;
    await this.edit((plan) => ({
      ...plan,
      messages: Object.fromEntries(
        Object.entries(plan.messages).map(([key, m]) => [
          key,
          m.reply ? { ...m, reply: change(m.reply) } : m,
        ]),
      ),
    }));
  }

  private async append(added: () => Promise<ForwardPlan>): Promise<void> {
    await this.host.write(async () => {
      const next = join(this.plan, await added());
      await this.host.save(next);
      this.plan = next;
    });
    this.host.changed();
    void this.run();
  }

  async resume(relayAccess: boolean): Promise<void> {
    if (relayAccess && this.plan.steps.some((s) => s.errorKind === 'relay_access')) {
      await this.edit((plan) => ({
        ...plan,
        steps: plan.steps.map((s) => (s.errorKind === 'relay_access' ? { ...s, ...NO_ERROR } : s)),
      }));
    }
    await this.run();
  }

  async run(): Promise<void> {
    if (this.working || this.closed || !this.next()) return;
    this.working = true;
    this.host.stayAwake();
    const awake = setInterval(() => this.host.stayAwake(), AWAKE_MS);
    try {
      await this.swept;
      for (let step = this.next(); step; step = this.next()) {
        if (this.overPace()) this.restFor(this.pace.restMs);
        else await this.serve(step);
      }
    } finally {
      clearInterval(awake);
      this.working = false;
    }
  }

  async retry(id: string): Promise<void> {
    if (this.active?.id === id) throw new OtFailure('busy', 'transfert déjà en cours');
    this.queued.delete(id);
    this.slowdowns = 0;
    this.wake();
    await this.edit((plan) => patched(plan, id, NO_ERROR));
    void this.run();
  }

  async cancel(id: string): Promise<void> {
    const step = this.step(id);
    if (!step) return;
    await this.stopSteps([step], (plan) => without(plan, id));
    this.queued.delete(id);
    if (step.sealed) await this.host.settle(step.sealed.item);
  }

  async forget(ids: ReadonlySet<string>, keysLost: boolean): Promise<void> {
    const isLost = (m: ForwardMessage) =>
      keysLost && m.files.length > 0 && m.msgId !== undefined && ids.has(m.msgId);
    const { messages, steps } = this.plan;
    const failing = steps.filter((s) => !s.sealed && isLost(this.messageOf(s)));
    const erased = steps.some((s) => s.sealed && ids.has(s.sealed.item.msgId));
    if (!erased && !Object.values(messages).some(isLost)) return;
    const failed = new Set(failing.map((s) => s.id));
    await this.stopSteps(failing, (plan) => ({
      messages: Object.fromEntries(
        Object.entries(plan.messages).map(([key, m]) => [
          key,
          isLost(m) ? { name: m.name, files: [], gone: true } : m,
        ]),
      ),
      steps: plan.steps
        .filter((s) => !(s.sealed && ids.has(s.sealed.item.msgId)))
        .map((s) => (failed.has(s.id) ? { ...s, ...failedWith(deletedElsewhere()) } : s)),
    }));
  }

  async accepted(msgId: string): Promise<void> {
    const step = this.sealedAs(msgId);
    if (!step?.sealed) return;
    this.slowdowns = 0;
    const envs = step.sealed.envs.filter((env) => envelopeId(env) !== msgId);
    if (envs.length === 0) await this.drop(step.id);
    else {
      const sealed = { ...step.sealed, envs };
      await this.edit((plan) => patched(plan, step.id, { sealed }));
    }
  }

  async refused(msgId: string, error: unknown, tooFast = false): Promise<void> {
    const step = this.sealedAs(msgId);
    if (!step?.sealed) return;
    if (tooFast && this.slowDown(step.id)) return;
    const { item } = step.sealed;
    if (tooFast || (item.awaited?.length ?? 1) > 1) {
      const shown = tooFast ? new OtFailure('interrupted', detailOf(error)) : error;
      await this.edit((plan) => patched(plan, step.id, failedWith(shown)));
      return;
    }
    await this.edit((plan) => patched(plan, step.id, { ...failedWith(error), sealed: undefined }));
    await this.host.withdraw(item);
  }

  async reset(): Promise<void> {
    for (const { id } of this.plan.steps) this.dropped.add(id);
    this.active?.cancel();
    this.queued.clear();
    this.slowdowns = 0;
    this.wake();
    await this.host.write(async () => {
      this.plan = EMPTY;
      await this.host.save(undefined);
    });
    this.dropped.clear();
    await this.sweep();
  }

  close(): void {
    this.closed = true;
    this.wake();
    this.active?.cancel();
  }

  private slowDown(id: string): boolean {
    if (!this.resting) this.slowdowns += 1;
    if (this.slowdowns > MAX_SLOWDOWNS) return false;
    this.queued.delete(id);
    this.restFor(this.pace.slowedMs);
    return true;
  }

  private overPace(): boolean {
    if (!this.host.limited()) return false;
    const { burst, perMinute } = this.pace;
    const now = Date.now();
    const gained = ((now - this.budget.at) * perMinute) / 60_000;
    this.budget = { left: Math.min(burst, this.budget.left + gained), at: now };
    return this.budget.left < 1;
  }

  private restFor(ms: number): void {
    this.wake();
    this.resting = true;
    this.rest = setTimeout(() => {
      this.resting = false;
      void this.run();
    }, ms);
  }

  private wake(): void {
    clearTimeout(this.rest);
    this.resting = false;
  }

  private step(id: string): ForwardStep | undefined {
    return this.plan.steps.find((s) => s.id === id);
  }

  private messageOf(step: ForwardStep): ForwardMessage {
    return this.plan.messages[step.message] ?? { name: MESSAGE, files: [] };
  }

  private sealedAs(msgId: string): ForwardStep | undefined {
    return this.plan.steps.find((s) => s.sealed?.envs.some((env) => envelopeId(env) === msgId));
  }

  private next(): ForwardStep | undefined {
    if (this.closed || this.resting) return undefined;
    const step = this.plan.steps.find(
      (s) => !s.errorKind && !this.dropped.has(s.id) && !(s.sealed && this.queued.has(s.id)),
    );
    return step && this.blocked(step) ? undefined : step;
  }

  private blocked(step: ForwardStep): boolean {
    if (step.sealed || this.host.online()) return false;
    const { files, reply } = this.messageOf(step);
    if (files.length > 0) return true;
    return !this.host.informed() && (!!reply || parseChannel(step.to).user !== undefined);
  }

  private async serve(step: ForwardStep): Promise<void> {
    const run = new ForwardRun(step.id, () => this.host.changed());
    this.active = run;
    const { files } = this.messageOf(step);
    let sealing: Promise<unknown> = Promise.resolve();
    try {
      let sealed = step.sealed;
      if (!sealed) {
        if (this.messageOf(step).gone) throw deletedElsewhere();
        const work = this.host.seal(this.messageOf(step), step, run);
        sealing = work.catch(() => undefined);
        sealed = await Promise.race([work, run.stopped]);
        const ready = sealed;
        await this.edit((plan) => patched(plan, step.id, { sealed: ready }));
        run.check();
      }
      this.queued.add(step.id);
      this.budget.left -= sealed.envs.length;
      await this.host.commit(sealed, step.paths);
    } catch (e) {
      this.queued.delete(step.id);
      if (!run.over && PASSING.includes(kindOf(e))) await this.outliveShutdown();
      if (!run.over && !this.waits(step.id, e)) await this.fail(step.id, e);
    } finally {
      void sealing.then(() => {
        this.host.release(run.kept);
        if (run.over || run.kept.length > 0) this.host.prune();
        if (run.over && !this.closed) this.abandon(step.paths, files);
      });
      await run.copying.catch(() => undefined);
      await this.erase(step.paths);
      this.active = undefined;
    }
  }

  private outliveShutdown(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, this.pace.doubtMs));
  }

  private waits(id: string, error: unknown): boolean {
    const step = this.step(id);
    const kind = kindOf(error);
    if (!step || step.sealed || !['offline', 'interrupted'].includes(kind)) return false;
    if (this.blocked(step)) return true;
    if (kind !== 'offline' || this.host.informed()) return false;
    this.restFor(this.pace.restMs);
    return true;
  }

  private async fail(id: string, error: unknown): Promise<void> {
    this.host.log('message non transféré', error);
    const change = (plan: ForwardPlan) => patched(plan, id, failedWith(error));
    try {
      await this.edit(change);
    } catch (e) {
      this.host.log('échec d’un transfert non rangé', e);
      this.plan = change(this.plan);
      this.host.changed();
    }
  }

  private async stopSteps(
    steps: readonly ForwardStep[],
    change: (plan: ForwardPlan) => ForwardPlan,
  ): Promise<void> {
    const files = steps.map((s) => this.messageOf(s).files);
    const ids = steps.map((s) => s.id);
    for (const id of ids) this.dropped.add(id);
    if (this.active && ids.includes(this.active.id)) this.active.cancel();
    try {
      await this.edit((before) => {
        const plan = change(before);
        return withSteps(plan, plan.steps);
      });
      this.host.prune();
    } finally {
      for (const id of ids) this.dropped.delete(id);
    }
    void this.run();
    for (const [i, step] of steps.entries()) {
      await this.erase(step.paths);
      this.abandon(step.paths, files[i] ?? []);
    }
  }

  private async drop(id: string): Promise<void> {
    await this.edit((plan) => without(plan, id));
    this.queued.delete(id);
    this.host.prune();
  }

  private async edit(change: (plan: ForwardPlan) => ForwardPlan): Promise<void> {
    await this.host.write(async () => {
      const next = change(this.plan);
      if (this.closed || next === this.plan) return;
      await this.host.save(next.steps.length > 0 ? next : undefined);
      this.plan = next;
    });
    this.host.changed();
  }

  private abandon(paths: readonly string[], files: readonly ForwardFile[]): void {
    for (const [i, path] of paths.entries()) {
      void this.host
        .abandon(path, files[i]?.size ?? 0)
        .catch((e: unknown) => this.host.log('dépôt annulé', e));
    }
  }

  private async erase(paths: readonly string[]): Promise<void> {
    for (const path of paths) {
      try {
        await this.host.erase(path);
      } catch (e) {
        this.host.log('copie d’un transfert non effacée', e);
      }
    }
  }
}
