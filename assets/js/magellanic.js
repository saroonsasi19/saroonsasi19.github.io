/*
 * magellanic.js — a restricted (test-particle) model of the Magellanic Clouds
 * falling into the Milky Way, in the spirit of the first-infall orbital histories
 * of Patel et al. (2020) and Besla et al. (2012), including the halo wake raised by
 * the LMC as described by Garavito-Camargo et al. (2019, 2021).
 *
 * Three live hosts — Milky Way, LMC, SMC — plus four massless tracer populations:
 * the Milky Way disc, the Milky Way stellar halo, the LMC disc and the SMC. Tracers
 * cost O(N) per step rather than O(N^2), so ~10,000 of them run at 60 fps in plain
 * JavaScript with no dependencies.
 *
 * The Milky Way is live rather than pinned at the origin, which matters: the wake has
 * two parts, and one of them is the reflex motion of the inner Galaxy as the LMC pulls
 * it off-centre from the outer halo. Nail the Milky Way to the origin and that half of
 * the signal disappears.
 *
 * Units are kpc, Myr and solar masses throughout.
 *
 * This is an illustration tuned for clarity, not a fit to data. See the caption in
 * index.html for what it does and does not include.
 */
(function (global) {
  'use strict';

  // G = 4.300917270e-6 kpc (km/s)^2 / Msun, converted with 1 km/s = 1.0227121e-3 kpc/Myr
  var G = 4.4985015792115836e-12; // kpc^3 Msun^-1 Myr^-2
  var KMS = 1.0227121e-3;         // one km/s expressed in kpc/Myr

  // Softening on the Hernquist cusp, so a tracer that lands on a centre stays finite.
  var EPS = 0.25; // kpc

  // tracer populations
  var MW_DISC = 0, LMC_T = 1, SMC_T = 2, MW_HALO = 3;

  var DEFAULTS = {
    // Hernquist spheres throughout. Scale radii are set so the circular-speed curves
    // match the observed ones: ~210 km/s at 50 kpc for the Milky Way, 97 km/s at
    // 8.7 kpc for the LMC, 55 km/s at 3 kpc for the SMC.
    mwMass:  1.3e12, mwScale: 30.0,
    lmcMass: 1.8e11, lmcScale: 18.0,
    smcMass: 6.0e9,  smcScale: 2.06,

    // LMC initial state relative to the Milky Way: near apocentre of a first-infall
    // orbit, falling in to a ~50 kpc pericentre.
    lmcR0: 225.0, lmcVr0: -37.8, lmcVt0: 58.0,

    // SMC initial state relative to the LMC: near apocentre of a bound, eccentric
    // orbit. Chosen so its last and closest pericentre — 6.0 kpc, a direct collision —
    // falls at t = 1670 Myr, thirty million years before the LMC reaches its own
    // pericentre about the Milky Way. That pair of events is "today".
    smcR0: 26.0, smcVt0: 24.0, smcIncl: 52.0,

    // Stellar halo tracers: spheroidal, spanning the region the LMC ploughs through.
    haloRmin: 18.0, haloRmax: 240.0,

    nMWdisc: 1500, nHalo: 5200, nLMC: 1900, nSMC: 1200,
    dt: 2.0,          // Myr
    tEnd: 2000.0,     // Myr
    tToday: 1700.0,   // Myr — where the clock reads zero (the Milky Way pericentre)
    seed: 20260806
  };

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Two uncorrelated standard normals from one uniform pair (Box–Muller).
  function gaussPair(rng) {
    var u = 1 - rng(), v = rng();
    var r = Math.sqrt(-2 * Math.log(u)), th = 2 * Math.PI * v;
    return [r * Math.cos(th), r * Math.sin(th)];
  }

  // Circular speed in a Hernquist sphere: v_c = sqrt(G M r) / (r + a)
  function vCirc(m, a, r) {
    return Math.sqrt(G * m * r) / (r + a);
  }

  // Enclosed mass of a Hernquist sphere, M(<r) = M r^2 / (r + a)^2.
  function mEnclosed(m, a, r) {
    var d = r + a;
    return m * r * r / (d * d);
  }

  function MagellanicSim(opts) {
    this.o = {};
    for (var k in DEFAULTS) this.o[k] = DEFAULTS[k];
    if (opts) for (var j in opts) if (opts[j] !== undefined) this.o[j] = opts[j];

    var o = this.o;
    var n = o.nMWdisc + o.nHalo + o.nLMC + o.nSMC;
    this.n = n;
    this.pos = new Float64Array(3 * n);
    this.vel = new Float64Array(3 * n);
    this.acc = new Float64Array(3 * n);
    this.tag = new Uint8Array(n);
    this.r0 = new Float64Array(n);      // initial galactocentric radius, for the wake map

    this.mw = new Float64Array(6);      // x,y,z,vx,vy,vz for each live host
    this.body = new Float64Array(6);    // LMC
    this.smc = new Float64Array(6);
    this.mwA = new Float64Array(3);
    this.bodyA = new Float64Array(3);
    this.smcA = new Float64Array(3);

    this.reset();
  }

  MagellanicSim.prototype.reset = function () {
    var o = this.o, rng = mulberry32(o.seed);
    this.t = 0;
    this.minMW = Infinity;
    this.minPair = Infinity;

    var mw = this.mw, b = this.body, s = this.smc;

    // --- the Magellanic pair, positioned relative to the Milky Way -------------
    b[0] = o.lmcR0; b[1] = 0; b[2] = 0;
    b[3] = o.lmcVr0 * KMS; b[4] = o.lmcVt0 * KMS; b[5] = 0;

    var ci = Math.cos(o.smcIncl * Math.PI / 180), si = Math.sin(o.smcIncl * Math.PI / 180);
    s[0] = b[0]; s[1] = b[1] + o.smcR0 * ci; s[2] = b[2] + o.smcR0 * si;
    s[3] = b[3] + o.smcVt0 * KMS; s[4] = b[4]; s[5] = b[5];

    // Milky Way starts at the origin, with whatever velocity puts the whole system's
    // centre of mass at rest — otherwise the frame drifts across the screen.
    mw[0] = mw[1] = mw[2] = 0;
    for (var i = 0; i < 3; i++) {
      mw[3 + i] = -(o.lmcMass * b[3 + i] + o.smcMass * s[3 + i]) / o.mwMass;
    }

    // --- tracers --------------------------------------------------------------
    var k = 0;
    // Milky Way disc: thin, rotating, for scale and context.
    k = this._seedDisc(rng, k, o.nMWdisc, MW_DISC, o.mwMass, o.mwScale, mw, {
      rScale: 5.5, rMax: 24.0, thick: 0.05, rotFrac: 1.0, disp: 12.0,
      incl: 10 * Math.PI / 180, inclY: 34 * Math.PI / 180
    });
    // Milky Way stellar halo: the population that carries the wake.
    k = this._seedHalo(rng, k, o.nHalo, mw);
    // LMC disc: only 18 degrees out of its orbital plane, so the SMC encounter stays
    // close to prograde and raises strong tails.
    k = this._seedDisc(rng, k, o.nLMC, LMC_T, o.lmcMass, o.lmcScale, b, {
      rScale: 3.0, rMax: 13.0, thick: 0.09, rotFrac: 1.0, disp: 8.0,
      incl: 18 * Math.PI / 180, inclY: 30 * Math.PI / 180
    });
    // SMC: extended and only weakly rotation-supported, like the real thing.
    this._seedDisc(rng, k, o.nSMC, SMC_T, o.smcMass, o.smcScale, s, {
      rScale: 2.2, rMax: 8.0, thick: 0.70, rotFrac: 0.5, disp: 20.0,
      incl: -40 * Math.PI / 180, inclY: 20 * Math.PI / 180
    });

    this._accel();
  };

  // A spheroidal, isotropic stellar halo following the host's own Hernquist density.
  //
  // Radii are drawn by inverting M(<r) = M r^2/(r+a)^2, so the tracer density follows
  // the mass density and the inner halo — where the LMC actually passes — is properly
  // populated. Speeds are a fixed fraction of the local circular speed in a random
  // direction: not a self-consistent distribution function, but near enough to
  // equilibrium that the halo neither collapses nor puffs up over 2 Gyr (checked).
  MagellanicSim.prototype._seedHalo = function (rng, start, count, host) {
    var o = this.o, a = o.mwScale, m = o.mwMass;
    var f = function (r) { return (r / (r + a)) * (r / (r + a)); };
    var uMin = f(o.haloRmin), uMax = f(o.haloRmax);
    var end = start + count;
    for (var i = start; i < end; i++) {
      var u = uMin + (uMax - uMin) * rng();
      var sq = Math.sqrt(u);
      var r = a * sq / (1 - sq);

      // isotropic direction
      var cth = 2 * rng() - 1, sth = Math.sqrt(1 - cth * cth), ph = 2 * Math.PI * rng();
      var x = r * sth * Math.cos(ph), y = r * sth * Math.sin(ph), z = r * cth;

      // Speed: a spread about ~0.95 v_c in a random direction. Because the directions
      // are isotropic, only two thirds of the kinetic energy goes into tangential
      // support, so the factor has to sit near unity — at 0.83 the halo contracts by
      // 13% over 2 Gyr, which would masquerade as a physical response to the LMC.
      var speed = vCirc(m, a, r) * (0.73 + 0.45 * rng());
      var c2 = 2 * rng() - 1, s2 = Math.sqrt(1 - c2 * c2), p2 = 2 * Math.PI * rng();
      var vx = speed * s2 * Math.cos(p2), vy = speed * s2 * Math.sin(p2), vz = speed * c2;

      var k = 3 * i;
      this.pos[k] = x + host[0]; this.pos[k + 1] = y + host[1]; this.pos[k + 2] = z + host[2];
      this.vel[k] = vx + host[3]; this.vel[k + 1] = vy + host[4]; this.vel[k + 2] = vz + host[5];
      this.tag[i] = MW_HALO;
      this.r0[i] = r;
    }
    return end;
  };

  // Lay down `count` disc tracers around a host, then tilt the configuration — about
  // the y axis by `inclY`, then about x by `incl` — and add the host's bulk motion.
  //
  // `incl` tilts the disc out of the orbital plane, which weakens the tidal response,
  // so it is kept small. `inclY` tilts it about an axis the camera does not share, so
  // the disc reads as an inclined ellipse without leaving the plane of the encounter.
  MagellanicSim.prototype._seedDisc = function (rng, start, count, tag, mass, scale, host, d) {
    var ci = Math.cos(d.incl), si = Math.sin(d.incl);
    var iy = d.inclY || 0, cj = Math.cos(iy), sj = Math.sin(iy);
    var end = start + count;
    for (var i = start; i < end; i++) {
      var r;
      do { r = -d.rScale * Math.log(1 - rng()); } while (r > d.rMax);
      r += 0.25;
      var th = 2 * Math.PI * rng();
      var x = r * Math.cos(th), y = r * Math.sin(th);
      var z = d.thick * r * gaussPair(rng)[0];

      var vc = vCirc(mass, scale, r) * d.rotFrac;
      var vx = -vc * Math.sin(th), vy = vc * Math.cos(th), vz = 0;

      var g1 = gaussPair(rng), g2 = gaussPair(rng);
      var sg = d.disp * KMS;
      vx += sg * g1[0]; vy += sg * g1[1]; vz += sg * g2[0];

      var xj = x * cj + z * sj, zj = -x * sj + z * cj;
      var vxj = vx * cj + vz * sj, vzj = -vx * sj + vz * cj;
      var yr = y * ci - zj * si, zr = y * si + zj * ci;
      var vyr = vy * ci - vzj * si, vzr = vy * si + vzj * ci;

      var k = 3 * i;
      this.pos[k] = xj + host[0]; this.pos[k + 1] = yr + host[1]; this.pos[k + 2] = zr + host[2];
      this.vel[k] = vxj + host[3]; this.vel[k + 1] = vyr + host[4]; this.vel[k + 2] = vzr + host[5];
      this.tag[i] = tag;
      this.r0[i] = r;
    }
    return end;
  };

  // Hernquist acceleration on a point at offset (dx,dy,dz) from a centre of mass m,
  // scale a: magnitude GM/(r+a)^2 directed at the centre, i.e. GM*d/(r (r+a)^2).
  function pull(out, dx, dy, dz, gm, a) {
    var r = Math.sqrt(dx * dx + dy * dy + dz * dz + EPS * EPS);
    var d = r + a;
    var w = gm / (r * d * d);
    out[0] += w * dx; out[1] += w * dy; out[2] += w * dz;
    return r;
  }

  MagellanicSim.prototype._accel = function () {
    var o = this.o;
    var mw = this.mw, b = this.body, s = this.smc;
    var mwA = this.mwA, bA = this.bodyA, sA = this.smcA;
    var gM = G * o.mwMass, gL = G * o.lmcMass, gS = G * o.smcMass;
    var aM = o.mwScale, aL = o.lmcScale, aS = o.smcScale;

    mwA[0] = mwA[1] = mwA[2] = 0;
    bA[0] = bA[1] = bA[2] = 0;
    sA[0] = sA[1] = sA[2] = 0;

    // --- the three live hosts on each other ----------------------------------
    // Each pair shares one combined scale radius so the forces stay equal and
    // opposite and momentum is conserved.
    var rML = pull(mwA, b[0] - mw[0], b[1] - mw[1], b[2] - mw[2], gL, aM + aL);
    pull(bA, mw[0] - b[0], mw[1] - b[1], mw[2] - b[2], gM, aM + aL);

    pull(mwA, s[0] - mw[0], s[1] - mw[1], s[2] - mw[2], gS, aM + aS);
    pull(sA, mw[0] - s[0], mw[1] - s[1], mw[2] - s[2], gM, aM + aS);

    var rLS = pull(bA, s[0] - b[0], s[1] - b[1], s[2] - b[2], gS, aL + aS);
    pull(sA, b[0] - s[0], b[1] - s[1], b[2] - s[2], gL, aL + aS);

    if (rML < this.minMW) { this.minMW = rML; this.tPeriMW = this.t; }
    if (rLS < this.minPair) { this.minPair = rLS; this.tPeriPair = this.t; }

    // --- tracers -------------------------------------------------------------
    var p = this.pos, acc = this.acc, n = this.n;
    var mx = mw[0], my = mw[1], mz = mw[2];
    var bx = b[0], by = b[1], bz = b[2];
    var sx = s[0], sy = s[1], sz = s[2];
    var eps2 = EPS * EPS;

    for (var i = 0; i < n; i++) {
      var k = 3 * i, px = p[k], py = p[k + 1], pz = p[k + 2];
      var qx, qy, qz, r, d, w;

      qx = mx - px; qy = my - py; qz = mz - pz;
      r = Math.sqrt(qx * qx + qy * qy + qz * qz + eps2); d = r + aM;
      w = gM / (r * d * d);
      var ax = w * qx, ay = w * qy, az = w * qz;

      qx = bx - px; qy = by - py; qz = bz - pz;
      r = Math.sqrt(qx * qx + qy * qy + qz * qz + eps2); d = r + aL;
      w = gL / (r * d * d);
      ax += w * qx; ay += w * qy; az += w * qz;

      qx = sx - px; qy = sy - py; qz = sz - pz;
      r = Math.sqrt(qx * qx + qy * qy + qz * qz + eps2); d = r + aS;
      w = gS / (r * d * d);
      ax += w * qx; ay += w * qy; az += w * qz;

      acc[k] = ax; acc[k + 1] = ay; acc[k + 2] = az;
    }
  };

  // One kick–drift–kick leapfrog step.
  MagellanicSim.prototype.step = function () {
    var dt = this.o.dt, hd = 0.5 * dt;
    var mw = this.mw, b = this.body, s = this.smc;
    var mwA = this.mwA, bA = this.bodyA, sA = this.smcA;
    var p = this.pos, v = this.vel, a = this.acc, n3 = 3 * this.n;
    var i;

    for (i = 0; i < 3; i++) {
      mw[3 + i] += hd * mwA[i]; mw[i] += dt * mw[3 + i];
      b[3 + i] += hd * bA[i];   b[i] += dt * b[3 + i];
      s[3 + i] += hd * sA[i];   s[i] += dt * s[3 + i];
    }
    for (i = 0; i < n3; i++) { v[i] += hd * a[i]; p[i] += dt * v[i]; }

    this._accel();

    for (i = 0; i < 3; i++) {
      mw[3 + i] += hd * mwA[i]; b[3 + i] += hd * bA[i]; s[3 + i] += hd * sA[i];
    }
    for (i = 0; i < n3; i++) v[i] += hd * a[i];

    this.t += dt;
  };

  MagellanicSim.prototype.stepBy = function (steps) {
    for (var i = 0; i < steps; i++) this.step();
  };

  // Seek to an absolute time. Backwards seeks re-integrate from t = 0, which keeps
  // the model exactly reproducible.
  MagellanicSim.prototype.seek = function (t) {
    if (t < this.t) this.reset();
    var steps = Math.round((t - this.t) / this.o.dt);
    for (var i = 0; i < steps; i++) this.step();
  };

  MagellanicSim.prototype.mwDistance = function () {
    var b = this.body, m = this.mw;
    var dx = b[0] - m[0], dy = b[1] - m[1], dz = b[2] - m[2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };

  MagellanicSim.prototype.separation = function () {
    var b = this.body, s = this.smc;
    var dx = s[0] - b[0], dy = s[1] - b[1], dz = s[2] - b[2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };

  // How far the Milky Way centre has been pulled from where it started. This is the
  // reflex motion that shows up observationally as the inner Galaxy moving relative
  // to the outer stellar halo.
  MagellanicSim.prototype.mwReflex = function () {
    var m = this.mw;
    return Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]);
  };

  global.MagellanicSim = MagellanicSim;
  global.MagellanicSim.G = G;
  global.MagellanicSim.KMS = KMS;
  global.MagellanicSim.vCirc = vCirc;
  global.MagellanicSim.mEnclosed = mEnclosed;
  global.MagellanicSim.POP = { MW_DISC: MW_DISC, LMC: LMC_T, SMC: SMC_T, MW_HALO: MW_HALO };
})(window);
