// Core data structures for WebLogAnalyzer

export interface ParsedLogEntry {
  rowId: string;
  lineNumber: number;
  raw: string;
  timestamp?: string;
  level?: string;
  source?: string;
  message?: string;
  fields: Record<string, string | number | boolean | null>;
}

export interface ZipEntryMetadata {
  path: string;
  uncompressedSize: number;
  compressedSize: number;
  isDirectory: boolean;
  extension: string;
}

export type ColumnType = 'text' | 'timestamp' | 'enum' | 'number' | 'boolean';

export type FilterMode = 'contains' | 'equals' | 'range' | 'multiselect' | 'searchable-multiselect';

export interface TextFilterValue {
  pattern: string;
  isRegex: boolean;
}

/**
 * Include/exclude set filter (source column). A row passes when it is in
 * `include` (or `include` is empty) and is not in `exclude`.
 */
export interface SetFilterValue {
  include: string[];
  exclude: string[];
}

export interface ColumnDef {
  id: string;
  header: string;
  type: ColumnType;
  filterMode?: FilterMode;
  enumValues?: string[];
  /** Initial column width in px. */
  width?: number;
}

export type FilterValue =
  | string           // legacy — treated as isRegex:false on read
  | number
  | boolean
  | TextFilterValue
  | { min?: number; max?: number }
  | { start?: string; end?: string }
  | SetFilterValue
  | string[];         // multiselect include list (level); legacy source filter

export interface FilterState {
  globalSearch: string;
  columnFilters: Record<string, FilterValue>;
}

export interface FileParseState {
  fileName: string;
  status: 'detecting' | 'parsing' | 'complete' | 'error';
  progress: number; // 0-100
  totalEntries?: number;
  parserId?: string;
  parserName?: string;
  error?: string;
}

export interface ParsedFileResult {
  parserId: string;
  parserName: string;
  columns: ColumnDef[];
  totalEntries: number;
}

// Workspace management types
export type WorkspaceStatus = 'parsing' | 'ready' | 'error' | 'stale';

export type WorkspaceSource =
  | { type: 'zip';       file: File | null; fileHandle?: FileSystemFileHandle;  nativePath?: string }
  | { type: 'directory'; dirHandle: FileSystemDirectoryHandle | null;            nativePath?: string }
  | { type: 'file';      file: File | null; fileHandle?: FileSystemFileHandle;  nativePath?: string };

export interface Workspace {
  id: string;
  name: string;                        // user-editable; defaults to filename/dirname
  source: WorkspaceSource;
  fileEntries: ZipEntryMetadata[];     // files for tree (ZIP + directory); empty for single-file
  selectedFilePaths: string[];
  parsedEntries: ParsedLogEntry[];
  columns: ColumnDef[];
  filterState: FilterState;
  /** Column filters remembered per file selection (key: viewKey(selectedFilePaths)). */
  viewFilters: Record<string, FilterState['columnFilters']>;
  parseState: FileParseState | null;
  status: WorkspaceStatus;
  memorySize: number;
  lastAccessed: number;
  error?: string;
}

export interface WorkspaceMetadata {
  id: string;
  name: string;
  sourceType: 'zip' | 'directory' | 'file';
  lastAccessed: number;
  selectedFilePaths: string[];
  filterState: FilterState;
  viewFilters?: Record<string, FilterState['columnFilters']>;
  nativePath?: string;   // persists the native path for Electron stale-reload
}
