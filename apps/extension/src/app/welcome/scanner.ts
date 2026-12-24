export const FRAME_MS = 100;
export const FRAME_WIDTH = 640;

export interface Frame {
  luma: Uint8Array;
  width: number;
  height: number;
}

export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

export interface ScannerDeps {
  open(): Promise<MediaStream>;
  show(stream: MediaStream | null): void;
  frame(turn: number): Frame | undefined;
  decode(frame: Frame): string | undefined;
}

export function cropOf(width: number, height: number, turn: number): Crop {
  const whole = { x: 0, y: 0, width, height, scale: Math.min(1, FRAME_WIDTH / width) };
  if (turn % 2 === 0 || width <= FRAME_WIDTH) return whole;
  const closeHeight = Math.min(height, Math.round((FRAME_WIDTH * 3) / 4));
  return {
    x: Math.floor((width - FRAME_WIDTH) / 2),
    y: Math.floor((height - closeHeight) / 2),
    width: FRAME_WIDTH,
    height: closeHeight,
    scale: 1,
  };
}

export function lumaOf(rgba: Uint8ClampedArray): Uint8Array {
  const luma = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < luma.length; i++) {
    const at = i * 4;
    luma[i] = ((rgba[at] ?? 0) * 77 + (rgba[at + 1] ?? 0) * 150 + (rgba[at + 2] ?? 0) * 29) >> 8;
  }
  return luma;
}

export class Scanner {
  private session = 0;
  private stream: MediaStream | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: ScannerDeps) {}

  async start(found: (text: string) => void, lost: () => void): Promise<void> {
    this.stop();
    const session = this.session;
    let stream: MediaStream;
    try {
      stream = await this.deps.open();
    } catch (e) {
      if (session !== this.session) return;
      throw e;
    }
    if (session !== this.session) {
      release(stream);
      return;
    }
    this.stream = stream;
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', () => {
        if (session !== this.session) return;
        this.stop();
        lost();
      });
    }
    this.deps.show(stream);
    this.look(0, found);
  }

  stop(): void {
    this.session += 1;
    clearTimeout(this.timer);
    if (!this.stream) return;
    release(this.stream);
    this.stream = undefined;
    this.deps.show(null);
  }

  private look(turn: number, found: (text: string) => void): void {
    this.timer = setTimeout(() => {
      const frame = this.deps.frame(turn);
      const text = frame && this.deps.decode(frame);
      if (text === undefined) {
        this.look(turn + 1, found);
        return;
      }
      this.stop();
      found(text);
    }, FRAME_MS);
  }
}

function release(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}
