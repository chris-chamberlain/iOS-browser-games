# Ninja Saga

3D action platformer for iPhone Safari, landscape. Built with Three.js (inlined, no CDN).

Current build: M2-01 Combat feel (3-hit combo, air/dash strike, hitstop, Earth Needle/Boulder, cracked walls, lock-on, Dummy Arena).

Play: https://chris-chamberlain.github.io/ios-browser-games/ninja-saga/
On iPhone, open the link in Safari, tap Share, Add to Home Screen, then launch from the icon for full screen.

Source: `source/` holds src (`sim.js`, `models.js`, `vfx.js`, `audio.js`, `app.js`, `template.html`), tools (`build.mjs`, `bundle-three.mjs`, `verify.mjs`, smoke tests) and lib (Three.js r187 bundle).
Build: `node source/tools/build.mjs <build-id> index.html` from inside `ninja-saga/`.
