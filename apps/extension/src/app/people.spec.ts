import {
  type Item,
  type MemberView,
  type PersonDeviceView,
  type PersonView,
  alertsOnArrival,
  channelOf,
  filesOf,
  inChannel,
  isPrimary,
  notificationsToClear,
  parseChannel,
  shortcutChannel,
  userChannel,
} from '../shared/api';
import type { AdminUser } from '../background/frames';
import { gridPairs, linkBetween } from './admin';
import {
  avatarColor,
  badge,
  band,
  channelOnline,
  countLabel,
  deviceKind,
  initial,
  lastLine,
  listDate,
  myDevices,
  openedKey,
  personOnline,
  personRows,
  presenceLabel,
  pronoun,
  readUntil,
  totalUnread,
  validDeviceName,
} from './devices';
import { isDisplayable, isExpired, isGone } from '../shared/files';
import { duration, mosaic, postSummary, singleRatio, thumbRatio } from '../shared/post';

const at = (n: number) => new Date(Date.UTC(2026, 10, 20, 10, n)).toISOString();

const ME = 'dev_me';
const BOB = 'usr_bob';
const CAROL = 'usr_carol';

function item(over: Partial<Item>): Item {
  return {
    msgId: over.msgId ?? 'm',
    from: 'dev_x',
    fromName: 'x',
    createdAt: at(1),
    kind: 'text',
    body: 'b',
    ...over,
  };
}

function device(id: string, name: string, over: Partial<PersonDeviceView> = {}): PersonDeviceView {
  return {
    device_id: id,
    name,
    reachable: true,
    default: false,
    up_to_date: true,
    online: false,
    ...over,
  };
}

function person(
  user: string,
  name: string,
  devices: PersonDeviceView[],
  over: Partial<PersonView> = {},
): PersonView {
  return { user, name, role: 'member', muted: false, devices, ...over };
}

describe('channelOf (étape 10)', () => {
  it('reçu d’une autre personne : sa conversation', () => {
    expect(channelOf(item({ from: 'dev_bob', fromUser: BOB, to: [ME] }), ME)).toBe('user:usr_bob');
  });

  it('envoyé à une personne, ou à un de ses appareils', () => {
    const sent = item({ outgoing: true, from: ME, to: ['dev_bob', 'dev_tel'], toUser: BOB });
    expect(channelOf(sent, ME)).toBe('user:usr_bob');
    expect(channelOf({ ...sent, toDevice: 'dev_bob' }, ME)).toBe('user:usr_bob/dev_bob');
  });

  it('copie d’un envoi d’un de mes appareils (D43) : la conversation de la personne', () => {
    const copy = item({ from: 'dev_tel', to: ['dev_bob', ME], toUser: BOB });
    expect(channelOf(copy, ME)).toBe('user:usr_bob');
  });

  it('entre mes appareils, rien ne change (notes 0030, 0031)', () => {
    expect(channelOf(item({ from: 'dev_tel', to: [ME] }), ME)).toBe('dev_tel');
    expect(channelOf(item({ from: 'dev_tel', to: [] }), ME)).toBe('');
    expect(channelOf(item({ outgoing: true, from: ME, to: ['dev_tel'] }), ME)).toBe('dev_tel');
  });

  it('se relit en cible', () => {
    expect(parseChannel('')).toEqual({ device: '' });
    expect(parseChannel('dev_tel')).toEqual({ device: 'dev_tel' });
    expect(parseChannel(userChannel(BOB))).toEqual({ user: BOB });
    expect(parseChannel(userChannel(BOB, 'dev_bob'))).toEqual({ user: BOB, device: 'dev_bob' });
  });
});

describe('inChannel', () => {
  const fromPhone = item({ msgId: '1', from: 'dev_bob_tel', fromUser: BOB });
  const fromPc = item({ msgId: '2', from: 'dev_bob_pc', fromUser: BOB });
  const toAll = item({ msgId: '3', outgoing: true, toUser: BOB, to: ['dev_bob_tel'] });
  const toPc = item({ msgId: '4', outgoing: true, toUser: BOB, toDevice: 'dev_bob_pc' });

  it('la conversation de la personne montre tout, quel que soit l’appareil', () => {
    const c = userChannel(BOB);
    expect([fromPhone, fromPc, toAll, toPc].filter((i) => inChannel(i, c, ME))).toHaveLength(4);
  });

  it('celle d’un de ses appareils est le même fil filtré', () => {
    const c = userChannel(BOB, 'dev_bob_pc');
    expect(
      [fromPhone, fromPc, toAll, toPc].filter((i) => inChannel(i, c, ME)).map((i) => i.msgId),
    ).toEqual(['2', '4']);
  });

  it('une autre personne n’y entre pas', () => {
    const carol = item({ fromUser: CAROL, from: 'dev_carol' });
    expect(inChannel(carol, userChannel(BOB), ME)).toBe(false);
    expect(inChannel(carol, '', ME)).toBe(false);
  });
});

