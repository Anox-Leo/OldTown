import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { SideScrollDirective } from './side-scroll';

@Component({
  imports: [SideScrollDirective],
  template: `<ul appSideScroll></ul>`,
})
class HostComponent {}

describe('SideScrollDirective', () => {
  let row: HTMLElement;
  let still: boolean;
  const scrollTo = vi.fn();

  const place = (left: number, content = 500, width = 300) => {
    Object.defineProperty(row, 'scrollLeft', { value: left, configurable: true });
    Object.defineProperty(row, 'scrollWidth', { value: content, configurable: true });
    Object.defineProperty(row, 'clientWidth', { value: width, configurable: true });
  };

  const wheel = (init: WheelEventInit, at = 1_000) => {
    const event = new WheelEvent('wheel', { cancelable: true, ...init });
    Object.defineProperty(event, 'timeStamp', { value: at });
    row.dispatchEvent(event);
    return event.defaultPrevented;
  };

  beforeEach(() => {
    still = false;
    vi.stubGlobal('matchMedia', () => ({ matches: still }));
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    row = (fixture.nativeElement as HTMLElement).querySelector('ul') as HTMLElement;
    row.scrollTo = scrollTo.mockReset();
    place(0);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('la molette fait défiler la rangée sur le côté', () => {
    expect(wheel({ deltaY: 120 })).toBe(true);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 120, behavior: 'smooth' });
    place(150);
    expect(wheel({ deltaY: -60 }, 5_000)).toBe(true);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 90, behavior: 'smooth' });
  });

  it('des crans rapprochés s’ajoutent, même avant la fin du mouvement', () => {
    wheel({ deltaY: 80 }, 1_000);
    place(10);
    wheel({ deltaY: 80 }, 1_100);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 160, behavior: 'smooth' });
  });

  it('au bout, ou sans rien à faire défiler, la page garde la molette', () => {
    expect(wheel({ deltaY: -120 })).toBe(false);
    place(199.5);
    expect(wheel({ deltaY: 120 })).toBe(false);
    place(0, 300);
    expect(wheel({ deltaY: 120 })).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('le geste horizontal du pavé tactile et le zoom ne changent pas', () => {
    expect(wheel({ deltaX: 40, deltaY: 10 })).toBe(false);
    expect(wheel({ deltaY: 120, ctrlKey: true })).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('sans animation quand le système les réduit', () => {
    still = true;
    wheel({ deltaY: 120 });
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 120, behavior: 'auto' });
  });
});
