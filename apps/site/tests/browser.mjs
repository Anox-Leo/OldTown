import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test, { after, before } from 'node:test';

import { APK_URL, STORE_URL, XPI_URL } from '../i/invite.js';
import { ANDROID, SITUATIONS } from '../i/labels.js';
import { withoutFirefox } from '../../../tools/publish-page/publish.mjs';
import { CODE, OTHER_NETWORK, serve } from './fixtures.mjs';

const { chromium } = createRequire(new URL('../../extension/package.json', import.meta.url))(
  'playwright',
);
const CAPTURES = process.env.SITE_CAPTURES;
const QUERY = `s=wss://relais.exemple.net&c=${CODE}`;
const NAMED = `#${QUERY}&h=Alice&g=Bob`;
const ELSEWHERE = `#s=wss://relais.exemple.net&c=${OTHER_NETWORK}&h=Alice&g=Bob`;
const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0';
const PHONE = `Mozilla/5.0 (Linux; Android 10; K) ${chrome} Mobile Safari/537.36`;
const COMPUTER = `Mozilla/5.0 (X11; Linux x86_64) ${chrome} Safari/537.36`;
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0';
const OLD_FIREFOX = FIREFOX.replaceAll('153', '152');
const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
const IN_APP = `Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) ${chrome} Mobile Safari/537.36`;

let browser;
let server;
let origin;

before(async () => {
  server = await serve();
  origin = `http://localhost:${server.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function visit(t, address, { userAgent = PHONE, android, ...options } = {}) {
  const context = await browser.newContext({
    userAgent,
    viewport: { width: 360, height: 640 },
    permissions: ['clipboard-read', 'clipboard-write'],
    ...options,
  });
  t.after(() => context.close());
  const outside = [];
  const errors = [];
  await context.route(
    (url) => url.origin !== origin,
    (route) => {
      outside.push(route.request().url());
      return route.fulfill({
        body: 'apk',
        headers: { 'content-disposition': `attachment; filename="${ANDROID.file}"` },
      });
    },
  );
  await context.addInitScript((version) => {
    Object.defineProperty(navigator, 'userAgentData', {
      value: version && {
        getHighEntropyValues: async () => ({ platformVersion: version }),
      },
    });
  }, android);
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + address);
  if (options.javaScriptEnabled !== false && address.startsWith('/i/')) {
    await page.locator('main:not([aria-busy])').waitFor();
  }
  return { page, context, outside, errors };
}

const title = (page) => page.locator('h1').innerText();
const button = (page, name) => page.getByRole('button', { name, exact: true });
const link = (page, name) => page.getByRole('link', { name, exact: true });
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

test("du lien à l'entrée : fragment retiré, aucune requête avant un geste", async (t) => {
  const { page, outside, errors } = await visit(t, `/i/${NAMED}`);
  assert.equal(page.url(), `${origin}/i/`);
  assert.equal(await title(page), 'Bob, Alice vous invite');
  await button(page, 'Installer OldTown').click();
  assert.equal(await title(page), 'Votre téléphone va vous poser quelques questions.');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H1');
  assert.deepEqual(outside, []);
  assert.deepEqual(errors, []);

  const download = page.waitForEvent('download');
  await link(page, 'Télécharger').click();
  assert.equal((await download).suggestedFilename(), ANDROID.file);
  assert.deepEqual(outside, [APK_URL]);
  await page.getByRole('heading', { name: 'Que voyez-vous ?' }).waitFor();
  assert.equal(await clipboard(page), `${origin}/i/${NAMED}`);
  assert.equal(
    await link(page, 'Entrer dans OldTown').getAttribute('href'),
    `oldtown://invite?${NAMED.slice(1)}`,
  );

  await page.reload();
  await page.getByRole('heading', { name: 'Que voyez-vous ?' }).waitFor();
  assert.equal(page.url(), `${origin}/i/`);
  await page.goBack();
  await page.getByRole('heading', { name: /^Votre téléphone/ }).waitFor();
});

test('rechargement sans perte avant le téléchargement', async (t) => {
  const { page } = await visit(t, `/i/${NAMED}`);
  await page.reload();
  await page.getByRole('heading', { name: 'Bob, Alice vous invite' }).waitFor();
  await button(page, 'Installer OldTown').click();
  await page.reload();
  await page.getByRole('heading', { name: /^Votre téléphone/ }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: 'Bob, Alice vous invite' }).waitFor();
});

