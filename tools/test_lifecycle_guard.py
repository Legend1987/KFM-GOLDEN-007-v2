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
require("diamond_handoff_write('Payload handoff already sent')")
require("golden_run_finish('handoff_scheduled'")
require("golden_run_finish('handoff_dispatched'")
require("Waiting for external HEN/FPKG confirmation")
if "HEN/FPKG complete" in MAIN or "HEN/FPKG handoff already completed" in MAIN:
    raise SystemExit("guard must not claim HEN/FPKG completion")

# The durable marker must be written after go() returns successfully.
write_pos = MAIN.index("diamond_handoff_write('Payload handoff already sent')")
go_pos = MAIN.index("if (go())", write_pos - 300)
if write_pos < go_pos:
    raise SystemExit("handoff guard is written before dispatch")

print("Lifecycle guard checks passed")
