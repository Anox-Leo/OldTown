import { DestroyRef, Directive, ElementRef, inject, input, output } from '@angular/core';

export const HOLD_MS = 500;
const HOLD_SLOP_PX = 8;

interface Press {
  row: HTMLElement;
  x: number;
  y: number;
  timer: ReturnType<typeof setTimeout>;
}

export class LongPress {
  private press?: Press;
  private clickIsTheHold = false;

  constructor(
    host: HTMLElement,
    destroyed: DestroyRef,
    private readonly rowOf: (event: PointerEvent) => HTMLElement | null,
    private readonly hold: (row: HTMLElement) => boolean,
  ) {
    const listening = new AbortController();
    const passive = { signal: listening.signal, passive: true };
    const before = { signal: listening.signal, capture: true };
    const release = () => this.release();
    host.addEventListener('pointerdown', (e) => this.onDown(e), passive);
    host.addEventListener('pointermove', (e) => this.onMove(e), passive);
    for (const type of ['pointerup', 'pointercancel', 'contextmenu', 'dragstart', 'scroll'])
      host.addEventListener(type, release, passive);
    host.addEventListener('click', (e) => this.onClick(e), before);
    for (const type of ['pointerdown', 'keydown'])
      document.addEventListener(type, () => (this.clickIsTheHold = false), before);
    destroyed.onDestroy(() => {
      this.release();
      listening.abort();
    });
  }

  private onDown(event: PointerEvent): void {
    this.release();
    const row = event.button === 0 ? this.rowOf(event) : null;
    if (!row) return;
    this.press = {
      row,
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => this.onHeld(row), HOLD_MS),
    };
  }

  private onMove(event: PointerEvent): void {
    if (!this.press) return;
    const { x, y } = this.press;
    if (Math.hypot(event.clientX - x, event.clientY - y) > HOLD_SLOP_PX) this.release();
  }

  private release(): void {
    clearTimeout(this.press?.timer);
    this.press = undefined;
  }

  private onHeld(row: HTMLElement): void {
    this.press = undefined;
    this.clickIsTheHold = this.hold(row);
  }

  private onClick(event: MouseEvent): void {
    if (!this.clickIsTheHold) return;
    this.clickIsTheHold = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}

@Directive({
  selector: '[appHoldRows]',
  host: { '(keydown.delete)': 'emit(rowOf($event))' },
})
export class HoldRowsDirective {
  readonly holdable = input.required<ReadonlySet<string>>({ alias: 'appHoldRows' });
  readonly held = output<string>();

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    new LongPress(
      host,
      inject(DestroyRef),
      (e) => this.rowOf(e),
      (row) => this.emit(row),
    );
  }

  protected rowOf(event: Event): HTMLElement | null {
    const at = event.target instanceof Element ? event.target : null;
    const row = at?.closest<HTMLElement>('[data-row]') ?? null;
    return this.holdable().has(row?.dataset['row'] ?? '') ? row : null;
  }

  protected emit(row: HTMLElement | null): boolean {
    const id = row?.dataset['row'];
    if (id === undefined) return false;
    this.held.emit(id);
    return true;
  }
}
