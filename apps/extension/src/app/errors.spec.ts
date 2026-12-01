import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { BRIEF_MS, type ErrorAction, userError } from '../shared/user-error';
import { BriefComponent, BriefMessages, ErrorBannerComponent, ErrorStateComponent } from './errors';

function mount<T>(component: Type<T>, error: ReturnType<typeof userError>) {
  const fixture = TestBed.createComponent(component);
  fixture.componentRef.setInput('error', error);
  fixture.detectChanges();
  return fixture;
}

const buttons = (el: HTMLElement) =>
  [...el.querySelectorAll('button')]
    .filter((b) => b.getAttribute('aria-label') !== 'Fermer')
    .map((b) => b.textContent?.trim());

const closeButton = (el: HTMLElement) =>
  el.querySelector<HTMLButtonElement>('button[aria-label="Fermer"]');

describe('bannière', () => {
  it('une phrase et le bouton qui fait le geste', () => {
    const fixture = mount(
      ErrorBannerComponent,
      userError('device_revoked', { place: 'connection', admin: false, device: 'computer' }),
    );
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain("Cet ordinateur n'a plus accès à OldTown.");
    expect(buttons(el)).toEqual(['Le réinstaller']);
    const acted: ErrorAction[] = [];
    fixture.componentInstance.act.subscribe((a) => acted.push(a));
    el.querySelector('button')?.click();
    expect(acted).toEqual(['reinstall']);
  });

  it("l'admin a un « Détails » qui déplie le texte technique", () => {
    const fixture = mount(
      ErrorBannerComponent,
      userError(
        'offline',
        { place: 'connection', admin: true, longOutage: true },
        'connexion : délai dépassé',
      ),
    );
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('pre')).toBeNull();
    const details = [...el.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Détails',
    );
    details?.click();
    fixture.detectChanges();
    expect(el.querySelector('pre')?.textContent).toBe('connexion : délai dépassé');
  });
});

describe("état d'un objet", () => {
  it('« Envoi interrompu » avec Réessayer et Annuler', () => {
    const fixture = mount(
      ErrorStateComponent,
      userError('interrupted', { place: 'send_file', admin: false }),
    );
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Envoi interrompu');
    expect(buttons(el)).toEqual(['Réessayer', 'Annuler']);
    expect(el.textContent).not.toContain('Détails');
  });

  it('« En attente » et « Fichier expiré » en ton discret', () => {
    const waiting = mount(
      ErrorStateComponent,
      userError('offline', { place: 'send', admin: false }),
    );
    expect(waiting.nativeElement.querySelector('.msg.quiet')?.textContent).toBe('En attente');
    const expired = mount(
      ErrorStateComponent,
      userError('file_expired', { place: 'download', admin: false }),
    );
    expect(expired.nativeElement.querySelector('.msg.quiet')?.textContent).toBe('Fichier expiré');
  });

  it('une action à relancer reste en évidence', () => {
    const fixture = mount(
      ErrorStateComponent,
      userError('interrupted', { place: 'download', admin: false }),
    );
    expect(fixture.nativeElement.querySelector('.msg.quiet')).toBeNull();
  });
});

describe('toute erreur se ferme', () => {
  it('sans « Annuler » ni « OK », un × masque l’erreur et prévient', () => {
    const fixture = mount(
      ErrorStateComponent,
      userError(
        'file_expired',
        { place: 'download', admin: true },
        "fichier expiré : il n'est plus sur le relais",
      ),
    );
    const el: HTMLElement = fixture.nativeElement;
    let closed = 0;
    fixture.componentInstance.closed.subscribe(() => closed++);
    closeButton(el)?.click();
    fixture.detectChanges();
    expect(closed).toBe(1);
    expect(el.classList).toContain('hidden');
  });

  it('un état qui n’est pas une erreur peut refuser le ×', () => {
    const fixture = mount(
      ErrorStateComponent,
      userError('file_expired', { place: 'download', admin: false }),
    );
    fixture.componentRef.setInput('closable', false);
    fixture.detectChanges();
    expect(closeButton(fixture.nativeElement)).toBeNull();
  });

  it('avec « Annuler », pas de ×', () => {
    const fixture = mount(
      ErrorStateComponent,
      userError('interrupted', { place: 'send_file', admin: false }),
    );
    expect(closeButton(fixture.nativeElement)).toBeNull();
  });

  it('une bannière se ferme aussi, et revient pour une autre erreur', () => {
    const fixture = mount(
      ErrorBannerComponent,
      userError('offline', { place: 'connection', admin: false, longOutage: true }),
    );
    const el: HTMLElement = fixture.nativeElement;
    closeButton(el)?.click();
    fixture.detectChanges();
    expect(el.classList).toContain('hidden');
    fixture.componentRef.setInput(
      'error',
      userError('device_revoked', { place: 'connection', admin: false, device: 'computer' }),
    );
    fixture.detectChanges();
    expect(el.classList).not.toContain('hidden');
  });

  it('un message bref se ferme', () => {
    const fixture = TestBed.createComponent(BriefComponent);
    const briefs = TestBed.inject(BriefMessages);
    briefs.show(userError('copy_failed', { place: 'copy', admin: false }));
    fixture.detectChanges();
    closeButton(fixture.nativeElement)?.click();
    expect(briefs.current()).toBeUndefined();
  });
});

describe('message bref', () => {
  afterEach(() => vi.useRealTimers());

  it("s'efface seul après 4 s", () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(BriefComponent);
    const briefs = TestBed.inject(BriefMessages);
    briefs.show(userError('copy_failed', { place: 'copy', admin: false }));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Copie impossible.');
    vi.advanceTimersByTime(BRIEF_MS - 1);
    expect(briefs.current()).toBeDefined();
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(briefs.current()).toBeUndefined();
    expect(fixture.nativeElement.textContent).not.toContain('Copie impossible.');
  });

  it("n'affiche rien quand la règle ne montre rien", () => {
    const briefs = TestBed.inject(BriefMessages);
    briefs.show(userError('storage', { place: 'receive', admin: false }));
    expect(briefs.current()).toBeUndefined();
  });

  it("son bouton fait l'action puis le ferme", () => {
    const briefs = TestBed.inject(BriefMessages);
    const acted: ErrorAction[] = [];
    briefs.show(userError('no_app', { place: 'open_file', admin: false }), (a) => acted.push(a));
    briefs.act('share');
    expect(acted).toEqual(['share']);
    expect(briefs.current()).toBeUndefined();
  });
});
