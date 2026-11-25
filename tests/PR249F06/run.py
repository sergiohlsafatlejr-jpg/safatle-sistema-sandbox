#!/usr/bin/env python3
"""PR249F06: parent executa somente no runner isolado; não hospeda HTTP."""
import argparse
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import subprocess
import sys

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
parser.add_argument("--chromium", type=Path, default=Path("/usr/bin/chromium"))
args = parser.parse_args()
output = args.output.resolve()
if os.environ.get("PR249F06_ISOLATED") != "1":
    raise SystemExit("PR249F06_PARENT_ISOLATED_RUNNER_REQUIRED")
if os.environ.get("DATABASE_URL") or os.environ.get("APP_DATABASE_URL"):
    raise SystemExit("PR249F06_DB_ENV_FORBIDDEN")
if not (output / "harness.html").is_file():
    raise SystemExit("PR249F06_BUILD_OFFLINE_HARNESS_FIRST")
# Local file:// apenas. Namespace de rede, mounts RO e env-i são dever do runner parent.
command = [str(args.chromium), "--headless", "--no-sandbox", "--disable-gpu",
           "--disable-dev-shm-usage", "--disable-background-networking",
           "--disable-component-update", "--disable-sync", "--no-first-run",
           "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND",
           "--user-data-dir=" + str(output / "chromium-private"),
           "--virtual-time-budget=30000", "--dump-dom", (output / "harness.html").as_uri()]
print("PR249F06 parent: iniciando somente DOM local offline", flush=True)
try:
    completed = subprocess.run(command, text=True, capture_output=True, timeout=90, check=False)
except subprocess.TimeoutExpired as error:
    (output / "runner-failure.json").write_text(json.dumps({"error": "DOM_TIMEOUT", "detail": str(error)}, indent=2) + "\n")
    raise SystemExit(1)
(output / "dom-final.html").write_text(completed.stdout)
(output / "chromium.log").write_text(completed.stderr)

class Evidence(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.collecting = False
        self.status = None
        self.parts = []
    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "pre" and attributes.get("id") == "evidence":
            self.collecting = True
            self.status = attributes.get("data-status")
    def handle_endtag(self, tag):
        if tag == "pre":
            self.collecting = False
    def handle_data(self, data):
        if self.collecting:
            self.parts.append(data)

reader = Evidence()
reader.feed(completed.stdout)
try:
    evidence = json.loads("".join(reader.parts))
except (ValueError, TypeError):
    evidence = {"setupError": "PR249F06_DOM_EVIDENCE_MISSING", "exit": completed.returncode}
(output / "evidence.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n")
summary = {key: evidence.get(key) for key in ("passed", "total", "setupError", "errors", "networkAttempts")}
print(json.dumps(summary, ensure_ascii=False), flush=True)
sys.exit(0 if completed.returncode == 0 and reader.status == "passed" else 1)
