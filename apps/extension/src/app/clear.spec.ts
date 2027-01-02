import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import {
  type Item,
  type MemberView,
  NO_PHOTOS,
  type PersonDeviceView,
  type PersonView,
  type Request,
  type StateView,
} from '../shared/api';
import { BackgroundService } from './background.service';
import { HOLD_MS } from './hold';
import { HomeComponent } from './home';

const ME = 'd-me';
const LAPTOP = 'd-laptop';
const BOB = 'user:u-bob';

const device = (device_id: string, name: string): PersonDeviceView => ({
  device_id,
  name,
  reachable: true,
  default: false,
  up_to_date: true,
  online: false,
});

const person = (user: string, name: string, over: Partial<PersonView> = {}): PersonView => ({
  user,
  name,
  role: 'member',
  muted: false,
  devices: [device(`d-${user}`, name)],
  ...over,
});

const member = (device_id: string, name: string): MemberView => ({
  device_id,
  name,
  sign_fingerprint: '',
  exchange_fingerprint: '',
  added_epoch: 1,
});

const text = (msgId: string, over: Partial<Item>): Item => ({
  msgId,
  from: ME,
  fromName: 'x',
  createdAt: '2026-12-30T10:00:00Z',
  kind: 'text',
  body: msgId,
  to: [],
  ...over,
});

const ITEMS = [
  text('b1', { outgoing: true, toUser: 'u-bob' }),
  text('b2', { from: 'd-u-bob', fromUser: 'u-bob', to: [ME] }),
  text('b3', { outgoing: true, toUser: 'u-bob', pending: true }),
  text('l1', { from: LAPTOP, to: [ME] }),
  text('c1', { from: 'd-u-codes', fromUser: 'u-codes', to: [ME] }),
];

const STATE: StateView = {
  version: '0.1.0',
  phase: 'ready',
  connection: 'offline',
  recipient: '',
  pendingSends: 0,
  transfers: [],
  relayAccess: true,
  device: { id: ME, name: 'Navigateur', serverUrl: 'wss://relais' },
  group: {
    epoch: 1,
    key_fingerprint: '',
    roster_version: 1,
    members: [member(ME, 'Navigateur'), member(LAPTOP, 'Portable')],
  },
  me: 'u-me',
  people: [
    person('u-me', 'Moi', { devices: [device(ME, 'Navigateur'), device(LAPTOP, 'Portable')] }),
    person('u-bob', 'Bob'),
    person('u-carole', 'Carole'),
    person('u-codes', 'Codes', { role: 'service' }),
  ],
  admin: false,
  alerts: [],
  lostItems: 0,
  opened: {},
};

function show() {
  const items = signal<Item[]>(ITEMS);
  const openChat = signal<string | undefined>(undefined);
  const run = vi.fn((req: Request, place: unknown) => Promise.resolve([req, place]));
  const bg = {
    state: signal<StateView | undefined>(STATE),
    items,
    openChat,
    photos: signal(NO_PHOTOS),
    loaded: signal(true),
    longOutage: signal(false),
    run,
    request: () => Promise.resolve([]),
    connect: () => undefined,
    tell: () => undefined,
  };
  TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
  const fixture = TestBed.createComponent(HomeComponent);
  const el = fixture.nativeElement as HTMLElement;
  document.body.append(el);
  fixture.detectChanges();
  const act = (change: () => unknown) => {
    change();
    fixture.detectChanges();
  };
  const row = (channel: string) => {
    const found = el.querySelector<HTMLElement>(`[data-row="${channel}"] button`);
    if (!found) throw new Error(`pas de discussion ${channel}`);
    return found;
  };
  const pointer = (type: string, target: Element) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0 }));
  return {
    items,
    openChat,
    act,
    row,
    pointer,
    hold: (channel: string) =>
      act(() => {
        pointer('pointerdown', row(channel));
        vi.advanceTimersByTime(HOLD_MS);
      }),
    question: () => el.querySelector('dialog p')?.textContent,
    choices: () => [...el.querySelectorAll('dialog button')].map((b) => b.textContent?.trim()),
    choose: (label: string) =>
      act(() =>
        [...el.querySelectorAll<HTMLElement>('dialog button')]
          .find((b) => b.textContent?.trim() === label)
          ?.click(),
      ),
    chat: () => el.querySelector('app-chat'),
    deletions: () => run.mock.calls.filter(([r]) => r.type === 'delete'),
  };
}

describe('vider une discussion depuis l’accueil', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  it('appui long sur une personne : la question, puis tout part, pour moi seulement', () => {
    const s = show();
    s.hold(BOB);
    expect(s.question()).toBe('Tous les messages avec Bob seront supprimés, pour vous uniquement.');
    expect(s.choices()).toEqual(['Annuler', 'Supprimer']);
    expect(s.deletions()).toEqual([]);
    s.choose('Supprimer');
    expect(s.question()).toBeUndefined();
    expect(s.deletions()).toEqual([
      [
        { type: 'delete', ids: ['b1', 'b2'], everyone: false, channel: BOB },
        { place: 'delete', name: 'Bob' },
      ],
    ]);
  });

  it('le clic qui termine l’appui long n’ouvre pas la discussion, le suivant oui', () => {
    const s = show();
    s.hold(BOB);
    s.act(() => {
      s.pointer('pointerup', s.row(BOB));
      s.row(BOB).click();
    });
    expect(s.chat()).toBeNull();
    s.choose('Annuler');
    expect(s.deletions()).toEqual([]);
    expect(s.question()).toBeUndefined();
    s.act(() => s.row(BOB).click());
    expect(s.chat()).not.toBeNull();
  });

  it.each([
    ['un de mes appareils', LAPTOP, 'Tous les messages avec Portable seront supprimés.', 'l1'],
    ['un service', 'user:u-codes', 'Tous les messages de Codes seront supprimés.', 'c1'],
  ])('%s : la même confirmation', (_, channel, question, id) => {
    const s = show();
    s.hold(channel);
    expect(s.question()).toBe(question);
    expect(s.choices()).toEqual(['Annuler', 'Supprimer']);
    s.choose('Supprimer');
    expect(s.deletions().map(([r]) => r)).toEqual([
      { type: 'delete', ids: [id], everyone: false, channel },
    ]);
  });

  it('au clavier, Suppr pose la même question', () => {
    const s = show();
    const key = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true });
    s.act(() => s.row(BOB).dispatchEvent(key));
    expect(s.question()).toBe('Tous les messages avec Bob seront supprimés, pour vous uniquement.');
  });

  it('une discussion sans message n’a rien à vider', () => {
    const s = show();
    s.hold('user:u-carole');
    expect(s.question()).toBeUndefined();
  });

  it('un message arrivé pendant la question reste', () => {
    const s = show();
    s.hold(BOB);
    s.act(() => s.items.update((all) => [text('b9', { fromUser: 'u-bob', to: [ME] }), ...all]));
    s.choose('Supprimer');
    expect(s.deletions().map(([r]) => r)).toMatchObject([{ ids: ['b1', 'b2'] }]);
  });

  it('ouvrir une conversation retire la question pour de bon', () => {
    const s = show();
    s.hold(BOB);
    s.act(() => s.openChat.set(LAPTOP));
    s.act(() => undefined);
    expect(s.chat()).not.toBeNull();
    s.act(() => document.querySelector<HTMLElement>('app-chat [aria-label="Retour"]')?.click());
    expect(s.chat()).toBeNull();
    expect(s.question()).toBeUndefined();
  });
});
