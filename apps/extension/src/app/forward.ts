import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';

import {
  type ForwardItem,
  type Item,
  type MemberView,
  type PersonView,
  type StateView,
  channelOf,
  parseChannel,
  photoOf,
  userChannel,
} from '../shared/api';
import { forwardedText } from '../shared/forward';
import { AvatarComponent } from './avatar';
import { BackgroundService } from './background.service';
import { type DeviceKind, avatarColor, deviceKind, initial } from './devices';
import { BriefMessages } from './errors';
import { IconComponent } from './icon';

export { canForward, forwardOrder, forwardedText } from '../shared/forward';

export interface ForwardTarget {
  channel: string;
  name: string;
  kind: DeviceKind;
  color: string;
}

export function forwardTargets(
  members: readonly MemberView[],
  items: readonly Item[],
  me: string | undefined,
  people: readonly PersonView[],
): ForwardTarget[] {
  const count = new Map<string, number>();
  const last = new Map<string, number>();
  for (const item of items) {
    const user = item.toUser ?? item.fromUser;
    const channel = user ? userChannel(user) : channelOf(item, me);
    count.set(channel, (count.get(channel) ?? 0) + 1);
    last.set(channel, Math.max(last.get(channel) ?? 0, Date.parse(item.createdAt) || 0));
  }
  const of = (m: ReadonlyMap<string, number>, t: ForwardTarget) => m.get(t.channel) ?? 0;
  const order = (a: ForwardTarget, b: ForwardTarget) =>
    of(count, b) - of(count, a) || of(last, b) - of(last, a) || a.name.localeCompare(b.name, 'fr');
  const mine = people.find((p) => p.devices.some((d) => d.device_id === me));
  const kinds = new Map(mine?.devices.map((d) => [d.device_id, d.kind]));
  const persons = people
    .filter((p) => p.user !== mine?.user && p.role !== 'service')
    .map((p): ForwardTarget => ({
      channel: userChannel(p.user),
      name: p.name,
      kind: 'person',
      color: avatarColor(p.user),
    }));
  const devices = members
    .filter((m) => m.device_id !== me)
    .map((m): ForwardTarget => ({
      channel: m.device_id,
      name: m.name,
      kind: deviceKind(kinds.get(m.device_id)),
      color: avatarColor(m.device_id),
    }))
    .filter((t) => t.kind !== 'cli');
  return [...persons.sort(order), ...devices.sort(order)];
}

@Component({
  selector: 'app-forward',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, FormsModule, IconComponent],
  host: { '(document:keydown.escape)': 'onEscape($event)' },
  template: `
    <header>
      <button class="ghost" (click)="back.emit()" title="Retour" aria-label="Retour">
        <app-icon name="arrow-left" />
      </button>
      <h1>Transférer</h1>
    </header>
    <div class="targets">
      @for (s of sections(); track s.title) {
        <section role="group" [attr.aria-label]="s.title">
          <h2>{{ s.title }}</h2>
          @for (t of s.targets; track t.channel) {
            @let on = picked().has(t.channel);
            <button
              class="target"
              role="checkbox"
              [attr.aria-checked]="on"
              [class.on]="on"
              (click)="toggle(t.channel)"
            >
              <app-avatar
                [kind]="t.kind"
                [color]="t.color"
                [initials]="initialsOf(t.name)"
                [photo]="photoOfTarget(t.channel)"
                [size]="40"
              />
              <span class="name">{{ t.name }}</span>
              <span class="mark">
                @if (on) {
                  <app-icon name="check" [size]="16" />
                }
              </span>
            </button>
          }
        </section>
      }
    </div>
    @if (chosen().length) {
      <footer>
        <textarea
          rows="1"
          [(ngModel)]="note"
          placeholder="Message"
          aria-label="Message"
          (keydown)="onKey($event)"
        ></textarea>
        <button
          class="primary"
          (click)="send()"
          [disabled]="sending()"
          title="Envoyer (Entrée)"
          aria-label="Envoyer"
        >
          <app-icon name="send" />
        </button>
      </footer>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: var(--view-height);
    }
    header {
      flex: none;
      display: flex;
      align-items: center;
      gap: 6px;
      min-height: 56px;
      padding: 10px 12px 6px 6px;
    }
    h1 {
      margin: 0;
      font-size: var(--text-title);
      font-weight: 600;
    }
    .ghost {
      display: inline-flex;
      padding: 6px;
      border: none;
      background: none;
      color: var(--muted);
    }
    .ghost:hover {
      color: var(--fg);
    }
    .targets {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 0 8px 12px;
    }
    section {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    h2 {
      margin: 10px 8px 4px;
      font-size: var(--text-small);
      font-weight: 600;
      color: var(--muted);
    }
    .target {
      display: flex;
      align-items: center;
      gap: 12px;
      width: 100%;
      padding: 8px;
      border: none;
      border-radius: var(--radius-card);
      background: none;
      text-align: left;
    }
    .target:hover,
    .target.on {
      background: var(--grouped);
    }
    .target:focus-visible {
      outline-offset: -2px;
    }
    .name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 600;
    }
    .mark {
      flex: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: var(--input-border);
      color: var(--on-primary);
    }
    .on .mark {
      background: var(--primary);
    }
    footer {
      flex: none;
      display: flex;
      align-items: flex-end;
      gap: 8px;
      margin: 4px 12px 12px;
      padding: 6px 6px 6px 8px;
      border-radius: var(--radius-sheet);
      background: var(--grouped);
    }
    footer textarea {
      flex: 1;
      min-width: 0;
      min-height: 38px;
      max-height: 120px;
      padding: 9px 8px;
      border: none;
      background: none;
      resize: none;
      field-sizing: content;
    }
    footer textarea:focus-visible {
      outline: none;
    }
    footer .primary {
      flex: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 38px;
      height: 38px;
      padding: 0;
      border: none;
      border-radius: var(--radius-card);
    }
  `,
})
export class ForwardComponent {
  readonly items = input.required<ForwardItem[]>();
  readonly back = output();
  readonly sent = output();

