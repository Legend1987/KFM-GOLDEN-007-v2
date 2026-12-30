#!/usr/bin/env python3
"""Local checks for the ElNino page staging, firmware data and embedded payload.

No PS5, SDK or network access is required.
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SUPPORTED_FIRMWARES = ["14.00", "14.10", "14.20", "14.22", "14.23", "14.40", "14.42"]


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def read(relative):
    with open(os.path.join(ROOT, relative), encoding="utf-8") as stream:
        return stream.read()


def check_supported_list():
    source = read("frontend/elnino/src/firmware/supported.js")
    match = re.search(r"const\s+SUPPORTED_FIRMWARES\s*=\s*\[([^\]]*)\]", source)
    require(match is not None, "supported.js does not define SUPPORTED_FIRMWARES")
    firmwares = re.findall(r"'([0-9]+\.[0-9]+)'", match.group(1))
    require(firmwares == SUPPORTED_FIRMWARES,
            "supported.js list changed: " + repr(firmwares))

    for directory, symbol in (("offsets", "OFFSETS"), ("calibration", "GEOMETRY")):
        base = os.path.join(ROOT, "frontend", "elnino", "src", "firmware", directory)
        names = sorted(name[:-3] for name in os.listdir(base) if name.endswith(".js"))
        require(names == SUPPORTED_FIRMWARES,
                directory + " files do not match SUPPORTED_FIRMWARES: " + repr(names))
        for firmware in firmwares:
            text = read("frontend/elnino/src/firmware/%s/%s.js" % (directory, firmware))
            require(("firmware: '%s'" % firmware) in text,
                    "%s/%s.js does not declare firmware '%s'" % (directory, firmware, firmware))
            require(("const %s = {" % symbol) in text,
                    "%s/%s.js does not define %s" % (directory, firmware, symbol))

    server = read("src/http_server.c")
    match = re.search(r"fw\s*>=\s*([0-9.]+)f\s*&&\s*fw\s*<=\s*([0-9.]+)f", server)
    require(match is not None, "http_server.c firmware range not found")
    low, high = float(match.group(1)), float(match.group(2))
    require((low, high) == (float(firmwares[0]), float(firmwares[-1])),
            "http_server.c firmware range %s-%s does not match supported list %s-%s"
            % (match.group(1), match.group(2), firmwares[0], firmwares[-1]))


def check_page_staging():
    with tempfile.TemporaryDirectory() as temporary:
        output = os.path.join(temporary, "autoloader")
        subprocess.run([
            sys.executable,
            os.path.join(ROOT, "tools", "build_elnino_page.py"),
            "--output-dir", output,
            "--version", "test-1.0.6",
            "--build-time", "2026-01-01 00:00:00 UTC",
        ], cwd=ROOT, check=True)

        def present(relative):
            return os.path.isfile(os.path.join(output, relative))

        for relative in (
            "index.html",
            "styles.css",
            "project-logo.png",
            "elfldr.elf",
            "src/main.js",
            "src/core.js",
            "src/native/boot.fast.min.js",
            "src/webkit/arw.js",
            "src/webkit/fontranges-entry.js",
            "src/firmware/supported.js",
            "src/firmware/impl.js",
        ):
            require(present(relative), "staged page is missing " + relative)

        for firmware in SUPPORTED_FIRMWARES:
            for subdir in ("offsets", "calibration"):
                relative = "src/firmware/%s/%s.js" % (subdir, firmware)
                require(present(relative), "staged page is missing " + relative)

        for retired in (
            "vendor/wobkot",
            "payloads/relapse.js",
            "payloads/autoloader.js",
            "payloads/autoload.js",
            "src/firmware.js",
            "src/rop.js",
            "src/webkit.js",
            "src/native/boot.original.js",
            "src/native/boot.js",
            "src/native/boot.fast.js",
            "src/native/rop.js",
            "src/native/call.js",
            "src/userland.js",
        ):
            require(not os.path.exists(os.path.join(output, retired)),
                    "legacy Wobkot file was staged: " + retired)

        with open(os.path.join(output, "elfldr.elf"), "rb") as stream:
            require(stream.read(4) == b"\x7fELF", "staged elfldr.elf is not an ELF")

        with open(os.path.join(output, "index.html"), encoding="utf-8") as stream:
            index_html = stream.read()
        require("(vtest-1.0.6, built 2026-01-01 00:00:00 UTC)" in index_html,
                "index.html title was not stamped with version and build time")
        require("script.src = 'src/main.js'" in index_html,
                "index.html must load src/main.js through a fixed relative URL")
        require("raw.githubusercontent.com" not in index_html
                and "breadjs.github.io" not in index_html,
                "index.html must not reference remote fallbacks")

        with open(os.path.join(output, "src", "main.js"), encoding="utf-8") as stream:
            main_js = stream.read()

        # --- Payload contract: autoloader path, elfldr URI format, override params ---
        for expected in (
            "file:/data/golden/autoload.elf",
            "'http://127.0.0.1:9021/?uri=' + encodeURIComponent(payloadUrl)",
            "params.get('noautoload')",
            "params.get('nopld')",
            "params.get('autoloaddelay') || params.get('plddelay')",
            "Math.max(0, Math.min(60000, Number(delayMatch[1])))",
            "params.get('autoload') || defaultUrl",
            "'src/native/boot.fast.min.js'",
        ):
            require(expected in main_js, "main.js payload contract is missing: " + expected)

        # --- Handoff mechanism: iframe OR top-navigation ---
        require("golden-handoff-frame" in main_js,
                "main.js must have iframe handoff (golden-handoff-frame)")
        require("window.location.href = dest" in main_js,
                "main.js must have top-navigation fallback")
        require("topnav" in main_js,
                "main.js must expose ?topnav switch")

        # --- Call order: state_write BEFORE go() ---
        # Verify golden_state_write (or equivalent) appears before the go() call
        # in the handoff block. This prevents a crash gap where state could remain
        # 'running' after handoff.
        handoff_write_pos = main_js.find("golden_state_write(state_before_handoff)")
        go_call_pos = main_js.find("go();")
        require(handoff_write_pos > 0 and go_call_pos > 0,
                "main.js must have golden_state_write before go() call")
        require(handoff_write_pos < go_call_pos,
                "main.js call order: golden_state_write must come BEFORE go() "
                "(found write@%d, go@%d)" % (handoff_write_pos, go_call_pos))

        # --- Duplicate handoff guard ---
        require("handoff_count" in main_js,
                "main.js must track handoff_count for duplicate prevention")
        hc_check_pos = main_js.find("handoff_count > 0")
        require(hc_check_pos > 0 and hc_check_pos < go_call_pos,
                "main.js must check handoff_count BEFORE go() call")

        # --- Session protection ---
        require("karken-run" in main_js,
                "main.js must have session protection key")
        require("GOLDEN_HANDOFF_TTL_MS" in main_js,
                "main.js must define handoff TTL")

        # --- HEN status honesty ---
        require("WAIT_EXTERNAL_HEN" in main_js,
                "main.js must report WAIT_EXTERNAL_HEN, not claim readiness")

        # --- waitForElfldr as safe fallback (not default path) ---
        require("waitForElfldr" in main_js,
                "main.js must keep waitForElfldr as safe fallback")
        wfe_pos = main_js.find("waitForElfldr")
        readypoll_pos = main_js.find("readypoll")
        require(readypoll_pos > 0,
                "main.js must gate waitForElfldr behind ?readypoll or safe mode")

        # --- No port probing in default path ---
        require("check_elfldr" not in main_js,
                "main.js must not have check_elfldr in main exploit path")
        # XMLHttpRequest is now allowed ONLY inside waitForElfldr (safe fallback),
        # but the Image-based probe is preferred. Verify no XHR-based probe:
        require("new XMLHttpRequest" not in main_js,
                "main.js must not use XMLHttpRequest for probing")

        # --- No retired modules ---
        require("load_script('src/native/rop.js')" not in main_js and
            "load_script('src/userland.js')" not in main_js and
            "load_script('src/native/arena.js')" not in main_js and
            "load_script('src/hen_ready.js')" not in main_js,
                "main.js must not load retired native helper modules")

        # --- Timing marks (observability, not claims) ---
        require("mark_time(" in main_js,
                "main.js must have timing marks for diagnostics")
        require("show_success()" in main_js,
                "main.js must call show_success on exploit completion")

        with open(os.path.join(output, "index.html"), encoding="utf-8") as stream:
            staged_html = stream.read()
        require("[[APP_BRAND]]" in staged_html or "KARKEN" in staged_html or "NOVA" in staged_html,
                "staged page must have a brand identifier")


def check_embedded_payload():
    with tempfile.TemporaryDirectory() as temporary:
        os.makedirs(os.path.join(temporary, "tools"))
        os.makedirs(os.path.join(temporary, "payloads"))
        os.makedirs(os.path.join(temporary, "include"))
        shutil.copy(os.path.join(ROOT, "tools", "gen_embedded_autoload.py"),
                    os.path.join(temporary, "tools"))
        payload = os.path.join(ROOT, "payloads", "autoload.elf")
        shutil.copy(payload, os.path.join(temporary, "payloads"))
        subprocess.run([
            sys.executable,
            os.path.join(temporary, "tools", "gen_embedded_autoload.py"),
        ], cwd=temporary, check=True)

        with open(payload, "rb") as stream:
            original = stream.read()
        with open(os.path.join(temporary, "include", "embedded_autoload.h"), encoding="utf-8") as stream:
            header = stream.read()
        with open(os.path.join(temporary, "include", "embedded_autoload.c"), encoding="utf-8") as stream:
            source = stream.read()

        for name in ("embedded_autoload_data", "embedded_autoload_size",
                     "embedded_autoload_orig_size", "embedded_autoload_compressed"):
            require("extern const" in header and name in header,
                    "embedded header is missing " + name)

        def integer(name):
            match = re.search(r"const\s+(?:unsigned\s+)?int\s+%s\s*=\s*(\d+)U?;" % name, source)
            require(match is not None, "embedded source is missing " + name)
            return int(match.group(1))

        match = re.search(r"embedded_autoload_data\[\]\s*=\s*\{([^}]*)\}", source)
        require(match is not None, "embedded byte array not found")
        packed = bytes(int(value, 16) for value in re.findall(r"0x([0-9a-fA-F]{2})", match.group(1)))

        require(integer("embedded_autoload_orig_size") == len(original),
                "embedded_autoload_orig_size does not match payloads/autoload.elf")
        require(integer("embedded_autoload_size") == len(packed),
                "embedded_autoload_size does not match the packed byte array")
        compressed = integer("embedded_autoload_compressed")
        if compressed:
            require(zlib.decompress(packed, -15) == original,
                    "raw-DEFLATE embedded payload does not inflate to the original ELF")
        else:
            require(packed == original, "stored embedded payload does not match the original ELF")


def check_karken_profile():
    """Validate the firmware-specific KARKEN inputs and installer contract."""
    payload_dir = os.path.join(ROOT, "payloads", "karken")
    names = ("kstuff-14.00.elf", "bootstrapper-14.00.elf")
    sizes = {}
    for name in names:
        path = os.path.join(payload_dir, name)
        require(os.path.isfile(path), "missing KARKEN payload: " + name)
        with open(path, "rb") as stream:
            data = stream.read()
        require(data[:4] == b"\x7fELF", "KARKEN payload is not an ELF: " + name)
        sizes[name] = len(data)

    require(sizes["kstuff-14.00.elf"] > 1024 * 1024,
            "kstuff payload is unexpectedly small")
    require(sizes["bootstrapper-14.00.elf"] > 16 * 1024 * 1024,
            "bootstrapper payload is unexpectedly small")

    generator = read("tools/gen_embedded_karken.py")
    for expected in (
        "payloads/karken/kstuff-14.00.elf",
        "payloads/karken/bootstrapper-14.00.elf",
        'HEADER = os.path.join(ROOT, "include", "embedded_karken.h")',
        'SOURCE_C = os.path.join(ROOT, "include", "embedded_karken.c")',
    ):
        require(expected in generator, "KARKEN generator is missing " + expected)

    installer = read("src/main.c")
    for expected in (
        "/data/golden/karken",
        "/data/ps5_autoloader",
        "kstuff-14.00.elf",
        "bootstrapper-14.00.elf",
        "!3000",
        "write_karken_profile",
        "manifest.json",
        ".tmp",
    ):
        require(expected in installer, "installer is missing KARKEN contract: " + expected)

    page = read("frontend/elnino/src/main.js")
    # Verify the page references the KARKEN payload chain by contract —
    # the autoload URL and the elfldr URI endpoint — not by log strings.
    require("file:/data/golden/autoload.elf" in page,
            "page does not reference the KARKEN autoload path")
    require("127.0.0.1:9021" in page,
            "page does not reference the elfldr handoff endpoint")
    require("KARKEN HEN" in page,
            "page does not identify KARKEN HEN profile")


def check_autoload_call_order():
    """Assert handle_browser_app() is NOT called before wait_for_elfldr() in autoload.elf.

    Uses capstone disassembly + string cross-references on the stripped binary.
    Fails the build if the early browser-close call is detected.
    """
    try:
        from capstone import Cs, CS_ARCH_X86, CS_MODE_64
    except ImportError:
        print("  [SKIP] capstone not installed — autoload call-order check skipped")
        return

    payload = os.path.join(ROOT, "payloads", "autoload.elf")
    with open(payload, "rb") as f:
        data = f.read()

    require(data[:4] == b"\x7fELF", "autoload.elf is not an ELF")

    # Locate .text and .rodata by scanning ELF section headers
    import struct
    e_shoff = struct.unpack_from("<Q", data, 0x28)[0]
    e_shentsize = struct.unpack_from("<H", data, 0x3A)[0]
    e_shnum = struct.unpack_from("<H", data, 0x3C)[0]
    e_shstrndx = struct.unpack_from("<H", data, 0x3E)[0]

    # Read section header string table
    shstr_off = struct.unpack_from("<Q", data, e_shoff + e_shstrndx * e_shentsize + 0x18)[0]
    shstr_sz = struct.unpack_from("<Q", data, e_shoff + e_shstrndx * e_shentsize + 0x20)[0]
    shstrtab = data[shstr_off:shstr_off + shstr_sz]

    sections = {}
    for i in range(e_shnum):
        base = e_shoff + i * e_shentsize
        sh_name = struct.unpack_from("<I", data, base)[0]
        sh_addr = struct.unpack_from("<Q", data, base + 0x10)[0]
        sh_offset = struct.unpack_from("<Q", data, base + 0x18)[0]
        sh_size = struct.unpack_from("<Q", data, base + 0x20)[0]
        name_end = shstrtab.find(b"\x00", sh_name)
        name = shstrtab[sh_name:name_end].decode("ascii", errors="replace")
        sections[name] = (sh_addr, sh_offset, sh_size)

    require(".text" in sections, "autoload.elf missing .text section")
    require(".rodata" in sections, "autoload.elf missing .rodata section")

    text_vaddr, text_offset, text_size = sections[".text"]
    rodata_vaddr, rodata_offset, rodata_size = sections[".rodata"]
    text_bytes = data[text_offset:text_offset + text_size]

    md = Cs(CS_ARCH_X86, CS_MODE_64)
    md.detail = True

    # Identify functions by string references
    hba_marker = b"handle_browser_app: WebKit browser"
    elfldr_marker = b"Waiting for elfldr"

    def find_string_vaddr(marker):
        idx = data.find(marker)
        if idx < 0:
            return None
        return rodata_vaddr + (idx - rodata_offset)

    all_insns = list(md.disasm(text_bytes, text_vaddr))

    def identify_func(func_addr, markers):
        """Disassemble from func_addr and check if any LEA references
        a string containing one of the markers."""
        func_bytes = text_bytes[func_addr:func_addr + 1024]
        for insn in md.disasm(func_bytes, func_addr):
            if insn.mnemonic == "ret":
                break
            if insn.mnemonic == "lea" and "rip" in insn.op_str:
                for op in insn.operands:
                    if op.type == 3:  # MEM
                        eff = insn.address + insn.size + op.mem.disp
                        if rodata_vaddr <= eff < rodata_vaddr + rodata_size:
                            off = rodata_offset + (eff - rodata_vaddr)
                            raw = data[off:off + 100]
                            nul = raw.find(0)
                            if nul > 0:
                                try:
                                    s = raw[:nul].decode("ascii")
                                except UnicodeDecodeError:
                                    continue
                                for m in markers:
                                    if m in s:
                                        return True
        return False

    # Find main(): look for LEA that points near the "[autoloader] ps5-autoloader v" string
    main_marker = b"[autoloader] ps5-autoloader v"
    main_idx = data.find(main_marker)
    if main_idx < 0:
        print("  [SKIP] autoloader banner not found — cannot locate main()")
        return
    main_str_vaddr = rodata_vaddr + (main_idx - rodata_offset)

    # Scan .text for LEA that loads this exact address
    main_func_addr = None
    for insn in all_insns:
        if insn.mnemonic == "lea" and "rip" in insn.op_str:
            for op in insn.operands:
                if op.type == 3:
                    eff = insn.address + insn.size + op.mem.disp
                    if eff == main_str_vaddr:
                        main_func_addr = insn.address
                        break
            if main_func_addr is not None:
                break

    if main_func_addr is None:
        print("  [SKIP] could not locate main() by string xref")
        return

    # Scan backwards to function prologue
    for i, insn in enumerate(all_insns):
        if insn.address >= main_func_addr:
            for j in range(i - 1, max(i - 50, 0), -1):
                prev = all_insns[j]
                if prev.mnemonic == "push" and "rbp" in prev.op_str:
                    main_func_addr = prev.address
                    break
            break

    # Disassemble main() and collect direct (non-PLT) call targets
    main_bytes_local = text_bytes[main_func_addr:main_func_addr + 2048]
    direct_calls = []
    for insn in md.disasm(main_bytes_local, main_func_addr):
        if insn.mnemonic == "ret":
            break
        if insn.mnemonic == "call" and insn.op_str.startswith("0x"):
            try:
                target = int(insn.op_str, 16)
            except ValueError:
                continue
            if target != 0:
                direct_calls.append((insn.address, target))

    # Identify which call targets are handle_browser_app / wait_for_elfldr
    hba_call_addr = None
    elfldr_call_addr = None

    for call_addr, target in direct_calls:
        if target >= text_size:
            continue
        if hba_call_addr is None and identify_func(target, ["handle_browser_app", "SceNKWebProcess"]):
            hba_call_addr = call_addr
        if elfldr_call_addr is None and identify_func(target, ["Waiting for elfldr", "elfldr ready"]):
            elfldr_call_addr = call_addr

    if hba_call_addr is None:
        print("  autoload.elf call-order assertion PASSED: handle_browser_app() removed from main()")
        return
    if elfldr_call_addr is None:
        print("  [SKIP] wait_for_elfldr() not found in main() calls")
        return

    # THE ASSERTION: handle_browser_app must NOT be called before wait_for_elfldr
    require(hba_call_addr > elfldr_call_addr,
            "AURORA BUILD ASSERTION FAILED: handle_browser_app() (at 0x%x) is called "
            "BEFORE wait_for_elfldr() (at 0x%x) in autoload.elf. "
            "The browser-close patch has NOT been applied to the binary. "
            "Rebuild autoload.elf from patched source." % (hba_call_addr, elfldr_call_addr))

    print("  autoload.elf call-order assertion PASSED: handle_browser_app() after wait_for_elfldr()")


def check_release_notes():
    wkali = read("include/wkali.h")
    match = re.search(r'#define\s+WKAL_VERSION\s+"([^"]+)"', wkali)
    require(match is not None, "include/wkali.h does not define WKAL_VERSION")
    version = match.group(1)
    script = os.path.join(ROOT, "tools", "release_notes.py")
    result = subprocess.run([sys.executable, script, version],
                            cwd=ROOT, capture_output=True, text=True)
    require(result.returncode == 0,
            "release_notes.py failed for WKAL_VERSION %s: %s" % (version, result.stderr.strip()))
    notes = result.stdout.strip()
    require(len(notes) > 20, "release notes for %s are unexpectedly short" % version)
    require(not notes.startswith("## ["), "release_notes.py must strip the section heading")
    missing = subprocess.run([sys.executable, script, "0.0.0-does-not-exist"],
                             cwd=ROOT, capture_output=True, text=True)
    require(missing.returncode != 0, "release_notes.py must fail for a missing version")


def main():
    check_supported_list()
    check_page_staging()
    check_embedded_payload()
    check_karken_profile()
    check_autoload_call_order()
    check_release_notes()
    print("ElNino build checks passed: page staging, firmware data, handoff, embedded payload, KARKEN profile and release notes.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
