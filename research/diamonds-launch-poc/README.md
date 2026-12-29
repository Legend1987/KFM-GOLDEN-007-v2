# Diamonds Launch PoC

This is an isolated test for launching the installed GOLDEN homescreen tile
from a native payload through the LncUtil title-launch service.

It closes an existing foreground big app, obtains the foreground user, and
resolves LncUtil from `libSceSystemService.sprx`, initializes LncUtil, and
uses the three-argument `sceLncUtilLaunchApp` with `DMND00001`, followed by
optional focus handoff. It deliberately
does not start WebKit, KARKEN, kstuff, HEN, or modify system files. A
successful return code only proves that the launch request was accepted; the
visible tile launch must still be verified on the console.

The target can change to `DMDN00001` only after the new Diamonds tile is
installed and this PoC succeeds against the current GOLDEN tile.
