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

const photos = {
  people: { usr_alice: '@thumb0', usr_camille: '@thumb3', usr_david: '@thumb6' },
};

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

const unconfigured = {
  ...ready,
  phase: 'unconfigured',
  device: undefined,
  group: undefined,
  people: [],
  me: undefined,
  connection: 'offline',
};

const pairing = {
  ...unconfigured,
  phase: 'pairing',
  device: { id: 'dev_mac', name: 'Chrome Mac', serverUrl: 'wss://relais.exemple.net' },
  connection: 'online',
};

const invited = {
  ...pairing,
  device: { ...pairing.device, invited: true },
  pending: { kind: 'invite', host: 'Alice', since: now - 60_000 },
};

const INVITE =
  'Je t’invite sur OldTown. Touche ce lien : https://invitation.exemple.net/i/#' +
  's=wss://relais.exemple.net:7878' +
  '&c=ot2-aeaqcaibaeaqcaibaebaeaqcaibaeaqcaibaeaqcaibpwa452idw7v37vlnsg4as4rlli' +
  '&h=Alice&g=Camille';

const PRETEND_QR = pretendQr();

function pretendQr() {
  const size = 29;
  const modules = Array.from({ length: size * size }, (_, i) => ((i * 48271) % 997) % 2);
  return { size, modules };
}

const toPhone = (page) => page.click('text=OldTown est sur mon téléphone');
const toComputer = async (page) => {
  await toPhone(page);
  await page.click('text=Pas de caméra');
};
const toCode = async (page) => {
  await toComputer(page);
  await page.click('text=J’ai un code');
};
const toInvitation = (page) => page.click('text=J’ai reçu une invitation');

const welcome = (name, scenario = {}) => ({
  name,
  page: 'welcome.html',
  width: 1200,
  height: 760,
  state: unconfigured,
  ready: 'app-welcome > *',
  ...scenario,
});

