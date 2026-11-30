import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  type OnDestroy,
  type OnInit,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';

import { toBase64 } from '../background/bytes';
import {
  type Crop,
  MAX_PHOTO_BYTES,
  MAX_ZOOM,
  PHOTO_QUALITIES,
  PHOTO_SIDE,
  centered,
  dragged,
  square,
  zoomed,
} from './crop';

const VIEWPORT = 220;

export async function encodePhoto(image: ImageBitmap, crop: Crop): Promise<string | undefined> {
  const { sx, sy, side } = square(image, crop);
  const canvas = new OffscreenCanvas(PHOTO_SIDE, PHOTO_SIDE);
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.drawImage(image, sx, sy, side, side, 0, 0, PHOTO_SIDE, PHOTO_SIDE);
  for (const quality of PHOTO_QUALITIES) {
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
    if (blob.type !== 'image/webp') return undefined;
    if (blob.size <= MAX_PHOTO_BYTES) return toBase64(new Uint8Array(await blob.arrayBuffer()));
  }
  return undefined;
}

@Component({
  selector: 'app-photo-crop',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (unreadable()) {
      <p class="small error" role="alert">Image illisible.</p>
      <div class="actions">
        <button class="ghost" (click)="closed.emit()">Fermer</button>
      </div>
    } @else {
      <canvas
        #view
        [width]="pixels"
        [height]="pixels"
        [style.width.px]="viewport"
        [style.height.px]="viewport"
        (pointerdown)="grab($event)"
        (pointermove)="move($event)"
        (pointerup)="release()"
        (pointercancel)="release()"
        (wheel)="wheel($event)"
      ></canvas>
      <input
        type="range"
        aria-label="Zoom"
        min="1"
        [max]="maxZoom"
        step="0.01"
        [value]="crop().zoom"
        (input)="setZoom(+$any($event.target).value)"
      />
      <div class="actions">
        <button class="ghost" [disabled]="busy()" (click)="closed.emit()">Annuler</button>
        <button class="primary" [disabled]="busy() || !image()" (click)="save()">
          Enregistrer
        </button>
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-md);
      padding: var(--space-lg);
    }
    canvas {
      border-radius: 50%;
      background: var(--screen);
      cursor: grab;
      touch-action: none;
    }
    canvas:active {
      cursor: grabbing;
    }
    input[type='range'] {
      width: 220px;
      accent-color: var(--primary);
    }
    .actions {
      display: flex;
      gap: var(--space-sm);
      justify-content: center;
    }
    .actions button {
      min-height: 40px;
      padding: 0 var(--space-lg);
      border: none;
      border-radius: var(--radius-pill);
    }
    .actions .ghost {
      background: none;
      color: var(--fg);
    }
  `,
})
export class PhotoCropComponent implements OnInit, OnDestroy {
  readonly file = input.required<Blob>();
  readonly done = output<string>();
  readonly closed = output();
  readonly busy = input(false);

  protected readonly viewport = VIEWPORT;
  protected readonly pixels = VIEWPORT * 2;
  protected readonly maxZoom = MAX_ZOOM;
  protected readonly image = signal<ImageBitmap | undefined>(undefined);
  protected readonly crop = signal<Crop>({ zoom: 1, x: 0, y: 0 });
  protected readonly unreadable = signal(false);
  private readonly view = viewChild<ElementRef<HTMLCanvasElement>>('view');
  private last?: { x: number; y: number };

  constructor() {
    effect(() => this.draw());
  }

  async ngOnInit(): Promise<void> {
    try {
      const image = await createImageBitmap(this.file());
      this.crop.set(centered(image));
      this.image.set(image);
    } catch {
      this.unreadable.set(true);
    }
  }

  ngOnDestroy(): void {
    this.image()?.close();
  }

  private draw(): void {
    const image = this.image();
    const canvas = this.view()?.nativeElement;
    const ctx = canvas?.getContext('2d');
    if (!image || !ctx) return;
    const { sx, sy, side } = square(image, this.crop());
    ctx.clearRect(0, 0, this.pixels, this.pixels);
    ctx.drawImage(image, sx, sy, side, side, 0, 0, this.pixels, this.pixels);
  }

  protected grab(e: PointerEvent): void {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    this.last = { x: e.clientX, y: e.clientY };
  }

  protected move(e: PointerEvent): void {
    const image = this.image();
    if (!this.last || !image) return;
    const dx = e.clientX - this.last.x;
    const dy = e.clientY - this.last.y;
    this.last = { x: e.clientX, y: e.clientY };
    this.crop.set(dragged(image, this.crop(), dx, dy, VIEWPORT));
  }

  protected release(): void {
    this.last = undefined;
  }

  protected wheel(e: WheelEvent): void {
    e.preventDefault();
    this.setZoom(this.crop().zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  }

  protected setZoom(zoom: number): void {
    const image = this.image();
    if (image) this.crop.set(zoomed(image, this.crop(), zoom));
  }

  protected async save(): Promise<void> {
    const image = this.image();
    if (!image) return;
    const photo = await encodePhoto(image, this.crop());
    if (photo) this.done.emit(photo);
    else this.unreadable.set(true);
  }
}
