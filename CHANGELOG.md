# Changelog

## 0.4.0 — 2026-12-21

### Faster startup
- **About 4.7× faster startup** for the desktop app: the window is ready in about 0.5 s, down from about 2.5 s. The old exe was a modified Electron binary, and Windows Defender rescanned it for every process it started. The app now ships the unmodified official Electron binary.

### New
- **HTTP log columns:** for files with `http` in the name, **Method / Status / Type** columns are split out of the `[Post: 202 Accepted] - telemetry - …` prefix. Failed requests show `0 (no response)`. Status is colour-coded (2xx green, 3xx yellow, other red).
- **Collapsible JSON in the message panel:** multi-line `{…}` / `[…]` blocks fold and unfold with ▾/▸. Collapse all and Expand all are in the panel header.
- **Include/exclude filter:** clicking a value in the Source, Method, Status or Type filter cycles **✓ only this → ✕ everything but this → cleared**. Includes and excludes can be combined.
- **Per-file memory:** each log file remembers its own column filters, scroll position and selected row when you switch between files. Filters are also kept after a restart.

### Improved
- The filter search box gets focus when a filter popup opens.
- Clicking the header of an open filter closes it, like Escape.

### Fixed
- Narrow windows no longer push the table header down and leave a blank area above the logs.
- A background worker no longer leaks on every UI update.
- Parsing large files no longer gets slower as the file grows.

### Notes
- The `WebLogAnalyzer.exe` file shows the default Electron icon in Explorer. The window and taskbar still use the WebLogAnalyzer icon.
- **Upgrading over an existing install:** delete `resources\app.asar` from the old folder, or start from an empty folder.