export const scenarios = [
  { name: 'commencer', state: unconfigured },
  { name: 'commencer-attente', state: invited },
  { name: 'commencer-suite', state: { ...pairing, pending: { kind: 'join' } } },
  welcome('accueil-bienvenue'),
  welcome('accueil-ni-l-un-ni-l-autre', { act: (page) => page.click('text=Ni l’un ni l’autre') }),
  welcome('accueil-telephone', { act: toPhone }),
  welcome('accueil-camera', {
    camera: true,
    act: async (page) => {
      await toPhone(page);
      await page.click('text=Allumer la caméra');
      await page.waitForFunction(() => document.querySelector('video')?.videoWidth);
      await page.waitForTimeout(400);
    },
  }),
  welcome('accueil-sans-camera', { act: toComputer }),
  welcome('accueil-qr', {
    state: {
      ...pairing,
      pending: { kind: 'offer', qr: PRETEND_QR, text: '', expiresAt: at(-9) },
    },
  }),
  welcome('accueil-code', { act: toCode }),
  welcome('accueil-invitation', { act: toInvitation }),
  welcome('accueil-invitation-collee', {
    clipboard: INVITE,
    act: async (page) => {
      await toInvitation(page);
      await page.click('text=Coller mon invitation');
      await page.waitForSelector('text=vous');
    },
  }),
  welcome('accueil-invitation-champ', {
    act: async (page) => {
      await toInvitation(page);
      await page.click('text=Coller mon invitation');
      await page.waitForSelector('#invite');
    },
  }),
  welcome('accueil-instant', { state: { ...pairing, pending: { kind: 'join' } } }),
  welcome('accueil-ouvrez-telephone', {
    state: { ...pairing, pending: { kind: 'join' } },
    clock: true,
    act: (page) => page.clock.runFor(11_000),
  }),
  welcome('accueil-attente', { state: invited }),
  welcome('accueil-pret', { state: ready }),
  welcome('accueil-pret-invite', {
    state: {
      ...ready,
      device: { ...ready.device, welcomed: true },
      people: people.map((p) => (p.user === ready.me ? { ...p, name: 'Camille' } : p)),
    },
  }),
  welcome('accueil-pret-epingler', { state: ready, pinned: false }),
  { name: 'accueil', state: ready, items, replies: { devices: relay } },
  { name: 'accueil-photos', state: ready, items, replies: { devices: relay, photos } },
  {
    name: 'conversation-photo',
    state: { ...ready, recipient: 'user:usr_alice' },
    items,
    replies: { photos },
    act: async (page) => {
      await page.evaluate(() => globalThis.__otPush({ type: 'open', channel: 'user:usr_alice' }));
      await page.waitForSelector('app-chat header app-avatar img');
    },
  },
  {
    ...settings('reglages-photo', {}),
    replies: { devices: relay, photos: { ...photos, mine: '@thumb1' } },
  },
  {
    ...settings('reglages-recadrage', {}),
    act: async (page, images) => {
      await page.waitForSelector('app-my-devices .dev');
      await page.setInputFiles('input[type=file][accept="image/*"]', {
        name: 'portrait.png',
        mimeType: 'image/png',
        buffer: images.png[4],
      });
      await page.waitForSelector('app-photo-crop canvas');
      await page.waitForTimeout(300);
    },
  },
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
    files: [{ ...photo(0), cached: true }, photo(1), photo(2), photo(3), photo(9), photo(9)],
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
    files: [photo(4), photo(5), photo(6)].map((f) => ({ ...f, cached: true })),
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

const expiredPosts = [
  {
    ...posts[0],
    msgId: 'x1',
    createdAt: at(60 * 52),
    body: 'Les photos du chantier',
    files: [photo(0), { ...photo(1), cached: true }, photo(2)],
  },
  { ...posts[2], msgId: 'x2', createdAt: at(60 * 50), body: '' },
  { ...posts[0], msgId: 'x3', createdAt: at(8), body: 'Et la dernière', files: [photo(3)] },
];

scenarios.push({
  name: 'envois-expires',
  state: { ...ready, recipient: 'user:usr_alice' },
  items: expiredPosts,
  replies: { devices: relay },
  act: async (page) => {
    await page.evaluate(() => globalThis.__otPush({ type: 'open', channel: 'user:usr_alice' }));
    await page.waitForSelector('app-chat .mosaic .expired');
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      const list = document.querySelector('app-chat .messages');
      if (list) list.scrollTop = 0;
    });
  },
});

scenarios.push({
  name: 'accueil-en-ligne',
  state: {
    ...ready,
    people: [
      ...people,
      {
        user: 'usr_fanny',
        name: 'Fanny',
        role: 'member',
        muted: false,
        devices: [device({ device_id: 'dev_fanny', name: 'Téléphone', kind: 'phone' }, false)],
      },
    ],
  },
  items,
  replies: { devices: relay },
  act: (page) => page.waitForSelector('.people .dot'),
});

scenarios.push({
  name: 'vider-discussion',
  state: ready,
  items,
  replies: { devices: relay },
  act: async (page) => {
    await page.focus('[data-row="user:usr_alice"] button');
    await page.keyboard.press('Delete');
    await page.waitForSelector('dialog[open]');
  },
});

scenarios.push({
  name: 'conversation-en-ligne',
  state: { ...ready, recipient: 'user:usr_alice' },
  items,
  replies: { devices: relay },
  act: async (page) => {
    await page.evaluate(() => globalThis.__otPush({ type: 'open', channel: 'user:usr_alice' }));
    await page.waitForSelector('app-chat .presence');
  },
});

const openBob = async (page) => {
  await page.evaluate(() => globalThis.__otPush({ type: 'open', channel: 'user:usr_bob' }));
  await page.waitForSelector('app-chat');
};

