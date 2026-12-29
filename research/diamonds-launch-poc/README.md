# Diamonds Launch PoC

This is the first isolated test for launching the installed DIAMOND homescreen
tile from a native payload after the runtime is already available.

It closes an existing foreground big app, obtains the foreground user, and
uses `sceSystemServiceLaunchApp` with title ID `DMND00001`. It deliberately
does not start WebKit, KARKEN, kstuff, HEN, or modify system files. A
successful return code only proves that the launch request was accepted; the
visible tile launch must still be verified on the console.

The target will change to `DMDN00001` only after the new Diamonds tile is
installed and this PoC succeeds against the current DIAMOND tile.