describe('accueil (E1, mêmes cas qu’Android)', () => {
  const member = (id: string, name: string): MemberView => ({
    device_id: id,
    name,
    sign_fingerprint: '',
    exchange_fingerprint: '',
    added_epoch: 1,
  });
  const atE = (n: number) => new Date(Date.UTC(2026, 9, 15, 10, n)).toISOString();
  const msg = (
    msgId: string,
    from: string,
    to: string[],
    n: number,
    over: Partial<Item> = {},
  ): Item => item({ msgId, from, to, createdAt: atE(n), ...over });
  const sent = (msgId: string, to: string[], n: number) =>
    msg(msgId, ME, to, n, { outgoing: true });
  const myDevices_ = [
    member(ME, 'Moi'),
    member('dev_tel', 'Téléphone'),
    member('dev_pc', 'PC du bureau'),
    member('dev_cli', 'serveur'),
  ];
  const mine = person('usr_me', 'Alice', [
    device(ME, 'Moi', { kind: 'tablet' }),
    device('dev_tel', 'Téléphone', { kind: 'phone' }),
    device('dev_pc', 'PC du bureau', { kind: 'desktop' }),
    device('dev_cli', 'serveur', { kind: 'cli' }),
  ]);
  const everyone = [
    mine,
    person(BOB, 'Bob', []),
    person(CAROL, 'Carol', []),
    person('usr_dan', 'Dan', []),
    person('usr_codes', 'Codes Gmail', [], { role: 'service' }),
    person('usr_bilan', 'Bilan', [], { role: 'service' }),
  ];

  it('la bande : mes appareils sans la ligne de commande, et les services, par activité', () => {
    const items = [
      msg('1', 'dev_pc', [ME], 5),
      msg('2', 'dev_codes', [ME], 7, { fromUser: 'usr_codes' }),
      msg('3', 'dev_cli', [ME], 9),
    ];
    const list = band(myDevices_, items, ME, everyone, {});
    expect(list.map((e) => e.name)).toEqual(['Codes Gmail', 'PC du bureau', 'Téléphone', 'Bilan']);
    expect(list.map((e) => e.channel)).toEqual([
      'user:usr_codes',
      'dev_pc',
      'dev_tel',
      'user:usr_bilan',
    ]);
    expect(list.map((e) => e.kind)).toEqual(['service', 'desktop', 'phone', 'service']);
    expect(list[0]?.color).toBe(avatarColor('usr_codes'));
    expect(list[1]?.color).toBe(avatarColor('dev_pc'));
  });

  it('sans activité, mes appareils avant les services, puis par nom', () => {
    const list = band(myDevices_, [], ME, everyone, {});
    expect(list.map((e) => e.name)).toEqual(['PC du bureau', 'Téléphone', 'Bilan', 'Codes Gmail']);
  });

  it('chaque entrée de la bande compte ses non-lus depuis sa dernière ouverture', () => {
    const items = [
      msg('1', 'dev_pc', [ME], 2),
      msg('2', 'dev_pc', [ME], 4),
      msg('3', 'dev_pc', [ME], 5),
      sent('4', ['dev_pc'], 6),
      msg('5', 'dev_codes', [ME], 7, { fromUser: 'usr_codes' }),
      msg('6', 'dev_codes', [ME], 8, { fromUser: 'usr_codes' }),
    ];
    const list = band(myDevices_, items, ME, everyone, { dev_pc: atE(3) });
    expect(Object.fromEntries(list.map((e) => [e.name, e.unread]))).toEqual({
      'Codes Gmail': 2,
      'PC du bureau': 2,
      Téléphone: 0,
      Bilan: 0,
    });
  });

  it('un ancien envoi à tous ne compte nulle part', () => {
    const list = band(myDevices_, [msg('tous', 'dev_tel', [], 9)], ME, everyone, {});
    expect(list.filter((e) => e.kind !== 'service').map((e) => e.lastAt)).toEqual([0, 0]);
    expect(list.reduce((n, e) => n + e.unread, 0)).toBe(0);
  });

  it('une ligne par personne, la plus récente d’abord, sans moi ni les services', () => {
    const items = [
      msg('1', 'dev_bob_tel', [ME], 1, { fromUser: BOB }),
      msg('2', ME, ['dev_dan'], 2, { outgoing: true, toUser: 'usr_dan' }),
      msg('3', ME, ['dev_bob_pc'], 3, { outgoing: true, toUser: BOB, toDevice: 'dev_bob_pc' }),
      msg('4', 'dev_codes', [ME], 4, { fromUser: 'usr_codes' }),
    ];
    const rows = personRows(everyone, items, ME, {});
    expect(rows.map((r) => r.name)).toEqual(['Bob', 'Dan', 'Carol']);
    expect(rows.map((r) => r.channel)).toEqual(['user:usr_bob', 'user:usr_dan', 'user:usr_carol']);
    expect(rows.map((r) => r.last?.msgId)).toEqual(['3', '2', undefined]);
    expect(rows[0]?.color).toBe(avatarColor(BOB));
  });

  it('une personne est en ligne si un de ses appareils joignables l’est', () => {
    expect(personOnline(person(BOB, 'Bob', []))).toBe(false);
    expect(personOnline(person(BOB, 'Bob', [device('dev_bob_tel', 'Tel')]))).toBe(false);
    expect(
      personOnline(
        person(BOB, 'Bob', [
          device('dev_bob_tel', 'Tel'),
          device('dev_bob_pc', 'PC', { online: true }),
        ]),
      ),
    ).toBe(true);
    expect(
      personOnline(
        person(BOB, 'Bob', [device('dev_bob_pc', 'PC', { reachable: false, online: true })]),
      ),
    ).toBe(false);
    const people = [
      person(BOB, 'Bob', [device('dev_bob_pc', 'PC', { online: true })]),
      person(CAROL, 'Carol', []),
    ];
    expect(personRows(people, [], ME, {}).map((r) => r.online)).toEqual([true, false]);
  });

  it('une conversation ne dit « en ligne » qu’une fois la présence connue', () => {
    const people = [
      person(BOB, 'Bob', [device('dev_bob_pc', 'PC', { online: true })]),
      person(CAROL, 'Carol', [device('dev_carol', 'Tel')]),
      person('usr_codes', 'Codes Gmail', [device('dev_codes', 'Codes', { online: true })], {
        role: 'service',
      }),
    ];
    const presence = new Map([
      ['dev_pc', true],
      ['dev_tel', false],
    ]);
    expect(channelOnline(userChannel(BOB), people, undefined)).toBeUndefined();
    expect(channelOnline('dev_pc', people, undefined)).toBeUndefined();
    expect(channelOnline(userChannel(BOB), people, presence)).toBe(true);
    expect(channelOnline(userChannel(CAROL), people, presence)).toBe(false);
    expect(channelOnline(userChannel('usr_codes'), people, presence)).toBeUndefined();
    expect(channelOnline(userChannel('usr_unknown'), people, presence)).toBeUndefined();
    expect(channelOnline('dev_pc', people, presence)).toBe(true);
    expect(channelOnline('dev_tel', people, presence)).toBe(false);
    expect(channelOnline('dev_gone', people, presence)).toBeUndefined();
    expect(presenceLabel(true)).toBe('en ligne');
    expect(presenceLabel(false)).toBe('hors ligne');
  });

  it('une personne ne compte que ce qu’elle a envoyé depuis la dernière ouverture', () => {
    const items = [
      msg('1', 'dev_bob_tel', [ME], 1, { fromUser: BOB }),
      msg('2', 'dev_bob_pc', [ME], 3, { fromUser: BOB }),
      msg('3', 'dev_bob_tel', [ME], 4, { fromUser: BOB }),
      msg('4', ME, ['dev_bob_tel'], 5, { outgoing: true, toUser: BOB }),
      msg('5', 'dev_tel', ['dev_bob_tel', ME], 6, { toUser: BOB }),
    ];
    const bob = (opened: Record<string, string>) =>
      personRows(everyone, items, ME, opened).find((r) => r.name === 'Bob')?.unread;
    expect(bob({})).toBe(3);
    expect(bob({ [BOB]: atE(2) })).toBe(2);
    expect(bob({ [BOB]: atE(4) })).toBe(0);
  });

  it('un appareil est ouvert sous son id, une personne sous le sien', () => {
    expect(openedKey('dev_pc')).toBe('dev_pc');
    expect(openedKey(userChannel(BOB))).toBe(BOB);
    expect(openedKey(userChannel(BOB, 'dev_bob_pc'))).toBe(BOB);
  });

  it('le compteur s’arrête à 99', () => {
    expect(countLabel(1)).toBe('1');
    expect(countLabel(99)).toBe('99');
    expect(countLabel(100)).toBe('99+');
    expect(countLabel(4_000)).toBe('99+');
  });

  const file = (name: string, mime: string, durationMs?: number) => ({
    blobId: `blob_${name}`,
    name,
    mime,
    size: 1_000,
    ...(durationMs !== undefined ? { durationMs } : {}),
  });

  it('le dernier message sur une ligne, les miens après « Vous : »', () => {
    const received = msg('a', 'dev_bob_tel', [ME], 1, {
      body: 'On se retrouve\nà 19 h ?',
      fromUser: BOB,
    });
    expect(lastLine(received)).toEqual({ attachment: 'none', text: 'On se retrouve à 19 h ?' });
    const mineOut = msg('b', ME, ['dev_bob_tel'], 1, {
      outgoing: true,
      body: 'Merci',
      toUser: BOB,
    });
    expect(lastLine(mineOut).text).toBe('Vous : Merci');
    const copy = msg('c', 'dev_tel', ['dev_bob_tel', ME], 1, { body: 'Merci', toUser: BOB });
    expect(lastLine(copy).text).toBe('Vous : Merci');
  });

  it('une pièce jointe dit son type en quelques mots', () => {
    const post = (files: ReturnType<typeof file>[], body = '') =>
      msg('p', 'dev_bob_tel', [ME], 1, { kind: 'post', body, fromUser: BOB, files });
    const photo = file('IMG_1.jpg', 'image/jpeg');
    const video = file('VID_1.mp4', 'video/mp4', 42_000);
    const pdf = file('Devis cuisine.pdf', 'application/pdf');
    expect(lastLine(post([photo]))).toEqual({ attachment: 'photo', text: 'Photo' });
    expect(lastLine(post([photo, photo, photo, photo, photo]))).toEqual({
      attachment: 'photo',
      text: '5 photos',
    });
    expect(lastLine(post([video]))).toEqual({ attachment: 'video', text: 'Vidéo · 0:42' });
    expect(lastLine(post([file('v.mp4', 'video/mp4')]))).toEqual({
      attachment: 'video',
      text: 'Vidéo',
    });
    expect(lastLine(post([video, video]))).toEqual({ attachment: 'video', text: '2 vidéos' });
    expect(lastLine(post([photo, video]))).toEqual({
      attachment: 'photo',
      text: '2 photos et vidéos',
    });
    expect(lastLine(post([pdf]))).toEqual({ attachment: 'document', text: 'Devis cuisine.pdf' });
    expect(lastLine(post([photo, pdf]))).toEqual({ attachment: 'document', text: '2 fichiers' });
    expect(lastLine(post([photo, photo], 'Les photos de dimanche'))).toEqual({
      attachment: 'photo',
      text: 'Les photos de dimanche',
    });
  });

  it('un message d’un seul fichier se décrit de la même façon', () => {
    const single = msg('f', 'dev_bob_tel', [ME], 1, {
      kind: 'file',
      body: 'Devis cuisine.pdf',
      fromUser: BOB,
      file: file('Devis cuisine.pdf', 'application/pdf'),
    });
    expect(lastLine(single)).toEqual({ attachment: 'document', text: 'Devis cuisine.pdf' });
    const photo: Item = {
      ...single,
      body: 'IMG_1.jpg',
      file: file('IMG_1.jpg', 'image/jpeg'),
      outgoing: true,
      fromUser: undefined,
      toUser: BOB,
    };
    expect(lastLine(photo)).toEqual({ attachment: 'photo', text: 'Vous : Photo' });
  });

  it('durées', () => {
    expect(duration(42_000)).toBe('0:42');
    expect(duration(725_000)).toBe('12:05');
    expect(duration(3_725_000)).toBe('1:02:05');
  });

  it('la date : l’heure le jour même, « Hier », le jour de la semaine, puis jour et mois', () => {
    const now = Date.parse(atE(30));
    const daysBefore = (n: number) => new Date(Date.UTC(2026, 9, 15 - n, 9, 0)).toISOString();
    expect(listDate(atE(5), now, 'UTC')).toBe('10:05');
    expect(listDate(daysBefore(1), now, 'UTC')).toBe('Hier');
    expect(listDate(daysBefore(3), now, 'UTC')).toBe('lun.');
    expect(listDate(daysBefore(6), now, 'UTC')).toBe('ven.');
    expect(listDate(daysBefore(7), now, 'UTC')).toBe('08/10');
    expect(listDate(new Date(Date.UTC(2025, 10, 3, 9, 0)).toISOString(), now, 'UTC')).toBe('03/11');
  });

  it('le total du badge : mes appareils et les personnes, sans les services', () => {
    const items = [
      msg('1', 'dev_pc', [ME], 2),
      msg('2', 'dev_codes', [ME], 3, { fromUser: 'usr_codes' }),
      msg('3', 'dev_bob_tel', [ME], 4, { fromUser: BOB }),
      msg('4', 'dev_bob_tel', [ME], 5, { fromUser: BOB }),
    ];
    expect(totalUnread(myDevices_, items, ME, everyone, {})).toBe(3);
    expect(totalUnread(myDevices_, items, ME, everyone, { [BOB]: atE(9) })).toBe(1);
  });

  it('un seul badge : la panne, puis le ✓ bref, puis le nombre', () => {
    const calm = { refused: false, offlineFor: 0, flashing: false, unread: 0 };
    expect(badge(calm)).toEqual({ text: '', tone: 'ok' });
    expect(badge({ ...calm, unread: 10 })).toEqual({ text: '10', tone: 'ok' });
    expect(badge({ ...calm, unread: 120 })).toEqual({ text: '99+', tone: 'ok' });
    expect(badge({ ...calm, unread: 10, flashing: true })).toEqual({ text: '✓', tone: 'ok' });
    expect(badge({ ...calm, unread: 10, offlineFor: 60_000 }).text).toBe('10');
    expect(badge({ ...calm, flashing: true, offlineFor: 120_000 })).toEqual({
      text: '!',
      tone: 'problem',
    });
    expect(badge({ ...calm, refused: true })).toEqual({ text: '!', tone: 'problem' });
  });

  it('une nature déclarée est gardée ; absente ou inconnue, l’appareil reste neutre', () => {
    expect(deviceKind('phone')).toBe('phone');
    expect(deviceKind('cli')).toBe('cli');
    expect(deviceKind('unknown')).toBe('unknown');
    expect(deviceKind()).toBe('unknown');
  });

  it('première lettre du prénom', () => {
    expect(initial('Alice')).toBe('A');
    expect(initial('Jean-Paul')).toBe('J');
    expect(initial('Marie Claire Dupont')).toBe('M');
    expect(initial('élise')).toBe('É');
    expect(initial('E\u0301lise')).toBe('É');
    expect(initial('  .bob')).toBe('B');
    expect(initial('\u{1F642} Zoé')).toBe('\u{1F642}');
    expect(initial('')).toBe('');
    expect(initial('  - ')).toBe('');
  });
});

