import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import type { QrView } from '../../shared/api';
import { MARK_PATH } from '../brand';
import { qrPath } from '../qr';

export const PRETEND_QR: QrView = pretendQr(29);

function pretendQr(size: number): QrView {
  const modules = new Array<number>(size * size).fill(0);
  let seed = 41;
  const eyes: [number, number][] = [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ];
  const nearEye = (x: number, y: number) =>
    eyes.some(([ex, ey]) => x >= ex - 1 && x <= ex + 7 && y >= ey - 1 && y <= ey + 7);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      seed = (seed * 48271) % 2147483647;
      if (!nearEye(x, y) && seed % 100 > 52) modules[y * size + x] = 1;
    }
  }
  for (const [ex, ey] of eyes) {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
        if (ring !== 2) modules[(ey + y) * size + ex + x] = 1;
      }
    }
  }
  return { size, modules };
}

const HAND =
  'M30 12a8 8 0 0 1 16 0V54a7.5 7.5 0 0 1 15 1v3a7.5 7.5 0 0 1 15 1v3a7 7 0 0 1 14 2V92' +
  'C90 112 80 126 64 126H52C42 126 36 121 31 113L10 82C4 72 16 64 23 72L30 80Z';

@Component({
  selector: 'app-hand',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="-20 0 120 130" aria-hidden="true">
      <g transform="rotate(-14 38 4)">
        <path class="hand" [attr.d]="hand" />
        <path class="folds" d="M46 56V74M61 60V74M76 64V75" />
      </g>
    </svg>
  `,
  styles: `
    :host {
      display: block;
    }
    svg {
      display: block;
      width: 100%;
    }
    .hand {
      fill: var(--draw-hand);
      stroke: var(--draw-glass);
      stroke-width: 5;
      stroke-linejoin: round;
      paint-order: stroke;
    }
    .folds {
      fill: none;
      stroke: var(--mark);
      stroke-width: 3;
      stroke-linecap: round;
    }
  `,
})
export class HandComponent {
  protected readonly hand = HAND;
}

export type DrawingName = 'link' | 'message' | 'waiting';

@Component({
  selector: 'app-drawing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      viewBox="0 0 600 760"
      preserveAspectRatio="xMidYMax slice"
      role="img"
      [attr.aria-label]="said()"
    >
      <rect class="sky" x="-600" y="-600" width="1800" height="1960" />
      <path class="far" d="M36 760V310A94 94 0 0 1 108 214A94 94 0 0 1 180 310V760Z" />
      <path class="far" d="M216 760V406A78 78 0 0 1 276 334A78 78 0 0 1 336 406V760Z" />
      <path class="far" d="M420 760V256A102 102 0 0 1 498 152A102 102 0 0 1 576 256V760Z" />
      <rect class="ground" x="-600" y="590" width="1800" height="770" />
      @switch (name()) {
        @case ('link') {
          <rect class="frame" x="62" y="380" width="312" height="200" rx="14" />
          <rect class="glass" x="73" y="391" width="290" height="178" rx="6" />
          <path class="base" d="M31 584H405V592Q405 601 393 601H43Q31 601 31 592Z" />
          <path
            [class]="lit() ? 'lit' : 'unlit'"
            fill-rule="evenodd"
            transform="translate(177.5 437) scale(.88) translate(-18 -21.66)"
            [attr.d]="mark"
          />
          <rect class="frame" x="432" y="322" width="122" height="262" rx="20" />
          <rect class="glass" x="439" y="329" width="108" height="248" rx="14" />
          <path
            class="lit"
            fill-rule="evenodd"
            transform="translate(462.5 421) scale(.66) translate(-18 -21.66)"
            [attr.d]="mark"
          />
          <path class="trail" d="M492 298C480 174 230 174 218 356" />
          <g transform="translate(306 158)">
            <rect class="lit" width="104" height="71" rx="10" />
            <path class="flap" d="M3 7Q7 0 12 0H92Q97 0 101 7L58 40Q52 45 46 40Z" />
            <circle class="glass" cx="52" cy="40" r="17.5" />
            <path
              class="lit"
              fill-rule="evenodd"
              transform="translate(43 30) scale(.196) translate(-18 -21.66)"
              [attr.d]="mark"
            />
          </g>
          <text x="218" y="646">Cet ordinateur</text>
          <text x="493" y="646">Votre téléphone</text>
        }
        @case ('message') {
          <rect class="frame" x="170" y="150" width="260" height="500" rx="38" />
          <rect class="glass" x="184" y="164" width="232" height="472" rx="26" />
          <rect class="frame" x="204" y="206" width="120" height="40" rx="16" />
          <rect class="frame" x="204" y="262" width="176" height="40" rx="16" />
          <rect class="paper" x="204" y="326" width="192" height="112" rx="18" />
          <rect class="ink" x="224" y="350" width="118" height="10" rx="5" />
          <rect class="lit" x="224" y="376" width="152" height="10" rx="5" />
          <rect class="lit" x="224" y="398" width="96" height="10" rx="5" />
          <rect class="ring" x="192" y="314" width="216" height="140" rx="26" />
        }
        @case ('waiting') {
          <path class="frame" d="M50 590V350A130 130 0 0 1 150 222A130 130 0 0 1 250 350V590Z" />
          <path class="frame" d="M350 590V350A130 130 0 0 1 450 222A130 130 0 0 1 550 350V590Z" />
          <path class="lit" d="M96 540V440A48 48 0 0 1 119 398A48 48 0 0 1 142 440V540Z" />
          <path class="lit" d="M158 540V440A48 48 0 0 1 181 398A48 48 0 0 1 204 440V540Z" />
          <path
            [class]="lit() ? 'lit' : 'glass'"
            d="M396 540V440A48 48 0 0 1 419 398A48 48 0 0 1 442 440V540Z"
          />
          <path
            [class]="lit() ? 'lit' : 'glass'"
            d="M458 540V440A48 48 0 0 1 481 398A48 48 0 0 1 504 440V540Z"
          />
          <path class="trail" d="M166 190C220 110 380 110 434 190" />
        }
      }
    </svg>
  `,
  styles: `
    :host,
    svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    .sky {
      fill: var(--draw-sky);
    }
    .far {
      fill: var(--draw-far);
    }
    .ground {
      fill: var(--draw-ground);
    }
    .frame {
      fill: var(--draw-frame);
    }
    .base,
    .unlit {
      fill: var(--draw-unlit);
    }
    .glass {
      fill: var(--draw-glass);
    }
    .lit {
      fill: var(--mark);
    }
    .flap {
      fill: var(--draw-flap);
    }
    .paper {
      fill: var(--on-avatar);
    }
    .ink {
      fill: var(--tile);
    }
    .ring {
      fill: none;
      stroke: var(--mark);
      stroke-width: 5;
    }
    .trail {
      fill: none;
      stroke: var(--muted);
      stroke-width: 4;
      stroke-linecap: round;
      stroke-dasharray: 1 12;
    }
    text {
      fill: var(--fg);
      font-size: 21px;
      font-weight: 600;
      text-anchor: middle;
    }
  `,
})
export class DrawingComponent {
  readonly name = input.required<DrawingName>();
  readonly lit = input(false);
  protected readonly mark = MARK_PATH;
  protected readonly said = computed(() => {
    switch (this.name()) {
      case 'link':
        return this.lit()
          ? 'Votre téléphone et cet ordinateur ont OldTown'
          : 'Votre téléphone a OldTown, cet ordinateur pas encore';
      case 'message':
        return 'Un message reçu, avec le lien à copier';
      case 'waiting':
        return this.lit()
          ? 'Vous et l’autre personne avez OldTown'
          : 'Vous avez OldTown, l’autre personne doit l’ouvrir';
    }
  });
}