test('une autre invitation dans le même onglet remplace la première', async (t) => {
  const { page } = await visit(t, `/i/${NAMED}`);
  await page.evaluate((hash) => (location.hash = hash), `#${QUERY}&h=Camille`);
  await page.getByRole('heading', { name: 'Camille vous invite' }).waitFor();
  assert.equal(page.url(), `${origin}/i/`);
  await page.evaluate(() => (location.hash = '#s=coupé'));
  await page.getByRole('heading', { name: 'Ce lien est incomplet.' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Ce lien est incomplet.' }).waitFor();
});

test('adresse détournée : le lien copié reste celui de la page', async (t) => {
  for (const address of ['/i/index.html', '//i/']) {
    const { page, errors } = await visit(t, `${address}${NAMED}`);
    await page.getByRole('heading', { name: 'Bob, Alice vous invite' }).waitFor();
    assert.equal(page.url(), `${origin}/i/`);
    await button(page, 'Installer OldTown').click();
    const download = page.waitForEvent('download');
    await link(page, 'Télécharger').click();
    await download;
    assert.equal(await clipboard(page), `${origin}/i/${NAMED}`);
    assert.deepEqual(errors, []);
  }
});

test("invitation d'un autre réseau : rien à installer", async (t) => {
  for (const userAgent of [PHONE, COMPUTER]) {
    const { page, outside } = await visit(t, `/i/${ELSEWHERE}`, { userAgent });
    assert.equal(await title(page), "Ce lien n'est pas une invitation OldTown.");
    assert.equal(await page.locator('main').locator('a, button, .qr').count(), 0);
    assert.deepEqual(outside, []);
  }
});

test('Android trop ancien : le retour garde le refus', async (t) => {
  const { page } = await visit(t, `/i/${NAMED}`, { android: '12.0.0' });
  const refused = page.getByRole('heading', { name: /^Ce téléphone est trop ancien/ });
  await refused.waitFor();
  await page.evaluate((hash) => (location.hash = hash), `#${QUERY}&h=Camille`);
  await page.waitForFunction(() => !location.hash);
  await page.goBack();
  await refused.waitFor();
});

test('stockage refusé : la page marche quand même', async (t) => {
  const { context } = await visit(t, '/');
  await context.addInitScript(() =>
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new DOMException('refusé', 'SecurityError');
      },
    }),
  );
  const page = await context.newPage();
  await page.goto(`${origin}/i/${NAMED}`);
  await button(page, 'Installer OldTown').click();
  await link(page, 'Télécharger').click();
  await page.getByRole('heading', { name: 'Que voyez-vous ?' }).waitFor();
});

test("« Entrer » sans l'appli : une supposition, et le bouton reste", async (t) => {
  const { page } = await visit(t, `/i/#${QUERY}`);
  assert.equal(await title(page), 'Une invitation vous attend');
  await button(page, "J'ai déjà OldTown").click();
  await link(page, 'Entrer dans OldTown').evaluate((a) =>
    a.addEventListener('click', (event) => event.preventDefault()),
  );
  await link(page, 'Entrer dans OldTown').click();
  await page.waitForTimeout(1000);
  assert.equal(await page.getByRole('status').first().innerText(), '');
  await page.getByText("OldTown n'est sans doute pas encore installé.").waitFor();
  assert.ok(await link(page, 'Entrer dans OldTown').isVisible());
  await button(page, 'Installer OldTown').click();
  await page.getByRole('heading', { name: /^Votre téléphone/ }).waitFor();
});

test('chaque image se déplie au clavier, une à la fois', async (t) => {
  const { page } = await visit(t, `/i/${NAMED}`);
  await button(page, "J'ai déjà OldTown").click();
  for (const situation of SITUATIONS) {
    const details = page.locator(`#situation-${situation.id}`);
    await details.locator('summary').press('Enter');
    assert.ok(await details.locator('.answer').isVisible(), situation.id);
    assert.equal(await page.locator('details[open]').count(), 1);
  }
  assert.match(await page.locator('#situation-other').innerText(), /Écrivez à Alice\s:/);
  await button(page, 'Copier le message').click();
  await page.getByText('Copié', { exact: true }).waitFor();
  assert.equal(await clipboard(page), "Je n'arrive pas à installer OldTown. Tu peux m'aider ?");
});

test("copie refusée : le texte s'affiche", async (t) => {
  const { page } = await visit(t, `/i/${NAMED}`, { userAgent: IN_APP });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error('refusé');
    };
    document.execCommand = () => false;
  });
  await button(page, 'Copier le lien').click();
  assert.equal(await page.getByLabel('Texte à copier').inputValue(), `${origin}/i/${NAMED}`);
});

