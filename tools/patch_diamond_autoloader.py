#!/usr/bin/env python3
"""Apply the DIAMOND lifecycle patch to the vendored autoloader source.

The source is a submodule, so this patch is applied during the installer build
instead of being committed as a submodule revision.  The legacy Home transition
remains the default; @defer_home is an opt-in experiment only.
"""
from pathlib import Path

path = Path("third_party/ps5-unified-autoloader/src/main.c")
text = path.read_text(encoding="utf-8")
old_start = """    /* Step 1: handle WebKit browser if running (navigate to Home) */
    handle_browser_app();

    /* Step 2: kill entry point app (YouTube or Artemis) if running (simple SIGKILL) */
"""
new_start = """    /* Keep WebKit alive while KARKEN/HEN is starting. */
    /* Entry point cleanup remains safe and independent of the browser. */

    /* Step 2: kill entry point app (YouTube or Artemis) if running (simple SIGKILL) */
"""
if old_start in text:
    text = text.replace(old_start, new_start, 1)
if "static int g_defer_home = 0;" not in text:
    anchor = '#include "pldmgr_elf.c"\n'
    if anchor not in text:
        raise SystemExit("autoloader include anchor not found")
    text = text.replace(anchor, anchor + "\n/* Experimental opt-in; legacy Home transition remains the default. */\n"
                        "static int g_defer_home = 0;\n", 1)

directive = """            } else if (strcmp(line, \"@defer_home\") == 0) {
                g_defer_home = 1;
                printf(\"[autoloader] @defer_home enabled (experimental)\\n\");
                fflush(stdout);
"""
if '@defer_home' not in text:
    anchor = """            if (strcmp(line, \"@sync\") == 0) {
                should_sync = 1;
"""
    if anchor not in text:
        raise SystemExit("autoload directive anchor not found")
    text = text.replace(anchor, anchor + directive, 1)

old = """    /* Only return Home after all configured payloads have been launched. */
    handle_browser_app();
"""
new = """    /* Legacy behavior is unchanged unless @defer_home is explicitly set. */
    if (!g_defer_home) {
        handle_browser_app();
    } else {
        printf(\"[autoloader] Home transition deferred by @defer_home\\n\");
        fflush(stdout);
    }
"""
if old in text:
    text = text.replace(old, new, 1)
elif "    handle_browser_app();\n    return 0;" in text:
    text = text.replace(
        "    handle_browser_app();\n    return 0;",
        new + "    return 0;",
        1,
    )
elif "if (!g_defer_home)" not in text:
    footer = "    return 0;\n}"
    pos = text.rfind(footer)
    if pos < 0:
        raise SystemExit("autoloader main() footer not found")
    text = text[:pos] + new + "    return 0;\n}" + text[pos + len(footer):]

path.write_text(text, encoding="utf-8", newline="\n")
