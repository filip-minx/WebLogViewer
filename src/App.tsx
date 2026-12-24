import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { WorkspaceList } from './components/WorkspaceList/WorkspaceList';
import { FileTree } from './components/FileTree/FileTree';
import { LogTable, type LogViewState } from './components/LogTable/LogTable';
import { GlobalSearch } from './components/FilterPanel/GlobalSearch';
import { MessagePanel } from './components/MessagePanel/MessagePanel';
import { ResizeHandle } from './components/ResizeHandle/ResizeHandle';
import { StatusBar } from './components/StatusBar/StatusBar';
import { ZipService } from './services/zipService';
import { ParseService } from './services/parseService';
import { FilePickerService } from './services/filePickerService';
import { applyFilters, entryMatchesSearch } from './utils/filterUtils';
import { useResizable } from './hooks/useResizable';
import { useWorkspaceManager } from './hooks/useWorkspaceManager';
import { viewKey } from './utils/viewKey';
import type {
  WorkspaceSource,
  ParsedLogEntry,
  ColumnDef,
  FilterState,
} from './models/types';
import './styles/main.css';

// Merge log entries from multiple files, sorted by timestamp
function mergeLogEntries(
  files: Array<{ path: string; entries: ParsedLogEntry[]; columns: ColumnDef[] }>
): ParsedLogEntry[] {
  const allEntries: ParsedLogEntry[] = [];

  for (const file of files) {
    allEntries.push(...file.entries);
  }

  // Sort by timestamp if available
  allEntries.sort((a, b) => {
    if (!a.timestamp || !b.timestamp) {
      // If no timestamp, maintain original order
      return 0;
    }
    return a.timestamp.localeCompare(b.timestamp);
  });

  // Reassign rowIds to maintain unique identifiers
  return allEntries.map((entry, index) => ({
    ...entry,
    rowId: `merged-${index}`,
    lineNumber: index + 1,
  }));
}

