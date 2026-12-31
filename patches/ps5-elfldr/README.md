# ps5-elfldr Security Hardening Patch

## Source
- **Upstream**: https://github.com/itsPLK/ps5-elfldr
- **Base commit**: `8e1af353821ab7147ac0cbe298453135b0b7d350`
- **Patch commit**: `272c90fda7508166c47eaaf56bc3d15111be7b88` (local only)
- **Date**: 2026-12-31

## Apply
```bash
cd third_party/ps5-elfldr
git apply ../../patches/ps5-elfldr/nova-security-hardening.patch
```

## Verify
```bash
# Check patch applied cleanly
git diff --stat
# Expected: elfldr.c +26-6, selfldr.c +5-1, uri.c +22-2
```

## Revert
```bash
cd third_party/ps5-elfldr
git checkout -- elfldr.c selfldr.c uri.c
```

## Fixes included
| ID | File | Type | Confirmed |
|----|------|------|-----------|
| V-8 | elfldr.c | OOB phdr/shdr bounds | ASan |
| V-1 | elfldr.c | sizeof bug + MAX_ELF_SIZE | static |
| V-2 | selfldr.c | unbounded malloc + zero | static |
| V-URI-1 | uri.c | NULL deref in uri_get_path | ASan |
| V-URI-7 | uri.c | path traversal + realpath | static |
| V-URI-8 | uri.c | NUL byte %00 rejection | static |

## SHA-256 (patched files)
```
8238bc82... elfldr.c
e7c0a7a9... selfldr.c
4ee56ded... uri.c
```

## Regression tests
26/26 PASS under `-fsanitize=address,undefined`
See: `nova_regression_v2.c` in scratchpad
