# Startup performance investigation (2026-12-21)

Measured with `scripts/bench_startup.py` (Electron build, Playwright over CDP, cold
profile per run, median of 5). "shell" = time from process spawn until the app UI
(`.workspace-add-btn`) is in the DOM.

## Results

| Build                                              | shell (median) |
|----------------------------------------------------|---------------:|
| Packaged `WebLogAnalyzer.exe` — before             | **2511 ms**    |
| Dev (`electron.exe dist-electron/main.js`)          | 545 ms         |
| Packaged — after (this branch)                     | **532 ms**     |
| Edge `--app` on the same `dist/` (WebView2 proxy)  | 767 ms         |

Opening a 21 MB / 200k-line log from the command line: rows visible ~1.18 s after spawn.

## Root cause

Not our code. The JS bundle is 258 KB and React mounts ~150 ms after DOMContentLoaded.

Experiments in one folder with identical app files:

| Exe                                                  | shell    |
|------------------------------------------------------|---------:|
| Stock `electron.exe` (official release, unsigned)     | 560 ms   |
| Same binary, renamed                                 | 543 ms   |
| Same binary **+ 1 appended byte** (new hash)         | 2542 ms  |
| electron-builder output (rcedit'd icon/version/asar integrity) | 2517 ms |

Microsoft Defender real-time protection (enabled on this machine) fully scans a
223 MB executable whose hash has no cloud reputation, and repeats the scan for
**every Chromium child process** spawned from it (main, GPU, network service,
renderer → ~400-500 ms each). The official Electron binary is globally prevalent,
so it is trusted even though it is unsigned. electron-builder's resource editing
changes the hash, which drops that reputation.

Confirmation: moving the network service in-process (one fewer child process)
cut ~0.8 s off the slow exe; the GPU process ~0.1 s.

## Fix applied (this branch)

`electron-builder.json`:
- `win.signAndEditExecutable: false` — don't rcedit the exe (icon/version info).
- `asar: false` — the asar-integrity resource is also written into the exe; with
  an unpacked `resources/app` folder the exe stays byte-identical to the official
  release. (Measured: asar vs folder makes no startup difference.)
- ship `build/icon.ico` so the runtime window/taskbar icon still works.

`electron/main.ts`: `backgroundColor` (no white flash), explicit `AppUserModelId`.

Also fixed along the way:
- `useRef(new ZipService())` constructed a ZipService — and spawned a Web Worker —
  on **every App render**, leaking workers. Now constructed once; the zip worker
  is created lazily on first ZIP use.
- `ParseService` used `concat` per 1000-entry batch (O(n²)); now appends in place.

Trade-offs of the fix: the exe file in Explorer shows the Electron icon and has
no WebLogAnalyzer version metadata (window, taskbar and shortcuts use our icon).
It relies on the Electron release being known to Defender — true for official
releases, though a brand-new Electron version may be slow for its first days.

## Options going forward

1. **Keep Electron + this fix (recommended now).** 0.53 s, zero code churn. Of
   that, ~0.25 s is Electron process start, ~0.15 s page load, ~0.15 s React.
2. **Code-sign with the company certificate.** A reputable Authenticode
   signature should give the same trust, so the custom icon/metadata/asar could be
   restored. Needs the signing cert in the build pipeline; verify with the bench.
3. **Tauri 2 (Rust shell + system WebView2).** Reuses the React app unchanged;
   replace `electron/main.ts` + `preload.ts` (~300 lines: dialogs, read file,
   list dir, watch, elevation) with Rust commands behind the same
   `window.electronAPI` shape. Expected startup ≈ 0.5-0.8 s (no faster than
   option 1, per the Edge proxy), but ~5-10 MB download instead of ~100 MB and
   roughly half the RAM. WebView2 binaries are Microsoft-signed, so the AV issue
   disappears structurally. Web build untouched. Effort: ~2-3 days.
4. **Fully native Rust UI (egui/Slint/iced).** ~0.1-0.2 s startup, but a full
   UI rewrite. egui can also compile to WASM for the web, yet it would replace the
   React app entirely. Not justified by startup alone.
5. **Rust→WASM parser core.** Speeds up large-file parsing (currently ~0.6 s per
   20 MB) in both Electron and the web build. Independent of options 1-4.
