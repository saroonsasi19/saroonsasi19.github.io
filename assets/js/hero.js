/*
 * hero.js — drives the Magellanic Clouds animation behind the page header.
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
      elEpoch = $('hero-epoch'), elRmw = $('hero-rmw'), elSep = $('hero-sep'),
      elStatus = $('hero-status');

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var small = window.innerWidth < 720;

  var sim = new MagellanicSim({
    nMW:  small ? 2800 : 5000,
    nLMC: small ? 1000 : 1700,
    nSMC: small ? 700  : 1100
  });

  var view = new MagellanicRenderer(canvas, sim, {
    alpha: small ? 0.55 : 0.62,
    pointSize: 11,
    trail: 0.28,
    starCount: small ? 110 : 200,
    // camera locked on the Milky Way at the origin, at a fixed scale
    autoFrame: false,
    // Widened a little and nudged right so the Galaxy clears the header copy: dead
    // centre at 200 kpc put two thirds of the disc behind the text scrim.
    fovKpc: small ? 230 : 250,
    offsetX: small ? 0 : 0.10,
    rotX: -72, rotY: 0
  });

  // Paced in simulated time per real second, not per frame: tying it to frames made it
  // run at double speed on a 120 Hz display. The leftover is carried between frames so
  // the rate is not quantised to whole 2 Myr steps.
  var MYR_PER_SECOND = 150;
  var visible = true, playing = false, raf = 0, lastNow = 0, carry = 0;

  function readouts() {
    var rel = Math.round(sim.t - sim.o.tToday);
    if (elEpoch) elEpoch.textContent = (rel > 0 ? '+' : rel < 0 ? '−' : '') + Math.abs(rel) + ' Myr';
    if (elRmw) elRmw.textContent = sim.mwDistance().toFixed(0) + ' kpc';
    if (elSep) elSep.textContent = sim.separation().toFixed(1) + ' kpc';
    if (elTime && document.activeElement !== elTime) elTime.value = String(Math.round(sim.t));
    if (elStatus) {
      elStatus.textContent = rel === 0 ? 'the present day'
        : rel < 0 ? Math.abs(rel) + ' million years before today'
        : rel + ' million years after today';
    }
  }

  function frame(now) {
    raf = 0;
    if (!lastNow) lastNow = now;
    // clamp: coming back from a hidden tab hands us a huge delta
    var dtSec = Math.min((now - lastNow) / 1000, 0.1);
    lastNow = now;

    if (sim.t >= sim.o.tEnd) { sim.reset(); view.clear(); carry = 0; }

    carry += dtSec * MYR_PER_SECOND;
    var steps = Math.floor(carry / sim.o.dt);
    if (steps > 0) { carry -= steps * sim.o.dt; sim.stepBy(steps); }

    view.draw();
    readouts();
    if (playing && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function sync() {
    var want = playing && visible && !document.hidden;
    if (want && !raf) { lastNow = 0; raf = requestAnimationFrame(frame); }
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

  // Open a little before the Stream-forming passage rather than at t = 0.
  sim.seek(2600);

  // Paint on the next frame too, once layout has definitely settled — drawing before
  // that can land while the canvas still has its pre-layout size, which leaves a smear
  // across the middle that the trail layer never clears.
  function firstPaint() {
    view.resize();
    view.clear();
    view.draw();
    readouts();
  }
  firstPaint();
  requestAnimationFrame(firstPaint);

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

  if (reduced) {
    // one representative frame: at pericentre, with the wake at its strongest
    sim.seek(sim.o.tToday);
    view.clear(); view.draw(); readouts();
    setPlaying(false);
  } else {
    setPlaying(true);
  }

  // Exposed for the console self-checks documented in README.md
  window.__sim = { sim: sim, view: view };
})();
