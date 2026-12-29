import cases from '../../../shared/user-error-cases.json';
import {
  CLIENT_KINDS,
  CORE_KINDS,
  type ErrorContext,
  type ErrorKind,
  type ErrorPlace,
  type UserError,
  actionLabel,
  kindOf,
  userError,
} from '../shared/user-error';

interface Case {
  ref: string;
  kind: ErrorKind;
  context: ErrorContext;
  detail?: string;
  expect: UserError;
}

const ALL: Case[] = cases.cases as Case[];

const PLACES: ErrorPlace[] = [
  'send',
  'send_file',
  'download',
  'auto_download',
  'share_sheet',
  'attach',
  'join',
  'invite',
  'sponsor',
  'pairing_code',
  'pair_offer',
  'grant',
  'connection',
  'start',
  'setting',
  'device',
  'remove_device',
  'admin',
  'copy',
  'open_file',
  'receive',
  'photo',
  'delete',
];

const TECHNICAL = /relais|clé|roster|annuaire|tailscale|url|wss:|dev_|usr_|\(|\)/i;

describe('userError : cas communs avec Android', () => {
  for (const c of ALL) {
    it(`${c.ref} : ${c.kind} pendant ${c.context.place}`, () => {
      expect(userError(c.kind, c.context, c.detail)).toEqual(c.expect);
    });
  }

  it('chaque sorte a au moins un cas', () => {
    const covered = new Set(ALL.map((c) => c.kind));
    expect([...CORE_KINDS, ...CLIENT_KINDS].filter((k) => !covered.has(k))).toEqual([]);
  });
});

describe('userError : règles générales', () => {
  const kinds: ErrorKind[] = [...CORE_KINDS, ...CLIENT_KINDS];

  it('un non-admin ne voit ni détail ni terme technique', () => {
    for (const kind of kinds) {
      for (const place of PLACES) {
        const shown = userError(kind, { place, admin: false, name: 'Bob' }, 'connexion à wss://x');
        expect(shown.detail).toBeUndefined();
        expect(shown.text ?? '').not.toMatch(TECHNICAL);
      }
    }
  });

  it("l'admin garde le détail technique", () => {
    const shown = userError('quota', { place: 'send', admin: true }, 'quota atteint : 1000');
    expect(shown.detail).toBe('quota atteint : 1000');
  });

  it('rien à montrer veut dire aucun composant', () => {
    for (const kind of kinds) {
      for (const place of PLACES) {
        const shown = userError(kind, { place, admin: false });
        if (shown.display === 'none') expect(shown.text).toBeUndefined();
        if (shown.text === undefined && shown.actions.length === 0) {
          expect(shown.display).toBe('none');
        }
      }
    }
  });

  it("une bannière ou un état sur l'objet qui reste offre une action ou disparaît avec sa cause", () => {
    const lasting = userError('device_revoked', { place: 'send', admin: false });
    expect(lasting.display).toBe('banner');
    expect(lasting.actions).toEqual(['reinstall']);
  });
});

describe('kindOf et actionLabel', () => {
  it("lit la sorte d'une erreur du WebAssembly", () => {
    const e = Object.assign(new Error('appairage : code invalide'), { kind: 'bad_code' });
    expect(kindOf(e)).toBe('bad_code');
  });

  it('une erreur sans sorte connue est interne', () => {
    expect(kindOf(new Error('x'))).toBe('internal');
    expect(kindOf(Object.assign(new Error('x'), { kind: 'demain' }))).toBe('internal');
    expect(kindOf('texte')).toBe('internal');
  });

  it('donne le libellé des boutons', () => {
    expect(actionLabel('retry')).toBe('Réessayer');
    expect(actionLabel('reinstall')).toBe('Le réinstaller');
    expect(actionLabel('rescan')).toBe('Scanner à nouveau');
    expect(actionLabel('ask_invite')).toBe('En demander une autre');
  });
});