test("prénoms hostiles : du texte, rien d'autre", async (t) => {
  const hostile = '<img src=x onerror=alert(1)>';
  const { page, errors, outside } = await visit(
    t,
    `/i/#${QUERY}&h=${encodeURIComponent(hostile)}&g=${encodeURIComponent('"><script>alert')}`,
  );
  assert.equal(await title(page), `"><script>alert, ${hostile} vous invite`);
  assert.equal(await page.locator('main script, main img[src="x"]').count(), 0);
  await button(page, "J'ai déjà OldTown").click();
  assert.match(await link(page, 'Entrer dans OldTown').getAttribute('href'), /^[\x21-\x7e]+$/);
  await page.locator('#situation-other summary').click();
  assert.ok((await page.locator('#situation-other').innerText()).includes(hostile));
  assert.deepEqual([errors, outside], [[], []]);
  const hidden = await visit(t, `/i/#${QUERY}&h=Al%E2%80%AEice&g=Bob`);
  assert.equal(await title(hidden.page), 'Une invitation vous attend');
});

test('sans script : rien à cliquer', async (t) => {
  const { page } = await visit(t, `/i/${NAMED}`, { javaScriptEnabled: false });
  assert.equal(await page.locator('a, button, input, summary, [tabindex]').count(), 0);
  assert.ok(await page.locator('noscript p').isVisible());
  assert.ok(await page.getByText('Un instant…').isHidden());
});

test('dans un cadre : refus par les en-têtes, sinon seulement « Ouvrir la page »', async (t) => {
  const embed = async (page, withHeaders) => {
    const host = await serve({ withHeaders, frame: `/i/${NAMED}` });
    t.after(() => host.close());
    await page.goto(`http://localhost:${host.address().port}/hote`);
    return page.frames()[1];
  };
  const blocked = await visit(t, '/');
  await blocked.context.unrouteAll();
  const refused = await embed(blocked.page, true);
  assert.equal(await refused.locator('main').count(), 0);
  assert.ok(blocked.errors.some((error) => /frame-ancestors|X-Frame-Options/i.test(error)));

  const { context, page } = await visit(t, '/');
  await context.unrouteAll();
  const frame = await embed(page, false);
  await frame.getByRole('link', { name: 'Ouvrir la page' }).waitFor();
  assert.equal(await frame.locator('a, button').count(), 1);
  assert.doesNotMatch(await frame.locator('main').innerText(), /Alice|Bob/);
  assert.equal(await frame.evaluate(() => sessionStorage.length), 0);
});

test('ordinateur : QR code du lien, puis les deux gestes', async (t) => {
  const { page, outside, errors } = await visit(t, `/i/${NAMED}`, { userAgent: COMPUTER });
  await page.getByRole('img', { name: "QR code de l'invitation" }).waitFor();
  assert.deepEqual([outside, errors], [[], []]);
  await page.getByText("Je n'ai pas de téléphone Android").click();
  await button(page, "Copier l'invitation").click();
  await page.getByText('Copié', { exact: true }).waitFor();
  assert.equal(await clipboard(page), `${origin}/i/${NAMED}`);
  const store = link(page, 'Ajouter OldTown à Chrome');
  assert.equal(await store.getAttribute('href'), STORE_URL);
  assert.equal(await store.getAttribute('target'), '_blank');
});

test("ordinateur : à chaque navigateur son extension, ou ce qu'il lui faut", async (t) => {
  const see = async (userAgent) => {
    const { page } = await visit(t, `/i/${NAMED}`, { userAgent });
    await page.getByText("Je n'ai pas de téléphone Android").click();
    const add = page.getByRole('link', { name: /^Ajouter OldTown/ });
    if ((await add.count()) === 0) return page.locator('.gestures li').last().innerText();
    return [
      await add.innerText(),
      await add.getAttribute('href'),
      await add.getAttribute('target'),
    ];
  };
  assert.deepEqual(await see(FIREFOX), ['Ajouter OldTown à Firefox', XPI_URL, null]);
  assert.deepEqual(await see(`${COMPUTER} Edg/143.0.0.0`), [
    'Ajouter OldTown à Edge',
    STORE_URL,
    '_blank',
  ]);
  assert.equal(await see(OLD_FIREFOX), 'Mettez Firefox à jour, puis rouvrez ce lien.');
  assert.equal(await see(SAFARI), 'Ouvrez ce lien dans Chrome, Edge, Brave, Firefox ou Opera.');
});

test('version sans extension pour Firefox : la page ne la propose pas', async (t) => {
  const { page, context } = await visit(t, `/i/${NAMED}`, { userAgent: FIREFOX });
  await context.route(`${origin}/i/invite.js`, async (route) => {
    const response = await route.fetch();
    const body = withoutFirefox(new Map([['/i/invite.js', await response.body()]]));
    await route.fulfill({ response, body: body.get('/i/invite.js') });
  });
  await page.reload();
  await page.getByText("Je n'ai pas de téléphone Android").click();
  await page.getByText('Ouvrez ce lien dans Chrome, Edge, Brave ou Opera.').waitFor();
  assert.equal(await page.getByRole('link').count(), 0);
});