const fromBob = (msgId, minutesAgo, file) =>
  from('bob', minutesAgo, {
    msgId,
    fromName: 'Ordinateur de Bob',
    kind: 'file',
    body: file.name,
    file: { blobId: `blob_${msgId}`, mime: 'image/jpeg', size: 1_800_000, ...file },
  });

const failedFiles = [
  text('b1', 40, {
    from: 'dev_bob',
    fromName: 'Bob',
    fromUser: 'usr_bob',
    body: 'Je t’envoie les photos du chantier.',
  }),
  fromBob('bf1', 35, {
    name: 'chantier.jpg',
    error: 'réception impossible : transfert : morceau 3 altéré',
    errorKind: 'file_corrupt',
  }),
  fromBob('bf2', 30, {
    name: 'plan.jpg',
    error: 'fichier expiré : il n’est plus sur le relais',
    errorKind: 'file_expired',
  }),
  text('b2', 4, {
    from: 'dev_mac',
    fromName: 'MacBook',
    outgoing: true,
    toUser: 'usr_bob',
    to: ['dev_bob'],
    body: 'Je te réponds dès que la connexion revient.',
    pending: true,
  }),
];

const failedUpload = {
  id: 'outgoing/devis',
  direction: 'up',
  name: 'Devis signé.pdf',
  done: 0,
  total: 420_000,
  error: 'transfert : relais injoignable : délai dépassé',
  errorKind: 'interrupted',
  channel: 'user:usr_bob',
};

const offline = {
  connection: 'offline',
  offlineSince: now - 5 * 60_000,
  connectionError: 'connexion à wss://relais.example:7878 : délai dépassé',
};

