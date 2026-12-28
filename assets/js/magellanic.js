/*
 * magellanic.js — a restricted (test-particle) model of the Magellanic Clouds orbiting
 * the Milky Way, in the spirit of the orbital histories of Besla et al. (2012) and
 * Patel et al. (2020).
 *
 * The Milky Way is a fixed Hernquist potential at the origin. The LMC and SMC are live
 * and orbit it while orbiting each other; their stars are massless tracers, so the cost
 * is O(N) per step rather than O(N^2).
 *
 * The Milky Way's own disc and bulge are drawn, not integrated: they are a rigidly
 * rotating pattern of particles with a two-armed logarithmic spiral. Integrating them
 * would wind the arms away within a Gyr — the winding problem — and this model has no
 * density-wave physics to hold them open, so over a 6 Gyr run a rotating pattern is
 * both more honest-looking and stable. It also means the Milky Way's stars do not
 * respond to the Clouds, which is stated on the page.
 *
 * Units are kpc, Myr and solar masses throughout.
 */
(function (global) {
  'use strict';

  // G = 4.300917270e-6 kpc (km/s)^2 / Msun, converted with 1 km/s = 1.0227121e-3 kpc/Myr
  var G = 4.4985015792115836e-12; // kpc^3 Msun^-1 Myr^-2
  var KMS = 1.0227121e-3;         // one km/s expressed in kpc/Myr

  var EPS = 0.25; // kpc — softening on the Hernquist cusp

  var MW_T = 0, LMC_T = 1, SMC_T = 2;

  var DEFAULTS = {
    // Hernquist spheres. Scale radii set so the circular-speed curves match the
    // observed ones: ~209 km/s at 50 kpc for the Milky Way, 97 km/s at 8.7 kpc for the
    // LMC, 55 km/s at 3 kpc for the SMC.
    mwMass:  1.3e12, mwScale: 30.0,
    lmcMass: 1.8e11, lmcScale: 18.0,
    smcMass: 6.0e9,  smcScale: 2.06,

    // LMC orbiting the Milky Way: 51 kpc pericentre, 92 kpc apocentre. Kept tight so
    // the Galaxy can fill most of the frame behind it and still hold the Clouds in shot.
    lmcR0: 90.0, lmcVr0: 0.0, lmcVt0: 145.0,

    // SMC on a tight orbit about the LMC — it has to be, to survive the Galaxy's tide
    // at a 51 kpc pericentre. A 5.7 kpc passage lands 1.95 Gyr before the present day
    // (the Stream) and a 1.7 kpc one 400 Myr before it (the Bridge).
    smcR0: 18.0, smcVt0: 14.0, smcIncl: 52.0,

    // Milky Way pattern: a static disc + bulge, held fixed while the Clouds move.
    // The disc is drawn far larger than the real one (~15-20 kpc) on purpose. The
    // Clouds orbit at 110-137 kpc, so the frame has to be ~275 kpc wide to keep them
    // in shot; at a true size the Galaxy would be a smudge in the middle of it. This
    // is a scale exaggeration for legibility, not a physical claim.
    mwBulgeFrac: 0.16, mwBulgeScale: 3.0,
    mwDiscScale: 8.0, mwDiscMax: 45.0,
    mwArmFrac: 0.62, mwArmPitch: 13.0, mwArmSpread: 0.30,
    mwPatternMyr: 0,               // one turn of the pattern; 0 means it does not turn
    // The disc tilt cancels the camera's x-rotation (rotX = -72 in hero.js), so the
    // Galaxy is seen near face-on while the Clouds' orbital plane is seen at high
    // inclination — that is what squashes their 137 kpc orbit into the frame's height.
    mwIncl: 72.0, mwInclY: 34.0,

    nMW: 2600, nLMC: 1700, nSMC: 1100,
    dt: 2.0,           // Myr
    tEnd: 5400.0,      // Myr
    tToday: 4408.0,    // Myr — where the clock reads zero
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

  function gaussPair(rng) {
    var u = 1 - rng(), v = rng();
    var r = Math.sqrt(-2 * Math.log(u)), th = 2 * Math.PI * v;
    return [r * Math.cos(th), r * Math.sin(th)];
  }

  // Circular speed in a Hernquist sphere: v_c = sqrt(G M r) / (r + a)
  function vCirc(m, a, r) { return Math.sqrt(G * m * r) / (r + a); }

  // Enclosed mass, M(<r) = M r^2 / (r + a)^2
  function mEnclosed(m, a, r) { var d = r + a; return m * r * r / (d * d); }

  function MagellanicSim(opts) {
    this.o = {};
    for (var k in DEFAULTS) this.o[k] = DEFAULTS[k];
    if (opts) for (var j in opts) if (opts[j] !== undefined) this.o[j] = opts[j];

    var o = this.o;
    this.nMW = o.nMW;
    var n = o.nMW + o.nLMC + o.nSMC;
    this.n = n;
    this.pos = new Float64Array(3 * n);
    this.vel = new Float64Array(3 * n);
    this.acc = new Float64Array(3 * n);
    this.tag = new Uint8Array(n);

    // the rigidly rotating Milky Way pattern, in disc-plane cylindrical coordinates
    this.mwR = new Float64Array(o.nMW);
    this.mwPhi = new Float64Array(o.nMW);
    this.mwZ = new Float64Array(o.nMW);

    this.mw = new Float64Array(6);     // held at the origin; kept for the renderer
    this.body = new Float64Array(6);   // LMC
    this.smc = new Float64Array(6);
    this.bodyA = new Float64Array(3);
    this.smcA = new Float64Array(3);

    var ri = o.mwIncl * Math.PI / 180, ry = o.mwInclY * Math.PI / 180;
    this._ci = Math.cos(ri); this._si = Math.sin(ri);
    this._cj = Math.cos(ry); this._sj = Math.sin(ry);

    this.reset();
  }

  MagellanicSim.prototype.reset = function () {
    var o = this.o, rng = mulberry32(o.seed);
    this.t = 0;
    this._synced = false;
    this.minMW = Infinity;
    this.minPair = Infinity;

    var b = this.body, s = this.smc;
    b[0] = o.lmcR0; b[1] = 0; b[2] = 0;
    b[3] = o.lmcVr0 * KMS; b[4] = o.lmcVt0 * KMS; b[5] = 0;

    var ci = Math.cos(o.smcIncl * Math.PI / 180), si = Math.sin(o.smcIncl * Math.PI / 180);
    s[0] = b[0]; s[1] = b[1] + o.smcR0 * ci; s[2] = b[2] + o.smcR0 * si;
    s[3] = b[3] + o.smcVt0 * KMS; s[4] = b[4]; s[5] = b[5];

    this._seedMilkyWay(rng);

    var k = o.nMW;
    k = this._seedDisc(rng, k, o.nLMC, LMC_T, o.lmcMass, o.lmcScale, b, {
      rScale: 3.0, rMax: 13.0, thick: 0.09, rotFrac: 1.0, disp: 8.0,
      incl: 18 * Math.PI / 180, inclY: 30 * Math.PI / 180
    });
    this._seedDisc(rng, k, o.nSMC, SMC_T, o.smcMass, o.smcScale, s, {
      rScale: 2.2, rMax: 8.0, thick: 0.70, rotFrac: 0.5, disp: 20.0,
      incl: -40 * Math.PI / 180, inclY: 20 * Math.PI / 180
    });

    this.syncPattern();
    this._accel();
  };

  // Lay out the Milky Way: an exponential disc whose azimuths are pulled toward a
  // two-armed logarithmic spiral, plus a compact central bulge.
  MagellanicSim.prototype._seedMilkyWay = function (rng) {
    var o = this.o;
    var nBulge = Math.round(o.nMW * o.mwBulgeFrac);
    var tanP = Math.tan(o.mwArmPitch * Math.PI / 180);
    var R0 = 3.0;

    for (var i = 0; i < o.nMW; i++) {
      var R, phi, z;
      if (i < nBulge) {
        // bulge: a slightly flattened spheroid
        R = -o.mwBulgeScale * Math.log(1 - rng());
        if (R > 8) R = 8 * rng();
        phi = 2 * Math.PI * rng();
        z = 0.7 * R * gaussPair(rng)[0];
      } else {
        do { R = -o.mwDiscScale * Math.log(1 - rng()); } while (R > o.mwDiscMax);
        R += 0.6;
        if (rng() < o.mwArmFrac) {
          // sit near one of the two arms, with scatter that widens outward
          var arm = (rng() < 0.5) ? 0 : Math.PI;
          var phiArm = Math.log(R / R0) / tanP + arm;
          phi = phiArm + o.mwArmSpread * (1 + 0.5 * R / o.mwDiscMax) * gaussPair(rng)[0];
        } else {
          phi = 2 * Math.PI * rng();
        }
        z = 0.06 * R * gaussPair(rng)[0] + 0.12 * gaussPair(rng)[1];
      }
      this.mwR[i] = R; this.mwPhi[i] = phi; this.mwZ[i] = z;
      this.tag[i] = MW_T;
    }
  };

  // Write the Milky Way pattern into the position array for the current time. Called
  // by the renderer before drawing, and by reset(); there are no forces to compute.
  MagellanicSim.prototype.syncPattern = function () {
    var o = this.o, n = this.nMW;
    var rot = o.mwPatternMyr > 0 ? (2 * Math.PI / o.mwPatternMyr) * this.t : 0;
    // A non-rotating pattern never changes, so write it once instead of every frame.
    if (rot === this._syncedRot && this._synced) return;
    this._syncedRot = rot; this._synced = true;
    var ci = this._ci, si = this._si, cj = this._cj, sj = this._sj;
    var R = this.mwR, PH = this.mwPhi, Z = this.mwZ, p = this.pos;
    for (var i = 0; i < n; i++) {
      var a = PH[i] + rot, r = R[i];
      var x = r * Math.cos(a), y = r * Math.sin(a), z = Z[i];
      // same two-axis tilt the discs use, so the Galaxy reads as inclined
      var xj = x * cj + z * sj, zj = -x * sj + z * cj;
      var k = 3 * i;
      p[k] = xj;
      p[k + 1] = y * ci - zj * si;
      p[k + 2] = y * si + zj * ci;
    }
  };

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
    }
    return end;
  };

  MagellanicSim.prototype._accel = function () {
    var o = this.o, b = this.body, s = this.smc, bA = this.bodyA, sA = this.smcA;
    var gM = G * o.mwMass, gL = G * o.lmcMass, gS = G * o.smcMass;
    var aM = o.mwScale, aL = o.lmcScale, aS = o.smcScale;
    var eps2 = EPS * EPS;
    var r, d, w;

    // --- LMC and SMC: the fixed Milky Way, then each other --------------------
    r = Math.sqrt(b[0] * b[0] + b[1] * b[1] + b[2] * b[2] + eps2); d = r + aM;
    w = gM / (r * d * d);
    bA[0] = -w * b[0]; bA[1] = -w * b[1]; bA[2] = -w * b[2];
    if (r < this.minMW) { this.minMW = r; this.tPeriMW = this.t; }

    r = Math.sqrt(s[0] * s[0] + s[1] * s[1] + s[2] * s[2] + eps2); d = r + aM;
    w = gM / (r * d * d);
    sA[0] = -w * s[0]; sA[1] = -w * s[1]; sA[2] = -w * s[2];

    // one shared scale radius, so the pair's mutual forces stay equal and opposite
    var aPair = aL + aS;
    var dx = s[0] - b[0], dy = s[1] - b[1], dz = s[2] - b[2];
    var sep = Math.sqrt(dx * dx + dy * dy + dz * dz + eps2);
    d = sep + aPair;
    var wP = 1 / (sep * d * d);
    bA[0] += gS * dx * wP; bA[1] += gS * dy * wP; bA[2] += gS * dz * wP;
    sA[0] -= gL * dx * wP; sA[1] -= gL * dy * wP; sA[2] -= gL * dz * wP;
    if (sep < this.minPair) { this.minPair = sep; this.tPeriPair = this.t; }

    // --- tracers (Milky Way pattern particles are kinematic, so skipped) -------
    var p = this.pos, acc = this.acc, n = this.n, i0 = this.nMW;
    var bx = b[0], by = b[1], bz = b[2], sx = s[0], sy = s[1], sz = s[2];

    for (var i = i0; i < n; i++) {
      var k = 3 * i, px = p[k], py = p[k + 1], pz = p[k + 2];
      var qx, qy, qz;

      qx = -px; qy = -py; qz = -pz;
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

  MagellanicSim.prototype.step = function () {
    var dt = this.o.dt, hd = 0.5 * dt;
    var b = this.body, s = this.smc, bA = this.bodyA, sA = this.smcA;
    var p = this.pos, v = this.vel, a = this.acc;
    var i, i0 = 3 * this.nMW, n3 = 3 * this.n;

    for (i = 0; i < 3; i++) {
      b[3 + i] += hd * bA[i]; b[i] += dt * b[3 + i];
      s[3 + i] += hd * sA[i]; s[i] += dt * s[3 + i];
    }
    for (i = i0; i < n3; i++) { v[i] += hd * a[i]; p[i] += dt * v[i]; }

    this._accel();

    for (i = 0; i < 3; i++) { b[3 + i] += hd * bA[i]; s[3 + i] += hd * sA[i]; }
    for (i = i0; i < n3; i++) v[i] += hd * a[i];

    this.t += dt;
  };

  MagellanicSim.prototype.stepBy = function (steps) {
    for (var i = 0; i < steps; i++) this.step();
  };

  MagellanicSim.prototype.seek = function (t) {
    if (t < this.t) this.reset();
    var steps = Math.round((t - this.t) / this.o.dt);
    for (var i = 0; i < steps; i++) this.step();
    this.syncPattern();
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

  global.MagellanicSim = MagellanicSim;
  global.MagellanicSim.G = G;
  global.MagellanicSim.KMS = KMS;
  global.MagellanicSim.vCirc = vCirc;
  global.MagellanicSim.mEnclosed = mEnclosed;
  global.MagellanicSim.POP = { MW: MW_T, LMC: LMC_T, SMC: SMC_T };
})(window);
