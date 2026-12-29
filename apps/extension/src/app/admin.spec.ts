import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import type { InvitationView, Push, Request, StateView } from '../shared/api';
import { AdminComponent } from './admin';
import { BackgroundService } from './background.service';

const LINK = 'https://exemple.net/i/#s=wss%3A%2F%2Frelais.example&c=ot2-exemple&h=Alice&g=Bob';

const invitation: InvitationView = {
  user: 'usr_bob',
  name: 'Bob',
  code: 'ot2-exemple',
  link: LINK,
  qr: { size: 1, modules: [1] },
  expiresAt: '2026-12-26T18:30:00Z',
};

type Joined = Extract<Push, { type: 'person-joined' }>;

const arrival: Joined = {
  type: 'person-joined',
  user: 'usr_bob',
  name: 'Bob',
  deviceName: 'Pixel',
};

describe('invitation de l’admin', () => {
  const joined = signal<Joined | undefined>(undefined);
  let copied: string[] = [];
  let fixture: ComponentFixture<AdminComponent>;
  let el: HTMLElement;

  beforeEach(async () => {
    copied = [];
    joined.set(undefined);
    vi.stubGlobal('navigator', {
      userAgent: 'test',
      clipboard: { writeText: (text: string) => Promise.resolve(copied.push(text)) },
    });
    const bg = {
      state: signal({ admin: true, me: 'usr_me' } as StateView),
      joined,
      request: (req: Request) =>
        Promise.resolve(
          req.type === 'users'
            ? [
                {
                  id: 'usr_bob',
                  name: 'Bob',
                  role: 'member',
                  state: 'active',
                  links: [],
                  devices: [],
                },
              ]
            : invitation,
        ),
    };
    TestBed.configureTestingModule({ providers: [{ provide: BackgroundService, useValue: bg }] });
    fixture = TestBed.createComponent(AdminComponent);
    el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    await settle();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  async function settle(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function click(label: string): Promise<void> {
    const button = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    if (!button) throw new Error(`bouton absent : ${label}`);
    button.click();
    await settle();
  }

  it('« Réinviter » copie le message entier ou le lien, le code reste replié', async () => {
    await click('Réinviter');
    expect(el.textContent).toContain('Invitation pour Bob');
    expect(el.textContent).toContain("Ce lien marche une seule fois. Ne l'envoyez qu'à Bob.");
    await click("Copier l'invitation");
    await click('Copier le lien');
    expect(copied).toEqual([
      `Je t'invite sur OldTown. Clique sur ce lien depuis ton téléphone : ${LINK}`,
      LINK,
    ]);
    const details = el.querySelector('details');
    expect(details?.open).toBe(false);
    expect(details?.querySelector('input')?.value).toBe('ot2-exemple');
    expect(el.querySelectorAll('input[readonly]').length).toBe(1);
  });

  it('montre l’appareil à l’arrivée', async () => {
    await click('Réinviter');
    joined.set(arrival);
    await settle();
    expect(el.textContent).toContain('Bob a rejoint depuis Pixel.');
  });

  it('une arrivée passée ne cache pas la nouvelle invitation de la même personne', async () => {
    joined.set(arrival);
    await click('Réinviter');
    expect(el.textContent).toContain('Invitation pour Bob');
    expect(el.textContent).not.toContain('Bob a rejoint depuis Pixel.');
  });
});
