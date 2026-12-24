// Filter utility functions

import type { ParsedLogEntry, FilterState, FilterValue, TextFilterValue, SetFilterValue } from '../models/types';
import { parseTimestamp } from './dateUtils';

export function applyFilters(
  entries: ParsedLogEntry[],
  filterState: FilterState
): ParsedLogEntry[] {
  let filtered = entries;

  // Apply column filters
  for (const [columnId, filterValue] of Object.entries(filterState.columnFilters)) {
    if (!filterValue) continue;

    // Hoist regex compilation out of per-row callback
    let compiledRegex: RegExp | null = null;
    if (
      typeof filterValue === 'object' &&
      !Array.isArray(filterValue) &&
      'pattern' in filterValue &&
      'isRegex' in filterValue
    ) {
      const tfv = filterValue as TextFilterValue;
      if (tfv.isRegex && tfv.pattern) {
        try { compiledRegex = new RegExp(tfv.pattern, 'i'); } catch { compiledRegex = null; }
      }
    }

    filtered = filtered.filter(entry => {
      const value = getColumnValue(entry, columnId);

      if (typeof filterValue === 'string') {
        return String(value || '').toLowerCase().includes(filterValue.toLowerCase());
      }

      if (
        typeof filterValue === 'object' &&
        !Array.isArray(filterValue) &&
        'pattern' in filterValue &&
        'isRegex' in filterValue
      ) {
        const { pattern, isRegex } = filterValue as TextFilterValue;
        if (!pattern) return true;
        if (!isRegex) {
          return String(value || '').toLowerCase().includes(pattern.toLowerCase());
        }
        if (!compiledRegex) return false; // invalid regex
        return compiledRegex.test(String(value || ''));
      }

      if (Array.isArray(filterValue)) {
        if (filterValue.length === 0) return true;
        return filterValue.includes(String(value));
      }

      if (isSetFilter(filterValue)) {
        const v = String(value);
        if (filterValue.include.length > 0 && !filterValue.include.includes(v)) return false;
        return !filterValue.exclude.includes(v);
      }

      if (typeof filterValue === 'object') {
        // Range filter
        if ('min' in filterValue || 'max' in filterValue) {
          // Number range
          const numValue = Number(value);
          if (isNaN(numValue)) return false;
          if (filterValue.min !== undefined && numValue < filterValue.min) return false;
          if (filterValue.max !== undefined && numValue > filterValue.max) return false;
          return true;
        }

        if ('start' in filterValue || 'end' in filterValue) {
          // Date range
          const entryDate = parseTimestamp(String(value || ''));
          if (!entryDate) return false;

          const startDate = filterValue.start ? parseTimestamp(filterValue.start) : null;
          const endDate = filterValue.end ? parseTimestamp(filterValue.end) : null;

          if (startDate && entryDate < startDate) return false;
          if (endDate && entryDate > endDate) return false;
          return true;
        }
      }

      return true;
    });
  }

  return filtered;
}

export function isSetFilter(value: unknown): value is SetFilterValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    'include' in value && 'exclude' in value;
}

/** Read a source-column filter, accepting the legacy plain include list. */
export function toSetFilter(value: FilterValue | undefined): SetFilterValue {
  if (isSetFilter(value)) return value;
  if (Array.isArray(value)) return { include: value, exclude: [] };
  return { include: [], exclude: [] };
}

/** True when a filter value filters nothing and should be dropped from state. */
export function isFilterEmpty(value: FilterValue | undefined | null): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.length === 0;
  if (isSetFilter(value)) return value.include.length === 0 && value.exclude.length === 0;
  if ('pattern' in value) return !value.pattern;
  if ('start' in value || 'end' in value) return !value.start && !value.end;
  if ('min' in value || 'max' in value) return value.min === undefined && value.max === undefined;
  return true;
}

function getColumnValue(entry: ParsedLogEntry, columnId: string): any {
  // Direct properties
  if (columnId in entry) {
    return (entry as any)[columnId];
  }

  // Nested fields (e.g., fields.columnName)
  if (columnId.startsWith('fields.')) {
    const fieldName = columnId.substring(7);
    return entry.fields[fieldName];
  }

  return null;
}

export function entryMatchesSearch(entry: ParsedLogEntry, search: string): boolean {
  const term = search.toLowerCase();
  return [
    entry.raw,
    entry.message,
    entry.source,
    entry.level,
    Object.values(entry.fields).join(' '),
  ].join(' ').toLowerCase().includes(term);
}

export function getUniqueEnumValues(
  entries: ParsedLogEntry[],
  columnId: string
): string[] {
  const values = new Set<string>();

  for (const entry of entries) {
    const value = getColumnValue(entry, columnId);
    if (value !== null && value !== undefined) {
      values.add(String(value));
    }
  }

  return Array.from(values).sort();
}
