# saroonsasi19.github.io

Personal academic site for Saroon Sasi — postdoctoral researcher at the Instituto de
Astrofísica, Pontificia Universidad Católica de Chile.

Plain static HTML, CSS and JavaScript. **No build step, no dependencies, no CDN, no
tracking.** Edit a file, commit, push — that is the whole workflow.

```
index.html              all six sections and the header animation
assets/css/site.css     theme tokens, layout, components, responsive rules
assets/js/
  magellanic.js         the simulation engine
  render.js             canvas renderer
  hero.js               wires the engine and renderer to the header + its controls
  site.js               nav toggle, scroll-spy, footer year
assets/img/             portrait and figures
assets/cv/              CV PDF
.nojekyll               stops GitHub Pages hiding files that start with "_"
```

## Things still to fill in

Everything below is marked with a `<!-- TODO -->` comment in `index.html`.

1. **Publications.** Taken from ORCID, with author lists from Crossref and DataCite and
   references from the CV. Add the SDSS DR20 paper and the VizieR catalogue if you want
   them listed.
2. **Research section.** The three cards are written from the ORCID biography and
   publication list — worth rewording in Saroon's own voice.
3. **Talks / Experience.** Transcribed from `assets/cv/SaroonSasi_CV_2026.pdf`. When the
   CV is updated, these sections need updating by hand — nothing reads the PDF at build
   time (there is no build).

Add a publication by copying one `<li class="pub">` block. Keep
`<span class="me">Saroon, S.</span>` around your own name — that is what makes it bold.

## Running it locally

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`. A plain `file://` open also works, since there are
no modules or fetches.

## The header animation

`assets/js/magellanic.js` is a restricted (test-particle) *N*-body model of the
Magellanic Clouds orbiting the Milky Way over 5.4 Gyr, in the spirit of Besla et al.
(2012) and Patel et al. (2020).

Three Hernquist spheres, with scale radii set so their circular-speed curves match the
observed ones:

| | Mass (M☉) | Scale radius | Circular speed |
|---|---|---|---|
| Milky Way | 1.3 × 10¹² | 30 kpc | 209 km/s at 50 kpc |
| LMC | 1.8 × 10¹¹ | 18 kpc | 97 km/s at 8.7 kpc |
| SMC | 6 × 10⁹ | 2.06 kpc | 55 km/s at 3 kpc |

The Milky Way potential is fixed at the origin. The LMC orbits it (51 kpc pericentre,
92 kpc apocentre) with the SMC bound to the LMC. Cloud stars are massless tracers on a
kick–drift–kick leapfrog at 2 Myr steps.

The SMC passes close to the LMC nine times before the present day. A 5.7 kpc passage
1.95 Gyr ago draws out the Magellanic Stream and a 1.7 kpc one 400 Myr ago forms the
Bridge; `tToday = 4408` is anchored to the latter.

### Framing

The camera is locked on the Milky Way at a fixed 200 kpc field of view, and the Galaxy's
disc is drawn far larger than the real one so it fills ~88% of the frame height. The
camera is tilted 72° and the disc tilted 72° the other way, so the two cancel and the
Galaxy is seen face-on while the Clouds' orbital plane is seen nearly edge-on — which is
what squashes their orbit into the frame. Checked over the full run: the LMC never
leaves the frame.

### The Milky Way is drawn, not simulated

Its disc and bulge are a rigidly rotating pattern: an exponential disc whose azimuths
are pulled onto a two-armed logarithmic spiral (13° pitch), plus a compact bulge. They
are recomputed analytically each frame by `syncPattern()` and feel no forces.

This is deliberate. Integrating them would wind the arms away inside a Gyr — the
winding problem — because the model has no density-wave physics to hold them open, and
the run is 6 Gyr long. The cost is that the Milky Way does not respond to the Clouds.
The page says so.

### Why the orbits are what they are

At a 51 kpc Milky Way pericentre the LMC's tidal radius is only ~28 kpc, so the SMC has
to be on a tight orbit or the Galaxy strips it off the LMC outright.