describe('grille du réseau (D41)', () => {
  const user = (id: string, links: string[]): AdminUser => ({
    id,
    name: id,
    role: 'member',
    state: 'active',
    created_at: 0,
    devices: [],
    links,
  });

  it('une case par paire, liens symétriques ou à sens unique', () => {
    const users = [user('a', ['b']), user('b', ['a', 'c']), user('c', [])];
    expect(linkBetween(users, 'a', 'b')).toBe('both');
    expect(linkBetween(users, 'b', 'a')).toBe('both');
    expect(linkBetween(users, 'b', 'c')).toBe('one-way');
    expect(linkBetween(users, 'a', 'c')).toBe('none');
    expect(gridPairs(['a', 'b', 'c'])).toEqual([
      ['a', 'b'],
      ['a', 'c'],
      ['b', 'c'],
    ]);
  });
});

describe('raccourcis Alt+Shift+S et V (note 0078)', () => {
  const member = (id: string, name: string): MemberView => ({
    device_id: id,
    name,
    sign_fingerprint: '',
    exchange_fingerprint: '',
    added_epoch: 1,
  });
  const ALICE = 'usr_alice';
  const members = [
    member(ME, 'moi'),
    member('dev_tel', 'tel'),
    member('dev_pc', 'pc'),
    member('dev_cli', 'serveur'),
  ];
  const state = (recipient: string, principal?: string, extra: PersonView[] = []) => ({
    device: { id: ME, name: 'moi', serverUrl: 'wss://relais' },
    group: { epoch: 1, key_fingerprint: '', roster_version: 1, members },
    me: ALICE,
    recipient,
    people: [
      person(ALICE, 'Alice', [
        device(ME, 'moi', { default: principal === ME }),
        device('dev_tel', 'tel', { default: principal === 'dev_tel', kind: 'phone' }),
        device('dev_pc', 'pc', { default: principal === 'dev_pc', kind: 'laptop' }),
        device('dev_cli', 'serveur', { kind: 'cli', reachable: false }),
      ]),
      person(BOB, 'Bob', [device('dev_bob', 'bob-phone')]),
      ...extra,
    ],
  });
  const sent = (to: string, n: number) =>
    item({ msgId: `${to}-${n}`, outgoing: true, from: ME, to: [to], createdAt: at(n) });

  it('conversation ouverte : elle', () => {
    expect(shortcutChannel(state('dev_pc', 'dev_tel'), [])).toBe('dev_pc');
    expect(shortcutChannel(state(userChannel(BOB), 'dev_tel'), [])).toBe(userChannel(BOB));
  });

  it('sans conversation ouverte : mon appareil principal', () => {
    expect(shortcutChannel(state('', 'dev_tel'), [sent('dev_pc', 5)])).toBe('dev_tel');
  });

  it('principal = cet appareil : mon autre appareil le plus récemment actif', () => {
    expect(shortcutChannel(state('', ME), [sent('dev_tel', 1), sent('dev_pc', 2)])).toBe('dev_pc');
    expect(shortcutChannel(state('', ME), [sent('dev_pc', 1), sent('dev_tel', 2)])).toBe('dev_tel');
  });

  it('sans activité, ni principal : par nom ; jamais un appareil en ligne de commande', () => {
    expect(shortcutChannel(state('', undefined), [sent('dev_cli', 9)])).toBe('dev_pc');
  });

  it('une conversation qui n’existe plus compte comme aucune', () => {
    expect(shortcutChannel(state('dev_parti', 'dev_tel'), [])).toBe('dev_tel');
    expect(shortcutChannel(state('dev_cli', 'dev_tel'), [])).toBe('dev_tel');
    expect(shortcutChannel(state(userChannel('usr_parti'), 'dev_tel'), [])).toBe('dev_tel');
    expect(shortcutChannel(state(userChannel(ALICE), 'dev_tel'), [])).toBe('dev_tel');
    const svc = person('usr_svc', 'Notifier', [device('dev_n', 'n')], { role: 'service' });
    expect(shortcutChannel(state(userChannel('usr_svc'), 'dev_tel', [svc]), [])).toBe('dev_tel');
  });

  it('aucun autre appareil : aucune cible', () => {
    const alone = { ...state('', ME), group: { ...state('').group, members: [member(ME, 'moi')] } };
    expect(shortcutChannel(alone, [])).toBeUndefined();
  });
});

