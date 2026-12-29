import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { AdminComponent } from './admin';
import { BackgroundService } from './background.service';
import { BriefComponent } from './errors';
import { HomeComponent } from './home';
import { PanelService } from './panel';
import { SettingsComponent } from './settings';
import { StartComponent } from './start';
import { WelcomeComponent } from './welcome/welcome';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminComponent,
    BriefComponent,
    HomeComponent,
    SettingsComponent,
    StartComponent,
    WelcomeComponent,
  ],
  template: `
    @if (admin) {
      @if (bg.state()) {
        <app-admin />
      }
    } @else if (options) {
      @if (bg.state()) {
        <app-settings />
      }
    } @else if (welcome) {
      @if (bg.state()) {
        <app-welcome />
      }
    } @else {
      @switch (phase()) {
        @case ('ready') {
          <app-home />
        }
        @case (undefined) {
          <p class="loading muted">Chargement…</p>
        }
        @default {
          <app-start />
        }
      }
    }
    <app-brief />
  `,
  styles: `
    .loading {
      padding: 16px;
    }
  `,
})
export class App {
  protected readonly bg = inject(BackgroundService);
  protected readonly options = location.pathname.endsWith('options.html');
  protected readonly admin = location.pathname.endsWith('admin.html');
  protected readonly welcome = location.pathname.endsWith('welcome.html');
  protected readonly phase = computed(() => this.bg.state()?.phase);

  constructor() {
    if (this.welcome) document.body.classList.add('welcome');
    else if (inject(PanelService).here) document.body.classList.add('panel');
    else if (!this.options && !this.admin) document.body.classList.add('popup');
    this.bg.connect();
  }
}
