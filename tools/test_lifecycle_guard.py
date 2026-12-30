#!/usr/bin/env python3
"""Static regression checks for the DIAMOND lifecycle/reopen guard."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAIN = (ROOT / "frontend" / "elnino" / "src" / "main.js").read_text(encoding="utf-8")


def require(text):
    if text not in MAIN:
        raise SystemExit(f"missing lifecycle guard assertion: {text}")


for event in ("visibilitychange", "pagehide", "beforeunload", "pageshow"):
    require(f"diamond_lifecycle_log('{event}'")
require("DIAMOND_HANDOFF_KEY")
require("localStorage.setItem(DIAMOND_HANDOFF_KEY")
require("diamond_restore_handoff('startup')")
require("diamond_restore_handoff('pageshow/bfcache')")
require("diamond_handoff_write('Payloads sent; HEN/FPKG state is external')")

# The durable marker must be written before the navigation/iframe handoff.
write_pos = MAIN.index("diamond_handoff_write('Payloads sent; HEN/FPKG state is external')")
go_pos = MAIN.index("go();", write_pos)
if write_pos > go_pos:
    raise SystemExit("handoff guard is written after navigation")

print("Lifecycle guard checks passed")
