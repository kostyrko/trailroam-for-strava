import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TrailCreatorToolbarComponent } from './trail-creator-toolbar.component';

/**
 * Find an action button by its emitted action. The toolbar exposes one button per action;
 * actions are matched by their text content (Cancel/Save) or tooltip (Undo/Clear, which are
 * icon-only ghost buttons).
 */
function actionButton(
  root: HTMLElement,
  action: 'undo' | 'clear' | 'cancel' | 'save',
): HTMLButtonElement {
  const matchers: Record<typeof action, (b: HTMLButtonElement) => boolean> = {
    undo: (b) => b.getAttribute('data-tooltip')?.toLowerCase().includes('undo') ?? false,
    clear: (b) => b.getAttribute('data-tooltip')?.toLowerCase().includes('clear drawing') ?? false,
    cancel: (b) => /cancel/i.test(b.textContent ?? ''),
    save: (b) => /save/i.test(b.textContent ?? '') && !/changes/i.test(b.textContent ?? ''),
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
  function setInputAndRender(inputs: Partial<{ mode: typeof component.mode; isDirty: boolean; canSave: boolean }>): void {
    for (const [k, v] of Object.entries(inputs)) {
      fixture.componentRef.setInput(k, v);
    }
    fixture.detectChanges();
  }

  describe('mode buttons', () => {
    it('renders both freehand and linestring mode toggles', () => {
      const modeButtons = fixture.debugElement.queryAll(By.css('.creator-mode-btn'));
      expect(modeButtons.length).toBe(2);
      const labels = modeButtons.map((b) => (b.nativeElement as HTMLElement).textContent?.trim() ?? '');
      expect(labels).toEqual(['Freehand', 'Point-to-point']);
    });

    it('marks the active mode with creator-mode-btn--active and aria-pressed', () => {
      setInputAndRender({ mode: 'freehand' });

      const active = fixture.debugElement.query(By.css('.creator-mode-btn--active'))
        .nativeElement as HTMLElement;
      expect(active.textContent).toContain('Freehand');
      expect(active.getAttribute('aria-pressed')).toBe('true');

      const linestring = fixture.debugElement
        .queryAll(By.css('.creator-mode-btn'))
        .map((b) => b.nativeElement as HTMLElement)
        .find((b) => b.textContent?.includes('Point-to-point'))!;
      expect(linestring.classList.contains('creator-mode-btn--active')).toBe(false);
      expect(linestring.getAttribute('aria-pressed')).toBe('false');
    });

    it('emits modeSelected with the clicked mode', () => {
      const spy = vi.spyOn(component.modeSelected, 'emit');

      const linestringBtn = fixture.debugElement
        .queryAll(By.css('.creator-mode-btn'))
        .map((b) => b.nativeElement as HTMLElement)
        .find((b) => b.textContent?.includes('Point-to-point'))!;
      linestringBtn.click();

      expect(spy).toHaveBeenCalledWith('linestring');
    });
  });

  describe('undo & clear disable logic', () => {
    it('disables undo and clear when isDirty is false', () => {
      setInputAndRender({ isDirty: false });

      expect(actionButton(fixture.nativeElement, 'undo').disabled).toBe(true);
      expect(actionButton(fixture.nativeElement, 'clear').disabled).toBe(true);
    });

    it('enables undo and clear when isDirty is true', () => {
      setInputAndRender({ isDirty: true });

      expect(actionButton(fixture.nativeElement, 'undo').disabled).toBe(false);
      expect(actionButton(fixture.nativeElement, 'clear').disabled).toBe(false);
    });
  });

  describe('save disable logic', () => {
    it('disables save when canSave is false', () => {
      setInputAndRender({ canSave: false });

      expect(actionButton(fixture.nativeElement, 'save').disabled).toBe(true);
    });

    it('enables save when canSave is true', () => {
      setInputAndRender({ canSave: true });

      expect(actionButton(fixture.nativeElement, 'save').disabled).toBe(false);
    });

    it('does not show the tooltip hint when canSave is true', () => {
      setInputAndRender({ canSave: true });

      expect(actionButton(fixture.nativeElement, 'save').getAttribute('data-tooltip')).toBeNull();
    });

    it('shows the "draw at least 2 points" hint when canSave is false', () => {
      setInputAndRender({ canSave: false });

      expect(actionButton(fixture.nativeElement, 'save').getAttribute('data-tooltip')).toMatch(
        /2 points/i,
      );
    });
  });

  describe('action emissions', () => {
    it('emits undo, clear, cancel, save on respective button clicks', () => {
      setInputAndRender({ isDirty: true, canSave: true });

      const undoSpy = vi.spyOn(component.undo, 'emit');
      const clearSpy = vi.spyOn(component.clear, 'emit');
      const cancelSpy = vi.spyOn(component.cancel, 'emit');
      const saveSpy = vi.spyOn(component.save, 'emit');

      actionButton(fixture.nativeElement, 'undo').click();
      actionButton(fixture.nativeElement, 'clear').click();
      actionButton(fixture.nativeElement, 'cancel').click();
      actionButton(fixture.nativeElement, 'save').click();

      expect(undoSpy).toHaveBeenCalledTimes(1);
      expect(clearSpy).toHaveBeenCalledTimes(1);
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });
  });
});
