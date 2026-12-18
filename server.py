#!/usr/bin/env python3
"""Play-test server for Lantern Maze.

Serves the game, saves what testers do and say, and shows a results page.

    python3 server.py            # then open http://<this computer's IP>:8766/
    http://localhost:8766/results            players, levels and feedback
    http://localhost:8766/results/players.csv
    http://localhost:8766/results/feedback.csv

Records are appended to data/events.jsonl and data/feedback.jsonl.
The data folder is kept out of git because it holds testers' names.
"""
import csv
import html
import io
import json
import os
import sys
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
EVENTS = os.path.join(DATA, "events.jsonl")
FEEDBACK = os.path.join(DATA, "feedback.jsonl")
MAX_BODY = 10_000
LEVELS = 3


def read_jsonl(path):
    if not os.path.exists(path):
        return []
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            try:
                rows.append(json.loads(line))
            except ValueError:
                pass
    return rows


def append_jsonl(path, record):
    os.makedirs(DATA, exist_ok=True)
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")


def players_summary():
    """One row per tester (by device id), newest name wins."""
    players = {}
    for e in read_jsonl(EVENTS):
        pid = e.get("player") or "?"
        p = players.setdefault(pid, {
            "name": "", "first": e.get("received", ""), "last": "", "runs": 0, "furthest": 0,
            "cleared": set(), "stars": {}, "best": 0, "wins": 0, "caught": 0,
            "lantern": 0, "moves": 0, "seconds": 0, "device": "",
            "eruns": 0, "edepth": 0, "epred": 0,
        })
        p["name"] = e.get("name") or p["name"]
        p["last"] = e.get("received", p["last"])
        d = e.get("device") or {}
        if d:
            p["device"] = f'{"Phone" if d.get("mobile") else "Computer"} {d.get("w")}x{d.get("h")}'
        t = e.get("type")
        lvl = e.get("level") or 0
        if t == "run_start":
            p["runs"] += 1
        elif t == "level_start":
            p["furthest"] = max(p["furthest"], lvl)
        elif t == "caught":
            p["caught"] += 1
        elif t == "level_clear":
            p["cleared"].add(lvl)
            p["stars"][lvl] = max(p["stars"].get(lvl, 0), e.get("stars") or 0)
            p["best"] = max(p["best"], e.get("score") or 0)
            p["lantern"] += e.get("lanternUses") or 0
            p["moves"] += e.get("moves") or 0
            p["seconds"] += e.get("seconds") or 0
        elif t == "e_run_start":
            p["eruns"] += 1
        elif t == "e_level_clear":
            p["edepth"] = max(p["edepth"], lvl)
            p["epred"] = e.get("predicted") or p["epred"]
        elif t == "win":
            p["wins"] += 1
            p["best"] = max(p["best"], e.get("score") or 0)
        elif t in ("game_over", "quit"):
            p["best"] = max(p["best"], e.get("score") or 0)
    rows = []
    for pid, p in players.items():
        rows.append({
            "Name": p["name"] or "(no name)",
            "First played": p["first"][:16].replace("T", " "),
            "Runs": p["runs"],
            "Furthest level": p["furthest"],
            "Levels cleared": len(p["cleared"]),
            "Best stars": sum(p["stars"].values()),
            "Best score": p["best"],
            "Won": "Yes" if p["wins"] else "No",
            "Times caught": p["caught"],
            "Lantern blow-outs": p["lantern"],
            "Endless runs": p["eruns"],
            "Endless depth": p["edepth"],
            "Guards predicted %": p["epred"] if p["edepth"] else "",
        })
    rows.sort(key=lambda r: r["First played"])
    return rows


def feedback_rows():
    rows = []
    for f in read_jsonl(FEEDBACK):
        a = f.get("answers") or {}
        rows.append({
            "Name": f.get("name") or "(no name)",
            "When": (f.get("received") or "")[:16].replace("T", " "),
            "Fun (1-5)": a.get("fun", ""),
            "Rules clear": a.get("rules", ""),
            "Guards felt": a.get("guards", ""),
            "What to change": a.get("change", ""),
            "Reached level": a.get("reachedLevel") or "",
            "Score": a.get("score") if a.get("score") is not None else "",
        })
    return rows