scenarios.push(
  {
    name: 'erreur-coupure-courte',
    state: { ...ready, ...offline, offlineSince: now - 30_000 },
    items,
  },
  { name: 'erreur-coupure', state: { ...ready, ...offline }, items },
  {
    name: 'erreur-coupure-admin',
    state: { ...ready, ...offline, admin: true },
    items,
    act: (page) => page.click('app-error-banner .toggle'),
  },
  {
    name: 'erreur-retire',
    state: {
      ...ready,
      connection: 'auth_failed',
      connectionKind: 'device_revoked',
      connectionError: 'appareil inconnu ou révoqué',
    },
    items,
  },
  {
    name: 'erreur-retire-confirmer',
    state: { ...ready, connection: 'auth_failed', connectionKind: 'device_revoked' },
    items,
    act: (page) => page.click('app-error-banner button'),
  },
  {
    name: 'erreur-acces-retire',
    state: { ...ready, connection: 'auth_failed', connectionKind: 'user_revoked' },
    items,
  },
  { name: 'erreur-perdus', state: { ...ready, lostItems: 2 }, items },
  {
    name: 'erreur-perdus-admin',
    state: { ...ready, admin: true, lostItems: 2, alerts: [{ kind: 'fork' }] },
    items,
  },
  {
    name: 'erreur-fichiers',
    state: { ...ready, transfers: [failedUpload] },
    items: failedFiles,
    act: openBob,
  },
  {
    name: 'erreur-envoi',
    state: { ...ready },
    items: failedFiles,
    failures: {
      send: { kind: 'not_linked', error: 'refusé par le serveur (NotAllowed) : hors réseau' },
    },
    act: async (page) => {
      await openBob(page);
      await page.fill('app-chat textarea', 'Tu es là ?');
      await page.click('[aria-label="Envoyer"]');
      await page.waitForSelector('.composer app-error-state');
    },
  },
  {
    name: 'erreur-acces-fichiers',
    state: { ...ready, relayAccess: false },
    items: [
      ...failedFiles.slice(0, 1),
      fromBob('bf3', 20, {
        name: 'chantier.jpg',
        error: 'accès au relais pas encore autorisé : « Autoriser » dans la popup',
        errorKind: 'relay_access',
      }),
    ],
    act: openBob,
  },
  welcome('accueil-hors-ligne', {
    failures: { 'setup-code': { kind: 'offline', error: 'connexion au relais impossible' } },
    act: async (page) => {
      await toCode(page);
      await page.fill('#code', 'ot1-abcd');
      await page.fill('#address', 'oldtown.exemple.net');
      await page.click('form .primary');
      await page.waitForSelector('app-error-state');
    },
  }),
  welcome('accueil-nom-pris', {
    failures: { 'setup-code': { kind: 'name_taken', error: 'nom déjà pris' } },
    act: async (page) => {
      await toCode(page);
      await page.fill('#code', 'oldtown://pair?s=wss://relais.exemple.net&c=ot1-abcd');
      await page.click('form .primary');
      await page.waitForSelector('#name');
    },
  }),
  welcome('accueil-trop-d-appareils', {
    failures: { 'setup-code': { kind: 'quota', error: 'quota_exceeded' } },
    act: async (page) => {
      await toCode(page);
      await page.fill('#code', 'oldtown://pair?s=wss://relais.exemple.net&c=ot1-abcd');
      await page.click('form .primary');
      await page.waitForSelector('app-error-state');
    },
  }),
  welcome('accueil-adresse-invalide', {
    failures: { 'setup-offer': { kind: 'bad_url', error: 'adresse invalide' } },
    act: async (page) => {
      await toComputer(page);
      await page.fill('#address', 'oldtown exemple');
      await page.click('form .primary');
      await page.waitForSelector('app-error-state');
    },
  }),
  {
    name: 'erreur-cles',
    state: {
      ...unconfigured,
      connectionKind: 'keys_lost',
      connectionError: 'secret vault illisible (clé de stockage perdue ou valeur altérée)',
    },
  },
  welcome('accueil-invitation-expiree', {
    clipboard: INVITE,
    failures: { 'setup-invite': { kind: 'code_expired', error: 'invitation expirée' } },
    act: async (page) => {
      await toInvitation(page);
      await page.click('text=Coller mon invitation');
      await page.click('text=Entrer');
      await page.waitForSelector('app-stopped');
    },
  }),
  welcome('accueil-pas-une-invitation', {
    clipboard: 'Rendez-vous à midi',
    act: async (page) => {
      await toInvitation(page);
      await page.click('text=Coller mon invitation');
      await page.waitForSelector('app-error-state');
    },
  }),
  welcome('accueil-attente-echouee', {
    state: { ...invited, inviteError: 'certificat qui ne désigne pas cet appareil' },
  }),
  welcome('accueil-qr-expire', {
    state: { ...pairing, pending: undefined, connection: 'offline' },
  }),
  {
    ...settings('erreur-principal', {}),
    failures: { 'update-device': { kind: 'busy', error: 'journal publié en conflit' } },
    act: async (page) => {
      await page.waitForSelector('app-my-devices .dev');
      await page.click('[aria-label="Appareil principal : Tablette"]');
      await page.click('.dialog button.accent');
      await page.waitForSelector('app-my-devices app-error-state');
    },
  },
  {
    ...settings('erreur-retrait', {}),
    failures: { 'remove-device': { kind: 'offline', error: 'connexion perdue' } },
    act: async (page) => {
      await page.waitForSelector('app-my-devices .dev');
      await page.click('[aria-label="Retirer Tablette"]');
      await page.click('.dialog button.danger');
      await page.waitForSelector('.dialog app-error-state');
    },
  },
  {
    ...settings('erreur-reglages-admin', { admin: true, lostItems: 1, ...offline }),
    failures: {
      'set-server-url': {
        kind: 'bad_url',
        error: "l'URL du relais commence par wss:// (ex. wss://relais.exemple.ts.net:7878)",
      },
    },
    act: async (page) => {
      await page.waitForSelector('#url');
      await page.fill('#url', 'https://relais.example');
      await page.click('text=Enregistrer');
      await page.waitForSelector('app-admin-settings app-error-state');
      await page.click('app-admin-settings app-error-state .toggle');
    },
  },
  {
    name: 'erreur-admin',
    page: 'admin.html',
    width: 760,
    height: 700,
    state: { ...ready, admin: true },
    failures: { users: { kind: 'offline', error: 'connexion perdue' } },
    ready: 'app-admin app-error-state',
  },
  {
    name: 'erreur-envoi-page',
    page: 'send.html?grant=relay',
    height: 300,
    state: ready,
    granted: false,
    ready: '#go:not([disabled])',
    act: async (page) => {
      await page.click('#go');
      await page.waitForSelector('#error:not(:empty)');
    },
  },
  {
    name: 'erreur-envoi-page-pas-pret',
    page: 'send.html',
    height: 300,
    state: unconfigured,
    ready: '#act:not([hidden])',
  },
);

