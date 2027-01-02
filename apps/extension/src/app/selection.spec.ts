import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

import {
  type FileView,
  type Item,
  NO_PHOTOS,
  type PersonView,
  type PhotosView,
  type Request,
  type StateView,
} from '../shared/api';
import { BackgroundService } from './background.service';
import { ChatComponent } from './chat';
import { Drafts } from './draft';
import { BriefComponent } from './errors';
import { HOLD_MS } from './hold';
import {
  canDeleteForEveryone,
  canReply,
  clearText,
  clearable,
  deleteTitle,
  selectable,
  selectedIn,
  toggle,
} from './selection';

const item = (msgId: string, over: Partial<Item> = {}): Item => ({
  msgId,
  from: 'd-1',
  fromName: 'Téléphone',
  createdAt: new Date().toISOString(),
  kind: over.files ? 'post' : over.file ? 'file' : 'text',
  body: '',
  to: [],
  ...over,
});

const photo = (id: string, over: Partial<FileView> = {}): FileView => ({
  blobId: id,
  name: `${id}.jpg`,
  mime: 'image/jpeg',
  size: 1_000,
  ...over,
});

const doc = (id: string): FileView => ({
  blobId: id,
  name: `${id}.pdf`,
  mime: 'application/pdf',
  size: 1_000,
});

const mine = item('m1', { outgoing: true, toUser: 'u-bob' });
const fromMyLaptop = item('m2', { toUser: 'u-bob' });
const fromBob = item('m3', { fromUser: 'u-bob' });
const waiting = item('m4', { outgoing: true, toUser: 'u-bob', pending: true });
const fromService = item('m5', { fromUser: 'u-codes' });
const betweenMyDevices = item('m6', { outgoing: true });

describe('règles de la sélection (mêmes cas que SelectionTest)', () => {
  it('un message en attente ne se coche pas', () => {
    expect(selectable(mine)).toBe(true);
    expect(selectable(fromBob)).toBe(true);
    expect(selectable(waiting)).toBe(false);
  });

  it('un clic ajoute puis retire, le dernier termine la sélection', () => {
    expect(toggle(new Set(), 'm1')).toEqual(new Set(['m1']));
    expect(toggle(new Set(['m1']), 'm3')).toEqual(new Set(['m1', 'm3']));
    expect(toggle(new Set(['m1', 'm3']), 'm1')).toEqual(new Set(['m3']));
    expect(toggle(new Set(['m3']), 'm3')).toEqual(new Set());
  });

  it('un message supprimé sort de la sélection', () => {
    expect(selectedIn([fromBob, fromMyLaptop], new Set(['m1', 'm3']))).toEqual([fromBob]);
    expect(selectedIn([fromBob], new Set(['m1']))).toEqual([]);
  });

  it('vider une discussion : ses messages seulement, sans celui qui attend', () => {
    const items = [mine, fromMyLaptop, fromBob, waiting, fromService, betweenMyDevices];
    expect(clearable(items, 'user:u-bob', 'd-1')).toEqual([mine, fromMyLaptop, fromBob]);
    expect(clearable(items, 'user:u-codes', 'd-1')).toEqual([fromService]);
    expect(clearable([waiting], 'user:u-bob', 'd-1')).toEqual([]);
  });

  it('la confirmation nomme la discussion', () => {
    expect(clearText('person', 'Bob')).toBe(
      'Tous les messages avec Bob seront supprimés, pour vous uniquement.',
    );
    expect(clearText('laptop', 'Portable')).toBe(
      'Tous les messages avec Portable seront supprimés.',
    );
    expect(clearText('service', 'Codes')).toBe('Tous les messages de Codes seront supprimés.');
  });

  it('on répond à un seul message, jamais à un service', () => {
    expect(canReply([fromBob], false)).toBe(true);
    expect(canReply([betweenMyDevices], false)).toBe(true);
    expect(canReply([fromBob, mine], false)).toBe(false);
    expect(canReply([fromService], true)).toBe(false);
    expect(canReply([], false)).toBe(false);
  });

  it('supprimer pour tous : seulement mes messages à une personne', () => {
    expect(canDeleteForEveryone([mine], 'user:u-bob')).toBe(true);
    expect(canDeleteForEveryone([mine, fromMyLaptop], 'user:u-bob')).toBe(true);
    expect(canDeleteForEveryone([fromBob], 'user:u-bob')).toBe(false);
    expect(canDeleteForEveryone([mine, fromBob], 'user:u-bob')).toBe(false);
    expect(canDeleteForEveryone([fromService], 'user:u-codes')).toBe(false);
    expect(canDeleteForEveryone([betweenMyDevices], 'd-laptop')).toBe(false);
    expect(canDeleteForEveryone([], 'user:u-bob')).toBe(false);
  });

  it('le titre dit ce qui est supprimé', () => {
    const photos = item('p', { files: ['a', 'b', 'c', 'd'].map((id) => photo(id)) });
    const mixed = item('x', { files: [photo('a'), doc('b')] });
    expect(deleteTitle([mine])).toBe('Supprimer ce message ?');
    expect(deleteTitle([mine, fromBob, photos])).toBe('Supprimer 3 messages ?');
    expect(deleteTitle([photos])).toBe('Supprimer cet envoi de 4 photos ?');
    expect(deleteTitle([mixed])).toBe('Supprimer cet envoi de 2 fichiers ?');
    expect(deleteTitle([item('p1', { files: [photo('a')] })])).toBe('Supprimer ce message ?');
    expect(deleteTitle([item('f1', { file: doc('a') })])).toBe('Supprimer ce message ?');
  });
});

