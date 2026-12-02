# Ninja Saga

3D action platformer for iPhone Safari, landscape. Built with Three.js (inlined, no CDN).

Current build: M5-01 Complete Ruined Temple vertical slice (all 8 zones, 5 lanterns, combat combo + Earth magic + lock-on, Plague Rats & Zombie Foot-Soldiers, Rival Fighter & two-phase Mech Zombie bosses, 5 s Portal reveal & completion screen, 1.03 MB self-contained HTML).

Play: https://chris-chamberlain.github.io/ios-browser-games/ninja-saga/
On iPhone, open the link in Safari, tap Share, Add to Home Screen, then launch from the icon for full screen.

Source: `source/` holds src (`sim.js`, `models.js`, `vfx.js`, `audio.js`, `app.js`, `template.html`), tools (`build.mjs`, `bundle-three.mjs`, `verify.mjs`, smoke tests) and lib (Three.js r187 bundle).
Build: `node source/tools/build.mjs <build-id> index.html` from inside `ninja-saga/`.
