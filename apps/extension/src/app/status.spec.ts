import type { StateView } from '../shared/api';
import { connectionStatus, shortTime, suggestedName } from './status';

function state(over: Partial<StateView>): StateView {
  return {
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
    ...over,
  };
}

describe('connectionStatus', () => {
  it('connecté', () => {
    expect(connectionStatus(state({}))).toEqual({ text: 'Connecté', tone: 'ok' });
  });

  it('hors ligne seulement après une longue coupure, sans Tailscale', () => {
    expect(connectionStatus(state({ connection: 'offline' }))).toEqual({
      text: 'Connexion…',
      tone: 'muted',
    });
    expect(connectionStatus(state({ connection: 'offline' }), true)).toEqual({
      text: 'Hors ligne',
      tone: 'danger',
    });
  });

  it('refus du relais pendant un QR inversé : on attend le téléphone, ton neutre', () => {
    expect(connectionStatus(state({ phase: 'pairing', connection: 'auth_failed' }))).toEqual({
      text: 'En attente du téléphone',
      tone: 'muted',
    });
    expect(connectionStatus(state({ connection: 'auth_failed' })).tone).toBe('danger');
  });
});

describe('suggestedName', () => {
  it('d’après la plateforme', () => {
    expect(suggestedName('MacIntel')).toBe('Chrome Mac');
    expect(suggestedName('Win32')).toBe('Chrome Windows');
    expect(suggestedName('Linux x86_64')).toBe('Chrome Linux');
    expect(suggestedName('')).toBe('Chrome');
    expect(suggestedName('MacIntel', 'Brave')).toBe('Brave Mac');
    expect(suggestedName('Win32', 'Firefox')).toBe('Firefox Windows');
  });
});

describe('shortTime', () => {
  it('heure le jour même, date sinon', () => {
    const now = new Date('2026-10-12T15:00:00');
    expect(shortTime(new Date('2026-10-12T09:05:00').toISOString(), now)).toBe('09:05');
    expect(shortTime(new Date('2026-10-01T09:05:00').toISOString(), now)).toMatch(/1 oct/);
  });
});