const ME = 'd-me';
const BOB = 'user:u-bob';
const CODES = 'user:u-codes';
const LAPTOP = 'd-laptop';

const person = (user: string, name: string, role: PersonView['role']): PersonView => ({
  user,
  name,
  role,
  muted: false,
  devices: [],
});

const at = (minute: number) => new Date(Date.now() - (60 - minute) * 60_000).toISOString();

const sent = item('b1', {
  from: ME,
  outgoing: true,
  toUser: 'u-bob',
  body: 'salut',
  createdAt: at(1),
});
const link = item('b2', {
  fromUser: 'u-bob',
  kind: 'link',
  body: 'https://exemple.net/',
  createdAt: at(2),
});
const photos = item('b3', {
  fromUser: 'u-bob',
  files: ['v1', 'v2', 'v3', 'v4', 'v5'].map((id) => photo(id, { cached: true })),
  createdAt: at(3),
});
const received = item('b4', {
  fromUser: 'u-bob',
  file: { ...doc('devis'), mime: 'application/zip', name: 'devis.zip' },
  createdAt: at(4),
});
const pending = item('b5', {
  from: ME,
  outgoing: true,
  toUser: 'u-bob',
  body: 'bientôt',
  pending: true,
  createdAt: at(5),
});
const code = item('c1', { fromUser: 'u-codes', body: '771204' });
const toLaptop = item('l1', { from: ME, outgoing: true, to: [LAPTOP], body: 'note' });

const channel = signal(BOB);
const forwards: { msgId: string }[][] = [];
const removals: { ids: string[]; everyone: boolean }[] = [];

@Component({
  selector: 'app-selection-host',
  imports: [BriefComponent, ChatComponent],
  template: `
    <app-chat
      [channel]="channel()"
      (forward)="forwards.push($event)"
      (remove)="removals.push($event)"
    />
    <app-brief />
  `,
})
class HostComponent {
  protected readonly channel = channel;
  protected readonly forwards = forwards;
  protected readonly removals = removals;
}

