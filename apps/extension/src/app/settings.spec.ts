import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import type { Item, PersonView, StateView } from '../shared/api';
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

function render(admin: boolean): HTMLElement {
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
    error: signal<string | undefined>(undefined),
    request: () => Promise.resolve([]),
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
    expect(titles(el)).toEqual(['Mes appareils', 'Services', 'Apparence', 'Ordinateur']);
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
});
