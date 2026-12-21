// HTTP log enrichment: for files whose name contains "http", split the message
// prefix  "[Post: 202 Accepted] - telemetry - rest"  into Method / Status / Type
// columns placed between Source and Message.

import type { ColumnDef, ParsedLogEntry } from '../models/types';

export const HTTP_METHOD_COL = 'fields.httpMethod';
export const HTTP_STATUS_COL = 'fields.httpStatus';
export const HTTP_TYPE_COL = 'fields.httpType';

const HTTP_COLUMNS: ColumnDef[] = [
  { id: HTTP_METHOD_COL, header: 'Method', type: 'text', filterMode: 'searchable-multiselect', width: 80 },
  { id: HTTP_STATUS_COL, header: 'Status', type: 'text', filterMode: 'searchable-multiselect', width: 140 },
  { id: HTTP_TYPE_COL, header: 'Type', type: 'text', filterMode: 'searchable-multiselect', width: 170 },
];

// "[Method: Code Text] - type - rest"   (rest may be empty; continuation lines follow)
const PREFIX = /^\[([^\]:]*):([^\]]*)\]\s-\s(.*?)\s-\s?(.*)$/;

export function isHttpLogFile(fileName: string): boolean {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  return /http/i.test(base);
}

/** Insert the HTTP columns after Source (or before Message if there is no Source). */
export function withHttpColumns(columns: ColumnDef[]): ColumnDef[] {
  if (!columns.some(c => c.id === 'message')) return columns;
  const at = columns.findIndex(c => c.id === 'source');
  const index = at >= 0 ? at + 1 : columns.findIndex(c => c.id === 'message');
  return [...columns.slice(0, index), ...HTTP_COLUMNS, ...columns.slice(index)];
}

function normalizeStatus(status: string): string {
  // Failed requests are logged as "[Get: 0 0]"
  if (/^0(\s+0)?$/.test(status)) return '0 (no response)';
  return status;
}

/** Mutates and returns the entry; entries without the prefix are left untouched. */
export function enrichHttpEntry(entry: ParsedLogEntry): ParsedLogEntry {
  const message = entry.message;
  if (!message) return entry;
  const nl = message.indexOf('\n');
  const firstLine = nl === -1 ? message : message.slice(0, nl);
  const m = PREFIX.exec(firstLine);
  if (!m) return entry;

  const method = m[1].trim().toUpperCase();
  const status = m[2].trim();
  const type = m[3].trim();
  if (method) entry.fields.httpMethod = method;
  if (status) entry.fields.httpStatus = normalizeStatus(status);
  if (type) entry.fields.httpType = type;

  const tail = m[4].trimEnd();
  const body = nl === -1 ? '' : message.slice(nl + 1);
  // Drop the now-empty first line so the message starts with the body
  const rest = tail && body ? `${tail}\n${body}` : tail || body;
  entry.message = rest;
  entry.fields.message = rest;
  return entry;
}
