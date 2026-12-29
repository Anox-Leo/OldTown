import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

import {
  type FileView,
  type ForwardItem,
  type Item,
  type MemberView,
  NO_PHOTOS,
  type PersonDeviceView,
  type PersonView,
  type PhotosView,
  type Request,
  RequestError,
  type StateView,
} from '../shared/api';
import { FILE_TTL_MS } from '../shared/files';
import { detailOf } from '../shared/failure';
import { kindOf, userError } from '../shared/user-error';
import { App } from './app';
import { BackgroundService, type Place } from './background.service';
import { Drafts } from './draft';
import { BriefMessages } from './errors';
import { canForward, forwardOrder, forwardTargets, forwardedText } from './forward';
import { HomeComponent } from './home';

const NOW = 10 * FILE_TTL_MS;

const item = (msgId: string, over: Partial<Item> = {}): Item => ({
  msgId,
  from: 'dev_bob',
  fromName: 'Bob',
  createdAt: new Date(NOW).toISOString(),
  kind: over.files ? 'post' : 'text',
  body: '',
  to: ['dev_me'],
  ...over,
});

const photo = (blobId: string, over: Partial<FileView> = {}): FileView => ({
  blobId,
  name: `${blobId}.jpg`,
  mime: 'image/jpeg',
  size: 1_000,
  ...over,
});

const member = (device_id: string, name: string): MemberView => ({
  device_id,
  name,
  sign_fingerprint: '',
  exchange_fingerprint: '',
  added_epoch: 1,
});

const device = (device_id: string, kind?: PersonDeviceView['kind']): PersonDeviceView => ({
  device_id,
  name: device_id,
  ...(kind ? { kind } : {}),
  reachable: true,
  default: false,
  up_to_date: true,
  online: false,
});

const person = (
  user: string,
  name: string,
  devices: PersonDeviceView[] = [],
  role: PersonView['role'] = 'member',
): PersonView => ({ user, name, role, muted: false, devices });

const members = [
  member('dev_me', 'MacBook'),
  member('dev_tab', 'Tablette'),
  member('dev_tel', 'Portable'),
  member('dev_cli', 'Terminal'),
];

const people = [
  person('usr_me', 'Alice', [
    device('dev_me', 'laptop'),
    device('dev_tab', 'tablet'),
    device('dev_tel', 'phone'),
    device('dev_cli', 'cli'),
  ]),
  person('usr_zoe', 'Zoé'),
  person('usr_bob', 'Bob Martin'),
  person('usr_eric', 'Éric'),
  person('usr_codes', 'Codes', [], 'service'),
];

const names = (items: Item[]) =>
  forwardTargets(members, items, 'dev_me', people).map((t) => t.name);