describe('notifications effacées à la lecture (A3)', () => {
  const fromTel = (msgId: string, n: number) =>
    item({ msgId, from: 'dev_tel', to: [ME], createdAt: at(n) });
  const fromBob = (msgId: string, from: string, n: number) =>
    item({ msgId, from, fromUser: BOB, to: [ME], createdAt: at(n) });
  const items = [
    fromTel('t1', 1),
    fromTel('t2', 2),
    item({ msgId: 't3', outgoing: true, from: ME, to: ['dev_tel'], createdAt: at(3) }),
    fromBob('b1', 'dev_bob_tel', 4),
    fromBob('b2', 'dev_bob_pc', 5),
    item({ msgId: 'c1', from: 'dev_carol', fromUser: CAROL, to: [ME], createdAt: at(6) }),
  ];
  const shown = ['t1', 't2', 't3', 'b1', 'b2', 'c1', 'joined:usr_dan'];

  it('ouvrir une conversation efface ses notifications, et seulement les siennes', () => {
    expect(notificationsToClear(shown, items, 'dev_tel', ME)).toEqual(['t1', 't2']);
    expect(notificationsToClear(shown, items, userChannel(CAROL), ME)).toEqual(['c1']);
  });

  it('celle d’une personne efface celles de tous ses appareils', () => {
    expect(notificationsToClear(shown, items, userChannel(BOB), ME)).toEqual(['b1', 'b2']);
  });

  it('une notification déjà fermée, ou sans élément, n’est pas touchée', () => {
    expect(notificationsToClear(['t2', 'joined:usr_dan'], items, 'dev_tel', ME)).toEqual(['t2']);
    expect(notificationsToClear([], items, 'dev_tel', ME)).toEqual([]);
  });

  it('un « lu » venu d’un autre appareil n’efface que jusqu’à son instant (C3)', () => {
    const until = Date.parse(at(4));
    expect(notificationsToClear(shown, items, userChannel(BOB), ME, until)).toEqual(['b1']);
  });

  it('le « lu » envoyé porte la date du dernier élément reçu de la conversation (C3)', () => {
    const reply = item({ outgoing: true, toUser: BOB, from: ME, createdAt: at(9) });
    expect(readUntil([...items, reply], userChannel(BOB), ME)).toBe(Date.parse(at(5)));
    expect(readUntil(items, userChannel('usr_dan'), ME)).toBe(0);
    expect(readUntil(items, 'dev_tel', ME)).toBe(Date.parse(at(2)));
  });
});

