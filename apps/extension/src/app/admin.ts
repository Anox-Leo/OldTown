import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';

import type { InvitationView, StateView } from '../shared/api';
import type { AdminUser } from '../background/frames';
import type { ErrorAction, UserError } from '../shared/user-error';
import { BackgroundService } from './background.service';
import { LogoComponent } from './brand';
import { ErrorStateComponent } from './errors';
import { QrComponent } from './qr';
import { shortTime } from './status';

export type Link = 'both' | 'none' | 'one-way';

type Section = 'invite' | 'people' | 'network' | 'services';

export function linkBetween(users: readonly AdminUser[], a: string, b: string): Link {
  const ab = users.find((u) => u.id === a)?.links.includes(b) ?? false;
  const ba = users.find((u) => u.id === b)?.links.includes(a) ?? false;
  return ab && ba ? 'both' : ab || ba ? 'one-way' : 'none';
}

export function invitationMessage(link: string): string {
  return `Je t'invite sur OldTown. Clique sur ce lien depuis ton téléphone : ${link}`;
}

export function gridPairs<T>(rows: readonly T[]): [T, T][] {
  const pairs: [T, T][] = [];
  rows.forEach((a, i) => rows.slice(i + 1).forEach((b) => pairs.push([a, b])));
  return pairs;
}

