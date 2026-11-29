export const now = Date.UTC(2026, 10, 29, 17, 42);

const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();

const mine = [
  { device_id: 'dev_mac', name: 'MacBook', kind: 'laptop' },
  { device_id: 'dev_pixel', name: 'Pixel 8', kind: 'phone', default: true },
  { device_id: 'dev_tab', name: 'Tablette', kind: 'tablet', online: false },
  { device_id: 'dev_cli', name: 'serveur', kind: 'cli', online: false },
];

const device = (d, online = true) => ({
  reachable: true,
  default: false,
  up_to_date: true,
  online,
  ...d,
});

const people = [
  {
    user: 'usr_moi',
    name: 'Moi',
    role: 'member',
    muted: false,
    devices: mine.map((d) => device(d)),
  },
  {
    user: 'usr_alice',
    name: 'Alice',
    role: 'member',
    muted: false,
    devices: [
      device({ device_id: 'dev_alice', name: 'Téléphone d’Alice', kind: 'phone', default: true }),
    ],
  },
  {
    user: 'usr_bob',
    name: 'Bob',
    role: 'member',
    muted: false,
    devices: [
      device(
        { device_id: 'dev_bob', name: 'Ordinateur de Bob', kind: 'desktop', default: true },
        false,
      ),
    ],
  },
  {
    user: 'usr_gmail',
    name: 'Codes Gmail',
    role: 'service',
    muted: false,
    devices: [device({ device_id: 'dev_gmail', name: 'otp-relay', kind: 'cli' })],
  },
  {
    user: 'usr_bilan',
    name: 'Bilan',
    role: 'service',
    muted: true,
    devices: [device({ device_id: 'dev_bilan', name: 'ot-diag', kind: 'cli' })],
  },
];

const member = (d) => ({
  device_id: d.device_id,
  name: d.name,
  sign_fingerprint: 'a1b2',
  exchange_fingerprint: 'c3d4',
  added_epoch: 1,
});

const ready = {
  version: '1.2.0',
  phase: 'ready',
  device: { id: 'dev_mac', name: 'MacBook', serverUrl: 'wss://relais.example:7878' },
  connection: 'online',
  group: { epoch: 1, key_fingerprint: 'ab12', roster_version: 3, members: mine.map(member) },
  recipient: '',
  pendingSends: 0,
  transfers: [],
  relayAccess: true,
  people,
  me: 'usr_moi',
  admin: false,
  alerts: [],
  lostItems: 0,
  opened: { usr_bob: at(30) },
};

const text = (msgId, minutesAgo, fields) => ({
  msgId,
  createdAt: at(minutesAgo),
  kind: 'text',
  to: ['dev_mac'],
  ...fields,
});

const items = [
  text('m1', 0, {
    from: 'dev_alice',
    fromName: 'Alice',
    fromUser: 'usr_alice',
    body: 'On se retrouve à 19 h devant la gare ?',
  }),
  text('m2', 3, {
    from: 'dev_alice',
    fromName: 'Alice',
    fromUser: 'usr_alice',
    body: 'Je pars du bureau dans dix minutes.',
  }),
  text('m3', 20, {
    from: 'dev_mac',
    fromName: 'MacBook',
    outgoing: true,
    toUser: 'usr_alice',
    to: ['dev_alice'],
    body: 'Super, à tout à l’heure !',
  }),
  text('m4', 95, {
    from: 'dev_bob',
    fromName: 'Bob',
    fromUser: 'usr_bob',
    body: 'Merci, bien reçu !',
  }),
  text('m5', 140, {
    from: 'dev_pixel',
    fromName: 'Pixel 8',
    body: 'https://example.org/recette',
    kind: 'link',
  }),
];

const relay = [
  ...mine.map((d) => ({ id: d.device_id, name: d.name, online: true, member: true })),
  { id: 'dev_old', name: 'ancien-portable', online: false, member: false },
];

function settings(name, over, act) {
  return {
    name,
    page: 'options.html',
    width: 600,
    height: 900,
    fullPage: true,
    state: { ...ready, ...over },
    items,
    replies: { devices: relay },
    act: act
      ? async (page) => {
          await page.waitForSelector('app-my-devices .dev');
          await act(page);
          await page.waitForSelector('.dialog');
        }
      : undefined,
  };
}

export const scenarios = [
  {
    name: 'appairage',
    state: {
      ...ready,
      phase: 'unconfigured',
      device: undefined,
      group: undefined,
      people: [],
      me: undefined,
      connection: 'offline',
    },
  },
  { name: 'accueil', state: ready, items },
  {
    name: 'conversation',
    state: { ...ready, recipient: 'user:usr_alice' },
    items,
    act: async (page) => {
      await page.evaluate(() => globalThis.__otPush({ type: 'open', channel: 'user:usr_alice' }));
      await page.waitForSelector('app-chat');
    },
  },
  ...[false, true].map((admin) => settings(admin ? 'reglages-admin' : 'reglages', { admin })),
  settings('reglages-principal', {}, (page) =>
    page.click('[aria-label="Appareil principal : MacBook"]'),
  ),
  settings('reglages-renommer', {}, (page) => page.click('[aria-label="Renommer Tablette"]')),
  settings('reglages-retirer', {}, (page) => page.click('[aria-label="Retirer Tablette"]')),
];
