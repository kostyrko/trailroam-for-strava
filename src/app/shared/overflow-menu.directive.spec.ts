import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Component, ElementRef, viewChild } from '@angular/core';
import { OverflowMenuDirective } from './overflow-menu.directive';

/** Minimal host that mirrors how the directive is used in real components. */
@Component({
  selector: 'test-host',
  standalone: true,
  imports: [OverflowMenuDirective],
  template: `
    <div #wrapper class="wrapper" appOverflowMenu #m="appOverflowMenu">
      <button class="trigger" (click)="m.toggle($event)">trigger</button>
      @if (m.menuOpen()) {
        <div class="dropdown"><span class="item">item</span></div>
      }
    </div>
  `,
})
class TestHostComponent {
  readonly wrapper = viewChild<ElementRef<HTMLElement>>('wrapper');
}

describe('OverflowMenuDirective', () => {
  let fixture: ComponentFixture<TestHostComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
  });

  function menuOpen(): boolean {
    return fixture.nativeElement.querySelector('.dropdown') !== null;
  }

  function click(el: Element): void {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  function outsideClick(): void {
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  it('starts closed', () => {
    expect(menuOpen()).toBe(false);
  });

  it('opens when the trigger is clicked', () => {
    click(fixture.nativeElement.querySelector('.trigger')!);
    expect(menuOpen()).toBe(true);
  });

  it('closes when the trigger is clicked again', () => {
    const trigger = fixture.nativeElement.querySelector('.trigger')!;
    click(trigger);
    click(trigger);
    expect(menuOpen()).toBe(false);
  });

  it('closes on a click outside the wrapper', () => {
    click(fixture.nativeElement.querySelector('.trigger')!);
    outsideClick();
    expect(menuOpen()).toBe(false);
  });

  it('does not react to outside clicks when already closed', () => {
    outsideClick();
    expect(menuOpen()).toBe(false);
  });

  it('leaves a click inside the wrapper to the host (no forced close)', () => {
    click(fixture.nativeElement.querySelector('.trigger')!);
    click(fixture.nativeElement.querySelector('.item')!);
    // The directive only closes on outside clicks; inside interactions stay the host's concern.
    expect(menuOpen()).toBe(true);
  });
});
