/* ============================================================================
   train-show.js — ambient mode for the live train map.

   For a screen nobody is operating: a Facebook Portal on a shelf, a tablet on a
   stand, a television. It directs the map through scenes, so there is always
   something going on:

     city      the whole network, and how many trains are out
     ride      on board one train, with its next stops counting down
     station   a busy station and what is about to leave it
     line      one line lit up, the others dimmed
     day       a whole day of trains in 75 seconds, from the timetable

   NEVER BLANK is the rule. At four in the morning most systems have no trains,
   so a quiet city plays its day back instead, and with "All cities" on, the tour
   moves to one that is awake. Nothing here depends on a feed being up.

   URL: trains.html?show=1            starts in ambient mode (survives the nightly
        trains.html?show=1&tour=all   restart in kiosk-reload.js, and a bookmark)
   ============================================================================ */
(function () {
  "use strict";
  const T = window.TBTrains, S = T.state, $ = s => document.querySelector(s), esc = T.esc;
  const QUIET = 6;                                    // fewer trains than this is an empty-looking map
  let on = false, scene = null, sceneAt = 0, order = [], paused = false, barTimer = 0, busy = false, lastKeys = [], lastText = "", hops = 0, owedFull = false;
  const param = k => new URLSearchParams(location.search).get(k);
  let tour = param("tour") || T.store.get("tb.trains.tour") || "one";
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const running = () => { const t = T.now(); return S.runs.filter(r => !S.off.has(r.route.key) && T.startOf(r) < t && T.endOf(r) > t); };
  const ease = (center, zoom, ms) => T.map().easeTo({ center, zoom, duration: ms || 2600 });
  const whole = ms => ease([S.data.view[0], S.data.view[1]], T.zoomFor(S.data.view[2]), ms);
  const many = (n, one) => n.toLocaleString() + " " + one + (n === 1 ? "" : "s");

  function fit(points, max) {
    let w = 180, e = -180, s = 90, n = -90; points.forEach(p => { w = Math.min(w, p[0]); e = Math.max(e, p[0]); s = Math.min(s, p[1]); n = Math.max(n, p[1]); });
    const box = T.map().getContainer(), lat = (s + n) / 2, rad = Math.PI / 180, my = l => (1 - Math.log(Math.tan(l * rad) + 1 / Math.cos(l * rad)) / Math.PI) / 2;
    const zx = Math.log2(box.clientWidth * .8 / 512 / Math.max(1e-6, (e - w) / 360)), zy = Math.log2(box.clientHeight * .6 / 512 / Math.max(1e-6, my(s) - my(n)));
    ease([(w + e) / 2, lat], Math.max(8, Math.min(max || 13, zx, zy)));
  }
  const dots = (r, i) => '<ol class="sh-stops">' + r.stops.slice(i, i + 4).map((s, k) => "<li><span>" + esc(r.sys.stations[s][0]) + "</span><b>" + (k ? T.clock(r.arr[i + k]) : T.wait(r.arr[i] - T.now())) + "</b></li>").join("") + "</ol>";

  const SCENES = {
    city: {
      secs: 22, start() { whole(); return true; },
      text() {
        const by = {}; running().forEach(r => { by[r.sys.name] = (by[r.sys.name] || 0) + 1; });
        const n = running().length;
        return "<h2>" + many(n, "train") + " moving in " + esc(S.data.name) + '</h2><p>' + Object.keys(by).sort((a, b) => by[b] - by[a]).map(k => esc(k) + " <b>" + by[k] + "</b>").join('<i></i>') + "</p>";
      }
    },
    ride: {
      secs: 55,
      start() {
        const t = T.now(), all = running().filter(r => r.shown != null && T.endOf(r) - t > 300 && T.startOf(r) < t - 60 && lastKeys.indexOf(r.key) < 0);
        // Mostly the metro, near the middle of the city, where there is most to pass.
        const v = S.data.view, near = all.map(r => { const p = T.pointAt(r.track, r.shown); return [Math.hypot((p[0] - v[0]) * .77, p[1] - v[1]) + (r.live ? 0 : .1) + (r.route.mode === "rail" ? .05 : 0), r]; }).sort((a, b) => a[0] - b[0]);
        if (!near.length) return false;
        const r = pick(near.slice(0, Math.max(6, Math.round(near.length * .4))))[1];
        lastKeys = lastKeys.concat(r.key).slice(-12); S.sel = r; S.follow = false;
        ease(T.pointAt(r.track, r.shown), r.route.mode === "rail" ? 13.2 : 14.3);
        this.t = setTimeout(() => { if (scene === this && S.sel) S.follow = true; }, 2700);
        return true;
      },
      stop() { clearTimeout(this.t); S.follow = false; S.sel = null; },
      done() { return !S.sel || T.endOf(S.sel) < T.now() + 5; },
      text() {
        const r = S.sel; if (!r) return ""; const t = T.now(); let i = r.arr.findIndex((a, k) => a > t && !(r.midway && k === 0)); if (i < 0) i = r.arr.length - 1;
        const late = r.late ? Math.round(r.late / 60) : 0;
        return '<div class="sh-head">' + T.badge(r.route) + "<h2>" + esc(r.pat.h) + '</h2><em class="' + (r.live ? "live" : "") + '">' + (late > 0 ? late + " min late" : r.live ? "Live" : "Timetable") + "</em></div>" + T.carLine(r) + dots(r, i);
      }
    },
    station: {
      secs: 30,
      start() {
        const t = T.now(), n = new Map();
        S.runs.forEach(r => { if (S.off.has(r.route.key)) return; r.stops.forEach((s, k) => { if (k < r.stops.length - 1 && r.arr[k] > t && r.arr[k] < t + 900) { const id = r.sys.id + "|" + s; n.set(id, (n.get(id) || 0) + 1); } }); });
        const top = [...n].filter(x => x[1] > 2 && lastKeys.indexOf(x[0]) < 0).sort((a, b) => b[1] - a[1]).slice(0, 14); if (!top.length) return false;
        const id = pick(top)[0], cut = id.lastIndexOf("|"); lastKeys = lastKeys.concat(id).slice(-12);
        this.sys = S.systems.find(s => s.id === id.slice(0, cut)); this.i = +id.slice(cut + 1); const st = this.sys.stations[this.i];
        ease([st[1], st[2]], 14.6); return true;
      },
      text() {
        const t = T.now(), next = [];
        S.runs.forEach(r => { if (r.sys.id !== this.sys.id || S.off.has(r.route.key)) return; const k = r.stops.indexOf(this.i); if (k < 0 || k === r.stops.length - 1 || r.midway && !k || r.dep[k] < t) return; next.push([r.arr[k], r]); });
        next.sort((a, b) => a[0] - b[0]);
        return "<h2>" + esc(this.sys.stations[this.i][0]) + '</h2><ol class="sh-next">' + next.slice(0, 4).map(x => "<li>" + T.badge(x[1].route) + "<span>" + esc(x[1].pat.h) + "</span><small>" + T.carShort(x[1]) + "</small><b>" + T.wait(x[0] - t) + "</b></li>").join("") + "</ol>";
      }
    },
    line: {
      secs: 30,
      start() {
        const by = new Map(); running().forEach(r => { if (r.shown == null) return; if (!by.has(r.route.key)) by.set(r.route.key, []); by.get(r.route.key).push(r); });
        const ok = [...by].filter(x => x[1].length >= 4 && lastKeys.indexOf(x[0]) < 0); if (!ok.length) return false;
        const got = pick(ok); this.key = got[0]; this.route = got[1][0].route; lastKeys = lastKeys.concat(this.key).slice(-12);
        S.focus = this.key; S.big = 1.9; T.applyFilter(); fit(got[1].map(r => T.pointAt(r.track, r.shown))); return true;
      },
      stop() { S.focus = ""; S.big = 1.35; T.applyFilter(); },
      text() {
        const n = running().filter(r => r.route.key === this.key).length, r = this.route, l = T.label(r);
        return '<div class="sh-head">' + T.badge(r) + "<h2>" + esc(r.name.replace(/^[A-Z -]+$/, s => s.charAt(0) + s.slice(1).toLowerCase())) + "</h2></div><p>" + many(n, "train") + " out on this line" + (l === r.name ? ", " + esc(r.sys.name) : "") + "</p>";
      }
    },
    day: {
      secs: 75,
      start() { const d = T.serviceDay(Date.now() / 1000, S.data.tz, 0); T.setLapse(true, d.t0 + 4 * 3600, 86400 / 75); whole(); return true; },
      stop() { if (S.lapse) T.setLapse(false); },
      text() { return '<div class="sh-head"><h2 class="sh-big">' + T.clock(T.now()) + "</h2><em>Time-lapse</em></div><p>One whole day in " + esc(S.data.name) + ", from the timetable. <b>" + many(running().length, "train") + "</b></p>"; }
    }
  };
  const FULL = ["city", "ride", "station", "ride", "line", "ride", "day"], NIGHT = ["day", "city"], TOURED = ["city", "ride", "station", "line", "ride"];

  function stopScene() { if (scene && scene.stop) scene.stop(); scene = null; }
  async function next() {
    if (busy || !S.data) return; busy = true;
    try {
      stopScene();
      const quiet = running().length < QUIET, finished = !order.length;
      if (tour === "all" && (finished || quiet)) {
        if (sceneAt && (finished || hops < T.CITIES.length)) {            // hops: do not circle the globe for ever at 4 am
          hops = quiet ? hops + 1 : 0; order = [];
          const list = T.CITIES.map(c => c[0]), to = list[(list.indexOf(S.city) + 1) % list.length];
          const got = await T.open(to, true); if (!on || !S.data) return;
          if (got) await new Promise(k => setTimeout(k, 2500));                    // let the live feeds answer
          if (!on) return;
          if (got && running().length < QUIET && hops < T.CITIES.length) { hops++; setTimeout(next, 200); return; }
        }
      } else if (finished && Date.now() - (S.openedAt || 0) > 6 * 3600e3) { await T.open(S.city, true); if (!on) return; }   // pick up a renewed timetable
      if (!order.length) order = (running().length < QUIET ? NIGHT : tour === "all" ? TOURED : FULL).slice();
      for (let n = 0; n < 8; n++) {
        const s = SCENES[order.shift() || "city"]; scene = s; sceneAt = Date.now(); if (s.start()) break; scene = null;
      }
      caption(true);
    } finally { busy = false; }
  }
  function caption(fresh) {
    const el = $("#shCaption"), h = scene && S.data ? scene.text() : ""; if (h === lastText) return;
    lastText = h; if (!h) return; el.innerHTML = h; if (fresh) { el.classList.remove("in"); void el.offsetWidth; el.classList.add("in"); }
  }
  function tick() {
    if (!on || document.hidden || !S.data) return;
    $("#shCity").textContent = S.data.name; $("#shClock").textContent = S.lapse ? "" : T.clock(T.now());
    if (!scene) { if (!busy) next(); return; }
    const over = Date.now() - sceneAt > scene.secs * 1000 || scene.done && scene.done();
    if (over && (!paused || scene === SCENES.day)) next(); else caption();
  }

  function url() { const u = new URL(location); if (on) { u.searchParams.set("show", "1"); u.searchParams.set("tour", tour); } else { u.searchParams.delete("show"); u.searchParams.delete("tour"); } history.replaceState(null, "", u); }
  function paintBar() {
    $("#shPause").textContent = paused ? "Resume" : "Pause"; $("#shTour").textContent = tour === "all" ? "All cities" : "This city only";
    $("#shTour").setAttribute("aria-pressed", String(tour === "all")); T.paintLook();
  }
  function bar(show) { clearTimeout(barTimer); $("#show").classList.toggle("bar", show); if (show) barTimer = setTimeout(() => bar(false), 7000); }
  function start(full) {
    if (on) return; on = true; paused = false; order = []; sceneAt = 0; hops = 0; S.sel = S.station = null; S.big = 1.35; T.refresh();
    document.body.classList.add("showing"); $("#show").hidden = false; paintBar(); url();
    if (full) T.fullscreen(true); else owedFull = !T.inFull();       // a page may only go full screen on a tap
    if (window.TBWake) window.TBWake.request();
    if (window.TBKeepAlive && window.TBKeepAlive.start) window.TBKeepAlive.start();
    tick();
  }
  function stop() {
    if (!on) return; on = false; stopScene(); S.big = 1; lastText = ""; document.body.classList.remove("showing"); $("#show").hidden = true; bar(false); url();
    if (T.inFull()) T.fullscreen(false); if (S.data) { whole(800); T.refresh(); }
  }
  $("#ambient").onclick = () => start(true);
  $("#show").addEventListener("click", e => {
    const b = e.target.closest("button"), first = owedFull; owedFull = false;
    if (first && !b && !T.inFull()) { T.fullscreen(true); return; }
    if (!b) { bar(!$("#show").classList.contains("bar")); return; }
    bar(true);
    if (b.id === "shPause") paused = !paused;
    else if (b.id === "shNext") next();
    else if (b.id === "shTour") { tour = tour === "all" ? "one" : "all"; T.store.set("tb.trains.tour", tour); order = []; url(); }
    else if (b.id === "shExit") { stop(); return; }
    paintBar();
  });
  addEventListener("keydown", e => { if (!on) return; if (e.key === "Escape") stop(); else if (e.key === "ArrowRight") next(); else if (e.key === " " && e.target === document.body) { paused = !paused; paintBar(); bar(true); } });
  setInterval(tick, 1000);
  if (param("show") === "1") start(false);
  window.TBShow = { start, stop, next, play: n => { order.unshift(n); return next(); }, scene: () => Object.keys(SCENES).find(k => SCENES[k] === scene) || "", tour: v => { tour = v; } };
})();
