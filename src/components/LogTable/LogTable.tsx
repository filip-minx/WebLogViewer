import React, { useRef, useMemo, useState, useLayoutEffect } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  flexRender,
  ColumnResizeMode,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { ParsedLogEntry, ColumnDef, FilterState } from '../../models/types';
import { createTableColumns } from './columnUtils';
import { ColumnFilterPopup } from '../ColumnFilterPopup/ColumnFilterPopup';
import { ScrollbarMinimap } from './ScrollbarMinimap';
import { entryMatchesSearch, isFilterEmpty } from '../../utils/filterUtils';

export interface LogViewState {
  scrollTop: number;
  focusedIndex: number;
}

interface LogTableProps {
  entries: ParsedLogEntry[];
  allEntries: ParsedLogEntry[];
  columns: ColumnDef[];
  filterState: FilterState;
  onFilterChange: (filterState: FilterState) => void;
  onRowSelect: (entry: ParsedLogEntry) => void;
  searchHighlight?: string;
  scrollToRowIndex?: number;
  autoScroll?: boolean;
  isLoading?: boolean;
  /** Identity of the current view (workspace + selected files). */
  viewId?: string;
  /** Previously saved scroll/selection for `viewId`, restored once its rows render. */
  savedViewState?: LogViewState;
  onViewStateChange?: (viewId: string, state: LogViewState) => void;
}