function show(at = BOB, items: Item[] = [sent, link, photos, received, pending, code, toLaptop]) {
  channel.set(at);
  const requests: Request[] = [];
  const bg = {
    state: signal<StateView>({
      version: '1.4.0',
      phase: 'ready',
      connection: 'online',
      recipient: '',
      pendingSends: 0,
      transfers: [],
      relayAccess: true,
      device: { id: ME, name: 'MacBook', serverUrl: 'wss://relais' },
      group: { epoch: 1, key_fingerprint: '', roster_version: 1, members: [] },
      people: [person('u-bob', 'Bob', 'member'), person('u-codes', 'Codes', 'service')],
      me: 'u-me',
      admin: false,
      alerts: [],
      lostItems: 0,
      opened: {},
    }),
    items: signal(items),
    loaded: signal(true),
    photos: signal<PhotosView>(NO_PHOTOS),
    longOutage: signal(false),
    run: async (req: Request) => void requests.push(req),
    request: async (req: Request) => void requests.push(req),
  };
  TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
  const fixture = TestBed.createComponent(HostComponent);
  const el = fixture.nativeElement as HTMLElement;
  document.body.append(el);
  fixture.detectChanges();
  const get = <T extends HTMLElement = HTMLElement>(selector: string, inside: Element = el): T => {
    const found = inside.querySelector<T>(selector);
    if (!found) throw new Error(`absent : ${selector}`);
    return found;
  };
  const row = (id: string) => get(`[data-row="${id}"]`);
  const box = (id: string) => get('[role="checkbox"]', row(id));
  const act = (change: () => unknown) => {
    change();
    fixture.detectChanges();
  };
  const pointer = (type: string, target: Element, x = 100, y = 100) =>
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }),
    );
  return {
    bg,
    el,
    chat: fixture.debugElement.query(By.directive(ChatComponent)).componentInstance as object,
    row,
    box,
    act,
    pointer,
    requests: () => requests.filter((r) => r.type !== 'mark-read'),
    find: (selector: string) => el.querySelector<HTMLElement>(selector),
    click: (target: Element) => act(() => (target as HTMLElement).click()),
    wait: (ms: number) => act(() => vi.advanceTimersByTime(ms)),
    hold: (target: Element) =>
      act(() => {
        pointer('pointerdown', target);
        vi.advanceTimersByTime(HOLD_MS);
      }),
    count: () => el.querySelector('app-selection-bar .count')?.textContent?.trim(),
    checked: () =>
      [...el.querySelectorAll('[role="checkbox"][aria-checked="true"]')].map(
        (b) => b.closest<HTMLElement>('[data-row]')?.dataset['row'],
      ),
    icon: (name: string) => get(`app-selection-bar [aria-label="${name}"]`),
    choices: () =>
      [...el.querySelectorAll('dialog button')].map((b) => b.textContent?.trim() ?? ''),
    choose(label: string) {
      const button = [...el.querySelectorAll<HTMLElement>('dialog button')].find(
        (b) => b.textContent?.trim() === label,
      );
      if (!button) throw new Error(`pas de choix ${label}`);
      act(() => button.click());
    },
    press(key: string) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      act(() => (document.activeElement ?? document.body).dispatchEvent(event));
      return event;
    },
  };
}

