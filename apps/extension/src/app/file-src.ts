import { Directive, ElementRef, computed, effect, inject, input, untracked } from '@angular/core';

import { platform } from '../platform';
import type { FileView } from '../shared/api';

@Directive({ selector: 'img[appFileSrc]' })
export class FileSrcDirective {
  readonly appFileSrc = input.required<FileView>();

  private readonly blobId = computed(() => this.appFileSrc().blobId);
  private readonly image = inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;

  constructor() {
    effect((onCleanup) => {
      this.blobId();
      const source = platform.fileSource(untracked(this.appFileSrc));
      if (typeof source === 'string') this.image.src = source;
      else onCleanup(this.whenVisible(source));
    });
  }

  private whenVisible(load: () => Promise<string>): () => void {
    let url: string | undefined;
    let left = false;
    const show = async () => {
      try {
        url = await load();
        if (left) URL.revokeObjectURL(url);
        else this.image.src = url;
      } catch {
        this.image.dispatchEvent(new Event('error'));
      }
    };
    const watcher = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        watcher.disconnect();
        void show();
      },
      { rootMargin: '200px' },
    );
    watcher.observe(this.image);
    return () => {
      left = true;
      watcher.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }
}
