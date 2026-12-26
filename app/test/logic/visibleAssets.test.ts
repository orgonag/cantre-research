import { describe, expect, it } from 'vitest';
import type { NetworkAsset } from '@cantre/core';
import { ASSET_KINDS, nearestMarker, visibleAssets } from '../../src/logic/visibleAssets.js';

const bounds = { west: -110, east: -100, south: 50, north: 55 };
const asset = (i: number): NetworkAsset => ({
  id: String(i),
  name: null,
  kind: i % 2 ? 'bridge' : 'crossing',
  posted: null,
  positions: [],
  at: { lat: 52, lon: -106 + i / 10000 },
});
describe('visible map assets', () => {
  it('caps the same distance-ordered collection at 100 without modifying the network', () => {
    const input = Array.from({ length: 150 }, (_, i) => asset(149 - i));
    const output = visibleAssets(input, ASSET_KINDS, { lat: 52, lon: -106 }, bounds);
    expect(output).toHaveLength(100);
    expect(output[0]?.id).toBe('0');
    expect(output[99]?.id).toBe('99');
    expect(input[0]?.id).toBe('149');
  });
  it('filters disabled kinds and offscreen features before applying the limit', () => {
    const outside = { ...asset(0), at: { lat: 60, lon: -106 } };
    expect(
      visibleAssets([outside, asset(1), asset(2)], ['bridge'], { lat: 52, lon: -106 }, bounds).map(
        (a) => a.id,
      ),
    ).toEqual(['1']);
  });
  it('leaves out what lies past any one edge of the view', () => {
    const at = (id: string, lat: number, lon: number): NetworkAsset => ({
      ...asset(0),
      id,
      at: { lat, lon },
    });
    const all = [
      at('inside', 52, -106),
      at('north', 56, -106),
      at('south', 49, -106),
      at('east', 52, -99),
      at('west', 52, -111),
    ];
    const shown = visibleAssets(all, ASSET_KINDS, { lat: 52, lon: -106 }, bounds);
    expect(shown.map((a) => a.id)).toEqual(['inside']);
  });
  it('resolves companies after clipping to the viewport but before the marker limit', () => {
    const input = Array.from({ length: 101 }, (_, i) => asset(i));
    input.push({ ...asset(101), at: { lat: 60, lon: -106 } });
    const checked: string[] = [];
    const result = visibleAssets(input, ASSET_KINDS, asset(0).at, bounds, (item) => {
      checked.push(item.id);
      return item.id === '100';
    });
    expect(checked).not.toContain('101');
    expect(result.map((item) => item.id)).toEqual(['100']);
  });
  it('changes the ordering with the exploration center', () => {
    expect(
      visibleAssets([asset(0), asset(100)], ASSET_KINDS, asset(100).at, bounds).map((a) => a.id),
    ).toEqual(['100', '0']);
  });
});

describe('the marker under a tap', () => {
  const marker = (id: unknown, x: number, type: 'Point' | 'LineString' = 'Point') => ({
    properties: { id },
    geometry:
      type === 'Point'
        ? { type, coordinates: [x, 0] }
        : { type, coordinates: [[x, 0] as [number, number]] },
  });
  /** The tap is at 0 and one degree is one pixel. */
  const px = ([lon]: readonly [number, number]) => Math.abs(lon);

  it('is the nearest one on the screen, whatever order they are drawn in', () => {
    const drawn = [marker('far', 9), marker('near', -2), marker('middle', 4)];
    expect(nearestMarker(drawn, px)).toBe('near');
    expect(nearestMarker([...drawn].reverse(), px)).toBe('near');
  });
  it('is the one with the lower id when two are equally near', () => {
    expect(nearestMarker([marker('b', 3), marker('a', -3)], px)).toBe('a');
  });
  it('is none when nothing usable was drawn there', () => {
    expect(nearestMarker([], px)).toBeNull();
    expect(nearestMarker([marker(7, 1), marker('line', 0, 'LineString')], px)).toBeNull();
  });
});
