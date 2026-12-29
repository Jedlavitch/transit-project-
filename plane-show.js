/* ============================================================================
   plane-show.js — ambient mode for the live plane map.

   For a screen nobody is operating. It directs the map through scenes:

     sky       everything over the city, and who is flying
     ride      flying along behind one plane, tilted, with where it is going
     airport   a busy airport and what is on its way in
     airline   one airline lit up, the rest dimmed
     replay    the last while, sped up, once this screen has seen enough of it

   A scene with nothing to show is skipped, and "sky" always works. With "All
   cities" on, it moves to the next city after each round.

   URL: planes.html?show=1            starts in ambient mode (survives the nightly
        planes.html?show=1&tour=all   restart in kiosk-reload.js, and a bookmark)
   ============================================================================ */
(function () {
  "use strict";
  const T = window.TBPlanes, S = T.state, $ = s => document.querySelector(s), esc = T.esc;
  let on = false, scene = null, sceneAt = 0, order = [], paused = false, barTimer = 0, busy = false, lastKeys = [], lastText = "";
  const param = k => new URLSearchParams(location.search).get(k);
  let tour = param("tour") || T.store.get("tb.planes.tour") || "one";
  const pick = a => a[Math.floor(Math.random() * a.length)], many = (n, one) => n.toLocaleString() + " " + one + (n === 1 ? "" : "s");
  const flying = () => [...S.planes.values()].filter(p => p.shown && !p.gone && !p.fix.ground && !T.hidden(p));
  const remember = k => { lastKeys = lastKeys.concat(k).slice(-10); };

  const SCENES = {
    sky: {
      secs: 26, start() { T.whole(); return true; },
      text() {
        const by = {}, all = flying(); all.forEach(p => { if (p.team.section !== "misc") by[p.team.name] = (by[p.team.name] || 0) + 1; }); if (!S.okAt) return "";
        return "<h2>" + many(all.length, "plane") + " over " + esc(S.city.name) + "</h2><p>" + Object.keys(by).sort((a, b) => by[b] - by[a]).slice(0, 5).map(k => esc(k) + " <b>" + by[k] + "</b>").join("<i></i>") + "</p>";
      }
    },
    ride: {
      secs: 55,
      start() {
        const c = S.city, all = flying().filter(p => p.fix.gs > 100 && Date.now() - p.fix.at < 50000 && lastKeys.indexOf(p.hex) < 0 && T.nmLL(p.shown, c) < 28); if (!all.length) return false;
        // Low planes have the most going past underneath, and are the ones landing and leaving.
        all.sort((a, b) => (a.shown.alt + (a.team.section === "misc" ? 9000 : 0)) - (b.shown.alt + (b.team.section === "misc" ? 9000 : 0)));
        const p = pick(all.slice(0, Math.max(5, Math.round(all.length * .5)))); remember(p.hex); T.pick(p); T.setFollow(true, p.shown.alt < 12000 ? 11.8 : 10.8); return true;
      },
      stop() { T.pick(null); },
      done() { const p = S.sel; return !p || p.gone || p.fix.ground && p.fix.gs < 40 || T.nmLL(p.shown, S.city) > 38; },
      text() {
        const p = S.sel; if (!p || !p.shown) return ""; const r = T.routeOf(p), d = r && T.nmLL(p.shown, r.d);
        return '<div class="sh-head">' + T.badge(p) + "<h2>" + (r ? esc(r.o.city) + " to " + esc(r.d.city) : esc(p.cs)) + '</h2><em class="live">' + T.doing(p) + "</em></div>" +
          "<p>" + (r ? esc(p.cs) + "<i></i>" : "") + esc(p.desc) + '</p><ol class="sh-facts"><li><b>' + (p.fix.ground ? "Ground" : (Math.round(p.shown.alt / 100) * 100).toLocaleString() + " ft") + "</b></li><li><b>" + Math.round(p.fix.gs) + " kt</b></li>" + (d ? "<li><b>" + Math.round(d).toLocaleString() + " nm to go</b></li>" : "") + "</ol>";
      }
    },
    airport: {
      secs: 32,
      start() {
        const list = T.nearby().map(a => [T.traffic(a), a]).filter(x => x[0].in.length + x[0].out.length > 1 && lastKeys.indexOf(x[1].icao) < 0); if (!list.length) return false;
        this.a = pick(list)[1]; remember(this.a.icao); T.map().easeTo({ center: [this.a.lon, this.a.lat], zoom: T.zoomFor(10.9), bearing: 0, pitch: 0, duration: 2800 }); return true;
      },
      text() {
        const t = T.traffic(this.a);
        return "<h2>" + esc(this.a.name) + '</h2><p>Looks to be on the way in</p><ol class="sh-next">' + (t.in.slice(0, 4).map(x => "<li>" + T.badge(x.p) + "<span>" + esc(x.p.cs) + "</span><b>" + (x.min < 1.5 ? "landing" : Math.round(x.min) + " min") + "</b></li>").join("") || "<li><span>Nothing just now</span></li>") + "</ol>";
      }
    },
    airline: {
      secs: 26,
      start() {
        const by = new Map(); flying().forEach(p => { if (p.team.section !== "misc") by.set(p.team, (by.get(p.team) || 0) + 1); });
        const ok = [...by].filter(x => x[1] >= 3 && lastKeys.indexOf(x[0].key) < 0); if (!ok.length) return false;
        this.t = pick(ok)[0]; remember(this.t.key); S.focus = this.t.key; T.whole(); return true;
      },
      stop() { S.focus = ""; },
      text() { const t = this.t, n = flying().filter(p => p.team === t).length; return '<div class="sh-head"><span class="pl-badge" style="background:' + t.fill + ";color:" + t.ink + '">' + esc(t.name) + "</span><h2>" + many(n, "plane") + "</h2></div><p>in the air over " + esc(S.city.name) + " right now</p>"; }
    },
    replay: {
      secs: 45, start() { if (Date.now() - S.startedAt < 15 * 60000 || !T.setReplay(true, 45)) return false; T.whole(); return true; },
      stop() { T.setReplay(false); },
      text() { const m = Math.round((Date.now() - S.startedAt) / 60000); return '<div class="sh-head"><h2 class="sh-big">' + T.clock(T.now()) + "</h2><em>Replay</em></div><p>The last " + (m >= 120 ? "2 hours" : m > 60 ? "hour and " + (m - 60) + " min" : m + " minutes") + " over " + esc(S.city.name) + "</p>"; }
    }
  };
  const FULL = ["sky", "ride", "airport", "ride", "airline", "ride", "replay"], TOURED = ["sky", "ride", "airport", "ride", "airline"];

  function stopScene() { const s = scene; scene = null; if (s && s.stop) s.stop(); }
  async function next() {
    if (busy || !S.city) return; busy = true;
    try {
      stopScene();
      if (!order.length) {
        if (tour === "all" && sceneAt) { const list = T.CITIES.map(c => c.key); await T.open(list[(list.indexOf(S.city.key) + 1) % list.length]); if (!on) return; await new Promise(k => setTimeout(k, 1500)); if (!on) return; }
        order = (tour === "all" ? TOURED : FULL).slice();
      }
      for (let n = 0; n < 8; n++) { const s = SCENES[order.shift() || "sky"]; if (s.start()) { scene = s; sceneAt = Date.now(); break; } }
      caption(true);
    } finally { busy = false; }
  }
  function caption(fresh) {
    const el = $("#shCaption"), h = scene ? scene.text() : ""; if (h === lastText) return; lastText = h; if (!h) return;
    el.innerHTML = h; if (fresh) { el.classList.remove("in"); void el.offsetWidth; el.classList.add("in"); }
  }
  function tick() {
    if (!on || document.hidden || !S.city || !T.map()) return;
    $("#shCity").textContent = S.city.name; $("#shClock").textContent = S.replay ? "" : T.clock(Date.now());
    if (!scene) { if (!busy && (S.okAt || S.fault)) next(); return; }
    const over = Date.now() - sceneAt > scene.secs * 1000 || scene.done && scene.done(); if (over && (!paused || scene === SCENES.replay)) next(); else caption();
  }
  function url() { const u = new URL(location); if (on) { u.searchParams.set("show", "1"); u.searchParams.set("tour", tour); } else { u.searchParams.delete("show"); u.searchParams.delete("tour"); } history.replaceState(null, "", u); }
  function paintBar() { $("#shPause").textContent = paused ? "Resume" : "Pause"; $("#shTour").textContent = tour === "all" ? "All cities" : "This city only"; $("#shTour").setAttribute("aria-pressed", String(tour === "all")); }
  function bar(show) { clearTimeout(barTimer); $("#show").classList.toggle("bar", show); if (show) barTimer = setTimeout(() => bar(false), 7000); }
  function start(full) {
    if (on) return; on = true; paused = false; order = []; sceneAt = 0; T.setReplay(false); T.pick(null); S.big = 1.3;
    document.body.classList.add("showing"); $("#show").hidden = false; paintBar(); url(); if (full) T.fullscreen(true);
    if (window.TBWake && window.TBWake.request) window.TBWake.request(); if (window.TBKeepAlive && window.TBKeepAlive.start) window.TBKeepAlive.start(); tick();
  }
  function stop() {
    if (!on) return; on = false; stopScene(); S.big = 1; lastText = ""; $("#shCaption").innerHTML = ""; document.body.classList.remove("showing"); $("#show").hidden = true; bar(false); url();
    if (T.inFull()) T.fullscreen(false); T.whole(800);
  }
  $("#ambient").onclick = () => start(true);
  $("#show").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) { bar(!$("#show").classList.contains("bar")); return; } bar(true);
    if (b.id === "shPause") paused = !paused; else if (b.id === "shNext") next();
    else if (b.id === "shTour") { tour = tour === "all" ? "one" : "all"; T.store.set("tb.planes.tour", tour); order = []; url(); } else if (b.id === "shExit") { stop(); return; }
    paintBar();
  });
  addEventListener("keydown", e => { if (!on) return; if (e.key === "Escape") stop(); else if (e.key === "ArrowRight") next(); else if (e.key === " " && e.target === document.body) { paused = !paused; paintBar(); bar(true); } });
  setInterval(tick, 1000); if (param("show") === "1") start(false);
  window.TBPlaneShow = { start, stop, next, play: n => { order.unshift(n); return next(); }, scene: () => Object.keys(SCENES).find(k => SCENES[k] === scene) || "" };
})();
