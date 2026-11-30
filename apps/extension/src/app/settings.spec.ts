import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import type { Item, PersonView, PhotosView, Request, StateView } from '../shared/api';
import { BackgroundService } from './background.service';
import { SettingsComponent } from './settings';

const people: PersonView[] = [
  {
    user: 'usr_me',
    name: 'Moi',
    role: 'member',
    muted: false,
    devices: [
      {
        device_id: 'dev_me',
        name: 'MacBook',
        kind: 'laptop',
        reachable: true,
        default: false,
        up_to_date: true,
        online: true,
      },
      {
        device_id: 'dev_tel',
        name: 'Pixel 8',
        kind: 'phone',
        reachable: true,
        default: true,
        up_to_date: true,
        online: true,
      },
    ],
  },
  { user: 'usr_svc', name: 'Codes', role: 'service', muted: false, devices: [] },
];

const sent: Request[] = [];

function render(admin: boolean, photos: PhotosView = { people: {} }): HTMLElement {
  const state: StateView = {
    version: '1.2.0',
    phase: 'ready',
    device: { id: 'dev_me', name: 'MacBook', serverUrl: 'wss://relais' },
    connection: 'online',
    recipient: '',
    pendingSends: 0,
    transfers: [],
    relayAccess: true,
    people,
    me: 'usr_me',
    admin,
    alerts: [],
    lostItems: 0,
    opened: {},
  };
  const bg = {
    state: signal<StateView | undefined>(state),
    items: signal<Item[]>([]),
    longOutage: signal(false),
    photos: signal(photos),
    request: (req: Request) => {
      sent.push(req);
      return Promise.resolve([]);
    },
    run: () => Promise.resolve(undefined),
    refreshHistory: () => Promise.resolve(),
  };
  TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
  const fixture = TestBed.createComponent(SettingsComponent);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const titles = (el: HTMLElement) =>
  [...el.querySelectorAll('h2.label')].map((h) => h.textContent?.trim());

describe('réglages (H2)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('non-admin : une liste d’appareils, sans relais, version ni codes', () => {
    const el = render(false);
    expect(titles(el)).toEqual([
      'Ma photo',
      'Mes appareils',
      'Services',
      'Apparence',
      'Ordinateur',
    ]);
    expect(el.querySelector('#url')).toBeNull();
    expect(el.textContent).not.toContain('Version');
    expect(el.textContent).not.toContain('Codes à usage unique');
    expect(el.textContent).not.toContain('dev_me');
    expect(el.querySelectorAll('app-my-devices .dev').length).toBe(2);
    expect(el.querySelector('[aria-label="Retirer MacBook"]')).toBeNull();
    expect(el.querySelector('[aria-label="Retirer Pixel 8"]')).toBeTruthy();
  });

  it('admin : en plus, cet appareil, l’URL du relais et l’administration', () => {
    const el = render(true);
    expect(titles(el)).toEqual([
      'Ma photo',
      'Mes appareils',
      'Services',
      'Apparence',
      'Ordinateur',
      'Cet appareil',
      'Administration',
    ]);
    expect(el.querySelector('#url')).toBeTruthy();
    expect(el.textContent).toContain('Version 1.2.0');
  });

  it('ma photo : la lettre sans photo, la photo et « Retirer » avec', async () => {
    const without = render(false);
    expect(without.querySelector('app-avatar img')).toBeNull();
    expect(without.querySelector('app-avatar')?.textContent?.trim()).toBe('M');
    expect(without.querySelector('.pick')?.textContent?.trim()).toBe('Choisir');
    expect(without.querySelector('[aria-label="Retirer la photo"]')).toBeNull();
    TestBed.resetTestingModule();

    const el = render(false, { mine: 'UklGRg==', people: {} });
    expect(el.querySelector('app-avatar img')?.getAttribute('src')).toBe(
      'data:image/webp;base64,UklGRg==',
    );
    expect(el.querySelector('.pick')?.textContent?.trim()).toBe('Changer');
    sent.length = 0;
    el.querySelector<HTMLButtonElement>('[aria-label="Retirer la photo"]')?.click();
    await Promise.resolve();
    expect(sent).toEqual([{ type: 'set-photo' }]);
  });
});