@Component({
  selector: 'app-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ErrorStateComponent, FormsModule, LogoComponent, QrComponent],
  template: `
    <h1><app-logo [size]="32" /> <span class="muted">Administration</span></h1>
    @if (!state().admin) {
      <p class="muted">Réservé à l'appareil de l'admin, une fois l'annuaire publié.</p>
    } @else {
      <section #top class="card">
        <h2>Inviter une personne</h2>
        @if (invitation(); as inv) {
          @if (joined(); as j) {
            <p class="ok">
              <strong>{{ j.name }}</strong> a rejoint depuis {{ j.deviceName }}. Empreinte :
              <span class="mono">{{ j.fingerprint }}</span>
            </p>
            <button (click)="invitation.set(undefined)">Inviter quelqu'un d'autre</button>
          } @else {
            <div class="invite">
              <div class="qr"><app-qr [qr]="inv.qr" label="QR code d'invitation" /></div>
              <div class="grow">
                <strong>Invitation pour {{ inv.name }}</strong>
                <p class="small muted">Valable jusqu'au {{ day(inv.expiresAt) }}</p>
                <div class="row">
                  <button class="primary" (click)="copy(message(inv.link))">
                    {{
                      copied() === message(inv.link) ? 'Invitation copiée' : "Copier l'invitation"
                    }}
                  </button>
                  <button class="link" (click)="copy(inv.link)">
                    {{ copied() === inv.link ? 'Lien copié' : 'Copier le lien' }}
                  </button>
                </div>
                <p class="small warning">
                  Ce lien marche une seule fois. Ne l'envoyez qu'à {{ inv.name }}.
                </p>
                <p class="small muted">En attente de son arrivée. Vous pouvez fermer cette page.</p>
                <details class="small">
                  <summary>Code</summary>
                  <div class="row">
                    <input class="grow mono" [value]="inv.code" readonly aria-label="Code" />
                    <button (click)="copy(inv.code)">
                      {{ copied() === inv.code ? 'Copié' : 'Copier' }}
                    </button>
                  </div>
                </details>
              </div>
            </div>
            <button (click)="invitation.set(undefined)">Fermer</button>
          }
        } @else {
          <label for="name">Nom</label>
          <input id="name" [(ngModel)]="name" maxlength="64" autocomplete="off" />
          @if (people().length) {
            <p class="small muted">Liée à :</p>
            <div class="links">
              @for (p of people(); track p.id) {
                <label class="toggle">
                  <input
                    type="checkbox"
                    [checked]="links().has(p.id)"
                    (change)="toggleLink(p.id)"
                  />
                  {{ p.name }}
                </label>
              }
            </div>
          }
          <button class="primary" [disabled]="busy() || !name.trim()" (click)="invite()">
            Créer l'invitation
          </button>
        }
        @if (failed('invite'); as e) {
          <app-error-state [error]="e" (act)="retry($event)" />
        }
      </section>

      <section class="card">
        <h2>Personnes</h2>
        @for (u of persons(); track u.id) {
          <div class="person">
            <div class="row">
              @if (renaming() === u.id) {
                <input class="grow" [(ngModel)]="newName" maxlength="64" />
                <button class="primary" (click)="rename(u)" [disabled]="busy()">Renommer</button>
                <button (click)="renaming.set(undefined)">Annuler</button>
              } @else {
                <strong class="grow">{{ u.name }}</strong>
                <span class="small muted">{{ roleLabel(u) }}</span>
              }
            </div>
            <ul class="devices small">
              @for (d of u.devices; track d.id) {
                <li>
                  <span [class.ok]="d.online">●</span> {{ d.name }}
                  <span class="muted">
                    {{ d.default ? '· par défaut' : '' }}{{ d.reachable ? '' : ' · injoignable' }} ·
                    {{ d.online ? 'en ligne' : lastSeen(d.last_seen_at) }}
                  </span>
                </li>
              } @empty {
                <li class="muted">Aucun appareil actif.</li>
              }
            </ul>
            @if (u.role !== 'admin' && renaming() !== u.id) {
              <div class="row small">
                <button (click)="startRename(u)">Renommer…</button>
                @if (u.role === 'member') {
                  <button (click)="reinvite(u)" [disabled]="busy()">Réinviter</button>
                }
                @if (revoking() === u.id) {
                  <button class="danger" (click)="revoke(u)" [disabled]="busy()">Confirmer</button>
                  <button (click)="revoking.set(undefined)">Annuler</button>
                } @else {
                  <button (click)="revoking.set(u.id)">Révoquer…</button>
                }
              </div>
              @if (revoking() === u.id) {
                <p class="small muted">
                  Tous ses appareils révoqués, ses liens retirés, ses messages en attente effacés.
                </p>
              }
            }
          </div>
        } @empty {
          @if (!failed('people')) {
            <p class="small muted">Chargement…</p>
          }
        }
        @if (failed('people'); as e) {
          <app-error-state [error]="e" (act)="retry($event)" />
        }
      </section>

      @if (pairs().length) {
        <section class="card">
          <h2>Réseau</h2>
          <p class="small muted">Qui peut écrire à qui : les liens vont dans les deux sens.</p>
          <ul class="grid">
            @for (pair of pairs(); track pair[0].id + pair[1].id) {
              @let link = linkOf(pair[0].id, pair[1].id);
              <li>
                <label class="toggle">
                  <input
                    type="checkbox"
                    [checked]="link === 'both'"
                    [indeterminate]="link === 'one-way'"
                    (change)="setPair(pair[0].id, pair[1].id, $any($event.target).checked)"
                    [disabled]="busy()"
                  />
                  {{ pair[0].name }} ↔ {{ pair[1].name }}
                </label>
                @if (link === 'one-way') {
                  <span class="small warning">à sens unique</span>
                }
              </li>
            }
          </ul>
          @if (failed('network'); as e) {
            <app-error-state [error]="e" (act)="retry($event)" />
          }
        </section>
      }

      @if (services().length) {
        <section class="card">
          <h2>Services</h2>
          <p class="small muted">
            Un service écrit aux personnes cochées ; elles ne lui répondent pas, et peuvent le
            couper.
          </p>
          @for (svc of services(); track svc.id) {
            <div class="person">
              <strong>{{ svc.name }}</strong>
              <div class="links">
                @for (p of people(); track p.id) {
                  <label class="toggle small">
                    <input
                      type="checkbox"
                      [checked]="svc.links.includes(p.id)"
                      (change)="setLink(svc.id, p.id, $any($event.target).checked)"
                      [disabled]="busy()"
                    />
                    {{ p.name }}{{ p.muted?.includes(svc.id) ? ' (coupé)' : '' }}
                  </label>
                }
              </div>
            </div>
          }
          @if (failed('services'); as e) {
            <app-error-state [error]="e" (act)="retry($event)" />
          }
        </section>
      }
    }
  `,
  styles: `
    :host {
      display: block;
      max-width: 760px;
      margin: 24px auto;
      padding: 0 16px;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 0 0 20px;
      font-weight: 600;
    }
    h2 {
      font-size: 15px;
      margin: 0 0 8px;
    }
    section.card {
      padding: 14px 16px;
      margin-bottom: 12px;
    }
    .invite {
      display: flex;
      gap: 16px;
      align-items: flex-start;
      margin: 8px 0;
    }
    .qr {
      flex: none;
      width: 180px;
    }
    .invite p {
      margin: 0 0 12px;
    }
    .invite .row {
      margin-bottom: 12px;
    }
    summary {
      color: var(--muted);
      cursor: pointer;
    }
    details .row {
      margin-top: 8px;
    }
    .links {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 16px;
      margin: 4px 0 10px;
    }
    .toggle {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin: 0;
    }
    .toggle input {
      width: auto;
    }
    .person {
      padding: 8px 0;
      border-top: 1px solid var(--border);
    }
    .devices {
      list-style: none;
      margin: 4px 0;
      padding: 0;
    }
    .grid {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 6px 12px;
    }
    .ok {
      color: var(--success);
    }
    .warning {
      color: var(--warning-fg);
    }
    .danger {
      color: var(--danger-fg);
    }
  `,
})
export class AdminComponent {
  protected readonly bg = inject(BackgroundService);
  protected readonly state = computed(() => this.bg.state() as StateView);
  protected readonly users = signal<AdminUser[]>([]);
  protected readonly invitation = signal<InvitationView | undefined>(undefined);
  protected readonly links = signal(new Set<string>());
  protected readonly busy = signal(false);
  private readonly error = signal<
    { at: Section; error: UserError; again: () => Promise<unknown> } | undefined
  >(undefined);
  protected readonly renaming = signal<string | undefined>(undefined);
  protected readonly revoking = signal<string | undefined>(undefined);
  protected readonly copied = signal<string | undefined>(undefined);
  protected readonly message = invitationMessage;
  protected name = '';
  protected newName = '';

