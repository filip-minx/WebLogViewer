/**
 * Identity of a "log view" inside a workspace: the set of selected files.
 * Order-independent so re-selecting the same multi-selection maps to the same view.
 */
export function viewKey(selectedFilePaths: string[]): string {
  return [...selectedFilePaths].sort().join('\0');
}
