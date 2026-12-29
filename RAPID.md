# RAPID v1.0

RAPID is a conservative timing profile for the GOLDEN/KARKEN installer.

Changes in this profile:

- Default `autoloaddelay`: 200 ms instead of 500 ms.
- Optional `?readypoll=1` uses a hard 750 ms deadline.
- `?safe=1` restores the 500 ms handoff delay and disables ready polling.
- RAPID-14.00 selects the documented `kstuff-ng` P3 payload while retaining
  the original `kstuff-14.00.elf` in the installer as a rollback copy.
- This profile is for firmware 14.00 only. It must not be used as a claim of
  compatibility with 14.20–14.42.

The profile is intended for A/B testing. It does not claim that the shorter
handoff delay reduces HEN-ready time; that must be measured on the console.
