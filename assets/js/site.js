/*
 * site.js — navigation behaviour: mobile menu, scroll-spy, and the year in the footer.
 */
(function () {
  'use strict';

  var toggle = document.querySelector('.nav-toggle');
  var menu = document.getElementById('nav-menu');

  if (toggle && menu) {
    toggle.addEventListener('click', function () {
      var open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
      menu.classList.toggle('is-open', !open);
    });
    menu.addEventListener('click', function (e) {
      if (e.target.tagName === 'A') {
        toggle.setAttribute('aria-expanded', 'false');
        menu.classList.remove('is-open');
      }
    });
  }

  // Highlight the nav link for whichever section is currently in view.
  var links = Array.prototype.slice.call(document.querySelectorAll('#nav-menu a[href^="#"]'));
  var sections = links
    .map(function (a) { return document.querySelector(a.getAttribute('href')); })
    .filter(Boolean);

  if (sections.length && 'IntersectionObserver' in window) {
    var seen = {};
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { seen[en.target.id] = en.intersectionRatio; });
      var bestId = null, best = 0;
      Object.keys(seen).forEach(function (id) {
        if (seen[id] > best) { best = seen[id]; bestId = id; }
      });
      links.forEach(function (a) {
        a.classList.toggle('is-current', bestId !== null && a.getAttribute('href') === '#' + bestId);
      });
    }, { threshold: [0, 0.25, 0.5, 0.75, 1], rootMargin: '-45% 0px -45% 0px' });
    sections.forEach(function (s) { spy.observe(s); });
  }


  /* ---------------------------------------------------------------------------
   * Reveal on scroll.
   *
   * The hidden state is applied by JS (via a class on <html>) rather than in the
   * stylesheet, so that with JS off, or IntersectionObserver missing, every element
   * simply renders normally instead of staying invisible forever.
   * ------------------------------------------------------------------------- */
  var prefersReduced = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (!prefersReduced && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('reveal-on');

    // Groups whose members stagger in one after another.
    var groups = [
      '.section-head',
      '.about-grid > *',
      '.cards .card',
      '.pub-list .pub',
      '.timeline li',
      '.viz-caption',
      '.facts'
    ];

    var seen = new WeakSet();
    groups.forEach(function (sel) {
      // stagger is per parent, so each list restarts its count
      var byParent = new Map();
      Array.prototype.forEach.call(document.querySelectorAll(sel), function (el) {
        if (seen.has(el)) return;
        seen.add(el);
        var n = byParent.get(el.parentNode) || 0;
        byParent.set(el.parentNode, n + 1);
        el.classList.add('reveal');
        // cap the delay: a 20-row list should not take two seconds to finish
        el.style.transitionDelay = Math.min(n, 8) * 45 + 'ms';
      });
    });

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        en.target.classList.add('is-in');
        io.unobserve(en.target);          // one-shot: no re-animating on scroll back
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });

    Array.prototype.forEach.call(document.querySelectorAll('.reveal'), function (el) {
      io.observe(el);
    });

    // Safety net. IntersectionObserver does not necessarily report anything while the
    // document is hidden, so a page opened in a background tab can end up with every
    // revealed element stuck at opacity 0. Sweep anything that is actually within the
    // viewport and show it regardless of whether the observer has spoken.
    var sweep = function () {
      Array.prototype.forEach.call(
        document.querySelectorAll('.reveal:not(.is-in)'),
        function (el) {
          if (el.getBoundingClientRect().top < window.innerHeight * 0.95) {
            el.classList.add('is-in');
            io.unobserve(el);
          }
        });
    };
    window.addEventListener('load', function () { setTimeout(sweep, 250); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) setTimeout(sweep, 100);
    });
    setTimeout(sweep, 1500);

    // Scrolling sweeps too, so the reveal never depends on the observer alone. It
    // detaches itself once everything has been shown.
    // Throttled on a timestamp rather than requestAnimationFrame: rAF is suspended
    // while the document is hidden, which is exactly the case this net exists for.
    var lastSweep = 0;
    var onScrollSweep = function () {
      var now = Date.now();
      if (now - lastSweep < 120) return;
      lastSweep = now;
      sweep();
      if (!document.querySelector('.reveal:not(.is-in)')) {
        window.removeEventListener('scroll', onScrollSweep);
      }
    };
    window.addEventListener('scroll', onScrollSweep, { passive: true });
  }

  /* Header parallax: the copy drifts and fades a little as the hero scrolls away.
     Purely decorative, and skipped entirely for reduced motion. */
  if (!prefersReduced) {
    var heroContent = document.querySelector('.hero-content');
    var hero = document.querySelector('.hero');
    if (heroContent && hero) {
      var ticking = false;
      var onScroll = function () {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(function () {
          ticking = false;
          var h = hero.offsetHeight || 1;
          var p = Math.min(Math.max(window.scrollY / h, 0), 1);
          heroContent.style.transform = 'translate3d(0,' + (p * 46).toFixed(1) + 'px,0)';
          heroContent.style.opacity = (1 - p * 1.15).toFixed(3);
        });
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }
  }

  var yr = document.getElementById('year');
  if (yr) yr.textContent = String(new Date().getFullYear());
})();
