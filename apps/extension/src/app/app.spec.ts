import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import {
  NO_PHOTOS,
  type Item,
  type PhotosView,
  type RelayDevice,
  type Request,
  RequestError,
  type StateView,
} from '../shared/api';
import { platform } from '../platform';
import { withoutMessages } from '../shared/deletion';
import { detailOf } from '../shared/failure';
import { kindOf, userError } from '../shared/user-error';
import { App } from './app';
import { BackgroundService, type Place } from './background.service';
import { FOUND_MS } from './chat';
import { Drafts } from './draft';
import { PanelService } from './panel';

class FakeBackground {
  readonly state = signal<StateView | undefined>(undefined);
  readonly items = signal<Item[]>([]);
  readonly loaded = signal(true);
  readonly openChat = signal<string | undefined>(undefined);
  readonly longOutage = signal(false);
  readonly photos = signal<PhotosView>(NO_PHOTOS);
  readonly connect = (): void => undefined;
  devices: RelayDevice[] = [];
  readonly sent: Request[] = [];
  fail: Partial<Record<Request['type'], RequestError>> = {};
  run(req: Request): Promise<undefined> {
    this.sent.push(req);
    return Promise.resolve(undefined);
  }
  request<T>(req: Request): Promise<T> {
    this.sent.push(req);
    const failure = this.fail[req.type];
    if (failure) return Promise.reject(failure);
    return Promise.resolve(this.devices as T);
  }
  explain(e: unknown, place: Place) {
    return userError(
      kindOf(e),
      { ...place, admin: this.state()?.admin ?? false, device: 'computer' },
      detailOf(e),
    );
  }
  tell(): void {
    return undefined;
  }
}

function openChat(fixture: { detectChanges(): void; nativeElement: HTMLElement }, name: string) {
  const row = [
    ...fixture.nativeElement.querySelectorAll<HTMLButtonElement>('.band-item, .person'),
  ].find((b) => b.querySelector('.band-name, .who')?.textContent?.trim() === name);
  if (!row) throw new Error(`pas de conversation ${name}`);
  row.click();
  fixture.detectChanges();
}

const rows = (el: HTMLElement) =>
  [...el.querySelectorAll('.band .band-name')].map((n) => n.textContent?.trim());

const persons = (el: HTMLElement) =>
  [...el.querySelectorAll('.people .who')].map((n) => n.textContent?.trim());

