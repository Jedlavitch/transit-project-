/* ============================================================================
   plane-show.js — ambient mode for the live plane map.

   For a screen nobody is operating. It directs the map through scenes:

     sky       everything over the city, and who is flying
     ride      flying along behind one plane, with the others around it
     airport   a busy airport and what is on its way in
     records   the highest, fastest, lowest and furthest-travelled, one by one
     journey   out to one plane's whole trip across the map, and back
     side      the same planes seen from the side, at their real heights
     airline   one airline lit up, the rest dimmed
     replay    the last while, sped up, once this screen has seen enough of it

   Take-offs and landings are listed as they happen, whatever the scene.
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

  const kt = p => Math.round(p.fix.gs) + " kt", ft = p => (Math.round(p.shown.alt / 100) * 100).toLocaleString() + " ft";
  const over = () => (S.wide ? "within 120 miles of " : "over ") + esc(S.city.name);
  const kit = p => [p.desc, p.kit.age].filter(Boolean).join(", ");
  const trip = p => { const r = T.routeNow(p); return r ? esc(r.o.city) + " to " + esc(r.d.city) : ""; };
  const chip = t => '<span class="pl-badge" style="background:' + t.fill + ";color:" + t.ink + '">' + esc(t.name) + "</span>";

  const SCENES = {
    sky: {
      secs: 28, start() { T.whole(); return true; },
      text() {
        const by = {}, all = flying(); if (!S.okAt) return ""; all.forEach(p => { if (p.team.section !== "misc") by[p.team.name] = (by[p.team.name] || 0) + 1; });
        if (!all.length) return T.paused() ? "<h2>Waiting for the aircraft feed</h2><p>Planes come back on their own.</p>" : "<h2>Quiet skies</h2><p>Nothing in the air " + over() + " right now.</p>";
        const n = S.tally, m = (Date.now() - S.startedAt) / 60000;
        return "<h2>" + many(all.length, "plane") + " " + over() + "</h2><p>" + Object.keys(by).sort((a, b) => by[b] - by[a]).slice(0, 4).map(k => esc(k) + " <b>" + by[k] + "</b>").join("<i></i>") + "</p>" +
          (n && m > 4 ? "<p>Since " + T.clock(S.startedAt) + ": <b>" + n.on + "</b> landed, <b>" + n.off + "</b> took off</p>" : "");
      }
    },
    ride: {
      secs: 42,
      start() {
        const all = flying(), ok = all.filter(p => p.fix.gs > 100 && Date.now() - p.fix.at < 50000 && lastKeys.indexOf(p.hex) < 0 && T.nmLL(p.shown, S.city) < 28); if (!ok.length) return false;
        /* Low planes have the most going past underneath, and are the ones landing
           and leaving. But a ride alone over dark ground is a dull one, so other
           planes near by, and ahead most of all, count for as much. */
        const score = p => { const r = p.fix.trk * Math.PI / 180; let n = 0;
          all.forEach(q => { if (q === p) return; const y = (q.shown.lat - p.shown.lat) * 60, x = (q.shown.lon - p.shown.lon) * 60 * Math.cos(p.shown.lat * Math.PI / 180), on = y * Math.cos(r) + x * Math.sin(r), off = Math.abs(x * Math.cos(r) - y * Math.sin(r)); if (on > -8 && on < 45 && off < 14 + on * .5) n += 1; });
          return Math.min(n, 8) - p.shown.alt / 9000 - (p.team.section === "misc" ? 1 : 0) + (T.routeNow(p) ? 1.5 : 0); };
        const p = pick(ok.map(p => [score(p), p]).sort((a, b) => b[0] - a[0]).slice(0, 4))[1]; remember(p.hex);
        T.pick(p); T.setFollow(true, T.zoomFor(p.shown.alt < 12000 ? 10.1 : 9.6)); showPhoto(p); return true;
      },
      stop() { T.pick(null); },
      done() { const p = S.sel; return !p || p.gone || p.fix.ground && p.fix.gs < 40 || T.nmLL(p.shown, S.city) > (S.wide ? 70 : 42); },
      text() {
        const p = S.sel; if (!p || !p.shown) return ""; const r = T.routeNow(p), d = r && T.nmLL(p.shown, r.d);
        return '<div class="sh-head">' + T.badge(p) + '<em class="live">' + T.doing(p) + "</em></div><h2>" + (trip(p) || esc(p.cs)) + "</h2>" +
          "<p>" + (r ? esc(p.cs) + "<i></i>" : "") + esc(kit(p)) + '</p><ol class="sh-facts"><li><b>' + (p.fix.ground ? "On the ground" : ft(p)) + "</b></li><li><b>" + kt(p) + "</b></li>" + (d > 5 ? "<li><b>" + Math.round(d).toLocaleString() + " nm to go</b></li>" : "") + "</ol>";
      }
    },
    airport: {
      secs: 30,
      start() {
        const list = T.nearby().map(a => [T.traffic(a), a]).filter(x => x[0].in.length + x[0].out.length > 1 && lastKeys.indexOf(x[1].icao) < 0); if (!list.length) return false;
        this.a = pick(list)[1]; remember(this.a.icao); T.map().easeTo({ center: [this.a.lon, this.a.lat], zoom: T.zoomFor(9.9), bearing: 0, pitch: 0, duration: 2800, padding: { top: 0, bottom: 0, left: 0, right: 0 } }); return true;
      },
      text() {
        const t = T.traffic(this.a), row = (x, end) => { const w = T.whither(x.p); return "<li>" + T.badge(x.p) + "<span>" + esc(w || x.p.cs) + "</span><b>" + end + "</b></li>"; };
        return "<h2>" + esc(this.a.name.replace(/ International Airport$| Airport$/, "")) + "</h2>" + T.delaysAt(this.a.iata).slice(0, 1).map(e => '<p class="sh-late">' + esc(e.text) + "</p>").join("") + '<p>Looks to be on the way in</p><ol class="sh-next">' + (t.in.slice(0, 4).map(x => row(x, x.min < 1.5 ? "landing" : Math.round(x.min) + " min")).join("") || "<li><span>Nothing just now</span></li>") + "</ol>";
      }
    },
    records: {                                                          // one plane at a time, ringed on the map
      secs: 32, each: 8000,
      start() {
        const all = flying().filter(p => Date.now() - p.fix.at < 60000), up = all.filter(p => p.shape !== "heli"), top = (l, f) => l.slice().sort((a, b) => f(b) - f(a))[0], far = p => { const r = T.routeNow(p); return r ? T.nmLL(r.o, r.d) : 0; };
        if (up.length < 5) return false; const L = [["Highest right now", top(up, p => p.shown.alt), ft], ["Fastest right now", top(up, p => p.fix.gs), kt], ["Lowest right now", top(up, p => -p.shown.alt), ft]], long = top(up, far);
        if (far(long) > 300) L.push(["Longest trip up there", long, p => Math.round(far(p)).toLocaleString() + " nm"]);
        const dated = up.filter(p => p.kit.year && p.kit.year < new Date().getFullYear() - 1); if (dated.length > 4) L.push(["Oldest right now", top(dated, p => -p.kit.year), p => "Built " + p.kit.year]);
        const seen = new Set(); this.list = L.filter(x => !seen.has(x[1]) && seen.add(x[1])); this.t = Date.now(); this.secs = this.list.length * this.each / 1000; T.whole(); return true;
      },
      stop() { S.spot = null; },
      text() {
        const x = this.list[Math.min(this.list.length - 1, Math.floor((Date.now() - this.t) / this.each))], p = x[1]; S.spot = p.gone ? null : p; if (!p.shown) return "";
        return "<p>" + x[0] + '</p><h2 class="sh-num">' + x[2](p) + '</h2><div class="sh-head">' + T.badge(p) + "<em>" + (trip(p) || esc(p.cs)) + "</em></div><p>" + esc(kit(p)) + "</p>";
      }
    },
    side: {                                                             // everything at its real height
      secs: 32,
      start() {
        if (flying().length < 4) return false; const o = T.home(S.city, { duration: 2600, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
        o.center = [o.center[0], o.center[1] - innerHeight * .19 * 360 / (512 * Math.pow(2, o.zoom)) * Math.cos(S.city.lat * Math.PI / 180)]; T.map().easeTo(o); S.sideOn = true; $("#show").classList.add("side"); return true;
      },
      stop() { S.sideOn = false; $("#show").classList.remove("side"); },
      text() { const all = flying(), hi = all.filter(p => p.shown.alt > 25000).length, lo = all.filter(p => p.shown.alt < 10000).length; return "<h2>How high they are</h2><p><span><b>" + hi + "</b> cruising above 25,000 ft</span><i></i> <span><b>" + lo + "</b> below 10,000 ft</span></p>"; }
    },
    journey: {                                                          // out to the whole trip, and back
      secs: 28,
      start() {
        const ok = flying().filter(p => { const r = T.routeNow(p); return r && lastKeys.indexOf("j" + p.hex) < 0 && T.nmLL(r.o, r.d) > 250; }); if (!ok.length) return false;
        const under = ok.filter(p => { const r = T.routeNow(p), a = T.nmLL(r.o, p.shown), b = T.nmLL(p.shown, r.d); return a / (a + b) > .1 && a / (a + b) < .95; });      // better with some of it behind and some to come
        const p = pick(under.length ? under : ok), r = T.routeNow(p); S.trip = r; if (!T.fit(T.arc(r.o, p.shown, 24).concat(T.arc(p.shown, r.d, 24)))) return false; S.journey = p; T.names(); remember("j" + p.hex); return true;
      },
      stop() { S.journey = null; T.names(); }, done() { return !S.journey || S.journey.gone; },
      text() {
        const p = S.journey; if (!p || !p.shown) return ""; const a = T.nmLL(S.trip.o, p.shown), b = T.nmLL(p.shown, S.trip.d), f = Math.round(a / (a + b) * 100);
        return '<div class="sh-head">' + T.badge(p) + "<em>" + esc(p.cs) + "</em></div><h2>" + esc(S.trip.o.city) + " to " + esc(S.trip.d.city) + '</h2><div class="sh-prog" style="--f:' + f + "%;--c:" + p.team.fill + '"></div><p><b>' + Math.round(a).toLocaleString() + "</b> nm flown<i></i><b>" + Math.round(b).toLocaleString() + "</b> nm to go</p>";
      }
    },
    airline: {
      secs: 24,
      start() {
        const by = new Map(); flying().forEach(p => { if (p.team.section !== "misc") by.set(p.team, (by.get(p.team) || 0) + 1); });
        const ok = [...by].filter(x => x[1] >= 3 && lastKeys.indexOf(x[0].key) < 0); if (!ok.length) return false;
        this.t = pick(ok)[0]; remember(this.t.key); S.focus = this.t.key; T.whole(); return true;
      },
      stop() { S.focus = ""; },
      text() {
        const t = this.t, mine = flying().filter(p => p.team === t), to = [...new Set(mine.map(p => T.whither(p)).filter(Boolean))].slice(0, 4);
        return '<div class="sh-head">' + chip(t) + "<h2>" + many(mine.length, "plane") + "</h2></div><p>" + (to.length ? to.map(x => "<span>" + esc(x) + "</span>").join("<i></i> ") : "in the air " + over() + " right now") + "</p>";
      }
    },
    replay: {
      secs: 40, start() { if (Date.now() - S.startedAt < 15 * 60000 || !T.setReplay(true, 40)) return false; T.whole(); return true; },
      stop() { T.setReplay(false); },
      text() { const m = Math.round((Date.now() - S.startedAt) / 60000); return '<div class="sh-head"><h2 class="sh-big">' + T.clock(T.now()) + "</h2><em>Replay</em></div><p>The last " + (m >= 120 ? "2 hours" : m > 60 ? "hour and " + (m - 60) + " min" : m + " minutes") + " " + over() + "</p>"; }
    }
  };
  const FULL = ["sky", "ride", "airport", "records", "journey", "side", "ride", "airline", "sky", "journey", "ride", "replay"], TOURED = ["sky", "journey", "ride", "airport", "side", "records"];

  /* What has just happened, newest first, and the photo of the plane in the scene. */
  let feedText = "", photoOf = null;
  function paintFeed() {
    const t = Date.now(), html = S.replay ? "" : S.events.filter(e => t - e.t < 720000).slice(0, innerHeight > innerWidth ? 2 : 4).map(e => {
      const c = T.eventCity(e), m = Math.floor((t - e.t) / 60000);
      return '<li style="--c:' + e.p.team.fill + '"' + (t - e.t < 9000 ? ' class="new"' : "") + "><b>" + (e.kind === "off" ? "Took off from " : "Landed at ") + e.ap.iata + "</b><span>" + esc(T.ownName(e.p)) + (c ? (e.kind === "off" ? " to " : " from ") + esc(c) : " " + esc(e.p.cs)) + "</span><time>" + (m ? m + " min" : "now") + "</time></li>";
    }).join("");
    if (html !== feedText) { feedText = html; $("#shFeed").innerHTML = html; }
    const note = T.paused() && flying().length ? "The aircraft feed has paused. Positions are estimates." : ""; if ($("#shNote").textContent !== note) $("#shNote").textContent = note;
  }
  function hidePhoto() { photoOf = null; $("#shPhoto").hidden = true; }
  async function showPhoto(p) {
    hidePhoto(); if (sz) return; photoOf = p; const f = await T.photo(p); if (!f || photoOf !== p) return;
    const img = new Image(); img.alt = ""; img.onload = () => { if (photoOf !== p) return; const a = document.createElement("a"); a.href = f.link; a.target = "_blank"; a.rel = "noopener"; a.textContent = "Photo © " + (f.by || "photographer") + " · planespotters.net"; const el = $("#shPhoto"); el.innerHTML = ""; el.appendChild(img); el.appendChild(a); el.hidden = false; }; img.src = f.src;
  }

  function stopScene() { const s = scene; scene = null; hidePhoto(); if (s && s.stop) s.stop(); }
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
    $("#shCity").textContent = S.city.name; $("#shClock").textContent = S.replay ? "" : T.clock(Date.now()); paintFeed();
    if (!scene) { if (!busy && (S.okAt || S.fault)) next(); return; }
    const up = Date.now() - sceneAt > scene.secs * 1000 || scene.done && scene.done(); if (up && (!paused || scene === SCENES.replay)) next(); else caption();
  }
  function url() { const u = new URL(location); if (on) { u.searchParams.set("show", "1"); u.searchParams.set("tour", tour); } else { u.searchParams.delete("show"); u.searchParams.delete("tour"); } history.replaceState(null, "", u); }
  /* Bigger or smaller for this room; the sizes themselves already follow the screen. */
  const SIZES = [["Large", 1], ["Extra large", 1.2], ["Huge", 1.4]]; let sz = Math.max(0, Math.min(2, +(T.store.get("tb.planes.size") || 0) || 0));
  function size() { $("#show").style.setProperty("--z", SIZES[sz][1]); T.roomSize(true, SIZES[sz][1]); }
  addEventListener("resize", () => { if (on) size(); });
  S.onReach = () => { if (on && scene && (scene === SCENES.sky || scene === SCENES.airline)) T.whole(); };
  function paintBar() { $("#shSize").textContent = "Text: " + SIZES[sz][0]; $("#shPause").textContent = paused ? "Resume" : "Pause"; $("#shTour").textContent = tour === "all" ? "All cities" : "This city only"; $("#shTour").setAttribute("aria-pressed", String(tour === "all")); }
  function bar(show) { clearTimeout(barTimer); $("#show").classList.toggle("bar", show); if (show) barTimer = setTimeout(() => bar(false), 7000); }
  function start(full) {
    if (on) return; on = true; paused = false; order = []; sceneAt = 0; T.setReplay(false); T.pick(null); size();
    document.body.classList.add("showing"); $("#show").hidden = false; paintBar(); url(); if (full) T.fullscreen(true);
    if (window.TBWake && window.TBWake.request) window.TBWake.request(); if (window.TBKeepAlive && window.TBKeepAlive.start) window.TBKeepAlive.start(); tick();
  }
  function stop() {
    if (!on) return; on = false; stopScene(); T.roomSize(false); S.sideOn = false; S.side = 0; hidePhoto(); lastText = feedText = ""; $("#shFeed").innerHTML = ""; $("#shCaption").innerHTML = ""; document.body.classList.remove("showing"); $("#show").hidden = true; bar(false); url();
    if (T.inFull()) T.fullscreen(false); T.whole(800);
  }
  $("#ambient").onclick = () => start(true);
  $("#show").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) { bar(!$("#show").classList.contains("bar")); return; } bar(true);
    if (b.id === "shPause") paused = !paused; else if (b.id === "shNext") next();
    else if (b.id === "shTour") { tour = tour === "all" ? "one" : "all"; T.store.set("tb.planes.tour", tour); order = []; url(); } else if (b.id === "shSize") { sz = (sz + 1) % 3; T.store.set("tb.planes.size", String(sz)); size(); if (sz) hidePhoto(); } else if (b.id === "shExit") { stop(); return; }
    paintBar();
  });
  addEventListener("keydown", e => { if (!on) return; if (e.key === "Escape") stop(); else if (e.key === "ArrowRight") next(); else if (e.key === " " && e.target === document.body) { paused = !paused; paintBar(); bar(true); } });
  setInterval(tick, 1000); if (param("show") === "1") start(false);
  window.TBPlaneShow = { start, stop, next, play: n => { order.unshift(n); return next(); }, scene: () => Object.keys(SCENES).find(k => SCENES[k] === scene) || "" };
})();
