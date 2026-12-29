#!/usr/bin/env python3
"""Apply the DIAMOND lifecycle fix to the vendored autoloader source."""
from pathlib import Path

path = Path("third_party/ps5-unified-autoloader/src/main.c")
text = path.read_text(encoding="utf-8")
old_start = """    /* Step 1: handle WebKit browser if running (navigate to Home) */
    handle_browser_app();

    /* Step 2: kill entry point app (YouTube or Artemis) if running (simple SIGKILL) */
"""
new_start = """    /* Keep WebKit alive while KARKEN/HEN is starting. */
    /* Entry point cleanup remains safe and independent of the browser. */
"""
if old_start not in text:
    raise SystemExit("DIAMOND autoloader source is already patched or has changed")
text = text.replace(old_start, new_start, 1)
old_end = """    return 0;
}
"""
new_end = """    /* Only return Home after all configured payloads have been launched. */
    handle_browser_app();
    return 0;
}
"""
if old_end not in text:
    raise SystemExit("DIAMOND autoloader main() footer not found")
path.write_text(text.replace(old_end, new_end, 1), encoding="utf-8", newline="\n")