describe('sélection dans la conversation', () => {
  const create = vi.fn(async () => ({}));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('chrome', { tabs: { create }, windows: { create } });
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
      this.querySelector('button')?.focus();
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  });

  afterEach(() => {
    getSelection()?.removeAllRanges();
    TestBed.resetTestingModule();
    for (const list of [forwards, removals]) list.length = 0;
    create.mockClear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('appui long : coche le message, et le clic qui suit ne l’ouvre ni ne le décoche', () => {
    const s = show();
    const bubble = s.row('b2').querySelector('.bubble') as HTMLElement;
    s.act(() => s.pointer('pointerdown', bubble));
    s.wait(HOLD_MS - 1);
    expect(s.count()).toBeUndefined();
    s.wait(1);
    expect(s.count()).toBe('1');
    expect(s.find('header')).toBeNull();
    s.act(() => s.pointer('pointerup', bubble));
    s.click(bubble);
    expect(s.checked()).toEqual(['b2']);
    expect(create).not.toHaveBeenCalled();
    s.click(bubble);
    expect(s.count()).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
  });

  it('après un appui long sans clic, le geste suivant compte', () => {
    const s = show();
    s.hold(s.row('b2').querySelector('.bubble') as HTMLElement);
    const other = s.row('b1');
    s.act(() => {
      s.pointer('pointerdown', other);
      s.pointer('pointerup', other);
    });
    s.click(other);
    expect(s.checked()).toEqual(['b1', 'b2']);
    s.press('Tab');
    s.click(s.box('b1'));
    expect(s.checked()).toEqual(['b2']);
  });

  it('un clic court ouvre comme avant', () => {
    const s = show();
    const bubble = s.row('b2').querySelector('.bubble') as HTMLElement;
    s.act(() => {
      s.pointer('pointerdown', bubble);
      vi.advanceTimersByTime(HOLD_MS - 100);
      s.pointer('pointerup', bubble);
    });
    s.click(bubble);
    s.wait(HOLD_MS);
    expect(create).toHaveBeenCalledWith({ url: 'https://exemple.net/' });
    expect(s.count()).toBeUndefined();
  });

  it('appui long annulé par un déplacement, le défilement ou le menu du clic droit', () => {
    const s = show();
    const bubble = s.row('b1').querySelector('.bubble') as HTMLElement;
    const cancelled = (cancel: () => unknown) => {
      s.act(() => {
        s.pointer('pointerdown', bubble);
        cancel();
        vi.advanceTimersByTime(HOLD_MS);
      });
      return s.count() === undefined;
    };
    expect(cancelled(() => s.pointer('pointermove', bubble, 112, 100))).toBe(true);
    expect(cancelled(() => s.find('.messages')?.dispatchEvent(new Event('scroll')))).toBe(true);
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    expect(cancelled(() => bubble.dispatchEvent(menu))).toBe(true);
    expect(menu.defaultPrevented).toBe(false);
    expect(cancelled(() => s.pointer('pointermove', bubble, 103, 100))).toBe(false);
  });

  it('appui long annulé par un texte sélectionné dans le message, pas ailleurs', () => {
    const s = show();
    const select = (id: string) =>
      getSelection()?.selectAllChildren(s.row(id).querySelector('.text') as HTMLElement);
    const bubble = s.row('b1').querySelector('.bubble') as HTMLElement;
    select('b1');
    s.hold(bubble);
    expect(s.count()).toBeUndefined();
    select('b2');
    s.hold(bubble);
    expect(s.checked()).toEqual(['b1']);
  });

  it('case : coche, ajoute, retire ; plus rien de coché termine le mode', () => {
    const s = show();
    expect(s.box('b1').getAttribute('aria-label')).toBe('Vous : salut');
    expect(s.box('b1').getAttribute('aria-checked')).toBe('false');
    s.click(s.box('b1'));
    expect(s.box('b1').getAttribute('aria-checked')).toBe('true');
    expect(s.row('b1').classList.contains('picked')).toBe(true);
    s.click(s.box('b3'));
    expect(s.count()).toBe('2');
    expect(s.find('.count')?.getAttribute('aria-label')).toBe('2 messages sélectionnés');
    s.click(s.box('b1'));
    s.click(s.box('b3'));
    expect(s.count()).toBeUndefined();
    expect(s.find('header .name')?.textContent).toBe('Bob');
    expect(document.activeElement).toBe(s.box('b3'));
  });

  it('en mode sélection, rien ne s’ouvre, ne se télécharge ni ne se déplie', () => {
    const s = show();
    s.click(s.box('b1'));
    expect(s.row('b3').querySelector('.line')?.hasAttribute('inert')).toBe(true);
    const targets: [string, string][] = [
      ['b2', '.bubble'],
      ['b3', '.tile'],
      ['b3', '.tile:last-child'],
      ['b3', '.all'],
      ['b4', '.bubble'],
      ['b4', 'a.side'],
      ['b1', '.side'],
    ];
    for (const [id, selector] of targets) {
      const before = s.checked().includes(id);
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      s.act(() => s.row(id).querySelector(selector)?.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
      expect(s.checked().includes(id)).toBe(!before);
    }
    expect(create).not.toHaveBeenCalled();
    expect(s.requests()).toEqual([]);
  });

  it('un message en attente n’a pas de case et reste hors de la sélection', () => {
    const s = show();
    expect(s.row('b5').querySelector('[role="checkbox"]')).toBeNull();
    const bubble = s.row('b5').querySelector('.bubble') as HTMLElement;
    s.hold(bubble);
    expect(s.count()).toBeUndefined();
    s.click(s.box('b1'));
    s.click(bubble);
    expect(s.checked()).toEqual(['b1']);
  });

  it('Échap ferme le modal, puis quitte le mode, sans fermer la popup', () => {
    const s = show();
    s.click(s.box('b1'));
    s.click(s.icon('Supprimer'));
    expect(s.find('dialog')).not.toBeNull();
    expect(s.press('Escape').defaultPrevented).toBe(true);
    expect(s.find('dialog')).toBeNull();
    expect(s.count()).toBe('1');
    expect(s.press('Escape').defaultPrevented).toBe(true);
    expect(s.count()).toBeUndefined();
    expect(s.press('Escape').defaultPrevented).toBe(false);
  });

  it('la croix quitte le mode et rend le focus au dernier message coché', () => {
    const s = show();
    s.click(s.box('b2'));
    s.icon('Quitter la sélection').focus();
    s.click(s.icon('Quitter la sélection'));
    expect(s.count()).toBeUndefined();
    expect(document.activeElement).toBe(s.box('b2'));
  });

  it('changer de conversation vide la sélection et ferme le modal', () => {
    const s = show();
    s.click(s.box('b1'));
    s.click(s.icon('Supprimer'));
    s.act(() => channel.set(LAPTOP));
    expect(s.count()).toBeUndefined();
    expect(s.find('dialog')).toBeNull();
    s.act(() => channel.set(BOB));
    expect(s.count()).toBeUndefined();
  });

  it('un message disparu sort de la sélection, le dernier termine le mode et son modal', () => {
    const s = show();
    s.click(s.box('b1'));
    s.click(s.box('b2'));
    s.act(() => s.bg.items.update((items) => items.filter((i) => i.msgId !== 'b1')));
    expect(s.count()).toBe('1');
    s.click(s.icon('Supprimer'));
    s.act(() => s.bg.items.update((items) => items.filter((i) => i.msgId !== 'b2')));
    expect(s.count()).toBeUndefined();
    expect(s.find('dialog')).toBeNull();
    s.act(() => s.bg.items.set([sent, link]));
    s.click(s.box('b1'));
    expect(s.checked()).toEqual(['b1']);
    expect(s.find('dialog')).toBeNull();
  });

  it('répondre : un seul message, puis la sélection se termine', () => {
    const s = show();
    s.click(s.box('b2'));
    s.click(s.box('b1'));
    expect(s.find('[aria-label="Répondre"]')).toBeNull();
    s.click(s.box('b1'));
    s.click(s.icon('Répondre'));
    expect(TestBed.inject(Drafts).of(BOB).reply()).toEqual({
      msgId: 'b2',
      from: link.from,
      excerpt: 'https://exemple.net/',
    });
    expect(s.count()).toBeUndefined();
    expect(document.activeElement).toBe(s.find('.composer textarea'));
  });

  it('des messages de la même seconde se lisent dans l’ordre de leur envoi', () => {
    const [first, second] = ['b1', 'b2'].map((msgId) => ({ ...sent, msgId, body: msgId }));
    const s = show(BOB, [second, first] as Item[]);
    const rows = [...s.el.querySelectorAll<HTMLElement>('[data-row]')].map((r) => r.dataset['row']);
    expect(rows).toEqual(['b1', 'b2']);
  });

  it('transférer : la sélection dans l’ordre de la conversation, puis elle se termine', () => {
    const s = show();
    s.click(s.box('b3'));
    s.click(s.box('b1'));
    s.click(s.icon('Transférer'));
    expect(forwards).toEqual([[{ msgId: 'b1' }, { msgId: 'b3' }]]);
    expect(s.count()).toBeUndefined();
  });

  it('transférer un fichier disparu : grisé, un clic le dit et garde la sélection', () => {
    const gone = { blobId: 'x', name: 'x.jpg', mime: 'image/jpeg', size: 9 };
    const lost = { ...sent, msgId: 'b9', kind: 'post' as const, files: [gone] };
    const s = show(BOB, [sent, lost]);
    s.click(s.box('b9'));
    expect(s.icon('Transférer').getAttribute('aria-disabled')).toBe('true');
    s.click(s.icon('Transférer'));
    expect(s.find('app-brief .msg')?.textContent).toBe("Ce fichier n'est plus disponible.");
    expect(forwards).toEqual([]);
    expect(s.count()).toBe('1');
  });

  it('modal chez une personne : « Pour tous » seulement si tout est de moi', () => {
    const s = show();
    s.click(s.box('b1'));
    s.click(s.icon('Supprimer'));
    expect(s.find('dialog h2')?.textContent).toBe('Supprimer ce message ?');
    expect(s.choices()).toEqual(['Annuler', 'Pour moi', 'Pour tous']);
    s.choose('Annuler');
    expect(s.find('dialog')).toBeNull();
    expect(s.count()).toBe('1');
    s.click(s.box('b3'));
    s.click(s.icon('Supprimer'));
    expect(s.choices()).toEqual(['Annuler', 'Pour moi']);
    expect(removals).toEqual([]);
    s.choose('Pour moi');
    expect(removals).toEqual([{ ids: ['b1', 'b3'], everyone: false }]);
    expect(s.count()).toBeUndefined();
    expect(document.activeElement).toBe(s.find('.composer textarea'));
  });

  it('« Pour tous » part avec sa portée', () => {
    const s = show();
    s.click(s.box('b1'));
    s.click(s.icon('Supprimer'));
    s.choose('Pour tous');
    expect(removals).toEqual([{ ids: ['b1'], everyone: true }]);
  });

  it('un clic hors du modal l’annule, un clic dedans non', () => {
    const s = show();
    s.click(s.box('b1'));
    s.click(s.icon('Supprimer'));
    s.click(s.find('dialog h2') as HTMLElement);
    expect(s.find('dialog')).not.toBeNull();
    s.click(s.find('dialog') as HTMLElement);
    expect(s.find('dialog')).toBeNull();
    expect(s.count()).toBe('1');
  });

  it.each([
    ['entre mes appareils', LAPTOP, 'l1', true],
    ['pour un service', CODES, 'c1', false],
  ])('modal %s : un seul choix', (_, where, id, replyable) => {
    const s = show(where);
    s.click(s.box(id));
    expect(s.find('[aria-label="Répondre"]') !== null).toBe(replyable);
    s.click(s.icon('Supprimer'));
    expect(s.choices()).toEqual(['Annuler', 'Supprimer']);
    s.choose('Supprimer');
    expect(removals).toEqual([{ ids: [id], everyone: false }]);
  });
});
