import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { platform } from '../platform';
import type { FileView } from '../shared/api';
import { FileSrcDirective } from './file-src';

@Component({
  imports: [FileSrcDirective],
  template: `@if (shown()) {
    <img [appFileSrc]="file" alt="" (error)="failed.set(true)" />
  }`,
})
class HostComponent {
  readonly shown = signal(true);
  readonly failed = signal(false);
  readonly file: FileView = { blobId: 'blob_a', name: 'a.png', mime: 'image/png', size: 9 };
}

describe('FileSrcDirective', () => {
  let see: (visible: boolean) => void;
  const load = vi.fn<() => Promise<string>>();
  const revoke = vi.fn();

  const setup = () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const image = fixture.nativeElement.querySelector('img') as HTMLImageElement;
    return { fixture, image, host: fixture.componentInstance };
  };

  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        disconnect = vi.fn();
        observe = vi.fn();
        constructor(seen: IntersectionObserverCallback) {
          see = (isIntersecting) =>
            seen(
              [{ isIntersecting } as IntersectionObserverEntry],
              this as unknown as IntersectionObserver,
            );
        }
      },
    );
    load.mockReset().mockResolvedValue('blob:a');
    vi.spyOn(platform, 'fileSource').mockReturnValue(load);
    revoke.mockReset();
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revoke);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('charge l’image quand elle devient visible, et libère son adresse à la fin', async () => {
    const { fixture, image, host } = setup();
    see(false);
    expect(load).not.toHaveBeenCalled();
    see(true);
    await vi.waitFor(() => expect(image.src).toBe('blob:a'));
    expect(revoke).not.toHaveBeenCalled();
    host.shown.set(false);
    fixture.detectChanges();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:a');
  });

  it('libère aussi l’adresse d’une image quittée pendant son chargement', async () => {
    let resolve!: (url: string) => void;
    load.mockReturnValue(new Promise((r) => (resolve = r)));
    const { fixture, host } = setup();
    see(true);
    host.shown.set(false);
    fixture.detectChanges();
    expect(revoke).not.toHaveBeenCalled();
    resolve('blob:a');
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:a'));
  });

  it('signale une image illisible', async () => {
    load.mockRejectedValue(new Error('disparue'));
    const { host } = setup();
    see(true);
    await vi.waitFor(() => expect(host.failed()).toBe(true));
  });
});