describe('appareil principal : qui notifie et télécharge (C2)', () => {
  const mine = (...devices: PersonDeviceView[]) => person('usr_me', 'Moi', devices);

  it('le principal est celui marqué par défaut', () => {
    const me = mine(device(ME, 'Mac', { default: true }), device('dev_pc', 'PC'));
    expect(isPrimary(me, ME)).toBe(true);
    expect(isPrimary(me, 'dev_pc')).toBe(false);
  });

  it('sans principal ni annuaire, chaque appareil reste sonore', () => {
    expect(isPrimary(mine(device(ME, 'Mac'), device('dev_pc', 'PC')), ME)).toBe(true);
    expect(isPrimary(undefined, ME)).toBe(true);
    expect(isPrimary(mine(device('dev_pc', 'PC', { default: true })), ME)).toBe(true);
  });

  it('seul le principal alerte pour une autre personne ou un service', () => {
    const fromBob = item({ fromUser: BOB });
    expect(alertsOnArrival(fromBob, true)).toBe(true);
    expect(alertsOnArrival(fromBob, false)).toBe(false);
  });

  it('un message d’un de mes appareils alerte toujours', () => {
    expect(alertsOnArrival(item({ to: [ME] }), false)).toBe(true);
  });

  it('mes propres messages et leurs copies n’alertent jamais', () => {
    expect(alertsOnArrival(item({ toUser: BOB }), true)).toBe(false);
    expect(alertsOnArrival(item({ outgoing: true }), true)).toBe(false);
  });

  it('un fichier non copié expire 48 h après son envoi', () => {
    const sent = Date.UTC(2026, 10, 20, 10, 0);
    const createdAt = new Date(sent).toISOString();
    const hours = (h: number) => sent + h * 3_600_000;
    expect(isExpired({}, createdAt, hours(47))).toBe(false);
    expect(isExpired({}, createdAt, hours(48))).toBe(true);
    expect(isExpired({ cached: true }, createdAt, hours(72))).toBe(false);
  });

  it('un fichier expiré ou absent du relais n’a plus d’aperçu, sauf mes envois', () => {
    const sent = Date.UTC(2026, 10, 20, 10, 0);
    const received = { createdAt: new Date(sent).toISOString() };
    const hours = (h: number) => sent + h * 3_600_000;
    expect(isGone({}, received, hours(47))).toBe(false);
    expect(isGone({}, received, hours(48))).toBe(true);
    expect(isGone({ cached: true }, received, hours(72))).toBe(false);
    expect(isGone({}, { ...received, outgoing: true }, hours(72))).toBe(false);
    expect(isGone({ errorKind: 'file_expired' }, received, hours(1))).toBe(true);
    expect(isGone({ error: 'fichier expiré sur le relais' }, received, hours(1))).toBe(true);
    expect(isGone({ errorKind: 'interrupted' }, received, hours(1))).toBe(false);
  });
});

