import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TrailCreatorPanelComponent } from './trail-creator-panel.component';

describe('TrailCreatorPanelComponent', () => {
  let fixture: ComponentFixture<TrailCreatorPanelComponent>;
  let component: TrailCreatorPanelComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TrailCreatorPanelComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(TrailCreatorPanelComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  function setInputAndRender(inputs: Partial<{ distanceMeters: number; pointCount: number; isDirty: boolean; canSave: boolean }>): void {
    for (const [k, v] of Object.entries(inputs)) {
      fixture.componentRef.setInput(k, v);
    }
    fixture.detectChanges();
  }

  describe('live stats', () => {
    it('renders the distance and point count from inputs', () => {
      setInputAndRender({ distanceMeters: 1543.21, pointCount: 12 });

      const stats = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(stats).toMatch(/1\.54\s*km/);
      expect(stats).toContain('12');
    });

    it('updates the displayed distance when the input changes', () => {
      setInputAndRender({ distanceMeters: 100 });
      let stats = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(stats).toMatch(/0\.10\s*km/);

      setInputAndRender({ distanceMeters: 5200 });
      stats = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(stats).toMatch(/5\.20\s*km/);
    });
  });

  describe('empty-state copy', () => {
    it('shows the "start drawing" hint before any point is drawn', () => {
      setInputAndRender({ isDirty: false });

      expect((fixture.nativeElement as HTMLElement).textContent).toMatch(/start drawing/i);
    });

    it('shows the "draw on the map" instruction once dirty', () => {
      setInputAndRender({ isDirty: true });

      expect((fixture.nativeElement as HTMLElement).textContent).toMatch(/draw on the map/i);
    });
  });

  describe('save button enable logic', () => {
    function saveButton(): HTMLButtonElement {
      return (fixture.nativeElement as HTMLElement).querySelector('.creator-submit')!;
    }

    it('is disabled when canSave is false', () => {
      setInputAndRender({ canSave: false });

      expect(saveButton().disabled).toBe(true);
    });

    it('is disabled when canSave is true but the name is empty', () => {
      setInputAndRender({ canSave: true });
      // Default state: name is empty, so the button must be disabled.
      expect(saveButton().disabled).toBe(true);
    });

    it('is enabled when canSave is true and a non-empty name is entered', () => {
      setInputAndRender({ canSave: true });
      const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#creator-name')!;
      input.value = 'My Loop';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      expect(saveButton().disabled).toBe(false);
    });
  });

  describe('name validation', () => {
    function nameInput(): HTMLInputElement {
      return (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#creator-name')!;
    }

    function errorText(): string | null {
      const el = (fixture.nativeElement as HTMLElement).querySelector('.creator-error');
      return el ? el.textContent : null;
    }

    it('shows an error when the name is cleared', () => {
      const input = nameInput();
      input.value = 'Loop';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(errorText()).toBeNull();

      input.value = '';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(errorText()).toMatch(/empty/i);
    });
  });

  describe('saveRequested emission', () => {
    it('emits name/sport/date when the save button is clicked with a valid form', () => {
      setInputAndRender({ canSave: true });
      const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#creator-name')!;
      input.value = '  Morning Loop  ';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      const spy = vi.spyOn(component.saveRequested, 'emit');
      ((fixture.nativeElement as HTMLElement).querySelector('.creator-submit') as HTMLButtonElement).click();

      expect(spy).toHaveBeenCalledOnce();
      const result = spy.mock.calls[0][0];
      expect(result).toBeDefined();
      expect(result!.name).toBe('Morning Loop'); // trimmed
      expect(result!.sportType).toBe('Ride'); // default
      expect(result!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('does not emit when the name is empty even if clicked', () => {
      setInputAndRender({ canSave: true });
      // Name stays empty (default). The button should be disabled, but even if clicked directly
      // the component should not emit. Call through the protected handler via the button's
      // enabled-state check by dispatching a click — the disabled button won't dispatch.
      const spy = vi.spyOn(component.saveRequested, 'emit');
      const btn = (fixture.nativeElement as HTMLElement).querySelector('.creator-submit') as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      // Even if a parent forced a click somehow, the handler guards against an empty name.
      (component as unknown as { onSubmit: () => void }).onSubmit();
      expect(spy).not.toHaveBeenCalled();
    });
  });
});
