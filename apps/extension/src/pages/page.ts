import type { Reply, Request } from '../shared/api';
import { OtFailure } from '../shared/failure';

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export async function request<T>(req: Request): Promise<T> {
  const reply = (await chrome.runtime.sendMessage(req)) as Reply<T> | undefined;
  if (!reply) throw new OtFailure('unavailable', 'le service worker ne répond pas');
  if (!reply.ok) throw new OtFailure(reply.kind ?? 'internal', reply.error);
  return reply.value;
}
