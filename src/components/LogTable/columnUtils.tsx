// Convert ColumnDef to TanStack Table columns

import React from 'react';
import { createColumnHelper } from '@tanstack/react-table';
import type { ColumnDef as AppColumnDef } from '../../models/types';
import type { ParsedLogEntry } from '../../models/types';
import { truncateText } from '../../utils/textUtils';
import { formatTimestamp } from '../../utils/dateUtils';
import { HTTP_STATUS_COL } from '../../parsers/httpEnrichment';

const columnHelper = createColumnHelper<ParsedLogEntry>();

export function createTableColumns(columns: AppColumnDef[]) {
  return columns.map(col => {
    return columnHelper.accessor(
      row => {
        // Get value from row
        if (col.id in row) {
          return (row as any)[col.id];
        }
        if (col.id.startsWith('fields.')) {
          const fieldName = col.id.substring(7);
          return row.fields[fieldName];
        }
        return null;
      },
      {
        id: col.id,
        header: col.header,
        cell: info => {
          const value = info.getValue();

          if (value === null || value === undefined) {
            return <span className="null-value">—</span>;
          }

          // Format based on type
          if (col.type === 'timestamp') {
            return formatTimestamp(String(value));
          }

          if (col.type === 'number') {
            return Number(value).toLocaleString();
          }

          if (col.id === 'level') {
            return (
              <span className={`level-badge level-${String(value).toLowerCase()}`}>
                {String(value)}
              </span>
            );
          }

          const strValue = String(value);

          if (col.id === HTTP_STATUS_COL) {
            const code = parseInt(strValue, 10);
            const cls = code >= 200 && code < 300 ? 'ok' : code >= 300 && code < 400 ? 'redirect' : 'error';
            return <span className={`http-status http-status-${cls}`}>{strValue}</span>;
          }

          // Truncate long text
          if (col.type === 'text' && strValue.length > 100) {
            return <span title={strValue}>{truncateText(strValue, 100)}</span>;
          }

          return strValue;
        },
        size: col.width ?? (col.id === 'message' ? 500 : 200),
        minSize: 60,
        maxSize: 2000,
        enableResizing: true,
      }
    );
  });
}