  protected readonly persons = computed(() =>
    this.users()
      .filter((u) => u.role !== 'service' && u.state !== 'revoked')
      .sort((a, b) => Number(b.role === 'admin') - Number(a.role === 'admin')),
  );
  protected readonly people = computed(() => this.persons().filter((u) => u.state === 'active'));
  protected readonly services = computed(() =>
    this.users().filter((u) => u.role === 'service' && u.state !== 'revoked'),
  );
  protected readonly pairs = computed(() => gridPairs(this.people()));
  protected readonly joined = computed(() => {
    const j = this.bg.joined();
    return j && j.user === this.invitation()?.user ? j : undefined;
  });

  private readonly top = viewChild.required<ElementRef<HTMLElement>>('top');
  private linksTouched = false;

  constructor() {
    void this.load();
    effect(() => {
      const me = this.bg.state()?.me;
      if (me && !untracked(() => this.linksTouched)) this.links.set(new Set([me]));
    });
  }

  protected failed(at: Section): UserError | undefined {
    const e = this.error();
    return e?.at === at ? e.error : undefined;
  }

  protected retry(action: ErrorAction): void {
    const failed = this.error();
    this.error.set(undefined);
    if (action === 'retry') void failed?.again();
  }

  private fail(at: Section, e: unknown, again: () => Promise<unknown>): void {
    this.error.set({ at, error: this.bg.explain(e, { place: 'admin' }), again });
  }

  protected async load(): Promise<void> {
    try {
      this.users.set(await this.bg.request<AdminUser[]>({ type: 'users' }));
      if (this.error()?.at === 'people' && !this.busy()) this.error.set(undefined);
    } catch (e) {
      this.fail('people', e, () => this.load());
    }
  }

  private async act<T>(
    at: Section,
    req: Parameters<BackgroundService['request']>[0],
  ): Promise<T | undefined> {
    this.busy.set(true);
    this.error.set(undefined);
    try {
      const value = await this.bg.request<T>(req);
      await this.load();
      return value;
    } catch (e) {
      this.fail(at, e, () => this.act(at, req));
      return undefined;
    } finally {
      this.busy.set(false);
    }
  }

  protected linkOf(a: string, b: string): Link {
    return linkBetween(this.users(), a, b);
  }

  protected roleLabel(u: AdminUser): string {
    if (u.role === 'admin') return 'admin';
    return u.state === 'pending' ? 'invitée, pas encore là' : 'membre';
  }

  protected lastSeen(ms?: number): string {
    return ms ? `vu ${shortTime(new Date(ms).toISOString())}` : 'jamais vu';
  }

  protected day(iso: string): string {
    return new Date(iso).toLocaleString('fr-FR', {
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  protected toggleLink(id: string): void {
    this.linksTouched = true;
    this.links.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected async invite(): Promise<void> {
    const inv = await this.act<InvitationView>('invite', {
      type: 'invite',
      name: this.name,
      links: [...this.links()],
    });
    if (inv) {
      this.show(inv);
      this.name = '';
    }
  }

  protected async reinvite(u: AdminUser): Promise<void> {
    const inv = await this.act<InvitationView>('people', { type: 'reinvite', user: u.id });
    if (inv) {
      this.show(inv);
      this.top().nativeElement.scrollIntoView?.();
    }
  }

  private show(inv: InvitationView): void {
    this.bg.joined.set(undefined);
    this.copied.set(undefined);
    this.invitation.set(inv);
  }

  protected startRename(u: AdminUser): void {
    this.newName = u.name;
    this.renaming.set(u.id);
  }

  protected async rename(u: AdminUser): Promise<void> {
    await this.act('people', { type: 'rename-user', user: u.id, name: this.newName });
    this.renaming.set(undefined);
  }

  protected async revoke(u: AdminUser): Promise<void> {
    await this.act('people', { type: 'revoke-user', user: u.id });
    this.revoking.set(undefined);
  }

  protected async setPair(a: string, b: string, allowed: boolean): Promise<void> {
    await this.act('network', { type: 'link-set', from: a, to: b, allowed });
    await this.act('network', { type: 'link-set', from: b, to: a, allowed });
  }

  protected setLink(from: string, to: string, allowed: boolean): Promise<unknown> {
    return this.act('services', { type: 'link-set', from, to, allowed });
  }

  protected async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(text);
    } catch (e) {
      this.bg.tell(e, { place: 'copy' });
    }
  }
}
