#!/usr/bin/env python3
"""AURORA v1.0 — Binary patch for payloads/autoload.elf.

Removes the early handle_browser_app() call from main() so the PS5 browser
stays open while HEN/FPKG payloads are loading.  The function is identified
dynamically by its string references ("SceNKWebProcess",
"handle_browser_app: WebKit browser"), not by a hardcoded address.

The patch is a 5-byte NOP over the CALL instruction.  No bytes are added or
removed — file size is unchanged.

Usage:
    python tools/apply_aurora_patch.py          # patch payloads/autoload.elf
    python tools/apply_aurora_patch.py --verify # check without writing
"""
import os
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAYLOAD = os.path.join(ROOT, "payloads", "autoload.elf")

def die(msg):
    print("AURORA PATCH ERROR: " + msg, file=sys.stderr)
    sys.exit(1)

def parse_elf_sections(data):
    if data[:4] != b"\x7fELF":
        die("not an ELF file")
    e_shoff = struct.unpack_from("<Q", data, 0x28)[0]
    e_shentsize = struct.unpack_from("<H", data, 0x3A)[0]
    e_shnum = struct.unpack_from("<H", data, 0x3C)[0]
    e_shstrndx = struct.unpack_from("<H", data, 0x3E)[0]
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
        end = shstrtab.find(b"\x00", sh_name)
        name = shstrtab[sh_name:end].decode("ascii", errors="replace")
        sections[name] = (sh_addr, sh_offset, sh_size)
    return sections

def main():
    verify_only = "--verify" in sys.argv

    try:
        from capstone import Cs, CS_ARCH_X86, CS_MODE_64
    except ImportError:
        die("capstone is required: pip install capstone")

    with open(PAYLOAD, "rb") as f:
        data = bytearray(f.read())

    sections = parse_elf_sections(data)
    if ".text" not in sections or ".rodata" not in sections:
        die("missing .text or .rodata section")

    text_vaddr, text_offset, text_size = sections[".text"]
    rodata_vaddr, rodata_offset, rodata_size = sections[".rodata"]
    text_bytes = bytes(data[text_offset:text_offset + text_size])

    md = Cs(CS_ARCH_X86, CS_MODE_64)
    md.detail = True
    all_insns = list(md.disasm(text_bytes, text_vaddr))

    def identify_func(func_addr, markers):
        func_bytes = text_bytes[func_addr:func_addr + 1024]
        for insn in md.disasm(func_bytes, func_addr):
            if insn.mnemonic == "ret":
                break
            if insn.mnemonic == "lea" and "rip" in insn.op_str:
                for op in insn.operands:
                    if op.type == 3:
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

    # Locate main() by its banner string
    banner = b"[autoloader] ps5-autoloader v"
    idx = data.find(banner)
    if idx < 0:
        die("banner string not found")
    banner_vaddr = rodata_vaddr + (idx - rodata_offset)

    main_ref_addr = None
    for insn in all_insns:
        if insn.mnemonic == "lea" and "rip" in insn.op_str:
            for op in insn.operands:
                if op.type == 3:
                    eff = insn.address + insn.size + op.mem.disp
                    if eff == banner_vaddr:
                        main_ref_addr = insn.address
                        break
            if main_ref_addr is not None:
                break
    if main_ref_addr is None:
        die("could not locate main() by string xref")

    # Walk backwards to find prologue
    for i, insn in enumerate(all_insns):
        if insn.address >= main_ref_addr:
            for j in range(i - 1, max(i - 50, 0), -1):
                if all_insns[j].mnemonic == "push" and "rbp" in all_insns[j].op_str:
                    main_ref_addr = all_insns[j].address
                    break
            break

    # Collect direct calls in main()
    main_code = text_bytes[main_ref_addr:main_ref_addr + 2048]
    calls = []
    for insn in md.disasm(main_code, main_ref_addr):
        if insn.mnemonic == "ret":
            break
        if insn.mnemonic == "call" and insn.op_str.startswith("0x"):
            try:
                target = int(insn.op_str, 16)
            except ValueError:
                continue
            if target != 0:
                calls.append((insn.address, target, insn.size))

    # Identify handle_browser_app and wait_for_elfldr calls
    hba_info = None
    elfldr_info = None
    for call_addr, target, size in calls:
        if target >= text_size:
            continue
        if hba_info is None and identify_func(target, ["handle_browser_app", "SceNKWebProcess"]):
            hba_info = (call_addr, target, size)
        if elfldr_info is None and identify_func(target, ["Waiting for elfldr", "elfldr ready"]):
            elfldr_info = (call_addr, target, size)

    if hba_info is None:
        print("handle_browser_app() call not found in main() — already patched or removed")
        return 0

    if elfldr_info is None:
        die("wait_for_elfldr() not found in main()")

    hba_addr, hba_target, hba_size = hba_info
    elfldr_addr = elfldr_info[0]

    if hba_addr >= elfldr_addr:
        print("handle_browser_app() already called after wait_for_elfldr() — no patch needed")
        return 0

    # Verify the bytes at the call site (may have prefix bytes like 0x67)
    file_offset = text_offset + (hba_addr - text_vaddr)
    call_bytes = data[file_offset:file_offset + hba_size]
    if 0xE8 not in call_bytes:
        die("expected CALL (0xE8) in instruction at offset 0x%x, got %s" % (file_offset, call_bytes.hex()))

    print("AURORA PATCH: handle_browser_app() at 0x%x (file offset 0x%x)" % (hba_addr, file_offset))
    print("  target: 0x%x  size: %d bytes" % (hba_target, hba_size))
    print("  call bytes: %s" % call_bytes.hex())
    print("  wait_for_elfldr() at 0x%x" % elfldr_addr)
    print("  ORDER: handle_browser_app BEFORE wait_for_elfldr — PATCHING")

    if verify_only:
        print("  --verify: would NOP %d bytes at file offset 0x%x" % (hba_size, file_offset))
        return 1  # nonzero = patch needed

    # Apply NOP patch
    for i in range(hba_size):
        data[file_offset + i] = 0x90
    print("  NOP applied: %s" % data[file_offset:file_offset + hba_size].hex())

    with open(PAYLOAD, "wb") as f:
        f.write(data)

    print("AURORA PATCH APPLIED to %s" % PAYLOAD)
    print("  handle_browser_app() removed from early execution path")
    print("  browser will remain open during HEN/FPKG payload loading")
    return 0


if __name__ == "__main__":
    sys.exit(main())