describe('mes appareils dans les réglages (H2)', () => {
  const me = person('usr_me', 'Moi', [
    device(ME, 'MacBook', { kind: 'laptop', online: true }),
    device('dev_tab', 'Tablette', { kind: 'tablet' }),
    device('dev_tel', 'Pixel 8', { kind: 'phone', default: true, online: true }),
    device('dev_cli', 'serveur', { kind: 'cli' }),
    device('dev_old', 'Ancien', { kind: 'desktop', up_to_date: false }),
  ]);

  it('une seule liste : principal, cet appareil, puis par nom, sans la ligne de commande', () => {
    const rows = myDevices(me, ME);
    expect(rows.map((r) => r.device.name)).toEqual(['Pixel 8', 'MacBook', 'Ancien', 'Tablette']);
    expect(rows.map((r) => r.status)).toEqual([
      'Principal · en ligne',
      'Cet ordinateur',
      'Pas à jour',
      'Hors ligne',
    ]);
    expect(rows.map((r) => r.self)).toEqual([false, true, false, false]);
  });

  it('confirmation au pronom de la catégorie', () => {
    expect(pronoun('tablet')).toBe('Elle');
    expect(pronoun('phone')).toBe('Il');
    expect(pronoun('desktop')).toBe('Il');
  });

  it('« Renommer » seulement pour un nom changé, non vide, de 64 caractères au plus', () => {
    expect(validDeviceName('Tablette du salon', 'Tablette')).toBe(true);
    expect(validDeviceName('  Tablette ', 'Tablette')).toBe(false);
    expect(validDeviceName('   ', 'Tablette')).toBe(false);
    expect(validDeviceName('x'.repeat(65), 'Tablette')).toBe(false);
  });
});

