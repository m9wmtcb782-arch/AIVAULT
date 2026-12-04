#!/usr/bin/env python3
"""Static safety and JavaScript syntax checks for the isolated review UI."""
from html.parser import HTMLParser
from pathlib import Path
import re
import subprocess
import tempfile

PAGE = Path("ai-current-affairs-review.html")
source = PAGE.read_text(encoding="utf-8")

required = [
    'id="view-intake"', 'id="view-queue"', 'id="view-sources"',
    'id="view-roles"', 'id="view-draft"', 'id="view-approval"',
    'id="intakeForm"', 'id="localVersion"',
]
missing = [item for item in required if item not in source]
if missing:
    raise SystemExit(f"FAIL: missing required UI elements: {missing}")

forbidden = [
    r"\bfetch\s*\(", r"XMLHttpRequest", r"localStorage", r"sessionStorage",
    r"supabase\.createClient", r"\bwindow\.open\s*\(",
]
for pattern in forbidden:
    if re.search(pattern, source, flags=re.I):
        raise SystemExit(f"FAIL: unexpected network/persistence/navigation capability: {pattern}")

class ScriptExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_script = False
        self.parts = []
        self.current = []

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            self.in_script = True
            self.current = []

    def handle_data(self, data):
        if self.in_script:
            self.current.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.in_script:
            self.parts.append("".join(self.current))
            self.in_script = False

parser = ScriptExtractor()
parser.feed(source)
scripts = [s for s in parser.parts if s.strip()]
if not scripts:
    raise SystemExit("FAIL: no inline interaction script found")

with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8") as handle:
    handle.write("\n;\n".join(scripts))
    handle.flush()
    result = subprocess.run(["node", "--check", handle.name], capture_output=True, text=True)
    if result.returncode:
        raise SystemExit("FAIL: inline JavaScript syntax check failed\n" + result.stderr)

if not re.search(r'<button[^>]*disabled[^>]*>核准此版本', source):
    raise SystemExit("FAIL: approval control must remain disabled in isolated UI")
if not re.search(r'<button[^>]*disabled[^>]*>發布至外部平台', source):
    raise SystemExit("FAIL: publication control must remain disabled in isolated UI")

print(f"PASS: review UI static safety checks; {len(scripts)} inline script block(s) syntax-checked")