scenarios.push({
  name: 'photo-seule',
  state: { ...ready, recipient: 'user:usr_alice' },
  items: [
    { ...posts[0], msgId: 's1', files: [{ ...photo(7), cached: true }] },
    { ...posts[1], msgId: 's2', body: '', files: [photo(3), photo(5)] },
  ],
  act: async (page) => {
    await page.evaluate(() => globalThis.__otPush({ type: 'open', channel: 'user:usr_alice' }));
    await page.waitForSelector('app-chat .mosaic');
    await page.hover('app-chat .n1 .tile');
    await page.waitForTimeout(100);
  },
});

const selecting = {
  state: { ...ready, recipient: 'user:usr_alice' },
  items: [
    ...items,
    { ...posts[1], msgId: 'sel1', createdAt: at(18), body: 'Les voilà !' },
    { ...posts[2], msgId: 'sel2', createdAt: at(10), body: '' },
    { ...items.find((i) => i.msgId === 'm3'), msgId: 'sel3', createdAt: at(1), body: 'Parfait !' },
  ],
};
const openOn = async (page, channel) => {
  await page.evaluate((channel) => globalThis.__otPush({ type: 'open', channel }), channel);
  await page.waitForSelector('app-chat');
};
const pick = async (page, ...ids) => {
  for (const id of ids) await page.click(`[data-row="${id}"] [role="checkbox"]`);
};
const askToDelete = async (page) => {
  await page.click('app-selection-bar [aria-label="Supprimer"]');
  await page.waitForSelector('dialog[open]');
};
const forwardTo = async (page, note, ...names) => {
  await page.click('app-selection-bar [aria-label="Transférer"]');
  for (const name of names) await page.click(`.target:has-text("${name}")`);
  await page.fill('app-forward textarea', note);
};
const select = async (page, ...ids) => {
  await openOn(page, 'user:usr_alice');
  await page.waitForSelector('app-chat .mosaic');
  await pick(page, ...ids);
};
const sameLine = (a, b) =>
  a.split(' ')[1] === b.split(' ')[1] && a.split(' ')[3] === b.split(' ')[3];
const boxes = (page) =>
  page.evaluate(() =>
    ['header, app-selection-bar', '.messages', '.composer', '.bubble', '.time'].map((selector) => {
      const { x, y, width, height } = document
        .querySelector(`app-chat :is(${selector})`)
        .getBoundingClientRect();
      return [x, y, width, height].join(' ');
    }),
  );
const staysAt = async (page, before) => {
  const after = await boxes(page);
  if (before.slice(1).join() !== after.slice(1).join() || !sameLine(before[0], after[0]))
    throw new Error(`la conversation a bougé : ${before} puis ${after}`);
};

