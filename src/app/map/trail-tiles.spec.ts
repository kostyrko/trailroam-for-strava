import { describe, expect, it } from 'vitest';
import { clipLine, tileList } from './trail-tiles';

describe('trail tiles', () => {
  it('unpacks the tile list', () => {
    expect(tileList([2270, 1390, 0, 1, 1, -1])).toEqual([[2270, 1390], [2270, 1391], [2271, 1390]]);
  });

  it('cuts lines at the edge of the tile', () => {
    expect(clipLine([[-10, 50], [110, 50]], 100)).toEqual([[[0, 50], [100, 50]]]);
    expect(clipLine([[10, 10], [20, 20], [30, 10]], 100)).toEqual([[[10, 10], [20, 20], [30, 10]]]);
    expect(clipLine([[50, 50], [150, 50], [150, 80], [50, 80]], 100)).toEqual([[[50, 50], [100, 50]], [[100, 80], [50, 80]]]);
    expect(clipLine([[-10, 5], [-5, 90]], 100)).toEqual([]);
  });
});
