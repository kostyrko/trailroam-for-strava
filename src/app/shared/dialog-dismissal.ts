import { inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialogRef } from '@angular/material/dialog';
import { ConfirmService } from './confirm.service';

/** Keep all dismissal paths separate from a successful save. */
export function injectDialogDismissal(hasChanges: () => boolean) {
  const ref = inject(MatDialogRef);
  const confirm = inject(ConfirmService);
  let pending = false;
  const dismiss = async () => {
    if (pending) return;
    pending = true;
    try {
      if (
        !hasChanges() ||
        (await confirm.confirm({
          title: 'Discard changes?',
          message: 'Your unsaved changes will be lost.',
          confirmLabel: 'Discard changes',
          danger: true,
        }))
      ) {
        ref.close();
      }
    } finally {
      pending = false;
    }
  };

  ref
    .backdropClick()
    .pipe(takeUntilDestroyed())
    .subscribe(() => void dismiss());
  ref
    .keydownEvents()
    .pipe(takeUntilDestroyed())
    .subscribe((event) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        void dismiss();
      }
    });
  return dismiss;
}

function formDialog(width: number, ariaLabelledBy: string) {
  return {
    width: width + 'px',
    maxWidth: 'calc(100vw - 32px)',
    ariaLabelledBy,
    autoFocus: 'input',
    disableClose: true,
  };
}

export const formDialogs = {
  place: formDialog(370, 'save-place-title'),
  edit: formDialog(370, 'edit-title'),
  import: formDialog(720, 'import-title'),
  trail: formDialog(520, 'trail-title'),
};
