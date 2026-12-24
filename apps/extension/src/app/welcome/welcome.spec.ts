import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { type Request, RequestError, type StateView } from '../../shared/api';
import { ASK_INVITE, INVITE_LIFE_MS } from '../../shared/onboarding';
import { kindOf, userError } from '../../shared/user-error';
import { BackgroundService, type Place } from '../background.service';
import { type Invitation, ReaderService } from './reader';
import { WelcomeComponent } from './welcome';

const EMPTY: StateView = {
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
};

const DEVICE = { id: 'dev_x', name: 'Chrome Linux', serverUrl: 'wss://oldtown.exemple.net' };
const PAIR = 'oldtown://pair?s=wss://oldtown.exemple.net&c=ot1-abcd';

class FakeBackground {
  readonly state = signal<StateView | undefined>(EMPTY);
  readonly now = signal(Date.now());
  readonly longOutage = signal(false);
  readonly sent: Request[] = [];
  readonly told: unknown[] = [];
  fail: RequestError | undefined;
  request(req: Request): Promise<undefined> {
    this.sent.push(req);
    return this.fail ? Promise.reject(this.fail) : Promise.resolve(undefined);
  }
  run(req: Request): Promise<undefined> {
    this.sent.push(req);
    return Promise.resolve(undefined);
  }
  explain(e: unknown, place: Place) {
    return userError(kindOf(e), { ...place, admin: false, device: 'computer' });
  }
  tell(e: unknown): void {
    this.told.push(e);
  }
}

class FakeReader {
  seen: string | undefined;
  invite: Invitation | undefined;
  readonly decoder = async () => () => this.seen;
  readonly invitation = async () => this.invite;
}

class FakeTrack extends EventTarget {
  stopped = false;
  stop(): void {
    this.stopped = true;
  }
}

function setup(state: Partial<StateView> = {}) {
  const bg = new FakeBackground();
  const reader = new FakeReader();
  bg.state.set({ ...EMPTY, ...state });
  TestBed.configureTestingModule({
    providers: [
      { provide: BackgroundService, useValue: bg },
      { provide: ReaderService, useValue: reader },
    ],
  });
  const fixture = TestBed.createComponent(WelcomeComponent);
  fixture.detectChanges();
  return { bg, reader, fixture, el: fixture.nativeElement as HTMLElement };
}

async function click(fixture: ComponentFixture<unknown>, label: string): Promise<void> {
  const el = fixture.nativeElement as HTMLElement;
  const button = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  if (!button) throw new Error(`pas de bouton « ${label} » : ${el.textContent}`);
  button.click();
  await settle(fixture);
}

async function settle(fixture: ComponentFixture<unknown>, ms = 0): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
  await fixture.whenStable();
  fixture.detectChanges();
}

function type(fixture: ComponentFixture<unknown>, selector: string, text: string): void {
  const field = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(selector);
  if (!field) throw new Error(`pas de champ ${selector}`);
  field.value = text;
  field.dispatchEvent(new Event('input'));
  fixture.detectChanges();
}

function withNavigator(over: Record<string, unknown> = {}): void {
  vi.stubGlobal('navigator', { platform: 'Linux x86_64', userAgent: 'test', ...over });
}

function withCamera(open: () => Promise<MediaStream>): void {
  withNavigator({ mediaDevices: { getUserMedia: open } });
}

function camera() {
  const track = new FakeTrack();
  withCamera(async () => ({ getTracks: () => [track] }) as unknown as MediaStream);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(8);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(8);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: () => undefined,
    getImageData: () => ({ data: new Uint8ClampedArray(8 * 8 * 4) }),
  } as unknown as null);
  return track;
}

function hide(hidden: boolean): void {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  document.dispatchEvent(new Event('visibilitychange'));
}

function clipboard(text: string | undefined): void {
  withNavigator({
    clipboard: {
      readText: () =>
        text === undefined ? Promise.reject(new Error('refusé')) : Promise.resolve(text),
      writeText: () => Promise.resolve(),
    },
  });
}

