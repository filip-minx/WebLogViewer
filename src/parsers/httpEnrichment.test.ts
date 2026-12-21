import { describe, it, expect } from 'vitest';
import { enrichHttpEntry, isHttpLogFile, withHttpColumns } from './httpEnrichment';
import type { ParsedLogEntry, ColumnDef } from '../models/types';

const e = (message: string): ParsedLogEntry => ({ rowId: 'r', lineNumber: 1, raw: message, message, fields: { message } });

describe('isHttpLogFile', () => {
  it('matches http in the file name, case-insensitive', () => {
    expect(isHttpLogFile('Users/x/data/http.log')).toBe(true);
    expect(isHttpLogFile('archive/http.trace_75.log')).toBe(true);
    expect(isHttpLogFile('updateSchedulerhttp.log')).toBe(true);
    expect(isHttpLogFile('C:\\logs\\HTTP.log')).toBe(true);
    expect(isHttpLogFile('service.log')).toBe(false);
    expect(isHttpLogFile('http-dir/service.log')).toBe(false); // only the base name counts
  });
});

describe('enrichHttpEntry', () => {
  it('splits method, status and type', () => {
    const r = enrichHttpEntry(e('[Post: 202 Accepted] - telemetry - '));
    expect(r.fields).toMatchObject({ httpMethod: 'POST', httpStatus: '202 Accepted', httpType: 'telemetry' });
    expect(r.message).toBe('');
  });

  it('keeps the remainder and continuation lines as the message', () => {
    const r = enrichHttpEntry(e('[Get: 0 0] - GetReleaseVersions - Request timed out after 2.2 seconds.\n{\n  "a": 1\n}'));
    expect(r.fields).toMatchObject({ httpMethod: 'GET', httpStatus: '0 (no response)', httpType: 'GetReleaseVersions' });
    expect(r.message).toBe('Request timed out after 2.2 seconds.\n{\n  "a": 1\n}');
    expect(r.fields.message).toBe(r.message);
  });

  it('drops the empty first line when only the prefix is on it', () => {
    const r = enrichHttpEntry(e('[Get: 200 OK] - notifications - \n{\n  "a": 1\n}'));
    expect(r.message).toBe('{\n  "a": 1\n}');
  });

  it('handles dotted types', () => {
    expect(enrichHttpEntry(e('[Post: 200 OK] - dnsplus.token - ')).fields.httpType).toBe('dnsplus.token');
  });

  it('leaves fields empty for the malformed "[ :  ]" line', () => {
    const r = enrichHttpEntry(e('[ :  ] -   - Could not log HTTP request.System.ArgumentNullException'));
    expect(r.fields.httpMethod).toBeUndefined();
    expect(r.fields.httpStatus).toBeUndefined();
    expect(r.fields.httpType).toBeUndefined();
    expect(r.message).toBe('Could not log HTTP request.System.ArgumentNullException');
  });

  it('ignores messages without the prefix', () => {
    const r = enrichHttpEntry(e('plain message'));
    expect(r.message).toBe('plain message');
    expect(r.fields.httpMethod).toBeUndefined();
  });
});

describe('withHttpColumns', () => {
  it('inserts Method/Status/Type between Source and Message', () => {
    const cols: ColumnDef[] = ['timestamp', 'level', 'source', 'message'].map(id => ({ id, header: id, type: 'text' }));
    expect(withHttpColumns(cols).map(c => c.header)).toEqual(['timestamp', 'level', 'source', 'Method', 'Status', 'Type', 'message']);
  });
});
