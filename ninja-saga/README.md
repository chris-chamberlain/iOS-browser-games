# Ninja Saga

3D action platformer for iPhone Safari, landscape. Built with Three.js (inlined, no CDN).

Current build: M4-01 Ruined Temple (all 8 zones, 5 proximity lanterns, 14 Plague Rats + 5 Zombie Foot-Soldiers, hazards, 40 m & 72 m swims + bubbles, zone streaming).

Play: https://chris-chamberlain.github.io/ios-browser-games/ninja-saga/
On iPhone, open the link in Safari, tap Share, Add to Home Screen, then launch from the icon for full screen.

Source: `source/` holds src (`sim.js`, `models.js`, `vfx.js`, `audio.js`, `app.js`, `template.html`), tools (`build.mjs`, `bundle-three.mjs`, `verify.mjs`, smoke tests) and lib (Three.js r187 bundle).
Build: `node source/tools/build.mjs <build-id> index.html` from inside `ninja-saga/`.
