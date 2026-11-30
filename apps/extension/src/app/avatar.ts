import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import type { DeviceKind } from './devices';
import { IconComponent } from './icon';

@Component({
  selector: 'app-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    @if (kind() === 'person' && src(); as url) {
      <img [src]="url" alt="" />
    } @else if (kind() === 'person') {
      <span class="initials" [style.font-size.px]="textSize()">{{ initials() }}</span>
    } @else {
      <app-icon [name]="iconName()" [size]="iconSize()" />
    }
  `,
  host: {
    '[style.background]': 'color()',
    '[style.width.px]': 'size()',
    '[style.height.px]': 'size()',
    'aria-hidden': 'true',
  },
  styles: `
    :host {
      flex: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      color: var(--on-avatar);
    }
    :host {
      overflow: hidden;
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .initials {
      font-weight: 600;
      letter-spacing: 0.02em;
      line-height: 1;
    }
  `,
})
export class AvatarComponent {
  readonly kind = input.required<DeviceKind>();
  readonly color = input.required<string>();
  readonly size = input(44);
  readonly initials = input('');
  readonly photo = input<string | undefined>(undefined);
  protected readonly src = computed(() => {
    const p = this.photo();
    return p ? `data:image/webp;base64,${p}` : undefined;
  });
  protected readonly textSize = computed(() => Math.round(this.size() * 0.38));
  protected readonly iconName = computed(() => {
    const k = this.kind();
    if (k === 'service') return 'bot';
    return k === 'person' ? 'laptop' : k;
  });
  protected readonly iconSize = computed(() => Math.round(this.size() * 0.5));
}