  private readonly bg = inject(BackgroundService);
  private readonly briefs = inject(BriefMessages);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly state = computed(() => this.bg.state() as StateView);
  private readonly atOpening = this.bg.items();
  private readonly targets = computed(() => {
    const s = this.state();
    return forwardTargets(s.group?.members ?? [], this.atOpening, s.device?.id, s.people);
  });
  protected readonly sections = computed(() => {
    const isPerson = (t: ForwardTarget) => t.kind === 'person';
    return [
      { title: 'Personnes', targets: this.targets().filter(isPerson) },
      { title: 'Mes appareils', targets: this.targets().filter((t) => !isPerson(t)) },
    ].filter((s) => s.targets.length > 0);
  });
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  protected readonly chosen = computed(() =>
    this.targets().filter((t) => this.picked().has(t.channel)),
  );
  protected readonly note = signal('');
  protected readonly sending = signal(false);
  private closed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.closed = true));
    afterNextRender(() => {
      const at = (selector: string) => this.host.nativeElement.querySelector<HTMLElement>(selector);
      (at('.target') ?? at('.ghost'))?.focus();
    });
  }

  protected toggle(channel: string): void {
    this.picked.update((now) => {
      const next = new Set(now);
      if (!next.delete(channel)) next.add(channel);
      return next;
    });
  }

  protected initialsOf(name: string): string {
    return initial(name);
  }

  protected photoOfTarget(channel: string): string | undefined {
    return photoOf(this.bg.photos(), parseChannel(channel).user, this.state().me);
  }

  protected onEscape(event: Event): void {
    if ((event as KeyboardEvent).isComposing) return;
    event.preventDefault();
    this.back.emit();
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void this.send();
    }
  }

  protected async send(): Promise<void> {
    const chosen = this.chosen();
    if (this.sending() || chosen.length === 0) return;
    this.sending.set(true);
    const names = chosen.map((t) => t.name);
    try {
      await this.bg.request({
        type: 'forward',
        items: this.items(),
        to: chosen.map((t) => t.channel),
        note: this.note(),
      });
      const text = forwardedText(names);
      this.briefs.show({ class: 'silent', display: 'brief', text, actions: [] });
      if (!this.closed) this.sent.emit();
    } catch (e) {
      this.sending.set(false);
      const error = this.bg.explain(e, { place: 'send' });
      this.briefs.show({ ...error, display: 'brief' }, (action) => {
        if (action === 'retry') void this.send();
      });
    }
  }
}
