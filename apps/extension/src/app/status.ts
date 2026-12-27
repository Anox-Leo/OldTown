import { platform } from '../platform';
import type { StateView } from '../shared/api';

export interface Status {
  text: string;
  tone: 'ok' | 'warning' | 'danger' | 'muted';
}

export function connectionStatus(state: StateView, longOutage = false): Status {
  if (state.phase === 'unconfigured') return { text: 'Pas encore relié', tone: 'muted' };
  const waitingSponsor = state.phase === 'pairing';
  switch (state.connection) {
    case 'online':
      return waitingSponsor
        ? { text: 'En attente de l’autre appareil', tone: 'warning' }
        : { text: 'Connecté', tone: 'ok' };
    case 'connecting':
      return { text: 'Connexion…', tone: 'muted' };
    case 'auth_failed':
      return waitingSponsor
        ? { text: 'En attente du téléphone', tone: 'muted' }
        : { text: 'Accès refusé', tone: 'danger' };
    case 'offline':
      return longOutage
        ? { text: 'Hors ligne', tone: 'danger' }
        : { text: 'Connexion…', tone: 'muted' };
  }
}

export function suggestedName(platform: string, browser = 'Chrome'): string {
  const p = platform.toLowerCase();
  if (p.includes('mac')) return `${browser} Mac`;
  if (p.includes('win')) return `${browser} Windows`;
  if (p.includes('linux') || p.includes('x11')) return `${browser} Linux`;
  if (p.includes('cros')) return 'Chromebook';
  return browser;
}

export function deviceName(): string {
  return suggestedName(navigator.platform, platform.browserName());
}

export function shortTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}
