import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TrailCreatorToolbarComponent } from './trail-creator-toolbar.component';

/**
 * Find an action button by its emitted action. The toolbar exposes one button per action;
 * actions are matched by their text content (Cancel) or tooltip (Undo/Clear, which are
 * icon-only ghost buttons).
 */
function actionButton(
  root: HTMLElement,
  action: 'undo' | 'clear' | 'cancel',
): HTMLButtonElement {
  const matchers: Record<typeof action, (b: HTMLButtonElement) => boolean> = {
    undo: (b) => b.getAttribute('data-tooltip')?.toLowerCase().includes('undo') ?? false,
    clear: (b) => b.getAttribute('data-tooltip')?.toLowerCase().includes('clear drawing') ?? false,
    cancel: (b) => /cancel/i.test(b.textContent ?? ''),
  };
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
  return buttons.find(matchers[action])!;
}

describe('TrailCreatorToolbarComponent', () => {
  let fixture: ComponentFixture<TrailCreatorToolbarComponent>;
  let component: TrailCreatorToolbarComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TrailCreatorToolbarComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(TrailCreatorToolbarComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  /// Helper: set one or more inputs the way a parent template would, then render.
  function setInputAndRender(inputs: Partial<{ isDirty: boolean; canUndo: boolean }>): void {
    for (const [k, v] of Object.entries(inputs)) {
      fixture.componentRef.setInput(k, v);
    }
    fixture.detectChanges();
  }

  describe('undo disable logic', () => {
    it('disables undo when canUndo is false', () => {
      setInputAndRender({ canUndo: false, isDirty: true });

      expect(actionButton(fixture.nativeElement, 'undo').disabled).toBe(true);
    });

    it('enables undo when canUndo is true', () => {
      setInputAndRender({ canUndo: true });

      expect(actionButton(fixture.nativeElement, 'undo').disabled).toBe(false);
    });
  });

  describe('clear disable logic', () => {
    it('disables clear when isDirty is false', () => {
      setInputAndRender({ isDirty: false, canUndo: true });

      expect(actionButton(fixture.nativeElement, 'clear').disabled).toBe(true);
    });

    it('enables clear when isDirty is true', () => {
      setInputAndRender({ isDirty: true });

      expect(actionButton(fixture.nativeElement, 'clear').disabled).toBe(false);
    });
  });

  describe('action emissions', () => {
    it('emits undo, clear, cancel on respective button clicks', () => {
      setInputAndRender({ isDirty: true, canUndo: true });

      const undoSpy = vi.spyOn(component.undo, 'emit');
      const clearSpy = vi.spyOn(component.clear, 'emit');
      const cancelSpy = vi.spyOn(component.cancel, 'emit');

      actionButton(fixture.nativeElement, 'undo').click();
      actionButton(fixture.nativeElement, 'clear').click();
      actionButton(fixture.nativeElement, 'cancel').click();

      expect(undoSpy).toHaveBeenCalledTimes(1);
      expect(clearSpy).toHaveBeenCalledTimes(1);
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });
  });
});