scenarios.push(
  {
    name: 'selection',
    ...selecting,
    act: async (page) => {
      await select(page);
      const before = await boxes(page);
      await select(page, 'sel2', 'sel3');
      await staysAt(page, before);
      await page.hover('[data-row="m2"]');
    },
  },
  {
    name: 'selection-survol',
    ...selecting,
    act: async (page) => {
      await select(page);
      await page.hover('[data-row="m2"]');
    },
  },
  {
    name: 'selection-supprimer',
    ...selecting,
    act: async (page) => {
      await select(page);
      const before = await boxes(page);
      await select(page, 'sel3');
      await askToDelete(page);
      await staysAt(page, before);
    },
  },
);

const forwarding = {
  state: { ...ready, recipient: 'user:usr_alice' },
  items,
  replies: { devices: relay, photos },
};

scenarios.push(
  {
    name: 'selection-supprimer-appareil',
    state: { ...ready, recipient: 'dev_pixel' },
    items: [
      ...items,
      text('p1', 90, {
        from: 'dev_mac',
        fromName: 'MacBook',
        outgoing: true,
        to: ['dev_pixel'],
        body: 'Penser à la farine et aux œufs.',
      }),
    ],
    replies: { devices: relay },
    act: async (page) => {
      await openOn(page, 'dev_pixel');
      await pick(page, 'p1');
      await askToDelete(page);
    },
  },
  {
    name: 'transferer',
    ...forwarding,
    act: async (page) => {
      await openOn(page, 'user:usr_alice');
      await pick(page, 'm1');
      await forwardTo(page, 'Tu peux y être aussi ?', 'Bob', 'Pixel 8');
    },
  },
  {
    name: 'transfere',
    ...forwarding,
    act: async (page) => {
      await openOn(page, 'user:usr_alice');
      await pick(page, 'm1');
      await forwardTo(page, 'Tu peux y être aussi ?', 'Bob');
      await page.click('app-forward [aria-label="Envoyer"]');
      await page.waitForSelector('app-brief .brief');
    },
  },
  {
    name: 'transfere-plusieurs',
    ...forwarding,
    act: async (page) => {
      await openOn(page, 'user:usr_alice');
      await pick(page, 'm1', 'm2');
      await forwardTo(page, '', 'Bob', 'Pixel 8');
      await page.click('app-forward [aria-label="Envoyer"]');
      await page.waitForSelector('app-brief .brief');
    },
  },
  {
    name: 'transfert-echec',
    state: {
      ...ready,
      recipient: 'user:usr_bob',
      transfers: [
        { ...failedUpload, id: 'forward-1', name: 'Plan de la cuisine.pdf' },
        {
          ...failedUpload,
          id: 'forward-2',
          name: 'Photos du chantier.zip',
          error: 'fichier expiré : il n’est plus sur le relais',
          errorKind: 'file_expired',
        },
        {
          ...failedUpload,
          id: 'forward-3',
          name: 'Devis.odt',
          error: 'fichier envoyé sans copie ici',
          errorKind: 'file_unreadable',
        },
      ],
    },
    items: [
      ...items,
      text('b3', 6, {
        from: 'dev_mac',
        fromName: 'MacBook',
        outgoing: true,
        toUser: 'usr_bob',
        to: ['dev_bob'],
        body: 'Voici les documents de la cuisine.',
      }),
    ],
    replies: { devices: relay },
    act: (page) => openOn(page, 'user:usr_bob'),
  },
);

const toAlice = (msgId, minutesAgo, fields) =>
  text(msgId, minutesAgo, {
    from: 'dev_mac',
    fromName: 'MacBook',
    outgoing: true,
    toUser: 'usr_alice',
    to: ['dev_alice'],
    ...fields,
  });
const fromAlice = (msgId, minutesAgo, fields) =>
  text(msgId, minutesAgo, {
    from: 'dev_alice',
    fromName: 'Alice',
    fromUser: 'usr_alice',
    ...fields,
  });
const quoting = (msgId, from, excerpt) => ({ reply: { msgId, from, excerpt } });
const talking = { state: { ...ready, recipient: 'user:usr_alice' }, replies: { devices: relay } };
const LONG =
  'On part samedi matin, vers 8 h, devant la gare : prends de l’eau, un pull et de bonnes ' +
  'chaussures, le chemin du lac est encore humide par endroits.';
