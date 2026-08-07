# saroonsasi19.github.io

Personal academic site for S. Saroon — postdoctoral researcher at the Instituto de
Astrofísica, Pontificia Universidad Católica de Chile.

Plain static HTML, CSS and JavaScript. **No build step, no dependencies, no CDN, no
tracking.** Edit a file, commit, push — that is the whole workflow.

```
index.html              all four sections and the header animation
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

1. **Portrait.** Save a square photo as `assets/img/portrait.jpg`, then replace the
   `<div class="portrait portrait-fallback">` block in the About section with
   `<img class="portrait" src="assets/img/portrait.jpg" alt="S. Saroon">`.
2. **CV.** Drop the PDF at `assets/cv/S_Saroon_CV.pdf` and the download button works.
3. **Publications.** Taken from your ORCID record. Author lists on the co-authored
   papers are truncated with "…" — check they read the way you want, and add the
   SDSS DR20 paper and the VizieR catalogue if you want them listed.
4. **KEMFY MAXIM.** Add the link if you want it public.
5. **Research section.** The three cards are written from your ORCID biography and
   publication list — worth rewording in your own voice.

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
Magellanic Clouds falling into the Milky Way, in the spirit of the first-infall
orbital histories of Patel et al. (2020) and Besla et al. (2012).

Three hosts, all Hernquist spheres, with scale radii set so their circular-speed
curves match the observed ones:

| | Mass (M☉) | Scale radius | Circular speed |
|---|---|---|---|
| Milky Way | 1.3 × 10¹² | 30 kpc | 209 km/s at 50 kpc |
| LMC | 1.8 × 10¹¹ | 18 kpc | 97 km/s at 8.7 kpc |
| SMC | 6 × 10⁹ | 2.06 kpc | 55 km/s at 3 kpc |

All three hosts are live. Everything else is a massless tracer, which makes the cost
O(N) per step rather than O(N²). Integration is kick–drift–kick leapfrog at 2 Myr steps.

The LMC starts 225 kpc out and reaches a 49.5 kpc pericentre at ~240 km/s after
1700 Myr. The SMC, bound to it, makes three passages; the last is a direct 6 kpc
collision 30 Myr earlier. Those two events together are what the clock calls "today".
Roughly a third of the SMC's tracers end up outside it — the Magellanic Bridge.

### The halo wake

There are four tracer populations: the Milky Way disc, the Milky Way **stellar halo**,
the LMC disc and the SMC. The halo carries the wake of Garavito-Camargo et al. (2019):

- a **transient wake** trailing the LMC's orbit, from gravitational focusing of halo
  stars as it passes — measured at several times more halo tracers just behind the LMC
  than just ahead by the end of the run;
- a **collective response**, the Milky Way's centre being pulled off-centre relative to
  the outer halo. This is why the Milky Way is live rather than pinned at the origin —
  fix it in place and half the effect vanishes.

Halo tracers are drawn with brightness rising as ~r², which flattens the halo's steep
smooth profile so the wake reads as a density *contrast*. Without it a factor-of-a-few
overdensity is invisible under a profile spanning orders of magnitude. That is a
rendering choice and the page says so.

Halo velocities are ~0.95 v_c in random directions. The factor matters: because the
directions are isotropic only two thirds of the kinetic energy supports the halo
tangentially, and at 0.83 v_c the halo contracts 13% over 2 Gyr — which would look
exactly like a response to the LMC. At 0.95 it holds to ~4%.

**It is an illustration, not a result.** No self-gravity in the tracers — so the wake is
the response of test particles to a moving mass, not a self-consistent one — no gas, no
dynamical friction, and parameters chosen to be plausible and legible rather than
fitted.

### Self-checks

Open the console on the live page. `window.__sim` exposes `{sim, view}`.

```js
// energy conservation and orbit geometry (two live bodies only, no tracers)
const s = new MagellanicSim({nMWdisc:0, nHalo:0, nLMC:0, nSMC:0});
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

## Accessibility and performance

- The animation pauses when scrolled out of view or the tab is hidden.
- `prefers-reduced-motion: reduce` renders one static frame instead of animating; the
  controls still work for anyone who wants to step through deliberately.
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
