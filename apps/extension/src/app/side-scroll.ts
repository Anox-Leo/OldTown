import { Directive, ElementRef, inject } from '@angular/core';

const GLIDE_MS = 250;

@Directive({ selector: '[appSideScroll]', host: { '(wheel)': 'onWheel($event)' } })
export class SideScrollDirective {
  private readonly row = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private goal = 0;
  private gliding = 0;

  protected onWheel(event: WheelEvent): void {
    if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const { scrollLeft, scrollWidth, clientWidth } = this.row;
    const from = event.timeStamp < this.gliding ? this.goal : scrollLeft;
    const goal = Math.min(Math.max(from + event.deltaY, 0), scrollWidth - clientWidth);
    if (Math.abs(goal - scrollLeft) < 1) return;
    event.preventDefault();
    this.goal = goal;
    this.gliding = event.timeStamp + GLIDE_MS;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.row.scrollTo({ left: goal, behavior: still ? 'auto' : 'smooth' });
  }
}
