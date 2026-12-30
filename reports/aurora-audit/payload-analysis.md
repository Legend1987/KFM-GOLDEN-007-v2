# AURORA v1.0 — Payload & ROOT CAUSE Analysis

## Classification Legend
- **[مؤكد من disassembly]** — verified by binary disassembly with capstone + pyelftools
- **[مؤكد من source/build]** — verified from source code, Makefile, CI workflow
- **[غير مثبت]** — unverified or based on strings/heuristics only

---

## 1. ROOT CAUSE: Browser closes before HEN

### Evidence Chain

#### A. Source Code [مؤكد من source/build]

`third_party/ps5-unified-autoloader/src/main.c:214`:
```c
int main(void) {
    /* Step 1: handle WebKit browser if running (navigate to Home) */
    handle_browser_app();     // <-- LINE 214: CLOSES BROWSER FIRST

    /* Step 2: kill entry point app */
    kill_entry_app();

    /* Step 3: kill BD Disc Player */
    kill_disc_player();

    /* Step 4: wait for elfldr */
    if (wait_for_elfldr() != 0) { ... }

    /* Step 5-6: payload sequence */
    ...
}
```

`handle_browser_app()` (app_killer.c:349) calls `return_to_home_by_uri()` which
invokes `sceShellUIUtilLaunchByUri("pshomeui:navigateToHome?bootCondition=psButton")`
— this sends the PS5 browser (SceNKWebProcess) to the Home screen, terminating WebKit.

#### B. Build Chain [مؤكد من source/build]

| Component | Evidence |
|-----------|----------|
| `Makefile` | `$(EMBEDDED_AUTOLOAD_C): payloads/autoload.elf` — uses pre-built binary directly |
| `gen_embedded_autoload.py` | Reads `payloads/autoload.elf`, DEFLATE compresses, embeds in C array |
| CI workflow | Comment: "Keep the repository's known-fast autoloader payload. Rebuilding it with the post-handoff browser-close patch increases contention on the console and regresses the measured boot time." |
| `patch_diamond_autoloader.py` | Exists but is **NEVER invoked** in any build step or CI workflow |

#### C. Binary Disassembly [مؤكد من disassembly]

**Binary**: `payloads/autoload.elf`
- SHA-256: `33a76cb08647876d16524e0bae8253b90e507b45f159bb41dd7e894885851529`
- Size: 2,961,104 bytes
- Format: 64-bit x86 ELF (ET_DYN / PIE), **stripped** (no .symtab)

**Method**: capstone + pyelftools disassembly with string cross-reference function identification.

1. Located `main()` via LEA xref to `"[autoloader] ps5-autoloader v"` (rodata 0xfb82)
2. Disassembled `main()` from prologue at 0x0d
3. Extracted all direct (non-PLT) call targets
4. Identified each target by disassembling its first 1KB and matching string references:

| Call # | Address | Target | Function (by string ID) | Identification String |
|--------|---------|--------|-------------------------|----------------------|
| 1 | 0x0031 | 0x0ffb | **handle_browser_app()** | `"SceNKWebProcess"`, `"handle_browser_app: WebKit browser"` |
| 2 | 0x0037 | 0x0a34 | kill_entry_app() | `"kill_entry_app:"`, `"eboot.bin"` |
| 3 | 0x003d | 0x0ca9 | kill_disc_player() | `"kill_disc_player:"` |
| 4 | 0x0043 | 0x062c | wait_for_elfldr() | `"Waiting for elfldr on port"`, `"elfldr ready"` |
| 5 | 0x0206 | 0x098d | launch_elf_from_memory() | `"Launching ELF from memory"` |
| 9 | 0x0510 | 0x0755 | launch_elf_from_file() | `"Launching ELF from file"` |

**Branches before handle_browser_app() call: ZERO** — the call is unconditional.

#### D. Build Assertion [مؤكد من disassembly]

`check_autoload_call_order()` added to `tools/test_elnino_build.py`:
```
AssertionError: AURORA BUILD ASSERTION FAILED: handle_browser_app() (at 0x31)
is called BEFORE wait_for_elfldr() (at 0x43) in autoload.elf.
```

This assertion will **pass** only when a patched autoload.elf is built where
handle_browser_app() is called AFTER wait_for_elfldr() and the payload sequence.

#### E. Embedded Binary Identity [مؤكد من source/build]

`gen_embedded_autoload.py` reads `payloads/autoload.elf` directly (line 14+28),
compresses with DEFLATE level 9, and writes `include/embedded_autoload.c`.
The installer writes these exact bytes to `/data/golden/autoload.elf` on PS5.
**No patch is applied between the source binary and the embedded copy.**

### Conclusion

**ROOT CAUSE [مؤكد من disassembly + source/build]:**
`handle_browser_app()` at call address 0x31 is executed unconditionally
as the FIRST function call in `main()`, BEFORE `wait_for_elfldr()` at 0x43
and all payload loading. This navigates WebKit to the Home screen via
`sceShellUIUtilLaunchByUri("pshomeui:navigateToHome")`, closing the browser
window before HEN, kstuff, or bootstrapper can complete.

The patch (`patch_diamond_autoloader.py`) exists to fix this but is never
applied to the actual binary used in builds.

---

## 2. PS5 Live Probe Results

**Target**: 192.168.130.24
**Method**: TCP connect with 2000ms timeout (NO data sent to any port)
**Timestamp**: 2026-12-30 18:13:14

### Results (collected directly from PS5)

| Port | Status | Service |
|------|--------|---------|
| 9020 | CLOSED | - |
| **9021** | **OPEN** | **elfldr (ELF loader daemon)** |
| **9048** | **OPEN** | Unknown |
| **9090** | **OPEN** | Unknown |
| 80 | CLOSED | - |
| 443 | CLOSED | - |
| 18183 | CLOSED | GOLDEN installer (not running) |
| 18184 | CLOSED | DIAMOND installer (not running) |
| 1234 | CLOSED | - |
| 2121 | CLOSED | - |
| ICMP | **REACHABLE** | PS5 responding to ping |

### Interpretation

- **9021 OPEN**: elfldr is running and listening — indicates the PS5 is currently
  jailbroken (DIAMOND v1.2 installed and activated)
- **9048 OPEN**: Likely a payload manager or HEN service port
- **9090 OPEN**: Likely AniketosHEN toolbox or bootstrapper service
- **18183/18184 CLOSED**: Neither GOLDEN nor DIAMOND installer is currently serving
  (expected — the installer runs only during installation, not after)
- **80/443 CLOSED**: No web server (PS5 browser uses these for external sites)

---

## 3. Binary Hashes

| File | SHA-256 | Size |
|------|---------|------|
| payloads/autoload.elf | `33a76cb08647876d16524e0bae8253b90e507b45f159bb41dd7e894885851529` | 2,961,104 |
| payloads/karken/kstuff-14.00.elf | (see binary-hashes.txt) | 2,073,600 |
| payloads/karken/bootstrapper-14.00.elf | (see binary-hashes.txt) | 43,385,608 |
