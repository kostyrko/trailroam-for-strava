import { describe, expect, it } from 'vitest';
import { parseTrailMark } from './trail-mark';

describe('parseTrailMark', () => {
  it('reads the classic stripe', () => {
    expect(parseTrailMark('red:white:red_bar')).toEqual({
      surround: 'red', background: 'white', backgroundShape: '', shapes: [{ color: 'red', shape: 'bar' }], text: '', textColor: 'black',
    });
  });

  it('reads shapes with a longer name, two shapes and a text', () => {
    expect(parseTrailMark('red:yellow:white_diamond_line:blue_dot:E3:black')).toMatchObject({
      background: 'yellow',
      shapes: [{ color: 'white', shape: 'diamond_line' }, { color: 'blue', shape: 'dot' }],
      text: 'E3', textColor: 'black',
    });
  });

  it('reads a text with or without the empty shape before it', () => {
    expect(parseTrailMark('yellow:yellow_circle::2:yellow')).toMatchObject({
      background: 'yellow', backgroundShape: 'circle', shapes: [], text: '2', textColor: 'yellow',
    });
    expect(parseTrailMark('black:black:X29:white')).toMatchObject({ shapes: [], text: 'X29', textColor: 'white' });
  });

  it('reads a trail number without a colour', () => {
    expect(parseTrailMark('red:red:white_bar:102A')).toMatchObject({
      background: 'red', shapes: [{ color: 'white', shape: 'bar' }], text: '102A', textColor: 'black',
    });
    expect(parseTrailMark('green:white:blue_bar:green_turned_T').shapes).toHaveLength(2);
  });

  it('copes with empty fields and shapes without a colour', () => {
    expect(parseTrailMark('white:white_frame:blue_upper:orange_lower::')).toMatchObject({
      backgroundShape: 'frame', shapes: [{ color: 'blue', shape: 'upper' }, { color: 'orange', shape: 'lower' }], text: '',
    });
    expect(parseTrailMark('yellow::yellow_diamond').background).toBe('white');
    expect(parseTrailMark('blue:blue:shell_modern').shapes).toEqual([{ color: 'yellow', shape: 'shell_modern' }]);
    expect(parseTrailMark('white:white_round::V:white').surround).toBe('black');
    expect(parseTrailMark('red').shapes).toEqual([]);
  });
});
