/* ============================================================================
   train-map.js — every train in a city, moving along its real track.

   ONE IDEA RUNS THE WHOLE THING. A train is a "run": a track, how many metres
   along that track each of its stops sits, and what time it reaches each one.
   Given those, position at any instant is arithmetic, so trains move every
   frame rather than hopping whenever a feed answers. Everything else is about
   where the times come from:

     timetable   map-data/motion-<city>.json (gen-train-motion.py)
     predictions the agency's own live arrival times replace the timetable's
     lateness    SEPTA says "4 minutes late"; the whole run shifts by that
     positions   CTA gives a point and the next arrival; the run starts there

   No feed gives a subway train's position between stations, because there is no
   GPS down there. So between two stations the position is always estimated from
   the times at each end. The page says so.

   New predictions move the target. The drawn train eases towards it and never
   reverses, because a train that visibly backs up is the one thing nobody
   believes.
   ============================================================================ */
(function () {
  "use strict";

  const CITIES = [["nyc", "New York"], ["dc", "Washington DC"], ["philadelphia", "Philadelphia"], ["boston", "Boston"],
                  ["chicago", "Chicago"], ["sanfrancisco", "San Francisco"], ["losangeles", "Los Angeles"]];
  const POLL_MS = 25000, STALE_MS = 180000, LOOKAHEAD = 1800;
  /* Lines are drawn part-way to the map behind them, and stations in its ink: a dark map or a light one (TBTheme, view-switch.js). */
  const light = () => !!window.TBTheme && TBTheme.day();
  const INKS = { dark: { bg: [15, 17, 21], stop: "#181b21", stopRim: "#c3cfdd", name: "#dbe4ef", halo: "#121a24", mark: "#fff", say: "#f4f7ff", sayHalo: "rgba(9,14,22,.9)", fade: .5 },
    light: { bg: [244, 243, 239], stop: "#ffffff", stopRim: "#4a5362", name: "#1c222c", halo: "#ffffff", mark: "#111318", say: "#111318", sayHalo: "rgba(255,255,255,.95)", fade: .3 } };
  let C = INKS[light() ? "light" : "dark"];
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = { get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} } };
  const cfg = window.TB_CONFIG || {};

  /* ---------- live sources ------------------------------------------------ */
  const MTA = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/";
  const SOURCES = {
    mta:  { urls: () => ["gtfs", "gtfs-ace", "gtfs-bdfm", "gtfs-g", "gtfs-jz", "gtfs-nqrw", "gtfs-l", "gtfs-si"].map(f => MTA + "nyct%2F" + f) },
    lirr: { urls: () => [MTA + "lirr%2Fgtfs-lirr"] },
    mnr:  { urls: () => [MTA + "mnr%2Fgtfs-mnr"] },
    wmata: { urls: () => cfg.wmataKey ? ["tripupdates", "vehiclepositions"].map(f => "https://api.wmata.com/gtfs/rail-gtfsrt-" + f + ".pb?api_key=" + cfg.wmataKey) : [] },
    mbta: { fetch: fetchMbta },
    cta:  { fetch: fetchCta, positions: true },
    septa: { fetch: fetchSepta, lateness: true },
  };
  let worker = null, askId = 0; const asked = new Map();
  function decode(urls) {
    if (!worker) {
      worker = new Worker("train-feed-worker.js?v=2");
      worker.onmessage = e => { const p = asked.get(e.data.id); asked.delete(e.data.id); if (p) p.resolve(e.data); };
      worker.onerror = () => { asked.forEach(p => p.reject(new Error("feed worker failed"))); asked.clear(); worker = null; };
    }
    return new Promise((resolve, reject) => {
      const id = ++askId; asked.set(id, { resolve, reject });
      setTimeout(() => { if (asked.delete(id)) reject(new Error("timed out")); }, 25000);
      worker.postMessage({ id, urls });
    });
  }
  async function getJSON(url) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
    try { const r = await fetch(url, { cache: "no-store", signal: ctl.signal }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }
  async function fetchMbta(sys) {
    const j = await getJSON("https://api-v3.mbta.com/predictions?filter[route]=" + sys.routes.map(r => r.id).join(",") +
      "&fields[prediction]=arrival_time,departure_time,schedule_relationship&include=vehicle&fields[vehicle]=latitude,longitude,carriages");
    const by = new Map(), at = new Map(), long = new Map(), gps = {}, cars = {};
    (j.included || []).forEach(v => { if (v.type === "vehicle" && (v.attributes.carriages || []).length) long.set(v.id, v.attributes.carriages.length); if (v.type === "vehicle" && v.attributes.latitude) at.set(v.id, [v.attributes.longitude, v.attributes.latitude]); });
    (j.data || []).forEach(p => {
      const a = p.attributes, rel = p.relationships, when = a.arrival_time || a.departure_time;
      if (!when || /CANCELLED|SKIPPED/.test(a.schedule_relationship || "") || !rel.trip.data || !rel.stop.data) return;
      const id = rel.trip.data.id;
      if (!by.has(id)) by.set(id, { trip: id, route: rel.route.data.id, stops: [] });
      by.get(id).stops.push([rel.stop.data.id, Date.parse(when) / 1000]);
      const v = rel.vehicle && rel.vehicle.data && at.get(rel.vehicle.data.id); if (v) gps[id] = v;
      const n = rel.vehicle && rel.vehicle.data && long.get(rel.vehicle.data.id); if (n) cars[id] = n;
    });
    by.forEach(t => t.stops.sort((a, b) => a[1] - b[1]));
    return { trips: [...by.values()], gps, cars };
  }
  async function fetchCta() {
    if (!cfg.chicagoLiveUrl) throw new Error("no worker");
    return { at: Date.now() / 1000, trains: (await getJSON(cfg.chicagoLiveUrl + "/trains")).trains || [] };
  }
  // "2410,2558,2519,2510,915": the numbers on the cars. 901 to 915 are locomotives, not somewhere to sit.
  const septaCars = c => String(c || "").split(",").map(Number).filter(n => n > 0 && !(n >= 901 && n <= 915)).length;

  /* ---------- how many cars ------------------------------------------------
     Only where somebody says so. WMATA, MBTA and SEPTA describe each train.
     BART gives lengths on its departure boards, so a train takes the length its
     next station is showing for it. New York's feeds say nothing, so lines that
     only ever run one length are labelled "usually", and the rest get no number. */
  const CARS_FROM = { bart: fetchBart };
  async function fetchBart() {
    const j = await getJSON("https://api.bart.gov/api/etd.aspx?cmd=etd&orig=ALL&key=MW9S-E7SL-26DU-VV8V&json=y"), by = new Map(), t = Date.now() / 1000;      // BART's published open key
    j.root.station.forEach(s => (s.etd || []).forEach(e => e.estimate.forEach(x => {
      const n = +x.length, k = bartName(s.name) + "|" + x.color + "|" + x.direction[0]; if (!(n > 0) || x.cancelflag === "1") return;
      if (!by.has(k)) by.set(k, []); by.get(k).push([t + (parseInt(x.minutes, 10) || 0) * 60, n]);
    })));
    return by;
  }
  const bartName = s => plain(s).replace("international", "intl").replace("street", "st");
  function bartCars(run, t) {
    const [color, way] = String(run.route.ref).toUpperCase().split("-"); let i = run.arr.findIndex(a => a > t);
    for (let n = 0; i >= 0 && i < run.stops.length && n < 3; i++, n++) {
      const all = run.sys.board.get(bartName(run.sys.stations[run.stops[i]][0]) + "|" + color + "|" + way); if (!all) continue;
      const best = all.reduce((a, b) => Math.abs(b[0] - run.arr[i]) < Math.abs(a[0] - run.arr[i]) ? b : a);
      if (Math.abs(best[0] - run.arr[i]) < 420 || all.every(x => x[1] === best[1])) return best[1];
    }
    return 0;
  }
  const TEN = "1 2 3 4 5 6 6X", USUAL = { mta: { "7": 11, "7X": 11, G: 5, GS: 6, FS: 2 }, path: { "862": 9 },
    caltrain: { "Local Weekday": 7, "Local Weekend": 7, Limited: 7, Express: 7 } };           // the electric trains; South County still runs diesels
  TEN.split(" ").forEach(k => { USUAL.mta[k] = 10; });
  "A B C D E F FX J Z L M N Q R W".split(" ").forEach(k => { USUAL.mta[k] = "8 or 10"; });
  /* { n, exact } for a known or fixed length, { say } for a range, null for no idea. */
  function carsOf(run) {
    const wall = Date.now(); if (run.carsAt && wall - run.carsAt < 4000 && run.carsLapse === S.lapse) return run.cars;
    const sys = run.sys, said = sys.late && run.num ? sys.late.get(run.num) : null;
    const n = S.lapse ? 0 : said && said.cars || sys.cars && sys.cars[run.key.slice(sys.id.length + 1)] || (sys.board && wall - sys.boardAt < STALE_MS * 2 ? bartCars(run, wall / 1000) : 0);
    const fixed = USUAL[sys.id] || {}, u = fixed[run.route.id] || fixed[run.route.ref];
    run.carsAt = wall; run.carsLapse = S.lapse;
    return run.cars = n ? { n, exact: true } : typeof u === "number" ? { n: u } : u ? { say: u } : null;
  }
  const carWord = n => n + (n === 1 ? " car" : " cars");
  const carShort = r => { const c = carsOf(r); return !c || !c.n ? "" : (c.exact ? "" : "~") + carWord(c.n); };
  function carLine(r) {
    const c = carsOf(r); if (!c) return "";
    return '<p class="tl-cars">' + (c.n ? '<i style="color:' + r.route.fill + '" aria-hidden="true">' + "<u></u>".repeat(c.n) + "</i>" : "") + (c.exact ? carWord(c.n) : "Usually " + (c.n ? carWord(c.n) : c.say + " cars")) + "</p>";
  }
  async function fetchSepta() {
    if (!cfg.septaUrl) throw new Error("no worker");
    const j = await getJSON(cfg.septaUrl + "/trainview"), late = new Map();
    if (!Array.isArray(j)) throw new Error("not a train list");
    // 999 is SEPTA's code for a train that is not running or not being tracked.
    j.forEach(t => { const n = Number(t.late); if (n >= -5 && n <= 90) late.set(String(t.trainno), { sec: n * 60, lon: +t.lon, lat: +t.lat, cars: septaCars(t.consist) }); });
    return { late };
  }

  /* ---------- tracks ------------------------------------------------------ */
  function decodeLine(str) {
    const out = []; let i = 0, lat = 0, lon = 0;
    const next = () => { let r = 0, s = 0, b; do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
    while (i < str.length) { lat += next(); lon += next(); out.push([lon / 1e5, lat / 1e5]); }
    return out;
  }
  function track(pts) {
    // same local projection as gen-train-motion.py, so its metres mean the same here
    const lat = pts[pts.length >> 1][1], kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540, cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot((pts[i][0] - pts[i - 1][0]) * kx, (pts[i][1] - pts[i - 1][1]) * ky));
    return { pts, cum, kx, ky, len: cum[cum.length - 1] };
  }
  function segment(tr, d) {
    let lo = 0, hi = tr.cum.length - 2;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tr.cum[m] <= d) lo = m; else hi = m - 1; }
    return lo;
  }
  function pointAt(tr, d) {
    d = Math.max(0, Math.min(tr.len, d));
    const i = segment(tr, d), span = tr.cum[i + 1] - tr.cum[i], f = span ? (d - tr.cum[i]) / span : 0, a = tr.pts[i], b = tr.pts[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }
  function project(tr, lon, lat, from, to) {      // nearest point on part of a track
    let best = { off: Infinity, d: from };
    for (let i = segment(tr, from); i < tr.pts.length - 1 && tr.cum[i] <= to; i++) {
      const a = tr.pts[i], b = tr.pts[i + 1], dx = (b[0] - a[0]) * tr.kx, dy = (b[1] - a[1]) * tr.ky, px = (lon - a[0]) * tr.kx, py = (lat - a[1]) * tr.ky;
      const den = dx * dx + dy * dy, t = den ? Math.max(0, Math.min(1, (px * dx + py * dy) / den)) : 0, off = Math.hypot(px - t * dx, py - t * dy);
      if (off < best.off) best = { off, d: tr.cum[i] + t * Math.sqrt(den), bearing: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
    }
    return best;
  }

  /* ---------- runs -------------------------------------------------------- */
  /* Timetables printed to the minute give neighbouring stops the same time,
     which would teleport the train. Share the interval out by distance. */
  function spread(d, arr, dep) {
    for (let i = 1; i < arr.length; i++) if (arr[i] < dep[i - 1]) { arr[i] = dep[i - 1]; dep[i] = Math.max(dep[i], arr[i]); }
    for (let i = 0; i < arr.length - 1; i++) {
      if (arr[i + 1] > dep[i]) continue;
      let j = i + 1; while (j < arr.length && arr[j] <= dep[i]) j++;
      if (j === arr.length) { for (let k = i + 1; k < j; k++) { arr[k] = Math.max(arr[k], dep[k - 1] + Math.max(20, (d[k] - d[k - 1]) / 12)); dep[k] = Math.max(dep[k], arr[k]); } return; }
      const t0 = dep[i], t1 = arr[j], span = d[j] - d[i] || 1;
      for (let k = i + 1; k < j; k++) arr[k] = dep[k] = t0 + (t1 - t0) * (d[k] - d[i]) / span;
      i = j - 1;
    }
  }
  function makeRun(sys, pat, arr, dep, extra) {
    spread(pat.d, arr, dep);
    for (let i = 1; i < arr.length - 1; i++) if (dep[i] <= arr[i]) dep[i] = arr[i] + Math.min(20, .3 * (arr[i + 1] - arr[i]));
    return Object.assign({ sys, route: sys.routes[pat.r], pat, track: sys.tracks[pat.sh], d: pat.d, stops: pat.s, arr, dep, at: 0, shown: null }, extra);
  }
  const startOf = r => r.dep[0], endOf = r => r.arr[r.arr.length - 1];
  /* Pull away, cruise, brake. */
  function ease(p, T) {
    const a = Math.min(.35, 22 / T);
    if (p <= 0) return 0; if (p >= 1) return 1;
    const v = 1 / (1 - a);
    return p < a ? v * p * p / (2 * a) : p > 1 - a ? 1 - v * (1 - p) * (1 - p) / (2 * a) : v * (p - a / 2);
  }
  function target(r, t) {
    const n = r.arr.length; let i = r.at;
    while (i > 0 && t < r.arr[i]) i--;
    while (i < n - 1 && t >= r.arr[i + 1]) i++;
    r.at = i;
    if (i >= n - 1 || t <= r.dep[i]) return r.d[i];
    const T = r.arr[i + 1] - r.dep[i];
    return r.d[i] + (r.d[i + 1] - r.d[i]) * ease((t - r.dep[i]) / T, T);
  }

  /* ---------- city data --------------------------------------------------- */
  const S = { city: null, data: null, systems: [], runs: [], off: new Set(), sel: null, station: null, follow: false, lapse: false, rate: 60, simAt: 0, simWall: 0, token: 0, focus: "", big: 1 };
  const now = () => S.lapse ? S.simAt + (performance.now() - S.simWall) / 1000 * S.rate : Date.now() / 1000;

  const dayFmt = {};
  function localParts(t, tz) {
    const f = dayFmt[tz] || (dayFmt[tz] = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    const o = {}; f.formatToParts(t * 1000).forEach(p => { o[p.type] = +p.value; }); return o;
  }
  /* GTFS counts from "noon minus twelve hours", which is midnight except on the
     two days a year the clocks change. */
  function serviceDay(t, tz, offset) {
    const p = localParts(t, tz), utc = Date.UTC(p.year, p.month - 1, p.day + offset, 12) / 1000;
    const q = localParts(utc, tz), shift = Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second) / 1000 - utc;
    return { key: new Date(utc * 1000).toISOString().slice(0, 10).replace(/-/g, ""), t0: utc - shift - 43200 };
  }
  function servicesOn(sys, key) {
    let ix = sys.days[key];
    if (ix == null) {                                       // calendar has run out: repeat its last matching weekday
      const dow = k => new Date(Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6))).getUTCDay();
      const keys = Object.keys(sys.days).sort();
      if (key > keys[keys.length - 1]) { const same = keys.filter(k => dow(k) === dow(key)); if (same.length) { ix = sys.days[same[same.length - 1]]; sys.expired = true; } }
    }
    return ix == null ? [] : sys.sets[ix];
  }
  function prepare(sys) {
    sys.tracks = sys.shapes.map(s => track(decodeLine(s)));
    sys.lengths = sys.timings.map(t => t.reduce((a, b) => a + b, 0));
    sys.bySvc = {}; sys.sample = {};
    sys.trips.forEach((g, i) => { (sys.bySvc[g[0]] || (sys.bySvc[g[0]] = [])).push(i); if (sys.sample[g[1]] == null) sys.sample[g[1]] = g[2]; });
    sys.byRoute = {}; sys.patterns.forEach((p, i) => { p.i = i; (sys.byRoute[p.r] || (sys.byRoute[p.r] = [])).push(p); });
    sys.routeIx = {}; sys.routes.forEach((r, i) => { r.sys = sys; r.key = sys.id + ":" + label(r); r.fill = visible(r.color); r.ink = ink(r.fill); sys.routeIx[r.id] = i; });
    sys.scheduled = new Map(); sys.liveRuns = new Map(); sys.liveAt = 0; sys.matched = {};
  }
  // BART files each direction as its own route: "Yellow-N", "Yellow-S".
  const label = r => r.ref.replace(/^(Yellow|Orange|Red|Blue|Green|Grey)-[NS]$/, "$1").replace(/^Metro ([A-Z]) Line$/, "$1").replace(/ (Branch|Line|Service)$/, "");
  const rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; };
  const hex = c => "#" + c.map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
  const mix = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
  const luma = c => c[0] * .299 + c[1] * .587 + c[2] * .114;
  function visible(h) { let c = rgb(h); for (let i = 0; i < 8 && luma(c) < 88; i++) c = mix(c, [255, 255, 255], .12); return hex(c); }
  const ink = h => luma(rgb(h)) > 150 ? "#101927" : "#fff";

  /* SEPTA rounds lateness to the minute, which is a mile of railway. Its location
     says which second of the timetable the train is really in; use that when it
     tells the same story as the reported figure. */
  function sharpen(run, said, t) {
    if (!said.lat || t < startOf(run)) return;
    const q = project(run.track, said.lon, said.lat, 0, run.track.len); if (q.off > 400) return;
    let lo = startOf(run), hi = endOf(run); if (q.d <= run.d[0] || q.d >= run.d[run.d.length - 1]) return;
    for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (target(run, m) < q.d) lo = m; else hi = m; }
    const off = t - hi; if (Math.abs(off) > 300) return;
    for (let i = 0; i < run.arr.length; i++) { run.arr[i] += off; run.dep[i] += off; }
  }
  /* Runs from the timetable around time t. */
  function schedule(sys, t) {
    const slack = sys.late ? 5400 : 0, keep = new Map();
    [-1, 0, 1].forEach(off => {
      const day = serviceDay(t, S.data.tz, off), rel = t - day.t0;
      if (rel < -LOOKAHEAD) return;
      servicesOn(sys, day.key).forEach(svc => (sys.bySvc[svc] || []).forEach(gi => {
        const g = sys.trips[gi], total = sys.lengths[g[2]]; let start = 0;
        for (let k = 0; k < g[3].length; k++) {
          start += g[3][k];
          if (start > rel + LOOKAHEAD) break;
          if (start + total + slack < rel - 30) continue;
          const num = g[4] ? g[4][k] : "", said = sys.late && num ? sys.late.get(num) : undefined, late = said && said.sec;
          if (start + total + (late || 0) < rel - 30) continue;
          // TrainView lists every train under way, so one it leaves out ten minutes in is not there.
          if (sys.late && late === undefined && start < rel - 600) continue;
          const key = day.key + ":" + gi + ":" + k, had = sys.scheduled.get(key);
          if (had && had.said === said) { keep.set(key, had); continue; }
          const tm = sys.timings[g[2]], arr = [day.t0 + start + (late || 0)], dep = [arr[0]];
          for (let i = 0; i < tm.length; i += 2) { arr.push(dep[dep.length - 1] + tm[i]); dep.push(arr[arr.length - 1] + tm[i + 1]); }
          const run = makeRun(sys, sys.patterns[g[1]], arr, dep, { key: sys.id + ":" + key, num, late, said, live: late !== undefined });
          if (said) sharpen(run, said, Date.now() / 1000);
          if (had) run.shown = had.shown;
          keep.set(key, run);
        }
      }));
    });
    sys.scheduled = keep;
  }

  /* Which stopping pattern is a live trip following? The feed lists the stops
     still to come; find the pattern of that route containing them in order with
     the fewest gaps, preferring one that ends where the train does. */
  function match(sys, routeId, ids) {
    const key = routeId + "|" + ids.join(",");
    if (key in sys.matched) return sys.matched[key];
    const ri = sys.routeIx[routeId]; let best = null;
    const consider = (p, penalty) => {
      for (let from = p.s.indexOf(ids[0]); from >= 0; from = p.s.indexOf(ids[0], from + 1)) {
        const at = [from]; let k = from, miss = 0;
        for (let i = 1; i < ids.length; i++) { const n = p.s.indexOf(ids[i], k + 1); if (n < 0) { miss = 1; break; } at.push(n); k = n; }
        if (miss) continue;
        const cost = penalty + (k - from + 1 - ids.length) * 2 + (p.s.length - 1 - k) * 3;
        if (!best || cost < best.cost) best = { cost, pat: p, at };
      }
    };
    if (ri != null) (sys.byRoute[ri] || []).forEach(p => consider(p, 0));
    if (!best) sys.patterns.forEach(p => consider(p, p.r === ri ? 0 : 50));      // a reroute over another line's track
    if (best && best.pat.r !== ri && ri != null) best.pat = Object.assign({}, best.pat, { r: ri });
    if (!best && ids.length > 1 && ri != null) {                                   // no pattern fits: straight between stations
      const tr = track(ids.map(i => [sys.stations[i][1], sys.stations[i][2]]));
      if (tr.len > 100) best = { cost: 999, at: ids.map((_, i) => i), pat: { r: ri, s: ids, d: tr.cum, h: sys.stations[ids[ids.length - 1]][0], sh: sys.tracks.push(tr) - 1 } };
    }
    return sys.matched[key] = best;
  }
  function typical(sys, pat, i) {                 // usual seconds from stop i to stop i+1
    const tm = pat.i == null ? null : sys.timings[sys.sample[pat.i]];
    return Math.max(30, tm ? tm[2 * i] : (pat.d[i + 1] - pat.d[i]) / 11);
  }
  function fromPredictions(sys, trips, gps) {
    const next = new Map(), t = Date.now() / 1000; let unknown = 0;
    trips.forEach(u => {
      const ids = [], times = [];
      u.stops.forEach(([id, at]) => { const s = sys.ids[id]; if (s != null && s !== ids[ids.length - 1]) { ids.push(s); times.push(at); } });
      if (!ids.length || times[times.length - 1] < t - 30 || times[0] > t + LOOKAHEAD) return;
      const m = match(sys, u.route, ids);
      if (!m) { unknown++; return; }
      const n = m.pat.s.length, arr = new Array(n).fill(null), old = sys.liveRuns.get(u.trip), same = old && old.track === sys.tracks[m.pat.sh] && old.arr.length === n;
      m.at.forEach((k, i) => { arr[k] = times[i]; });
      let first = m.at[0], last = m.at[m.at.length - 1];
      // Passed stops drop out of the feed. Keep when they really happened if we saw it; otherwise work back.
      for (let k = first - 1; k >= 0; k--) arr[k] = Math.min(arr[k + 1] - 15, same ? old.arr[k] : arr[k + 1] - typical(sys, m.pat, k));
      for (let k = last + 1; k < n; k++) arr[k] = arr[k - 1] + typical(sys, m.pat, k - 1);
      for (let k = first; k < last; k++) if (arr[k + 1] == null) {
        let j = k + 1; while (arr[j] == null) j++;
        arr[k + 1] = arr[k] + (arr[j] - arr[k]) * (m.pat.d[k + 1] - m.pat.d[k]) / (m.pat.d[j] - m.pat.d[k] || 1);
      }
      for (let k = 1; k < n; k++) if (arr[k] <= arr[k - 1]) arr[k] = arr[k - 1] + 1;
      let run = makeRun(sys, m.pat, arr, arr.slice(), { key: sys.id + ":" + u.trip, live: true });
      if (first > 0 && !same && arr[first] - t > 1200) return;        // not under way yet, by any reading
      if (gps[u.trip] && t > startOf(run)) run = referee(run, gps[u.trip], t);
      if (!run) return;
      if (old && old.track === run.track) run.shown = old.shown;
      next.set(u.trip, run);
    });
    sys.unknown = unknown;
    if (Object.keys(sys.matched).length > 6000) sys.matched = {};          // weeks of uptime
    // A train that just reached its last stop leaves the feed a moment early. Let it arrive.
    sys.liveRuns.forEach((r, k) => { if (!next.has(k) && endOf(r) > t && endOf(r) - t < 90) next.set(k, r); });
    sys.liveRuns = next;
  }
  /* A run that starts from where the train is now, part way between two stops. */
  function fromHere(sys, p, k, d, t, nextAt, extra) {
    const arr = [t], stops = [p.s[k - 1]], ds = [d]; let at = nextAt;
    for (let j = k; j < p.s.length; j++) { if (j > k) at += typical(sys, p, j - 1); arr.push(at); stops.push(p.s[j]); ds.push(p.d[j]); }
    return makeRun(sys, Object.assign({}, p, { s: stops, d: ds }), arr, arr.slice(), Object.assign({ live: true, midway: true }, extra));
  }
  /* WMATA sometimes predicts several trains into one station at the same second
     while their GPS shows them miles apart. Small differences are just GPS lag;
     past these limits believe the GPS, and drop a train that is not on its line. */
  function referee(run, at, t) {
    const p = run.pat, q = project(run.track, at[0], at[1], 0, run.track.len), limit = run.route.mode === "rail" ? 4000 : 1500;
    if (q.off < 500 && Math.abs(q.d - target(run, t)) < limit) return run;
    if (q.off >= 500) return null;
    const k = p.d.findIndex(d => d > q.d); if (k < 1) return null;
    const share = (p.d[k] - q.d) / (p.d[k] - p.d[k - 1] || 1);
    return fromHere(run.sys, p, k, q.d, t, t + Math.max(8, share * typical(run.sys, p, k - 1)), { key: run.key });
  }
  const plain = s => String(s || "").replace(/\([^)]*\)/g, "")        // "Addison (Red)" in the timetable, "Addison" live
   .toLowerCase().replace(/[^a-z0-9]/g, "");
  function fromPositions(sys, got) {
    const next = new Map(); let unknown = 0;
    got.trains.forEach(v => {
      if (!v.lat || !v.lon) return;
      let best = null; const dest = plain(v.dest), nx = plain(v.next);
      sys.patterns.forEach(p => {
        if (!label(sys.routes[p.r]).startsWith(String(v.line).replace(/ Line$/, ""))) return;
        p.s.forEach((s, k) => {
          if (!k) return; const named = plain(sys.stations[s][0]) === nx;
          const tr = sys.tracks[p.sh], q = project(tr, v.lon, v.lat, Math.max(0, p.d[k - 1] - 150), p.d[k] + 60);
          const turn = Math.abs(((q.bearing - v.heading + 540) % 360) - 180), end = plain(sys.stations[p.s[p.s.length - 1]][0]);
          const cost = (named ? 0 : 400) + q.off + turn * 4 + (end.startsWith(dest) || dest.startsWith(end) ? 0 : 150);
          if (!best || cost < best.cost) best = { cost, p, k, d: Math.min(q.d, p.d[k]), off: q.off };
        });
      });
      if (!best || best.off > 500) { unknown++; return; }
      const run = fromHere(sys, Object.assign({}, best.p, { h: v.dest || best.p.h }), best.k, best.d, got.at, Math.max(got.at + 5, (v.nextAt || 0) / 1000), { key: sys.id + ":" + v.id, num: v.id });
      const old = sys.liveRuns.get(v.id);
      if (old && old.track === run.track) run.shown = old.shown;
      next.set(v.id, run);
    });
    sys.unknown = unknown; sys.liveRuns = next;
  }

  async function poll(token) {
    if (document.hidden || S.lapse) return;
    S.systems.forEach(sys => {
      const ask = CARS_FROM[sys.id]; if (!ask || Date.now() - (sys.boardAsked || 0) < 55000) return; sys.boardAsked = Date.now();
      ask().then(b => { sys.board = b; sys.boardAt = Date.now(); }, () => {});               // no lengths is not worth a message
    });
    await Promise.all(S.systems.filter(s => SOURCES[s.live]).map(async sys => {
      const src = SOURCES[sys.live];
      try {
        let got;
        if (src.fetch) got = await src.fetch(sys);
        else { const urls = src.urls(); if (!urls.length) return; got = await decode(urls); if (!got.ok) throw new Error("no feed answered"); }
        if (token !== S.token) return;
        if (src.lateness) { sys.late = got.late; schedule(sys, now()); }
        else if (src.positions) fromPositions(sys, got);
        else { sys.cars = got.cars || {}; fromPredictions(sys, got.trips, got.gps || {}); }
        sys.liveAt = Date.now(); sys.fault = "";
      } catch (e) { sys.fault = String(e.message || e); }
    }));
    if (token === S.token) refresh();
  }
  const isLive = sys => !S.lapse && sys.liveAt && Date.now() - sys.liveAt < STALE_MS;

  /* Rebuild the list of runs to draw. Cheap enough to do every few seconds. */
  function refresh() {
    if (!S.data) return;
    const t = now(); S.runs = [];
    S.systems.forEach(sys => {
      if (!isLive(sys) && sys.late) sys.late = null;
      const predicted = isLive(sys) && !SOURCES[sys.live].lateness;
      if (!predicted) schedule(sys, t);
      (predicted ? sys.liveRuns : sys.scheduled).forEach(r => S.runs.push(r));
    });
    if (S.sel) S.sel = S.runs.find(r => r.key === S.sel.key) || (endOf(S.sel) > t - 20 ? S.sel : null);
    if (!S.sel) S.follow = false;
    paintPanel(); paintCard();
  }

  /* ---------- the map ----------------------------------------------------- */
  let map = null, canvas, ctx, drawn = [], lastDraw = 0, lastT = 0, moving = false;
  const json = path => fetch(path, { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  const dpr = () => Math.min(S.slow ? 1 : 2, devicePixelRatio || 1);
  function size() {
    const c = map.getContainer(), k = dpr();
    canvas.width = Math.round(c.clientWidth * k); canvas.height = Math.round(c.clientHeight * k); canvas.style.width = c.clientWidth + "px"; canvas.style.height = c.clientHeight + "px";
  }
  function wire() {
    canvas = document.createElement("canvas"); canvas.className = "train-canvas"; map.getCanvasContainer().appendChild(canvas); ctx = canvas.getContext("2d");
    size(); map.on("resize", size);
    map.on("movestart", () => { moving = true; }); map.on("moveend", () => { moving = false; });
    map.on("dragstart", () => { if (S.follow) { S.follow = false; paintCard(); } });
    map.on("click", onClick);
    map.on("mousemove", e => { map.getCanvas().style.cursor = trainAt(e.point) || stationAt(e.point) ? "pointer" : ""; });
    moving = false;
  }
  const zoomFor = z => z - (Math.min(innerWidth, innerHeight * 1.4) < 700 ? .8 : 0);
  /* The street map if this browser can draw it, plain lines if not. A device that
     fails or crawls is remembered, so a Portal does not repeat the experiment. */
  async function makeMap(view, center, zoom, look) {
    const at = center || [view[0], view[1]], z = zoom == null ? zoomFor(view[2]) : zoom;
    if ((look || store.get("tb.trains.map")) !== "lines") {
      try { await streetMap(at, z); wire(); map.on("render", () => { if (moving) draw(performance.now()); }); return; }   // drawing in the map's own frame keeps trains on the track in a pan
      catch (e) { console.warn("Street map unavailable, drawing lines only.", e); try { if (map) map.remove(); } catch (_) {} $("#map").innerHTML = ""; S.noStreets = true; }
    }
    map = new TBLiteMap($("#map"), { center: at, zoom: z }); wire();
  }
  /* Ask before downloading a megabyte of map code this device cannot run. */
  function canStreets() {
    try {
      new Function("class A { static { this.x ??= 1; } }");                  // the newest syntax MapLibre 6 is written in
      const c = document.createElement("canvas"), g = c.getContext("webgl2"); if (!g) return false;
      const x = g.getExtension("WEBGL_lose_context"); if (x) x.loseContext(); return true;
    } catch (_) { return false; }
  }
  let drawnDay = null;
  async function streetMap(center, zoom) {
    if (!canStreets()) throw new Error("this browser is too old for the street map, or has no WebGL 2");
    const limit = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(what)), ms))]);
    const day = drawnDay = light(); C = INKS[day ? "light" : "dark"];
    const [gl, style] = await limit(Promise.all([import(new URL("vendor/maplibre/maplibre-gl.mjs", document.baseURI).href), json("map-data/streets-" + (day ? "light" : "dark") + ".json")]), 25000, "map code did not load");
    if (day) style.layers = style.layers.filter(l => !/^poi_|^highway-shield|^road_shield|^road_one_way/.test(l.id));   // the light style is busier: leave the trains the colour
    gl.setWorkerUrl(new URL("vendor/maplibre/maplibre-gl-worker.mjs", document.baseURI).href);
    map = new gl.Map({ container: "map", style, center, zoom, minZoom: 7, maxZoom: 18, maxPitch: 65, attributionControl: false, fadeDuration: 0 });
    const m = map; let failed = null;
    m.on("error", e => { const t = String(e.error && e.error.message || ""); if (/webgl|worker/i.test(t)) failed = t; });
    m.on("webglcontextlost", () => { setTimeout(() => { if (map === m && m.painter && m.painter.context && m.painter.context.gl.isContextLost()) useLook("lines", true); }, 8000); });
    m.addControl(new gl.NavigationControl({ visualizePitch: true }), "top-right"); m.addControl(new gl.AttributionControl({ compact: true }), "bottom-right");
    await limit(new Promise((ok, no) => { if (m.isStyleLoaded()) ok(); else m.once("style.load", ok); const t = setInterval(() => { if (failed) { clearInterval(t); no(new Error(failed)); } }, 300); setTimeout(() => clearInterval(t), 21000); }), 20000, "map style did not load");
  }
  /* Swap renderer in place. `auto` means the device chose, not the person. */
  let swapping = false;
  if (window.TBTheme) TBTheme.onChange(function again() {                 // two different street maps, so draw it again where it was
    C = INKS[light() ? "light" : "dark"]; if (swapping) { setTimeout(again, 400); return; } if (!map || !S.data || drawnDay === light()) return;
    drawnDay = light(); useLook(map.lite ? "lines" : "streets", true);
  });
  async function useLook(look, auto) {
    if (swapping || !map || !S.data) return; swapping = true;
    try {
      if (!auto) store.set("tb.trains.map", look);                          // only a person's choice is remembered
      const c = map.getCenter(), z = map.getZoom();
      try { map.remove(); } catch (_) {} $("#map").innerHTML = ""; map = null; drawn = [];
      await makeMap(S.data.view, [c.lng, c.lat], z, look); layNetwork(); applyFilter(); paintLook();
    } finally { swapping = false; }
  }
  function paintLook() { const l = map && map.lite; document.querySelectorAll("[data-look]").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.look === "lines") === !!l))); }

  let stationsAt = [];
  function layNetwork() {
    const lines = [], stops = [], seen = new Set();
    S.systems.forEach(sys => {
      const keys = new Map(), mode = {};
      sys.patterns.forEach(p => {
        const r = sys.routes[p.r], k = r.key + p.sh; mode[r.key] = r.mode;
        p.s.forEach(i => { if (!keys.has(i)) keys.set(i, new Set()); keys.get(i).add(r.key); });
        if (seen.has(k)) return; seen.add(k);
        lines.push({ key: r.key, color: hex(mix(rgb(r.fill), C.bg, C.fade)), bright: hex(mix(rgb(r.fill), C.bg, .1)), rail: r.mode === "rail" ? 1 : 0, pts: sys.tracks[p.sh].pts });
      });
      keys.forEach((set, i) => { const st = sys.stations[i], ks = [...set]; stops.push({ sys: sys.id, i, name: st[0], lon: st[1], lat: st[2], keys: ks, tram: ks.every(k => mode[k] === "tram") ? 1 : 0 }); });
    });
    stationsAt = stops;
    if (map.lite) { map.setNetwork(lines, stops); return; }
    const fc = f => ({ type: "FeatureCollection", features: f });
    const L = fc(lines.map(l => ({ type: "Feature", properties: { key: l.key, color: l.color, bright: l.bright, rail: l.rail }, geometry: { type: "LineString", coordinates: l.pts } })));
    const P = fc(stops.map(t => ({ type: "Feature", properties: { name: t.name, keys: "|" + t.keys.join("|") + "|", tram: t.tram }, geometry: { type: "Point", coordinates: [t.lon, t.lat] } })));
    if (map.getSource("tracks")) { map.getSource("tracks").setData(L); map.getSource("stops").setData(P); return; }
    map.addSource("tracks", { type: "geojson", data: L, tolerance: .2 }); map.addSource("stops", { type: "geojson", data: P });
    map.addLayer({ id: "tracks", type: "line", source: "tracks", layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["-", 0, ["get", "rail"]] },
      paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.1, 11, 2, 14, 3.6, 17, 7] } });
    map.addLayer({ id: "stops", type: "circle", source: "stops", minzoom: 11, paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, ["case", ["==", ["get", "tram"], 1], 0, 1.2], 13, ["case", ["==", ["get", "tram"], 1], 1.2, 2.6], 16, 5.5],
      "circle-color": C.stop, "circle-stroke-color": C.stopRim, "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 11, .6, 14, 1.5] } });
    map.addLayer({ id: "stop-names", type: "symbol", source: "stops", minzoom: 12.6, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": ["interpolate", ["linear"], ["zoom"], 12.6, 10.5, 16, 13], "text-anchor": "left", "text-offset": [.8, 0], "text-max-width": 9, "text-optional": true },
      paint: { "text-color": C.name, "text-halo-color": C.halo, "text-halo-width": 1.4 } });
  }
  function applyFilter() {
    if (map && map.lite) { map.dirty = true; return; }
    if (!map || !map.getLayer("tracks")) return;
    map.setPaintProperty("tracks", "line-color", S.focus ? ["case", ["==", ["get", "key"], S.focus], ["get", "bright"], ["get", "color"]] : ["get", "color"]);
    map.setPaintProperty("tracks", "line-opacity", S.focus ? ["case", ["==", ["get", "key"], S.focus], 1, .16] : 1);
    const off = [...S.off];
    map.setFilter("tracks", ["!", ["in", ["get", "key"], ["literal", off]]]);
    const on = [...new Set(S.systems.flatMap(s => s.routes.map(r => r.key)))].filter(k => !S.off.has(k));
    const f = off.length ? ["any", false, ...on.map(k => ["in", "|" + k + "|", ["get", "keys"]])] : null;
    map.setFilter("stops", f); map.setFilter("stop-names", f);
  }

  const TOP = { metro: 31, rail: 50, tram: 22 };         // metres a second: 70, 110 and 50 mph
  const LENGTH = { metro: 150, rail: 190, tram: 45 }, CAR = { metro: 20, rail: 26, tram: 23 };      // metres
  function draw(wall) {
    if (!map || !S.data || !canvas) return;
    if (map.lite) map.tick(wall);
    const t = now(), dt = Math.max(0, Math.min(600, t - lastT)); lastT = t; lastDraw = wall;
    const w = map.getContainer().clientWidth, h = map.getContainer().clientHeight, k = canvas.width / w, z = map.getZoom();
    const mpp = 78271.517 * Math.cos(map.getCenter().lat * Math.PI / 180) / Math.pow(2, z);      // metres per pixel, 512px tiles
    const width = z < 10 ? 3.4 : z < 12 ? 3.4 + (z - 10) * .9 : z < 15 ? 5.2 + (z - 12) * 1.3 : 9.1 + Math.min(5, (z - 15) * 2), thick = width * S.big;
    if (S.follow && S.sel && S.sel.shown != null && !moving) map.jumpTo({ center: pointAt(S.sel.track, S.sel.shown) });
    if (map.lite) map.paint(k, S.off, S.focus);
    let b; try { b = map.getBounds(); } catch (_) { return; }            // a street map still being set up, or giving up
    const padX = (b.getEast() - b.getWest()) * .06, padY = (b.getNorth() - b.getSouth()) * .06;
    const W = b.getWest() - padX, E = b.getEast() + padX, So = b.getSouth() - padY, N = b.getNorth() + padY;
    ctx.setTransform(k, 0, 0, k, 0, 0); ctx.clearRect(0, 0, w, h); ctx.lineCap = "round"; ctx.lineJoin = "round";
    drawn = []; let count = 0; S.counts = {};
    for (const r of S.runs) {
      if (t < startOf(r) - 45 || t > endOf(r) + 25) continue;
      const goal = target(r, t);
      if (r.shown == null || S.lapse || Math.abs(goal - r.shown) > 2500) r.shown = goal;
      else {
        // Move as the times say, plus a little of whatever a new prediction changed. Never
        // backwards, and never faster than such a train could go: it catches up over a minute.
        const step = goal - target(r, t - dt), want = step + (goal - step - r.shown) * (1 - Math.exp(-dt / 12));
        r.shown += Math.max(0, Math.min(want, TOP[r.route.mode] * dt));
      }
      if (S.off.has(r.route.key)) continue;
      count++; S.counts[r.route.key] = (S.counts[r.route.key] || 0) + 1;
      const head = pointAt(r.track, r.shown);
      if (head[0] < W || head[0] > E || head[1] < So || head[1] > N) continue;
      const c = z >= 12 ? carsOf(r) : null, n = c ? c.n || 9 : 0;             // "8 or 10" is drawn nine long, without divisions
      // To scale once there is room, and never so short that its cars cannot be counted.
      const len = Math.max(n ? n * CAR[r.route.mode] : LENGTH[r.route.mode] || 120, mpp * S.big * (z < 11 ? 5 : 9 + (z - 11) * 2), n && z >= 12.5 ? n * mpp * Math.min(7, 4 + (z - 12.5) * 2) : 0);
      let from = r.shown - len, to = r.shown; if (from < 0) { from = 0; to = Math.min(r.track.len, len); }
      const pts = [pointAt(r.track, from)];
      for (let i = segment(r.track, from) + 1; i < r.track.cum.length && r.track.cum[i] < to; i++) pts.push(r.track.pts[i]);
      pts.push(pointAt(r.track, to));
      const px = pts.map(p => map.project(p));
      drawn.push({ r, px, n: z >= 12.5 && c && c.n || 0, dim: S.focus && r.route.key !== S.focus });
    }
    S.count = count;
    // The chosen train goes on top: trains on parallel tracks overlap, and its ring must circle its own bullet.
    const mine = drawn.findIndex(d => d.r === S.sel); if (mine >= 0) drawn.push(drawn.splice(mine, 1)[0]);
    const path = px => { ctx.beginPath(); ctx.moveTo(px[0].x, px[0].y); for (let i = 1; i < px.length; i++) ctx.lineTo(px[i].x, px[i].y); };
    const seen = drawn.filter(d => !d.dim);
    ctx.globalAlpha = .28; ctx.lineWidth = thick; drawn.forEach(d => { if (d.dim) { ctx.strokeStyle = d.r.route.fill; path(d.px); ctx.stroke(); } }); ctx.globalAlpha = 1;
    // Outlines first, so two trains side by side do not cut into each other.
    ctx.strokeStyle = "rgba(9,14,22,.9)"; ctx.lineWidth = thick + 3.4; seen.forEach(d => { path(d.px); ctx.stroke(); });
    if (z >= 11) { ctx.strokeStyle = "#f4f7ff"; ctx.lineWidth = thick + 1.6; seen.forEach(d => { path(d.px); ctx.stroke(); }); }
    ctx.lineWidth = thick; seen.forEach(d => { ctx.strokeStyle = d.r.route.fill; path(d.px); ctx.stroke(); });
    ctx.lineCap = "butt"; ctx.strokeStyle = "rgba(9,14,22,.92)"; seen.forEach(d => { if (d.n > 1) couplings(d, thick); }); ctx.lineCap = "round";
    if (z >= 13) {                                                                          // line bullet riding on the train
      const R = Math.min(11, 7 + (z - 13) * 1.6) * S.big; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      seen.forEach(d => {
        const name = bullet(d.r.route), m = d.px[d.px.length - 1];
        if (name) {
          ctx.font = "700 " + (name.length > 1 ? R * 1.02 : R * 1.3) + "px 'IBM Plex Sans', system-ui, sans-serif";
          const half = Math.max(R, ctx.measureText(name).width / 2 + 4);
          ctx.beginPath(); ctx.roundRect ? ctx.roundRect(m.x - half, m.y - R, half * 2, R * 2, R) : ctx.arc(m.x, m.y, R, 0, 7);
          ctx.fillStyle = d.r.route.fill; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = "#f4f7ff"; ctx.stroke();
          ctx.fillStyle = d.r.route.ink; ctx.fillText(name, m.x, m.y + .5);
        }
        const say = z >= 13.6 && carShort(d.r); if (!say) return;
        // Ahead of the train rather than over its own cars, and outside the ring if it is the chosen one.
        const px = Math.round(8 + S.big * 4), out = (d.r === S.sel ? thick + 13 : name ? R : thick / 2 + 2) + px * .75, y = m.y + (d.px[0].y > m.y + 2 ? -out : out);
        ctx.font = "600 " + px + "px 'IBM Plex Sans', system-ui, sans-serif"; ctx.lineWidth = 3.5; ctx.strokeStyle = C.sayHalo;
        ctx.strokeText(say, m.x, y); ctx.fillStyle = C.say; ctx.fillText(say, m.x, y);
      });
    } else if (z >= 10.5) { ctx.fillStyle = "#fff"; seen.forEach(d => { const m = d.px[d.px.length - 1]; ctx.beginPath(); ctx.arc(m.x, m.y, thick * .3, 0, 7); ctx.fill(); }); }
    if (S.sel) { const d = drawn.find(x => x.r === S.sel); if (d) { const m = d.px[d.px.length - 1]; ctx.beginPath(); ctx.arc(m.x, m.y, thick + 11, 0, 7); ctx.strokeStyle = C.mark; ctx.lineWidth = 2; ctx.stroke(); } }
  }
  /* The gaps between cars: n-1 marks across the train, evenly spaced over what is drawn, round ends included. */
  function couplings(d, thick) {
    const px = d.px; let total = 0; for (let i = 1; i < px.length; i++) total += Math.hypot(px[i].x - px[i - 1].x, px[i].y - px[i - 1].y);
    const step = (total + thick) / d.n; if (step < 3) return; ctx.lineWidth = Math.min(1.8, Math.max(.9, step * .16));
    let i = 1, gone = 0, seg = Math.hypot(px[1].x - px[0].x, px[1].y - px[0].y);
    ctx.beginPath();
    for (let k = 1; k < d.n; k++) {
      const at = Math.max(0, Math.min(total, k * step - thick / 2));
      while (gone + seg < at && i < px.length - 1) { gone += seg; i++; seg = Math.hypot(px[i].x - px[i - 1].x, px[i].y - px[i - 1].y); }
      if (!seg) continue;
      const ux = (px[i].x - px[i - 1].x) / seg, uy = (px[i].y - px[i - 1].y) / seg, x = px[i - 1].x + ux * (at - gone), y = px[i - 1].y + uy * (at - gone), h = thick / 2;
      ctx.moveTo(x - uy * h, y + ux * h); ctx.lineTo(x + uy * h, y - ux * h);
    }
    ctx.stroke();
  }
  const bullet = r => { const l = label(r); return l.length <= 4 ? l : ""; };
  function frame(wall) {
    requestAnimationFrame(frame);
    // Wide out, a train crosses a pixel every second or two; 30 frames is already smooth there.
    watch(wall);
    const gap = S.slow ? 45 : S.lapse || S.follow || (map && map.anim) || (map && map.getZoom() > 13.5) ? 0 : 30;
    if ((!moving || map.lite) && wall - lastDraw >= gap) draw(wall);
  }
  /* A small device should be smooth before it is detailed. Two slow stretches in a
     row: first draw fewer pixels, then give up the street map. Only ever goes down,
     and only while visible, because a hidden page is throttled on purpose. */
  let gaps = [], spent = 0, wl = 0, slowRuns = 0;
  function watch(wall) {
    const gap = wall - wl; wl = wall;
    if (document.hidden || !map || !S.data || Date.now() - (S.openedAt || 0) < 8000) { gaps = []; spent = 0; return; }      // loading a city is not a fair test
    if (gap > 900) return;                                  // a page out of sight gets one frame a second: that is the browser, not the device
    gaps.push(gap); spent += gap; if (spent < 5000) return;
    // The middle frame, not the average: a few stalls while something else is busy must not cost anyone the street map.
    const mid = gaps.sort((x, y) => x - y)[gaps.length >> 1]; gaps = []; spent = 0;
    slowRuns = mid > 50 ? slowRuns + 1 : 0;
    if (slowRuns < 3) return; slowRuns = 0;
    if (!S.slow) { S.slow = true; if (map.setPixelRatio) map.setPixelRatio(1); size(); }
    else if (!map.lite) useLook("lines", true);
  }

  /* ---------- picking things ---------------------------------------------- */
  function trainAt(p) {
    let best = null, near = 15;
    drawn.forEach(d => d.px.forEach(q => { const m = Math.hypot(q.x - p.x, q.y - p.y); if (m < near) { near = m; best = d.r; } }));
    return best;
  }
  function stationAt(p) {
    if (map.getZoom() < 11) return null; let best = null, near = 13;
    stationsAt.forEach(s => { if (s.keys.every(k => S.off.has(k))) return; const q = map.project([s.lon, s.lat]), m = Math.hypot(q.x - p.x, q.y - p.y); if (m < near) { near = m; best = s; } });
    return best;
  }
  const phone = () => innerWidth <= 760;
  const fold = open => { document.body.classList.toggle("tl-open", open); const f = $("#fold"); f.setAttribute("aria-expanded", String(open)); f.textContent = open ? "Hide list" : "Lines"; };
  const foldHome = () => fold(!phone() && store.get("tb.trains.list") !== "off");      // open on a big screen, unless they put it away
  function onClick(e) {
    const r = trainAt(e.point), s = r ? null : stationAt(e.point);
    S.sel = r; S.follow = false; S.station = s ? { sys: s.sys, i: s.i, name: s.name } : null;
    paintCard(); if ((S.sel || S.station) && phone()) fold(false);
  }

  /* ---------- the panels -------------------------------------------------- */
  const clock = (t, sec) => new Date(t * 1000).toLocaleTimeString([], Object.assign({ hour: "numeric", minute: "2-digit", timeZone: S.data.tz }, sec ? { second: "2-digit" } : {}));
  const wait = s => s < 45 ? "now" : Math.round(s / 60) + " min";
  const badge = r => '<span class="tl-badge" style="background:' + r.fill + ";color:" + r.ink + '">' + esc(label(r)) + "</span>";
  function sourceOf(sys) {
    if (isLive(sys)) return ["live", sys.live === "septa" ? "Live lateness" : sys.live === "cta" ? "Live positions" : "Live predictions"];
    // An agency's last timetable, or its next one, standing in for the one it no longer publishes.
    const other = sys.stale || (sys.early > serviceDay(Date.now() / 1000, S.data.tz, 0).key ? sys.early : "");
    if (other) return ["old", "Timetable from " + new Date(other.slice(0, 4) + "-" + other.slice(4, 6) + "-15").toLocaleDateString([], { month: "short", year: "numeric" })];
    if (sys.expired) return ["old", "Old timetable"];
    return ["timed", sys.fault && !S.lapse ? "Timetable, live feed down" : "Timetable"];
  }
  function buildLines() {
    $("#systems").innerHTML = S.systems.map(sys => {
      const seen = new Map(); sys.routes.forEach(r => { if (!seen.has(r.key)) seen.set(r.key, r); });
      const list = [...seen.values()].sort((a, b) => label(a).localeCompare(label(b), "en", { numeric: true }));
      return '<section data-sys="' + esc(sys.id) + '"><div class="tl-sys"><button type="button" class="tl-sys-name" title="Show or hide all of ' + esc(sys.name) + '">' + esc(sys.name) + '</button><span class="tl-src"></span></div><div class="tl-lines">' +
        list.map(r => '<button type="button" class="tl-line" aria-pressed="true" data-key="' + esc(r.key) + '" title="' + esc(r.name) + '" style="--c:' + r.fill + ";--i:" + r.ink + '">' + esc(label(r)) + "</button>").join("") + "</div></section>";
    }).join("");
  }
  function paintPanel() {
    $("#count").textContent = S.count == null ? "" : S.count.toLocaleString();
    S.systems.forEach(sys => {
      const box = document.querySelector('[data-sys="' + sys.id + '"]'); if (!box) return;
      const [kind, text] = sourceOf(sys), el = box.querySelector(".tl-src");
      if (el.textContent !== text) { el.textContent = text; el.className = "tl-src " + kind; }
      box.querySelectorAll(".tl-line").forEach(b => { b.setAttribute("aria-pressed", String(!S.off.has(b.dataset.key))); });
    });
  }
  let cardHTML = "";
  function paintCard() {
    const card = $("#card"), t = now(); let html = "";
    if (S.sel) {
      const r = S.sel, n = r.stops.length; let i = r.arr.findIndex((a, k) => a > t && !(r.midway && k === 0)); if (i < 0) i = n - 1;
      const mins = r.late == null ? null : Math.round(r.late / 60);
      html = '<div class="tl-card-top">' + badge(r.route) + "<div><h2>" + esc(r.pat.h) + "</h2><p>" + esc(r.route.name === label(r.route) ? r.sys.name : r.route.name) + (r.num ? " · train " + esc(r.num) : "") + '</p></div><button type="button" class="tl-x" aria-label="Close">×</button></div>' +
        '<p class="tl-basis ' + (r.live ? "live" : "timed") + '">' + (mins != null ? (mins > 0 ? mins + " min late" : mins < 0 ? -mins + " min early" : "On time") : r.live ? "Live from " + esc(r.sys.name) : "Running to timetable") + "</p>" + carLine(r) +
        "<ol>" + r.stops.slice(i, i + 5).map((s, k) => "<li><span>" + esc(r.sys.stations[s][0]) + "</span><b>" + (k ? clock(r.arr[i + k]) : wait(r.arr[i] - t)) + "</b></li>").join("") + "</ol>" + (n - i > 5 ? '<p class="tl-more">' + (n - i - 5) + " more stops to " + esc(r.sys.stations[r.stops[n - 1]][0]) + "</p>" : "") +
        '<button type="button" class="tl-follow" aria-pressed="' + S.follow + '">' + (S.follow ? "Following" : "Follow this train") + "</button>";
    } else if (S.station) {
      const st = S.station, next = [];
      S.runs.forEach(r => { if (r.sys.id !== st.sys) return; const k = r.stops.indexOf(st.i); if (k < 0 || (r.midway && k === 0) || k === r.stops.length - 1 || r.dep[k] < t) return; next.push([r.arr[k], r]); });
      next.sort((a, b) => a[0] - b[0]);
      html = '<div class="tl-card-top"><div><h2>' + esc(st.name) + "</h2><p>Next trains</p></div>" + '<button type="button" class="tl-x" aria-label="Close">×</button></div>' +
        (next.length ? "<ol>" + next.slice(0, 8).map(([at, r]) => "<li>" + badge(r.route) + "<span>" + esc(r.pat.h) + "</span><small>" + carShort(r) + "</small><b>" + wait(at - t) + "</b></li>").join("") + "</ol>" : '<p class="tl-more">No trains due in the next half hour.</p>');
    }
    card.hidden = !html;
    if (html !== cardHTML) { card.innerHTML = html; cardHTML = html; }
  }
  function setLapse(on, at, rate) {
    S.lapse = on; S.rate = rate || 60; S.simAt = at || Date.now() / 1000; S.simWall = performance.now(); lastT = now();
    S.systems.forEach(s => { s.late = null; s.scheduled.clear(); });
    S.sel = null; $("#lapse").setAttribute("aria-pressed", String(on)); $("#livebtn").setAttribute("aria-pressed", String(!on)); $("#scrub").hidden = !on;
    refresh(); draw(performance.now()); paintPanel(); if (!on) poll(S.token);
  }

  /* ---------- opening a city ---------------------------------------------- */
  let tries = 0, retry = 0;
  async function open(city, quietly) {
    clearTimeout(retry);
    const token = ++S.token;
    if (!quietly) { $("#city").value = city; if (window.TBViewSwitch) TBViewSwitch(city); }   // a way out, even if the map never loads
    if (!quietly) { $("#status").textContent = "Loading trains…"; $("#status").hidden = false; }
    try {
      // The city on screen keeps running until the next one has arrived, so a lost connection never blanks it.
      const data = await json("map-data/motion-" + city + "-schedule.json"); if (token !== S.token) return;
      S.data = null; S.focus = ""; S.runs = []; S.sel = S.station = null; S.follow = false; S.count = null; paintCard();
      if (!map) await makeMap(data.view); else map.jumpTo({ center: [data.view[0], data.view[1]], zoom: zoomFor(data.view[2]), bearing: 0, pitch: 0 });
      if (token !== S.token) return;
      data.systems.forEach(prepare); S.city = city; S.data = data; S.systems = data.systems;
      S.off = new Set((store.get("tb.trains.off." + city) || "").split("\n").filter(Boolean));
      layNetwork(); applyFilter(); buildLines(); setLapse(false); paintLook(); S.openedAt = Date.now(); tries = 0;
      $("#city").value = city; if (quietly && window.TBViewSwitch) TBViewSwitch(city); store.set("tb.trains.city", city); document.title = data.name + " live train map — Transit Project";
      const u = new URL(location); u.searchParams.set("city", city); history.replaceState(null, "", u);
      $("#status").hidden = true; return true;
    } catch (e) {
      console.warn(e); if (token !== S.token) return false;
      if (quietly && S.data) { poll(token); return false; }
      // Nobody is standing next to a wall display to press reload.
      const wait = Math.min(60, 5 * Math.pow(2, tries++));
      $("#status").textContent = "The train map could not load. Trying again in " + wait + " seconds."; retry = setTimeout(() => open(city), wait * 1000);
      return false;
    }
  }

  function start() {
    $("#city").innerHTML = CITIES.map(c => '<option value="' + c[0] + '">' + c[1] + "</option>").join("");
    $("#city").onchange = e => open(e.target.value);
    $("#systems").onclick = e => {
      const line = e.target.closest(".tl-line"), name = e.target.closest(".tl-sys-name");
      if (line) { const k = line.dataset.key; S.off.has(k) ? S.off.delete(k) : S.off.add(k); }
      else if (name) { const keys = [...name.closest("section").querySelectorAll(".tl-line")].map(b => b.dataset.key), all = keys.every(k => S.off.has(k)); keys.forEach(k => all ? S.off.delete(k) : S.off.add(k)); }
      else return;
      store.set("tb.trains.off." + S.city, [...S.off].join("\n")); applyFilter(); draw(performance.now()); paintPanel();
    };
    $("#card").onclick = e => {
      if (e.target.closest(".tl-x")) { S.sel = S.station = null; S.follow = false; paintCard(); }
      else if (e.target.closest(".tl-follow")) { S.follow = !S.follow; if (S.follow && map.getZoom() < 14) map.jumpTo({ zoom: 14.5 }); paintCard(); }
    };
    $("#livebtn").onclick = () => setLapse(false);
    $("#lapse").onclick = () => setLapse(true);
    $("#scrub").oninput = e => { const day = serviceDay(now(), S.data.tz, 0); S.scrubbing = Date.now(); S.simAt = day.t0 + e.target.value * 60; S.simWall = performance.now(); refresh(); };
    $("#fold").onclick = () => { const open = !document.body.classList.contains("tl-open"); fold(open); if (!phone()) store.set("tb.trains.list", open ? "on" : "off"); };
    foldHome(); let small = phone(); addEventListener("resize", () => { if (small !== phone()) { small = phone(); foldHome(); } });
    addEventListener("keydown", e => { if (e.key === "Escape") { S.sel = S.station = null; S.follow = false; paintCard(); } });
    document.addEventListener("visibilitychange", () => { if (!document.hidden && S.data) { S.runs.forEach(r => { r.shown = null; }); refresh(); poll(S.token); } });
    setInterval(() => poll(S.token), POLL_MS);
    let ticks = 0;
    setInterval(() => {
      if (document.hidden || !S.data) return;
      $("#clock").textContent = clock(now(), !S.lapse);
      if (S.lapse && Date.now() - (S.scrubbing || 0) > 400) { const p = localParts(now(), S.data.tz); $("#scrub").value = p.hour * 60 + p.minute; }
      if (++ticks % (S.lapse ? 1 : 10) === 0) refresh(); else { paintPanel(); paintCard(); }
    }, 1000);
    requestAnimationFrame(frame);
    // The other pages say "philly", "la" and "sf"; New Jersey's trains are on the New York map.
    const asked = new URLSearchParams(location.search).get("city") || store.get("tb.trains.city");
    const want = { philly: "philadelphia", la: "losangeles", sf: "sanfrancisco", nj: "nyc" }[asked] || asked;
    open(CITIES.some(c => c[0] === want) ? want : "nyc");
  }
  document.addEventListener("click", e => {
    const l = e.target.closest("[data-look]"); if (l) useLook(l.dataset.look);
    if (e.target.closest("[data-full]")) { fullscreen(!fullAtPress); fullAtPress = !!fsEl(); }
  });
  // kiosk-reload.js may go back into full screen on this same tap, before the click arrives; toggle from how it was at the press.
  let fullAtPress = false;
  ["pointerdown", "keydown"].forEach(k => addEventListener(k, () => { fullAtPress = !!fsEl(); }, true));
  // After its nightly restart a full-screen board runs in a frame (kiosk-reload.js); the outer page owns full screen.
  const fsDoc = () => { try { if (window.top !== window && window.top.document) return window.top.document; } catch (_) {} return document; };
  const fsEl = () => fsDoc().fullscreenElement || fsDoc().webkitFullscreenElement;
  addEventListener("keydown", e => {      // F, as on the boards and Sky
    if ((e.key !== "f" && e.key !== "F") || e.metaKey || e.ctrlKey || e.altKey || e.repeat || /^(input|textarea|select)$/i.test(e.target.tagName)) return;
    fullscreen();
  });
  function fullscreen(on) {
    const doc = fsDoc(), root = doc.documentElement, want = on == null ? !fsEl() : on; if (want === !!fsEl()) return;
    const f = want ? root.requestFullscreen || root.webkitRequestFullscreen : doc.exitFullscreen || doc.webkitExitFullscreen;
    try { const p = f && f.call(want ? root : doc); if (p && p.catch) p.catch(() => {}); } catch (_) {}
  }
  if (!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen)) document.documentElement.classList.add("no-fs");
  /* What train-show.js drives, and handy from the console. */
  window.TBTrains = { state: S, carsOf, carShort, carLine, CITIES, now, target, setLapse, open, refresh, draw, applyFilter, fullscreen, inFull: () => !!fsEl(), serviceDay, clock, wait, badge, label, esc, zoomFor, store, isLive, map: () => map, stations: () => stationsAt, pointAt, startOf, endOf, paintLook };
  start();
})();
