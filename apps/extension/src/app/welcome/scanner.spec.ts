import { FRAME_MS, type Frame, Scanner, cropOf, lumaOf } from './scanner';

class FakeTrack extends EventTarget {
  stopped = false;
  stop(): void {
    this.stopped = true;
  }
}

function camera() {
  const track = new FakeTrack();
  return { track, stream: { getTracks: () => [track] } as unknown as MediaStream };
}

const FRAME: Frame = { luma: new Uint8Array(1), width: 1, height: 1 };

function scanner(open: () => Promise<MediaStream>, texts: (string | undefined)[] = []) {
  const shown: (MediaStream | null)[] = [];
  let decoded = 0;
  const s = new Scanner({
    open,
    show: (stream) => shown.push(stream),
    frame: () => FRAME,
    decode: () => texts[decoded++],
  });
  return { s, shown, decoded: () => decoded };
}

describe('Scanner', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('coupe la caméra dès la lecture', async () => {
    const { track, stream } = camera();
    const { s, shown, decoded } = scanner(async () => stream, [undefined, undefined, 'lu']);
    const found = vi.fn(() => expect(track.stopped).toBe(true));
    await s.start(found, vi.fn());
    expect(track.stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(FRAME_MS * 10);
    expect(found).toHaveBeenCalledExactlyOnceWith('lu');
    expect(decoded()).toBe(3);
    expect(shown).toEqual([stream, null]);
  });

  it('lit dix images par seconde au plus', async () => {
    const { s, decoded } = scanner(async () => camera().stream);
    await s.start(vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(1000);
    expect(decoded()).toBeLessThanOrEqual(10);
    s.stop();
  });

  it('coupe la caméra à l’arrêt, sans plus rien lire', async () => {
    const { track, stream } = camera();
    const { s, decoded } = scanner(async () => stream);
    await s.start(vi.fn(), vi.fn());
    s.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(track.stopped).toBe(true);
    expect(decoded()).toBe(0);
  });

  it('coupe une caméra accordée après le départ', async () => {
    const { track, stream } = camera();
    let grant: (s: MediaStream) => void = () => undefined;
    const { s, shown } = scanner(() => new Promise((resolve) => (grant = resolve)));
    const started = s.start(vi.fn(), vi.fn());
    s.stop();
    grant(stream);
    await started;
    expect(track.stopped).toBe(true);
    expect(shown).toEqual([]);
  });

  it('un refus est rendu, sauf après le départ', async () => {
    const { s } = scanner(() => Promise.reject(new Error('refusée')));
    await expect(s.start(vi.fn(), vi.fn())).rejects.toThrow('refusée');
    const late = s.start(vi.fn(), vi.fn());
    s.stop();
    await expect(late).resolves.toBeUndefined();
  });

  it('prévient d’une caméra débranchée', async () => {
    const { track, stream } = camera();
    const { s } = scanner(async () => stream);
    const lost = vi.fn();
    await s.start(vi.fn(), lost);
    track.dispatchEvent(new Event('ended'));
    expect(lost).toHaveBeenCalledOnce();
  });
});

describe('image donnée au décodeur', () => {
  it('entière, réduite à 640 de large, puis le centre sans réduction', () => {
    expect(cropOf(1280, 720, 0)).toEqual({ x: 0, y: 0, width: 1280, height: 720, scale: 0.5 });
    expect(cropOf(1280, 720, 1)).toEqual({ x: 320, y: 120, width: 640, height: 480, scale: 1 });
    expect(cropOf(1280, 360, 1)).toEqual({ x: 320, y: 0, width: 640, height: 360, scale: 1 });
  });

  it('une petite image reste telle quelle', () => {
    for (const turn of [0, 1])
      expect(cropOf(640, 480, turn)).toEqual({ x: 0, y: 0, width: 640, height: 480, scale: 1 });
  });

  it('en niveaux de gris', () => {
    const rgba = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
    expect([...lumaOf(rgba)]).toEqual([255, 0, 76]);
  });
});
