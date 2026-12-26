import { DataRefreshService, SYNC_STALL_MS } from './data-refresh.service';

describe('DataRefreshService sync progress', () => {
  let service: DataRefreshService;

  beforeEach(() => {
    vi.useFakeTimers();
    service = new DataRefreshService();
  });

  afterEach(() => vi.useRealTimers());

  it('should show the latest step and count', () => {
    service.updateSync('Downloading routes (3/10)...', { done: 3, total: 10 });

    expect(service.syncInProgress()).toBe(true);
    expect(service.syncProgressLabel()).toBe('Downloading routes (3/10)...');
    expect(service.syncProgressCount()).toEqual({ done: 3, total: 10 });
  });

  it('should flag a silent sync until the next update', () => {
    service.startSync('Opening Strava...');
    vi.advanceTimersByTime(SYNC_STALL_MS - 1);
    expect(service.syncStalled()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(service.syncStalled()).toBe(true);

    service.updateSync('Fetching your activities from Strava...');
    expect(service.syncStalled()).toBe(false);
  });

  it('should reset everything when the sync completes', () => {
    service.updateSync('Downloading routes...', { done: 1, total: 2 });
    service.completeSync();
    vi.advanceTimersByTime(SYNC_STALL_MS);

    expect(service.syncInProgress()).toBe(false);
    expect(service.syncStalled()).toBe(false);
    expect(service.syncProgressLabel()).toBeNull();
    expect(service.syncProgressCount()).toBeNull();
  });
});
