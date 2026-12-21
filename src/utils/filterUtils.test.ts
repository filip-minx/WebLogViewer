import { describe, it, expect } from 'vitest';
import { applyFilters, isFilterEmpty, toSetFilter } from './filterUtils';
import type { ParsedLogEntry, FilterState } from '../models/types';

function entry(message: string): ParsedLogEntry {
  return {
    rowId: '1',
    lineNumber: 1,
    raw: message,
    message,
    fields: {},
  };
}

const entries = [
  entry('Connection refused'),
  entry('Timeout after 5000ms'),
  entry('Connection established'),
];

describe('applyFilters — text filter', () => {
  it('plain string: substring match (case-insensitive)', () => {
    const state: FilterState = {
      globalSearch: '',
      columnFilters: { message: 'connection' },
    };
    const result = applyFilters(entries, state);
    expect(result).toHaveLength(2);
    expect(result.map(e => e.message)).toEqual(['Connection refused', 'Connection established']);
  });

  it('TextFilterValue isRegex:false: same as plain substring', () => {
    const state: FilterState = {
      globalSearch: '',
      columnFilters: { message: { pattern: 'connection', isRegex: false } },
    };
    const result = applyFilters(entries, state);
    expect(result).toHaveLength(2);
  });

  it('TextFilterValue isRegex:true: filters by regex', () => {
    const state: FilterState = {
      globalSearch: '',
      columnFilters: { message: { pattern: '^Conn', isRegex: true } },
    };
    const result = applyFilters(entries, state);
    expect(result).toHaveLength(2); // both start with Conn
  });

  it('regex: case-insensitive flag i supported', () => {
    const state: FilterState = {
      globalSearch: '',
      columnFilters: { message: { pattern: 'timeout', isRegex: true } },
    };
    const result = applyFilters(entries, state);
    expect(result).toHaveLength(1);
    expect(result[0].message).toBe('Timeout after 5000ms');
  });

  it('invalid regex: returns no matches (does not throw)', () => {
    const state: FilterState = {
      globalSearch: '',
      columnFilters: { message: { pattern: '[invalid', isRegex: true } },
    };
    expect(() => applyFilters(entries, state)).not.toThrow();
    const result = applyFilters(entries, state);
    expect(result).toHaveLength(0);
  });

  it('empty pattern with isRegex:true: matches everything', () => {
    const state: FilterState = {
      globalSearch: '',
      columnFilters: { message: { pattern: '', isRegex: true } },
    };
    // { pattern: '', isRegex: true } is kept in FilterState (regex toggle on, no pattern yet)
    // applyFilters must treat an empty pattern as a pass-through
    const result = applyFilters(entries, state);
    expect(result).toHaveLength(3);
  });
});

describe('applyFilters — source multiselect filter', () => {
  function sourceEntry(source: string): ParsedLogEntry {
    return {
      rowId: source,
      lineNumber: 1,
      raw: source,
      source,
      fields: {},
    };
  }

  const sourceEntries = [
    sourceEntry('AuthService'),
    sourceEntry('PaymentService'),
    sourceEntry('UserService'),
  ];

  it('empty selection: shows all entries (no key and empty array both pass through)', () => {
    const stateNoKey: FilterState = { globalSearch: '', columnFilters: {} };
    expect(applyFilters(sourceEntries, stateNoKey)).toHaveLength(3);

    const stateEmptyArray: FilterState = { globalSearch: '', columnFilters: { source: [] } };
    expect(applyFilters(sourceEntries, stateEmptyArray)).toHaveLength(3);
  });

  it('single selection: shows only matching entries', () => {
    const state: FilterState = {
      globalSearch: '',
      columnFilters: { source: ['AuthService'] },
    };
    const result = applyFilters(sourceEntries, state);
    expect(result).toHaveLength(1);
    expect(result[0].source).toBe('AuthService');
  });

  it('multiple selections: shows all matching entries', () => {
    const state: FilterState = {
      globalSearch: '',
      columnFilters: { source: ['AuthService', 'UserService'] },
    };
    const result = applyFilters(sourceEntries, state);
    expect(result).toHaveLength(2);
    expect(result.map(e => e.source)).toEqual(['AuthService', 'UserService']);
  });

  it('selection with no match: returns empty', () => {
    const state: FilterState = {
      globalSearch: '',
      columnFilters: { source: ['UnknownService'] },
    };
    const result = applyFilters(sourceEntries, state);
    expect(result).toHaveLength(0);
  });
});

describe('applyFilters — source include/exclude filter', () => {
  const src = (source: string): ParsedLogEntry => ({ rowId: source, lineNumber: 1, raw: source, source, fields: {} });
  const rows = [src('Net'), src('Ui'), src('Svc'), src('Net')];
  const run = (f: FilterState['columnFilters']['source']) =>
    applyFilters(rows, { globalSearch: '', columnFilters: { source: f } }).map(e => e.source);

  it('include keeps only the selected sources', () => {
    expect(run({ include: ['Net'], exclude: [] })).toEqual(['Net', 'Net']);
  });

  it('exclude keeps everything but the selected sources', () => {
    expect(run({ include: [], exclude: ['Net'] })).toEqual(['Ui', 'Svc']);
  });

  it('include and exclude combine', () => {
    expect(run({ include: ['Net', 'Ui'], exclude: ['Ui'] })).toEqual(['Net', 'Net']);
  });

  it('legacy string[] still works as include list', () => {
    expect(run(['Svc'])).toEqual(['Svc']);
  });
});

describe('isFilterEmpty / toSetFilter', () => {
  it('detects empty values of every shape', () => {
    expect(isFilterEmpty(undefined)).toBe(true);
    expect(isFilterEmpty('')).toBe(true);
    expect(isFilterEmpty([])).toBe(true);
    expect(isFilterEmpty({ include: [], exclude: [] })).toBe(true);
    expect(isFilterEmpty({ pattern: '', isRegex: false })).toBe(true);
    expect(isFilterEmpty({ start: '', end: '' })).toBe(true);
    expect(isFilterEmpty({ include: [], exclude: ['a'] })).toBe(false);
    expect(isFilterEmpty({ pattern: 'x', isRegex: false })).toBe(false);
    expect(isFilterEmpty(['a'])).toBe(false);
  });

  it('normalises legacy arrays', () => {
    expect(toSetFilter(['a'])).toEqual({ include: ['a'], exclude: [] });
    expect(toSetFilter(undefined)).toEqual({ include: [], exclude: [] });
  });
});
