/* ============================================================================
   plane-map.js — every aircraft over a city, flying continuously.

   Sister to train-map.js, with one difference that shapes everything. A train
   has a track and a timetable, so its position can be worked out for any
   second. A plane has neither. All there is, is where it was at the last fix,
   which way it was pointed and how fast. So:

     between fixes   it flies on from the last fix, along its heading at its
                     speed, bending if it was in a turn
     at a new fix    the gap between where it is drawn and where it should be is
                     closed gradually while it keeps flying. The time allowed
                     grows with the gap, so it never stops and never backs up
     nose            points the way the drawing is actually moving, so a plane
                     being corrected looks as if it is turning
     no fix          it coasts for 45 s (receivers lose planes overhead), then
                     fades. It is never flown on into fiction

   The feed is one shared proxy that refreshes every 30 s, and its source allows
   about one request a second for everybody. So: one request at a time, for the
   city on screen only, and back off when it says no.
   ============================================================================ */
(function () {
  "use strict";

  // key, name, centre, zoom, time zone
  const CITIES = [
    ["nyc", "New York", -73.95, 40.72, 9.1, "America/New_York"], ["newjersey", "New Jersey", -74.17, 40.70, 9.3, "America/New_York"],
    ["dc", "Washington DC", -77.08, 38.97, 9.2, "America/New_York"], ["philadelphia", "Philadelphia", -75.2, 39.95, 9.2, "America/New_York"],
    ["boston", "Boston", -71.08, 42.36, 9.2, "America/New_York"], ["chicago", "Chicago", -87.8, 41.9, 9.2, "America/Chicago"],
    ["sanfrancisco", "San Francisco", -122.25, 37.65, 9.3, "America/Los_Angeles"], ["losangeles", "Los Angeles", -118.25, 33.93, 9.2, "America/Los_Angeles"],
    ["amsterdam", "Amsterdam", 4.8, 52.3, 9.1, "Europe/Amsterdam"], ["cologne", "Cologne", 7.0, 51.0, 9.1, "Europe/Berlin"],
    ["stuttgart", "Stuttgart", 9.2, 48.72, 9.1, "Europe/Berlin"], ["zurich", "Zurich", 8.55, 47.44, 9.1, "Europe/Zurich"], ["rome", "Rome", 12.4, 41.85, 9.1, "Europe/Rome"]
  ].map(c => ({ key: c[0], name: c[1], lon: c[2], lat: c[3], zoom: c[4], tz: c[5] }));
  const ALIAS = { nj: "newjersey", philly: "philadelphia", sf: "sanfrancisco", la: "losangeles" };     // night.html's names

  const RADIUS_NM = 60, WIDE_NM = 120, POLL_MS = 6000, COAST_MS = 45000, PAUSE_MS = 240000, TRAIL_MS = 240000, HISTORY_MS = 2 * 3600e3, REPLAY_MIN = 180000;
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = { get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} } };
  const RAD = Math.PI / 180, still = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const turn = (from, to) => ((to - from) % 360 + 540) % 360 - 180;                 // shortest way round, signed

  /* ---------- whose plane ------------------------------------------------- */
  /* Callsign prefix -> [name, colour, group it is filed under]. A regional that
     flies for one airline only is filed as that airline, whose name is on the
     side of the plane. SkyWest and Republic fly for several, so they stay. */
  const A = {
    AAL: ["American", "#0078D2"], DAL: ["Delta", "#C8102E"], UAL: ["United", "#005DAA"], SWA: ["Southwest", "#F9B612"], JBU: ["JetBlue", "#3A5FE0"],
    ASA: ["Alaska", "#2E8B8B"], NKS: ["Spirit", "#FFEC00"], FFT: ["Frontier", "#1E9A5A"], HAL: ["Hawaiian", "#8A5AD0"], AAY: ["Allegiant", "#F58220"],
    SCX: ["Sun Country", "#E8743B"], MXY: ["Breeze", "#17B0E7"], VXP: ["Avelo", "#7A4FD0"], SKW: ["SkyWest", "#6C8FC4"], RPA: ["Republic", "#5C7FE0"], ASH: ["Mesa", "#B06A3B"],
    ACA: ["Air Canada", "#F01428"], WJA: ["WestJet", "#00A3AD"], POE: ["Porter", "#4F7FB8"], AMX: ["Aeroméxico", "#4A6FA8"], VOI: ["Volaris", "#A6228E"],
    CMP: ["Copa", "#3563C4"], AVA: ["Avianca", "#DA291C"], LAN: ["LATAM", "#4B39C8"], AZU: ["Azul", "#3E6AC0"],
    BAW: ["British Airways", "#3F7CC8"], VIR: ["Virgin Atlantic", "#E10D0D"], AFR: ["Air France", "#3D5FB0"], KLM: ["KLM", "#00A1DE"], DLH: ["Lufthansa", "#F2B500"],
    SWR: ["Swiss", "#E30614"], AUA: ["Austrian", "#D40E14"], BEL: ["Brussels", "#4A62B8"], IBE: ["Iberia", "#D7192D"], ITY: ["ITA", "#1C78C8"], EIN: ["Aer Lingus", "#00A65A"],
    SAS: ["SAS", "#4A6FC8"], FIN: ["Finnair", "#5468C8"], TAP: ["TAP", "#00A04E"], LOT: ["LOT", "#4A78C0"], EZY: ["easyJet", "#FF6600"], RYR: ["Ryanair", "#F1C933"],
    WZZ: ["Wizz Air", "#C6007E"], VLG: ["Vueling", "#FFCC00"], EWG: ["Eurowings", "#A8325E"], CFG: ["Condor", "#E8B400"], TRA: ["Transavia", "#00C06A"], EDW: ["Edelweiss", "#D0416A"],
    THY: ["Turkish", "#C70A0C"], UAE: ["Emirates", "#D71921"], QTR: ["Qatar", "#A02C58"], ETD: ["Etihad", "#BD8B13"], SVA: ["Saudia", "#2E8B57"],
    ANA: ["ANA", "#3A73B0"], JAL: ["Japan Airlines", "#C8102E"], KAL: ["Korean Air", "#4AA8D8"], AAR: ["Asiana", "#B08060"], CPA: ["Cathay Pacific", "#0A8A88"],
    SIA: ["Singapore", "#E0A030"], EVA: ["EVA Air", "#2E9A5A"], CAL: ["China Airlines", "#C878A0"], QFA: ["Qantas", "#E40000"], ANZ: ["Air New Zealand", "#5A6FA8"], AIC: ["Air India", "#D83A4A"], ETH: ["Ethiopian", "#5AA02E"],
    FDX: ["FedEx", "#8A4FD8", "cargo"], UPS: ["UPS", "#C08A30", "cargo"], GTI: ["Atlas Air", "#5A7FD8", "cargo"], ABX: ["ABX Air", "#7A8FA8", "cargo"], ATN: ["ATI", "#8FA0B8", "cargo"],
    CKS: ["Kalitta", "#D85A4A", "cargo"], CLX: ["Cargolux", "#D84A4A", "cargo"], GEC: ["Lufthansa Cargo", "#E8B820", "cargo"], BCS: ["DHL", "#FFCC00", "cargo"], DHK: ["DHL", "#FFCC00", "cargo"], GSS: ["DHL", "#FFCC00", "cargo"],
    EJA: ["NetJets", "#A89878", "private"], NJE: ["NetJets", "#A89878", "private"], LXJ: ["Flexjet", "#B87A5A", "private"], XOJ: ["XO", "#8A98B0", "private"]
  };
  const FOR = { JIA: "AAL", PDT: "AAL", AWI: "AAL", ENY: "AAL", EDV: "DAL", GJS: "UAL", UCA: "UAL", QXE: "ASA", JZA: "ACA", EJU: "EZY", EZS: "EZY", BRX: "RYR", WUK: "WZZ", DLA: "DLH", CLH: "DLH", LPE: "LAN" };
  /* What is painted over the map, for a dark map and a light one (TBTheme, view-switch.js). */
  const INKS = {
    dark: { halo: "rgba(8,13,21,.92)", rim: "rgba(255,255,255,.75)", blade: "rgba(244,247,255,.85)", mark: "#fff", line: "#e6efff", stalk: "#cfe0ff", tag: "rgba(18,20,25,.82)", ink: "#f7f8fa", soft: "#b4bbc6",
      side: "rgba(15,17,21,.95)", rule: "#2c3038", ground: "#7d8591", code: "#dbe8ff", codeHalo: "#0e1621", late: "#ffc46b", rwy: "#9db4d6", shade: .42 },
    light: { halo: "rgba(255,255,255,.95)", rim: "rgba(17,19,24,.62)", blade: "rgba(17,19,24,.7)", mark: "#111318", line: "#111318", stalk: "#3a414d", tag: "rgba(255,255,255,.9)", ink: "#111318", soft: "#4d5461",
      side: "rgba(255,255,255,.96)", rule: "#d6dae0", ground: "#8b929e", code: "#111318", codeHalo: "#ffffff", late: "#a14f00", rwy: "#4a5362", shade: .2 } };
  const light = () => !!window.TBTheme && TBTheme.day(); let C = INKS[light() ? "light" : "dark"];
  const KINDS = { other: ["Other airlines", "#8FA3BD"], private: ["Private", "#C7B08A"], heli: ["Helicopters", "#7FD6A0"], military: ["Military", "#9DB06A"], ground: ["On the ground", "#6F8096"] };
  const SECTIONS = [["airline", "Airlines"], ["cargo", "Cargo"], ["misc", "Everything else"]];
  const rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; };
  const hex = c => "#" + c.map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
  const mix = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
  const luma = c => c[0] * .299 + c[1] * .587 + c[2] * .114;
  const visible = h => { let c = rgb(h); for (let i = 0; i < 8 && luma(c) < 96; i++) c = mix(c, [255, 255, 255], .12); return hex(c); };
  const teams = new Map();
  function team(key, name, color, section) {
    if (!teams.has(key)) { const fill = visible(color); teams.set(key, { key, name, section, fill, ink: luma(rgb(fill)) > 150 ? "#101927" : "#fff" }); }
    return teams.get(key);
  }
  const misc = k => team(k, KINDS[k][0], KINDS[k][1], "misc");
  // US and German military address blocks; the feed carries no flag of its own.
  const military = h => /^a(df[7-9a-f]|e|f)/.test(h) || /^3(e|f[4-9ab])/.test(h);
  function teamOf(a, cs) {
    if (a.category === "A7") return misc("heli");
    const pre = cs.slice(0, 3), code = FOR[pre] || pre;
    if (/^[A-Z]{3}\d/.test(cs)) {
      if (A[code]) { const t = A[code]; return t[2] === "private" ? misc("private") : team(code, t[0], t[1], t[2] || "airline"); }
      if (military(a.hex)) return misc("military");
      if (!/^A[1]$/.test(a.category || "")) return misc("other");
    }
    return military(a.hex) ? misc("military") : misc("private");
  }
  const ownName = a => { const p = a.cs.slice(0, 3); return A[p] ? A[p][0] : a.team.name; };

  /* ---------- silhouettes, nose up, about 26 units long -------------------- */
  const JET = "M0-13c1 0 1.7 1.6 1.7 3.6v4.7L12.4 2.4v2.4L1.7 1.8v5.7l3.6 2.7v1.8L0 10.7l-5.3 1.3v-1.8l3.6-2.7V1.8l-10.7 3V2.4L-1.7-4.7v-4.7C-1.7-11.4-1-13 0-13z";
  const SHAPE = {
    jet: new Path2D(JET), heavy: new Path2D(JET + "M5-2.4h2v3.4H5zM-7-2.4h2v3.4h-2z"),
    prop: new Path2D("M0-9.4c1.1 0 1.6 1 1.6 2.6v2H12v3H1.6L1 5.4h3.6v2.1h-9.2V5.4H-1l-.6-7.2H-12v-3h10.4v-2C-1.6-8.400-1.1-9.4 0-9.4z"),
    heli: new Path2D("M0-7.5c2.100 0 3.200 2.100 3.200 4.700S1.700 2.900.8 3.400V9h2v1.600h-5.600V9h2V3.400C-1.700 2.900-3.200-.2-3.200-2.800S-2.100-7.500 0-7.500z")
  };
  const SIDE = new Path2D("M-13-1-12-6.500-9.500-6.500-6.500-1.800 8-1.800C11-1.800 13-.4 13 .4 13 1.600 11 2 8 2L-9 2C-11 2-13 .6-13-1zM-2 .8 3.500.8-3 5-5.500 5z");      // from the side, flying right
  const SCALE = { jet: 1, heavy: 1.32, prop: .74, heli: .9 };
  const shapeOf = a => a.category === "A7" ? "heli" : a.category === "A5" || a.category === "A4" ? "heavy" : a.category === "A1" && !(a.gs > 260) ? "prop" : "jet";

  let AIRPORTS = [];

  /* ---------- flying ------------------------------------------------------- */
  const S = { city: null, planes: new Map(), off: new Set((store.get("tb.planes.off") || "").split("\n").filter(Boolean)), sel: null, spot: null, airport: null, follow: false, focus: "", big: 1, text: 0, side: 0, sideOn: false, journey: null,
              events: [], rings: [], wide: false, newsAt: 0,
              replay: false, simAt: 0, simWall: 0, rate: 30, token: 0, okAt: 0, fault: "", count: null, counts: {}, startedAt: 0, slow: store.get("tb.planes.slow") === "1" };
  const now = () => S.replay ? Math.min(S.simAt + (performance.now() - S.simWall) * S.rate, Date.now()) : Date.now();

  /* Where a fix has got to after ms. A turn seen between the last two fixes is
     carried on at half its rate and dies away over 15 s: planes mostly roll out. */
  function ahead(f, ms) {
    const s = Math.max(0, ms) / 1000, v = f.gs / 3600, w = f.turn || 0;
    if (!(f.gs > 3)) return { lat: f.lat, lon: f.lon, trk: f.trk };
    const bent = w * 15 * (1 - Math.exp(-s / 15)), half = f.trk + w * 15 * (1 - 15 * (1 - Math.exp(-s / 15)) / Math.max(s, .01));   // average heading so far
    let d = v * s;
    if (f.down != null && s > f.down) { const roll = Math.min(s - f.down, f.gs / 2.4); d = v * f.down + (f.gs * roll - 1.2 * roll * roll) / 3600; }      // on the runway, braking at 2.4 kt a second
    return { lat: f.lat + d * Math.cos(half * RAD) / 60, lon: f.lon + d * Math.sin(half * RAD) / 60 / Math.cos(f.lat * RAD), trk: f.trk + bent };
  }
  const gapNm = (a, b) => Math.hypot((a.lat - b.lat) * 60, (a.lon - b.lon) * 60 * Math.cos(a.lat * RAD));
  /* The proxy answers with its last good list when its source is down, so a pause
     looks like every plane standing still. One plane going quiet has probably
     landed or left and is let go; all of them at once is the feed, and they are
     flown on for up to four minutes, with the screen saying so. */
  const paused = () => !!S.newsAt && Date.now() - S.newsAt > 60000;
  const patience = p => 30000 + COAST_MS + (paused() && !(p.fix.vr < -250 && p.fix.alt < 6000) ? PAUSE_MS : 0);
  function predict(p, t) {
    const age = t - p.fix.at, q = ahead(p.fix, Math.min(age, p.fix.ground ? 8000 : patience(p)));
    q.alt = p.fix.ground ? 0 : Math.max(p.fix.floor || 0, p.fix.alt + clamp(p.fix.vr, -4000, 4000) * Math.min(age, 30000) / 60000);
    if (p.err) {
      const k = (t - p.err.at) / p.err.ms;
      if (k >= 1) p.err = null;
      else { const left = 1 - k * k * (3 - 2 * k); q.lat += p.err.lat * left; q.lon += p.err.lon * left; q.alt += p.err.alt * left; }
    }
    return q;
  }
  function takeFix(p, f, t) {
    const old = p.fix;
    if (old && f.gs > 60 && f.at > old.at) f.turn = clamp(turn(old.trk, f.trk) / ((f.at - old.at) / 1000), -3, 3) * .5;
    if (Math.abs(f.turn || 0) < .08) f.turn = 0;
    /* Low, slow and sinking beside an airport: it is about to touch down. Without
       this it would sail off the far end of the runway until the next fix. */
    const near = !f.ground && f.gs > 60 && f.gs < 200 && f.vr < -250 && AIRPORTS.find(a => nmLL(f, a) < 6 && f.alt - a.elev < 1800);
    if (near) { f.floor = near.elev; f.down = Math.max(0, (f.alt - near.elev) / -f.vr * 60); }
    p.err = null; p.fix = f;
    if (!p.shown) return;
    const goal = predict(p, t), gap = gapNm(goal, p.shown), v = Math.max(f.gs, 8) / 3600;
    /* Long enough that closing the gap costs under two thirds of the plane's own
       speed at its steepest (1.5x the average for this curve). */
    const ms = Math.max(4000, 1500 * gap / (.65 * v));
    if (ms > 32000) { p.born = t; p.trail = []; p.shown = null; return; }                 // lost for a while: begin again there
    p.err = { lat: p.shown.lat - goal.lat, lon: p.shown.lon - goal.lon, alt: p.shown.alt - goal.alt, at: t, ms };
  }

  /* ---------- the feed ------------------------------------------------------ */
  const base = () => (store.get("tb.adsbUrl") || (window.TB_CONFIG || {}).adsbUrl || "").trim().replace(/\/+$/, "");
  const seenAt = new Map();                    // hex -> "lat,lon" of the last answer, to tell a new fix from a repeated one
  let asking = false, waitUntil = 0, fails = 0, radius = RADIUS_NM;
  async function poll(force) {
    if (asking || document.hidden || !S.city || (!force && Date.now() < waitUntil)) return;
    const token = S.token, c = S.city, url = base();
    if (!url) { S.fault = "No aircraft feed is set up. Add one in Settings on any board."; paintPanel(); return; }
    asking = true;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(url + "/v2/point/" + c.lat + "/" + c.lon + "/" + radius, { cache: "no-store", signal: ctl.signal });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json(); if (token !== S.token) return;
      if (!Array.isArray(j.ac) || (j.ok === false)) throw new Error(j.error || "not an aircraft list");
      if (!j.ac.length && radius > 40) { radius = 40; setTimeout(() => poll(true), 1500); return; }      // a wide search has come back empty when a narrow one did not
      absorb(j.ac, (j.ageSec || 0) * 1000); S.okAt = Date.now(); S.fault = ""; credit(j.source); fails = 0; waitUntil = 0;
    } catch (e) {
      if (token !== S.token) return;
      S.fault = String(e.message || e); fails++; waitUntil = Date.now() + Math.min(30000, 10000 * Math.pow(2, fails));
    } finally { clearTimeout(timer); asking = false; if (token !== S.token) setTimeout(() => poll(true), 1200); else { if (S.okAt) $("#status").hidden = true; paintPanel(); } }
  }
  /* config.js credits the source it was set up with. The answer itself says who
     it came from, and that is who gets the credit. */
  function credit(src) { const el = document.getElementById("tbAdsbCredit"), m = /adsb\.(fi|lol)/.exec(src || ""); if (el && m) el.textContent = "Aircraft data " + (m[1] === "fi" ? "adsb.fi" : "adsb.lol (ODbL)"); }
  function absorb(list, age) {
    const t = Date.now(), fresh = [];
    list.forEach(a => {
      if (!a.hex || typeof a.lat !== "number" || typeof a.lon !== "number") return;
      const where = a.lat + "," + a.lon, p = S.planes.get(a.hex); if (p) p.listed = t;
      if (p && seenAt.get(a.hex) === where) return;                                         // the proxy's cached answer again
      seenAt.set(a.hex, where); fresh.push(a);
    });
    /* Another screen may have made the proxy fetch this answer up to 30 s ago, and
       it does not say. The planes do: if most of them sit the same number of
       seconds behind where they should be, that is how old the answer is. */
    const lags = [];
    fresh.forEach(a => {
      const p = S.planes.get(a.hex); if (!p || !(a.gs > 150) || Math.abs(turn(p.fix.trk, a.track)) > 6) return;
      const q = ahead(p.fix, t - p.fix.at), r = a.track * RAD, dn = (q.lat - a.lat) * 60, de = (q.lon - a.lon) * 60 * Math.cos(a.lat * RAD);
      lags.push((dn * Math.cos(r) + de * Math.sin(r)) / (a.gs / 3600) - (a.seen_pos || 0));
    });
    if (lags.length >= 5) { lags.sort((x, y) => x - y); age = Math.max(age, clamp(lags[lags.length >> 1], 0, 30) * 1000); }        // a stale answer states its own age: do not count it twice
    if (fresh.length) S.newsAt = t;
    const first = !S.okAt;
    fresh.forEach(a => {
      const cs = (a.flight || "").trim().toUpperCase(), ground = a.alt_baro === "ground", trk = typeof a.track === "number" ? a.track : typeof a.true_heading === "number" ? a.true_heading : 0;
      const f = { lat: a.lat, lon: a.lon, gs: +a.gs || 0, trk, alt: typeof a.alt_baro === "number" ? a.alt_baro : typeof a.alt_geom === "number" ? a.alt_geom : 0, vr: +a.baro_rate || +a.geom_rate || 0, ground, at: t - age - Math.min(60, a.seen_pos || 0) * 1000 };
      let p = S.planes.get(a.hex);
      if (!p) { p = { hex: a.hex, trail: [], hist: [], hdg: trk, born: t, listed: t, seed: parseInt(a.hex.replace(/\W/g, ""), 16) % 1000 }; S.planes.set(a.hex, p); }
      p.cs = cs || a.r || a.hex.toUpperCase(); p.reg = a.r || ""; p.type = a.t || ""; p.kit = TBAircraft.about(a); p.desc = p.kit.name;
      p.shape = shapeOf(a); p.team = teamOf(a, cs); const old = p.fix; takeFix(p, f, t); tookOff(p, old, first);
    });
    if (fresh.length) reach(list);
    if (!S.replay) step(performance.now());                                    // place them before counting them, or the first count reads 0
    refresh();
  }
  /* Overnight a city can be down to two or three planes. Then look twice as far
     out, and show it zoomed out to match, instead of an empty map. */
  function reach(list) {
    const near = list.filter(a => a.alt_baro !== "ground" && nmLL(a, S.city) < RADIUS_NM).length, was = S.wide;
    S.wide = near < (S.wide ? 18 : 12); if (S.wide === was) return;
    radius = S.wide ? WIDE_NM : RADIUS_NM; if (S.wide) setTimeout(() => poll(true), 1500); if (S.onReach) S.onReach();
  }
  const airportBy = (f, d) => { const a = AIRPORTS.map(x => [nmLL(f, x), x]).sort((x, y) => x[0] - y[0])[0]; return a && a[0] < d ? a[1] : null; };
  /* Something happened: kept for the list in ambient mode, and rung on the map. */
  function say(kind, p, ap) {
    if (!ap || p["said" + kind] || S.events.some(e => e.kind === kind && e.p.hex === p.hex && Date.now() - e.t < 900000)) return; p["said" + kind] = true;
    S.events.unshift({ t: Date.now(), kind, p, ap }); S.events.length = Math.min(S.events.length, 40);
    S.tally = S.tally || { on: 0, off: 0 }; S.tally[kind]++; S.rings.push({ at: Date.now(), kind, lat: ap.lat, lon: ap.lon, color: p.team.fill });
  }
  /* Where the other end of an event is, once the route is known and agrees with it. */
  function eventCity(e) {
    if (e.city) return e.city; const r = routes.get(e.p.cs); if (!r || !r.o) return "";
    const here = x => nmLL(x, e.ap) < 15, far = here(r.o) && !here(r.d) ? r.d : here(r.d) && !here(r.o) ? r.o : null;
    return far ? (e.city = far.city) : "";
  }
  /* Seen low and climbing beside a runway: that is where it came from, however
     near it passes to the next airport afterwards. */
  function tookOff(p, old, first) {
    const f = p.fix, a = airportBy(f, 5), low = a && (f.ground || f.alt - a.elev < 3500); if (!low) { if (!f.ground) p.high = true; return; }
    if (f.ground) { p.from = a; p.high = false; if (old && !old.ground && old.gs > 60) say("on", p, a); p.saidoff = false; return; }
    if (f.vr < 400) return;
    p.from = a; if (!first && !p.high && p.shape !== "heli") { p.saidon = false; say("off", p, a); }
  }
  function sample() {                                                       // history for the replay
    const t = Date.now();
    S.planes.forEach(p => {
      if (!p.shown || p.fix.ground) return;
      p.hist.push([t, p.shown.lat, p.shown.lon, p.hdg, p.shown.alt]);
      while (p.hist.length && p.hist[0][0] < t - HISTORY_MS) p.hist.shift();
    });
    S.past = (S.past || []).filter(p => p.hist[p.hist.length - 1][0] > t - HISTORY_MS);
  }

  /* ---------- routes (adsbdb), only for a plane somebody is looking at ------- */
  const routes = new Map(); let routesRest = 0;
  try { const k = JSON.parse(store.get("tb.planes.routes") || "{}"); Object.keys(k).forEach(c => { if (Date.now() - k[c].t < 86400000) routes.set(c, k[c]); }); } catch (_) {}
  const keepRoutes = () => { const o = {}; [...routes].filter(x => x[1].o).slice(-250).forEach(x => { o[x[0]] = x[1]; }); store.set("tb.planes.routes", JSON.stringify(o)); };
  function nextRoute() {
    if (!S.text || document.hidden || Date.now() < routesRest) return;
    const want = p => p && p.shown && !p.fix.ground && !routes.has(p.cs) && /^[A-Z]{3}\d/.test(p.cs);
    askRoute([S.sel, ...S.events.slice(0, 5).map(e => e.p)].find(want) || drawn.map(x => x.p).find(want) || [...S.planes.values()].find(want));
  }
  const routeNow = p => { const t = Date.now(); if (!p.rt || t - p.rt.t > 4000) p.rt = { t, r: routeOf(p) }; return p.rt.r; };
  const nmLL = (a, b) => { const s = Math.sin((b.lat - a.lat) * RAD / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin((b.lon - a.lon) * RAD / 2) ** 2; return 6880 * Math.asin(Math.min(1, Math.sqrt(s))); };
  const bearing = (a, b) => (Math.atan2(Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD), Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD)) / RAD + 360) % 360;
  /* The lookup is by callsign, and airlines reuse those for other legs and for
     the way back. night.html's two checks: could this plane be on that route from
     here, and which end is it pointed at. A wrong city is worse than none. */
  function routeOf(p) {
    const r = routes.get(p.cs); if (!r || !r.o || !p.shown) return null;
    if (r.sure && Date.now() - r.t < 7200000) return r;                            // from the timetable, matched to this plane
    const leg = nmLL(r.o, r.d), a = nmLL(p.shown, r.o), b = nmLL(p.shown, r.d);
    if (a + b > leg * 1.12 + 40) return null;
    if (p.shown.alt < 10000 && Math.min(a, b) > 60) return null;
    const offD = Math.abs(turn(p.fix.trk, bearing(p.shown, r.d))), offO = Math.abs(turn(p.fix.trk, bearing(p.shown, r.o)));
    const near = Math.min(a, b) < 40 && p.shown.alt < 15000 && Math.abs(p.fix.vr) > 300;       // close in, climb or descent says it better than heading
    const back = near ? (p.fix.vr < 0) === (a < b) : offO < offD - 30;
    return back ? { o: r.d, d: r.o } : r;
  }
  async function askRoute(p) {
    if (!p || routes.has(p.cs) || !/^[A-Z]{3}\d/.test(p.cs)) return;
    routes.set(p.cs, {});
    try {
      const r = await fetch("https://api.adsbdb.com/v0/callsign/" + encodeURIComponent(p.cs)), j = await r.json().catch(() => ({})), f = j.response && j.response.flightroute;
      if (r.status === 429 || r.status >= 500) { routesRest = Date.now() + 300000; routes.delete(p.cs); return; }
      const end = e => ({ city: e.municipality || e.name, code: e.iata_code || e.icao_code, lat: e.latitude, lon: e.longitude });
      if (!(routes.get(p.cs) || {}).sure && f && f.origin && f.destination && typeof f.origin.latitude === "number" && typeof f.destination.latitude === "number") { routes.set(p.cs, { o: end(f.origin), d: end(f.destination), t: Date.now() }); p.rt = null; keepRoutes(); }
      paintCard();
    } catch (_) { setTimeout(() => routes.delete(p.cs), 60000); }
  }

  /* ---------- timetable (AeroDataBox, through flight-status-worker.js) ---------
     The Worker answers from whole airport boards it keeps, so tapping is free. It
     needs to know whose board to read: the ends of the route, or the airports
     nearby when the route is not known. Never asked in ambient mode. */
  const times = new Map(); store.set("tb.flightTimes.code", "");
  const boardsFor = p => { const r = routeOf(p), of = c => AIRPORTS.find(a => c && (a.iata === c || a.icao === c)), ends = r ? [of(r.d.code), of(r.o.code)] : [];
    const near = !r || p.shown.alt < 20000 ? AIRPORTS.map(a => [nmLL(p.shown, a), a]).filter(x => x[0] < (r ? 60 : 200)).sort((x, y) => x[0] - y[0]).slice(0, r ? 3 : 12).map(x => x[1]) : [];          // the route on file can be wrong
    return [...new Set([...ends, ...near].filter(Boolean).map(a => a.icao))].join(); };
  async function askTimes(p) {
    const at = String((window.TB_CONFIG || {}).flightStatusUrl || "").replace(/\/+$/, ""), t = Date.now(), had = times.get(p.cs + p.hex);
    if (!at || S.text || S.replay || !/^[A-Z]{3}\d/.test(p.cs) || had && t - had.t < 1800000) return;
    if (!(routes.get(p.cs) || {}).o && t - (p.tapAt || 0) < 3000) return;          // give the route a moment to arrive
    const k = p.cs + p.hex, old = had && had.f; times.set(k, { t, f: old });
    try {
      const r = await fetch(at + "/flight?cs=" + encodeURIComponent(p.cs) + "&reg=" + encodeURIComponent(p.reg) + "&hex=" + (/^[0-9a-f]{6}$/i.test(p.hex) ? p.hex : "") + "&air=" + (p.fix.ground ? 0 : 1) + "&ap=" + boardsFor(p)), j = await r.json();
      if (!r.ok || !j.ok) { times.set(k, { t: Date.now() - 1800000 + (j.error === "busy" ? 8000 : 60000), f: old, at: had && had.at }); return; }          // ask again for this plane soon; others need not wait
      const f = j.flight, end = e => ({ city: e.city, code: e.code, lat: e.lat, lon: e.lon });
      if (f) [f.from, f.to].forEach(e => { const a = typeof e.lat !== "number" && AIRPORTS.find(x => x.iata === e.code); if (a) { e.lat = a.lat; e.lon = a.lon; } });          // a board leaves out where its own airport is
      if (f && f.from.scheduled && f.to.scheduled && f.to.scheduled - f.from.scheduled < 600000) [f.from, f.to].forEach(e => { e.scheduled = e.late = null; if (!e.live) e.time = null; });          // due in before it is due out: the plan is wrong, so nothing can be "late" against it
      times.set(k, { t, f, at: j.at || t });
      if (f && !f.diverted && [f.from, f.to].every(e => e.city && typeof e.lat === "number" && typeof e.lon === "number")) { routes.set(p.cs, { o: end(f.from), d: end(f.to), t, sure: true }); p.rt = null; }        // matched to this very plane, so it beats the callsign lookup
      if (S.sel === p) paintCard();
    } catch (_) { times.set(k, { t: Date.now() - 1800000 + 15000, f: old, at: had && had.at }); }
  }
  const timesOf = p => { const x = times.get(p.cs + p.hex); return x && Date.now() - x.t < 2100000 ? x.f : null; };
  /* A board can be hours old, but where the plane is now is not: in the air and
     past the climb, the distance left gives a better arrival. 12 minutes covers
     the approach and the taxi in. Marked "about", to the nearest 5 minutes. */
  function dueNow(p, f, eta) {
    const x = times.get(p.cs + p.hex), e = f && f.to; if (!e || !e.scheduled || !eta || eta > 1200 || p.fix.ground || f.diverted || p.shown.alt < 18000 || e.live && Date.now() - x.at < 1500000) return f;
    const time = Math.round((Date.now() + (eta + 12) * 60000) / 300000) * 300000, late = Math.round((time - e.scheduled) / 60000); if (Math.abs(late) > 360) return f;
    return { ...f, to: { ...e, time, late, live: true, done: false, guess: true } };
  }
  /* How long the trip takes. Both ends must be the same kind of time (real with
     real, planned with planned), and possible for the distance, or none is shown. */
  function tripMins(f) {
    const a = f.from, b = f.to, nm = [a, b].every(e => typeof e.lat === "number" && typeof e.lon === "number") ? nmLL(a, b) : 0;
    const ok = (x, y) => { const n = x && y ? Math.round((y - x) / 60000) : 0; return n >= Math.max(15, nm / 9.3) && n <= (nm ? nm / 4 + 180 : 1200) ? n : null; };
    return f.diverted ? null : (a.live === b.live || a.live && !b.scheduled ? ok(a.time, b.time) : null) || ok(a.scheduled, b.scheduled);
  }
  function timesHTML(f) {
    if (!f || !f.from.time && !f.to.time) return "";
    const at = (e, t) => { try { return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: e.tz || S.city.tz }); } catch (_) { return ""; } };
    const how = n => n == null ? "" : n > 5 ? (n >= 60 ? spell(n) : n + " min") + " late" : n < -5 ? (n <= -60 ? spell(-n) : -n + " min") + " early" : "On time";
    const mins = tripMins(f), said = (e, did, will, plan) => (!e.live ? plan : e.done ? did : e.guess ? "Due about" : will) + (e.code ? " " + esc(e.code) : "");
    const side = (e, did, will, plan) => { if (!e.time) return ""; const moved = e.scheduled && (e.guess ? Math.abs(e.late) > 5 : at(e, e.scheduled) !== at(e, e.time)), spot = [e.terminal && "Terminal " + e.terminal, e.gate && "Gate " + e.gate].filter(Boolean).join(", ");
      return "<li>" + (mins ? "" : "<span>" + said(e, did, will, plan) + "</span>") + "<b>" + esc(at(e, e.time)) + (moved ? " <s>" + esc(at(e, e.scheduled)) + "</s>" : "") + "</b>" + (e.late == null ? "" : '<em class="' + (e.late > 15 ? "bad" : e.late > 5 ? "warn" : "good") + '">' + how(e.late) + "</em>") + (spot ? "<span>" + esc(spot) + "</span>" : "") + "</li>"; };
    return (f.diverted ? '<p class="pl-delay major"><b>Diverted.</b> This flight is going to a different airport.</p>' : "") + (mins ? '<p class="pl-leg"><span>' + said(f.from, "Left", "Leaves", "Scheduled from") + '</span><i title="Time between takeoff and landing">' + (f.to.guess ? "about " : "") + (mins >= 60 ? Math.floor(mins / 60) + "h " : "") + mins % 60 + "m</i><span>" + said(f.to, "Arrived", "Due", "Scheduled into") + "</span></p>" : "") + '<ol class="pl-cells' + (mins ? " pl-ends" : "") + '">' + side(f.from, "Left", "Leaves", "Scheduled from") + side(f.to, "Arrived", "Due", "Scheduled into") + '</ol><p class="pl-by">Local times' + (f.bags && f.to.done ? ", bags at " + esc(f.bags) : "") + (f.to.guess ? ", arrival estimated from where the plane is now" : "") + ". Flight times from " + '<a href="https://aerodatabox.com/" target="_blank" rel="noopener">AeroDataBox</a>.</p>';
  }

  /* A photo of this very aircraft, as Sky shows. The credit is a condition of use. */
  const photos = new Map();
  async function photo(p) {
    if (photos.has(p.hex)) return photos.get(p.hex); let out = null;
    try {
      const r = await fetch("https://api.planespotters.net/pub/photos/hex/" + encodeURIComponent(p.hex)), j = await r.json();
      const best = (j.photos || []).sort((a, b) => (+b.id || 0) - (+a.id || 0))[0], src = best && (best.thumbnail_large || best.thumbnail || {}).src;
      if (/^https:/.test(src || "")) out = { src, by: best.photographer || "", link: /^https:/.test(best.link || "") ? best.link : "https://www.planespotters.net/" };
    } catch (_) {}
    if (photos.size > 60) photos.clear(); photos.set(p.hex, out); return out;
  }

  /* ---------- airport delays (FAA), US airports only --------------------------- */
  let faa = {}, faaAt = 0;
  async function askFaa(first) {
    if (document.hidden && !first || Date.now() - faaAt < 180000) return; faaAt = Date.now();
    try { const j = await json("faa-delays.json?t=" + Math.floor(Date.now() / 120000)); const ok = j.ok && TBFaa.fresh(j); faa = ok ? TBFaa.clean(j.airports) : {}; if (!ok) faaAt = 0; paintDelays(); paintCard(); } catch (_) { faaAt = 0; }              // missed: ask again in 30 s, not 3 min
  }
  const delaysAt = code => faa[String(code || "").toUpperCase()] || [];
  const delayHTML = (code, name) => delaysAt(code).slice(0, 2).map(e => '<p class="pl-delay' + (e.severity === "major" ? " major" : "") + '"><b>' + esc(name || code) + "</b> " + esc(e.text) + "</p>").join("");
  function paintDelays() {                                                       // late airports are amber on the map
    const late = Object.keys(faa); try { if (map && !map.lite && map.getLayer("airports")) map.setPaintProperty("airports", "text-color", late.length ? ["match", ["get", "code"], late, C.late, C.code] : C.code); } catch (_) {}
  }

  /* ---------- airports -------------------------------------------------------- */
  const nearby = () => AIRPORTS.filter(a => S.city && nmLL(a, S.city) < 60);
  /* Which planes look bound for this airport, and which have just left it:
     low, close, pointed at or away from it, and descending or climbing. */
  function traffic(ap) {
    const inn = [], out = [], t = Date.now();
    S.planes.forEach(p => {
      if (!p.shown || p.fix.ground || p.fix.gs < 60 || p.gone || t - p.fix.at > 90000) return;
      const d = nmLL(p.shown, ap), agl = p.shown.alt - ap.elev, off = Math.abs(turn(p.fix.trk, bearing(p.shown, ap)));
      if (d < 35 && agl < 12000 && off < 40 && (p.fix.vr < -200 || agl < 3500 && p.fix.vr < 300)) inn.push({ p, d, min: d / p.fix.gs * 60 });
      else if (p.fix.vr > 300 && (p.from ? p.from === ap && d < 40 : d < 18 && off > 90 && agl > 120 * d && agl < 1100 * d + 2500)) out.push({ p, d });
    });
    // Closest airport wins, so a Newark arrival is not also counted at LaGuardia.
    const closest = (x, ahead) => nearby().every(o => o === ap || nmLL(x.p.shown, o) > x.d - .1 || ahead && Math.abs(turn(x.p.fix.trk, bearing(x.p.shown, o))) > 60);
    return { in: inn.filter(x => closest(x, true)).sort((a, b) => a.d - b.d), out: out.filter(x => x.p.from || closest(x)).sort((a, b) => a.d - b.d) };
  }

  /* ---------- the map ----------------------------------------------------- */
  let map = null, canvas, ctx, drawn = [], lastDraw = 0, lastStep = 0, moving = false;
  const json = path => fetch(path, { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  const dpr = () => Math.min(S.slow ? 1 : 2, devicePixelRatio || 1);
  function size() { const c = map.getContainer(), k = dpr(); canvas.width = Math.round(c.clientWidth * k); canvas.height = Math.round(c.clientHeight * k); canvas.style.width = c.clientWidth + "px"; canvas.style.height = c.clientHeight + "px"; }
  function wire() {
    canvas = document.createElement("canvas"); canvas.className = "plane-canvas"; map.getCanvasContainer().appendChild(canvas); ctx = canvas.getContext("2d");
    size(); map.on("resize", size);
    map.on("movestart", e => { if (e.originalEvent || !S.follow) moving = true; }); map.on("moveend", () => { moving = false; });
    map.on("dragstart", () => { S.held = true; if (S.follow) setFollow(false); }); map.on("zoomstart", e => { if (e && e.originalEvent) S.held = true; });
    map.on("click", e => { const p = planeAt(e.point), a = p ? null : airportAt(e.point); pick(p, a); });
    map.on("mousemove", e => { map.getCanvas().style.cursor = planeAt(e.point) || airportAt(e.point) ? "pointer" : ""; });
    moving = false;
  }
  /* Ambient mode counts the planes out loud, so most of those it counts must be on
     the screen and clear of the caption: back away until they are. */
  function backOff(c, z0) {
    if (!S.text) return z0 - (S.wide ? .9 : 0);
    const list = [...S.planes.values()].filter(p => !p.fix.ground && p.shown && !p.gone), need = Math.min(16, Math.ceil(list.length * .7)), W = innerWidth, H = innerHeight; let z = z0;
    for (; z > z0 - 2; z -= .2) {
      const k = 512 * Math.pow(2, z) / 360, m = middle(c, z), n = list.filter(p => { const x = (p.shown.lon - m[0]) * k, y = (m[1] - p.shown.lat) * k / Math.cos(m[1] * RAD); return Math.abs(x) < W * .47 && Math.abs(y) < H * .45 && !(x < -W * .05 && y > H * .2); }).length;
      if (n >= need) break;
    }
    return z;
  }
  const home = (c, o) => { const z = backOff(c, zoomFor(c.zoom)); return Object.assign({ center: middle(c, z), zoom: z, bearing: 0, pitch: 0 }, o); };
  const zoomFor = z => z - (Math.min(innerWidth, innerHeight * 1.4) < 700 ? .9 : 0);
  /* The city goes in the middle of what the panel leaves free, not of the screen. */
  function middle(c, z) {
    const el = $(".pl-panel"), w = el && innerWidth > 760 && !document.body.classList.contains("showing") ? el.offsetWidth + 14 : 0;
    return [c.lon - w / 2 * 360 / (512 * Math.pow(2, z)), c.lat];
  }
  async function makeMap(at, z) {
    if (wanted !== "radar") {
      try { await streetMap(at, z); wire(); map.on("render", () => { if (moving || S.follow) draw(performance.now()); }); return; }        // in the map's own frame, so planes do not swim over it
      catch (e) { console.warn("Street map unavailable, using the radar.", e); try { if (map) map.remove(); } catch (_) {} map = null; $("#map").innerHTML = ""; }
    }
    map = new TBPlaneRadar($("#map"), { center: at, zoom: z }); wire();
  }
  let drawnDay = null;
  async function streetMap(center, zoom) {
    /* Only time spent on screen counts. In a background tab the map cannot draw,
       so a plain timer would run out there and leave the radar up for no reason. */
    const limit = (p, ms, what) => {
      let done = false; const end = () => { done = true; }; p.then(end, end);
      return Promise.race([p, new Promise((_, no) => { let spent = 0, last = performance.now(); requestAnimationFrame(function f(t) { if (done) return; spent += clamp(t - last, 0, 250); last = t; spent > ms ? no(new Error(what)) : requestAnimationFrame(f); }); })]);
    };
    const day = drawnDay = light(); C = INKS[day ? "light" : "dark"];
    const [gl, style] = await limit(Promise.all([import(new URL("vendor/maplibre/maplibre-gl.mjs", document.baseURI).href), json("map-data/streets-" + (day ? "light" : "dark") + ".json")]), 25000, "map code did not load");
    /* From the air the coastline is the landmark and road numbers are clutter. */
    style.layers = style.layers.filter(l => !/^highway[_-](name|shield)|^road_(oneway|one_way|shield)|^poi_|^airport$|^building/.test(l.id));
    if (!day) style.layers.forEach(l => { if (l.id === "water") l.paint["fill-color"] = "#13233a"; else if (l.id === "background") l.paint["background-color"] = "#0b0f16"; else if (l.id === "waterway") l.paint["line-color"] = "#13233a"; });
    gl.setWorkerUrl(new URL("vendor/maplibre/maplibre-gl-worker.mjs", document.baseURI).href);
    map = new gl.Map({ container: "map", style, center, zoom, minZoom: 2, maxZoom: 17, maxPitch: 65, attributionControl: false, fadeDuration: 0 });
    const m = map; let failed = null;
    let wet = 0; m.on("error", e => { const t = String(e.error && e.error.message || ""); if (/^rain/.test(e.sourceId || "") && ++wet > 6) { wet = 0; if (map === m) setTimeout(rainFailed, 0); return; } if (/webgl|worker/i.test(t)) failed = t; });
    m.on("webglcontextlost", () => { setTimeout(() => { if (map === m && m.painter && m.painter.context && m.painter.context.gl.isContextLost()) useLook("radar", true); }, 8000); });
    m.addControl(new gl.NavigationControl({ visualizePitch: true }), "top-right"); m.addControl(new gl.AttributionControl({ compact: true }), "bottom-right");
    await limit(new Promise((ok, no) => { if (m.isStyleLoaded()) ok(); else m.once("style.load", ok); const t = setInterval(() => { if (failed) { clearInterval(t); no(new Error(failed)); } }, 300); m.once("style.load", () => clearInterval(t)); m.once("remove", () => clearInterval(t)); }), 20000, "map style did not load");
  }
  /* One map is built at a time: choosing a look while the first map is still
     loading waits for it instead of tearing it down half made. */
  /* Rain, from RainViewer: the last hour played through, then held on the newest
     picture. Large tiles, only to
     zoom 6 (the detail there is), and few steps: it allows so many requests a minute. */
  const RAIN = 4; let rainAt = 0, rainStep = 0, rainOn = store.get("tb.planes.rain") !== "off";
  async function rain(again) {
    const m = map; if (!m || m.lite || !canvas) return;
    const drop = () => { for (let i = 0; i < RAIN; i++) { if (m.getLayer("rain" + i)) m.removeLayer("rain" + i); if (m.getSource("rain" + i)) m.removeSource("rain" + i); } };
    if (!rainOn) { drop(); return; } if (!again && m.getLayer("rain0")) return;
    try {
      const j = await (await fetch("https://api.rainviewer.com/public/weather-maps.json")).json(), past = j.radar.past.slice(-RAIN); if (map !== m || !rainOn) return;
      drop(); rainAt = Date.now(); const before = (m.getStyle().layers.find(l => /^place_|^label_|^runways/.test(l.id)) || {}).id;
      past.forEach((f, i) => {
        if ((S.slow || still.matches) && i < past.length - 1) return;
        m.addSource("rain" + i, { type: "raster", tiles: [j.host + f.path + "/512/{z}/{x}/{y}/2/1_1.png"], tileSize: 512, maxzoom: 6, attribution: '<a href="https://www.rainviewer.com/">RainViewer</a>' });
        m.addLayer({ id: "rain" + i, type: "raster", source: "rain" + i, paint: { "raster-opacity": i === past.length - 1 ? .3 : 0, "raster-opacity-transition": { duration: 350 }, "raster-fade-duration": 0 } }, before);
      });
    } catch (_) {}
  }
  /* Refused or unreachable: take it off and leave it alone for ten minutes. */
  function rainFailed() { rainAt = Date.now(); for (let i = 0; i < RAIN; i++) { if (map.getLayer("rain" + i)) map.removeLayer("rain" + i); if (map.getSource("rain" + i)) map.removeSource("rain" + i); } }
  function rainTick() {
    if (!map || map.lite || !rainOn || document.hidden) return; if (Date.now() - rainAt > 600000) { rainAt = Date.now(); rain(true); return; }
    if (S.slow || still.matches || !map.getLayer("rain0")) return;
    rainStep = (rainStep + 1) % (RAIN + 14); const show = Math.min(rainStep, RAIN - 1);                       // ten seconds on the newest between loops
    for (let i = 0; i < RAIN; i++) if (map.getLayer("rain" + i)) map.setPaintProperty("rain" + i, "raster-opacity", i === show ? .3 : 0);
  }
  /* For reading across a room: fewer place names, and those larger. */
  let plain = null;
  const scaled = (v, k) => typeof v === "number" ? v * k : Array.isArray(v) ? (v[0] === "interpolate" ? v.map((x, i) => i > 3 && i % 2 === 0 ? scaled(x, k) : x) : v[0] === "step" ? v.map((x, i) => i > 1 && i % 2 === 0 ? scaled(x, k) : x) : v) : v && v.stops ? Object.assign({}, v, { stops: v.stops.map(q => [q[0], scaled(q[1], k)]) }) : v;
  function names() {
    if (!map || map.lite || !canvas) return; const k = S.text ? S.text / 15 : 1;
    if (!plain) { if (!S.text && !S.solo) return; plain = {}; map.getStyle().layers.forEach(l => { if (/^place_|^label_|^airports$|^water_name/.test(l.id)) plain[l.id] = (l.layout || {})["text-size"] || 16; }); }
    Object.keys(plain).forEach(id => {
      if (!map.getLayer(id)) return; const minor = /^(place|label)_(other|suburb|village|town)$/.test(id);
      map.setLayoutProperty(id, "visibility", S.text && minor || id === "airports" && (S.journey || S.solo) ? "none" : "visible"); if (!minor) map.setLayoutProperty(id, "text-size", scaled(plain[id], id === "airports" && S.text ? k * 1.1 : k));
    });
  }
  function tuck() { const a = document.querySelector("#map .maplibregl-ctrl-attrib.maplibregl-compact-show"); if (a && S.text && innerWidth < 700) { a.classList.remove("maplibregl-compact-show"); a.removeAttribute("open"); } }     // small screens: the map credit folds to its (i) after a while
  function dress() { setTimeout(tuck, 8000); plain = null; layAirports(); rain(); names(); paintDelays(); }
  let building = Promise.resolve();
  const inTurn = job => (building = building.then(job, job));
  function useLook(look, forNow) {                                              // forNow: this device is struggling, which is not a preference
    if (!forNow) store.set("tb.planes.look", look); wanted = look; paintLook();
    return inTurn(async () => {
      if (!map || (wanted === "radar") === !!map.lite) return;
      const c = map.getCenter(), z = map.getZoom(), far = S.far; setFollow(false);
      try { map.remove(); } catch (_) {} $("#map").innerHTML = ""; map = canvas = null; drawn = [];
      await makeMap([c.lng, c.lat], z); dress(); wanted = map.lite ? "radar" : "streets"; paintLook(); S.solo = false; if (far) wholeRoute();      // a new map: keep showing the whole route on it
    });
  }
  /* Light and dark are two different street maps, so the map is drawn again, where it was. */
  if (window.TBTheme) TBTheme.onChange(() => { C = INKS[light() ? "light" : "dark"]; inTurn(async () => {
    if (!map || map.lite || drawnDay === light()) return; const c = map.getCenter(), z = map.getZoom(), bearing = map.getBearing(), pitch = map.getPitch();
    try { map.remove(); } catch (_) {} $("#map").innerHTML = ""; map = canvas = null; drawn = [];
    await makeMap([c.lng, c.lat], z); if (!map.lite) map.jumpTo({ bearing, pitch }); dress(); S.solo = false; if (S.far) wholeRoute();
  }); });
  let wanted = new URLSearchParams(location.search).get("look") || store.get("tb.planes.look") || "streets";
  function paintLook() { document.querySelectorAll("[data-look]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.look === wanted))); }
  function layAirports() {
    if (!map || !canvas || !AIRPORTS.length) return;
    if (map.lite) { map.setAirports(AIRPORTS, S.city); return; }
    const fc = f => ({ type: "FeatureCollection", features: f });
    const L = fc(AIRPORTS.flatMap(a => a.rwy.map(r => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[r.a[1], r.a[0]], [r.b[1], r.b[0]]] } }))));
    const P = fc(AIRPORTS.map(a => ({ type: "Feature", properties: { code: a.iata, name: a.name }, geometry: { type: "Point", coordinates: [a.lon, a.lat] } })));
    if (map.getSource("runways")) return;
    map.addSource("runways", { type: "geojson", data: L }); map.addSource("airports", { type: "geojson", data: P });
    map.addLayer({ id: "runways", type: "line", source: "runways", layout: { "line-cap": "butt" }, paint: { "line-color": C.rwy, "line-width": ["interpolate", ["linear"], ["zoom"], 7, 1.4, 11, 3, 14, 9, 16, 22], "line-opacity": .85 } });
    map.addLayer({ id: "airports", type: "symbol", source: "airports", layout: { "text-field": ["get", "code"], "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 7, 11, 11, 15], "text-anchor": "top", "text-offset": [0, .9], "text-allow-overlap": true },
      paint: { "text-color": C.code, "text-halo-color": C.codeHalo, "text-halo-width": 1.6 } });
  }

  /* ---------- drawing ------------------------------------------------------ */
  const hidden = p => S.off.has(p.fix.ground ? "ground" : p.team.key);
  function step(wall) {                                                       // move everything to now
    const t = Date.now(), dt = clamp((wall - lastStep) / 1000, 0, 1); lastStep = wall; let count = 0; const counts = {};
    S.planes.forEach((p, id) => {
      const limit = patience(p), lost = t - Math.max(p.listed, p.fix.at) > limit - 30000 || t - p.fix.at > limit;
      if (lost && !p.gone) { p.gone = t; if (p.fix.down != null) say("on", p, airportBy(p.fix, 6)); } if (!lost) p.gone = 0;
      if (p.gone && t - p.gone > 3000) {
        S.planes.delete(id); seenAt.delete(id); if (p.hist.length > 1) (S.past || (S.past = [])).push(p);
        if (S.sel === p) { S.sel = null; setFollow(false); paintCard(); } return;
      }
      const was = p.shown, q = predict(p, t); p.shown = q;
      let want = q.trk;
      if (was && dt > 0 && p.fix.gs > 60) {                                     // nose along the drawn path
        const dn = q.lat - was.lat, de = (q.lon - was.lon) * Math.cos(q.lat * RAD);
        if (Math.hypot(dn, de) > 1e-7 && dt < .5) want = Math.atan2(de, dn) / RAD;
      }
      const d = turn(p.hdg, want); p.hdg += d * (1 - Math.exp(-dt / (p.fix.gs > 60 ? .9 : .4)));
      p.bank = (p.bank || 0) + (clamp(dt ? d / 14 : 0, -1, 1) - (p.bank || 0)) * (1 - Math.exp(-dt / 1.2));
      if (!p.fix.ground && (!p.trail.length || t - p.trail[p.trail.length - 1][2] > 1500)) { p.trail.push([q.lon, q.lat, t]); while (p.trail[0][2] < t - TRAIL_MS) p.trail.shift(); }
      const k = p.fix.ground ? "ground" : p.team.key; counts[k] = (counts[k] || 0) + 1;
      if (!p.fix.ground && !hidden(p)) count++;
    });
    if (!S.replay) { S.count = count; } S.counts = counts;
  }
  function replayed(t) {                                                      // everything seen at time t
    const out = [];
    const one = p => {
      const h = p.hist, n = h.length; if (n < 2 || t < h[0][0] || t > h[n - 1][0] + 500) return;
      let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (h[m][0] <= t) lo = m; else hi = m - 1; }
      const a = h[lo], b = h[Math.min(n - 1, lo + 1)], f = b[0] > a[0] ? clamp((t - a[0]) / (b[0] - a[0]), 0, 1) : 0; if (b[0] - a[0] > 90000) return;
      const trail = []; for (let i = Math.max(0, lo - 24); i <= lo; i++) if (h[i][0] > t - TRAIL_MS) trail.push([h[i][2], h[i][1], h[i][0]]);
      out.push({ p, at: { lat: a[1] + (b[1] - a[1]) * f, lon: a[2] + (b[2] - a[2]) * f, alt: a[4] + (b[4] - a[4]) * f }, hdg: a[3] + turn(a[3], b[3]) * f, trail, alpha: 1 });
    };
    S.planes.forEach(one); (S.past || []).forEach(one); return out;
  }
  function draw(wall) {
    if (!map || !canvas || !S.city) return; lastDraw = wall;
    if (map.lite) { map.tick(wall); map.paint(dpr(), wall, still.matches); }
    const t = now(), w = map.getContainer().clientWidth, h = map.getContainer().clientHeight, k = canvas.width / w, z = map.getZoom();
    const pitch = map.getPitch ? map.getPitch() : 0, turned = map.getBearing ? map.getBearing() : 0, flat = 1 - .75 * (1 - Math.cos(pitch * RAD));
    const s0 = (z < 8 ? .58 : z < 10 ? .58 + (z - 8) * .16 : z < 13 ? .9 + (z - 10) * .17 : 1.41 + Math.min(.8, (z - 13) * .25)) * S.big;
    const lift = Math.sin(pitch * RAD) * 110 * Math.max(1, S.big * .75) * clamp((z - 7.5) / 3, .25, 1.3);           // tilted, a plane rides above its own shadow
    ctx.setTransform(k, 0, 0, k, 0, 0); ctx.clearRect(0, 0, w, h); ctx.lineJoin = "round"; ctx.lineCap = "round";
    let list;
    if (S.replay) { list = replayed(t).filter(x => !S.off.has(x.p.team.key)); S.count = list.length; }
    else {
      list = []; const wallNow = Date.now();
      S.planes.forEach(p => { if (p.shown && !hidden(p) && !(p.fix.ground && z < 10.2)) list.push({ p, at: p.shown, hdg: p.hdg, trail: p.trail, ground: p.fix.ground, alpha: Math.min(1, (wallNow - p.born) / 900) * (p.gone ? Math.max(0, 1 - (wallNow - p.gone) / 3000) : 1) }); });
    }
    drawn = []; const mid = map.getCenter().lng, pt = (lon, lat) => map.project([lon + 360 * Math.round((mid - lon) / 360), lat]);      // the copy of the world on screen
    const solo = !!(S.far && S.sel && !S.replay && z < 6.5); if (solo !== !!S.solo) { S.solo = map.solo = solo; map.dirty = true; names(); }                     // a whole route, seen from afar: that plane alone
    list.forEach(x => {
      const g = pt(x.at.lon, x.at.lat); if (g.x < -90 || g.y < -90 || g.x > w + 90 || g.y > h + 160) return;
      const up = x.ground ? 0 : clamp(x.at.alt / 40000, 0, 1.1);
      x.g = g; x.x = g.x; x.y = g.y - up * lift; x.up = up; x.dim = S.focus && x.p.team.key !== S.focus; x.s = s0 * SCALE[x.p.shape] * (x.ground ? .62 : 1); x.sel = x.p === S.sel || x.p === S.spot || x.p === S.journey; if (!S.journey && !S.solo || x.sel) drawn.push(x);
    });
    drawn.sort((a, b) => (a.sel - b.sel) || (a.up - b.up));                      // higher planes pass over lower ones

    // where it has been: fades towards the tail, in four steps
    drawn.forEach(x => {
      const T = x.trail; if (x.ground || T.length < 2 || x.dim) return;
      const px = T.map(q => pt(q[0], q[1])); px.push({ x: x.g.x, y: x.g.y }); const n = px.length; ctx.strokeStyle = x.p.team.fill; ctx.lineWidth = (x.sel ? 2.6 : 1.7) * Math.max(1, S.big * .9);
      for (let b = 0; b < 4; b++) {
        const i0 = Math.floor((n - 1) * b / 4), i1 = Math.floor((n - 1) * (b + 1) / 4); if (i1 <= i0) continue;
        ctx.globalAlpha = x.alpha * (x.sel ? .35 + b * .2 : .1 + b * .16); ctx.beginPath(); ctx.moveTo(px[i0].x, px[i0].y); for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(px[i].x, px[i].y); ctx.stroke();
      }
    });
    rings(pt); if (S.journey && !S.replay) journey(pt); else if (S.sel && !S.replay) aim(pt, z, w, h, mid);

    const place = (x, X, Y, f) => { ctx.save(); ctx.translate(X, Y); ctx.scale(1, flat); ctx.rotate((x.hdg - turned) * RAD); ctx.scale(x.s * (1 - .3 * Math.abs(x.p.bank || 0)), x.s); f(); ctx.restore(); };
    ctx.fillStyle = "#04070c";                                                     // shadow on the ground, further off the higher it is
    drawn.forEach(x => { if (x.ground || x.dim) return; const o = 2 + x.up * 13 * s0; ctx.globalAlpha = C.shade * x.alpha * (1 - x.up * .35); place(x, x.g.x + (pitch > 5 ? 0 : o * .7), x.g.y + (pitch > 5 ? 0 : o), () => ctx.fill(SHAPE[x.p.shape])); });
    if (pitch > 15) { ctx.strokeStyle = C.stalk; ctx.lineWidth = 1; drawn.forEach(x => { if (x.up * lift < 12 || x.dim) return; ctx.globalAlpha = (x.sel ? .6 : .22) * x.alpha; ctx.beginPath(); ctx.moveTo(x.g.x, x.g.y); ctx.lineTo(x.x, x.y); ctx.stroke(); }); }
    drawn.forEach(x => {
      ctx.globalAlpha = x.alpha * (x.dim ? .38 : x.ground ? .75 : 1);
      place(x, x.x, x.y, () => {
        const P = SHAPE[x.p.shape]; ctx.lineWidth = 3.4 / Math.max(.8, x.s); ctx.strokeStyle = C.halo; ctx.stroke(P);
        ctx.fillStyle = x.ground ? KINDS.ground[1] : x.p.team.fill; ctx.fill(P); ctx.lineWidth = .9; ctx.strokeStyle = C.rim; ctx.stroke(P);
        if (x.p.shape === "heli" && !x.ground) { const a = still.matches ? .6 : wall / 45; ctx.lineWidth = 1.3; ctx.strokeStyle = C.blade; ctx.beginPath(); for (let i = 0; i < 2; i++) { const c = Math.cos(a + i * Math.PI / 2) * 11, s = Math.sin(a + i * Math.PI / 2) * 11; ctx.moveTo(-c, -s - 2.5); ctx.lineTo(c, s - 2.5); } ctx.stroke(); }
        else if (z > 8.6 && !x.ground && !x.dim && !still.matches) {               // the white strobes: two quick flashes a second or so apart
          const b = (wall + x.p.seed * 7) % 1400; if (b < 70 || b > 170 && b < 230) { ctx.fillStyle = "#fff"; ctx.beginPath(); const wing = x.p.shape === "prop" ? -3.2 : 3.6; ctx.arc(-12, wing, 1.9, 0, 7); ctx.arc(12, wing, 1.9, 0, 7); ctx.fill(); }
        }
      });
    });
    ctx.globalAlpha = 1;
    { const x = drawn.find(q => q.sel); if (x) { const r = 15 * x.s + 8, beat = still.matches ? 0 : wall % 2400 / 2400; ctx.strokeStyle = C.mark; ctx.lineWidth = Math.max(2, S.text * .12); ctx.beginPath(); ctx.arc(x.x, x.y, r, 0, 7); ctx.stroke(); if (beat) { ctx.globalAlpha = .5 * (1 - beat); ctx.beginPath(); ctx.arc(x.x, x.y, r + 22 * beat, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; } } }
    S.side += ((S.sideOn ? 1 : 0) - S.side) * .06; if (S.side < .004) S.side = 0;
    if (S.text) bigLabels(z, h); else labels(z);
    if (S.side) sideView(w, h, wall);
  }
  /* A take-off or a landing: rings spreading from the airport, or closing in on it. */
  function rings(pt) {
    const t = Date.now(); S.rings = S.rings.filter(q => t - q.at < 6000); if (still.matches || S.replay) return;
    S.rings.forEach(q => {
      const c = pt(q.lon, q.lat), R = Math.max(60, (S.text || 14) * 4.5); ctx.strokeStyle = q.color; ctx.lineWidth = Math.max(2, S.text * .14);
      for (let i = 0; i < 3; i++) { let f = (t - q.at) / 2600 - i * .28; if (f <= 0 || f >= 1) continue; if (q.kind === "on") f = 1 - f; ctx.globalAlpha = .85 * (1 - f); ctx.beginPath(); ctx.arc(c.x, c.y, 6 + R * f, 0, 7); ctx.stroke(); }
    }); ctx.globalAlpha = 1;
  }
  /* Points along the shortest way between two places. */
  function arc(a, b, n) {
    const D = Math.max(1e-6, nmLL(a, b) / 3440), v = c => [Math.cos(c.lat * RAD) * Math.cos(c.lon * RAD), Math.cos(c.lat * RAD) * Math.sin(c.lon * RAD), Math.sin(c.lat * RAD)], A1 = v(a), B1 = v(b), out = [];
    for (let i = 0; i <= n; i++) { const f = i / n, s1 = Math.sin((1 - f) * D) / Math.sin(D), s2 = Math.sin(f * D) / Math.sin(D), c = A1.map((q, j) => q * s1 + B1[j] * s2); out.push([Math.atan2(c[1], c[0]) / RAD, Math.atan2(c[2], Math.hypot(c[0], c[1])) / RAD]); }
    return out;
  }
  /* Both halves of a trip, airport to plane and plane to airport. Longitudes run on
     past 180 rather than jumping, so a Pacific crossing is one line. The curve is
     worked out once a second; the end at the plane moves with it every frame. */
  function way(p, q, mid) {
    const t = Date.now(), at = p.shown; let y = p.way;
    if (!y || y.o !== q.o || y.d !== q.d || t - y.t > 1000) {
      const run = pts => { for (let i = 1; i < pts.length; i++) pts[i][0] += 360 * Math.round((pts[i - 1][0] - pts[i][0]) / 360); return pts; };
      y = p.way = { t, o: q.o, d: q.d, done: run(arc(at, q.o, 96)).reverse(), togo: run(arc(at, q.d, 96)) };
    }
    const off = 360 * Math.round((mid - at.lon) / 360), move = pts => off ? pts.map(c => [c[0] + off, c[1]]) : pts;
    y.done[y.done.length - 1] = [at.lon, at.lat]; y.togo[0] = [at.lon, at.lat];
    return { done: move(y.done), togo: move(y.togo) };
  }
  /* The whole trip on the map: flown solid, still to fly dotted, both cities named. */
  function journey(pt) {
    const p = S.journey, q = S.trip; if (!p.shown || !q) return; const u = S.text || 14, lw = Math.max(3, u * .22);
    const line = pts => { ctx.beginPath(); pts.forEach((c, i) => { const g = map.project(c); i ? ctx.lineTo(g.x, g.y) : ctx.moveTo(g.x, g.y); }); ctx.stroke(); };
    ctx.save(); ctx.strokeStyle = C.halo; ctx.lineWidth = lw * 2.2; const { done, togo } = way(p, q, map.getCenter().lng); line(done); ctx.strokeStyle = p.team.fill; ctx.lineWidth = lw; line(done);
    ctx.strokeStyle = C.line; ctx.globalAlpha = .8; ctx.setLineDash([1, lw * 2.6]); ctx.lineDashOffset = still.matches ? 0 : -(performance.now() / 45 % (lw * 2.6 + 1)); line(togo); ctx.setLineDash([]); ctx.globalAlpha = 1;
    ctx.font = "650 " + u * 1.1 + "px 'IBM Plex Sans', system-ui, sans-serif"; ctx.textBaseline = "middle"; ctx.lineWidth = u * .28; ctx.strokeStyle = C.halo;
    [[q.o, q.d], [q.d, q.o]].forEach(([c, other]) => {
      const g = pt(c.lon, c.lat), me = pt(p.shown.lon, p.shown.lat), low = u * (Math.hypot(me.x - g.x, me.y - g.y) < u * 3 ? 2.6 : 1.3); ctx.fillStyle = C.mark; ctx.beginPath(); ctx.arc(g.x, g.y, u * .32, 0, 7); ctx.stroke(); ctx.fill();
      const W = ctx.measureText(c.city).width, X = clamp(g.x - W * .5, 12, innerWidth - W - 12); ctx.strokeText(c.city, X, g.y + low); ctx.fillText(c.city, X, g.y + low);
    }); ctx.restore();
  }
  /* From the side: every plane at its real height, straight below where it is on the map. */
  function sideView(w, h) {
    const e = S.side, H = h * .42, top = h - H * e, u = S.text || 14, floor = h - u * 2.1 + H * (1 - e), roof = top + u * 1.5, y = alt => floor - clamp(alt / 42000, 0, 1) * (floor - roof);
    ctx.save(); ctx.globalAlpha = 1; ctx.fillStyle = C.side; ctx.fillRect(0, top, w, H + 2); ctx.strokeStyle = C.rule; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(w, top); ctx.stroke();
    ctx.font = "550 " + u * .72 + "px 'IBM Plex Sans', system-ui, sans-serif"; ctx.textBaseline = "middle";
    [0, 10000, 20000, 30000, 40000].forEach(a => { const Y = y(a); ctx.strokeStyle = a ? C.rule : C.ground; ctx.beginPath(); ctx.moveTo(0, Y); ctx.lineTo(w, Y); ctx.stroke(); if (a) { ctx.fillStyle = C.soft; ctx.fillText(a.toLocaleString() + " ft", u * .8, Y - u * .55); } });
    ctx.textAlign = "center"; ctx.fillStyle = C.soft; const taken = [];
    nearby().map(a => ({ a, x: map.project([a.lon, a.lat]).x })).sort((p, q) => p.x - q.x).forEach(q => { if (q.x < u * 2 || q.x > w - u * 2 || taken.some(t => Math.abs(t - q.x) < u * 2.6)) return; taken.push(q.x); ctx.beginPath(); ctx.moveTo(q.x, floor - 4); ctx.lineTo(q.x, floor + 5); ctx.strokeStyle = C.soft; ctx.stroke(); ctx.fillText(q.a.iata, q.x, floor + u * .85); });
    ctx.textAlign = "left"; const k = clamp(S.big * .8, .9, 3), used = drawn.filter(x => !x.ground && !x.dim).map(x => [x.x - 11 * k, y(x.at.alt) - 5 * k, 22 * k, 10 * k]);
    drawn.filter(x => !x.ground && !x.dim && x.x > 0 && x.x < w).forEach(x => {
      const Y = y(x.at.alt), east = Math.sin((x.hdg) * RAD), vr = x.p.fix.vr; ctx.globalAlpha = .28 * x.alpha * e; ctx.strokeStyle = x.p.team.fill; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x.x, Math.min(top, x.y + 10 * x.s)); ctx.lineTo(x.x, Y); ctx.stroke();
      ctx.globalAlpha = x.alpha; ctx.save(); ctx.translate(x.x, Y); ctx.scale(east < 0 ? -1 : 1, 1); ctx.rotate(-clamp(vr / 2500, -1, 1) * .16); ctx.scale(k * Math.max(.5, Math.abs(east)), k);
      ctx.lineWidth = 2.4 / k; ctx.strokeStyle = light() ? C.rim : C.halo; ctx.stroke(SIDE); ctx.fillStyle = x.p.team.fill; ctx.fill(SIDE); ctx.restore();
      ctx.font = "600 " + u * .74 + "px 'IBM Plex Sans', system-ui, sans-serif"; const name = x.p.cs, W = ctx.measureText(name).width, X = x.x + 15 * k, box = [X, Y - u * .5, W, u]; if (X + W > w || used.some(b => box[0] < b[0] + b[2] && box[0] + W > b[0] && box[1] < b[1] + b[3] && box[1] + u > b[1])) return;
      used.push(box); ctx.fillStyle = C.ink; ctx.fillText(name, X, Y);
    });
    ctx.restore();
  }
  /* The picked plane's whole trip, one airport to the other however far apart:
     solid back to where it left, dashed on to where it is going. Both are the
     direct way, not the exact path flown; the bright tail is that. */
  function aim(pt, z, w, h, mid) {
    const p = S.sel, r = p.shown && !p.fix.ground && routeOf(p); if (!r) return;
    const { done, togo } = way(p, r, mid), wide = Math.max(1, S.big * .9);
    // Tilted, a place behind the camera would be drawn in front of it, upside down. How far in front of the camera is it?
    const pitch = map.getPitch ? map.getPitch() * RAD : 0, turned = map.getBearing ? map.getBearing() * RAD : 0, size = 512 * Math.pow(2, z), c0 = map.getCenter();
    const my = lat => Math.log(Math.tan(Math.PI / 4 + clamp(lat, -85, 85) * RAD / 2)) / (2 * Math.PI), eye = 1.5 * h;
    const front = c => pitch < .02 ? 1 : (eye + ((c[0] - c0.lng) / 360 * size * Math.sin(turned) + (my(c[1]) - my(c0.lat)) * size * Math.cos(turned)) * Math.sin(pitch)) / eye - .12;
    const draw = pts => {                                                       // only what is on screen: close in, the rest is thousands of dashes nobody sees
      ctx.beginPath(); let pen = null;
      for (let i = 1; i < pts.length; i++) {
        let a = pts[i - 1], b = pts[i]; const fa = front(a), fb = front(b); if (fa <= 0 && fb <= 0) { pen = null; continue; }
        if (fa <= 0 || fb <= 0) { const f = fa / (fa - fb), m = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; if (fa <= 0) a = m; else b = m; }
        const A = map.project(a), B = map.project(b), dx = B.x - A.x, dy = B.y - A.y; let t0 = 0, t1 = 1;
        [[-dx, A.x + 60], [dx, w + 60 - A.x], [-dy, A.y + 60], [dy, h + 60 - A.y]].forEach(([k, q]) => { if (!k) { if (q < 0) t1 = -1; } else if (k < 0) t0 = Math.max(t0, q / k); else t1 = Math.min(t1, q / k); });
        if (t0 > t1) { pen = null; continue; }
        if (!pen || t0 > 0) ctx.moveTo(A.x + dx * t0, A.y + dy * t0);
        ctx.lineTo(A.x + dx * t1, A.y + dy * t1); pen = t1 === 1 ? B : null;
      }
      ctx.stroke();
    };
    ctx.save(); ctx.strokeStyle = C.halo; ctx.globalAlpha = .55; ctx.lineWidth = 5 * wide; draw(done);
    ctx.strokeStyle = p.team.fill; ctx.globalAlpha = .9; ctx.lineWidth = 2.8 * wide; draw(done);
    ctx.setLineDash([2, 8]); ctx.lineDashOffset = still.matches ? 0 : -(performance.now() / 70 % 10); ctx.strokeStyle = C.line; ctx.globalAlpha = .85; ctx.lineWidth = 2.4 * wide; draw(togo); ctx.setLineDash([]);
    ctx.globalAlpha = 1; ctx.font = "650 14px 'IBM Plex Sans', system-ui, sans-serif"; ctx.textBaseline = "middle"; ctx.textAlign = "center"; ctx.lineJoin = "round";
    [[r.o, done[0]], [r.d, togo[togo.length - 1]]].forEach(([c, at]) => {      // both ends named
      if (front(at) <= 0) return; const g = map.project(at); if (g.x < -20 || g.y < -20 || g.x > w + 20 || g.y > h + 20) return;
      ctx.fillStyle = C.mark; ctx.strokeStyle = C.halo; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(g.x, g.y, 5, 0, 7); ctx.stroke(); ctx.fill();
      if (z > 8.4 && nearby().some(a => a.iata === c.code)) return;             // the airport's own sign is up
      const half = ctx.measureText(c.city).width / 2 + 8, X = clamp(g.x, half, w - half); ctx.strokeText(c.city, X, g.y + 19); ctx.fillText(c.city, X, g.y + 19);
    });
    ctx.restore();
  }
  /* ---------- the two boxes on the map ----------------------------------------
     The list on the left folds down to its count, and the plane's card has a small
     size. Both are the person's choice and remembered. A whole route needs the map
     more than it needs either, so it puts both away and gives them back after. */
  const phone = () => innerWidth <= 760, box = { list: null, card: null, lent: null };
  const listOpen = () => box.list != null ? box.list : !phone() && store.get("tb.planes.list") !== "off";
  const cardSmall = () => box.card != null ? box.card : store.get("tb.planes.card") ? store.get("tb.planes.card") === "small" : innerWidth <= 1000;
  function paintBoxes() {
    const c = document.body.classList, open = listOpen(); c.toggle("pl-open", open); c.toggle("pl-mini", cardSmall()); c.toggle("pl-away", !!S.far && cardSmall());
    const f = $("#fold"); f.textContent = open ? "Hide list" : "Airlines"; f.setAttribute("aria-expanded", String(open));
  }
  function foldList() { const open = !listOpen(); box.list = open; if (box.lent) box.lent.list = open; if (!phone()) store.set("tb.planes.list", open ? "on" : "off"); paintBoxes(); reframe(); }
  function sizeCard() { const small = !cardSmall(); box.card = small; if (box.lent) box.lent.card = small; store.set("tb.planes.card", small ? "small" : "full"); paintBoxes(); paintCard(); reframe(); }
  function reframe() { if (S.far) { S.held = false; frameRoute(500); } }                 // a box changed size over a whole route: fit the line to what is left
  function lend(on) {                                                           // the map takes the room, or hands it back
    if (on) { if (!box.lent) box.lent = { list: box.list, card: box.card }; box.list = false; box.card = true; }
    else if (box.lent) { box.list = box.lent.list; box.card = box.lent.card; box.lent = null; }
    paintBoxes();
  }
  /* Step back until the whole trip is in clear map: beside the card or above it, whichever shows it larger. */
  function wholeRoute() {
    const p = S.sel; if (!(p && p.shown && !p.fix.ground && routeOf(p)) || !map) return;
    setFollow(false); S.far = true; S.held = false; lend(true); paintCard(); frameRoute(2200);
  }
  function frameRoute(ms) {
    const p = S.sel, r = p && p.shown && routeOf(p); if (!r || !map) return;
    const { done, togo } = way(p, r, p.shown.lon), card = $("#card").getBoundingClientRect(), list = $(".pl-panel").getBoundingClientRect(), W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
    const X = c => c[0] / 360 + .5, Y = c => .5 - Math.log(Math.tan(Math.PI / 4 + clamp(c[1], -85, 85) * RAD / 2)) / (2 * Math.PI), all = done.concat(togo), xs = all.map(X), ys = all.map(Y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), head = document.querySelector(".vs-bar").getBoundingClientRect().bottom;
    const fits = [[Math.max(card.right, list.right) + 56, 92, head + 34, 64], [phone() ? 40 : 56, phone() ? 74 : 92, list.bottom + 26, H - card.top + 40]].map(([L, R, T, B]) => ({ L, R, T, B, z: W - L - R < 60 || H - T - B < 60 ? -9 : Math.log2(Math.min((W - L - R) / Math.max(1e-6, x1 - x0), (H - T - B) / Math.max(1e-6, y1 - y0)) / 512) }));
    if (ms < 1000 && fits[0].z < 0 && fits[1].z < 0) return;                    // no clear map left to fit it in: leave the view alone
    const { L, R, T, B, z } = fits[0].z >= fits[1].z ? fits[0] : fits[1], zoom = clamp(z, .4, 10), size = 512 * Math.pow(2, zoom);
    const x = (x0 + x1) / 2 - (L - R) / 2 / size, y = (y0 + y1) / 2 - (T - B) / 2 / size;
    if (map.setMinZoom) map.setMinZoom(Math.min(2, zoom)); else map.min = Math.min(7, zoom);
    map.easeTo({ center: [(x - .5) * 360, clamp((2 * Math.atan(Math.exp((.5 - y) * 2 * Math.PI)) - Math.PI / 2) / RAD, -80, 80)], zoom, bearing: 0, pitch: 0, duration: ms, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
  }
  /* Ambient mode's labels: large, few, and in words. Once a plane has a label it
     keeps it, on the same side, so nothing flickers. */
  const local = c => S.city && nmLL(c, S.city) < RADIUS_NM;
  const whither = p => { const q = routeNow(p); return !q ? "" : local(q.d) && !local(q.o) ? "from " + q.o.city : "to " + q.d.city; };
  let avoid = [], avoidAt = -1e9;
  function bigLabels(z, h) {
    if (S.journey) return;                                                       // its caption and the two cities say it all
    const u = S.text, floor = S.side ? h - h * .42 * S.side : h, most = z < 7.4 ? 1 : S.side > .5 ? 6 : 11, used = drawn.filter(x => !x.ground).map(x => [x.x - 10 * x.s, x.y - 10 * x.s, 20 * x.s, 20 * x.s, x]); let n = 0;
    if (performance.now() - avoidAt > 500) { avoidAt = performance.now(); avoid = [...document.querySelectorAll("#shCaption,#shFeed,.sh-top>*,#shPhoto")].map(el => el.getBoundingClientRect()).filter(b => b.width).map(b => [b.left - 8, b.top - 8, b.width + 16, b.height + 16, null]); }
    used.push(...avoid);
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    [...drawn].sort((a, b) => (b.sel - a.sel) || ((b.p.tag != null) - (a.p.tag != null)) || a.p.seed - b.p.seed).forEach(x => {
      if (x.dim || x.ground || n >= most && !x.sel || x.y > floor - u || x.x < 0 || x.x > innerWidth || S.journey && !x.sel) { x.p.tag = null; return; }
      const one = x.p.cs, two = S.replay ? "" : whither(x.p) || (Math.round(x.at.alt / 100) * 100).toLocaleString() + " ft" + (x.p.fix.vr > 400 ? " ↑" : x.p.fix.vr < -400 ? " ↓" : "");
      ctx.font = "680 " + u + "px 'IBM Plex Sans', system-ui, sans-serif"; let W = ctx.measureText(one).width; ctx.font = "550 " + u * .86 + "px 'IBM Plex Sans', system-ui, sans-serif"; if (two) W = Math.max(W, ctx.measureText(two).width); W += u * .9;
      const H = u * (two ? 2.35 : 1.45), o = 13 * x.s + (x.sel ? u * .9 : u * .2), spots = [[x.x + o, x.y - H / 2], [x.x - o - W, x.y - H / 2], [x.x - W / 2, x.y + o], [x.x - W / 2, x.y - o - H]];
      const ok = q => q[0] > 4 && q[1] > 4 && q[0] + W < innerWidth - 4 && q[1] + H < floor - 4 && !used.some(b => b[4] !== x && q[0] < b[0] + b[2] && q[0] + W > b[0] && q[1] < b[1] + b[3] && q[1] + H > b[1]);
      let i = x.p.tag != null && ok(spots[x.p.tag]) ? x.p.tag : spots.findIndex(ok); if (i < 0) { x.p.tag = null; if (!x.sel) return; i = 0; } else x.p.tag = i;
      const q = spots[i]; n++; used.push([q[0], q[1], W, H, null]); ctx.globalAlpha = x.alpha; ctx.fillStyle = C.tag; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(q[0], q[1], W, H, u * .3) : ctx.rect(q[0], q[1], W, H); ctx.fill();
      ctx.font = "680 " + u + "px 'IBM Plex Sans', system-ui, sans-serif"; ctx.fillStyle = C.ink; ctx.fillText(one, q[0] + u * .45, q[1] + u * .76); if (two) { ctx.font = "550 " + u * .86 + "px 'IBM Plex Sans', system-ui, sans-serif"; ctx.fillStyle = C.soft; ctx.fillText(two, q[0] + u * .45, q[1] + u * 1.72); }
    }); ctx.globalAlpha = 1;
  }
  const feet = n => n >= 18000 ? "FL" + Math.round(n / 100) : (Math.round(n / 100) * 100).toLocaleString() + " ft";
  function labels(z) {
    if (z < 8.8 && !S.sel) return;
    const fs = 11.5 * Math.max(1, S.big * .95), used = drawn.map(x => [x.x - 11 * x.s, x.y - 11 * x.s, 22 * x.s, 22 * x.s, x]); ctx.textBaseline = "middle"; ctx.textAlign = "left";
    [...drawn].reverse().forEach(x => {
      if (x.dim || x.ground && z < 13 || !x.sel && z < 8.8) return;
      const vr = x.p.fix.vr, a = S.replay || x.ground ? "" : feet(x.at.alt) + (vr > 400 ? " ↑" : vr < -400 ? " ↓" : ""), two = a && (z > 9.6 || x.sel);
      ctx.font = "650 " + fs + "px 'IBM Plex Sans', system-ui, sans-serif"; const W = Math.max(ctx.measureText(x.p.cs).width, two ? ctx.measureText(a).width * .95 : 0) + 10, H = (two ? 2.35 : 1.35) * fs + 3;
      const o = 13 * x.s + (x.sel ? 12 : 4), hit = (l, t) => used.some(u => u[4] !== x && l < u[0] + u[2] && l + W > u[0] && t < u[1] + u[3] && t + H > u[1]);
      let at = [[x.x + o, x.y - H / 2], [x.x - o - W, x.y - H / 2], [x.x - W / 2, x.y + o], [x.x - W / 2, x.y - o - H]].find(q => !hit(q[0], q[1]));
      if (!at) { if (!x.sel) return; at = [x.x + o, x.y - H / 2]; }
      used.push([at[0], at[1], W, H, null]);
      ctx.globalAlpha = x.alpha; ctx.fillStyle = C.tag; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(at[0], at[1], W, H, 4) : ctx.rect(at[0], at[1], W, H); ctx.fill();
      ctx.fillStyle = C.ink; ctx.fillText(x.p.cs, at[0] + 5, at[1] + 2 + fs * .62);
      if (two) { ctx.font = "500 " + fs * .92 + "px 'IBM Plex Sans', system-ui, sans-serif"; ctx.fillStyle = C.soft; ctx.fillText(a, at[0] + 5, at[1] + 2 + fs * 1.75); }
      ctx.globalAlpha = 1;
    });
  }
  let camBear = 0;
  function frame(wall) {
    requestAnimationFrame(frame); watch(wall); if (!map || !canvas || !S.city) return;
    // Wide out a plane crosses a pixel in a second or so; 30 frames is already smooth there.
    const gap = S.slow ? 45 : S.follow || map.getZoom() > 10.5 || map.anim ? 0 : 30;
    if (wall - lastStep < gap) return;
    if (!S.replay) step(wall); else { lastStep = wall; if (now() >= Date.now() - 1500) { S.simAt = S.replayFrom; S.simWall = performance.now(); } }
    if (S.follow && S.sel && S.sel.shown && !moving) {
      const p = S.sel, c = [p.shown.lon, p.shown.lat];
      if (map.lite) map.jumpTo({ center: c, quiet: true });
      else { camBear += turn(camBear, p.hdg) * .012; map.jumpTo({ center: c, bearing: camBear, padding: room() }); map.triggerRepaint(); return; }
    }
    if (!moving || map.lite) draw(wall);
  }
  /* A small device should be smooth before it is detailed: fewer pixels first,
     then the radar. Only while visible, since a hidden page is throttled. */
  let w0 = 0, wn = 0, wl = 0, slowRuns = 0;
  function watch(wall) {
    const parked = wall - wl > 400; wl = wall;
    if (parked || document.hidden || !map) { w0 = wall; wn = 0; return; }
    wn++; if (wall - w0 < 5000) return;
    const ms = (wall - w0) / wn; w0 = wall; wn = 0; slowRuns = ms > 55 ? slowRuns + 1 : 0;
    if (slowRuns < 2) return; slowRuns = 0;
    if (!S.slow) { S.slow = true; store.set("tb.planes.slow", "1"); if (map.setPixelRatio) map.setPixelRatio(1); size(); }
    else if (!map.lite) useLook("radar", true);
  }

  /* ---------- picking things ------------------------------------------------ */
  function planeAt(p) { let best = null, near = 22; drawn.forEach(x => { const m = Math.hypot(x.x - p.x, x.y - p.y) - 4 * x.s; if (m < near) { near = m; best = x.p; } }); return S.replay ? null : best; }
  function airportAt(p) { let best = null, near = 26; AIRPORTS.forEach(a => { const q = map.project([a.lon, a.lat]), m = Math.min(Math.hypot(q.x - p.x, q.y - p.y), Math.hypot(q.x - p.x, q.y + 20 - p.y)); if (m < near) { near = m; best = a; } }); return best; }
  function pick(p, a) { if (p !== S.sel) setFollow(false); S.sel = p || null; S.airport = p ? null : a || null; if (p) { p.tapAt = Date.now(); askRoute(p); } paintCard(); }
  const room = () => innerWidth <= 760 && !document.body.classList.contains("showing") ? { top: 180, bottom: innerHeight * .42, left: 0, right: 0 } : ({ top: Math.min(innerHeight * .28, 220), bottom: 0, left: !document.body.classList.contains("showing") ? (innerWidth > 1000 ? 320 : 0) : S.scale > 1.1 && innerWidth > innerHeight ? innerWidth * .3 : 0, right: 0 });
  let settle = 0;
  function setFollow(on, zoom) {
    clearTimeout(settle); const was = S.follow || S.boarding; S.boarding = false; if (S.far) { S.far = false; lend(false); }
    if (on && S.sel && S.sel.shown && map) {
      const p = S.sel, ms = 2400, q = predict(p, Date.now() + ms); camBear = map.lite ? 0 : p.hdg; S.boarding = true; S.follow = false;
      map.easeTo({ center: [q.lon, q.lat], zoom: zoom || Math.max(map.getZoom(), 10.6), bearing: p.hdg, pitch: 56, duration: ms, padding: room() });
      settle = setTimeout(() => { if (S.sel === p && S.boarding) { S.boarding = false; S.follow = true; moving = false; paintCard(); } }, ms + 60);
    } else {
      S.follow = false;
      if (was && map && !map.lite) map.easeTo({ pitch: 0, bearing: 0, duration: 900, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
    }
    paintCard();
  }

  /* ---------- the panels ------------------------------------------------------ */
  const clock = (t, sec) => new Date(t).toLocaleTimeString([], Object.assign({ hour: "numeric", minute: "2-digit", timeZone: S.city.tz }, sec ? { second: "2-digit" } : {}));
  const badge = p => '<span class="pl-badge" style="background:' + p.team.fill + ";color:" + p.team.ink + '">' + esc(ownName(p)) + "</span>";
  let groupsHTML = "";
  function buildGroups() {
    const have = [...teams.values()].filter(t => S.counts[t.key] || S.off.has(t.key));
    const html = SECTIONS.map(([id, name]) => {
      const list = have.filter(t => t.section === id).sort((a, b) => a.name.localeCompare(b.name)); if (!list.length) return "";
      return '<section data-sec="' + id + '"><div class="pl-sys"><button type="button" class="pl-sys-name" title="Show or hide all of these">' + name + '</button></div><div class="pl-lines">' +
        list.map(t => '<button type="button" class="pl-line" aria-pressed="' + !S.off.has(t.key) + '" data-key="' + t.key + '" style="--c:' + t.fill + ";--i:" + t.ink + '">' + esc(t.name) + " <i>" + (S.counts[t.key] || 0) + "</i></button>").join("") + "</div></section>";
    }).join("");
    if (html === groupsHTML) return;
    const f = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.key; groupsHTML = html; $("#groups").innerHTML = html;
    if (f) { const b = $('#groups [data-key="' + f + '"]'); if (b) b.focus(); }                 // keep the keyboard where it was
  }
  function paintPanel() {
    $("#count").textContent = S.count == null || !S.okAt ? "" : S.count.toLocaleString(); $("#countlbl").textContent = !S.okAt || S.count == null ? "" : S.count === 1 ? "plane in the air" : "planes in the air";
    const old = S.okAt ? Date.now() - S.okAt : 0, text = !S.fault ? "" : !base() ? S.fault : !S.okAt ? "The aircraft feed isn't answering. Trying again." : old > 45000 ? "The aircraft feed stopped answering. Trying again." : "";
    const held = !text && paused() ? "The aircraft feed has paused. Planes are flying on estimates." : "";
    $("#feed").textContent = text || held; $("#feed").hidden = !(text || held); if (!S.okAt && text) { $("#status").textContent = text; $("#status").hidden = false; }
    const ready = S.startedAt && Date.now() - S.startedAt > REPLAY_MIN; $("#replay").setAttribute("aria-disabled", String(!ready));
    if (ready && $("#replayhint").dataset.wait) $("#replayhint").hidden = true;
    buildGroups();
  }
  function doing(p) {
    const f = p.fix, a = p.shown ? p.shown.alt : f.alt; if (f.ground) return f.gs > 40 ? "On the runway" : f.gs > 3 ? "Taxiing" : "Parked";
    const near = nearby().map(x => [nmLL(p.shown || f, x), x]).sort((x, y) => x[0] - y[0])[0], low = near && near[0] < 12 && a - near[1].elev < 4000;
    if (low && f.vr < -250) return "Landing near " + near[1].iata; if (low && f.vr > 400) return "Just left " + near[1].iata;
    return f.vr > 350 ? "Climbing" : f.vr < -350 ? "Descending" : a > 27000 ? "Cruising" : "Level";
  }
  /* The card is painted in parts, and only a part whose text changed is touched:
     repainting all of it every second would reload the photo and lose the scroll. */
  function part(el, html) {
    if (el.painted === html) return; const had = el.contains(document.activeElement) && document.activeElement.className;
    el.innerHTML = html; el.painted = html; if (had) { const b = el.getElementsByClassName(had)[0]; if (b) b.focus(); }
  }
  const cell = (v, k) => v ? "<li><b>" + esc(v) + "</b><span>" + esc(k) + "</span></li>" : "";
  const spell = m => m > 90 ? Math.floor(m / 60) + " h " + Math.round(m % 60) + " min" : Math.max(1, Math.round(m)) + " min";
  function planeParts(p) {
    const r = routeOf(p), f = p.fix, k = p.kit, d = r && nmLL(p.shown, r.d), v = d > 150 && /jet|heavy/.test(p.shape) ? Math.max(f.gs, 430) : f.gs,          // still climbing: it will not stay this slow
      eta = r && f.gs > 100 ? d / v * 60 : 0, done = r ? Math.round(100 * (1 - d / (d + nmLL(r.o, p.shown)))) : 0, pic = photos.get(p.hex), years = k.year ? new Date().getFullYear() - k.year : 0;
    return {
      photo: pic ? '<img src="' + esc(pic.src) + '" alt="Photo of this aircraft, ' + esc(p.reg || p.cs) + '"><a href="' + esc(pic.link) + '" target="_blank" rel="noopener">© ' + esc(pic.by) + " · planespotters.net</a>" : "",
      head: '<div class="pl-card-top"><div class="pl-id">' + badge(p) + "<span>" + esc(p.cs) + '</span></div><button type="button" class="pl-size" aria-label="' + (cardSmall() ? "Show more about this plane" : "Make this card smaller") + '">' + (cardSmall() ? "More" : "Smaller") + '</button><button type="button" class="pl-x" aria-label="Close">×</button></div>' +
        "<h2>" + (r ? esc(r.o.city) + ' <i aria-label="to">→</i> ' + esc(r.d.city) : esc(p.cs)) + "</h2>",
      now: (r && !f.ground ? '<div class="pl-prog" style="--f:' + done + "%;--c:" + p.team.fill + '"></div>' : "") +
        '<p class="pl-basis live">' + doing(p) + (r && !f.ground ? "<span>" + Math.round(d).toLocaleString() + " nm to go" + (eta && eta < 1200 && !timesOf(p) ? ", about " + spell(eta) : "") + "</span>" : "") + "</p>" +
        (r ? delayHTML(r.o.code, "At " + r.o.code + ":") + delayHTML(r.d.code, "At " + r.d.code + ":") : p.from ? delayHTML(p.from.iata, "At " + p.from.iata + ":") : ""),
      times: timesHTML(dueNow(p, timesOf(p), eta)),
      kit: "<h3>" + esc(p.desc || "Aircraft type not given") + "</h3><p>" + [k.kind, p.reg !== p.cs && p.reg].filter(Boolean).map(esc).join(" · ") + '</p><ol class="pl-cells">' +
        cell(!k.year ? "Not listed" : years < 1 ? "New" : years + (years === 1 ? " year old" : " years old"), k.year ? "Built " + k.year : "Age") + cell(k.engines, "Engines") + cell(k.seats, "Typical seats") + "</ol>",
      fly: '<ol class="pl-cells">' + cell(f.ground ? "" : (Math.round(p.shown.alt / 100) * 100).toLocaleString() + " ft", "Altitude") + cell(f.gs ? Math.round(f.gs) + " kt" : "", "Speed") + cell(f.gs > 30 ? String(Math.round((p.fix.trk + 360) % 360)).padStart(3, "0") + "°" : "", "Heading") + "</ol>",
      acts: (r && !f.ground ? '<button type="button" class="pl-far">Whole route</button>' : "") + '<button type="button" class="pl-follow" aria-pressed="' + !!(S.follow || S.boarding) + '">' + (S.follow || S.boarding ? "Stop following" : "Fly along") + "</button>"
    };
  }
  function paintCard() {
    const card = $("#card"), p = S.sel; let is = "", parts = null;
    if (p && p.shown) {
      is = p.hex; parts = planeParts(p);
      /* ambient mode shows its own */ if (!S.text && !p.asked) { p.asked = true; photo(p).then(() => { if (S.sel === p) paintCard(); }); }
      askTimes(p);
    } else if (S.airport) {
      const a = S.airport, t = traffic(a), row = (x, end) => '<li><button type="button" data-hex="' + x.p.hex + '">' + badge(x.p) + "<span>" + esc(x.p.cs) + "</span><b>" + end + "</b></button></li>";
      is = a.icao; parts = { airport: '<div class="pl-card-top"><div><h2>' + esc(a.name) + "</h2><p>" + a.iata + '</p></div><button type="button" class="pl-x" aria-label="Close">×</button></div>' + delayHTML(a.iata, "FAA:") +
        '<h3>Looks to be arriving</h3>' + (t.in.length ? '<ol class="pl-list">' + t.in.slice(0, 6).map(x => row(x, x.min < 1.5 ? "landing" : Math.round(x.min) + " min")).join("") + "</ol>" : '<p class="pl-more">Nothing on the way in right now.</p>') +
        (t.out.length ? '<h3>Looks to have just left</h3><ol class="pl-list">' + t.out.slice(0, 4).map(x => row(x, Math.round(x.d) + " nm out")).join("") + "</ol>" : "") + '<p class="pl-more"><a href="night.html?airport=' + a.icao + '">Open the airport view</a></p>' };
    }
    card.hidden = !parts; if (!parts) { card.dataset.is = ""; card.innerHTML = ""; return; }
    if (card.dataset.is !== is) { card.dataset.is = is; card.innerHTML = Object.keys(parts).map(k => '<div class="pl-' + k + '"></div>').join(""); card.scrollTop = 0; }
    Object.keys(parts).forEach((k, i) => part(card.children[i], parts[k]));
  }
  function refresh() { if (S.sel && !S.replay) askRoute(S.sel); paintPanel(); paintCard(); }
  function setReplay(on, secs) {
    if (on && !(S.startedAt && Date.now() - S.startedAt > REPLAY_MIN)) return false;
    setFollow(false); S.sel = S.airport = null; S.replay = on;
    if (on) { sample(); S.replayFrom = Math.max(S.startedAt + 8000, Date.now() - HISTORY_MS); S.simAt = S.replayFrom; S.simWall = performance.now(); S.rate = Math.max(8, (Date.now() - S.replayFrom) / 1000 / (secs || 60)); }
    $("#replay").setAttribute("aria-pressed", String(on)); $("#livebtn").setAttribute("aria-pressed", String(!on)); $("#scrub").hidden = !on;
    refresh(); return true;
  }

  /* ---------- opening a city --------------------------------------------------- */
  let tries = 0, retry = 0;
  async function open(key) {
    clearTimeout(retry); const c = CITIES.find(x => x.key === key) || CITIES[0], token = ++S.token;
    if (S.replay) setReplay(false); setFollow(false);
    S.city = c; S.planes.clear(); seenAt.clear(); S.past = []; S.sel = S.airport = null; S.focus = ""; S.count = null; S.okAt = 0; S.counts = {}; S.fault = ""; S.events = []; S.rings = []; S.tally = null; S.spot = S.journey = null; S.wide = false; S.newsAt = 0; S.startedAt = Date.now(); waitUntil = 0; fails = 0; radius = RADIUS_NM;
    $("#city").value = c.key; if (window.TBViewSwitch) TBViewSwitch(c.key); $("#status").textContent = "Loading planes…"; $("#status").hidden = false; paintCard(); paintLook();
    try {
      if (!AIRPORTS.length) json("airport-runways.json?v=1").then(j => { AIRPORTS = j.airports; layAirports(); names(); paintDelays(); }).catch(() => {});
      poll(true);                                                                      // the planes need not wait for the streets
      await inTurn(async () => { if (token !== S.token) return; if (map) map.jumpTo(home(c)); else { await makeMap(home(c).center, zoomFor(c.zoom)); wanted = map.lite ? "radar" : "streets"; } });
      if (token !== S.token) return false;
      dress(); paintLook(); tries = 0;
      store.set("tb.planes.city", c.key); document.title = c.name + " live plane map — Transit Project";
      const u = new URL(location); u.searchParams.set("city", c.key); history.replaceState(null, "", u);
      return true;
    } catch (e) {
      console.warn(e); if (token !== S.token) return false;
      const wait = Math.min(60, 5 * Math.pow(2, tries++)); $("#status").textContent = "The plane map could not load. Trying again in " + wait + " seconds."; retry = setTimeout(() => open(c.key), wait * 1000); return false;
    }
  }
  /* Sized off the screen, so a small tablet and a big television read the same from
     the same number of screen-heights away. z: the person's own size setting. */
  function roomSize(on, z) {
    const v = Math.min(innerWidth, innerHeight, innerWidth / 1.2); S.scale = z || 1; S.text = on ? clamp(v * .031 * (z || 1), 13, 110) : 0; S.big = on ? clamp(v / 720 * 1.95 * Math.sqrt(z || 1), 1.15, 6) : 1; names();
  }
  /* Fit a set of [lon, lat] points in the part of the screen the captions leave. */
  function fit(pts, ms) {
    const lon = pts.map(p => p[0]), lat = pts.map(p => p[1]), a = [Math.min(...lon), Math.min(...lat)], b = [Math.max(...lon), Math.max(...lat)]; if (map.lite || b[0] - a[0] > 170) return false;
    map.fitBounds([a, b], { padding: { top: innerHeight * .2, bottom: innerHeight * .4, left: innerWidth * .1, right: innerWidth * .1 }, maxZoom: 8, bearing: 0, pitch: 0, duration: ms || 3500 }); return true;
  }
  function whole(ms) { map.easeTo(home(S.city, { duration: ms || 2600, padding: { top: 0, bottom: 0, left: 0, right: 0 } })); }

  function start() {
    $("#city").innerHTML = CITIES.map(c => '<option value="' + c.key + '">' + c.name + "</option>").join(""); $("#city").onchange = e => open(e.target.value);
    $("#groups").onclick = e => {
      const line = e.target.closest(".pl-line"), name = e.target.closest(".pl-sys-name");
      if (line) { const k = line.dataset.key; S.off.has(k) ? S.off.delete(k) : S.off.add(k); }
      else if (name) { const keys = [...name.closest("section").querySelectorAll(".pl-line")].map(b => b.dataset.key), all = keys.every(k => S.off.has(k)); keys.forEach(k => all ? S.off.delete(k) : S.off.add(k)); }
      else return;
      store.set("tb.planes.off", [...S.off].join("\n")); if (S.sel && hidden(S.sel)) pick(null, null); paintPanel();
    };
    $("#card").addEventListener("error", e => { if (S.sel && e.target.tagName === "IMG") { photos.set(S.sel.hex, null); paintCard(); } }, true);
    $("#card").onclick = e => {
      const h = e.target.closest("[data-hex]");
      if (h) { const p = S.planes.get(h.dataset.hex); if (p) { pick(p); map.easeTo({ center: [p.shown.lon, p.shown.lat], duration: 1200 }); } }
      else if (e.target.closest(".pl-x")) { const back = S.far && S.sel; pick(null, null); if (back) whole(1600); } else if (e.target.closest(".pl-size")) sizeCard(); else if (e.target.closest(".pl-far")) wholeRoute(); else if (e.target.closest(".pl-follow")) setFollow(!(S.follow || S.boarding));
    };
    $("#livebtn").onclick = () => setReplay(false);
    $("#replay").onclick = () => { if (setReplay(true)) return; const el = $("#replayhint"); el.dataset.wait = "1"; el.textContent = "Replay speeds up what this screen has seen. Ready in " + Math.max(1, Math.ceil((REPLAY_MIN - (Date.now() - S.startedAt)) / 60000)) + " min."; el.hidden = false; };
    $("#scrub").oninput = e => { S.scrubbing = Date.now(); S.simAt = S.replayFrom + (Date.now() - S.replayFrom) * e.target.value / 1000; S.simWall = performance.now(); };
    $("#rainbtn").setAttribute("aria-pressed", String(rainOn)); $("#fold").onclick = foldList; paintBoxes();
    let was = phone(), late = 0; addEventListener("resize", () => {              // turned, or the window changed: frame the route again, unless they have moved the map
      if (was !== phone()) { was = phone(); if (box.lent) box.lent.list = null; else box.list = null; }
      paintBoxes(); clearTimeout(late); late = setTimeout(() => { if (S.sel) paintCard(); if (S.far && !S.held) frameRoute(500); }, 250);
    });
    addEventListener("keydown", e => { if (e.key === "Escape") pick(null, null); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden && S.city) { S.planes.forEach(p => { p.shown = null; p.err = null; p.trail = []; }); poll(); askFaa(); } });
    askFaa(true); setInterval(() => askFaa(), 30000); setInterval(poll, POLL_MS); setInterval(nextRoute, 1500); setInterval(rainTick, 700); setInterval(() => { if (!document.hidden && !S.replay) sample(); }, 8000);
    setInterval(() => {
      if (document.hidden || !S.city) return; $("#clock").textContent = clock(now(), !S.replay);
      if (S.replay && Date.now() - (S.scrubbing || 0) > 400) $("#scrub").value = (now() - S.replayFrom) / (Date.now() - S.replayFrom) * 1000; paintPanel(); paintCard();
    }, 1000);
    requestAnimationFrame(frame);
    const q = new URLSearchParams(location.search).get("city") || store.get("tb.planes.city"); open(ALIAS[q] || q || "nyc");
  }
  document.addEventListener("click", e => { const l = e.target.closest("[data-look]"); if (l) useLook(l.dataset.look); const w = e.target.closest("#rainbtn"); if (w) { TBPlanes.rain(!rainOn); w.setAttribute("aria-pressed", String(rainOn)); } if (e.target.closest("[data-full]")) fullscreen(); });
  // In a frame after the nightly restart (kiosk-reload.js), the outer page owns full screen.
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
  /* What plane-show.js drives, and handy from the console. */
  window.TBPlanes = { state: S, home, ownName, names, CITIES, now, open, setReplay, setFollow, pick, askRoute, routeOf, traffic, nearby, whole, wholeRoute, zoomFor, clock, badge, esc, store, fullscreen, inFull: () => !!fsEl(), map: () => map, paintLook, doing, hidden, teams, nmLL, routeNow, eventCity, photo, arc, fit, roomSize, paused, whither, rain: on => { rainOn = on; store.set("tb.planes.rain", on ? "on" : "off"); rain(); }, raining: () => rainOn, delaysAt, predict, takeFix, ahead, REPLAY_MIN };
  start();
})();