describe('accueil', () => {
  beforeEach(() => {
    withNavigator();
    vi.stubGlobal('chrome', {
      action: { getUserSettings: async () => ({ isOnToolbar: true }) },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('E1 : trois portes, aucun champ', () => {
    const { el } = setup();
    expect(el.textContent).toContain('cryptés jusqu’au destinataire');
    expect(el.textContent).toContain('Aucun compte à créer.');
    expect([...el.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'OldTown est sur mon téléphone',
      'J’ai reçu une invitation',
      'Ni l’un ni l’autre',
    ]);
    expect(el.querySelector('input, textarea')).toBeNull();
  });

  it('ni l’un ni l’autre : le message à copier', async () => {
    clipboard('');
    const { el, fixture } = setup();
    await click(fixture, 'Ni l’un ni l’autre');
    expect(el.textContent).toContain('Commencez par votre téléphone');
    expect(el.textContent).toContain(ASK_INVITE);
    await click(fixture, 'Copier le message');
    expect(el.textContent).toContain('Message copié');
  });

  describe('E2 : caméra', () => {
    it('le QR code lu part sans autre geste, caméra coupée', async () => {
      const track = camera();
      const { bg, reader, fixture } = setup();
      reader.seen = PAIR;
      await click(fixture, 'OldTown est sur mon téléphone');
      await click(fixture, 'Allumer la caméra');
      await settle(fixture, 250);
      expect(track.stopped).toBe(true);
      expect(bg.sent).toEqual([
        { type: 'setup-code', text: PAIR, serverUrl: '', name: 'Chrome Linux', kind: 'laptop' },
      ]);
    });

    it('caméra coupée au départ de l’écran', async () => {
      const track = camera();
      const { el, fixture } = setup();
      await click(fixture, 'OldTown est sur mon téléphone');
      await click(fixture, 'Allumer la caméra');
      expect(el.textContent).toContain('L’image ne quitte pas cet ordinateur.');
      expect(track.stopped).toBe(false);
      await click(fixture, 'La caméra n’y arrive pas');
      expect(track.stopped).toBe(true);
      expect(el.querySelector('#address')).toBeTruthy();
    });

    it('caméra coupée quand l’onglet est masqué, rallumée au retour', async () => {
      const track = camera();
      const { fixture } = setup();
      await click(fixture, 'OldTown est sur mon téléphone');
      await click(fixture, 'Allumer la caméra');
      hide(true);
      expect(track.stopped).toBe(true);
      const again = camera();
      hide(false);
      await settle(fixture, 20);
      expect(again.stopped).toBe(false);
      fixture.destroy();
      expect(again.stopped).toBe(true);
    });

    it('caméra absente ou refusée : le téléphone regarde l’ordinateur', async () => {
      withCamera(() => Promise.reject(new Error('NotAllowedError')));
      const { el, fixture } = setup();
      await click(fixture, 'OldTown est sur mon téléphone');
      await click(fixture, 'Allumer la caméra');
      expect(el.querySelector('#address')).toBeTruthy();
    });

    it('une invitation lue mène à [Entrer], sans entrer seule', async () => {
      camera();
      const { bg, reader, el, fixture } = setup();
      reader.seen = 'https://invitation.exemple.net/i/#c=ot2-x';
      reader.invite = { text: reader.seen, host: 'Alice', guest: 'Camille' };
      await click(fixture, 'OldTown est sur mon téléphone');
      await click(fixture, 'Allumer la caméra');
      await settle(fixture, 250);
      expect(el.textContent).toContain('Camille, Alice vous invite');
      expect(bg.sent).toEqual([]);
    });

    it('un autre QR code est refusé', async () => {
      camera();
      const { bg, reader, el, fixture } = setup();
      reader.seen = 'https://exemple.org';
      await click(fixture, 'OldTown est sur mon téléphone');
      await click(fixture, 'Allumer la caméra');
      await settle(fixture, 250);
      expect(el.querySelector('app-error-state')).toBeTruthy();
      expect(bg.sent).toEqual([]);
    });

    it('nom encore pris après les essais : le champ, et le même code repart', async () => {
      camera();
      const { bg, reader, el, fixture } = setup();
      reader.seen = PAIR;
      bg.fail = new RequestError('pris', 'name_taken');
      await click(fixture, 'OldTown est sur mon téléphone');
      await click(fixture, 'Allumer la caméra');
      await settle(fixture, 250);
      expect(el.querySelector('#name')).toBeTruthy();
      type(fixture, '#name', 'Bureau');
      await click(fixture, 'Continuer');
      expect(bg.sent.at(-1)).toMatchObject({ type: 'setup-code', text: PAIR, name: 'Bureau' });
    });
  });

  describe('E3 : sans caméra', () => {
    async function toComputer(fixture: ComponentFixture<unknown>) {
      await click(fixture, 'OldTown est sur mon téléphone');
      await click(fixture, 'Pas de caméra');
    }

    it('l’adresse recopiée devient complète', async () => {
      const { bg, fixture } = setup();
      await toComputer(fixture);
      type(fixture, '#address', 'oldtown.exemple.net');
      await click(fixture, 'Continuer');
      expect(bg.sent).toEqual([
        {
          type: 'setup-offer',
          serverUrl: 'wss://oldtown.exemple.net',
          name: 'Chrome Linux',
          kind: 'laptop',
        },
      ]);
    });

    it('un code seul demande l’adresse, un lien complet non', async () => {
      const { el, fixture } = setup();
      await toComputer(fixture);
      await click(fixture, 'J’ai un code');
      expect(el.querySelector('#address')).toBeNull();
      type(fixture, '#code', 'ot1-abcd');
      expect(el.querySelector('#address')).toBeTruthy();
      type(fixture, '#code', PAIR);
      expect(el.querySelector('#address')).toBeNull();
    });

    it('le nom se change sous le QR code', async () => {
      const { bg, el, fixture } = setup({
        phase: 'pairing',
        connection: 'auth_failed',
        device: DEVICE,
        pending: { kind: 'offer', qr: { size: 1, modules: [1] }, text: '', expiresAt: '' },
      });
      expect(el.querySelector('app-qr svg')).toBeTruthy();
      expect(el.querySelector('app-error-state')).toBeNull();
      expect(el.textContent).toContain('Chrome Linux');
      await click(fixture, 'Changer le nom');
      type(fixture, '#name', 'Bureau');
      await click(fixture, 'Continuer');
      expect(bg.sent).toEqual([
        { type: 'setup-offer', serverUrl: DEVICE.serverUrl, name: 'Bureau', kind: 'laptop' },
      ]);
    });

    it('un QR code expiré se refait avec la même adresse', async () => {
      const { bg, fixture } = setup({ phase: 'pairing', device: DEVICE });
      await click(fixture, 'Recommencer');
      expect(bg.sent[0]).toMatchObject({ type: 'setup-offer', serverUrl: DEVICE.serverUrl });
    });
  });

  describe('E4 : invitation', () => {
    const invite: Invitation = { text: 'message entier', host: 'Alice', guest: 'Camille' };

    it('collée, nommée, puis entrée sur un appui', async () => {
      clipboard('message entier');
      const { bg, reader, el, fixture } = setup();
      reader.invite = invite;
      await click(fixture, 'J’ai reçu une invitation');
      await click(fixture, 'Coller mon invitation');
      expect(el.textContent).toContain('Camille, Alice vous invite');
      expect(bg.sent).toEqual([]);
      await click(fixture, 'Entrer');
      expect(bg.sent).toEqual([
        { type: 'setup-invite', text: 'message entier', name: 'Chrome Linux', kind: 'laptop' },
      ]);
    });

    it('sans prénoms', async () => {
      clipboard('x');
      const { reader, el, fixture } = setup();
      reader.invite = { text: 'x', host: undefined, guest: undefined };
      await click(fixture, 'J’ai reçu une invitation');
      await click(fixture, 'Coller mon invitation');
      expect(el.textContent).toContain('Une invitation vous attend');
    });

    it('presse-papiers illisible : un champ', async () => {
      clipboard(undefined);
      const { el, fixture } = setup();
      await click(fixture, 'J’ai reçu une invitation');
      await click(fixture, 'Coller mon invitation');
      expect(el.querySelector('#invite')).toBeTruthy();
      expect(el.querySelector('app-error-state')).toBeNull();
    });

    it('un prénom hostile reste du texte', async () => {
      clipboard('x');
      const { reader, el, fixture } = setup();
      reader.invite = { text: 'x', host: '<img src=x>', guest: undefined };
      await click(fixture, 'J’ai reçu une invitation');
      await click(fixture, 'Coller mon invitation');
      expect(el.querySelector('img')).toBeNull();
      expect(el.textContent).toContain('<img src=x> vous invite');
    });
  });

  describe('attente', () => {
    const waiting = (since: number, over: Partial<StateView> = {}): Partial<StateView> => ({
      phase: 'pairing',
      connection: 'online',
      device: { ...DEVICE, invited: true },
      pending: { kind: 'invite', host: 'Alice', since },
      ...over,
    });

    it('nomme l’hôte et laisse fermer la page', () => {
      const { el } = setup(waiting(Date.now()));
      expect(el.textContent).toContain('Alice doit ouvrir OldTown pour vous accueillir.');
      expect(el.textContent).toContain('Vous pouvez fermer cette page.');
    });

    it('48 heures passées, échange échoué ou appareil refusé : l’erreur', () => {
      const now = Date.now();
      for (const state of [
        waiting(now - INVITE_LIFE_MS),
        waiting(now, { inviteError: 'x' }),
        waiting(now, { connection: 'auth_failed' }),
      ]) {
        TestBed.resetTestingModule();
        const { el } = setup(state);
        expect(el.querySelector('app-stopped')).toBeTruthy();
        expect(el.textContent).not.toContain('Vous pouvez fermer');
      }
    });

    it('après le QR code : un instant, puis ouvrir le téléphone', () => {
      vi.useFakeTimers();
      try {
        const { el, fixture } = setup({
          phase: 'pairing',
          connection: 'online',
          device: DEVICE,
          pending: { kind: 'join' },
        });
        expect(el.textContent).toContain('Un instant…');
        vi.advanceTimersByTime(10_000);
        fixture.detectChanges();
        expect(el.textContent).toContain('Ouvrez OldTown sur votre téléphone.');
      } finally {
        vi.useRealTimers();
      }
    });

    it('un neuvième appareil : la limite est nommée', async () => {
      const { bg, el, fixture } = setup();
      bg.fail = new RequestError('quota_exceeded', 'quota');
      await click(fixture, 'OldTown est sur mon téléphone');
      await click(fixture, 'Pas de caméra');
      await click(fixture, 'J’ai un code');
      type(fixture, '#code', PAIR);
      await click(fixture, 'Continuer');
      expect(el.textContent).toContain('Vous avez déjà 8 appareils.');
    });
  });

  describe('E5 : c’est prêt', () => {
    it('l’image pour épingler seulement si l’icône ne l’est pas', async () => {
      const { el, fixture } = setup({ phase: 'ready' });
      await settle(fixture);
      expect(el.textContent).toContain('Cet ordinateur est relié.');
      expect(el.querySelector('app-pin-drawing')).toBeNull();
      vi.stubGlobal('chrome', {
        action: { getUserSettings: async () => ({ isOnToolbar: false }) },
      });
      window.dispatchEvent(new Event('focus'));
      await settle(fixture);
      expect(el.querySelector('app-pin-drawing')).toBeTruthy();
    });

    it('après une invitation, le nom vient de l’annuaire', async () => {
      const me = { user: 'usr_c', name: 'Camille', role: 'member', muted: false, devices: [] };
      const { el, fixture } = setup({
        phase: 'ready',
        device: { ...DEVICE, welcomed: true },
        me: 'usr_c',
        people: [me as never],
      });
      await settle(fixture);
      expect(el.textContent).toContain('Vous y êtes, Camille.');
    });
  });
});
