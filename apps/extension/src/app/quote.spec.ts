import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import type { FileView, Item, PersonDeviceView, Quote } from '../shared/api';
import {
  QuoteComponent,
  ReplyBarComponent,
  excerptOf,
  liveQuote,
  quoteAuthor,
  quoteText,
  quotedItem,
} from './quote';

const item = (over: Partial<Item> = {}): Item => ({
  msgId: 'm1',
  from: 'dev_tel',
  fromName: 'Téléphone',
  createdAt: '2026-12-29T10:00:00Z',
  kind: 'text',
  body: '',
  ...over,
});

const file = (name: string, mime: string): FileView => ({ blobId: name, name, mime, size: 9 });
const photo = (name: string) => file(name, 'image/jpeg');
const post = (files: FileView[], body = '') => item({ kind: 'post', files, body });

const quote = (over: Partial<Quote> = {}): Quote => ({
  msgId: 'm1',
  from: 'dev_tel',
  excerpt: 'On part à 8 h ?',
  ...over,
});

describe('extrait d’un message', () => {
  it('un texte de plusieurs lignes tient sur une seule', () => {
    expect(excerptOf(item({ body: '  On part\n\n à\t8 h ?\r\n' }))).toBe('On part à 8 h ?');
    expect(excerptOf(item({ kind: 'link', body: 'https://exemple.net' }))).toBe(
      'https://exemple.net',
    );
  });

  it('mêmes textes que ReplyTest', () => {
    const lines = '  On part\nà 8 h ?\n\n\tOu à 9 h  ';
    expect(excerptOf(item({ body: lines }))).toBe('On part à 8 h ? Ou à 9 h');
    expect(excerptOf(item({ body: '🎉'.repeat(201) }))).toBe('🎉'.repeat(200));
    const two = [photo('IMG_1.jpg'), photo('IMG_2.jpg')];
    expect(excerptOf(post(two, 'Samedi\nau lac'))).toBe('Samedi au lac');
  });

  it('un texte vide donne un extrait vide', () => {
    expect(excerptOf(item())).toBe('');
    expect(excerptOf(item({ body: ' \n ' }))).toBe('');
  });

  it('200 caractères au plus, sans couper un emoji en deux', () => {
    expect(excerptOf(item({ body: 'é'.repeat(200) }))).toBe('é'.repeat(200));
    expect(excerptOf(item({ body: 'é'.repeat(201) }))).toBe('é'.repeat(200));
    expect(excerptOf(item({ body: `${'a'.repeat(199)}😀b` }))).toBe(`${'a'.repeat(199)}😀`);
    expect(excerptOf(item({ body: `${'a'.repeat(200)}😀` }))).toBe('a'.repeat(200));
    expect(excerptOf(item({ body: `a${'😀'.repeat(300)}` }))).toBe(`a${'😀'.repeat(199)}`);
  });

  it('sans texte, ce que contient l’envoi', () => {
    expect(excerptOf(post([photo('a.jpg')]))).toBe('Photo');
    expect(excerptOf(post([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')]))).toBe('3 photos');
    expect(excerptOf(post([file('plan.pdf', 'application/pdf')]))).toBe('plan.pdf');
    expect(excerptOf(post([photo('a.jpg'), file('plan.pdf', 'application/pdf')]))).toBe(
      '2 fichiers',
    );
  });

  it('le texte d’un envoi passe avant ses fichiers', () => {
    expect(excerptOf(post([photo('a.jpg')], 'Le toit'))).toBe('Le toit');
    expect(excerptOf(post([photo('a.jpg')], '  '))).toBe('Photo');
  });

  it('un fichier seul d’avant les envois groupés : le corps est son nom', () => {
    const alone = (f: FileView) => excerptOf(item({ kind: 'file', body: f.name, file: f }));
    expect(alone(photo('IMG_1.jpg'))).toBe('Photo');
    expect(alone(file('plan.pdf', 'application/pdf'))).toBe('plan.pdf');
    expect(alone(file(`${'n'.repeat(250)}.pdf`, 'application/pdf'))).toBe('n'.repeat(200));
  });
});

describe('texte d’une citation', () => {
  it('l’original présent l’emporte sur l’extrait reçu', () => {
    const items = [item({ msgId: 'm0', body: 'autre' }), item({ body: 'On part à 9 h ?' })];
    expect(quoteText(quote(), items)).toBe('On part à 9 h ?');
    expect(quotedItem(quote(), items)).toBe(items[1]);
  });

  it('original disparu : l’extrait', () => {
    expect(quoteText(quote(), [item({ msgId: 'm0', body: 'autre' })])).toBe('On part à 8 h ?');
    expect(quotedItem(quote(), [])).toBeUndefined();
  });

  it('original disparu et extrait vide : message supprimé', () => {
    expect(quoteText(quote({ excerpt: '' }), [])).toBe('Message supprimé');
    expect(quoteText(quote({ excerpt: ' \n ' }), [])).toBe('Message supprimé');
  });

  it('un extrait reçu trop long ou sur plusieurs lignes est ramené aux mêmes bornes', () => {
    expect(quoteText(quote({ excerpt: `un\n${'😀'.repeat(500)}` }), [])).toBe(
      `un ${'😀'.repeat(197)}`,
    );
  });
});

describe('réponse en cours d’écriture', () => {
  it('elle tombe avec son original, une fois l’historique lu', () => {
    const items = [item()];
    expect(liveQuote(quote(), items, true)).toEqual(quote());
    expect(liveQuote(quote(), [item({ msgId: 'm2' })], true)).toBeUndefined();
    expect(liveQuote(quote(), [], false)).toEqual(quote());
    expect(liveQuote(undefined, items, true)).toBeUndefined();
  });
});

describe('auteur d’une citation', () => {
  const profile = (device_id: string, name: string): PersonDeviceView => ({
    device_id,
    name,
    reachable: true,
    default: false,
    up_to_date: true,
    online: true,
  });
  const member = (device_id: string, name: string) => ({
    device_id,
    name,
    sign_fingerprint: '',
    exchange_fingerprint: '',
    added_epoch: 1,
  });
  const state = {
    device: { id: 'dev_ici', name: 'Navigateur', serverUrl: '' },
    group: {
      epoch: 1,
      key_fingerprint: '',
      roster_version: 1,
      members: [member('dev_ici', 'Navigateur'), member('dev_tel', 'Téléphone')],
    },
    me: 'u-alice',
    people: [
      {
        user: 'u-alice',
        name: 'Alice',
        role: 'admin' as const,
        muted: false,
        devices: [profile('dev_ici', 'Navigateur'), profile('dev_portable', 'Portable')],
      },
      {
        user: 'u-bob',
        name: 'Bob',
        role: 'member' as const,
        muted: false,
        devices: [profile('dev_bob', 'Téléphone de Bob')],
      },
    ],
  };
  const author = (from: string, channel: string, items: Item[] = []) =>
    quoteAuthor(quote({ from }), channel, state, items);

  it('avec une personne : « Vous » pour chacun de mes appareils, sinon son prénom', () => {
    for (const mine of ['dev_ici', 'dev_tel', 'dev_portable'])
      expect(author(mine, 'user:u-bob')).toBe('Vous');
    expect(author('dev_bob', 'user:u-bob')).toBe('Bob');
    expect(author('dev_bob', 'user:u-bob/dev_bob')).toBe('Bob');
  });

  it('avec une personne : un appareil inconnu est le sien, sauf s’il a écrit pour moi', () => {
    expect(author('dev_vieux', 'user:u-bob')).toBe('Bob');
    const sent = item({ msgId: 'm0', from: 'dev_vieux', toUser: 'u-bob' });
    expect(author('dev_vieux', 'user:u-bob', [sent])).toBe('Vous');
    const received = item({ msgId: 'm0', from: 'dev_vieux', fromUser: 'u-bob' });
    expect(author('dev_vieux', 'user:u-bob', [received])).toBe('Bob');
    expect(author('dev_vieux', 'user:u-partie')).toBe('Personne inconnue');
  });

  it('avec un appareil : « Vous » pour celui-ci seulement, sinon son nom', () => {
    expect(author('dev_ici', 'dev_tel')).toBe('Vous');
    expect(author('dev_tel', 'dev_tel')).toBe('Téléphone');
    expect(author('dev_portable', 'dev_portable')).toBe('Portable');
  });

  it('avec un appareil retiré : son dernier nom connu, jamais son identifiant', () => {
    const named = item({ msgId: 'm0', from: 'dev_vieux', fromName: 'Vieux téléphone' });
    expect(author('dev_vieux', 'dev_vieux', [named])).toBe('Vieux téléphone');
    expect(author('dev_vieux', 'dev_vieux')).toBe('Appareil retiré');
    const unnamed = item({ msgId: 'm0', from: 'dev_vieux', fromName: 'dev_vieux' });
    expect(author('dev_vieux', 'dev_vieux', [unnamed])).toBe('Appareil retiré');
  });

  it('l’original présent dit qui l’a écrit, quoi qu’annonce la réponse', () => {
    const original = item({ from: 'dev_bob', fromUser: 'u-bob', body: 'Je paie' });
    expect(author('dev_ici', 'user:u-bob', [original])).toBe('Bob');
    const mine = item({ from: 'dev_vieux', outgoing: true, toUser: 'u-bob' });
    expect(author('dev_bob', 'user:u-bob', [mine])).toBe('Vous');
  });

  it('entre mes appareils, l’original présent dit aussi s’il est de moi', () => {
    const mine = item({ from: 'dev_vieux', fromName: 'Vieux navigateur', outgoing: true });
    expect(author('dev_tel', 'dev_tel', [mine])).toBe('Vous');
    const theirs = item({ from: 'dev_tel', to: ['dev_ici'] });
    expect(author('dev_ici', 'dev_tel', [theirs])).toBe('Téléphone');
  });
});

@Component({
  imports: [QuoteComponent, ReplyBarComponent],
  template: `
    <div class="bubble" tabindex="0" (click)="opened()" (keydown.enter)="opened()">
      <app-quote [author]="author()" [text]="text()" [linked]="linked()" (jump)="jumped()" />
    </div>
    <app-reply-bar [author]="author()" [text]="text()" (cancel)="cancelled()" />
  `,
})
class HostComponent {
  readonly author = signal('Bob');
  readonly text = signal('On part à 8 h ?');
  readonly linked = signal(true);
  readonly opened = vi.fn();
  readonly jumped = vi.fn();
  readonly cancelled = vi.fn();
}

describe('composants des citations', () => {
  const setup = (linked = true) => {
    const fixture = TestBed.createComponent(HostComponent);
    const host = fixture.componentInstance;
    host.linked.set(linked);
    fixture.detectChanges();
    const find = (selector: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(selector);
    return { fixture, host, find };
  };
  const enter = () => new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });

  it('une citation liée est un bouton qui mène au message, sans ouvrir la bulle', () => {
    const { host, find } = setup();
    const button = find('app-quote button');
    expect(button?.textContent).toContain('Bob');
    expect(button?.textContent).toContain('On part à 8 h ?');
    expect(button?.title).toBe('Voir le message cité');
    button?.dispatchEvent(enter());
    button?.click();
    expect(host.jumped).toHaveBeenCalledOnce();
    expect(host.opened).not.toHaveBeenCalled();
  });

  it('sans original, la citation n’a ni bouton, ni rôle, ni arrêt au clavier, ni action', () => {
    const { host, find } = setup(false);
    const shown = find('app-quote .quote');
    expect(shown?.textContent).toContain('On part à 8 h ?');
    expect(find('app-quote button, app-quote [role], app-quote [tabindex]')).toBeNull();
    shown?.click();
    expect(host.jumped).not.toHaveBeenCalled();
    expect(host.opened).not.toHaveBeenCalled();
  });

  it('un auteur ou un extrait hostile reste du texte', () => {
    const { fixture, host, find } = setup();
    const hostile = '<img src=x onerror=alert(1)>';
    host.author.set(hostile);
    host.text.set(hostile);
    for (const linked of [true, false]) {
      host.linked.set(linked);
      fixture.detectChanges();
      expect(find('img')).toBeNull();
      for (const place of ['app-quote', 'app-reply-bar'])
        for (const part of ['.author', '.excerpt'])
          expect(find(`${place} ${part}`)?.textContent).toBe(hostile);
    }
  });

  it('la barre de réponse montre le message cité et s’annule par un bouton nommé', () => {
    const { host, find } = setup();
    const bar = find('app-reply-bar');
    expect(bar?.getAttribute('role')).toBe('group');
    expect(bar?.getAttribute('aria-label')).toBe('Message cité');
    expect(bar?.textContent).toContain('Bob');
    expect(bar?.textContent).toContain('On part à 8 h ?');
    const cancel = find('app-reply-bar button');
    expect(cancel?.getAttribute('aria-label')).toBe('Annuler la réponse');
    cancel?.click();
    expect(host.cancelled).toHaveBeenCalledOnce();
  });
});
