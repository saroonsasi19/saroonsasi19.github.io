/*
 * render.js — canvas-2D renderer for MagellanicSim.
 *
 * Orthographic projection with a fixed viewing rotation, additive blending and
 * pre-rendered sprites. Tracers are coloured by the galaxy they were born in
 * (amber for the LMC, cyan for the SMC) so that material stripped out of the SMC
 * and drawn toward the LMC — the Magellanic Bridge — reads at a glance.
 */
(function (global) {
  'use strict';

  var DEPTH_LEVELS = 5;
  var HALO_LEVELS = 7;
  var MW_HALO = 3;

  function makeSprite(size, r, g, b, alpha) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var x = c.getContext('2d');
    var half = size / 2;
    var grad = x.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')');
    grad.addColorStop(0.35, 'rgba(' + r + ',' + g + ',' + b + ',' + (alpha * 0.35) + ')');
    grad.addColorStop(1, 'rgba(' + r + ',' + g + ',' + b + ',0)');
    x.fillStyle = grad;
    x.fillRect(0, 0, size, size);
    return c;
  }

  function spriteSet(size, rgb, baseAlpha) {
    var out = [];
    for (var i = 0; i < DEPTH_LEVELS; i++) {
      // nearer particles (higher i) are drawn brighter
      var a = baseAlpha * (0.4 + 0.6 * (i / (DEPTH_LEVELS - 1)));
      out.push(makeSprite(size, rgb[0], rgb[1], rgb[2], a));
    }
    return out;
  }

  function MagellanicRenderer(canvas, sim, opts) {
    opts = opts || {};
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sim = sim;

    // The view follows the infall: it starts wide enough to hold the whole orbit and
    // closes in as the Clouds approach, so the encounter is legible at both scales.
    this.autoFrame = opts.autoFrame !== false;
    this.fovMin = opts.fovMin || 95;
    this.fovMax = opts.fovMax || 620;
    this.fovKpc = opts.fovKpc || 480;      // width of the view in kpc
    this.offsetX = opts.offsetX || 0;      // fraction of the width to shift the scene
    this.trail = opts.trail !== undefined ? opts.trail : 0.30;
    this.bg = opts.bg || '#05060b';
    this.pointSize = opts.pointSize || 9;
    this.colorByHost = true;
    this.showLabels = opts.showLabels !== false;
    this.starCount = opts.starCount !== undefined ? opts.starCount : 160;

    // view rotation: about x, then about y
    this.rotX = (opts.rotX !== undefined ? opts.rotX : -22) * Math.PI / 180;
    this.rotY = (opts.rotY !== undefined ? opts.rotY : 18) * Math.PI / 180;

    var s = this.pointSize, al = opts.alpha || 0.55;
    // one sprite set per population: MW disc, LMC, SMC, MW halo.
    // The halo is drawn faint and small — brightness then tracks surface density under
    // additive blending, so the wake appears as a genuine overdensity rather than as
    // anything colour-coded in by hand.
    this.sprites = [
      spriteSet(s, [188, 200, 240], al * 0.8),
      spriteSet(s, [255, 176, 84], al),
      spriteSet(s, [96, 214, 255], al),
      spriteSet(Math.max(7, Math.round(s * 1.25)), [150, 170, 235], al * (opts.haloAlpha || 0.30))
    ];

    // A dedicated brightness ramp for the halo. The halo's smooth density spans orders
    // of magnitude with radius, so drawing it raw buries the wake — a factor-of-two
    // overdensity — under the profile. Weighting each particle by radius flattens the
    // smooth component, leaving departures from it visible. This is the same thing a
    // density-contrast map does, and it is declared in the caption.
    this.haloContrast = opts.haloContrast !== false;
    this.haloRef = opts.haloRef || 60;
    var hs = Math.max(7, Math.round(s * 1.25));
    var hbase = al * (opts.haloAlpha || 0.30);
    this.haloRamp = [];
    for (var q = 0; q < HALO_LEVELS; q++) {
      this.haloRamp.push(makeSprite(hs, 150, 170, 235,
        hbase * (0.22 + 1.5 * (q / (HALO_LEVELS - 1)))));
    }
    this.spritesMono = spriteSet(s, [206, 214, 240], al);
    this.coreMW = makeSprite(46, 220, 228, 255, 0.45);
    this.coreLMC = makeSprite(36, 255, 214, 150, 0.5);
    this.coreSMC = makeSprite(26, 170, 235, 255, 0.5);

    this._stars = null;
    this.resize();
  }

  MagellanicRenderer.prototype.resize = function () {
    var c = this.canvas;
    var rect = c.getBoundingClientRect();
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(rect.width * dpr));
    var h = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w; c.height = h;
      this._stars = null;
    }
    this.w = c.width; this.h = c.height;
    this.scale = this.w / this.fovKpc;
    this._fill();
  };

  // Wipe the frame completely, including the trail layer. Needed after a seek,
  // otherwise the previous position leaves a ghost that never fades away.
  MagellanicRenderer.prototype.clear = function () {
    this.snap();
    this._fill();
  };

  MagellanicRenderer.prototype._fill = function () {
    var x = this.ctx;
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;
    x.fillStyle = this.bg;
    x.fillRect(0, 0, this.w, this.h);
    this._starfield();
  };

  // A fixed backdrop of faint field stars, so the frame never looks empty.
  MagellanicRenderer.prototype._starfield = function () {
    if (!this.starCount) return;
    if (!this._stars) {
      // A plain LCG overflows 2^53 in double arithmetic and collapses to a degenerate
      // sequence — which put every star on the same row. mulberry32 stays in 32-bit
      // integer space via Math.imul, so the field is actually random.
      this._stars = [];
      var s = 1337 >>> 0;
      var rnd = function () {
        s = (s + 0x6D2B79F5) | 0;
        var t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      for (var i = 0; i < this.starCount; i++) {
        this._stars.push([rnd(), rnd(), 0.25 + 0.75 * rnd()]);
      }
    }
    var x = this.ctx;
    x.globalCompositeOperation = 'lighter';
    for (var j = 0; j < this._stars.length; j++) {
      var s = this._stars[j];
      x.fillStyle = 'rgba(200,214,255,' + (0.10 + 0.22 * s[2]) + ')';
      x.fillRect(s[0] * this.w, s[1] * this.h, 1.2, 1.2);
    }
    x.globalCompositeOperation = 'source-over';
  };

  // Where the camera wants to be: framed on the Milky Way, wide enough to hold the
  // Clouds, biased a little toward them so the pair is not stuck against the edge.
  MagellanicRenderer.prototype._targetFrame = function () {
    var sim = this.sim, m = sim.mw;
    var r = sim.mwDistance();
    var fov = Math.max(this.fovMin, Math.min(this.fovMax, 2.0 * r + 45));
    // sit halfway between the Milky Way and the Clouds, so neither is stuck at an edge
    var b = sim.body, f = 0.5;
    return {
      fov: fov,
      cx: m[0] + f * (b[0] - m[0]),
      cy: m[1] + f * (b[1] - m[1]),
      cz: m[2] + f * (b[2] - m[2])
    };
  };

  // Jump the camera straight to its target, with no easing. Used after a seek, where
  // gliding in from the previous time would just look like a mistake.
  MagellanicRenderer.prototype.snap = function () {
    if (!this.autoFrame) return;
    var t = this._targetFrame();
    this.fovKpc = t.fov;
    this._cx = t.cx; this._cy = t.cy; this._cz = t.cz;
    this.scale = this.w / this.fovKpc;
  };

  MagellanicRenderer.prototype.draw = function () {
    var sim = this.sim, x = this.ctx;
    var w = this.w, h = this.h;

    if (this.autoFrame) {
      var tf = this._targetFrame();
      if (this._cx === undefined) { this._cx = tf.cx; this._cy = tf.cy; this._cz = tf.cz; }
      // ease toward the target so the zoom reads as a slow pull-in, not a jitter
      var k = 0.045;
      this.fovKpc += (tf.fov - this.fovKpc) * k;
      this._cx += (tf.cx - this._cx) * k;
      this._cy += (tf.cy - this._cy) * k;
      this._cz += (tf.cz - this._cz) * k;
      this.scale = w / this.fovKpc;
    }

    // fade the previous frame rather than clearing it, which leaves short motion trails
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;
    x.fillStyle = this.bg;
    if (this.trail > 0) {
      x.globalAlpha = this.trail;
      x.fillRect(0, 0, w, h);
      x.globalAlpha = 1;
    } else {
      x.fillRect(0, 0, w, h);
      this._starfield();
    }

    var cx = Math.cos(this.rotX), sx = Math.sin(this.rotX);
    var cy = Math.cos(this.rotY), sy = Math.sin(this.rotY);
    // offsetX pushes the whole scene sideways so it clears the header copy
    var sc = this.scale, ox = w * (0.5 + this.offsetX), oy = h / 2;

    var ccx = this.autoFrame ? this._cx : 0,
        ccy = this.autoFrame ? this._cy : 0,
        ccz = this.autoFrame ? this._cz : 0;

    var half = this.pointSize / 2;
    x.globalCompositeOperation = 'lighter';

    var p = sim.pos, tag = sim.tag, n = sim.n;
    var sets = this.sprites, mono = this.spritesMono, byHost = this.colorByHost;

    // depth normalisation: tracers span roughly the field of view in z as well
    var zHalf = this.fovKpc * 0.5;
    var mwc = sim.mw, mwx = mwc[0], mwy = mwc[1], mwz = mwc[2];

    for (var i = 0; i < n; i++) {
      var k = 3 * i;
      var px = p[k] - ccx, py = p[k + 1] - ccy, pz = p[k + 2] - ccz;

      // rotate about x
      var y1 = py * cx - pz * sx, z1 = py * sx + pz * cx;
      // rotate about y
      var x2 = px * cy + z1 * sy, z2 = -px * sy + z1 * cy;

      var sxp = ox + x2 * sc;
      var syp = oy - y1 * sc;
      if (sxp < -half || sxp > w + half || syp < -half || syp > h + half) continue;

      var sprite;
      if (byHost && tag[i] === MW_HALO && this.haloContrast) {
        // brightness ~ radius, which flattens the smooth profile (see constructor)
        var rx = p[k] - mwx, ry = p[k + 1] - mwy, rz = p[k + 2] - mwz;
        var rr = Math.sqrt(rx * rx + ry * ry + rz * rz) / this.haloRef;
        var q = rr * rr;                       // ~r^2 weighting
        var lq = q <= 0.15 ? 0 : q >= 1.6 ? HALO_LEVELS - 1
               : (((q - 0.15) / 1.45) * HALO_LEVELS) | 0;
        sprite = this.haloRamp[lq];
      } else {
        var d = (z2 + zHalf) / (2 * zHalf);
        var lvl = d <= 0 ? 0 : d >= 1 ? DEPTH_LEVELS - 1 : (d * DEPTH_LEVELS) | 0;
        sprite = (byHost ? sets[tag[i]] : mono)[lvl];
      }
      var sh = sprite.width / 2;   // populations use different sprite sizes
      x.drawImage(sprite, sxp - sh, syp - sh);
    }

    // galaxy centres
    this._core(sim.mw, this.coreMW, cx, sx, cy, sy, sc, ox, oy, ccx, ccy, ccz);
    this._core(sim.body, this.coreLMC, cx, sx, cy, sy, sc, ox, oy, ccx, ccy, ccz);
    this._core(sim.smc, this.coreSMC, cx, sx, cy, sy, sc, ox, oy, ccx, ccy, ccz);

    x.globalCompositeOperation = 'source-over';
  };

  MagellanicRenderer.prototype._core = function (body, sprite, cx, sx, cy, sy, sc, ox, oy, ccx, ccy, ccz) {
    var px = body[0] - ccx, py = body[1] - ccy, pz = body[2] - ccz;
    var y1 = py * cx - pz * sx, z1 = py * sx + pz * cx;
    var x2 = px * cy + z1 * sy;
    var sxp = ox + x2 * sc, syp = oy - y1 * sc;
    var half = sprite.width / 2;
    this.ctx.drawImage(sprite, sxp - half, syp - half);
  };

  // Screen position of a live body, in CSS pixels — used to place the on-canvas labels.
  MagellanicRenderer.prototype.screenPos = function (body) {
    var cx = Math.cos(this.rotX), sx = Math.sin(this.rotX);
    var cy = Math.cos(this.rotY), sy = Math.sin(this.rotY);
    var px = body[0] - (this._cx || 0),
        py = body[1] - (this._cy || 0),
        pz = body[2] - (this._cz || 0);
    var y1 = py * cx - pz * sx, z1 = py * sx + pz * cx;
    var x2 = px * cy + z1 * sy;
    var dpr = this.w / this.canvas.getBoundingClientRect().width || 1;
    return {
      x: (this.w * (0.5 + this.offsetX) + x2 * this.scale) / dpr,
      y: (this.h / 2 - y1 * this.scale) / dpr
    };
  };

  global.MagellanicRenderer = MagellanicRenderer;
})(window);