describe('envoi groupé : aperçu (H3)', () => {
  const f = (name: string, mime: string, durationMs?: number) => ({
    blobId: `blob_${name}`,
    name,
    mime,
    size: 1,
    ...(durationMs !== undefined ? { durationMs } : {}),
  });

  it('résume les pièces d’un envoi sans texte', () => {
    expect(postSummary([f('a.jpg', 'image/jpeg'), f('b.png', 'image/png')])).toBe('2 photos');
    expect(postSummary([f('v.mp4', 'video/mp4', 42_000)])).toBe('Vidéo · 0:42');
    expect(postSummary([f('a.jpg', 'image/jpeg'), f('v.mp4', 'video/mp4')])).toBe(
      '2 photos et vidéos',
    );
    expect(postSummary([f('a.jpg', 'image/jpeg'), f('devis.pdf', 'application/pdf')])).toBe(
      '2 fichiers',
    );
    expect(postSummary([f('devis.pdf', 'application/pdf')])).toBe('devis.pdf');
  });

  it('mosaïque : quatre photos ou vidéos au plus, « +N » au-delà, documents à part', () => {
    const files = [
      f('a.jpg', 'image/jpeg'),
      f('devis.pdf', 'application/pdf'),
      f('v.mp4', 'video/mp4'),
      f('b.jpg', 'image/jpeg'),
      f('c.jpg', 'image/jpeg'),
      f('d.jpg', 'image/jpeg'),
      f('e.jpg', 'image/jpeg'),
    ];
    const m = mosaic(files);
    expect(m.tiles.map((x) => x.name)).toEqual(['a.jpg', 'v.mp4', 'b.jpg', 'c.jpg']);
    expect(m.more).toBe(2);
    expect(m.others.map((x) => x.name)).toEqual(['devis.pdf']);
    expect(mosaic([f('devis.pdf', 'application/pdf')])).toEqual({
      tiles: [],
      more: 0,
      others: [f('devis.pdf', 'application/pdf')],
    });
  });

  it('l’aperçu d’un envoi groupé est son texte, sinon son résumé', () => {
    const post = item({ kind: 'post', body: '', files: [f('a.jpg', 'image/jpeg')] });
    expect(lastLine(post).text).toBe('Photo');
    expect(lastLine({ ...post, body: 'Dimanche' }).text).toBe('Dimanche');
    expect(filesOf(post).map((x) => x.name)).toEqual(['a.jpg']);
    expect(filesOf(item({ file: f('b.txt', 'text/plain') })).map((x) => x.name)).toEqual(['b.txt']);
  });
});

