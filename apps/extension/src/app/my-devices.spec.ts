import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import type { PersonDeviceView, Request, StateView } from '../shared/api';
import { type ErrorKind, userError } from '../shared/user-error';
import { BackgroundService } from './background.service';
import { type DeviceEdit, categoryOf, deviceEdit, saveEdit } from './devices';
import { MyDevicesComponent } from './my-devices';

const device = (
  id: string,
  name: string,
  kind: PersonDeviceView['kind'],
  over: Partial<PersonDeviceView> = {},
): PersonDeviceView => ({
  device_id: id,
  name,
  kind,
  reachable: true,
  default: false,
  up_to_date: true,
  online: true,
  ...over,
});

const tablet = device('dev_tab', 'Tablette', 'tablet');

describe('corriger un appareil (mêmes cas que MyDevicesTest)', () => {
  it('n’envoie que ce qui a changé', () => {
    expect(deviceEdit(tablet, 'Tablette', 'tablet')).toBeUndefined();
    expect(deviceEdit(tablet, ' Tablette ', 'tablet')).toBeUndefined();
    expect(deviceEdit(tablet, ' Salon ', 'tablet')).toEqual({ name: 'Salon' });
    expect(deviceEdit(tablet, 'Tablette', 'phone')).toEqual({ category: 'phone' });
    expect(deviceEdit(tablet, 'Salon', 'phone')).toEqual({ name: 'Salon', category: 'phone' });
    expect(deviceEdit(tablet, '  ', 'phone')).toBeUndefined();
  });

  it('une catégorie inconnue reste telle quelle tant qu’on n’en choisit pas une', () => {
    const old = device('dev_old', 'Ancien', 'browser');
    expect(categoryOf(old)).toBeUndefined();
    expect(deviceEdit(old, 'Ancien', undefined)).toBeUndefined();
    expect(deviceEdit(old, 'Bureau', undefined)).toEqual({ name: 'Bureau' });
    expect(deviceEdit(old, 'Ancien', 'desktop')).toEqual({ category: 'desktop' });
  });

  it('un nouvel essai ne renvoie que ce qui a échoué', async () => {
    const sent: string[] = [];
    let left: DeviceEdit = { name: 'Salon', category: 'phone' };
    const keep = (value: string) => Promise.resolve(sent.push(value));
    const cut = () => Promise.reject(new Error('coupure'));
    await expect(saveEdit(left, keep, cut, (l) => (left = l))).rejects.toThrow('coupure');
    expect(left).toEqual({ category: 'phone' });
    await saveEdit(left, keep, keep, (l) => (left = l));
    expect(sent).toEqual(['Salon', 'phone']);
    expect(left).toEqual({});
  });

  it('un nom refusé garde toute la modification', async () => {
    const sent: string[] = [];
    let left: DeviceEdit = { name: 'Salon', category: 'phone' };
    const keep = (value: string) => Promise.resolve(sent.push(value));
    const refused = () => Promise.reject(new Error('nom pris'));
    await expect(saveEdit(left, refused, keep, (l) => (left = l))).rejects.toThrow('nom pris');
    expect(left).toEqual({ name: 'Salon', category: 'phone' });
    expect(sent).toEqual([]);
  });
});

describe('« Renommer » dans Mes appareils', () => {
  let sent: Request[] = [];
  let failing: Request['type'] | undefined;
  let kind: ErrorKind = 'busy';
  let fixture: ComponentFixture<MyDevicesComponent>;
  let el: HTMLElement;

  beforeEach(() => {
    sent = [];
    failing = undefined;
    kind = 'busy';
    const state = {
      me: 'usr_me',
      device: { id: 'dev_me', name: 'MacBook', serverUrl: 'wss://relais' },
      people: [
        {
          user: 'usr_me',
          name: 'Alice',
          role: 'member',
          muted: false,
          devices: [device('dev_me', 'MacBook', 'laptop'), tablet, device('dev_cli', 'x', 'cli')],
        },
      ],
    } as unknown as StateView;
    const bg = {
      state: signal(state),
      explain: (_: unknown, place: { place: 'device' }) =>
        userError(kind, { ...place, admin: false, device: 'computer' }),
      request: (req: Request) => {
        sent.push(req);
        return req.type === failing
          ? Promise.reject(Object.assign(new Error('refus'), { kind }))
          : Promise.resolve(undefined);
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
    fixture = TestBed.createComponent(MyDevicesComponent);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => TestBed.resetTestingModule());

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };

  async function open(name: string): Promise<void> {
    el.querySelector<HTMLButtonElement>(`[aria-label="Renommer ${name}"]`)?.click();
    fixture.detectChanges();
    await settle();
  }

  async function choose(category: string): Promise<void> {
    el.querySelector<HTMLInputElement>(`input[value="${category}"]`)?.click();
    await settle();
  }

  async function type(name: string): Promise<void> {
    const input = el.querySelector<HTMLInputElement>('#rename');
    if (!input) throw new Error('champ attendu');
    input.value = name;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  const button = () => el.querySelector<HTMLButtonElement>('.dialog button.accent');

  async function save(): Promise<void> {
    button()?.click();
    await settle();
  }

  it('coche la catégorie de l’appareil et n’enregistre rien sans changement', async () => {
    await open('Tablette');
    expect(
      [...el.querySelectorAll<HTMLElement>('.category')].map((c) => c.textContent?.trim()),
    ).toEqual(['Téléphone', 'Tablette', 'Ordinateur portable', 'Ordinateur fixe']);
    expect(el.querySelector<HTMLInputElement>('.category input:checked')?.value).toBe('tablet');
    expect(button()?.disabled).toBe(true);
    el.querySelector('#rename')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(sent).toEqual([]);
  });

  it('change la catégorie seule, sans renvoyer le nom', async () => {
    await open('MacBook');
    await choose('desktop');
    await save();
    expect(sent).toEqual([
      { type: 'update-device', device: 'dev_me', settings: { kind: 'desktop' } },
    ]);
    expect(el.querySelector('.dialog')).toBeNull();
  });

  it('la catégorie échoue : le nom est gardé, « Réessayer » ne renvoie qu’elle', async () => {
    failing = 'update-device';
    await open('Tablette');
    await type('Salon');
    await choose('phone');
    await save();
    expect(sent.map((r) => r.type)).toEqual(['rename-device', 'update-device']);
    failing = undefined;
    sent = [];
    const retry = [...el.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Réessayer',
    );
    retry?.click();
    await settle();
    expect(sent).toEqual([
      { type: 'update-device', device: 'dev_tab', settings: { kind: 'phone' } },
    ]);
  });

  it('nom déjà pris : la fenêtre reste, avec le nom et la catégorie choisis', async () => {
    failing = 'rename-device';
    kind = 'name_taken';
    await open('Tablette');
    await type('Salon');
    await choose('phone');
    await save();
    expect(sent.map((r) => r.type)).toEqual(['rename-device']);
    expect(el.querySelector<HTMLInputElement>('#rename')?.value).toBe('Salon');
    expect(el.querySelector<HTMLInputElement>('.category input:checked')?.value).toBe('phone');
  });
});
