import type { Item, Quote, Quoted } from './api';

export interface DeletedBy {
  fromUser?: string | undefined;
  fromService?: boolean | undefined;
}

function isMyDevice(by: DeletedBy): boolean {
  return by.fromUser === undefined && !by.fromService;
}

export function mayDelete(item: Item, by: DeletedBy): boolean {
  if (isMyDevice(by)) return true;
  return by.fromUser !== undefined && !item.outgoing && item.fromUser === by.fromUser;
}

export function deletedIds(
  ids: readonly string[],
  items: readonly Item[],
  by: DeletedBy,
): Set<string> {
  const known = new Map(items.map((i) => [i.msgId, i]));
  return new Set(
    ids.filter((id) => {
      const item = known.get(id);
      return item ? mayDelete(item, by) : isMyDevice(by);
    }),
  );
}

export function unquoted(quote: Quote, gone: ReadonlySet<string>): Quote;
export function unquoted(quote: Quote | undefined, gone: ReadonlySet<string>): Quote | undefined;
export function unquoted(quote: Quote | undefined, gone: ReadonlySet<string>): Quote | undefined {
  return quote?.excerpt && gone.has(quote.msgId) ? { ...quote, excerpt: '' } : quote;
}

export function disowned(quote: Quote, { ids, from }: Quoted): Quote {
  const theirs = ids.includes(quote.msgId) && from.includes(quote.from);
  return quote.excerpt && theirs ? { ...quote, excerpt: '' } : quote;
}

function requoted(items: readonly Item[], change: (quote: Quote) => Quote): Item[] {
  return items.map((i) => {
    const reply = i.reply && change(i.reply);
    return reply && reply !== i.reply ? { ...i, reply } : i;
  });
}

export function withoutMessages(items: readonly Item[], gone: ReadonlySet<string>): Item[] {
  const left = items.filter((i) => !gone.has(i.msgId));
  return requoted(left, (quote) => unquoted(quote, gone));
}

export function withoutExcerpts(items: readonly Item[], quoted: Quoted): Item[] {
  return requoted(items, (quote) => disowned(quote, quoted));
}

export function sameSender(a: Item, b: Item): boolean {
  return (
    !a.outgoing === !b.outgoing &&
    a.from === b.from &&
    a.fromUser === b.fromUser &&
    !a.fromService === !b.fromService
  );
}
