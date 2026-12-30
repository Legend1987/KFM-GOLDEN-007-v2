#!/usr/bin/env python3
"""Apply the audited DIAMOND v1.1 autoloader lifecycle fix.

The target is verified by its pre-patch SHA-256 and the known call bytes before
the six-byte address-prefixed CALL to handle_browser_app().
"""
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAYLOAD = ROOT / "payloads" / "autoload.elf"
BEFORE = "33a76cb08647876d16524e0bae8253b90e507b45f159bb41dd7e894885851529"
AFTER = "1b74ec9ac86fc0bbbac4e35057aaabb01d66790e6ea0972f8f23df7bf1dbc7a7"
OFFSET = 0x4031
OLD = bytes.fromhex("67e8c40f0000")
NEW = b"\x90" * len(OLD)

data = bytearray(PAYLOAD.read_bytes())
if hashlib.sha256(data).hexdigest() == AFTER:
    print("already patched", AFTER)
    raise SystemExit(0)
if hashlib.sha256(data).hexdigest() != BEFORE:
    raise SystemExit("unexpected autoload.elf SHA-256; refusing to patch")
if data[OFFSET:OFFSET + len(OLD)] != OLD:
    raise SystemExit("unexpected CALL bytes; refusing to patch")
data[OFFSET:OFFSET + len(OLD)] = NEW
PAYLOAD.write_bytes(data)
actual = hashlib.sha256(data).hexdigest()
if actual != AFTER:
    raise SystemExit(f"post-patch SHA-256 mismatch: {actual}")
print(f"patched {PAYLOAD}: {BEFORE} -> {actual}")