function App() {
  // Workspace management
  const {
    workspaces,
    activeWorkspaceId,
    addWorkspace,
    updateWorkspace,
    removeWorkspace,
    switchWorkspace,
    renameWorkspace,
    getActiveWorkspace,
    reloadStaleWorkspace,
  } = useWorkspaceManager();

  const activeWorkspace = getActiveWorkspace();

  // UI state
  const [selectedEntry, setSelectedEntry] = useState<ParsedLogEntry | null>(null);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [searchMatchIndex, setSearchMatchIndex] = useState(0);
  const [searchScrollTarget, setSearchScrollTarget] = useState(-1);
  const [autoScroll, setAutoScroll] = useState(false);
  const [collapsedWorkspaces, setCollapsedWorkspaces] = useState<Set<string>>(new Set());

  // Scroll position + focused row per view (workspace + selected files), in memory only.
  const viewStatesRef = useRef(new Map<string, LogViewState>());
  const handleViewStateChange = useCallback((id: string, state: LogViewState) => {
    viewStatesRef.current.set(id, state);
  }, []);

  const dragCounter = useRef(0);
  const [isDragging, setIsDragging] = useState(false);

  // Electron admin state — null in browser, true/false in Electron
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    if (window.electronAPI) {
      window.electronAPI.isAdmin().then(setIsAdmin);
    }
  }, []);

  // Open files passed as command-line arguments or forwarded from a second instance
  useEffect(() => {
    if (!window.electronAPI) return;
    return window.electronAPI.onOpenFile(async (filePath: string) => {
      const source = await FilePickerService.openNativePath(filePath);
      if (source) await handleWorkspaceOpenRef.current(source);
    });
  }, []);

  // Tell main process which paths to watch for the active workspace
  useEffect(() => {
    if (!window.electronAPI) return;
    const ws = activeWorkspace;
    if (!ws) {
      window.electronAPI.watchPaths([]);
      return;
    }
    const paths: string[] = [];
    if (ws.source.type === 'file' && ws.source.nativePath) {
      paths.push(ws.source.nativePath);
    } else if (ws.source.type === 'zip' && ws.source.nativePath) {
      paths.push(ws.source.nativePath);
    } else if (ws.source.type === 'directory' && ws.source.nativePath) {
      // Watch the individual selected files, not the whole directory
      for (const rel of ws.selectedFilePaths) {
        const sep = ws.source.nativePath.includes('\\') ? '\\' : '/';
        paths.push(ws.source.nativePath + sep + rel.replace(/\//g, sep));
      }
    }
    window.electronAPI.watchPaths(paths);
    return () => { window.electronAPI!.watchPaths([]); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspace?.id, activeWorkspace?.selectedFilePaths?.join('\0')]);

  // React to file changes reported by the main process
  useEffect(() => {
    if (!window.electronAPI) return;
    return window.electronAPI.onFileChanged(async (changedPath: string) => {
      const wsId = activeWorkspaceIdRef.current;
      const ws = workspacesRef.current.find(w => w.id === wsId);
      if (!ws) return;

      if (ws.source.type === 'file' && ws.source.nativePath === changedPath) {
        // Re-read the file content fresh (the File object is immutable/stale)
        try {
          const content = await window.electronAPI!.readFile(changedPath);
          let fileEntries: ParsedLogEntry[] = [];
          let fileColumns: ColumnDef[] = [];
          await parseService.parseFile(content, ws.source.file?.name ?? changedPath, progress => {
            if (progress.parserId && progress.parserName && progress.columns) {
              fileColumns = progress.columns;
            }
            fileEntries = progress.entries;
          });
          updateWorkspace(ws.id, {
            parsedEntries: fileEntries,
            columns: fileColumns,
            parseState: {
              fileName: ws.source.file?.name ?? changedPath,
              status: 'complete',
              progress: 100,
              totalEntries: fileEntries.length,
            },
            status: 'ready',
          });
        } catch (err) {
          console.error('[App] Live reload failed for file:', err);
        }
      } else if (ws.source.type === 'zip' && ws.source.nativePath === changedPath) {
        // Re-open the zip from disk
        const source = await FilePickerService.openNativePath(changedPath);
        if (source) await handleWorkspaceOpenRef.current(source);
      } else if (ws.source.type === 'directory' && ws.selectedFilePaths.length > 0) {
        // Silent re-parse: no parsedEntries:[] clear, so scroll position is preserved
        await silentReparseDirectoryRef.current(ws);
      }
    });
  }, []);

  // Services
  // useState initializer runs once; `useRef(new X())` would construct (and, for
  // ZipService, spawn a worker) on every render.
  const [zipService] = useState(() => new ZipService());
  const [parseService] = useState(() => new ParseService());

  // Resizable panels
  const sidebarResize = useResizable({
    storageKey: 'weblog-sidebar-width',
    defaultSize: 320,
    minSize: 280,
    maxSize: 600,
  });

  const messageResize = useResizable({
    storageKey: 'weblog-message-height',
    defaultSize: 200,
    minSize: 100,
    maxSize: 600,
  });

  // Enumerate files or auto-parse depending on source type.
  // Called after a workspace is added or a stale workspace is reloaded.
  const openWorkspaceContent = async (workspaceId: string, source: WorkspaceSource) => {
    if (source.type === 'zip' && source.file) {
      const entries = await zipService.enumerateEntries(source.file);
      updateWorkspace(workspaceId, {
        fileEntries: entries.filter(e => !e.isDirectory),
        status: 'ready',
      });
    } else if (source.type === 'directory' && (source.dirHandle || source.nativePath)) {
      const entries = await FilePickerService.listDirectoryEntries(source.dirHandle ?? undefined, source.nativePath);
      updateWorkspace(workspaceId, {
        fileEntries: entries,
        status: 'ready',
      });
    } else if (source.type === 'file' && source.file) {
      // Single file: auto-parse immediately
      const fileName = source.file.name;
      updateWorkspace(workspaceId, {
        selectedFilePaths: [fileName],
        parseState: { fileName, status: 'detecting', progress: 0 },
        status: 'parsing',
      });
      const content = await source.file.text();
      let fileEntries: ParsedLogEntry[] = [];
      let fileColumns: ColumnDef[] = [];
      await parseService.parseFile(content, fileName, progress => {
        if (progress.parserId && progress.parserName && progress.columns) {
          fileColumns = progress.columns;
        }
        fileEntries = progress.entries;
      });
      updateWorkspace(workspaceId, {
        parsedEntries: fileEntries,
        columns: fileColumns,
        parseState: {
          fileName,
          status: 'complete',
          progress: 100,
          totalEntries: fileEntries.length,
        },
        status: 'ready',
      });
    }
  };

  // Open or focus a workspace from a WorkspaceSource.
  // If same-named workspace exists and is stale, reloads it.
  // If same-named workspace exists and is active/ready, just switches to it.
  const handleWorkspaceOpen = async (source: WorkspaceSource) => {
    try {
      const name = source.type === 'directory'
        ? (source.nativePath ?? source.dirHandle?.name ?? 'Unnamed')
        : (source.nativePath ?? source.file?.name ?? 'Unnamed');

      const existing = workspaces.find(w => w.name === name);
      if (existing?.status === 'stale') {
        const reloadedSource = await reloadStaleWorkspace(existing.id);
        if (reloadedSource) {
          await openWorkspaceContent(existing.id, reloadedSource);
          return;
        }
      }
      if (existing && existing.status !== 'stale') {
        switchWorkspace(existing.id);
        return;
      }

      const workspaceId = addWorkspace(source, name);
      await openWorkspaceContent(workspaceId, source);
    } catch (error) {
      console.error('[App] Failed to open workspace:', error);
      alert(`Failed to open: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  };

  const handleWorkspaceOpenRef = useRef(handleWorkspaceOpen);
  useEffect(() => { handleWorkspaceOpenRef.current = handleWorkspaceOpen; });

  // Ref to access workspaces/activeWorkspaceId inside effects with empty deps
  const workspacesRef = useRef(workspaces);
  useEffect(() => { workspacesRef.current = workspaces; });
  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  useEffect(() => { activeWorkspaceIdRef.current = activeWorkspaceId; });

  // Handle file selection from tree
  const handleTreeFileSelect = async (paths: string[]) => {
    if (!activeWorkspace || paths.length === 0) return;
    const source = activeWorkspace.source;
    if (source.type === 'directory' && !source.dirHandle && !source.nativePath) return;
    if (source.type === 'zip' && !source.file) return;

    const fileLabel = paths.length === 1 ? paths[0] : `${paths.length} files`;

    updateWorkspace(activeWorkspace.id, {
      selectedFilePaths: paths,
      parsedEntries: [],
      columns: [],
      // Restore this file selection's own column filters (empty the first time).
      filterState: {
        globalSearch: '',
        columnFilters: activeWorkspace.viewFilters[viewKey(paths)] ?? {},
      },
      parseState: { fileName: fileLabel, status: 'detecting', progress: 0 },
      status: 'parsing',
    });

    try {
      const allParsedFiles: Array<{ path: string; entries: ParsedLogEntry[]; columns: ColumnDef[] }> = [];

      for (let i = 0; i < paths.length; i++) {
        const path = paths[i];
        let content: string;
        if (source.type === 'directory' && (source.dirHandle || source.nativePath)) {
          content = await FilePickerService.readFileFromDirectory(source.dirHandle ?? undefined, source.nativePath, path);
        } else if (source.type === 'zip' && source.file) {
          content = await zipService.extractFile(source.file, path);
        } else {
          continue;
        }

        let fileEntries: ParsedLogEntry[] = [];
        let fileColumns: ColumnDef[] = [];
        let parserId = '';
        let parserName = '';

        await parseService.parseFile(content, path, progress => {
          if (progress.parserId && progress.parserName && progress.columns) {
            parserId = progress.parserId;
            parserName = progress.parserName;
            fileColumns = progress.columns;
          }
          fileEntries = progress.entries;
        });

        const entriesWithSource = fileEntries.map(entry => ({
          ...entry,
          fields: { ...entry.fields, _sourceFile: path },
        }));

        allParsedFiles.push({ path, entries: entriesWithSource, columns: fileColumns });

        updateWorkspace(activeWorkspace.id, {
          parseState: {
            fileName: fileLabel,
            status: 'parsing',
            progress: ((i + 1) / paths.length) * 100,
            parserId,
            parserName,
          },
        });
      }

      const mergedEntries = mergeLogEntries(allParsedFiles);
      const baseColumns = allParsedFiles[0]?.columns || [];
      const columnsWithSource: ColumnDef[] = paths.length > 1
        ? [...baseColumns, { id: 'fields._sourceFile', header: 'Source File', type: 'text' as const, filterMode: 'contains' as const }]
        : baseColumns;

      updateWorkspace(activeWorkspace.id, {
        parsedEntries: mergedEntries,
        columns: columnsWithSource,
        parseState: {
          fileName: fileLabel,
          status: 'complete',
          progress: 100,
          parserId: allParsedFiles[0]?.columns ? 'merged' : 'unknown',
          parserName: paths.length === 1 ? 'Single File' : 'Merged Files',
          totalEntries: mergedEntries.length,
        },
        status: 'ready',
      });
    } catch (error) {
      console.error('[App] Failed to parse files:', error);
      updateWorkspace(activeWorkspace.id, {
        parseState: { fileName: fileLabel, status: 'error', progress: 0, error: String(error) },
        status: 'error',
        error: String(error),
      });
    }
  };

  const handleTreeFileSelectRef = useRef(handleTreeFileSelect);
  useEffect(() => { handleTreeFileSelectRef.current = handleTreeFileSelect; });

  // Re-parse currently selected files without clearing entries first, so the
  // virtual list keeps its height and scroll position during live reload.
  const silentReparseDirectory = async (ws: typeof workspaces[number]) => {
    const paths = ws.selectedFilePaths;
    const source = ws.source;
    if (paths.length === 0) return;
    if (source.type !== 'directory') return;

    try {
      const allParsedFiles: Array<{ path: string; entries: ParsedLogEntry[]; columns: ColumnDef[] }> = [];

      for (const path of paths) {
        let content: string;
        if (source.dirHandle || source.nativePath) {
          content = await FilePickerService.readFileFromDirectory(source.dirHandle ?? undefined, source.nativePath, path);
        } else {
          return;
        }

        let fileEntries: ParsedLogEntry[] = [];
        let fileColumns: ColumnDef[] = [];

        await parseService.parseFile(content, path, progress => {
          if (progress.parserId && progress.parserName && progress.columns) {
            fileColumns = progress.columns;
          }
          fileEntries = progress.entries;
        });

        allParsedFiles.push({
          path,
          entries: fileEntries.map(entry => ({ ...entry, fields: { ...entry.fields, _sourceFile: path } })),
          columns: fileColumns,
        });
      }

      const mergedEntries = mergeLogEntries(allParsedFiles);
      const baseColumns = allParsedFiles[0]?.columns || [];
      const columnsWithSource: ColumnDef[] = paths.length > 1
        ? [...baseColumns, { id: 'fields._sourceFile', header: 'Source File', type: 'text' as const, filterMode: 'contains' as const }]
        : baseColumns;

      updateWorkspace(ws.id, {
        parsedEntries: mergedEntries,
        columns: columnsWithSource,
        parseState: {
          fileName: paths.length === 1 ? paths[0] : `${paths.length} files`,
          status: 'complete',
          progress: 100,
          totalEntries: mergedEntries.length,
        },
        status: 'ready',
      });
    } catch (err) {
      console.error('[App] Silent re-parse failed:', err);
    }
  };

  const silentReparseDirectoryRef = useRef(silentReparseDirectory);
  useEffect(() => { silentReparseDirectoryRef.current = silentReparseDirectory; });

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current++;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDragLeave = () => {
    dragCounter.current--;
    if (dragCounter.current === 0) setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current = 0;
    setIsDragging(false);
    const items = Array.from(e.dataTransfer.items).filter(item => item.kind === 'file');
    for (const item of items) {
      const source = await FilePickerService.detectDropSource(item);
      if (source) await handleWorkspaceOpen(source);
    }
  };

  const activeViewId = activeWorkspace
    ? `${activeWorkspace.id}\u0001${viewKey(activeWorkspace.selectedFilePaths)}`
    : undefined;

  // Apply filters when active workspace or filter state changes. Computed during
  // render (not in an effect) so freshly parsed entries never flash as "no matches".
  const filteredEntries = useMemo(() => {
    if (!activeWorkspace || activeWorkspace.parsedEntries.length === 0) return [];
    return applyFilters(activeWorkspace.parsedEntries, activeWorkspace.filterState);
  }, [activeWorkspace]);

  // Indices into filteredEntries that match the current search term
  const searchMatchIndices = useMemo(() => {
    const term = activeWorkspace?.filterState.globalSearch;
    if (!term) return [];
    return filteredEntries.reduce<number[]>((acc, entry, i) => {
      if (entryMatchesSearch(entry, term)) acc.push(i);
      return acc;
    }, []);
  }, [filteredEntries, activeWorkspace?.filterState.globalSearch]);

  // When search term changes, compute the starting index (no scroll yet)
  useEffect(() => {
    if (searchMatchIndices.length === 0) {
      setSearchMatchIndex(0);
      return;
    }
    const selectedIndex = selectedEntry
      ? filteredEntries.findIndex(e => e.rowId === selectedEntry.rowId)
      : -1;
    const firstAfter = searchMatchIndices.findIndex(mi => mi > selectedIndex);
    setSearchMatchIndex(firstAfter === -1 ? 0 : firstAfter);
  }, [activeWorkspace?.filterState.globalSearch]);

  const handleSearchNext = () => {
    if (searchMatchIndices.length === 0) return;
    const next = (searchMatchIndex + 1) % searchMatchIndices.length;
    setSearchMatchIndex(next);
    setSearchScrollTarget(searchMatchIndices[next]);
  };

  const handleSearchPrev = () => {
    if (searchMatchIndices.length === 0) return;
    const prev = (searchMatchIndex - 1 + searchMatchIndices.length) % searchMatchIndices.length;
    setSearchMatchIndex(prev);
    setSearchScrollTarget(searchMatchIndices[prev]);
  };

  // Handle global search change
  const handleGlobalSearchChange = (value: string) => {
    if (!activeWorkspace) return;
    updateWorkspace(activeWorkspace.id, {
      filterState: { ...activeWorkspace.filterState, globalSearch: value },
    });
  };

  // Handle filter state change
  const handleFilterStateChange = (newFilterState: FilterState) => {
    if (!activeWorkspace) return;
    // Remember column filters per file selection so switching files and back restores them.
    const key = viewKey(activeWorkspace.selectedFilePaths);
    const viewFilters = { ...activeWorkspace.viewFilters };
    if (Object.keys(newFilterState.columnFilters).length > 0) viewFilters[key] = newFilterState.columnFilters;
    else delete viewFilters[key];
    updateWorkspace(activeWorkspace.id, { filterState: newFilterState, viewFilters });
  };

  // Check if we're in raw display mode
  const isRawDisplay = activeWorkspace?.parsedEntries.length === 1 &&
                       activeWorkspace.parsedEntries[0].fields._displayMode === 'raw';

  // Handle keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      // Ctrl+O to open file
      if ((e.ctrlKey || e.metaKey) && e.key === 'o') {
        e.preventDefault();
        const source = await FilePickerService.pickFile();
        if (source) await handleWorkspaceOpenRef.current(source);
      }
      // Ctrl+F or Cmd+F to open search
      if ((e.ctrlKey || e.metaKey) && e.key === 'f' &&
          activeWorkspace?.parsedEntries.length && !isRawDisplay) {
        e.preventDefault();
        if (showSearchModal) {
          const input = document.getElementById('global-search-input') as HTMLInputElement | null;
          input?.select();
        } else {
          setShowSearchModal(true);
        }
      }
      // Escape to close search
      if (e.key === 'Escape' && showSearchModal) {
        setShowSearchModal(false);
        handleGlobalSearchChange('');
        setSearchScrollTarget(-1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeWorkspace?.parsedEntries.length, isRawDisplay, showSearchModal]);

  return (
    <ErrorBoundary>
      <div
        className="app"
        onDragEnter={isAdmin ? undefined : handleDragEnter}
        onDragOver={isAdmin ? undefined : handleDragOver}
        onDragLeave={isAdmin ? undefined : handleDragLeave}
        onDrop={isAdmin ? undefined : handleDrop}
      >
        {isDragging && (
          <div className="drop-overlay">
            <span className="drop-overlay-label">Drop to open</span>
          </div>
        )}
        <main className="app-main">
          {/* Side Panel */}
          <aside className="side-panel" style={{ width: `${sidebarResize.size}px` }}>
            <WorkspaceList
              workspaces={workspaces}
              activeWorkspaceId={activeWorkspaceId}
              collapsedWorkspaces={collapsedWorkspaces}
              renderTree={() => (
                <div className="side-panel-content">
                  <FileTree
                    entries={activeWorkspace?.fileEntries || []}
                    selectedPaths={activeWorkspace?.selectedFilePaths || []}
                    onFileSelect={handleTreeFileSelect}
                    sourceType={activeWorkspace?.source.type}
                    singleFileName={
                      activeWorkspace?.source.type === 'file' && activeWorkspace.source.file
                        ? activeWorkspace.source.file.name
                        : undefined
                    }
                  />
                </div>
              )}
              onWorkspaceSelect={async (id) => {
                const ws = workspaces.find(w => w.id === id);
                if (!ws) return;
                if (ws.status === 'stale') {
                  setCollapsedWorkspaces(prev => { const next = new Set(prev); next.delete(id); return next; });
                  const reloadedSource = await reloadStaleWorkspace(id);
                  if (reloadedSource) {
                    await openWorkspaceContent(id, reloadedSource);
                  } else {
                    const source = ws.source.type === 'directory'
                      ? await FilePickerService.pickDirectory()
                      : await FilePickerService.pickFile();
                    if (source) await handleWorkspaceOpen(source);
                  }
                } else if (id === activeWorkspaceId) {
                  setCollapsedWorkspaces(prev => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id); else next.add(id);
                    return next;
                  });
                } else {
                  setCollapsedWorkspaces(prev => { const next = new Set(prev); next.delete(id); return next; });
                  switchWorkspace(id);
                }
              }}
              onWorkspaceClose={removeWorkspace}
              onWorkspaceRename={renameWorkspace}
              onPickFile={async () => {
                const source = await FilePickerService.pickFile();
                if (source) await handleWorkspaceOpen(source);
              }}
              onPickDirectory={async () => {
                const source = await FilePickerService.pickDirectory();
                if (source) await handleWorkspaceOpen(source);
              }}
            />
          </aside>

          {/* Sidebar resize handle */}
          <ResizeHandle
            direction="horizontal"
            onMouseDown={(e) => sidebarResize.startResize(e, 'horizontal')}
            isResizing={sidebarResize.isResizing}
          />

          {/* Content area */}
          <section className="content-area">
            {/* Search Popup (Ctrl+F) */}
            {showSearchModal && activeWorkspace && (
              <div className="search-popup">
                <div className="search-popup-header">
                  <span>Search</span>
                  <button
                    className="search-popup-close"
                    onClick={() => { setShowSearchModal(false); handleGlobalSearchChange(''); setSearchScrollTarget(-1); }}
                  >
                    ×
                  </button>
                </div>
                <div className="search-popup-content">
                  <GlobalSearch
                    value={activeWorkspace.filterState.globalSearch}
                    onChange={handleGlobalSearchChange}
                    matchCount={searchMatchIndices.length}
                    matchIndex={searchMatchIndex}
                    onPrev={handleSearchPrev}
                    onNext={handleSearchNext}
                  />
                </div>
              </div>
            )}

            <div className="table-area">
              {!activeWorkspace || (activeWorkspace.parsedEntries.length === 0 &&
               activeWorkspace.status !== 'parsing') ? (
                <div className="empty-state">
                  <p>
                    {!activeWorkspace
                      ? 'Open a workspace to begin'
                      : 'Select a log file from the tree to view its contents'}
                  </p>
                  {isAdmin && !activeWorkspace && (
                    <p className="empty-state-note">
                      Drag and drop from File Explorer is unavailable when running as administrator (Windows UIPI restriction). Use the Open File or Open Directory buttons.
                    </p>
                  )}
                </div>
              ) : isRawDisplay ? (
                <div className="raw-content-viewer">
                  <pre className="raw-content">{activeWorkspace.parsedEntries[0].raw}</pre>
                </div>
              ) : (
                <LogTable
                  entries={filteredEntries}
                  allEntries={activeWorkspace.parsedEntries}
                  columns={activeWorkspace.columns}
                  filterState={activeWorkspace.filterState}
                  onFilterChange={handleFilterStateChange}
                  onRowSelect={setSelectedEntry}
                  searchHighlight={activeWorkspace.filterState.globalSearch}
                  scrollToRowIndex={searchScrollTarget}
                  autoScroll={autoScroll}
                  isLoading={activeWorkspace.status === 'parsing'}
                  viewId={activeViewId}
                  savedViewState={activeViewId ? viewStatesRef.current.get(activeViewId) : undefined}
                  onViewStateChange={handleViewStateChange}
                />
              )}
            </div>

            {/* Message panel with resize handle */}
            {!isRawDisplay && activeWorkspace && activeWorkspace.parsedEntries.length > 0 && (
              <>
                <ResizeHandle
                  direction="vertical"
                  onMouseDown={(e) => messageResize.startResize(e, 'vertical', true)}
                  isResizing={messageResize.isResizing}
                />
                <div className="message-area" style={{ height: `${messageResize.size}px` }}>
                  <MessagePanel entry={selectedEntry} />
                </div>
              </>
            )}
          </section>
        </main>

        <footer className="app-footer">
          <StatusBar
            parseState={activeWorkspace?.parseState || null}
            totalEntries={activeWorkspace?.parsedEntries.length || 0}
            filteredEntries={filteredEntries.length}
            isAdmin={isAdmin}
            autoScroll={autoScroll}
            onAutoScrollToggle={() => setAutoScroll(v => !v)}
          />
        </footer>

      </div>
    </ErrorBoundary>
  );
}

export default App;
