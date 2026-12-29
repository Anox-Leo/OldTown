import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { type Item, type Quote, type StateView, filesOf, parseChannel } from '../shared/api';
import { describe, isMine } from './devices';
import { IconComponent } from './icon';

export const MAX_EXCERPT_CHARS = 200;

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return Array.from(line.slice(0, 2 * MAX_EXCERPT_CHARS))
    .slice(0, MAX_EXCERPT_CHARS)
    .join('');
}

export function excerptOf(item: Item): string {
  const text = item.file ? '' : oneLine(item.body);
  return text || oneLine(describe(filesOf(item))?.text ?? '');
}

export function quotedItem(quote: Quote, items: readonly Item[]): Item | undefined {
  return items.find((i) => i.msgId === quote.msgId);
}

export function quoteText(quote: Quote, items: readonly Item[]): string {
  const original = quotedItem(quote, items);
  return original ? excerptOf(original) : oneLine(quote.excerpt) || 'Message supprimé';
}

export function liveQuote(
  quote: Quote | undefined,
  items: readonly Item[],
  loaded: boolean,
): Quote | undefined {
  return quote && (!loaded || quotedItem(quote, items)) ? quote : undefined;
}

export function quoteAuthor(
  quote: Quote,
  channel: string,
  state: Pick<StateView, 'device' | 'group' | 'people' | 'me'>,
  items: readonly Item[],
): string {
  const original = quotedItem(quote, items);
  const from = original?.from ?? quote.from;
  const here = original ? isMine(original) : from === state.device?.id;
  const member = state.group?.members.find((m) => m.device_id === from);
  const profile = state.people
    .find((p) => p.user === state.me)
    ?.devices.find((d) => d.device_id === from);
  const seen = original ?? items.find((i) => i.from === from);
  const { user } = parseChannel(channel);
  if (user !== undefined) {
    const mine = original ? here : here || member || profile || (seen && isMine(seen));
    if (mine) return 'Vous';
    return state.people.find((p) => p.user === user)?.name ?? 'Personne inconnue';
  }
  if (here) return 'Vous';
  const lastName = seen?.fromName === from ? undefined : seen?.fromName;
  return member?.name ?? profile?.name ?? lastName ?? 'Appareil retiré';
}

@Component({
  selector: 'app-quote',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(click)': '$event.stopPropagation()',
    '(keydown.enter)': '$event.stopPropagation()',
  },
  template: `
    @if (linked()) {
      <button type="button" class="quote" title="Voir le message cité" (click)="jump.emit()">
        <span class="author">{{ author() }}</span>
        <span class="excerpt">{{ text() }}</span>
      </button>
    } @else {
      <blockquote class="quote" title="">
        <span class="author">{{ author() }}</span>
        <span class="excerpt">{{ text() }}</span>
      </blockquote>
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
      cursor: default;
    }
    .quote {
      display: block;
      width: 100%;
      margin: 0;
      padding: 6px 9px;
      border: none;
      border-radius: var(--radius-control);
      background: color-mix(in srgb, var(--fg) 8%, transparent);
      color: var(--fg);
      font-size: var(--text-small);
      line-height: 1.35;
      text-align: left;
    }
    button.quote:hover {
      background-color: color-mix(in srgb, var(--fg) 14%, transparent);
    }
    .author {
      display: block;
      overflow: hidden;
      font-weight: 600;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .excerpt {
      display: -webkit-box;
      overflow: hidden;
      overflow-wrap: anywhere;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }
  `,
})
export class QuoteComponent {
  readonly author = input.required<string>();
  readonly text = input.required<string>();
  readonly linked = input(false);
  readonly jump = output();
}

@Component({
  selector: 'app-reply-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  host: { role: 'group', 'aria-label': 'Message cité' },
  template: `
    <div class="quoted">
      <span class="author">{{ author() }}</span>
      <span class="excerpt">{{ text() }}</span>
    </div>
    <button
      type="button"
      title="Annuler la réponse"
      aria-label="Annuler la réponse"
      (click)="cancel.emit()"
    >
      <app-icon name="x" [size]="16" />
    </button>
  `,
  styles: `
    :host {
      display: flex;
      align-items: flex-start;
      gap: 4px;
      min-width: 0;
      padding: 4px 4px 4px 12px;
      border-radius: var(--radius-control);
      background: var(--grouped);
      font-size: var(--text-small);
      line-height: 1.35;
    }
    .quoted {
      flex: 1;
      min-width: 0;
      padding: 4px 0;
    }
    .author {
      display: block;
      overflow: hidden;
      font-weight: 600;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .excerpt {
      display: -webkit-box;
      overflow: hidden;
      overflow-wrap: anywhere;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }
    button {
      display: inline-flex;
      flex: none;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
      padding: 0;
      border: none;
      background: none;
      color: var(--muted);
    }
    button:hover {
      color: var(--fg);
    }
  `,
})
export class ReplyBarComponent {
  readonly author = input.required<string>();
  readonly text = input.required<string>();
  // eslint-disable-next-line @angular-eslint/no-output-native
  readonly cancel = output();
}
