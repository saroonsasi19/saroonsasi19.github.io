/*
 * hero.js — drives the LMC/SMC/Milky Way animation behind the page header.
 *
 * Pauses whenever it scrolls out of view or the tab is hidden, and renders a single
 * static frame if the visitor prefers reduced motion.
 */
(function () {
  'use strict';

  var canvas = document.getElementById('hero-canvas');
  if (!canvas || !window.MagellanicSim) return;

  var $ = function (id) { return document.getElementById(id); };
  var elPlay = $('hero-play'), elReset = $('hero-reset'), elTime = $('hero-time'),
      elClock = $('hero-clock'), elRmw = $('hero-rmw'), elSep = $('hero-sep'),
      elStatus = $('hero-status');

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var small = window.innerWidth < 720;

  var sim = new MagellanicSim({
    nMW:  small ? 1100 : 2200,
    nLMC: small ? 1100 : 2200,
    nSMC: small ? 700  : 1400
  });

  var view = new MagellanicRenderer(canvas, sim, {
    alpha: small ? 0.55 : 0.62,
    pointSize: 11,
    trail: 0.28,
    starCount: small ? 110 : 200,
    fovMin: small ? 105 : 90,
    fovMax: small ? 480 : 520,
    offsetX: small ? 0 : 0.13,   // clear the header copy on wide screens
    rotX: -24, rotY: 16
  });

  var MYR_PER_FRAME = 4.0;
  var visible = true, playing = false, raf = 0;

  function readouts() {
    var rel = Math.round(sim.t - sim.o.tToday);
    if (elClock) elClock.textContent = (rel > 0 ? '+' : rel < 0 ? '−' : '') + Math.abs(rel) + ' Myr';
    if (elRmw) elRmw.textContent = sim.mwDistance().toFixed(0) + ' kpc';
    if (elSep) elSep.textContent = sim.separation().toFixed(1) + ' kpc';
    if (elTime && document.activeElement !== elTime) elTime.value = String(Math.round(sim.t));
    if (elStatus) {
      elStatus.textContent = rel === 0 ? 'today'
        : rel < 0 ? Math.abs(rel) + ' million years before today'
        : rel + ' million years after today';
    }
  }

  function frame() {
    raf = 0;
    if (sim.t >= sim.o.tEnd) { sim.reset(); view.clear(); }
    sim.stepBy(Math.max(1, Math.round(MYR_PER_FRAME / sim.o.dt)));
    view.draw();
    readouts();
    if (playing && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function sync() {
    var want = playing && visible && !document.hidden;
    if (want && !raf) raf = requestAnimationFrame(frame);
    else if (!want && raf) { cancelAnimationFrame(raf); raf = 0; }
  }

  function setPlaying(on) {
    playing = on;
    if (elPlay) {
      elPlay.setAttribute('aria-pressed', on ? 'true' : 'false');
      elPlay.setAttribute('aria-label', on ? 'Pause the animation' : 'Play the animation');
      elPlay.textContent = on ? 'Pause' : 'Play';
    }
    sync();
  }

  // Open part-way through the infall rather than at t = 0: at the very start the pair
  // is 225 kpc out, the view is at its widest, and the Milky Way falls behind the
  // header copy. From here all three galaxies are clear of the text straight away.
  sim.seek(700);

  // Paint on the next frame, once layout has definitely settled. Drawing immediately
  // can land while the canvas still has its pre-layout size, which leaves a smear
  // across the middle of the frame that the trail layer then never clears.
  function firstPaint() {
    view.resize();
    view.clear();
    view.draw();
    readouts();
  }
  firstPaint();
  requestAnimationFrame(firstPaint);

  if (reduced) {
    // one representative frame: just past the collision, with the Bridge in place
    sim.seek(sim.o.tToday + 120);
    view.clear(); view.draw(); readouts();
    setPlaying(false);
  }

  if (elPlay) elPlay.addEventListener('click', function () {
    if (!playing && sim.t >= sim.o.tEnd) { sim.reset(); view.clear(); }
    setPlaying(!playing);
  });

  if (elReset) elReset.addEventListener('click', function () {
    sim.reset(); view.clear(); view.draw(); readouts();
  });

  if (elTime) elTime.addEventListener('input', function () {
    setPlaying(false);
    sim.seek(Number(elTime.value));
    view.clear();     // drop the trail layer, or the old frame ghosts
    view.draw();
    readouts();
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (e) { visible = e[0].isIntersecting; sync(); },
      { threshold: 0 }).observe(canvas);
  }
  document.addEventListener('visibilitychange', sync);

  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { view.resize(); view.clear(); view.draw(); }, 150);
  });

  if (!reduced) setPlaying(true);

  // Exposed for the console self-checks documented in README.md
  window.__sim = { sim: sim, view: view };
})();
