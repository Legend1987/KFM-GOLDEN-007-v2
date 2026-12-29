#!/usr/bin/env python3
"""Generate xxd-compatible C bytes for the unified autoloader build."""
import sys
from pathlib import Path

if len(sys.argv) != 4:
    raise SystemExit("usage: embed_binary.py INPUT OUTPUT SYMBOL")
data = Path(sys.argv[1]).read_bytes()
out = Path(sys.argv[2])
symbol = sys.argv[3]
lines = [f"unsigned char {symbol}[] = {{"]
for offset in range(0, len(data), 12):
    lines.append("  " + ", ".join(f"0x{b:02x}" for b in data[offset:offset + 12]) + ",")
lines.append("};")
lines.append(f"unsigned int {symbol}_len = {len(data)};")
out.write_text("\n".join(lines) + "\n", encoding="utf-8")