describe('règles du transfert', () => {
  it('les personnes avant mes appareils ; ni service, ni ligne de commande, ni moi', () => {
    expect(names([])).toEqual(['Bob Martin', 'Éric', 'Zoé', 'Portable', 'Tablette']);
    const [bob, , , phone] = forwardTargets(members, [], 'dev_me', people);
    expect(bob).toMatchObject({ channel: 'user:usr_bob', kind: 'person' });
    expect(phone).toMatchObject({ channel: 'dev_tel', kind: 'phone' });
  });

  it('chacun dans l’ordre du partage : les plus échangés, puis les plus récents', () => {
    const at = (n: number) => new Date(NOW + n).toISOString();
    expect(
      names([
        item('1', { fromUser: 'usr_eric', createdAt: at(9) }),
        item('2', { fromUser: 'usr_zoe', createdAt: at(1) }),
        item('3', { outgoing: true, toUser: 'usr_zoe', toDevice: 'dev_zoe', createdAt: at(2) }),
        item('4', { from: 'dev_tab', createdAt: at(3) }),
        item('5', { fromUser: 'usr_codes', createdAt: at(4) }),
      ]),
    ).toEqual(['Zoé', 'Éric', 'Bob Martin', 'Tablette', 'Portable']);
  });

  it('les messages partent du plus ancien au plus récent', () => {
    const at = (msgId: string, n: number) => item(msgId, { createdAt: new Date(n).toISOString() });
    const ids = (items: Item[]) => forwardOrder(items).map((i) => i.msgId);
    expect(ids([at('m3', 30), at('m2', 20), at('m1', 10)])).toEqual(['m1', 'm2', 'm3']);
    expect(ids([at('b', 5), at('a', 5)])).toEqual(['a', 'b']);
    expect(ids([])).toEqual([]);
  });

  it('un texte est toujours transférable', () => {
    expect(canForward([item('a')], NOW)).toBe(true);
    expect(canForward([item('a'), item('b', { outgoing: true })], NOW)).toBe(true);
    expect(canForward([], NOW)).toBe(false);
  });

  it('un fichier reçu l’est tant qu’il se lit ou se télécharge', () => {
    const old = new Date(NOW - FILE_TTL_MS).toISOString();
    const fresh = item('a', { files: [photo('a')] });
    const expired = item('b', { files: [photo('b')], createdAt: old });
    const saved = item('c', { files: [photo('c', { cached: true })], createdAt: old });
    expect(canForward([fresh], NOW)).toBe(true);
    expect(canForward([expired], NOW)).toBe(false);
    expect(canForward([saved], NOW)).toBe(true);
    expect(canForward([fresh, expired], NOW)).toBe(false);
    expect(canForward([item('t'), expired], NOW)).toBe(false);
  });

  it('un fichier envoyé seulement si sa copie est encore ici', () => {
    const kept = [photo('a', { cached: true }), photo('b', { cached: true })];
    const sent = item('a', { outgoing: true, files: kept });
    expect(canForward([sent], NOW)).toBe(true);
    expect(canForward([{ ...sent, files: [...kept, photo('c')] }], NOW)).toBe(false);
    expect(canForward([item('f', { outgoing: true, file: photo('f') })], NOW)).toBe(false);
  });

  it('un fichier que le relais n’a plus ne l’est pas', () => {
    const failed = (errorKind: FileView['errorKind']) =>
      item('a', { files: [photo('b', { error: 'x', errorKind })] });
    expect(canForward([failed('file_expired')], NOW)).toBe(false);
    expect(canForward([failed('interrupted')], NOW)).toBe(true);
  });

  it('le message bref nomme un destinataire seul', () => {
    expect(forwardedText(['Alice'])).toBe('Transféré à Alice');
    expect(forwardedText(['Alice', 'Bob', 'Portable'])).toBe('Transféré à 3 conversations');
  });
});

