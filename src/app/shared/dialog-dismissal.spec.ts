import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { Subject } from 'rxjs';
import { ConfirmService } from './confirm.service';
import { injectDialogDismissal } from './dialog-dismissal';

describe('form dialog dismissal', () => {
  function setup(changed: boolean) {
    const keys = new Subject<KeyboardEvent>();
    const clicks = new Subject<MouseEvent>();
    const close = vi.fn();
    const confirm = vi.fn().mockResolvedValue(false);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: MatDialogRef,
          useValue: { close, keydownEvents: () => keys, backdropClick: () => clicks },
        },
        { provide: ConfirmService, useValue: { confirm } },
      ],
    });
    const dismiss = TestBed.runInInjectionContext(() => injectDialogDismissal(() => changed));
    return { keys, clicks, close, confirm, dismiss };
  }

  it('closes unchanged forms on Escape without a prompt', () => {
    const { keys, close, confirm } = setup(false);
    keys.next(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('protects unsaved changes on backdrop click and ignores repeated dismissals', async () => {
    const { clicks, close, confirm, dismiss } = setup(true);
    clicks.next(new MouseEvent('click'));
    await dismiss();
    expect(confirm).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    confirm.mockResolvedValue(true);
    await dismiss();
    expect(close).toHaveBeenCalledOnce();
  });
});