const openAll = (page) =>
  page.evaluate(() => {
    for (const details of document.querySelectorAll('details')) {
      details.removeAttribute('name');
      details.open = true;
    }
  });
const LONG = encodeURIComponent('Wilhelmine-Anastasie'.repeat(3).slice(0, 32));
const VIEWS = {
  'P0-incomplet': ['/i/'],
  'P0-autre-reseau': [`/i/${ELSEWHERE}`],
  'P1-invitation': [`/i/${NAMED}`],
  'P1-prenoms-longs': [`/i/#${QUERY}&h=${LONG}&g=${LONG}`],
  'P2-etapes': [`/i/${NAMED}`, {}, (page) => button(page, 'Installer OldTown').click()],
  'P3-aide': [`/i/${NAMED}`, {}, (page) => button(page, "J'ai déjà OldTown").click()],
  'P3-reponses': [
    `/i/${NAMED}`,
    {},
    async (page) => {
      await button(page, "J'ai déjà OldTown").click();
      await openAll(page);
    },
  ],
  'P4-messagerie': [`/i/${NAMED}`, { userAgent: IN_APP }],
  'P5-iphone': [`/i/${NAMED}`, { userAgent: IPHONE }],
  'P6-ancien': [`/i/${NAMED}`, { android: '12.0.0' }],
  'P7-ordinateur': [`/i/${NAMED}`, { userAgent: COMPUTER }, openAll],
  'P7-firefox': [`/i/${NAMED}`, { userAgent: FIREFOX }, openAll],
  'P7-firefox-ancien': [`/i/${NAMED}`, { userAgent: OLD_FIREFOX }, openAll],
  accueil: ['/'],
  introuvable: ['/perdu'],
};
const FORBIDDEN = /relais|clés?\b|jeton|\bURL\b|\bAPK\b|parrain|certificat|groupe|carré|chiffré/i;
const WIDE = ['accueil', 'P7-ordinateur', 'P1-invitation'];

for (const colorScheme of ['dark', 'light']) {
  const theme = colorScheme === 'dark' ? 'nuit' : 'parchemin';
  test(`chaque écran en 360 px, thème ${theme}`, async (t) => {
    const backgrounds = new Set();
    for (const [name, [address, options, act]] of Object.entries(VIEWS)) {
      const { page, context } = await visit(t, address, { ...options, colorScheme });
      await act?.(page);
      if (name.startsWith('P7')) await page.locator('.qr').waitFor();
      await page.evaluate(() => document.fonts.ready);
      const report = await page.evaluate(() => {
        const seen = (element) => element.getClientRects().length > 0;
        const all = [...document.querySelectorAll('main *')].filter(seen);
        const targets = all.filter((element) => element.matches('a, button, summary'));
        return {
          scroll: document.documentElement.scrollWidth,
          outside: all
            .filter((e) => !e.closest('.offscreen') && e.getBoundingClientRect().right > 361)
            .map((e) => e.outerHTML.slice(0, 80)),
          small: targets
            .filter((e) => e.getBoundingClientRect().height < 48)
            .map((e) => e.textContent),
          cut: [...document.querySelectorAll('svg.drawing text')]
            .filter((e) => {
              const text = e.getBBox();
              return text.x < 14 || text.x + text.width > 306;
            })
            .map((e) => e.textContent),
          headings: document.querySelectorAll('h1').length,
          background: getComputedStyle(document.documentElement).backgroundColor,
        };
      });
      const text = (await page.locator('main').innerText()).replaceAll(ANDROID.file, '');
      assert.doesNotMatch(text, FORBIDDEN, name);
      assert.equal(report.scroll, 360, name);
      assert.deepEqual([report.outside, report.small, report.cut], [[], [], []], name);
      assert.equal(report.headings, 1, name);
      backgrounds.add(report.background);
      if (CAPTURES) {
        fs.mkdirSync(CAPTURES, { recursive: true });
        const file = (suffix) => path.join(CAPTURES, `${name}-${theme}${suffix}.png`);
        await page.screenshot({ path: file('') });
        await page.setViewportSize({
          width: 360,
          height: await page.evaluate(() => document.documentElement.scrollHeight),
        });
        await page.screenshot({ path: file('-entier') });
        if (WIDE.includes(name)) {
          await page.setViewportSize({ width: 1280, height: 800 });
          await page.screenshot({ path: file('-large') });
        }
      }
      await context.close();
    }
    assert.deepEqual(
      [...backgrounds],
      [colorScheme === 'dark' ? 'rgb(15, 17, 32)' : 'rgb(250, 247, 242)'],
    );
  });
}