const answered = [
  fromAlice('r1', 50, { body: LONG }),
  fromAlice('r2', 40, { kind: 'post', body: '', files: [photo(3)] }),
  toAlice('r3', 30, { body: 'Magnifique !', ...quoting('r2', 'dev_alice', 'Photo') }),
  fromAlice('r4', 20, { body: 'Merci', ...quoting('r3', 'dev_mac', 'Magnifique !') }),
  toAlice('r5', 10, { body: 'Compris, à samedi.', ...quoting('r1', 'dev_alice', LONG) }),
  fromAlice('r6', 5, { body: 'Tant pis.', ...quoting('parti', 'dev_mac', '') }),
  toAlice('r7', 4, { body: 'Je préfère aussi.', ...quoting('parti2', 'dev_alice', '') }),
];

scenarios.push(
  {
    name: 'reponse-citations',
    ...talking,
    items: answered,
    act: (page) => openOn(page, 'user:usr_alice'),
  },
  {
    name: 'reponse-photo',
    ...talking,
    items: [
      fromAlice('r1', 50, { body: LONG }),
      toAlice('r2', 30, {
        kind: 'post',
        body: 'Le lac, hier soir',
        files: [{ ...photo(7), cached: true }],
        ...quoting('r1', 'dev_alice', LONG),
      }),
      fromAlice('r3', 20, {
        kind: 'post',
        body: '',
        files: [photo(5), photo(6)],
        ...quoting('r2', 'dev_mac', 'Le lac, hier soir'),
      }),
    ],
    act: async (page) => {
      await openOn(page, 'user:usr_alice');
      await page.waitForFunction(() => {
        document.querySelector('[data-row="r2"]').scrollIntoView();
        return document.querySelector('[data-row="r2"] img.original')?.complete;
      });
    },
  },
  {
    name: 'reponse-barre',
    ...talking,
    items: answered,
    act: async (page) => {
      await openOn(page, 'user:usr_alice');
      await pick(page, 'r1');
      await page.click('app-selection-bar [aria-label="Répondre"]');
      await page.fill('app-chat .composer textarea', 'Je m’occupe du pique-nique.');
    },
  },
  {
    name: 'reponse-barre-photo',
    ...talking,
    items: answered,
    act: async (page, images) => {
      await openOn(page, 'user:usr_alice');
      await pick(page, 'r2');
      await page.click('app-selection-bar [aria-label="Répondre"]');
      await page.setInputFiles('app-chat input[type=file]', [
        { name: 'plage.png', mimeType: 'image/png', buffer: images.png[8] },
      ]);
      await page.waitForSelector('.pend');
    },
  },
  {
    name: 'reponse-saut',
    ...talking,
    items: answered,
    act: async (page) => {
      await openOn(page, 'user:usr_alice');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.click('[data-row="r5"] app-quote button');
      await page.waitForSelector('[data-row="r1"].found');
    },
  },
  {
    name: 'suppression-attente',
    ...talking,
    state: { ...talking.state, deleting: ['m3'] },
    items,
    act: (page) => openOn(page, 'user:usr_alice'),
  },
  {
    name: 'suppression-refusee',
    state: { ...ready, recipient: 'user:usr_bob' },
    items: [
      ...items,
      toAlice('b3', 6, { toUser: 'usr_bob', to: ['dev_bob'], body: 'Je passe à 18 h.' }),
    ],
    replies: { devices: relay },
    failures: { delete: { kind: 'recipient_outdated', error: 'aucun appareil à jour' } },
    act: async (page) => {
      await openOn(page, 'user:usr_bob');
      await pick(page, 'b3');
      await askToDelete(page);
      await page.click('dialog button:has-text("Pour tous")');
      await page.waitForSelector('app-brief .brief');
    },
  },
);