That constraint fights a low passage count. Without dynamical friction the SMC's orbit
cannot decay, so a tight orbit around the LMC — which is what survives the Galaxy's tide
at a 51 kpc pericentre — necessarily means a short period and many passages.

**It is an illustration, not a result.** No self-gravity in the tracers, no gas, no
dynamical friction, a fixed Milky Way potential and a decorative Milky Way disc, and
parameters chosen to be plausible and legible rather than fitted.

### Self-checks

Open the console on the live page. `window.__sim` exposes `{sim, view}`.

```js
// energy conservation and orbit geometry (two live bodies only, no tracers)
const s = new MagellanicSim({nMW:0, nLMC:0, nSMC:0});
let minMW = Infinity, minPair = Infinity;
for (let i = 0; i < 1000; i++) {
  s.step();
  minMW = Math.min(minMW, s.mwDistance());
  minPair = Math.min(minPair, s.separation());
}
console.log(minMW.toFixed(1), 'kpc Milky Way pericentre at', s.tPeriMW, 'Myr');
console.log(minPair.toFixed(1), 'kpc LMC–SMC pericentre');
```

```js
// a circular orbit should close on itself
const kms = 1 / MagellanicSim.KMS;
[2, 4, 8.7, 12].forEach(r =>
  console.log(r, 'kpc →', (MagellanicSim.vCirc(1.8e11, 18, r) * kms).toFixed(0), 'km/s'));
```

### Tuning it

Constants live in `DEFAULTS` at the top of `magellanic.js`. `lmcR0`, `lmcVr0` and
`lmcVt0` set the infall orbit; `smcR0` and `smcVt0` set the SMC's orbit about the LMC
and therefore when the collision happens. Change either and re-run the self-check
above — `tToday` needs to match the new pericentre time or the clock will lie.

Appearance is in `hero.js` (particle counts, brightness, field of view, camera angles)
and `render.js` (colours, sprites, framing).

## Motion

The header animation is paced in **simulated time per real second** (`MYR_PER_SECOND`
in `hero.js`, currently 150), not per frame, and carries the leftover between frames.
Pacing per frame made it run at double speed on a 120 Hz display and quantised the rate
to whole `dt` steps. A full 5.4 Gyr loop takes ~36 s.

Sections, cards, publications and list rows fade and rise as they scroll into view, with
a short stagger within each group. The hidden state is applied by JavaScript (a
`reveal-on` class on `<html>`), never by the stylesheet, so with JavaScript off nothing
is ever stuck invisible.

Three things back the reveal up, because relying on IntersectionObserver alone is not
safe: a sweep on `load`, one on `visibilitychange`, and a throttled one on `scroll`. A
document that is hidden reports no intersections *and* suspends `requestAnimationFrame`,
so the scroll sweep is throttled on a timestamp rather than rAF — otherwise a page
opened in a background tab can end up with every revealed element stuck at opacity 0.
That failure was real and observed, not hypothetical.

## Accessibility and performance

- The animation pauses when scrolled out of view or the tab is hidden.
- `prefers-reduced-motion: reduce` disables the scroll reveals and the header parallax
  entirely, and renders the simulation as a single static frame.
- The simulation's controls still work under reduced motion for anyone who wants to
  step through deliberately.
- Particle counts drop on small screens.
- Semantic landmarks, a skip link, keyboard-reachable controls, and a live region that
  announces the simulation clock.

## Deploying

The repo is named `saroonsasi19.github.io`, which GitHub Pages serves at the root URL
`https://saroonsasi19.github.io/` straight from the default branch — no workflow and
no Pages build configuration needed.

```bash
git add -A
git commit -m "Update site"
git push
```

Changes are live within a minute or two.

> The older `SaroonSasi.github.io` repo is a *project* page, so it only ever served at
> `saroonsasi19.github.io/SaroonSasi.github.io/`. It can be archived once this one is up.
