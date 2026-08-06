/*
 * hero.js — renders the Magellanic Clouds behind the page header.
 *
 * Currently a SINGLE STATIC FRAME at 800 Myr before the present day: the pair is well
 * inside the Milky Way's halo and falling in, but the LMC–SMC collision has not
 * happened yet. The engine in magellanic.js is fully time-dependent — to bring the
 * animation back, see the note at the bottom of this file.
 */
(function () {
  'use strict';

  var canvas = document.getElementById('hero-canvas');
  if (!canvas || !window.MagellanicSim) return;

  var small = window.innerWidth < 720;

  var sim = new MagellanicSim({
    nMW:  small ? 1100 : 2200,
    nLMC: small ? 1100 : 2200,
    nSMC: small ? 700  : 1400
  });

  var view = new MagellanicRenderer(canvas, sim, {
    alpha: small ? 0.55 : 0.62,
    pointSize: 11,
    trail: 0,                     // no trails: this is a still, not a moving frame
    starCount: small ? 110 : 200,
    fovMin: small ? 105 : 90,
    fovMax: small ? 480 : 520,
    offsetX: small ? 0 : 0.21,    // clear the header copy on wide screens
    rotX: -24, rotY: 16
  });

  // The epoch on display, in Myr before the present day.
  var LOOKBACK = 800;
  sim.seek(sim.o.tToday - LOOKBACK);

  var elLabel = document.getElementById('hero-epoch');
  var elRmw = document.getElementById('hero-rmw');
  var elSep = document.getElementById('hero-sep');

  function paint() {
    view.resize();
    view.clear();
    view.draw();
    if (elLabel) elLabel.textContent = '−' + LOOKBACK + ' Myr';
    if (elRmw) elRmw.textContent = sim.mwDistance().toFixed(0) + ' kpc';
    if (elSep) elSep.textContent = sim.separation().toFixed(1) + ' kpc';
  }

  // Paint now, then again on the next frame once layout has definitely settled —
  // drawing before that can land while the canvas still has its pre-layout size.
  paint();
  requestAnimationFrame(paint);

  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(paint, 150);
  });

  // Exposed for the console self-checks documented in README.md
  window.__sim = { sim: sim, view: view };

  /* ---------------------------------------------------------------------------
   * To restore the animation: set `trail` back to 0.28 above, then drive the sim
   * with a requestAnimationFrame loop calling sim.stepBy(2) and view.draw(), gated
   * on an IntersectionObserver and document.hidden so it pauses off-screen. The
   * transport controls that went with it are still in index.html, commented out
   * just below the hero canvas.
   * ------------------------------------------------------------------------- */
})();
