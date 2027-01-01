import { TestBed } from '@angular/core/testing';
import { ExtensionBridgeService } from '../extension/extension-bridge.service';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import type { SettingsRecord } from '../storage/storage.models';
import { BackupReminderService, nextReminderAt } from './backup-reminder.service';

const local = (day: number, hours: number, minutes = 0) => new Date(2026, 5, day, hours, minutes);

describe('BackupReminderService', () => {
  let saved: SettingsRecord;
  const bridge = { scheduleBackupBadge: vi.fn() };
  let service: BackupReminderService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(local(10, 12));
    saved = { id: 'default', mapProvider: 'openfreemap', createdAt: '', updatedAt: '' } as SettingsRecord;
    const settings = {
      get: async () => saved,
      getOrCreateDefault: async () => saved,
      put: async (record: SettingsRecord) => void (saved = record),
    };
    bridge.scheduleBackupBadge.mockReset();
    TestBed.configureTestingModule({
      providers: [
        { provide: TRAILROAM_REPOSITORIES, useValue: { settings } },
        { provide: ExtensionBridgeService, useValue: bridge },
      ],
    });
    service = TestBed.inject(BackupReminderService);
  });

  afterEach(() => vi.useRealTimers());

  it('keeps the chosen local time of day', () => {
    expect(nextReminderAt(local(10, 23, 50), 7, '18:30')).toBe(local(17, 18, 30).toISOString());
    // Across the change to summer time in Europe and the US.
    const next = new Date(nextReminderAt(new Date(2026, 2, 1, 9), 30, '18:30'));
    expect([next.getHours(), next.getMinutes()]).toEqual([18, 30]);
  });

  it('is off until the user turns it on', async () => {
    await service.start();
    expect(service.reminder()).toBeNull();
    expect(service.due()).toBe(false);
    expect(bridge.scheduleBackupBadge).toHaveBeenCalledWith(null);
  });

  it('becomes due at the chosen time while the app is open', async () => {
    await service.start();
    await service.set(7, '18:30');
    expect(saved.backupReminder?.nextAt).toBe(local(17, 18, 30).toISOString());
    expect(service.due()).toBe(false);
    vi.setSystemTime(local(17, 18, 29));
    vi.advanceTimersByTime(90_000);
    expect(service.due()).toBe(true);
  });

  it('starts a daily reminder today if the time is still ahead', async () => {
    await service.set(1, '18:30');
    expect(saved.backupReminder?.nextAt).toBe(local(10, 18, 30).toISOString());
    await service.set(1, '08:00');
    expect(saved.backupReminder?.nextAt).toBe(local(11, 8).toISOString());
  });

  it('starts over after a backup', async () => {
    await service.set(7, '18:30');
    vi.setSystemTime(local(18, 9));
    await service.backupSaved();
    expect(service.due()).toBe(false);
    expect(service.lastBackupAt()).toBe(local(18, 9).toISOString());
    expect(saved.backupReminder?.nextAt).toBe(local(25, 18, 30).toISOString());
  });

  it('asks again tomorrow, and can be turned off', async () => {
    await service.set(7, '18:30');
    vi.setSystemTime(local(17, 20));
    await service.load();
    expect(service.due()).toBe(true);
    await service.remindTomorrow();
    expect(saved.backupReminder).toEqual({ everyDays: 7, time: '18:30', nextAt: local(18, 18, 30).toISOString() });
    await service.turnOff();
    expect(service.reminder()).toBeNull();
    expect(bridge.scheduleBackupBadge).toHaveBeenLastCalledWith(null);
  });

  it('does not nag with an old date from a restored backup', async () => {
    saved = { ...saved, backupReminder: { everyDays: 7, time: '18:30', nextAt: local(1, 18, 30).toISOString() } };
    await service.backupRestored();
    expect(service.due()).toBe(false);
  });
});