describe('proportions d’une photo seule', () => {
  const header = (format: string, tail: Record<number, number>) => {
    const bytes = new Uint8Array(32);
    [...`RIFF\0\0\0\0WEBP${format}`].forEach((c, i) => (bytes[i] = c.charCodeAt(0)));
    for (const [i, b] of Object.entries(tail)) bytes[Number(i)] = b;
    return btoa(String.fromCharCode(...bytes));
  };
  const lossy = (w: number, h: number) =>
    header('VP8 ', { 26: w & 0xff, 27: w >> 8, 28: h & 0xff, 29: h >> 8 });

  it('lit la taille dans l’en-tête des trois formes de WebP', () => {
    expect(thumbRatio(lossy(256, 128))).toBe(2);
    expect(thumbRatio(header('VP8X', { 24: 0xff, 27: 0x7f }))).toBe(2);
    expect(thumbRatio(header('VP8L', { 20: 0x2f, 21: 0xff, 22: 0xc0, 23: 0x1f }))).toBe(2);
  });

  it('une vignette illisible n’a pas de proportions', () => {
    for (const bad of ['', 'UklGRg==', '***', header('JUNK', {}), lossy(0, 0)]) {
      expect(thumbRatio(bad)).toBeUndefined();
    }
  });

  it('garde les proportions entre 0,75 et 1,6, comme Android', () => {
    const photo = (w: number, h: number) => singleRatio({ mime: 'image/jpeg', thumb: lossy(w, h) });
    expect(photo(256, 192)).toBeCloseTo(4 / 3);
    expect(photo(100, 256)).toBe(0.75);
    expect(photo(256, 50)).toBe(1.6);
    expect(singleRatio({ mime: 'image/jpeg' })).toBe(1);
    expect(singleRatio({ mime: 'video/mp4' })).toBeCloseTo(16 / 9);
  });

  it('seule une image que le navigateur sait lire s’affiche en original', () => {
    expect(isDisplayable('image/jpeg')).toBe(true);
    for (const mime of ['image/heic', 'image/svg+xml', 'video/mp4', 'application/pdf']) {
      expect(isDisplayable(mime)).toBe(false);
    }
  });
});
