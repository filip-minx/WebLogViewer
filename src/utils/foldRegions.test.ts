import { describe, it, expect } from 'vitest';
import { computeFoldRegions, visibleLines } from './foldRegions';

const json = `Request failed.
{
  "request": {
    "url": "https://x/{id}",
    "body": null
  },
  "items": [
    { "a": 1 },
    {
      "b": "]"
    }
  ]
}`.split('\n');

describe('computeFoldRegions', () => {
  it('finds multi-line object and array blocks', () => {
    const r = computeFoldRegions(json);
    expect(r.get(1)).toBe(12);  // root object
    expect(r.get(2)).toBe(5);   // "request"
    expect(r.get(6)).toBe(11);  // "items" array
    expect(r.get(8)).toBe(10);  // nested object
    expect(r.has(7)).toBe(false); // single-line { "a": 1 }
    expect(r.has(0)).toBe(false);
  });

  it('ignores brackets inside strings, including escaped quotes', () => {
    expect(computeFoldRegions(['{ "s": "a\\"{[" ,', '}']).get(0)).toBe(1);
  });

  it('uses the outermost block when several open on one line', () => {
    expect(computeFoldRegions(['"body": [{', '  "a": 1', '}, {', '  "b": 2', '}]']).get(0)).toBe(4);
  });

  it('survives unbalanced / truncated text', () => {
    expect(computeFoldRegions(['} ] stray', '{', '  "open": [', '  1,']).size).toBe(0);
  });
});

describe('visibleLines', () => {
  it('hides a collapsed region and keeps nested state when expanded', () => {
    const r = computeFoldRegions(json);
    const all = visibleLines(json.length, r, new Set());
    expect(all).toHaveLength(json.length);
    const collapsedRequest = visibleLines(json.length, r, new Set([2]));
    expect(collapsedRequest.map(l => l.index)).toEqual([0, 1, 2, 6, 7, 8, 9, 10, 11, 12]);
    expect(collapsedRequest[2]).toEqual({ index: 2, foldEnd: 5, collapsed: true });
    // collapsing the root hides everything inside, including other collapsed regions
    expect(visibleLines(json.length, r, new Set([1, 2])).map(l => l.index)).toEqual([0, 1]);
  });
});
