# AURORA v1.1 userland hardening audit

Scope: `ps5-unified-autoloader` source and the checked-in userland ELF. No
exploit, kernel modification, marker change, or application probe was used.

## Implemented, reversible changes

- `src/launcher.c`: `SO_SNDTIMEO` is set to a 5-second idle timeout before
  streaming. This is not a total transfer deadline; each successful `send()`
  makes progress and the kernel timeout applies to the next blocked send.
- `src/launcher.c`: timing records are emitted at the start and end of
  `wait_for_elfldr`, file launch, memory launch, and byte streaming.
- `src/main.c`: `!<ms>` uses `strtol` with full-string validation and a
  0..60000 ms bound. The existing `!3000` remains unchanged.
- `src/main.c`: `snprintf` return values are checked before `stat()` or launch;
  truncated payload paths are rejected and logged.

## Static findings

| Classification | Location | Data path | Impact |
|---|---|---|---|
| [مؤكد] | `launcher.c:stream_bytes` | file/memory buffer → `send()` loop | Previously no idle timeout; a stalled peer could block indefinitely. The new timeout bounds the stall without bounding total transfer time. |
| [مؤكد] | `launcher.c:wait_for_elfldr` | retry loop → TCP `connect()` | Readiness is connect-only and does not prove protocol acceptance. Existing 50×200 ms behavior is unchanged. |
| [مؤكد] | `main.c:run_autoload_sequence` | config line → `strtol` → `usleep` | `atoi` accepted malformed/overflowed values ambiguously. Invalid or out-of-range values are now rejected. |
| [مؤكد] | `main.c:build_payload_path` | config line + config directory → `snprintf` → `stat`/launch | Truncation can no longer redirect a lookup to a different shortened path. |
| [تجريبي] | `launcher.c:configure_send_timeout` | socket send buffer → kernel socket timeout | Exact PS5 socket timeout behavior still needs device timing logs; failure is handled conservatively. |
| [غير مثبت] | all parsers | external config → payload execution | No memory-safety vulnerability is claimed from static strings or arbitrary crash reports. Runtime reachability and allocator behavior require a controlled test fixture. |

## Boundaries reviewed

- IPC/network: `socket`, `connect`, `send`, `close`; no application probes were
  added to 9021 or 9048.
- Files: `fopen`, `fgets(512)`, `snprintf(1024)`, `stat`, `open`, `read`,
  `close`.
- Conversion: the autoload delay is now bounded `strtol`; unrelated manager
  parsers were not changed.
- Lifetime: file descriptors are closed on normal and timeout/error paths in
  the modified launcher functions.
- Races: a stalled peer is bounded by idle timeout; no claim is made about
  marker or bootstrapper ordering.

## Deliberately unchanged

- `!3000` KARKEN sequence.
- `bootstrap_done`, `/system_tmp/onionhen/ready`, and bootstrapper binaries.
- DIAMOND v1.2.