function render(state?: Partial<StateView>, photos: PhotosView = NO_PHOTOS) {
  const bg = new FakeBackground();
  bg.photos.set(photos);
  if (state) {
    bg.state.set({
      version: '0.1.0',
      phase: 'unconfigured',
      connection: 'offline',
      recipient: '',
      pendingSends: 0,
      transfers: [],
      relayAccess: true,
      people: [],
      admin: false,
      alerts: [],
      lostItems: 0,
      opened: {},
      ...state,
    });
  }
  TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('App (popup)', () => {
  it('attend l’état du service worker', () => {
    expect(render().textContent).toContain('Chargement');
  });

  it('premier lancement : seulement [Commencer]', () => {
    const el = render({ phase: 'unconfigured' });
    expect(el.textContent).toContain('Bienvenue dans OldTown');
    expect([...el.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'Commencer',
    ]);
    expect(el.querySelector('input')).toBeNull();
  });

  it('entrée commencée : renvoie à l’onglet, sans QR code dans la fenêtre', () => {
    const el = render({
      phase: 'pairing',
      device: { id: 'dev_x', name: 'Chrome Mac', serverUrl: 'wss://relais' },
      pending: {
        kind: 'offer',
        qr: { size: 1, modules: [1] },
        text: 'oldtown://sponsor?o=x',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    expect(el.querySelector('app-qr')).toBeNull();
    expect(el.querySelector('button')?.textContent).toContain('Continuer');
  });

  it('dans le groupe : accueil, liste des conversations', () => {
    const el = render({
      phase: 'ready',
      connection: 'online',
      device: { id: 'dev_me', name: 'Chrome Mac', serverUrl: 'wss://relais' },
      group: {
        epoch: 1,
        key_fingerprint: 'ab',
        roster_version: 2,
        members: [
          {
            device_id: 'dev_me',
            name: 'Chrome Mac',
            sign_fingerprint: '',
            exchange_fingerprint: '',
            added_epoch: 1,
          },
          {
            device_id: 'dev_tel',
            name: 'Téléphone',
            sign_fingerprint: '',
            exchange_fingerprint: '',
            added_epoch: 1,
          },
        ],
      },
    });
    expect(el.querySelector('h1 app-logo [aria-label="OldTown"]')).toBeTruthy();
    expect(el.querySelector('[aria-label="Réglages"]')).toBeTruthy();
    expect(el.querySelector('[aria-label="Mes appareils"]')).toBeTruthy();
    expect(el.textContent).not.toContain('Connecté');
    expect(rows(el)).toEqual(['Téléphone']);
    const avatars = el.querySelectorAll('.band app-avatar');
    expect(avatars.length).toBe(1);
    expect(avatars[0]?.querySelector('app-mark')).toBeNull();
    expect(avatars[0]?.querySelector('app-icon')).toBeTruthy();
    expect(el.querySelector('.section-title')?.textContent?.trim()).toBe('Messages');
    expect(persons(el)).toEqual([]);
    expect(el.querySelector('textarea')).toBeNull();
  });

  it('éléments reçus perdus : signalés sur l’accueil', () => {
    const ready = (lostItems: number) =>
      render({
        phase: 'ready',
        connection: 'online',
        device: { id: 'dev_me', name: 'Chrome Mac', serverUrl: 'wss://relais' },
        group: { epoch: 1, key_fingerprint: 'ab', roster_version: 1, members: [] },
        lostItems,
      });
    expect(ready(0).querySelector('[role="alert"]')).toBeNull();
    TestBed.resetTestingModule();
    const el = ready(2);
    expect(el.textContent).toContain("2 messages reçus n'ont pas pu être affichés");
    expect(el.querySelector('[role="alert"] button')?.textContent?.trim()).toBe('OK');
  });

  it('conversation : envoyés à droite, reçus à gauche, sans les anciens envois à tous', () => {
    const bg = new FakeBackground();
    const members = ['dev_me', 'dev_tel'].map((id) => ({
      device_id: id,
      name: id === 'dev_me' ? 'Chrome Mac' : 'Téléphone',
      sign_fingerprint: '',
      exchange_fingerprint: '',
      added_epoch: 1,
    }));
    const state = (recipient: string): StateView => ({
      version: '0.1.0',
      phase: 'ready',
      connection: 'online',
      recipient,
      pendingSends: 0,
      transfers: [],
      relayAccess: true,
      people: [],
      admin: false,
      alerts: [],
      lostItems: 0,
      opened: {},
      device: { id: 'dev_me', name: 'Chrome Mac', serverUrl: 'wss://relais' },
      group: { epoch: 1, key_fingerprint: '', roster_version: 1, members },
    });
    const at = (n: number) => new Date(Date.UTC(2026, 9, 15, 10, n)).toISOString();
    bg.state.set(state(''));
    bg.items.set([
      {
        msgId: 'c',
        from: 'dev_tel',
        fromName: 'Téléphone',
        createdAt: at(3),
        kind: 'text',
        body: 'rien que pour toi',
        to: ['dev_me'],
      },
      {
        msgId: 'b',
        from: 'dev_me',
        fromName: 'Chrome Mac',
        createdAt: at(2),
        kind: 'text',
        body: 'salut',
        to: ['dev_tel'],
        outgoing: true,
        pending: true,
      },
      {
        msgId: 'a',
        from: 'dev_tel',
        fromName: 'Téléphone',
        createdAt: at(1),
        kind: 'text',
        body: 'ancien message à tous',
        to: [],
      },
    ]);
    TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(rows(el)).toEqual(['Téléphone']);
    openChat(fixture, 'Téléphone');
    const bubbles = () =>
      [...el.querySelectorAll('.messages li.msg')].map((li) => [
        li.classList.contains('out') ? 'moi' : 'reçu',
        li.querySelector('.text')?.textContent?.trim(),
      ]);
    expect(el.querySelector('header .name')?.textContent?.trim()).toBe('Téléphone');
    expect(bubbles()).toEqual([
      ['moi', 'salut'],
      ['reçu', 'rien que pour toi'],
    ]);
    expect(el.textContent).toContain('en attente');
    expect(el.textContent).not.toContain('ancien message à tous');
    expect(el.querySelector('textarea')?.getAttribute('placeholder')).toBe('Message à Téléphone');
    const composer = [...el.querySelectorAll('.composer button')];
    expect(composer.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Joindre des fichiers',
      'Envoyer',
    ]);
    el.querySelector<HTMLButtonElement>('[aria-label="Retour"]')?.click();
    fixture.detectChanges();
    expect(el.querySelector('.messages')).toBeNull();
  });

  it('conversations de la plus récente à la plus ancienne, sans « Tous mes appareils »', () => {
    const bg = new FakeBackground();
    const member = (id: string, name: string) => ({
      device_id: id,
      name,
      sign_fingerprint: '',
      exchange_fingerprint: '',
      added_epoch: 1,
    });
    bg.state.set({
      version: '0.1.0',
      phase: 'ready',
      connection: 'online',
      recipient: '',
      pendingSends: 0,
      transfers: [],
      relayAccess: true,
      people: [],
      admin: false,
      alerts: [],
      lostItems: 0,
      opened: {},
      device: { id: 'dev_me', name: 'Chrome Mac', serverUrl: 'wss://relais' },
      group: {
        epoch: 1,
        key_fingerprint: '',
        roster_version: 1,
        members: [
          member('dev_me', 'Chrome Mac'),
          member('dev_a', 'Alpha'),
          member('dev_b', 'Bravo'),
          member('dev_c', 'Charlie'),
        ],
      },
    });
    const at = (n: number) => new Date(Date.UTC(2026, 9, 15, 10, n)).toISOString();
    const sent = (id: string, to: string, n: number) => ({
      msgId: id,
      from: 'dev_me',
      fromName: 'Chrome Mac',
      createdAt: at(n),
      kind: 'text' as const,
      body: id,
      to: [to],
      outgoing: true,
    });
    const received = (id: string, from: string, n: number) => ({
      msgId: id,
      from,
      fromName: from,
      createdAt: at(n),
      kind: 'text' as const,
      body: id,
      to: ['dev_me'],
    });
    bg.items.set([
      sent('1', 'dev_c', 1),
      received('2', 'dev_c', 2),
      sent('3', 'dev_c', 3),
      received('4', 'dev_b', 4),
      { ...sent('5', 'dev_a', 5), to: [] },
    ]);
    TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(rows(el)).toEqual(['Bravo', 'Charlie', 'Alpha']);
  });

  it('fichiers reçus et transferts en cours', () => {
    const bg = new FakeBackground();
    bg.state.set({
      version: '0.1.0',
      phase: 'ready',
      connection: 'online',
      recipient: '',
      pendingSends: 0,
      device: { id: 'dev_me', name: 'Chrome Mac', serverUrl: 'wss://relais' },
      group: {
        epoch: 1,
        key_fingerprint: '',
        roster_version: 1,
        members: ['dev_me', 'dev_tel'].map((id) => ({
          device_id: id,
          name: id === 'dev_me' ? 'Chrome Mac' : 'Téléphone',
          sign_fingerprint: '',
          exchange_fingerprint: '',
          added_epoch: 1,
        })),
      },
      transfers: [
        {
          id: 'outgoing/x',
          direction: 'up',
          name: 'video.mp4',
          done: 50,
          total: 200,
          channel: 'dev_tel',
        },
        {
          id: 'outgoing/y',
          direction: 'up',
          name: 'pour-bob.mp4',
          done: 50,
          total: 200,
          channel: 'user:usr_bob',
        },
      ],
      relayAccess: false,
      people: [],
      admin: false,
      alerts: [],
      lostItems: 0,
      opened: {},
    });
    const file = (msgId: string, name: string, cached?: boolean) => ({
      msgId,
      from: 'dev_tel',
      fromName: 'Téléphone',
      createdAt: new Date().toISOString(),
      kind: 'file' as const,
      body: name,
      file: { blobId: `blob_${name}`, name, mime: 'image/jpeg', size: 1_572_864, cached },
      to: ['dev_me'],
    });
    bg.items.set([file('m1', 'photo.jpg', true), file('m2', 'gros.mov')]);
    TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    openChat(fixture, 'Téléphone');
    expect(el.querySelector('.messages li.msg.out')?.textContent).toContain('video.mp4');
    expect(el.textContent).toContain('25 %');
    expect(el.textContent).not.toContain('pour-bob.mp4');
    expect(el.textContent).toContain('1,5 Mo');
    const downloads = [...el.querySelectorAll('.messages a.side[aria-label="Télécharger"]')];
    expect(downloads.length).toBe(2);
    for (const a of downloads) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.hasAttribute('download')).toBe(false);
    }
    expect(downloads[0]?.getAttribute('href')).toBe('f/blob_photo.jpg/photo.jpg?dl=1');
    expect(el.querySelector('[aria-label="Joindre des fichiers"]')).toBeTruthy();
    expect(el.textContent).toContain('Autorisez OldTown une fois pour échanger des fichiers.');
  });

  it('présence : en ligne sous le nom, d’après le relais', async () => {
    const bg = new FakeBackground();
    const member = (id: string, name: string) => ({
      device_id: id,
      name,
      sign_fingerprint: '',
      exchange_fingerprint: '',
      added_epoch: 1,
    });
    bg.state.set({
      version: '0.1.0',
      phase: 'ready',
      connection: 'online',
      recipient: '',
      pendingSends: 0,
      transfers: [],
      relayAccess: true,
      people: [
        {
          user: 'usr_bob',
          name: 'Bob',
          role: 'member',
          muted: false,
          devices: [
            {
              device_id: 'dev_bob',
              name: 'Téléphone de Bob',
              reachable: true,
              default: true,
              up_to_date: true,
              online: true,
            },
          ],
        },
        {
          user: 'usr_carol',
          name: 'Carol',
          role: 'member',
          muted: false,
          devices: [],
        },
      ],
      admin: false,
      alerts: [],
      lostItems: 0,
      opened: {},
      device: { id: 'dev_me', name: 'Chrome Mac', serverUrl: 'wss://relais' },
      group: {
        epoch: 1,
        key_fingerprint: '',
        roster_version: 1,
        members: [
          member('dev_me', 'Chrome Mac'),
          member('dev_tel', 'Téléphone'),
          member('dev_pc', 'PC'),
        ],
      },
    });
    bg.devices = [
      { id: 'dev_tel', name: 'Téléphone', online: true, member: true },
      { id: 'dev_pc', name: 'PC', online: false, member: true },
    ];
    TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.band .dot').length).toBe(1);
    expect(el.querySelectorAll('.people .dot').length).toBe(1);
    expect(bg.sent).toContainEqual({ type: 'refresh-directory' });
    openChat(fixture, 'Téléphone');
    expect(el.querySelector('header .presence')?.textContent?.trim()).toBe('en ligne');
    el.querySelector<HTMLButtonElement>('[aria-label="Retour"]')?.click();
    fixture.detectChanges();
    openChat(fixture, 'PC');
    expect(el.querySelector('header .presence')?.textContent?.trim()).toBe('hors ligne');
    el.querySelector<HTMLButtonElement>('[aria-label="Retour"]')?.click();
    fixture.detectChanges();
    openChat(fixture, 'Bob');
    expect(el.querySelector('header .presence')?.textContent?.trim()).toBe('en ligne');
    el.querySelector<HTMLButtonElement>('[aria-label="Retour"]')?.click();
    fixture.detectChanges();
    openChat(fixture, 'Carol');
    expect(el.querySelector('header .presence')?.textContent?.trim()).toBe('hors ligne');
  });

  it('ouverte pour un élément reçu : directement sa conversation', () => {
    const bg = new FakeBackground();
    const member = (id: string, name: string) => ({
      device_id: id,
      name,
      sign_fingerprint: '',
      exchange_fingerprint: '',
      added_epoch: 1,
    });
    bg.state.set({
      version: '0.1.0',
      phase: 'ready',
      connection: 'offline',
      recipient: '',
      pendingSends: 0,
      transfers: [],
      relayAccess: true,
      people: [],
      admin: false,
      alerts: [],
      lostItems: 0,
      opened: {},
      device: { id: 'dev_me', name: 'Chrome Mac', serverUrl: 'wss://relais' },
      group: {
        epoch: 1,
        key_fingerprint: '',
        roster_version: 1,
        members: [member('dev_me', 'Chrome Mac'), member('dev_tel', 'Téléphone')],
      },
    });
    bg.openChat.set('dev_tel');
    TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('header .name')?.textContent?.trim()).toBe('Téléphone');
    expect(bg.openChat()).toBeUndefined();
    el.querySelector<HTMLButtonElement>('[aria-label="Retour"]')?.click();
    fixture.detectChanges();
    expect(el.querySelector('.band')).toBeTruthy();
    bg.openChat.set('dev_parti');
    fixture.detectChanges();
    expect(el.querySelector('.band')).toBeTruthy();
    expect(bg.openChat()).toBeUndefined();
    bg.openChat.set('');
    fixture.detectChanges();
    expect(el.querySelector('.band')).toBeTruthy();
  });

  it('accueil : la bande de mes appareils, puis une ligne par personne avec ses non-lus (H1)', () => {
    const bg = new FakeBackground();
    const members = ['dev_me', 'dev_tel'].map((id) => ({
      device_id: id,
      name: id === 'dev_me' ? 'Chrome Mac' : 'Téléphone',
      sign_fingerprint: '',
      exchange_fingerprint: '',
      added_epoch: 1,
    }));
    const dev = (device_id: string, name: string, more = {}) => ({
      device_id,
      name,
      reachable: true,
      default: false,
      up_to_date: true,
      online: false,
      ...more,
    });
    bg.state.set({
      version: '0.1.0',
      phase: 'ready',
      connection: 'online',
      recipient: '',
      pendingSends: 0,
      transfers: [],
      relayAccess: true,
      people: [
        {
          user: 'usr_me',
          name: 'Alice',
          role: 'admin',
          muted: false,
          devices: [dev('dev_me', 'Chrome Mac'), dev('dev_tel', 'Téléphone')],
        },
        {
          user: 'usr_bob',
          name: 'Bob',
          role: 'member',
          muted: false,
          devices: [dev('dev_bob', 'bob-phone', { default: true, online: true })],
        },
      ],
      me: 'usr_me',
      admin: true,
      alerts: [],
      lostItems: 0,
      opened: {},
      device: { id: 'dev_me', name: 'Chrome Mac', serverUrl: 'wss://relais' },
      group: { epoch: 1, key_fingerprint: '', roster_version: 1, members },
    });
    bg.items.set([
      {
        msgId: 'r',
        from: 'dev_bob',
        fromName: 'bob-phone',
        createdAt: new Date().toISOString(),
        kind: 'text',
        body: 'coucou',
        to: ['dev_me'],
        fromUser: 'usr_bob',
      },
    ]);
    TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(rows(el)).toEqual(['Téléphone']);
    expect(persons(el)).toEqual(['Bob']);
    expect(el.querySelector('.person .count')?.textContent?.trim()).toBe('1');
    expect(el.querySelector('.person .last')?.textContent).toContain('coucou');
    expect(el.querySelector('app-rail')).toBeNull();
    expect(el.querySelector('.person app-avatar img')).toBeNull();
    bg.photos.set({ people: { usr_bob: 'UklGRg==' } });
    fixture.detectChanges();
    const photo = 'data:image/webp;base64,UklGRg==';
    expect(el.querySelector('.person app-avatar img')?.getAttribute('src')).toBe(photo);
    openChat(fixture, 'Bob');
    expect(el.querySelector('header app-avatar img')?.getAttribute('src')).toBe(photo);
    expect(el.querySelector('.messages .msg.in .time')?.textContent).toContain('bob-phone');
    expect(el.querySelector('textarea')?.getAttribute('placeholder')).toBe('Message à Bob');
  });

  it('sans autre personne : aucune ligne de message', () => {
    const el = render({
      phase: 'ready',
      connection: 'online',
      device: { id: 'dev_me', name: 'Chrome Mac', serverUrl: 'wss://relais' },
      group: { epoch: 1, key_fingerprint: '', roster_version: 1, members: [] },
      people: [
        {
          user: 'usr_me',
          name: 'Léa',
          role: 'member',
          muted: false,
          devices: [
            {
              device_id: 'dev_me',
              name: 'Chrome Mac',
              reachable: true,
              default: true,
              up_to_date: true,
              online: true,
            },
          ],
        },
      ],
      me: 'usr_me',
    });
    expect(persons(el)).toEqual([]);
  });
});

