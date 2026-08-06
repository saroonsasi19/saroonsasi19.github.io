/*
 * magellanic.js — a restricted (test-particle) model of the Magellanic Clouds
 * falling into the Milky Way, in the spirit of the first-infall orbital histories
 * of Patel et al. (2020) and Besla et al. (2012).
 *
 * Three hosts: a static Milky Way at the origin, and a live LMC and SMC that orbit
 * each other while the pair falls in. Everything else is a massless tracer, so the
 * cost is O(N) per step rather than O(N^2) and several thousand particles run
 * comfortably at 60 fps in plain JavaScript with no dependencies.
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

  var DEFAULTS = {
    // Hernquist spheres throughout. Scale radii are set so the circular-speed curves
    // match the observed ones: ~210 km/s at 50 kpc for the Milky Way, 97 km/s at
    // 8.7 kpc for the LMC, 55 km/s at 3 kpc for the SMC. A Hernquist profile (rather
    // than a Plummer) matters here — its mass is far more centrally concentrated,
    // which is what makes the tidal field at pericentre strong enough to strip the SMC.
    mwMass:  1.3e12, mwScale: 30.0,
    lmcMass: 1.8e11, lmcScale: 18.0,
    smcMass: 6.0e9,  smcScale: 2.06,

    // LMC initial state relative to the Milky Way: near apocentre of a first-infall
    // orbit, falling in to a ~50 kpc pericentre.
    lmcR0: 225.0, lmcVr0: -37.8, lmcVt0: 71.1,

    // SMC initial state relative to the LMC: near apocentre of a bound, eccentric
    // orbit. Chosen so its third and closest pericentre — 4.8 kpc, a direct
    // collision — falls at t = 1780 Myr, the same moment the LMC reaches its Milky
    // Way pericentre. That is "today": the Bridge on screen is freshly made.
    smcR0: 26.0, smcVt0: 36.0, smcIncl: 52.0,

    nMW: 2200, nLMC: 2200, nSMC: 1400,
    dt: 2.0,          // Myr
    tEnd: 2000.0,     // Myr
    tToday: 1780.0,   // Myr — where the clock reads zero
    seed: 20260806
  };

  // Filled in by calibrate() on first use: when the LMC reaches its Milky Way
  // pericentre, and when the SMC last passes close to the LMC. Used to label the
  // clock so that t = 0 on screen means "today".
  var TIMING = null;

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

    var n = this.o.nMW + this.o.nLMC + this.o.nSMC;
    this.n = n;
    this.pos = new Float64Array(3 * n);
    this.vel = new Float64Array(3 * n);
    this.acc = new Float64Array(3 * n);
    this.tag = new Uint8Array(n);      // 0 = Milky Way, 1 = LMC, 2 = SMC
    this.body = new Float64Array(6);   // LMC x,y,z,vx,vy,vz
    this.smc = new Float64Array(6);
    this.bodyA = new Float64Array(6);  // LMC then SMC accelerations

    this.reset();
  }

  MagellanicSim.prototype.reset = function () {
    var o = this.o, rng = mulberry32(o.seed);
    this.t = 0;
    this.minMW = Infinity;
    this.minPair = Infinity;

    // --- the Magellanic pair -------------------------------------------------
    var b = this.body, s = this.smc;
    b[0] = o.lmcR0; b[1] = 0; b[2] = 0;
    b[3] = o.lmcVr0 * KMS; b[4] = o.lmcVt0 * KMS; b[5] = 0;

    // SMC offset from the LMC, in a plane inclined to the infall orbit so the
    // encounter is not coplanar with the fall into the Milky Way.
    var ci = Math.cos(o.smcIncl * Math.PI / 180), si = Math.sin(o.smcIncl * Math.PI / 180);
    var dx = 0, dy = o.smcR0 * ci, dz = o.smcR0 * si;
    var vt = o.smcVt0 * KMS;
    s[0] = b[0] + dx; s[1] = b[1] + dy; s[2] = b[2] + dz;
    s[3] = b[3] + vt; s[4] = b[4]; s[5] = b[5];

    // --- tracers -------------------------------------------------------------
    var i = 0;
    // The Milky Way disc: a big, thin, face-on-ish spiral for scale and context.
    i = this._seedDisc(rng, i, o.nMW, 0, o.mwMass, o.mwScale, [0, 0, 0, 0, 0, 0], {
      rScale: 5.5, rMax: 24.0, thick: 0.05, rotFrac: 1.0, disp: 12.0,
      incl: 10 * Math.PI / 180, inclY: 34 * Math.PI / 180
    });
    // The LMC disc: only 18 degrees out of its orbital plane about the Milky Way, so
    // the encounter with the SMC stays close to prograde and raises strong tails.
    i = this._seedDisc(rng, i, o.nLMC, 1, o.lmcMass, o.lmcScale, b, {
      rScale: 3.0, rMax: 13.0, thick: 0.09, rotFrac: 1.0, disp: 8.0,
      incl: 18 * Math.PI / 180, inclY: 30 * Math.PI / 180
    });
    // The SMC is deliberately extended and only weakly rotation-supported, like the
    // real thing: at a few-kpc pericentre its tidal radius shrinks to ~2 kpc, so
    // everything outside that is stripped into the Bridge.
    this._seedDisc(rng, i, o.nSMC, 2, o.smcMass, o.smcScale, s, {
      rScale: 2.2, rMax: 8.0, thick: 0.70, rotFrac: 0.5, disp: 20.0,
      incl: -40 * Math.PI / 180, inclY: 20 * Math.PI / 180
    });

    this._accel();
  };

  // Lay down `count` tracers around a host, then tilt the configuration — about the
  // y axis by `inclY`, then about x by `incl` — and add the host's bulk motion.
  //
  // The two axes do different jobs. `incl` tilts the disc out of the orbital plane,
  // which weakens the tidal response, so it is kept small. `inclY` tilts the disc
  // about an axis the camera does not share, so the disc reads as an inclined
  // ellipse on screen without being taken out of the plane of the encounter.
  MagellanicSim.prototype._seedDisc = function (rng, start, count, tag, mass, scale, host, d) {
    var ci = Math.cos(d.incl), si = Math.sin(d.incl);
    var iy = d.inclY || 0, cj = Math.cos(iy), sj = Math.sin(iy);
    var end = start + count;
    for (var i = start; i < end; i++) {
      // exponential radii, truncated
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

      // rotate about y, then about x, then offset into the host frame
      var xj = x * cj + z * sj, zj = -x * sj + z * cj;
      var vxj = vx * cj + vz * sj, vzj = -vx * sj + vz * cj;

      var yr = y * ci - zj * si, zr = y * si + zj * ci;
      var vyr = vy * ci - vzj * si, vzr = vy * si + vzj * ci;

      var k = 3 * i;
      this.pos[k] = xj + host[0]; this.pos[k + 1] = yr + host[1]; this.pos[k + 2] = zr + host[2];
      this.vel[k] = vxj + host[3]; this.vel[k + 1] = vyr + host[4]; this.vel[k + 2] = vzr + host[5];
      this.tag[i] = tag;
    }
    return end;
  };

  // Accelerations for the two live bodies and every tracer.
  //
  // For a Hernquist sphere the inward acceleration is GM/(r+a)^2, so as a vector
  // pointing from the particle to the centre it is  GM * d / (r (r + a)^2).
  MagellanicSim.prototype._accel = function () {
    var o = this.o, b = this.body, s = this.smc, ba = this.bodyA;
    var gM = G * o.mwMass, gL = G * o.lmcMass, gS = G * o.smcMass;
    var aM = o.mwScale, aL = o.lmcScale, aS = o.smcScale;
    var eps2 = EPS * EPS;
    var d, rr, w;

    // --- LMC and SMC: the static Milky Way, then each other -------------------
    rr = Math.sqrt(b[0] * b[0] + b[1] * b[1] + b[2] * b[2] + eps2); d = rr + aM;
    w = gM / (rr * d * d);
    ba[0] = -w * b[0]; ba[1] = -w * b[1]; ba[2] = -w * b[2];
    if (rr < this.minMW) { this.minMW = rr; this.tPeriMW = this.t; }

    rr = Math.sqrt(s[0] * s[0] + s[1] * s[1] + s[2] * s[2] + eps2); d = rr + aM;
    w = gM / (rr * d * d);
    ba[3] = -w * s[0]; ba[4] = -w * s[1]; ba[5] = -w * s[2];

    // Both directions of the mutual pull use the same combined scale radius,
    // a_pair = a_LMC + a_SMC, so the forces stay equal and opposite. (Giving each
    // direction its own scale, as if each centre were a point mass inside the
    // other's sphere, breaks Newton's third law.)
    var aPair = aL + aS;
    var dx = s[0] - b[0], dy = s[1] - b[1], dz = s[2] - b[2];
    var sep = Math.sqrt(dx * dx + dy * dy + dz * dz + eps2);
    d = sep + aPair;
    var wP = 1 / (sep * d * d);
    ba[0] += gS * dx * wP; ba[1] += gS * dy * wP; ba[2] += gS * dz * wP;
    ba[3] -= gL * dx * wP; ba[4] -= gL * dy * wP; ba[5] -= gL * dz * wP;

    if (sep < this.minPair) { this.minPair = sep; this.tPeriPair = this.t; }

    // --- tracers -------------------------------------------------------------
    var p = this.pos, acc = this.acc, n = this.n;
    var bx = b[0], by = b[1], bz = b[2], sx = s[0], sy = s[1], sz = s[2];
    for (var i = 0; i < n; i++) {
      var k = 3 * i, px = p[k], py = p[k + 1], pz = p[k + 2];

      rr = Math.sqrt(px * px + py * py + pz * pz + eps2); d = rr + aM;
      var ww = gM / (rr * d * d);
      var axv = -ww * px, ayv = -ww * py, azv = -ww * pz;

      var qx = bx - px, qy = by - py, qz = bz - pz;
      rr = Math.sqrt(qx * qx + qy * qy + qz * qz + eps2); d = rr + aL;
      ww = gL / (rr * d * d);
      axv += ww * qx; ayv += ww * qy; azv += ww * qz;

      qx = sx - px; qy = sy - py; qz = sz - pz;
      rr = Math.sqrt(qx * qx + qy * qy + qz * qz + eps2); d = rr + aS;
      ww = gS / (rr * d * d);
      axv += ww * qx; ayv += ww * qy; azv += ww * qz;

      acc[k] = axv; acc[k + 1] = ayv; acc[k + 2] = azv;
    }
  };

  // One kick–drift–kick leapfrog step.
  MagellanicSim.prototype.step = function () {
    var dt = this.o.dt, hd = 0.5 * dt;
    var b = this.body, s = this.smc, ba = this.bodyA;
    var p = this.pos, v = this.vel, a = this.acc, n3 = 3 * this.n;
    var i;

    for (i = 0; i < 3; i++) {
      b[3 + i] += hd * ba[i];     b[i] += dt * b[3 + i];
      s[3 + i] += hd * ba[3 + i]; s[i] += dt * s[3 + i];
    }
    for (i = 0; i < n3; i++) { v[i] += hd * a[i]; p[i] += dt * v[i]; }

    this._accel();

    for (i = 0; i < 3; i++) { b[3 + i] += hd * ba[i]; s[3 + i] += hd * ba[3 + i]; }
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
    var b = this.body;
    return Math.sqrt(b[0] * b[0] + b[1] * b[1] + b[2] * b[2]);
  };

  MagellanicSim.prototype.separation = function () {
    var b = this.body, s = this.smc;
    var dx = s[0] - b[0], dy = s[1] - b[1], dz = s[2] - b[2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };

  // Run the two live bodies alone (cheap: no tracers) to find when the LMC reaches
  // its Milky Way pericentre and when the SMC last passes closest to the LMC. The
  // clock on screen is measured from the Milky Way pericentre, which stands in for
  // "today" — the real LMC is near pericentre now.
  function calibrate(opts) {
    if (TIMING) return TIMING;
    var s = new MagellanicSim(mergeCounts(opts, 0, 0, 0));
    var pairPeris = [], last = s.separation(), prev = last;
    var nsteps = Math.round(s.o.tEnd / s.o.dt);
    for (var i = 0; i < nsteps; i++) {
      s.step();
      var d = s.separation();
      if (prev < last && prev < d) pairPeris.push({ t: s.t - s.o.dt, r: prev });
      last = prev; prev = d;
    }
    TIMING = {
      tPeriMW: s.tPeriMW, rPeriMW: s.minMW,
      pairPeris: pairPeris,
      lastPair: pairPeris.length ? pairPeris[pairPeris.length - 1] : null,
      minPair: s.minPair, tPeriPair: s.tPeriPair
    };
    return TIMING;
  }

  function mergeCounts(opts, nMW, nLMC, nSMC) {
    var o = {};
    if (opts) for (var k in opts) o[k] = opts[k];
    o.nMW = nMW; o.nLMC = nLMC; o.nSMC = nSMC;
    return o;
  }

  global.MagellanicSim = MagellanicSim;
  global.MagellanicSim.G = G;
  global.MagellanicSim.KMS = KMS;
  global.MagellanicSim.vCirc = vCirc;
  global.MagellanicSim.mEnclosed = mEnclosed;
  global.MagellanicSim.calibrate = calibrate;
})(window);
