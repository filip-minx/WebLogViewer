"""Startup benchmark for the Electron build.

Measures, per run (all relative to process spawn, in ms):
  nav     - renderer navigation start (performance.timeOrigin)
  fcp     - first contentful paint
  dcl     - DOMContentLoaded
  shell   - app shell (.workspace-add-btn) present
  rows    - first log rows rendered (only when a log file is passed)

Usage:
  python scripts/bench_startup.py [--exe packaged|dev] [--runs N] [--file path] [--lines N]
"""
import argparse, os, socket, subprocess, sys, tempfile, time, shutil, statistics
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DEBUG_PORT = 9333


def port_open(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.2):
            return True
    except OSError:
        return False


def kill_all():
    for im in ("electron.exe", "WebLogAnalyzer.exe"):
        subprocess.run(f"taskkill /F /IM {im} /T", shell=True, capture_output=True)
    deadline = time.time() + 10
    while port_open(DEBUG_PORT) and time.time() < deadline:
        time.sleep(0.1)


def make_log(path: Path, lines: int):
    levels = ["INFO", "WARN", "ERROR", "DEBUG"]
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for i in range(lines):
            s, ms = divmod(i, 1000)
            m, s = divmod(s, 60)
            h, m = divmod(m, 60)
            f.write(f"2026-04-16_{h % 24:02d}-{m:02d}-{s:02d}.{ms:03d}|{levels[i % 4]}|Source{i % 17}|"
                    f"Message number {i} with some payload text to make it realistic\n")
            if i % 50 == 0:
                f.write("   at Some.Stack.Trace.Line()\n   at Another.Frame()\n")


EXTRA = []


def one_run(cmd, file_arg):
    kill_all()
    user_data = tempfile.mkdtemp(prefix="wla-bench-")
    args = cmd + [f"--remote-debugging-port={DEBUG_PORT}", "--remote-allow-origins=*",
                  f"--user-data-dir={user_data}"] + EXTRA
    # For dev mode the main script must come after the flags
    if cmd[-1].endswith("main.js"):
        args = [cmd[0], f"--remote-debugging-port={DEBUG_PORT}", "--remote-allow-origins=*",
                f"--user-data-dir={user_data}"] + EXTRA + [cmd[1]]
    if file_arg:
        args.append(str(file_arg))
    t0 = time.time() * 1000
    proc = subprocess.Popen(args, cwd=str(ROOT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.time() + 30
    while not port_open(DEBUG_PORT) and time.time() < deadline:
        time.sleep(0.02)
    t_port = time.time() * 1000
    res = {"port": t_port - t0}
    with sync_playwright() as p:
        browser = p.chromium.connect_over_cdp(f"http://127.0.0.1:{DEBUG_PORT}")
        page = None
        deadline = time.time() + 30
        while page is None and time.time() < deadline:
            for ctx in browser.contexts:
                for pg in ctx.pages:
                    if pg.url.startswith("file://"):
                        page = pg
            if page is None:
                time.sleep(0.05)
        page.wait_for_selector(".workspace-add-btn", timeout=30000)
        t_shell = page.evaluate("Date.now()")
        perf = page.evaluate("""() => {
            const nav = performance.getEntriesByType('navigation')[0];
            const fcp = performance.getEntriesByName('first-contentful-paint')[0];
            return { origin: performance.timeOrigin, dcl: nav ? nav.domContentLoadedEventEnd : null,
                     fcp: fcp ? fcp.startTime : null };
        }""")
        res["nav"] = perf["origin"] - t0
        res["dcl"] = perf["origin"] + perf["dcl"] - t0 if perf["dcl"] is not None else None
        res["fcp"] = perf["origin"] + perf["fcp"] - t0 if perf["fcp"] is not None else None
        res["shell"] = t_shell - t0
        if file_arg:
            h = page.wait_for_function(
                "() => document.querySelectorAll(\"[role='row'], tbody tr\").length > 1 ? Date.now() : 0",
                timeout=120000, polling="raf")
            res["rows"] = h.json_value() - t0
        browser.close()
    proc.terminate()
    try:
        proc.wait(5)
    except Exception:
        pass
    kill_all()
    shutil.rmtree(user_data, ignore_errors=True)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--exe", choices=["packaged", "dev"], default="dev")
    ap.add_argument("--exe-path", type=str, default=None, help="custom packaged exe")
    ap.add_argument("--extra", action="append", default=[], help="extra Chromium/Electron flag")
    ap.add_argument("--runs", type=int, default=5)
    ap.add_argument("--file", type=str, default=None)
    ap.add_argument("--lines", type=int, default=0, help="generate a synthetic log of N lines")
    a = ap.parse_args()

    if a.exe == "packaged":
        cmd = [str(ROOT / "release/win-unpacked/WebLogAnalyzer.exe")]
    else:
        cmd = [str(ROOT / "node_modules/electron/dist/electron.exe"), str(ROOT / "dist-electron/main.js")]

    EXTRA.extend(a.extra)
    if a.exe_path:
        cmd = [a.exe_path]

    file_arg = None
    if a.file:
        file_arg = Path(a.file).resolve()
    elif a.lines:
        d = Path(tempfile.mkdtemp(prefix="wla-bench-log-"))
        file_arg = d / f"bench_{a.lines}.log"
        make_log(file_arg, a.lines)
        print(f"generated {file_arg} ({file_arg.stat().st_size / 1e6:.1f} MB)")

    one_run(cmd, file_arg)  # warm-up (disk cache)
    results = [one_run(cmd, file_arg) for _ in range(a.runs)]
    keys = [k for k in ("port", "nav", "fcp", "dcl", "shell", "rows") if results[0].get(k) is not None]
    print(f"{a.exe} runs={a.runs} file={file_arg.name if file_arg else '-'}")
    for k in keys:
        vals = [r[k] for r in results if r.get(k) is not None]
        print(f"  {k:6s} median {statistics.median(vals):7.0f} ms   min {min(vals):7.0f}   max {max(vals):7.0f}")


if __name__ == "__main__":
    sys.exit(main())