class FakeBackground {
  readonly state = signal<StateView>({
    version: '1.4.0',
    phase: 'ready',
    connection: 'online',
    recipient: '',
    pendingSends: 0,
    transfers: [],
    relayAccess: true,
    device: { id: 'dev_me', name: 'MacBook', serverUrl: 'wss://relais' },
    group: { epoch: 1, key_fingerprint: '', roster_version: 1, members },
    people,
    me: 'usr_me',
    admin: false,
    alerts: [],
    lostItems: 0,
    opened: {},
  });
  readonly items = signal<Item[]>([item('m1', { fromUser: 'usr_bob', body: 'salut' })]);
  readonly openChat = signal<string | undefined>(undefined);
  readonly longOutage = signal(false);
  readonly photos = signal<PhotosView>(NO_PHOTOS);
  readonly loaded = signal(true);
  readonly connect = (): void => undefined;
  readonly forwards: Request[] = [];
  answer: () => Promise<void> = () => Promise.resolve();
  run(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  async request<T>(req: Request): Promise<T> {
    if (req.type === 'forward') {
      this.forwards.push(req);
      await this.answer();
    }
    return [] as T;
  }
  explain(e: unknown, place: Place) {
    return userError(kindOf(e), { ...place, admin: false, device: 'computer' }, detailOf(e));
  }
}

describe('vue du transfert', () => {
  const BOB = 'user:usr_bob';

  function mount(items: ForwardItem[] = [{ msgId: 'm1' }]) {
    const bg = new FakeBackground();
    TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
    const fixture = TestBed.createComponent(App);
    const el = fixture.nativeElement as HTMLElement;
    document.body.append(el);
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const target = (name: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('.target')].find(
        (b) => b.querySelector('.name')?.textContent === name,
      ) as HTMLButtonElement;
    const show = async () => {
      fixture.detectChanges();
      bg.openChat.set(BOB);
      await settle();
      TestBed.inject(Drafts).of(BOB).text.set('mon brouillon');
      const home = fixture.debugElement.query(By.directive(HomeComponent))
        .componentInstance as unknown as { openForward(items: ForwardItem[]): void };
      home.openForward(items);
      await settle();
    };
    const pick = async (...picked: string[]) => {
      for (const name of picked) target(name).click();
      await settle();
    };
    const send = () => el.querySelector<HTMLButtonElement>('[aria-label="Envoyer"]');
    const brief = () => TestBed.inject(BriefMessages).current()?.error;
    return { bg, el, settle, show, pick, target, send, brief };
  }

  const inChat = (el: HTMLElement) => ({
    name: el.querySelector('app-chat header .name')?.textContent?.trim(),
    draft: el.querySelector<HTMLTextAreaElement>('app-chat .composer textarea')?.value,
  });

  afterEach(() => {
    TestBed.inject(BriefMessages).dismiss();
    TestBed.resetTestingModule();
    document.body.className = '';
  });

  it('remplace la conversation : deux sections, sans champ avant un choix', async () => {
    const { el, show, pick, target, send } = mount();
    await show();
    expect(el.querySelector('app-chat')).toBeNull();
    expect(el.querySelector('h1')?.textContent).toBe('Transférer');
    const sections = [...el.querySelectorAll('section')].map((s) => [
      s.querySelector('h2')?.textContent,
      [...s.querySelectorAll('.name')].map((n) => n.textContent),
    ]);
    expect(sections).toEqual([
      ['Personnes', ['Bob Martin', 'Éric', 'Zoé']],
      ['Mes appareils', ['Portable', 'Tablette']],
    ]);
    expect(document.activeElement).toBe(target('Bob Martin'));
    expect(send()).toBeNull();
    await pick('Zoé');
    expect(target('Zoé').getAttribute('aria-checked')).toBe('true');
    expect(el.querySelector('footer textarea')?.getAttribute('placeholder')).toBe('Message');
    await pick('Zoé');
    expect(target('Zoé').getAttribute('aria-checked')).toBe('false');
    expect(send()).toBeNull();
  });

  it('s’ouvre depuis la sélection de la conversation', async () => {
    const { bg, el, settle, show, pick, send } = mount([]);
    await show();
    el.querySelector<HTMLElement>('[data-row="m1"] [role="checkbox"]')?.click();
    await settle();
    el.querySelector<HTMLElement>('app-selection-bar [aria-label="Transférer"]')?.click();
    await settle();
    expect(el.querySelector('app-chat')).toBeNull();
    await pick('Zoé');
    send()?.click();
    await vi.waitFor(() =>
      expect(bg.forwards).toEqual([
        { type: 'forward', items: [{ msgId: 'm1' }], to: ['user:usr_zoe'], note: '' },
      ]),
    );
  });

  it('envoie une fois, puis revient à la conversation et à son brouillon', async () => {
    const items = [{ msgId: 'm1' }, { msgId: 'm2', blobIds: ['b'] }];
    const { bg, el, settle, show, pick, send, brief } = mount(items);
    let stored = (): void => undefined;
    bg.answer = () => new Promise((resolve) => (stored = resolve));
    await show();
    await pick('Tablette', 'Zoé');
    const note = el.querySelector('footer textarea') as HTMLTextAreaElement;
    note.value = 'Regarde';
    note.dispatchEvent(new Event('input'));
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    send()?.click();
    await settle();
    expect(send()?.disabled).toBe(true);
    expect(bg.forwards).toEqual([
      { type: 'forward', items, to: ['user:usr_zoe', 'dev_tab'], note: 'Regarde' },
    ]);
    expect(brief()).toBeUndefined();
    stored();
    await vi.waitFor(() => expect(brief()?.text).toBe('Transféré à 2 conversations'));
    await settle();
    expect(inChat(el)).toEqual({ name: 'Bob Martin', draft: 'mon brouillon' });
  });

  it('un seul destinataire est nommé', async () => {
    const { show, pick, send, brief } = mount();
    await show();
    await pick('Zoé');
    send()?.click();
    await vi.waitFor(() => expect(brief()?.text).toBe('Transféré à Zoé'));
  });

  it('refusé : le choix reste, et l’envoi se réessaie', async () => {
    const { bg, el, settle, show, pick, send, brief } = mount();
    bg.answer = () => Promise.reject(new RequestError('plein', 'internal'));
    await show();
    await pick('Zoé');
    send()?.click();
    await vi.waitFor(() => expect(brief()?.text).toBe('Message non envoyé.'));
    await settle();
    expect([el.querySelector('app-forward') === null, send()?.disabled]).toEqual([false, false]);
    bg.answer = () => Promise.resolve();
    TestBed.inject(BriefMessages).act('retry');
    await vi.waitFor(() => expect(brief()?.text).toBe('Transféré à Zoé'));
    expect(bg.forwards).toHaveLength(2);
  });

  it('Échap et la flèche reviennent à la conversation, sans fermer la popup', async () => {
    const { el, settle, show } = mount([{ msgId: 'sorti' }]);
    await show();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(escape);
    await settle();
    expect(escape.defaultPrevented).toBe(true);
    expect(inChat(el)).toEqual({ name: 'Bob Martin', draft: 'mon brouillon' });
    await show();
    el.querySelector<HTMLButtonElement>('app-forward [aria-label="Retour"]')?.click();
    await settle();
    expect(inChat(el)).toEqual({ name: 'Bob Martin', draft: 'mon brouillon' });
  });

  it.each([
    ['Échap', ['m1']],
    ['Retour', ['m1']],
    ['Envoyer', []],
  ])('%s rend le champ de saisie, avec ou sans la sélection', async (how, picked) => {
    const { el, settle, show, pick, send } = mount([]);
    const checked = () =>
      [...el.querySelectorAll<HTMLElement>('app-chat .picked')].map((r) => r.dataset['row']);
    await show();
    el.querySelector<HTMLElement>('[data-row="m1"] [role="checkbox"]')?.click();
    await settle();
    el.querySelector<HTMLElement>('app-selection-bar [aria-label="Transférer"]')?.click();
    await settle();
    if (how === 'Envoyer') {
      await pick('Zoé');
      send()?.click();
    } else if (how === 'Retour') {
      el.querySelector<HTMLElement>('app-forward [aria-label="Retour"]')?.click();
    } else {
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
      document.activeElement?.dispatchEvent(escape);
    }
    await vi.waitFor(async () => {
      await settle();
      expect(el.querySelector('app-chat')).not.toBeNull();
    });
    expect(document.activeElement).toBe(el.querySelector('.composer textarea'));
    expect(checked()).toEqual(picked);
  });

  it('quitter la vue pendant l’envoi ne casse rien, le message bref vient quand même', async () => {
    const { bg, el, settle, show, pick, send, brief } = mount();
    let stored = (): void => undefined;
    bg.answer = () => new Promise((resolve) => (stored = resolve));
    await show();
    await pick('Zoé');
    send()?.click();
    el.querySelector<HTMLButtonElement>('app-forward [aria-label="Retour"]')?.click();
    await settle();
    stored();
    await vi.waitFor(() => expect(brief()?.text).toBe('Transféré à Zoé'));
  });

  it('une autre conversation ouverte dehors ferme la vue', async () => {
    const { bg, el, settle, show } = mount();
    await show();
    bg.openChat.set('dev_tel');
    await settle();
    expect(inChat(el).name).toBe('Portable');
  });
});