def to_csv(rows):
    out = io.StringIO()
    if rows:
        w = csv.DictWriter(out, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    return out.getvalue()


def table(rows, empty):
    if not rows:
        return f'<p class="empty">{html.escape(empty)}</p>'
    head = "".join(f"<th>{html.escape(k)}</th>" for k in rows[0])
    body = "".join(
        "<tr>" + "".join(f"<td>{html.escape(str(v))}</td>" for v in r.values()) + "</tr>"
        for r in rows
    )
    return f"<div class=\"scroll\"><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>"


def results_page():
    players = players_summary()
    fb = feedback_rows()
    n = len(players)
    funs = [int(r["Fun (1-5)"]) for r in fb if str(r["Fun (1-5)"]).isdigit()]
    avg_fun = f"{sum(funs) / len(funs):.1f}" if funs else "–"
    wins = sum(1 for p in players if p["Won"] == "Yes")
    clear_rules = sum(1 for r in fb if r["Rules clear"] == "Yes")

    def count(key, value):
        return sum(1 for r in fb if r[key] == value)

    guards = " · ".join(f"{v}: {count('Guards felt', v)}" for v in ("Too easy", "Just right", "Too hard"))
    stamp = datetime.now().strftime("%d %b %Y, %H:%M")
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lantern Maze · Play-test results</title>
<style>
  :root {{ color-scheme: dark; }}
  body {{ margin: 0; background: #07090E; color: #EEF2FA; font: 15px/1.5 "IBM Plex Sans", system-ui, sans-serif; }}
  main {{ max-width: 1100px; margin: 0 auto; padding: 32px 20px 48px; }}
  h1 {{ font-size: 28px; margin: 0 0 4px; }}
  h2 {{ font-size: 19px; margin: 36px 0 12px; }}
  .sub {{ color: #A7B2C7; margin: 0; }}
  .stats {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-top: 24px; }}
  .stat {{ background: #0C1120; border: 1px solid #22304A; border-radius: 14px; padding: 14px 16px; }}
  .stat b {{ display: block; font-size: 28px; color: #FFC857; font-variant-numeric: tabular-nums; }}
  .stat span {{ color: #A7B2C7; font-size: 14px; }}
  .scroll {{ overflow-x: auto; border: 1px solid #22304A; border-radius: 14px; }}
  table {{ border-collapse: collapse; width: 100%; font-size: 14px; }}
  th, td {{ text-align: left; padding: 10px 12px; border-bottom: 1px solid #172036; vertical-align: top; }}
  th {{ background: #0C1120; color: #A7B2C7; font-weight: 600; white-space: nowrap; }}
  td {{ font-variant-numeric: tabular-nums; }}
  tr:last-child td {{ border-bottom: 0; }}
  a {{ color: #FFC857; }}
  .empty {{ color: #A7B2C7; }}
  .links {{ margin-top: 10px; color: #A7B2C7; }}
</style></head><body><main>
<h1>Lantern Maze · Play-test results</h1>
<p class="sub">First-cut user testing. Logged automatically by the game. Updated {html.escape(stamp)}.</p>
<div class="stats">
  <div class="stat"><b>{n}</b><span>Testers</span></div>
  <div class="stat"><b>{wins}</b><span>Escaped all {LEVELS} levels</span></div>
  <div class="stat"><b>{len(fb)}</b><span>Feedback forms</span></div>
  <div class="stat"><b>{avg_fun}</b><span>Average fun (out of 5)</span></div>
  <div class="stat"><b>{clear_rules}/{len(fb)}</b><span>Said the rules were clear</span></div>
</div>
<p class="links">Guards felt: {html.escape(guards)}</p>
<h2>Testers</h2>
{table(players, "No one has played yet.")}
<p class="links"><a href="/results/players.csv">Download players.csv</a></p>
<h2>Feedback</h2>
{table(fb, "No feedback yet.")}
<p class="links"><a href="/results/feedback.csv">Download feedback.csv</a></p>
</main></body></html>"""


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_text(self, status, text, ctype):
        data = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?")[0]
        # Testers' data is only shown through /results, never as raw files.
        # Results stay on this computer: hide them from a public tunnel link.
        public = self.headers.get("Cf-Connecting-Ip") or self.headers.get("X-Forwarded-For")
        if path.startswith(("/data", "/.git", "/server.py")) or (public and path.startswith("/results")):
            self.send_error(404)
            return
        if path in ("/results", "/results/"):
            self.send_text(200, results_page(), "text/html; charset=utf-8")
            return
        if path == "/results/players.csv":
            self.send_text(200, to_csv(players_summary()), "text/csv; charset=utf-8")
            return
        if path == "/results/feedback.csv":
            self.send_text(200, to_csv(feedback_rows()), "text/csv; charset=utf-8")
            return
        super().do_GET()

    def do_HEAD(self):
        self.do_GET()

    def do_POST(self):
        path = self.path.split("?")[0]
        target = {"/api/event": EVENTS, "/api/feedback": FEEDBACK}.get(path)
        length = int(self.headers.get("Content-Length") or 0)
        if not target or length <= 0 or length > MAX_BODY:
            self.send_error(400)
            return
        try:
            record = json.loads(self.rfile.read(length))
            if not isinstance(record, dict):
                raise ValueError
        except ValueError:
            self.send_error(400)
            return
        record["received"] = datetime.now().isoformat(timespec="seconds")
        append_jsonl(target, record)
        self.send_response(204)
        self.end_headers()

    def log_message(self, fmt, *args):
        if "/api/" not in str(args[0] if args else ""):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
    print(f"Lantern Maze on http://localhost:{port}/  ·  results on http://localhost:{port}/results")
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
