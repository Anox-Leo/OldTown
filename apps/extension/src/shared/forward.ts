import { type Item, filesOf } from './api';
import { isGone } from './files';

export function forwardOrder(items: readonly Item[]): Item[] {
  const at = (item: Item) => Date.parse(item.createdAt) || 0;
  return [...items].sort(
    (a, b) => at(a) - at(b) || Number(a.msgId > b.msgId) - Number(a.msgId < b.msgId),
  );
}

export function canForward(items: readonly Item[], now: number = Date.now()): boolean {
  return (
    items.length > 0 &&
    items.every((item) =>
      filesOf(item).every((f) => (item.outgoing ? !!f.cached : !isGone(f, item, now))),
    )
  );
}

export function forwardedText(names: readonly string[]): string {
  return names.length === 1
    ? `Transféré à ${names[0]}`
    : `Transféré à ${names.length} conversations`;
}
