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

  function setInputAndRender(
    inputs: Partial<{
      distanceMeters: number;
      pointCount: number;
      isDirty: boolean;
      canSave: boolean;
      canUndo: boolean;
      autoCompactWhileDrawing: boolean;
      routingEnabled: boolean;
      routingProfileId: import('./routing/routing.models').RoutingProfileId;
      routingPendingSegments: number;
      routeWaypoints: [number, number][];
      addingRoutePoint: boolean;
      routePointsEditable: boolean;
      hideOtherRoutes: boolean;
      editing: boolean;
    }>,
  ): void {
    for (const [k, v] of Object.entries(inputs)) {
      fixture.componentRef.setInput(k, v);
    }
    fixture.detectChanges();
  }

  /**
   * Find an action button by its emitted action. Actions are matched by tooltip (Undo/Clear, which
   * are icon+label ghost buttons in the contextual drawing row) or text content (Cancel).
   */
  function actionButton(action: 'undo' | 'clear' | 'cancel'): HTMLButtonElement {
    const matchers: Record<typeof action, (b: HTMLButtonElement) => boolean> = {
      undo: (b) => b.getAttribute('data-tooltip')?.toLowerCase().includes('undo') ?? false,
      clear: (b) =>
        b.getAttribute('data-tooltip')?.toLowerCase().includes('clear drawing') ?? false,
      cancel: (b) => b.getAttribute('aria-label') === 'Cancel and close route creator',
    };
    const buttons = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
    );
    return buttons.find(matchers[action])!;
  }

  describe('header', () => {
    it('shows the "Create Route" title', () => {
      expect((fixture.nativeElement as HTMLElement).textContent).toMatch(/create route/i);
    });
  });

  describe('progressive states', () => {
    it('shows the onboarding instruction before any point is drawn (empty state)', () => {
      setInputAndRender({ isDirty: false });

      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toMatch(/click on the map to start drawing your route/i);
    });

    it('reveals the stat dashboard once dirty (drawing state)', () => {
      setInputAndRender({ isDirty: true, distanceMeters: 1543.21, pointCount: 5 });

      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toMatch(/1\.54\s*km/);
      expect(text).toContain('Waypoints');
      expect(text).toContain('5');
    });

    it('reveals the form once the geometry is savable (ready-to-save state)', () => {
      setInputAndRender({ isDirty: true, canSave: true });

      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('#creator-name')).not.toBeNull();
      expect(root.querySelector('#creator-sport')).not.toBeNull();
      expect(root.querySelector('#creator-date')).not.toBeNull();
    });

    it('hides the form before the geometry is savable', () => {
      setInputAndRender({ isDirty: true, canSave: false });

      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('#creator-name')).toBeNull();
    });
  });

  describe('live stats', () => {
    it('renders the distance from inputs while drawing', () => {
      setInputAndRender({ isDirty: true, distanceMeters: 1543.21, pointCount: 12 });

      const stats = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(stats).toMatch(/1\.54\s*km/);
      expect(stats).toContain('12');
    });

    it('updates the displayed distance when the input changes', () => {
      setInputAndRender({ isDirty: true, distanceMeters: 100 });
      let stats = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(stats).toMatch(/0\.10\s*km/);

      setInputAndRender({ distanceMeters: 5200 });
      stats = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(stats).toMatch(/5\.20\s*km/);
    });
  });

  describe('undo & clear disable logic', () => {
    it('disables undo when nothing is drawn (not dirty)', () => {
      setInputAndRender({ isDirty: false });

      expect(fixture.nativeElement.querySelector('.creator-context-actions')).toBeNull();
    });

    it('enables undo whenever the drawing is dirty, so all nodes can be removed in one click', () => {
      setInputAndRender({ isDirty: true, canUndo: false });

      expect(actionButton('undo').disabled).toBe(false);
    });

    it('disables clear when isDirty is false (drawing row hidden)', () => {
      // When not dirty, the contextual row isn't rendered — Clear isn't reachable.
      setInputAndRender({ isDirty: false });
      expect(fixture.nativeElement.querySelector('.creator-context-actions')).toBeNull();
    });

    it('enables clear when isDirty is true', () => {
      setInputAndRender({ isDirty: true });

      expect(actionButton('clear').disabled).toBe(false);
    });
  });

  describe('action emissions', () => {
    it('emits undo, clear, and cancel on respective button clicks', () => {
      setInputAndRender({ isDirty: true, canUndo: true });

      const undoSpy = vi.spyOn(component.undo, 'emit');
      const clearSpy = vi.spyOn(component.clear, 'emit');
      const cancelSpy = vi.spyOn(component.cancel, 'emit');

      actionButton('undo').click();
      actionButton('clear').click();
      actionButton('cancel').click();

      expect(undoSpy).toHaveBeenCalledTimes(1);
      expect(clearSpy).toHaveBeenCalledTimes(1);
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('routing controls', () => {
    function routingToggle(): HTMLInputElement {
      return (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
        '.creator-switch input',
      )!;
    }

    function routingProfile(): HTMLSelectElement {
      return (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>(
        '#creator-routing-profile',
      )!;
    }

    it('keeps the profile selector available before the route has two points', () => {
      setInputAndRender({ canSave: false, routingEnabled: true });

      expect(routingToggle().disabled).toBe(false);
      expect(routingProfile().disabled).toBe(false);
      expect((fixture.nativeElement as HTMLElement).textContent).toMatch(/follow roads and paths/i);
    });

    it('emits toggle and explicit profile changes once routing is available', () => {
      setInputAndRender({ canSave: true, routingEnabled: true, routingProfileId: 'trekking' });
      const toggleSpy = vi.spyOn(component.routingEnabledChange, 'emit');
      const profileSpy = vi.spyOn(component.routingProfileChange, 'emit');

      const toggle = routingToggle();
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change'));
      const profile = routingProfile();
      profile.value = 'fastbike';
      profile.dispatchEvent(new Event('change'));

      expect(toggleSpy).toHaveBeenCalledWith(false);
      expect(profileSpy).toHaveBeenCalledWith('fastbike');
    });

    it('offers every verified BRouter profile', () => {
      const values = Array.from(routingProfile().options).map((option) => option.value);
      expect(values).toEqual([
        'trekking',
        'fastbike',
        'safety',
        'shortest',
        'fastbike-lowtraffic',
        'trekking-steep',
        'trekking-ignore-cr',
        'vm-forum-liegerad-schnell',
      ]);
    });

    it('keeps profile pointer events inside the panel instead of passing them to the map', () => {
      const root = fixture.nativeElement as HTMLElement;
      const reachedMap = vi.fn();
      root.addEventListener('pointerdown', reachedMap);

      routingProfile().dispatchEvent(new Event('pointerdown', { bubbles: true }));

      expect(reachedMap).not.toHaveBeenCalled();
    });

    it('does not steal focus from the profile selector when route details become available', () => {
      setInputAndRender({ isDirty: true, canSave: true, routingEnabled: true });
      const profile = routingProfile();

      profile.focus();
      fixture.detectChanges();

      expect(document.activeElement).toBe(profile);
    });

    it('hides the profile selector when routing is off', () => {
      setInputAndRender({ canSave: true, routingEnabled: false });
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('#creator-routing-profile'),
      ).toBeNull();
    });

    it('announces routing while provider segments are pending', () => {
      setInputAndRender({ routingEnabled: true, routingPendingSegments: 1 });
      expect((fixture.nativeElement as HTMLElement).textContent).toMatch(/routing…/i);
    });

    it('emits route-visibility changes', () => {
      const visibilitySpy = vi.spyOn(component.hideOtherRoutesChange, 'emit');
      const toggle = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
        '[aria-label="Hide other routes while planning"]',
      )!;
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change'));

      expect(visibilitySpy).toHaveBeenCalledWith(true);
    });

    it('emits sport changes so the host can derive a new default profile', () => {
      setInputAndRender({ isDirty: true, canSave: true });
      const sportSpy = vi.spyOn(component.sportTypeChange, 'emit');
      const sport = (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>(
        '#creator-sport',
      )!;
      sport.value = 'Ride';
      sport.dispatchEvent(new Event('change'));

      expect(sportSpy).toHaveBeenCalledWith('Ride');
    });

    it('allows removal of either endpoint when at least two points will remain', () => {
      setInputAndRender({
        editing: true,
        routePointsEditable: true,
        routingEnabled: true,
        routeWaypoints: [
          [19.9, 50.0],
          [19.91, 50.01],
          [19.92, 50.02],
        ],
      });

      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelectorAll('.creator-route-points__list li')).toHaveLength(3);
      const buttons = root.querySelectorAll<HTMLButtonElement>('[aria-label^="Remove route point"]');
      expect(buttons).toHaveLength(3);
      const remove = vi.spyOn(component.removeRoutePoint, 'emit');
      buttons[0].click();
      buttons[2].click();
      expect(remove.mock.calls).toEqual([[0], [2]]);
      expect(root.textContent).toMatch(/start/i);
      expect(root.textContent).toMatch(/finish/i);
    });

    it('keeps the minimum two points in edit mode', () => {
      setInputAndRender({ routePointsEditable: true, routeWaypoints: [[0, 0], [1, 0]] });
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelectorAll('.creator-route-points__list li')).toHaveLength(2);
      expect(root.querySelector('[aria-label^="Remove"]')).toBeNull();
    });

    it('shows live snapped points while drawing and lets an intermediate point be removed', () => {
      setInputAndRender({
        editing: false,
        routingEnabled: true,
        routeWaypoints: [
          [19.9, 50.0],
          [19.91, 50.01],
          [19.92, 50.02],
        ],
      });

      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelectorAll('.creator-route-points__list li')).toHaveLength(3);
      expect(root.querySelector('.creator-route-points__add')).toBeNull();
      const removeSpy = vi.spyOn(component.removeRoutePoint, 'emit');
      (root.querySelector('[aria-label="Remove route point 2"]') as HTMLButtonElement).click();
      expect(removeSpy).toHaveBeenCalledWith(1);
      expect(root.textContent).toMatch(/click the map to add points/i);
    });

    it('indicates which way the route point list can scroll only when it overflows', () => {
      setInputAndRender({ routeWaypoints: [[0, 0], [1, 0], [2, 0], [3, 0]] });
      const root = fixture.nativeElement as HTMLElement;
      const list = root.querySelector<HTMLOListElement>('.creator-route-points__list')!;
      Object.defineProperty(list, 'scrollHeight', { value: 118 });
      const hint = (top: number, height = 88) => {
        Object.defineProperty(list, 'clientHeight', { value: height, configurable: true });
        list.scrollTop = top;
        list.dispatchEvent(new Event('scroll'));
        fixture.detectChanges();
        return root.querySelector('.creator-route-points__hint')?.textContent?.trim();
      };
      expect(hint(0)).toBe('Scroll ↓');
      expect(hint(15)).toBe('Scroll ↕');
      expect(hint(30)).toBe('Scroll ↑');
      expect(hint(0, 118)).toBeUndefined();
    });

    it('labels only the final route point as Finish', () => {
      setInputAndRender({
        editing: false,
        routingEnabled: true,
        routeWaypoints: [
          [19.9, 50.0],
          [19.91, 50.01],
          [19.92, 50.02],
        ],
      });

      const labels = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
          '.creator-route-points__list small',
        ),
      ).map((element) => element.textContent?.trim());
      expect(labels).toEqual(['Start', 'Waypoint', 'Finish']);
    });

    it('emits add and remove route-point actions', () => {
      setInputAndRender({
        editing: true,
        routePointsEditable: true,
        routingEnabled: true,
        routeWaypoints: [
          [19.9, 50.0],
          [19.91, 50.01],
          [19.92, 50.02],
        ],
      });
      const addSpy = vi.spyOn(component.addRoutePoint, 'emit');
      const removeSpy = vi.spyOn(component.removeRoutePoint, 'emit');
      const root = fixture.nativeElement as HTMLElement;

      (root.querySelector('.creator-route-points__add') as HTMLButtonElement).click();
      (root.querySelector('[aria-label="Remove route point 2"]') as HTMLButtonElement).click();

      expect(addSpy).toHaveBeenCalledOnce();
      expect(removeSpy).toHaveBeenCalledWith(1);
    });

    it('keeps the Create Route title while enabling point editing for an unsaved draft', () => {
      setInputAndRender({
        editing: false,
        routePointsEditable: true,
        routingEnabled: true,
        routeWaypoints: [
          [19.9, 50.0],
          [19.91, 50.01],
          [19.92, 50.02],
        ],
      });

      const root = fixture.nativeElement as HTMLElement;
      expect(root.textContent).toMatch(/create route/i);
      expect(root.querySelector('.creator-route-points__add')).not.toBeNull();
    });
  });

  describe('save button enable logic', () => {
    function saveButton(): HTMLButtonElement {
      return (fixture.nativeElement as HTMLElement).querySelector('.creator-submit')!;
    }

    it('hides the footer in the empty state before any point is drawn', () => {
      setInputAndRender({ isDirty: false, canSave: false });
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('.creator-panel__footer')).toBeNull();
      expect(root.querySelector('.creator-submit')).toBeNull();
      expect(root.querySelector('.creator-empty')).not.toBeNull();
    });

    it('is disabled when canSave is false', () => {
      // Drawing but not yet savable: the footer renders with a disabled Save button.
      setInputAndRender({ isDirty: true, canSave: false });
      const btn = saveButton();
      expect(btn).toBeTruthy();
      expect(btn.disabled).toBe(true);
    });

    it('is disabled when canSave is true but the name is empty', () => {
      setInputAndRender({ isDirty: true, canSave: true });
      // Default state: name is empty, so the button must be disabled.
      expect(saveButton().disabled).toBe(true);
    });

    it('is enabled when canSave is true and a non-empty name is entered', () => {
      setInputAndRender({ isDirty: true, canSave: true });
      const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
        '#creator-name',
      )!;
      input.value = 'My Loop';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      expect(saveButton().disabled).toBe(false);
    });
  });

  describe('disabled-state helper text', () => {
    function helpText(): string | null {
      const el = (fixture.nativeElement as HTMLElement).querySelector('.creator-submit-help');
      return el ? el.textContent : null;
    }

    it('explains that drawing is required to enable saving', () => {
      // Drawing but not yet savable: the footer helper surfaces the "draw a route" reason.
      setInputAndRender({ isDirty: true, canSave: false });
      expect(helpText()).toMatch(/draw a route to enable saving/i);
    });

    it('explains that a name is required once the route is savable but unnamed', () => {
      setInputAndRender({ isDirty: true, canSave: true });
      expect(helpText()).toMatch(/add a name to save/i);

      // Once a name is typed, Save is enabled and the helper disappears.
      const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
        '#creator-name',
      )!;
      input.value = 'X';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(helpText()).toBeNull();
    });
  });

  describe('name validation', () => {
    function nameInput(): HTMLInputElement {
      return (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
        '#creator-name',
      )!;
    }

    function errorText(): string | null {
      const el = (fixture.nativeElement as HTMLElement).querySelector('.creator-error');
      return el ? el.textContent : null;
    }

    it('shows an error when the name is cleared', () => {
      setInputAndRender({ canSave: true });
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
      setInputAndRender({ isDirty: true, canSave: true });
      const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
        '#creator-name',
      )!;
      input.value = '  Morning Loop  ';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      const spy = vi.spyOn(component.saveRequested, 'emit');
      (
        (fixture.nativeElement as HTMLElement).querySelector('.creator-submit') as HTMLButtonElement
      ).click();

      expect(spy).toHaveBeenCalledOnce();
      const result = spy.mock.calls[0][0];
      expect(result).toBeDefined();
      expect(result!.name).toBe('Morning Loop'); // trimmed
      expect(result!.sportType).toBe('Ride'); // default
      expect(result!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('does not emit when the name is empty even if the handler is called directly', () => {
      setInputAndRender({ isDirty: true, canSave: true });
      // Name stays empty (default). The button should be disabled, but even if a parent forced a
      // call, the handler guards against an empty name.
      const spy = vi.spyOn(component.saveRequested, 'emit');
      const btn = (fixture.nativeElement as HTMLElement).querySelector(
        '.creator-submit',
      ) as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      (component as unknown as { onSubmit: () => void }).onSubmit();
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('collapse behavior (auto-compact)', () => {
    it('renders the full panel by default', () => {
      setInputAndRender({ isDirty: false });
      expect(fixture.nativeElement.querySelector('.creator-pill')).toBeNull();
      expect(fixture.nativeElement.querySelector('.creator-empty')).not.toBeNull();
    });

    it('auto-collapses while drawing when autoCompactWhileDrawing is enabled', () => {
      setInputAndRender({ autoCompactWhileDrawing: true, isDirty: true, canSave: false });
      // ngAfterViewChecked sets autoCollapsed; trigger a detection pass.
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.creator-pill')).not.toBeNull();
    });

    it('does not auto-collapse once the route is savable (form needs to be reachable)', () => {
      setInputAndRender({ autoCompactWhileDrawing: true, isDirty: true, canSave: true });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.creator-pill')).toBeNull();
      expect(fixture.nativeElement.querySelector('#creator-name')).not.toBeNull();
    });
  });
});