export const LogTable: React.FC<LogTableProps> = ({
  entries,
  allEntries,
  columns,
  filterState,
  onFilterChange,
  onRowSelect,
  searchHighlight,
  scrollToRowIndex,
  autoScroll = false,
  isLoading = false,
  viewId,
  savedViewState,
  onViewStateChange,
}) => {
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const tableHeaderRef = useRef<HTMLTableSectionElement>(null);
  const [focusedRowIndex, setFocusedRowIndex] = useState<number>(-1);
  const [headerHeight, setHeaderHeight] = useState<number>(0);
  const [filterPopup, setFilterPopup] = useState<{
    column: ColumnDef;
    anchorElement: HTMLElement;
  } | null>(null);

  const tableColumns = useMemo(() => createTableColumns(columns), [columns]);
  const [columnResizeMode] = useState<ColumnResizeMode>('onChange');
  const [columnSizing, setColumnSizing] = useState<Record<string, number>>(() => {
    const stored = localStorage.getItem('weblog-column-sizing');
    return stored ? JSON.parse(stored) : {};
  });

  const table = useReactTable({
    data: entries,
    columns: tableColumns,
    getCoreRowModel: getCoreRowModel(),
    columnResizeMode,
    columnResizeDirection: 'ltr',
    enableColumnResizing: true,
    state: {
      columnSizing,
    },
    onColumnSizingChange: setColumnSizing,
  });

  const { rows } = table.getRowModel();

  // Virtualizer
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => tableContainerRef.current,
    estimateSize: () => 27,
    overscan: 10,
  });

  // ---- Per-view scroll/selection memory ----
  // The view whose state has been restored; scroll events are only recorded for it,
  // so the scrollTop reset while a view's rows are cleared can't overwrite its saved state.
  const restoredViewRef = useRef<string | undefined>(undefined);
  const focusedIndexRef = useRef(focusedRowIndex);
  focusedIndexRef.current = focusedRowIndex;

  useLayoutEffect(() => {
    if (!viewId || rows.length === 0 || restoredViewRef.current === viewId) return;
    restoredViewRef.current = viewId;
    const el = tableContainerRef.current;
    const index = Math.min(savedViewState?.focusedIndex ?? 0, rows.length - 1);
    setFocusedRowIndex(index);
    onRowSelect(rows[index].original);
    if (el) el.scrollTop = savedViewState?.scrollTop ?? 0;
  }, [viewId, rows.length]);

  const reportViewState = (scrollTop: number, focusedIndex: number) => {
    if (!viewId || !onViewStateChange || restoredViewRef.current !== viewId || rows.length === 0) return;
    onViewStateChange(viewId, { scrollTop, focusedIndex });
  };

  React.useEffect(() => {
    reportViewState(tableContainerRef.current?.scrollTop ?? 0, focusedRowIndex);
  }, [focusedRowIndex]);

  const virtualRows = rowVirtualizer.getVirtualItems();
  const totalSize = rowVirtualizer.getTotalSize();

  const paddingTop = virtualRows.length > 0 ? virtualRows[0]?.start || 0 : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? totalSize - (virtualRows[virtualRows.length - 1]?.end || 0)
      : 0;

  // Handle keyboard navigation
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (rows.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const newIndex = Math.min(focusedRowIndex + 1, rows.length - 1);
        setFocusedRowIndex(newIndex);
        onRowSelect(rows[newIndex].original);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const newIndex = Math.max(focusedRowIndex - 1, 0);
        setFocusedRowIndex(newIndex);
        onRowSelect(rows[newIndex].original);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [focusedRowIndex, rows, onRowSelect]);

  // Measure header height
  React.useEffect(() => {
    if (tableHeaderRef.current) {
      const height = tableHeaderRef.current.offsetHeight;
      setHeaderHeight(height);
    }
  }, [columns]);

  // Persist column sizing to localStorage
  React.useEffect(() => {
    localStorage.setItem('weblog-column-sizing', JSON.stringify(columnSizing));
  }, [columnSizing]);

  // Auto-select first row on entries change
  React.useEffect(() => {
    if (rows.length > 0 && focusedRowIndex === -1) {
      setFocusedRowIndex(0);
      onRowSelect(rows[0].original);
    }
  }, [rows, focusedRowIndex, onRowSelect]);

  // Auto-scroll: when enabled, always follow the newest (last) row
  React.useEffect(() => {
    if (!autoScroll || rows.length === 0) return;
    const lastIndex = rows.length - 1;
    rowVirtualizer.scrollToIndex(lastIndex, { align: 'end' });
    setFocusedRowIndex(lastIndex);
    onRowSelect(rows[lastIndex].original);
  }, [autoScroll, rows.length]);

  // Scroll to and focus a row when driven externally (search nav)
  React.useEffect(() => {
    if (scrollToRowIndex == null || scrollToRowIndex < 0 || rows.length === 0) return;
    const clamped = Math.min(scrollToRowIndex, rows.length - 1);
    setFocusedRowIndex(clamped);
    rowVirtualizer.scrollToIndex(clamped, { align: 'center' });
    onRowSelect(rows[clamped].original);
  }, [scrollToRowIndex]);

  const handleRowClick = (index: number, entry: ParsedLogEntry) => {
    setFocusedRowIndex(index);
    onRowSelect(entry);
  };

  const handleColumnHeaderClick = (e: React.MouseEvent, columnId: string) => {
    e.stopPropagation();
    // Clicking the header of the open filter closes it (same as Escape)
    if (filterPopup?.column.id === columnId) {
      setFilterPopup(null);
      return;
    }
    const column = columns.find(c => c.id === columnId);
    if (column && column.filterMode) {
      setFilterPopup({
        column,
        anchorElement: e.currentTarget as HTMLElement,
      });
    }
  };

  const handleFilterChange = (columnId: string, value: any) => {
    const newColumnFilters = { ...filterState.columnFilters };

    if (isFilterEmpty(value)) {
      delete newColumnFilters[columnId];
    } else {
      newColumnFilters[columnId] = value;
    }

    onFilterChange({
      ...filterState,
      columnFilters: newColumnFilters,
    });
  };

  const handleScrollToPosition = (position: number) => {
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = position;
    }
  };


  const hasNoEntries = entries.length === 0;

  return (
    <div
      ref={tableContainerRef}
      className="log-table-container"
      onScroll={e => reportViewState(e.currentTarget.scrollTop, focusedIndexRef.current)}
    >
      <ScrollbarMinimap
        entries={entries}
        scrollElement={tableContainerRef.current}
        totalHeight={totalSize}
        headerHeight={headerHeight}
        onScrollToPosition={handleScrollToPosition}
        searchHighlight={searchHighlight}
      />
      <table className="log-table">
        <thead ref={tableHeaderRef}>
          {table.getHeaderGroups().map(headerGroup => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map(header => {
                const columnDef = columns.find(c => c.id === header.id);
                const hasFilter = columnDef?.filterMode && filterState.columnFilters[header.id];
                const isFilterable = columnDef?.filterMode;

                return (
                  <th
                    key={header.id}
                    style={{ width: header.getSize(), position: 'relative' }}
                    className={isFilterable ? 'filterable' : ''}
                    onClick={(e) => isFilterable && handleColumnHeaderClick(e, header.id)}
                  >
                    <div className="header-content">
                      {flexRender(header.column.columnDef.header, header.getContext())}
                      {hasFilter && <span className="filter-indicator">●</span>}
                    </div>
                    {header.column.getCanResize() && (
                      <div
                        onMouseDown={header.getResizeHandler()}
                        onTouchStart={header.getResizeHandler()}
                        className={`column-resizer ${header.column.getIsResizing() ? 'resizing' : ''}`}
                        onClick={(e) => e.stopPropagation()}
                      />
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {hasNoEntries ? (
            <tr>
              <td colSpan={columns.length} className="no-results-message">
                {isLoading ? 'Loading log entries…' : 'No log entries match the current filters'}
              </td>
            </tr>
          ) : (
            <>
              {paddingTop > 0 && (
                <tr>
                  <td style={{ height: `${paddingTop}px` }} />
                </tr>
              )}
              {virtualRows.map(virtualRow => {
                const row = rows[virtualRow.index];
                const isFocused = virtualRow.index === focusedRowIndex;
                const isMatch = !!searchHighlight && entryMatchesSearch(row.original, searchHighlight);
                return (
                  <tr
                    key={row.id}
                    onClick={() => handleRowClick(virtualRow.index, row.original)}
                    className={`data-row${isFocused ? ' focused' : ''}${isMatch ? ' search-match' : ''}`}
                  >
                    {row.getVisibleCells().map(cell => (
                      <td key={cell.id} style={{ width: cell.column.getSize() }}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {paddingBottom > 0 && (
                <tr>
                  <td style={{ height: `${paddingBottom}px` }} />
                </tr>
              )}
            </>
          )}
        </tbody>
      </table>

      {/* Filter popup */}
      {filterPopup && (
        <ColumnFilterPopup
          column={filterPopup.column}
          filterValue={filterState.columnFilters[filterPopup.column.id]}
          entries={allEntries}
          onFilterChange={(value) => handleFilterChange(filterPopup.column.id, value)}
          onClose={() => setFilterPopup(null)}
          anchorElement={filterPopup.anchorElement}
        />
      )}
    </div>
  );
};