const bob = {
  user: 'usr_bob',
  name: 'Bob',
  role: 'member' as const,
  muted: false,
  devices: [
    {
      device_id: 'dev_bob',
      name: 'Téléphone de Bob',
      reachable: true,
      default: true,
      up_to_date: true,
      online: true,
    },
  ],
};

function mount(state: Partial<StateView>, items: Item[] = []) {
  const bg = new FakeBackground();
  bg.state.set({
    version: '1.2.0',
    phase: 'ready',
    connection: 'online',
    recipient: '',
    pendingSends: 0,
    transfers: [],
    relayAccess: true,
    device: { id: 'dev_me', name: 'MacBook', serverUrl: 'wss://relais' },
    group: { epoch: 1, key_fingerprint: '', roster_version: 1, members: [] },
    people: [bob],
    me: 'usr_me',
    admin: false,
    alerts: [],
    lostItems: 0,
    opened: {},
    ...state,
  });
  bg.items.set(items);
  TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  return { bg, fixture, el: fixture.nativeElement as HTMLElement };
}

const settle = async (fixture: { detectChanges(): void; whenStable(): Promise<unknown> }) => {
  await fixture.whenStable();
  fixture.detectChanges();
};

const labels = (el: Element | null | undefined) =>
  [...(el?.querySelectorAll('button') ?? [])]
    .filter((b) => b.getAttribute('aria-label') !== 'Fermer')
    .map((b) => b.textContent?.trim());

