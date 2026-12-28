# GOLDEN v3 — KARKEN HEN profile

This branch keeps the GOLDEN installer, AppCache and ElNino WebKit/kernel
chain, then uses the embedded unified autoloader to run the legacy KARKEN
sequence without starting Payload Manager automatically:

```text
WebKit/kernel chain -> elfldr -> kstuff -> 3000 ms -> bootstrapper
```

The installer writes the two user-supplied KARKEN payloads to
`/data/golden/karken/` and creates `/data/ps5_autoloader/autoload.txt`. The
unified autoloader sees that configuration and loads the listed payloads in
order. Because a configuration exists, its fallback Payload Manager is not
started.

v3 adds a guarded single-attempt state machine, a lightweight live monitor,
bounded AppCache retry and atomic payload installation. The monitor
distinguishes payload handoff from confirmed HEN; the KARKEN binaries remain
unchanged.

The binary payloads are firmware-specific and this profile is currently
labelled 14.00. Do not use it on another firmware without replacing both
payloads with a matching KARKEN build.
