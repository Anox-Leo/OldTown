import type { StateView } from './api';

export const DESCRIPTION =
  'Envoyer des messages privés facilement entre vos appareils et vos proches. ' +
  'Les messages sont cryptés jusqu’au destinataire.';

export const ASK_INVITE = "Bonjour, j'ai installé OldTown. Peux-tu m'envoyer une invitation ?";
export const ASK_ANOTHER_INVITE =
  "Mon invitation OldTown ne marche plus. Peux-tu m'en envoyer une autre ?";

export const INVITE_LIFE_MS = 48 * 60 * 60 * 1000;
export const PAIR_LINK = 'oldtown://pair?';

const MAX_NAME_CHARS = 64;
const NAME_ATTEMPTS = 4;

export function relayAddress(text: string): string {
  const typed = text.trim().replace(/\/+$/, '');
  if (typed === '' || /^wss?:\/\//i.test(typed)) return typed;
  const web = /^http(s?):\/\/(.*)$/i.exec(typed);
  if (web) return `ws${(web[1] ?? '').toLowerCase()}://${web[2] ?? ''}`;
  return typed.includes('://') ? typed : `wss://${typed}`;
}

export function nameAttempts(name: string): string[] {
  const base = name.trim();
  const attempts = [base];
  for (let n = 2; n <= NAME_ATTEMPTS; n++) {
    const suffix = ` ${n}`;
    const kept = [...base].slice(0, MAX_NAME_CHARS - suffix.length).join('');
    attempts.push(`${kept.trimEnd()}${suffix}`);
  }
  return attempts;
}

export function opensWelcome(reason: string, phase: StateView['phase']): boolean {
  return reason === 'install' && phase === 'unconfigured';
}

export function inviteOver(since: number | undefined, now: number): boolean {
  return since !== undefined && now - since >= INVITE_LIFE_MS;
}

export function hasAddress(code: string): boolean {
  return code.trim().startsWith(PAIR_LINK);
}
