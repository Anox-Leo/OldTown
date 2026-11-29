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
  ...['Camille', 'David', 'Emma'].map((name) => ({
    user: `usr_${name.toLowerCase()}`,
    name,
    role: 'member',
    muted: false,
    devices: [
      device({
        device_id: `dev_${name.toLowerCase()}`,
        name: `Téléphone de ${name}`,
        kind: 'phone',
      }),
    ],
  })),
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
  opened: { usr_bob: at(30), usr_emma: at(60 * 20) },
};

const text = (msgId, minutesAgo, fields) => ({
  msgId,
  createdAt: at(minutesAgo),
  kind: 'text',
  to: ['dev_mac'],
  ...fields,
});

const from = (user, minutesAgo, fields) =>
  text(`${user}-${minutesAgo}`, minutesAgo, {
    from: `dev_${user}`,
    fromName: user,
    fromUser: `usr_${user}`,
    ...fields,
  });

const items = [
  from('camille', 60 * 3, { body: 'Tu peux me prêter ta perceuse samedi ?' }),
  text('c2', 60 * 2.5, {
    from: 'dev_mac',
    fromName: 'MacBook',
    outgoing: true,
    toUser: 'usr_camille',
    to: ['dev_camille'],
    body: 'Oui, passe la prendre quand tu veux.',
  }),
  from('david', 60 * 26, {
    kind: 'file',
    body: 'Devis cuisine.pdf',
    file: {
      blobId: 'blob_devis',
      name: 'Devis cuisine.pdf',
      mime: 'application/pdf',
      size: 81_920,
    },
  }),
  from('emma', 60 * 30, { body: 'Bonne soirée, à demain !' }),
  ...[12, 40, 75].map((m) =>
    from('gmail', m, {
      kind: 'otp',
      body: '123456',
      otp: {
        display: '123 456',
        senderName: 'Banque',
        senderDomain: 'banque.example',
        verified: true,
        expiresAt: Date.parse(at(m)) + 600_000,
      },
    }),
  ),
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
  { name: 'accueil', state: ready, items, replies: { devices: relay } },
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

const photo = (n, name = `IMG_${n}.jpg`) => ({
  blobId: `blob_${n}`,
  name,
  mime: 'image/jpeg',
  size: 2_400_000,
  ...(n < 9 ? { thumb: `@thumb${n}` } : {}),
});

const posts = [
  {
    msgId: 'p1',
    from: 'dev_alice',
    fromName: 'Alice',
    fromUser: 'usr_alice',
    createdAt: at(50),
    kind: 'post',
    body: '',
    to: ['dev_mac'],
    files: [photo(0), photo(1), photo(2), photo(3), photo(9), photo(9)],
  },
  {
    msgId: 'p2',
    from: 'dev_mac',
    fromName: 'MacBook',
    outgoing: true,
    toUser: 'usr_alice',
    to: ['dev_alice'],
    createdAt: at(30),
    kind: 'post',
    body: 'Les voilà ! Il en manque deux, je te les envoie ce soir.',
    files: [photo(4), photo(5), photo(6)],
  },
  {
    msgId: 'p3',
    from: 'dev_alice',
    fromName: 'Alice',
    fromUser: 'usr_alice',
    to: ['dev_mac'],
    createdAt: at(5),
    kind: 'post',
    body: 'La vidéo et le devis',
    files: [
      {
        blobId: 'blob_v',
        name: 'VID_0042.mp4',
        mime: 'video/mp4',
        size: 48_000_000,
        thumb: '@thumb7',
        durationMs: 42_000,
      },
      { blobId: 'blob_pdf', name: 'Devis cuisine.pdf', mime: 'application/pdf', size: 81_920 },
    ],
  },
];

scenarios.push({
  name: 'envoi-groupe',
  state: { ...ready, recipient: 'user:usr_alice' },
  items: posts,
  act: async (page, images) => {
    await page.evaluate(() => globalThis.__otPush({ type: 'open', channel: 'user:usr_alice' }));
    await page.waitForSelector('app-chat');
    await page.setInputFiles('app-chat input[type=file]', [
      { name: 'plage.png', mimeType: 'image/png', buffer: images.png[8] },
      { name: 'coucher.png', mimeType: 'image/png', buffer: images.png[3] },
      { name: 'Devis.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') },
    ]);
    await page.fill('app-chat textarea', 'Les photos de dimanche, et le devis');
    await page.waitForSelector('.pend');
  },
});

scenarios.push({
  name: 'envoi-groupe-mosaique',
  state: { ...ready, recipient: 'user:usr_alice' },
  items: posts,
  act: async (page) => {
    await page.evaluate(() => globalThis.__otPush({ type: 'open', channel: 'user:usr_alice' }));
    await page.waitForSelector('app-chat .mosaic');
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      const list = document.querySelector('app-chat .messages');
      if (list) list.scrollTop = 0;
    });
  },
});
