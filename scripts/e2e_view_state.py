"""E2E: per-file filter/scroll memory, tri-state source filter, autofocus,
header-click closes the filter popup, HTTP Method/Status/Type columns,
collapsible JSON regions in the message panel.

Usage: python scripts/e2e_view_state.py path/to/two.zip
The zip must contain a.log and b.log (pipe format, sources NetworkModule/UiShell/ServiceHost)
and http.log (triple-pipe, first entry "[Post: 202 Accepted] - telemetry - ").
"""
import socket, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
ELECTRON = ROOT / "node_modules/electron/dist/electron.exe"
MAIN_JS = ROOT / "dist-electron/main.js"
PORT = 9333
results = []


def check(name, ok, detail=""):
    results.append((name, ok))
    print(f"[{'PASS' if ok else 'FAIL'}] {name} {detail}")


def port_open():
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=0.2):
            return True
    except OSError:
        return False


def main(zip_path):
    subprocess.run("taskkill /F /IM electron.exe /T", shell=True, capture_output=True)
    while port_open():
        time.sleep(0.1)
    proc = subprocess.Popen([str(ELECTRON), f"--remote-debugging-port={PORT}", "--remote-allow-origins=*",
                             f"--user-data-dir={tempfile.mkdtemp()}", str(MAIN_JS), zip_path],
                            cwd=str(ROOT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    while not port_open():
        time.sleep(0.05)
    try:
        with sync_playwright() as p:
            b = p.chromium.connect_over_cdp(f"http://127.0.0.1:{PORT}")
            pg = None
            while pg is None:
                pg = next((x for c in b.contexts for x in c.pages if x.url.startswith("file://")), None)
                time.sleep(0.05)
            pg.wait_for_selector(".tree-node", timeout=15000)

            container = ".log-table-container"

            def open_file(name, min_rows=6):
                pg.locator(".tree-name", has_text=name).first.click()
                pg.wait_for_function(f"() => document.querySelectorAll('tbody tr.data-row').length >= {min_rows}")
                pg.wait_for_timeout(150)

            def sources_visible():
                idx = pg.evaluate("""() => [...document.querySelectorAll('thead th')]
                    .findIndex(th => th.textContent.trim().startsWith('Source'))""")
                return set(pg.evaluate(f"""() => [...document.querySelectorAll('tbody tr.data-row')]
                    .map(r => r.children[{idx}]?.textContent.trim())"""))

            def scroll_top():
                return pg.evaluate(f"() => document.querySelector('{container}').scrollTop")

            def first_message():
                return pg.evaluate("() => document.querySelector('tbody tr.data-row')?.textContent")

            def open_source_popup():
                pg.locator("thead th", has_text="Source").first.click()
                pg.wait_for_selector(".source-filter-search")

            def click_source(name):
                pg.locator(".source-filter-option", has_text=name).first.click()
                pg.wait_for_timeout(100)

            # ---- File A: source filter tri-state ----
            open_file("a.log")
            open_source_popup()
            focused = pg.evaluate("() => document.activeElement?.classList.contains('source-filter-search')")
            check("Source filter search box autofocused", bool(focused))

            click_source("NetworkModule")
            s = sources_visible()
            check("1st click: only selected source", s == {"NetworkModule"}, str(s))
            click_source("NetworkModule")
            s = sources_visible()
            check("2nd click: everything but selected", "NetworkModule" not in s and len(s) == 2, str(s))
            state = pg.evaluate("() => document.querySelector('.source-filter-option.source-filter-exclude') !== null")
            check("Excluded option shows exclude state", state)
            click_source("NetworkModule")
            s = sources_visible()
            check("3rd click: cleared", len(s) == 3, str(s))

            # Leave an exclude filter on A, scroll somewhere
            click_source("NetworkModule"); click_source("NetworkModule")
            pg.keyboard.press("Escape")
            pg.evaluate(f"() => {{ document.querySelector('{container}').scrollTop = 20000; }}")
            pg.wait_for_timeout(300)
            a_scroll = scroll_top()
            a_first = first_message()

            # ---- File B: fresh state ----
            open_file("b.log")
            s = sources_visible()
            check("Switch to B: no filter carried over", len(s) == 3, str(s))
            check("Switch to B: starts at top", scroll_top() < 5, f"scrollTop={scroll_top()}")
            pg.evaluate(f"() => {{ document.querySelector('{container}').scrollTop = 5000; }}")
            pg.wait_for_timeout(300)
            b_scroll = scroll_top()

            # ---- Back to A: restored ----
            open_file("a.log")
            pg.wait_for_timeout(200)
            s = sources_visible()
            check("Back to A: exclude filter restored", "NetworkModule" not in s and len(s) == 2, str(s))
            check("Back to A: scroll restored", abs(scroll_top() - a_scroll) < 2, f"{scroll_top()} vs {a_scroll}")
            check("Back to A: same rows visible", first_message() == a_first)
            indicator = pg.locator("thead th", has_text="Source").locator(".filter-indicator").count()
            check("Back to A: filter indicator shown", indicator == 1)

            # ---- Back to B: its own scroll restored ----
            open_file("b.log")
            pg.wait_for_timeout(200)
            check("Back to B: scroll restored", abs(scroll_top() - b_scroll) < 2, f"{scroll_top()} vs {b_scroll}")

            # ---- Header click toggles the filter popup ----
            open_source_popup()
            pg.locator("thead th", has_text="Source").first.click()
            pg.wait_for_timeout(150)
            check("Header click closes the open filter", pg.locator(".column-filter-popup").count() == 0)
            pg.locator("thead th", has_text="Source").first.click()
            pg.wait_for_timeout(150)
            check("Header click opens it again", pg.locator(".column-filter-popup").count() == 1)
            pg.keyboard.press("Escape")

            # ---- HTTP columns ----
            open_file("http.log", min_rows=4)
            headers = pg.evaluate("() => [...document.querySelectorAll('thead th')].map(th => th.textContent.trim().replace('●',''))")
            check("HTTP columns between Source and Message",
                  [h.lower() for h in headers[-5:]] == ["source", "method", "status", "type", "message"], str(headers))
            first = pg.evaluate("() => [...document.querySelector('tbody tr.data-row').children].map(td => td.textContent.trim())")
            check("HTTP row split: POST | 202 Accepted | telemetry", first[-4:-1] == ["POST", "202 Accepted", "telemetry"], str(first))
            cells = pg.evaluate("() => [...document.querySelectorAll('tbody tr.data-row')].map(r => r.children[r.children.length - 3].textContent.trim())")
            check("Failed request shows 0 (no response)", "0 (no response)" in cells, str(cells))
            pg.locator("thead th", has_text="Method").first.click()
            pg.locator(".source-filter-option", has_text="GET").first.click()
            pg.wait_for_timeout(150)
            methods = set(pg.evaluate("() => [...document.querySelectorAll('tbody tr.data-row')].map(r => r.children[r.children.length - 4].textContent.trim())"))
            check("Method column filter (only GET)", methods == {"GET"}, str(methods))
            pg.keyboard.press("Escape")

            # ---- Collapsible JSON regions in the message panel ----
            pg.locator("tbody tr.data-row", has_text="notifications").first.click()
            pg.wait_for_selector(".fold-toggle")
            n_lines = lambda: pg.locator(".fold-line").count()
            full = n_lines()
            check("Message panel shows fold toggles for multi-line JSON", pg.locator(".fold-toggle").count() == 2, f"lines={full}")
            pg.locator(".fold-toggle").nth(1).click()   # inner "request" object
            pg.wait_for_timeout(100)
            check("Collapsing a region hides its lines", n_lines() == full - 2 and pg.locator(".fold-placeholder").count() == 1, f"{n_lines()} vs {full}")
            pg.locator(".fold-placeholder").first.click()
            pg.wait_for_timeout(100)
            check("Clicking the placeholder expands it", n_lines() == full)
            pg.locator(".message-fold-btn", has_text="Collapse all").click()
            pg.wait_for_timeout(100)
            check("Collapse all folds to the outer block", n_lines() == 1, f"lines={n_lines()}")
            pg.locator(".message-fold-btn", has_text="Expand all").click()
            pg.wait_for_timeout(100)
            check("Expand all restores every line", n_lines() == full)
            b.close()
    finally:
        proc.terminate()
    failed = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