const PUZZLE =
  'M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682' +
  'a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015' +
  ' 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474' +
  ' 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414' +
  'L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682' +
  'a2.414 2.414 0 0 1 3.414 0z';
const PIN =
  'M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12' +
  'a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1' +
  ' 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z';

@Component({
  selector: 'app-pin-drawing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      viewBox="0 0 440 270"
      role="img"
      aria-label="La pièce de puzzle en haut à droite, puis l’épingle à côté d’OldTown"
    >
      <rect class="paper" width="440" height="72" rx="14" />
      <rect class="soft" x="20" y="18" width="250" height="36" rx="18" />
      <path class="line" transform="translate(309 15) scale(1.7)" [attr.d]="puzzle" />
      <circle class="ring" cx="330" cy="36" r="30" />
      <circle class="dot" cx="298" cy="14" r="13" />
      <text x="298" y="19">1</text>
      @for (y of [24, 36, 48]; track y) {
        <circle class="ink" cx="404" [attr.cy]="y" r="3.5" />
      }
      <rect class="paper" x="60" y="92" width="350" height="166" rx="14" />
      <rect class="soft" x="84" y="112" width="120" height="12" rx="6" />
      <rect class="ink" x="84" y="144" width="42" height="42" rx="10" />
      <path
        class="mark"
        fill-rule="evenodd"
        transform="translate(93.5 153) scale(.25) translate(-18 -21.66)"
        [attr.d]="mark"
      />
      <text class="name" x="142" y="172">OldTown</text>
      <path class="line" transform="translate(337 147) scale(1.5)" [attr.d]="pin" />
      <circle class="ring" cx="355" cy="165" r="30" />
      <circle class="dot" cx="323" cy="143" r="13" />
      <text x="323" y="148">2</text>
      <rect class="soft" x="84" y="204" width="42" height="42" rx="10" />
      <rect class="soft" x="142" y="219" width="100" height="12" rx="6" />
    </svg>
  `,
  styles: `
    :host,
    svg {
      display: block;
      width: 100%;
    }
    .paper {
      fill: var(--on-avatar);
    }
    .soft {
      fill: var(--draw-soft);
    }
    .ink {
      fill: var(--tile);
    }
    .mark,
    .dot {
      fill: var(--mark);
    }
    .line {
      fill: none;
      stroke: var(--tile);
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .ring {
      fill: none;
      stroke: var(--mark);
      stroke-width: 5;
    }
    text {
      fill: var(--draw-glass);
      font-size: 15px;
      font-weight: 700;
      text-anchor: middle;
    }
    .name {
      fill: var(--tile);
      font-size: 18px;
      font-weight: 600;
      text-anchor: start;
    }
  `,
})
export class PinDrawingComponent {
  protected readonly mark = MARK_PATH;
  protected readonly puzzle = PUZZLE;
  protected readonly pin = PIN;
}

@Component({
  selector: 'app-phone-steps',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HandComponent],
  template: `
    <ol>
      @for (s of steps(); track s.label) {
        <li>
          <span class="num">{{ $index + 1 }}</span>
          <div class="phone">
            @if (s.picture === 'devices') {
              <div class="bar">
                <svg class="logo" viewBox="18 21.66 92 96.34" aria-hidden="true">
                  <path fill-rule="evenodd" [attr.d]="mark" />
                </svg>
                <span class="target round">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M18 8V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h8M10 19v-4M7 19h5M18 12h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z"
                    />
                  </svg>
                  <app-hand class="hand" />
                </span>
              </div>
              <div class="people">
                @for (w of [58, 44, 52]; track w) {
                  <i class="dot"></i><i class="text" [style.width.%]="w"></i>
                }
              </div>
            } @else {
              @if (s.picture === 'add') {
                <i class="block"></i>
              }
              <span class="target">{{ s.label }}<app-hand class="hand" /></span>
              @if (s.picture === 'show') {
                <svg class="code" viewBox="-3 -3 35 35" aria-hidden="true">
                  <rect x="-3" y="-3" width="35" height="35" rx="2" fill="white" />
                  <path [attr.d]="qr" fill="black" />
                </svg>
              }
            }
          </div>
          <span class="label">{{ s.label }}</span>
        </li>
      }
    </ol>
  `,
  styles: `
    ol {
      display: flex;
      justify-content: center;
      gap: 28px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
      flex: 0 1 212px;
      min-width: 0;
    }
    .num {
      display: grid;
      place-items: center;
      width: 32px;
      height: 32px;
      border-radius: var(--radius-pill);
      background: var(--primary);
      color: var(--on-primary);
      font-weight: 700;
    }
    .phone {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 16px;
      width: 100%;
      height: 270px;
      padding: 20px 14px;
      border: 8px solid var(--draw-frame);
      border-radius: 30px;
      background: var(--screen);
      overflow: hidden;
    }
    @media (max-height: 820px) {
      .phone {
        height: 232px;
      }
    }
    .bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .logo {
      width: 24px;
      fill: var(--mark);
    }
    .target {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 46px;
      padding: 6px 8px;
      border-radius: var(--radius-card);
      background: var(--grouped);
      box-shadow: 0 0 0 4px var(--mark);
      font-size: var(--text-small);
      font-weight: 600;
      line-height: 1.2;
      text-align: center;
    }
    .round {
      width: 44px;
      min-height: 44px;
      margin-right: 18px;
      border-radius: var(--radius-pill);
    }
    .round svg {
      width: 22px;
      fill: none;
      stroke: var(--fg);
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .hand {
      position: absolute;
      top: 62%;
      left: 62%;
      width: 44px;
      z-index: 1;
    }
    .people {
      display: grid;
      grid-template-columns: 34px 1fr;
      gap: 14px 10px;
      align-items: center;
      margin-top: 14px;
    }
    i {
      display: block;
      background: var(--grouped);
    }
    .dot {
      width: 34px;
      height: 34px;
      border-radius: var(--radius-pill);
    }
    .text {
      height: 12px;
      border-radius: var(--radius-pill);
    }
    .block {
      height: 84px;
      border-radius: var(--radius-card);
    }
    .code {
      flex: none;
      width: 104px;
      margin: 6px auto 0;
    }
    .label {
      font-weight: 600;
      text-align: center;
    }
  `,
})
export class PhoneStepsComponent {
  readonly last = input.required<'show' | 'scan'>();
  protected readonly mark = MARK_PATH;
  protected readonly qr = qrPath(PRETEND_QR);
  protected readonly steps = computed(() => [
    { label: 'Mes appareils', picture: 'devices' },
    { label: 'Ajouter un appareil', picture: 'add' },
    this.last() === 'show'
      ? { label: 'Montrer un QR code', picture: 'show' }
      : { label: 'Scanner le nouvel appareil', picture: 'scan' },
  ]);
}