describe('volet de Firefox', () => {
  let focus: (window: number) => void;

  beforeEach(() => {
    document.body.className = '';
    history.replaceState(null, '', '/panel.html');
    vi.stubGlobal('chrome', {
      windows: {
        getCurrent: async () => ({ id: 1, focused: true }),
        onFocusChanged: { addListener: (l: typeof focus) => (focus = l) },
      },
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    history.replaceState(null, '', '/');
    document.body.className = '';
    vi.unstubAllGlobals();
  });

  const read = (bg: FakeBackground) => bg.sent.filter((r) => r.type === 'mark-read').length;

  it('dit à l’arrière-plan, par son adresse, quelle conversation il montre', async () => {
    const { fixture, el } = mount({});
    expect(document.body.className).toBe('panel');
    openChat(fixture, 'Bob');
    expect(location.hash).toBe(`#${encodeURIComponent('user:usr_bob')}`);
    el.querySelector<HTMLButtonElement>('[aria-label="Retour"]')?.click();
    expect(location.hash).toBe('');
  });

  it('un message n’est lu que si la fenêtre est devant', async () => {
    const { bg, fixture } = mount({});
    await settle(fixture);
    focus(-1);
    openChat(fixture, 'Bob');
    await settle(fixture);
    expect(read(bg)).toBe(0);
    focus(2);
    await settle(fixture);
    expect(read(bg)).toBe(0);
    focus(1);
    await settle(fixture);
    expect(read(bg)).toBe(1);
  });

  it('zone de dépôt : affichée sur demande, retirée au retour ou à la fermeture', async () => {
    const { bg, fixture, el } = mount({});
    const panel = TestBed.inject(PanelService);
    const zone = () => el.querySelector('.attach');
    const show = () => {
      bg.openChat.set('user:usr_bob');
      panel.attaching.set(true);
      fixture.detectChanges();
    };
    show();
    expect(el.querySelector('header .name')?.textContent?.trim()).toBe('Bob');
    expect(zone()?.querySelector('.zone .choose')?.textContent).toBe('Choisir un fichier');
    expect(labels(zone()).length).toBe(1);
    el.querySelector<HTMLButtonElement>('[aria-label="Fermer"]')?.click();
    fixture.detectChanges();
    expect(zone()).toBeNull();
    show();
    el.querySelector<HTMLButtonElement>('[aria-label="Retour"]')?.click();
    fixture.detectChanges();
    openChat(fixture, 'Bob');
    expect(zone()).toBeNull();
  });

  it('zone de dépôt : prête au clavier, puis le message après le choix', async () => {
    const { bg, fixture, el } = mount({ relayAccess: true });
    document.body.append(el);
    const picker = () => el.querySelector<HTMLInputElement>('.composer input[type="file"]');
    const pick = async (files: File[]) => {
      Object.defineProperty(picker(), 'files', { value: files, configurable: true });
      picker()?.dispatchEvent(new Event('change'));
      await settle(fixture);
    };
    bg.openChat.set('user:usr_bob');
    TestBed.inject(PanelService).attaching.set(true);
    await settle(fixture);
    expect(document.activeElement).toBe(el.querySelector('.zone'));
    const opened = vi.spyOn(picker() as HTMLInputElement, 'click').mockReturnValue();
    el.querySelector<HTMLButtonElement>('.zone')?.click();
    expect(opened).toHaveBeenCalledOnce();
    await pick([]);
    expect(el.querySelector('.zone')).not.toBeNull();
    await pick([new File(['x'], 'plan.pdf')]);
    expect(el.querySelector('.zone')).toBeNull();
    expect(el.querySelectorAll('.pend').length).toBe(1);
    expect(document.activeElement).toBe(el.querySelector('.composer textarea'));
    el.remove();
  });
});

describe('brouillons', () => {
  const field = (el: HTMLElement) => el.querySelector<HTMLTextAreaElement>('.composer textarea');
  const back = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('[aria-label="Retour"]')?.click();
  const phone = {
    device_id: 'dev_tel',
    name: 'Téléphone',
    sign_fingerprint: '',
    exchange_fingerprint: '',
    added_epoch: 1,
  };
  const group = { epoch: 1, key_fingerprint: '', roster_version: 1, members: [phone] };

  async function write(fixture: Parameters<typeof settle>[0], el: HTMLElement, text: string) {
    await settle(fixture);
    const area = field(el);
    if (!area) throw new Error('champ absent');
    area.value = text;
    area.dispatchEvent(new Event('input'));
    await settle(fixture);
  }

  afterEach(() => {
    TestBed.resetTestingModule();
    history.replaceState(null, '', '/');
    document.body.className = '';
    vi.unstubAllGlobals();
  });

  it('volet : chaque conversation garde le sien, même quand on en change dehors', async () => {
    history.replaceState(null, '', '/panel.html');
    vi.stubGlobal('chrome', {
      windows: {
        getCurrent: async () => ({ id: 1, focused: true }),
        onFocusChanged: { addListener: () => undefined },
      },
    });
    const { bg, fixture, el } = mount({ group });
    openChat(fixture, 'Bob');
    await write(fixture, el, 'pour Bob');
    TestBed.inject(Drafts)
      .of('user:usr_bob')
      .add([new File(['x'], 'plan.pdf')]);
    bg.openChat.set('dev_tel');
    fixture.detectChanges();
    await settle(fixture);
    expect(el.querySelector('header .name')?.textContent?.trim()).toBe('Téléphone');
    expect(field(el)?.value).toBe('');
    expect(el.querySelector('.pend')).toBeNull();
    back(el);
    fixture.detectChanges();
    openChat(fixture, 'Bob');
    await settle(fixture);
    expect(field(el)?.value).toBe('pour Bob');
    expect(el.querySelectorAll('.pend').length).toBe(1);
  });

  it('popup : revenir à la liste efface le brouillon, comme avant', async () => {
    const { fixture, el } = mount({});
    openChat(fixture, 'Bob');
    await write(fixture, el, 'pour Bob');
    back(el);
    fixture.detectChanges();
    openChat(fixture, 'Bob');
    await settle(fixture);
    expect(field(el)?.value).toBe('');
  });

  it('volet : l’appareil oublié, il ne montre plus aucune conversation', async () => {
    history.replaceState(null, '', '/panel.html');
    vi.stubGlobal('chrome', {
      windows: {
        getCurrent: async () => ({ id: 1, focused: true }),
        onFocusChanged: { addListener: () => undefined },
      },
    });
    const { bg, fixture, el } = mount({});
    openChat(fixture, 'Bob');
    await write(fixture, el, 'pour Bob');
    expect(location.hash).toBe(`#${encodeURIComponent('user:usr_bob')}`);
    bg.state.update((s) => s && { ...s, phase: 'unconfigured' });
    fixture.detectChanges();
    expect(location.hash).toBe('');
    expect(TestBed.inject(Drafts).of('user:usr_bob').text()).toBe('');
  });

  it('le trombone ouvre le sélecteur de fichiers', () => {
    const { fixture, el } = mount({});
    openChat(fixture, 'Bob');
    const picked = vi.fn();
    el.querySelector('input[type="file"]')?.addEventListener('click', picked);
    el.querySelector<HTMLButtonElement>('[aria-label="Joindre des fichiers"]')?.click();
    expect(picked).toHaveBeenCalledOnce();
  });
});

describe('envoi d’un brouillon', () => {
  const BOB = 'user:usr_bob';
  const phone = {
    device_id: 'dev_tel',
    name: 'Téléphone',
    sign_fingerprint: '',
    exchange_fingerprint: '',
    added_epoch: 1,
  };
  const group = { epoch: 1, key_fingerprint: '', roster_version: 1, members: [phone] };
  const refused = new RequestError('refusé', 'not_linked');
  const names = (channel: string) =>
    TestBed.inject(Drafts)
      .of(channel)
      .files()
      .map((f) => f.file.name);
  const textOf = (channel: string) => TestBed.inject(Drafts).of(channel).text();
  const posts = (bg: FakeBackground) => bg.sent.filter((r) => r.type === 'send-post');

  function slowDisk() {
    let release = (): void => undefined;
    const written = new Promise<void>((resolve) => (release = resolve));
    const write = () => written;
    const createWritable = async () => ({
      write,
      close: async () => undefined,
      abort: async () => undefined,
    });
    const getFileHandle = async () => ({ createWritable });
    const directory = { getFileHandle, getDirectoryHandle: async () => directory };
    const storage = { getDirectory: async () => directory };
    Object.defineProperty(navigator, 'storage', { configurable: true, value: storage });
    return release;
  }

  async function preparing(fail: FakeBackground['fail'] = {}) {
    const release = slowDisk();
    const app = mount({ group });
    app.bg.fail = fail;
    openChat(app.fixture, 'Bob');
    const draft = TestBed.inject(Drafts).of(BOB);
    draft.text.set('le toit');
    draft.add([new File(['x'], 'a.pdf')]);
    await settle(app.fixture);
    enter(app.el);
    await settle(app.fixture);
    expect(draft.busy()).toBe(true);
    const done = async () => {
      release();
      await vi.waitFor(() => expect(draft.busy()).toBe(false));
      await settle(app.fixture);
    };
    const show = async (channel: string) => {
      app.bg.openChat.set(channel);
      await settle(app.fixture);
    };
    return { ...app, draft, done, show };
  }

  const enter = (el: HTMLElement) =>
    el
      .querySelector('.composer textarea')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));

  beforeEach(() => {
    history.replaceState(null, '', '/panel.html');
    vi.stubGlobal('chrome', {
      windows: {
        getCurrent: async () => ({ id: 1, focused: true }),
        onFocusChanged: { addListener: () => undefined },
      },
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    history.replaceState(null, '', '/');
    document.body.className = '';
    Reflect.deleteProperty(navigator, 'storage');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('changer de conversation pendant la préparation ne change pas le destinataire', async () => {
    const { bg, done, show } = await preparing();
    await show('dev_tel');
    TestBed.inject(Drafts).of('dev_tel').text.set('autre chose');
    await done();
    expect(posts(bg)).toMatchObject([{ to: BOB, text: 'le toit', files: [{ name: 'a.pdf' }] }]);
    expect([textOf(BOB), names(BOB)]).toEqual(['', []]);
    expect(textOf('dev_tel')).toBe('autre chose');
  });

  it('refusé après un changement de conversation, tout revient à la sienne', async () => {
    const { el, done, show } = await preparing({ 'send-post': refused });
    await show('dev_tel');
    await done();
    expect([textOf('dev_tel'), names('dev_tel')]).toEqual(['', []]);
    expect(el.querySelector('.composer app-error-state')).toBeNull();
    await show(BOB);
    expect([textOf(BOB), names(BOB)]).toEqual(['le toit', ['a.pdf']]);
    expect(el.querySelector('.composer app-error-state')).not.toBeNull();
  });

  it('refusé, l’envoi revient devant ce qui s’est ajouté pendant la préparation', async () => {
    const { draft, done } = await preparing({ 'send-post': refused });
    draft.add([new File(['x'], 'b.pdf')]);
    await done();
    expect([textOf(BOB), names(BOB)]).toEqual(['le toit', ['a.pdf', 'b.pdf']]);
  });

  const cited: Item = {
    msgId: 'm1',
    from: 'dev_bob',
    fromName: 'Pixel',
    createdAt: '2026-12-29T10:00:00Z',
    kind: 'text',
    body: 'On part à 8 h ?',
    fromUser: 'usr_bob',
  };
  const reply = { msgId: 'm1', from: 'dev_bob', excerpt: 'On part à 8 h ?' };

  it('la réponse part avec les fichiers ; refusé, elle revient', async () => {
    const { bg, draft, done } = await preparing({ 'send-post': refused });
    bg.items.set([cited]);
    draft.reply.set(reply);
    await done();
    expect(posts(bg)).toMatchObject([{ text: 'le toit', reply }]);
    expect(draft.reply()).toEqual(reply);
  });

  it('original supprimé pendant la préparation : les fichiers partent sans réponse', async () => {
    const { bg, draft, done } = await preparing();
    bg.items.set([cited]);
    draft.reply.set(reply);
    bg.items.set([]);
    await done();
    expect(posts(bg)).toHaveLength(1);
    expect(posts(bg)[0]).not.toHaveProperty('reply');
  });

  it('refusés après la suppression de l’original, les fichiers reviennent sans la réponse', async () => {
    const { bg, draft, done, fixture } = await preparing({ 'send-post': refused });
    bg.items.set([cited]);
    draft.reply.set(reply);
    const putBack = vi.spyOn(draft, 'putBack');
    putBack.mockImplementationOnce((...given) => {
      bg.items.set([]);
      draft.putBack(...given);
    });
    await done();
    await settle(fixture);
    expect([textOf(BOB), names(BOB), draft.reply()]).toEqual(['le toit', ['a.pdf'], undefined]);
  });

  it('un texte remis par la popup pendant la préparation attend le prochain envoi', async () => {
    const { bg, draft, done } = await preparing();
    draft.append('la cave');
    draft.add([new File(['x'], 'b.pdf')]);
    await done();
    expect(posts(bg)).toMatchObject([{ text: 'le toit', files: [{ name: 'a.pdf' }] }]);
    expect([textOf(BOB), names(BOB)]).toEqual(['la cave', ['b.pdf']]);
  });

  it('Entrée deux fois : un seul envoi', async () => {
    const { bg, fixture, el, done } = await preparing();
    enter(el);
    await settle(fixture);
    await done();
    expect(posts(bg)).toHaveLength(1);
  });

  it('trombone cliqué deux fois dans la popup : une seule remise', async () => {
    let given = (): void => undefined;
    const give = vi.fn(() => new Promise<void>((resolve) => (given = resolve)));
    vi.spyOn(platform, 'filePanel').mockReturnValue(give);
    const { bg, fixture, el } = mount({}, [cited]);
    openChat(fixture, 'Bob');
    TestBed.inject(Drafts).of(BOB).text.set('le toit');
    TestBed.inject(Drafts).of(BOB).reply.set(reply);
    const clip = el.querySelector<HTMLButtonElement>('[aria-label="Joindre des fichiers"]');
    clip?.click();
    clip?.click();
    enter(el);
    expect(give.mock.calls).toEqual([[{ channel: BOB, text: 'le toit', files: [], reply }]]);
    expect(bg.sent.filter((r) => r.type === 'send')).toEqual([]);
    given();
    await vi.waitFor(() => expect(TestBed.inject(Drafts).of(BOB).busy()).toBe(false));
  });
});

describe('répondre et supprimer dans la conversation', () => {
  const BOB = 'user:usr_bob';
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 29, 10, minute)).toISOString();
  const message = (msgId: string, minute: number, over: Partial<Item> = {}): Item => ({
    msgId,
    from: 'dev_bob',
    fromName: 'Pixel',
    createdAt: at(minute),
    kind: 'text',
    body: msgId,
    fromUser: 'usr_bob',
    ...over,
  });
  const asked = message('m1', 1, { body: 'On part à 8 h ?' });
  const quote = { msgId: 'm1', from: 'dev_bob', excerpt: 'On part à 8 h ?' };
  const answer = message('m2', 2, {
    from: 'dev_me',
    fromUser: undefined,
    toUser: 'usr_bob',
    outgoing: true,
    body: 'Oui !',
    reply: quote,
  });
  const photo = { blobId: 'b1', name: 'a.jpg', mime: 'image/jpeg', size: 9 };
  const pdf = { blobId: 'b2', name: 'a.pdf', mime: 'application/pdf', size: 9 };
  let still = false;
  const scrolled = vi.fn();

  beforeEach(() => {
    still = false;
    scrolled.mockClear();
    vi.stubGlobal('chrome', {});
    vi.stubGlobal('matchMedia', () => ({ matches: still }));
    HTMLElement.prototype.scrollIntoView = scrolled;
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function chat(items: Item[] = [asked, answer], state: Partial<StateView> = {}) {
    const app = mount(state, items);
    document.body.append(app.el);
    openChat(app.fixture, 'Bob');
    const row = (id: string) => app.el.querySelector(`[data-row="${id}"]`) as HTMLElement;
    const click = (target: Element | null | undefined) => {
      if (!target) throw new Error('rien à cliquer');
      (target as HTMLElement).click();
      app.fixture.detectChanges();
    };
    const pick = (id: string, action: string) => {
      click(row(id).querySelector('[role="checkbox"]'));
      click(app.el.querySelector(`app-selection-bar [aria-label="${action}"]`));
    };
    const field = () => app.el.querySelector('.composer textarea') as HTMLTextAreaElement;
    const enter = async () => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      await settle(app.fixture);
    };
    const bar = () => app.el.querySelector('app-reply-bar');
    return { ...app, row, click, pick, field, enter, bar, draft: TestBed.inject(Drafts).of(BOB) };
  }

  it('la citation est en tête de bulle, avant le texte, les photos et le fichier', () => {
    const { row } = chat([
      asked,
      answer,
      message('m3', 3, { kind: 'post', body: 'Tiens', files: [photo], reply: quote }),
      message('m4', 4, { kind: 'file', body: 'a.pdf', file: pdf, reply: quote }),
    ]);
    for (const id of ['m2', 'm3', 'm4']) {
      const first = row(id).querySelector('.bubble')?.firstElementChild;
      expect(first?.tagName).toBe('APP-QUOTE');
      expect(first?.querySelector('.author')?.textContent).toBe('Bob');
      expect(first?.querySelector('.excerpt')?.textContent).toBe('On part à 8 h ?');
    }
    expect(row('m1').querySelector('app-quote')).toBeNull();
  });

  it('un message d’une autre conversation ne s’affiche jamais dans une citation', () => {
    const elsewhere = message('m9', 0, { fromUser: 'usr_carol', from: 'dev_c', body: 'secret' });
    const { row, el } = chat([
      elsewhere,
      { ...answer, reply: { msgId: 'm9', from: 'dev_bob', excerpt: 'annoncé' } },
    ]);
    expect(row('m2').querySelector('.excerpt')?.textContent).toBe('annoncé');
    expect(row('m2').querySelector('app-quote button')).toBeNull();
    expect(el.textContent).not.toContain('secret');
  });

  it.each([
    ['défile', false, 'smooth'],
    ['saute, sans mouvement,', true, 'auto'],
  ])('cliquer sur la citation %s jusqu’au message, teinté un instant', (_, calm, behavior) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    still = calm;
    const { row, click, fixture } = chat();
    row('m1').getBoundingClientRect = () => new DOMRect(0, -80, 300, 40);
    click(row('m2').querySelector('app-quote button'));
    expect(scrolled).toHaveBeenCalledExactlyOnceWith({ block: 'center', behavior });
    expect(scrolled.mock.contexts[0]).toBe(row('m1'));
    expect(row('m1').classList).toContain('found');
    expect(row('m2').classList).not.toContain('found');
    vi.advanceTimersByTime(FOUND_MS);
    fixture.detectChanges();
    expect(row('m1').classList).not.toContain('found');
  });

  it('un message cité déjà visible se teinte sans que la liste bouge', () => {
    const { row, click } = chat();
    click(row('m2').querySelector('app-quote button'));
    expect(scrolled).not.toHaveBeenCalled();
    expect(row('m1').classList).toContain('found');
  });

  it('en mode sélection, cliquer sur une citation coche sa ligne', () => {
    const { row, click } = chat();
    click(row('m1').querySelector('[role="checkbox"]'));
    click(row('m2').querySelector('app-quote button'));
    expect(row('m2').classList).toContain('picked');
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('Répondre montre la barre, la croix l’annule', () => {
    const { pick, bar, field, click, draft } = chat();
    pick('m1', 'Répondre');
    expect(draft.reply()).toEqual(quote);
    expect(bar()?.textContent).toContain('Bob');
    expect(bar()?.textContent).toContain('On part à 8 h ?');
    expect(document.activeElement).toBe(field());
    click(bar()?.querySelector('button'));
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it('un texte part avec sa réponse, qui quitte le brouillon', async () => {
    const { pick, enter, bg, draft, bar } = chat();
    pick('m1', 'Répondre');
    draft.text.set('Oui !');
    await enter();
    const sent = bg.sent.filter((r) => r.type === 'send');
    expect(sent).toEqual([{ type: 'send', text: 'Oui !', to: BOB, reply: quote }]);
    expect(bar()).toBeNull();
    draft.text.set('Et la suite');
    await enter();
    expect(bg.sent.filter((r) => r.type === 'send')[1]).toEqual({
      type: 'send',
      text: 'Et la suite',
      to: BOB,
    });
  });

  it('refusé, le texte garde sa réponse', async () => {
    const { pick, enter, bg, draft, bar } = chat();
    bg.fail = { send: new RequestError('refusé', 'not_linked') };
    pick('m1', 'Répondre');
    draft.text.set('Oui !');
    await enter();
    expect([draft.text(), draft.reply()]).toEqual(['Oui !', quote]);
    expect(bar()).not.toBeNull();
  });

  it('une autre réponse choisie pendant l’envoi reste', async () => {
    const { pick, enter, bg, draft } = chat();
    let done = (): void => undefined;
    vi.spyOn(bg, 'request').mockImplementation(
      () => new Promise<never>((resolve) => (done = () => resolve(undefined as never))),
    );
    pick('m1', 'Répondre');
    draft.text.set('Oui !');
    await enter();
    draft.reply.set({ ...quote, msgId: 'm2' });
    done();
    await vi.waitFor(() => expect(draft.busy()).toBe(false));
    expect(draft.reply()?.msgId).toBe('m2');
  });

  it('le modal de suppression mène à la requête, avec le nom de la personne', () => {
    const { pick, bg, click, el } = chat();
    const run = vi.spyOn(bg, 'run');
    const choose = (label: string) =>
      click([...el.querySelectorAll('dialog button')].find((b) => b.textContent?.trim() === label));
    pick('m2', 'Supprimer');
    choose('Pour tous');
    pick('m1', 'Supprimer');
    choose('Pour moi');
    const place = { place: 'delete', name: 'Bob' };
    expect(run.mock.calls.filter(([r]) => r.type === 'delete')).toEqual([
      [{ type: 'delete', ids: ['m2'], everyone: true, channel: BOB }, place],
      [{ type: 'delete', ids: ['m1'], everyone: false, channel: BOB }, place],
    ]);
  });

  it('une suppression sans accusé se voit sur son message', () => {
    const { row } = chat([asked, answer], { deleting: ['m2'] });
    expect(row('m2').querySelector('.time')?.textContent).toContain('suppression en attente');
    expect(row('m1').querySelector('.time')?.textContent).not.toContain('en attente');
  });

  it('le message cité disparaît : la citation le dit, la réponse tombe, le texte reste', async () => {
    const { pick, bg, fixture, row, bar, el, draft, enter } = chat();
    pick('m1', 'Répondre');
    draft.text.set('Oui !');
    bg.items.set(withoutMessages(bg.items(), new Set(['m1'])));
    await settle(fixture);
    expect(row('m2').querySelector('.excerpt')?.textContent).toBe('Message supprimé');
    expect([bar(), draft.reply(), draft.text()]).toEqual([null, undefined, 'Oui !']);
    expect(el.textContent).not.toContain('On part à 8 h ?');
    await enter();
    const sent = bg.sent.filter((r) => r.type === 'send');
    expect(sent).toEqual([{ type: 'send', text: 'Oui !', to: BOB }]);
  });

  it('tant que l’historique n’est pas lu, la réponse remise au volet reste', async () => {
    const { bg, fixture, bar, draft } = chat([]);
    bg.loaded.set(false);
    draft.answer(quote);
    await settle(fixture);
    expect(bar()?.textContent).toContain('On part à 8 h ?');
    bg.items.set([asked]);
    bg.loaded.set(true);
    await settle(fixture);
    expect(bar()).not.toBeNull();
    bg.items.set([]);
    await settle(fixture);
    expect([bar(), draft.reply()]).toEqual([null, undefined]);
  });

  it.each([
    ['déjà jointe', true],
    ['choisie entre-temps', false],
  ])(
    'envoi refusé après la suppression de l’original, réponse %s : le texte seul reste',
    async (_, same) => {
      const { pick, enter, bg, draft, bar, fixture } = chat();
      let refuse = (): void => undefined;
      const answer = bg.request.bind(bg);
      vi.spyOn(bg, 'request').mockImplementation((req) =>
        req.type === 'send'
          ? new Promise<never>((_resolve, reject) => {
              refuse = () => reject(new RequestError('refusé', 'not_linked'));
            })
          : answer(req),
      );
      if (same) pick('m1', 'Répondre');
      draft.text.set('Oui !');
      await enter();
      if (!same) draft.answer(quote);
      bg.items.set(withoutMessages(bg.items(), new Set(['m1'])));
      await settle(fixture);
      refuse();
      await vi.waitFor(() => expect(draft.busy()).toBe(false));
      await settle(fixture);
      expect([draft.text(), draft.reply(), bar()]).toEqual(['Oui !', undefined, null]);
    },
  );
});

describe('collage dans la conversation', () => {
  function paste(files: File[], text = '') {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { files, getData: () => text } });
    document.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it('une image est jointe, du texte se colle comme avant', () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x' }));
    const { fixture, el } = mount({});
    const image = new File(['x'], 'image.png', { type: 'image/png' });
    expect(paste([image])).toBe(false);
    openChat(fixture, 'Bob');
    expect(paste([], 'bonjour')).toBe(false);
    expect(paste([image], 'A1\tB1')).toBe(false);
    expect(el.querySelector('.pend')).toBeNull();
    expect(paste([image])).toBe(true);
    fixture.detectChanges();
    expect(el.querySelectorAll('.pend').length).toBe(1);
  });
});

describe('erreurs de la popup (J4)', () => {
  it('coupure courte : rien ; longue : une bannière avec Réessayer, sans Tailscale', () => {
    const short = mount({ connection: 'offline', connectionError: 'connexion : délai dépassé' });
    expect(short.el.querySelector('app-error-banner')).toBeNull();
    expect(short.el.textContent).not.toContain('Tailscale');
    short.bg.longOutage.set(true);
    short.fixture.detectChanges();
    const banner = short.el.querySelector('app-error-banner');
    expect(banner?.textContent).toContain(
      'Pas de connexion. Vos messages partiront dès son retour.',
    );
    expect(labels(banner)).toEqual(['Réessayer']);
    expect(short.el.textContent).not.toContain('délai dépassé');
    banner?.querySelector('button')?.click();
    expect(short.bg.sent).toContainEqual({ type: 'reconnect' });
  });

  it('l’admin garde le détail technique derrière « Détails »', () => {
    const { bg, fixture, el } = mount({
      admin: true,
      connection: 'offline',
      connectionError: 'connexion : délai dépassé',
    });
    bg.longOutage.set(true);
    fixture.detectChanges();
    expect(labels(el.querySelector('app-error-banner'))).toEqual(['Réessayer', 'Détails']);
  });

  it('appareil retiré : « Le réinstaller » après une confirmation', () => {
    const { bg, fixture, el } = mount({
      connection: 'auth_failed',
      connectionKind: 'device_revoked',
      connectionError: 'appareil inconnu ou révoqué',
    });
    const banner = () => el.querySelector('app-error-banner');
    expect(banner()?.textContent).toContain("Cet ordinateur n'a plus accès à OldTown.");
    expect(el.textContent).not.toContain('révoqué');
    banner()?.querySelector('button')?.click();
    fixture.detectChanges();
    expect(labels(banner())).toEqual(['Annuler', 'Confirmer']);
    expect(bg.sent).not.toContainEqual({ type: 'forget' });
    [...(banner()?.querySelectorAll('button') ?? [])].at(-1)?.click();
    expect(bg.sent).toContainEqual({ type: 'forget' });
  });

  it('personne retirée : une phrase, sans bouton', () => {
    const { el } = mount({ connection: 'auth_failed', connectionKind: 'user_revoked' });
    const banner = el.querySelector('app-error-banner');
    expect(banner?.textContent).toContain('Votre accès à OldTown a été retiré.');
    expect(labels(banner)).toEqual([]);
  });

  it('éléments perdus et alertes : rien sur l’accueil de l’admin, une pastille sur Réglages', () => {
    const { el } = mount({
      admin: true,
      lostItems: 2,
      alerts: [{ kind: 'fork' }],
    });
    expect(el.querySelector('app-error-banner')).toBeNull();
    expect(el.textContent).not.toContain('Annuaire');
    expect(el.querySelector('[aria-label="Réglages"] .flag')).toBeTruthy();
  });

  it('envoi refusé : la raison sous le champ, le texte gardé, sans texte technique', async () => {
    const { bg, fixture, el } = mount({});
    bg.fail.send = new RequestError('refusé par le serveur (NotAllowed) : …', 'not_linked');
    openChat(fixture, 'Bob');
    await settle(fixture);
    const field = el.querySelector('textarea') as HTMLTextAreaElement;
    field.value = 'Bonjour';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (el.querySelector('[aria-label="Envoyer"]') as HTMLButtonElement).click();
    await settle(fixture);
    const state = el.querySelector('.composer app-error-state');
    expect(state?.textContent).toContain('Bob ne peut pas recevoir vos messages.');
    expect(el.textContent).not.toContain('NotAllowed');
    expect(field.value).toBe('Bonjour');
    expect(el.querySelector('[role="alert"].banner')).toBeNull();
  });

  it('fichiers : réception interrompue et envoi interrompu sur leur bulle, « Expiré » à la place de la taille', () => {
    const received = (name: string, file: Partial<Item['file']>): Item => ({
      msgId: name,
      from: 'dev_bob',
      fromName: 'Téléphone de Bob',
      fromUser: 'usr_bob',
      createdAt: new Date().toISOString(),
      kind: 'file',
      body: name,
      file: { blobId: `blob_${name}`, name, mime: 'image/jpeg', size: 1_000, ...file },
      to: ['dev_me'],
    });
    const { bg, fixture, el } = mount(
      {
        transfers: [
          {
            id: 'outgoing/x',
            direction: 'up',
            name: 'video.mp4',
            done: 0,
            total: 200,
            error: 'transfert : relais injoignable : …',
            errorKind: 'interrupted',
            channel: 'user:usr_bob',
          },
        ],
      },
      [
        received('a.jpg', { error: 'réception impossible : morceau 3 altéré' }),
        received('b.jpg', { error: 'fichier expiré : il n’est plus sur le relais' }),
      ],
    );
    openChat(fixture, 'Bob');
    const states = [...el.querySelectorAll('.messages app-error-state')];
    expect(states.map((s) => s.querySelector('.msg')?.textContent?.trim())).toEqual([
      'Réception interrompue',
      'Envoi interrompu',
    ]);
    expect(labels(states[0])).toEqual(['Réessayer', 'Annuler']);
    expect(labels(states[1])).toEqual(['Réessayer', 'Annuler']);
    const metas = [...el.querySelectorAll('.messages .bubble .meta')].map((m) =>
      m.textContent?.trim(),
    );
    expect(metas).toContain('Expiré');
    expect(el.textContent).not.toContain('Fichier expiré');
    expect(el.textContent).not.toContain('morceau');
    states[0]?.querySelector('button')?.click();
    states[1]?.querySelector('button')?.click();
    expect(bg.sent).toContainEqual({
      type: 'retry-download',
      msgId: 'a.jpg',
      blobId: 'blob_a.jpg',
    });
    expect(bg.sent).toContainEqual({ type: 'retry-upload', path: 'outgoing/x' });
  });

  it('photo pas encore copiée ici : un bouton au centre récupère l’original sur place', () => {
    const file = {
      blobId: 'blob_loin',
      name: 'loin.jpg',
      mime: 'image/jpeg',
      size: 1_000,
      thumb: 'UklGRg==',
    };
    const post: Item = {
      msgId: 'recu',
      from: 'dev_bob',
      fromName: 'Téléphone de Bob',
      fromUser: 'usr_bob',
      createdAt: new Date().toISOString(),
      kind: 'post',
      body: '',
      to: ['dev_me'],
      files: [file],
    };
    const { bg, fixture, el } = mount({}, [post]);
    openChat(fixture, 'Bob');
    const list = el.querySelector('.messages') as HTMLElement;
    list.scrollTop = 7;
    const button = el.querySelector<HTMLButtonElement>('.tile') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Télécharger loin.jpg');
    expect(button.querySelector('.fetch app-icon')).not.toBeNull();
    button.click();
    button.click();
    fixture.detectChanges();
    expect(button.querySelector('.fetch')?.textContent?.trim()).toBe('0 %');
    expect(bg.sent.filter((r) => r.type === 'retry-download')).toEqual([
      { type: 'retry-download', msgId: 'recu', blobId: 'blob_loin' },
    ]);
    bg.items.set([{ ...post, files: [{ ...file, cached: true }] }]);
    fixture.detectChanges();
    expect(button.querySelector('.fetch')).toBeNull();
    expect(button.getAttribute('aria-label')).toBe('loin.jpg');
    expect(button.querySelector('.original')).not.toBeNull();
    expect(list.scrollTop).toBe(7);
  });

  it('photos : l’original dès qu’il est copié ici, sinon la vignette', async () => {
    const thumb = 'UklGRg==';
    const photo = (name: string, over: Partial<NonNullable<Item['file']>> = {}) => ({
      blobId: `blob_${name}`,
      name,
      mime: 'image/jpeg',
      size: 1_000,
      thumb,
      ...over,
    });
    const post = (msgId: string, over: Partial<Item>): Item => ({
      msgId,
      from: 'dev_bob',
      fromName: 'Téléphone de Bob',
      fromUser: 'usr_bob',
      createdAt: new Date().toISOString(),
      kind: 'post',
      body: '',
      to: ['dev_me'],
      ...over,
    });
    const { fixture, el } = mount({}, [
      post('recu', {
        files: [
          photo('ici.jpg', { cached: true }),
          photo('loin.jpg'),
          photo('a.heic', { cached: true, mime: 'image/heic' }),
        ],
      }),
      post('envoye', {
        from: 'dev_me',
        fromUser: undefined,
        toUser: 'usr_bob',
        outgoing: true,
        files: [photo('gardee.jpg', { cached: true }), photo('ancienne.jpg')],
      }),
    ]);
    openChat(fixture, 'Bob');
    const tile = (name: string) =>
      el.querySelector<HTMLButtonElement>(`.tile[aria-label="${name}"]`) as HTMLButtonElement;
    const sources = (name: string) =>
      [...tile(name).querySelectorAll('img')].map((i) => i.getAttribute('src'));
    const small = `data:image/webp;base64,${thumb}`;
    expect(sources('ici.jpg')).toEqual([small, 'f/blob_ici.jpg/ici.jpg']);
    expect(sources('Télécharger loin.jpg')).toEqual([small]);
    expect(sources('a.heic')).toEqual([small]);
    expect(sources('gardee.jpg')).toEqual([small, 'f/blob_gardee.jpg/gardee.jpg']);
    expect(tile('gardee.jpg').disabled).toBe(false);
    expect(tile('ancienne.jpg').disabled).toBe(true);

    const original = tile('ici.jpg').querySelector('.original') as HTMLImageElement;
    let decoded = () => undefined as void;
    original.decode = () => new Promise((resolve) => (decoded = resolve));
    original.dispatchEvent(new Event('load'));
    tile('gardee.jpg').querySelector('.original')?.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(sources('ici.jpg')).toEqual([small, 'f/blob_ici.jpg/ici.jpg']);
    decoded();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(sources('ici.jpg')).toEqual(['f/blob_ici.jpg/ici.jpg']);
    expect(sources('gardee.jpg')).toEqual([small]);
  });
});
