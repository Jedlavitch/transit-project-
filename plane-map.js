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

  const RADIUS_NM = 60, POLL_MS = 10000, COAST_MS = 45000, TRAIL_MS = 240000, HISTORY_MS = 2 * 3600e3, REPLAY_MIN = 180000;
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
  const SCALE = { jet: 1, heavy: 1.32, prop: .74, heli: .9 };
  const shapeOf = a => a.category === "A7" ? "heli" : a.category === "A5" || a.category === "A4" ? "heavy" : a.category === "A1" && !(a.gs > 260) ? "prop" : "jet";

  let AIRPORTS = [];

  /* ---------- flying ------------------------------------------------------- */
  const S = { city: null, planes: new Map(), off: new Set((store.get("tb.planes.off") || "").split("\n").filter(Boolean)), sel: null, airport: null, follow: false, focus: "", big: 1,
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
  function predict(p, t) {
    const age = t - p.fix.at, q = ahead(p.fix, Math.min(age, p.fix.ground ? 8000 : 30000 + COAST_MS));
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
      S.fault = String(e.message || e); fails++; waitUntil = Date.now() + Math.min(120000, 10000 * Math.pow(2, fails));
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
    if (lags.length >= 5) { lags.sort((x, y) => x - y); age += clamp(lags[lags.length >> 1], 0, 30) * 1000; }
    fresh.forEach(a => {
      const cs = (a.flight || "").trim().toUpperCase(), ground = a.alt_baro === "ground", trk = typeof a.track === "number" ? a.track : typeof a.true_heading === "number" ? a.true_heading : 0;
      const f = { lat: a.lat, lon: a.lon, gs: +a.gs || 0, trk, alt: typeof a.alt_baro === "number" ? a.alt_baro : typeof a.alt_geom === "number" ? a.alt_geom : 0, vr: +a.baro_rate || +a.geom_rate || 0, ground, at: t - age - Math.min(60, a.seen_pos || 0) * 1000 };
      let p = S.planes.get(a.hex);
      if (!p) { p = { hex: a.hex, trail: [], hist: [], hdg: trk, born: t, listed: t, seed: parseInt(a.hex.replace(/\W/g, ""), 16) % 1000 }; S.planes.set(a.hex, p); }
      p.cs = cs || a.r || a.hex.toUpperCase(); p.reg = a.r || ""; p.type = a.t || ""; p.desc = tidyType(a.desc || a.t || ""); p.own = a.ownOp || "";
      p.shape = shapeOf(a); p.team = teamOf(a, cs); takeFix(p, f, t); tookOff(p);
    });
    if (!S.replay) step(performance.now());                                    // place them before counting them, or the first count reads 0
    refresh();
  }
  /* Seen low and climbing beside a runway: that is where it came from, however
     near it passes to the next airport afterwards. */
  function tookOff(p) {
    const f = p.fix; if (!f.ground && f.vr < 400) return;
    const a = AIRPORTS.map(x => [nmLL(f, x), x]).sort((x, y) => x[0] - y[0])[0];
    if (a && a[0] < 5 && (f.ground || f.alt - a[1].elev < 3500)) p.from = a[1];
  }
  const tidyType = s => s.replace(/\b(BOEING|AIRBUS|EMBRAER|BOMBARDIER|CESSNA|PIPER|BEECH|GULFSTREAM|DASSAULT|PILATUS|CIRRUS|BELL|SIKORSKY|EUROCOPTER|ROBINSON|AGUSTA|LEONARDO|LEARJET|HONDA|DIAMOND|MOONEY)\b/g, w => w[0] + w.slice(1).toLowerCase()).replace(/\s*\((?:long|short) wing\)/i, "");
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
  const routes = new Map();
  const nmLL = (a, b) => { const s = Math.sin((b.lat - a.lat) * RAD / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin((b.lon - a.lon) * RAD / 2) ** 2; return 6880 * Math.asin(Math.min(1, Math.sqrt(s))); };
  const bearing = (a, b) => (Math.atan2(Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD), Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD)) / RAD + 360) % 360;
  /* The lookup is by callsign, and airlines reuse those for other legs and for
     the way back. night.html's two checks: could this plane be on that route from
     here, and which end is it pointed at. A wrong city is worse than none. */
  function routeOf(p) {
    const r = routes.get(p.cs); if (!r || !r.o || !p.shown) return null;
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
      const r = await fetch("https://api.adsbdb.com/v0/callsign/" + encodeURIComponent(p.cs)), j = await r.json(), f = j.response && j.response.flightroute;
      const end = e => ({ city: e.municipality || e.name, code: e.iata_code || e.icao_code, lat: e.latitude, lon: e.longitude });
      if (f && f.origin && f.destination && typeof f.origin.latitude === "number" && typeof f.destination.latitude === "number") routes.set(p.cs, { o: end(f.origin), d: end(f.destination) });
      paintCard();
    } catch (_) { setTimeout(() => routes.delete(p.cs), 60000); }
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
    map.on("dragstart", () => { if (S.follow) setFollow(false); });
    map.on("click", e => { const p = planeAt(e.point), a = p ? null : airportAt(e.point); pick(p, a); });
    map.on("mousemove", e => { map.getCanvas().style.cursor = planeAt(e.point) || airportAt(e.point) ? "pointer" : ""; });
    moving = false;
  }
  const home = (c, o) => { const z = zoomFor(c.zoom); return Object.assign({ center: middle(c, z), zoom: z, bearing: 0, pitch: 0 }, o); };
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
  async function streetMap(center, zoom) {
    /* Only time spent on screen counts. In a background tab the map cannot draw,
       so a plain timer would run out there and leave the radar up for no reason. */
    const limit = (p, ms, what) => {
      let done = false; const end = () => { done = true; }; p.then(end, end);
      return Promise.race([p, new Promise((_, no) => { let spent = 0, last = performance.now(); requestAnimationFrame(function f(t) { if (done) return; spent += clamp(t - last, 0, 250); last = t; spent > ms ? no(new Error(what)) : requestAnimationFrame(f); }); })]);
    };
    const [gl, style] = await limit(Promise.all([import(new URL("vendor/maplibre/maplibre-gl.mjs", document.baseURI).href), json("map-data/streets-dark.json")]), 25000, "map code did not load");
    /* From the air the coastline is the landmark and road numbers are clutter. */
    style.layers = style.layers.filter(l => !/^highway_name|^road_oneway/.test(l.id));
    style.layers.forEach(l => { if (l.id === "water") l.paint["fill-color"] = "#13233a"; else if (l.id === "background") l.paint["background-color"] = "#0b0f16"; else if (l.id === "waterway") l.paint["line-color"] = "#13233a"; });
    gl.setWorkerUrl(new URL("vendor/maplibre/maplibre-gl-worker.mjs", document.baseURI).href);
    map = new gl.Map({ container: "map", style, center, zoom, minZoom: 6, maxZoom: 17, maxPitch: 65, attributionControl: false, fadeDuration: 0 });
    const m = map; let failed = null;
    m.on("error", e => { const t = String(e.error && e.error.message || ""); if (/webgl|worker/i.test(t)) failed = t; });
    m.on("webglcontextlost", () => { setTimeout(() => { if (map === m && m.painter && m.painter.context && m.painter.context.gl.isContextLost()) useLook("radar"); }, 8000); });
    m.addControl(new gl.NavigationControl({ visualizePitch: true }), "top-right"); m.addControl(new gl.AttributionControl({ compact: true }), "bottom-right");
    await limit(new Promise((ok, no) => { if (m.isStyleLoaded()) ok(); else m.once("style.load", ok); const t = setInterval(() => { if (failed) { clearInterval(t); no(new Error(failed)); } }, 300); m.once("style.load", () => clearInterval(t)); m.once("remove", () => clearInterval(t)); }), 20000, "map style did not load");
  }
  /* One map is built at a time: choosing a look while the first map is still
     loading waits for it instead of tearing it down half made. */
  let building = Promise.resolve();
  const inTurn = job => (building = building.then(job, job));
  function useLook(look) {
    store.set("tb.planes.look", look); wanted = look; paintLook();
    return inTurn(async () => {
      if (!map || (wanted === "radar") === !!map.lite) return;
      const c = map.getCenter(), z = map.getZoom(); setFollow(false);
      try { map.remove(); } catch (_) {} $("#map").innerHTML = ""; map = canvas = null; drawn = [];
      await makeMap([c.lng, c.lat], z); layAirports(); wanted = map.lite ? "radar" : "streets"; paintLook();
    });
  }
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
    map.addLayer({ id: "runways", type: "line", source: "runways", layout: { "line-cap": "butt" }, paint: { "line-color": "#9db4d6", "line-width": ["interpolate", ["linear"], ["zoom"], 7, 1.4, 11, 3, 14, 9, 16, 22], "line-opacity": .85 } });
    map.addLayer({ id: "airports", type: "symbol", source: "airports", layout: { "text-field": ["get", "code"], "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 7, 11, 11, 15], "text-anchor": "top", "text-offset": [0, .9], "text-allow-overlap": true },
      paint: { "text-color": "#dbe8ff", "text-halo-color": "#0e1621", "text-halo-width": 1.6 } });
  }

  /* ---------- drawing ------------------------------------------------------ */
  const hidden = p => S.off.has(p.fix.ground ? "ground" : p.team.key);
  function step(wall) {                                                       // move everything to now
    const t = Date.now(), dt = clamp((wall - lastStep) / 1000, 0, 1); lastStep = wall; let count = 0; const counts = {};
    S.planes.forEach((p, id) => {
      const lost = t - Math.max(p.listed, p.fix.at) > COAST_MS || t - p.fix.at > 30000 + COAST_MS;
      if (lost && !p.gone) p.gone = t; if (!lost) p.gone = 0;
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
    const lift = Math.sin(pitch * RAD) * 110 * clamp((z - 7.5) / 3, .25, 1.3);           // tilted, a plane rides above its own shadow
    ctx.setTransform(k, 0, 0, k, 0, 0); ctx.clearRect(0, 0, w, h); ctx.lineJoin = "round"; ctx.lineCap = "round";
    let list;
    if (S.replay) { list = replayed(t).filter(x => !S.off.has(x.p.team.key)); S.count = list.length; }
    else {
      list = []; const wallNow = Date.now();
      S.planes.forEach(p => { if (p.shown && !hidden(p) && !(p.fix.ground && z < 10.2)) list.push({ p, at: p.shown, hdg: p.hdg, trail: p.trail, ground: p.fix.ground, alpha: Math.min(1, (wallNow - p.born) / 900) * (p.gone ? Math.max(0, 1 - (wallNow - p.gone) / 3000) : 1) }); });
    }
    drawn = []; const pt = (lon, lat) => map.project([lon, lat]);
    list.forEach(x => {
      const g = pt(x.at.lon, x.at.lat); if (g.x < -90 || g.y < -90 || g.x > w + 90 || g.y > h + 160) return;
      const up = x.ground ? 0 : clamp(x.at.alt / 40000, 0, 1.1);
      x.g = g; x.x = g.x; x.y = g.y - up * lift; x.up = up; x.dim = S.focus && x.p.team.key !== S.focus; x.s = s0 * SCALE[x.p.shape] * (x.ground ? .62 : 1); x.sel = x.p === S.sel; drawn.push(x);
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
    if (S.sel && !S.replay) aim(pt, z);

    const place = (x, X, Y, f) => { ctx.save(); ctx.translate(X, Y); ctx.scale(1, flat); ctx.rotate((x.hdg - turned) * RAD); ctx.scale(x.s * (1 - .3 * Math.abs(x.p.bank || 0)), x.s); f(); ctx.restore(); };
    ctx.fillStyle = "#04070c";                                                     // shadow on the ground, further off the higher it is
    drawn.forEach(x => { if (x.ground || x.dim) return; const o = 2 + x.up * 13 * s0; ctx.globalAlpha = .42 * x.alpha * (1 - x.up * .35); place(x, x.g.x + (pitch > 5 ? 0 : o * .7), x.g.y + (pitch > 5 ? 0 : o), () => ctx.fill(SHAPE[x.p.shape])); });
    if (pitch > 15) { ctx.strokeStyle = "#cfe0ff"; ctx.lineWidth = 1; drawn.forEach(x => { if (x.up * lift < 12 || x.dim) return; ctx.globalAlpha = (x.sel ? .6 : .22) * x.alpha; ctx.beginPath(); ctx.moveTo(x.g.x, x.g.y); ctx.lineTo(x.x, x.y); ctx.stroke(); }); }
    drawn.forEach(x => {
      ctx.globalAlpha = x.alpha * (x.dim ? .22 : x.ground ? .75 : 1);
      place(x, x.x, x.y, () => {
        const P = SHAPE[x.p.shape]; ctx.lineWidth = 3.4 / Math.max(.8, x.s); ctx.strokeStyle = "rgba(8,13,21,.92)"; ctx.stroke(P);
        ctx.fillStyle = x.ground ? KINDS.ground[1] : x.p.team.fill; ctx.fill(P); ctx.lineWidth = .9; ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.stroke(P);
        if (x.p.shape === "heli" && !x.ground) { const a = still.matches ? .6 : wall / 45; ctx.lineWidth = 1.3; ctx.strokeStyle = "rgba(244,247,255,.85)"; ctx.beginPath(); for (let i = 0; i < 2; i++) { const c = Math.cos(a + i * Math.PI / 2) * 11, s = Math.sin(a + i * Math.PI / 2) * 11; ctx.moveTo(-c, -s - 2.5); ctx.lineTo(c, s - 2.5); } ctx.stroke(); }
        else if (z > 8.6 && !x.ground && !x.dim && !still.matches) {               // the white strobes: two quick flashes a second or so apart
          const b = (wall + x.p.seed * 7) % 1400; if (b < 70 || b > 170 && b < 230) { ctx.fillStyle = "#fff"; ctx.beginPath(); const wing = x.p.shape === "prop" ? -3.2 : 3.6; ctx.arc(-12, wing, 1.9, 0, 7); ctx.arc(12, wing, 1.9, 0, 7); ctx.fill(); }
        }
      });
    });
    ctx.globalAlpha = 1;
    if (S.sel) { const x = drawn.find(q => q.sel); if (x) { const r = 15 * x.s + 8, beat = still.matches ? 0 : wall % 2400 / 2400; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x.x, x.y, r, 0, 7); ctx.stroke(); if (beat) { ctx.globalAlpha = .5 * (1 - beat); ctx.beginPath(); ctx.arc(x.x, x.y, r + 22 * beat, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; } } }
    labels(z);
  }
  /* A dashed line on to the destination, when it is known. */
  function aim(pt, z) {
    const p = S.sel, r = p.shown && !p.fix.ground && routeOf(p); if (!r) return;
    const a = p.shown, b = r.d, d = nmLL(a, b); if (d < 2) return;
    const D = d / 3440, q = []; const v = c => [Math.cos(c.lat * RAD) * Math.cos(c.lon * RAD), Math.cos(c.lat * RAD) * Math.sin(c.lon * RAD), Math.sin(c.lat * RAD)], A1 = v(a), B1 = v(b);
    const reach = Math.min(1, 400 / d); for (let i = 0; i <= 40; i++) { const f = i / 40 * reach, s1 = Math.sin((1 - f) * D) / Math.sin(D), s2 = Math.sin(f * D) / Math.sin(D), c = A1.map((n, j) => n * s1 + B1[j] * s2); q.push(pt(Math.atan2(c[1], c[0]) / RAD, Math.atan2(c[2], Math.hypot(c[0], c[1])) / RAD)); }
    ctx.save(); ctx.setLineDash([2, 8]); ctx.lineDashOffset = still.matches ? 0 : -(performance.now() / 70 % 10); ctx.strokeStyle = "#e6efff"; ctx.globalAlpha = .6; ctx.lineWidth = 2; ctx.beginPath(); q.forEach((c, i) => i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)); ctx.stroke(); ctx.restore();
  }
  const feet = n => n >= 18000 ? "FL" + Math.round(n / 100) : (Math.round(n / 100) * 100).toLocaleString() + " ft";
  function labels(z) {
    if (z < 8.8 && !S.sel) return;
    const fs = 11.5 * Math.max(1, S.big * .95), used = drawn.map(x => [x.x - 11 * x.s, x.y - 11 * x.s, 22 * x.s, 22 * x.s, x]); ctx.textBaseline = "middle"; ctx.textAlign = "left";
    [...drawn].reverse().forEach(x => {
      if (x.dim || x.ground && z < 13 || !x.sel && z < 8.8) return;
      const vr = x.p.fix.vr, a = S.replay || x.ground ? "" : feet(x.at.alt) + (vr > 400 ? " ↑" : vr < -400 ? " ↓" : ""), two = a && (z > 9.6 || x.sel);
      ctx.font = "650 " + fs + "px system-ui, sans-serif"; const W = Math.max(ctx.measureText(x.p.cs).width, two ? ctx.measureText(a).width * .95 : 0) + 10, H = (two ? 2.35 : 1.35) * fs + 3;
      const o = 13 * x.s + (x.sel ? 12 : 4), hit = (l, t) => used.some(u => u[4] !== x && l < u[0] + u[2] && l + W > u[0] && t < u[1] + u[3] && t + H > u[1]);
      let at = [[x.x + o, x.y - H / 2], [x.x - o - W, x.y - H / 2], [x.x - W / 2, x.y + o], [x.x - W / 2, x.y - o - H]].find(q => !hit(q[0], q[1]));
      if (!at) { if (!x.sel) return; at = [x.x + o, x.y - H / 2]; }
      used.push([at[0], at[1], W, H, null]);
      ctx.globalAlpha = x.alpha; ctx.fillStyle = "rgba(11,17,27,.78)"; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(at[0], at[1], W, H, 4) : ctx.rect(at[0], at[1], W, H); ctx.fill();
      ctx.fillStyle = "#f4f7ff"; ctx.fillText(x.p.cs, at[0] + 5, at[1] + 2 + fs * .62);
      if (two) { ctx.font = "500 " + fs * .92 + "px system-ui, sans-serif"; ctx.fillStyle = "#a9bad2"; ctx.fillText(a, at[0] + 5, at[1] + 2 + fs * 1.75); }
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
    else if (!map.lite) useLook("radar");
  }

  /* ---------- picking things ------------------------------------------------ */
  function planeAt(p) { let best = null, near = 22; drawn.forEach(x => { const m = Math.hypot(x.x - p.x, x.y - p.y) - 4 * x.s; if (m < near) { near = m; best = x.p; } }); return S.replay ? null : best; }
  function airportAt(p) { let best = null, near = 26; AIRPORTS.forEach(a => { const q = map.project([a.lon, a.lat]), m = Math.min(Math.hypot(q.x - p.x, q.y - p.y), Math.hypot(q.x - p.x, q.y + 20 - p.y)); if (m < near) { near = m; best = a; } }); return best; }
  function pick(p, a) { if (p !== S.sel) setFollow(false); S.sel = p || null; S.airport = p ? null : a || null; if (p) askRoute(p); paintCard(); }
  const room = () => innerWidth <= 760 && !document.body.classList.contains("showing") ? { top: 110, bottom: innerHeight * .42, left: 0, right: 0 } : ({ top: Math.min(innerHeight * .28, 220), bottom: 0, left: innerWidth > 1000 && !document.body.classList.contains("showing") ? 320 : 0, right: 0 });
  let settle = 0;
  function setFollow(on, zoom) {
    clearTimeout(settle); const was = S.follow || S.boarding; S.boarding = false;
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
    $("#feed").textContent = text; $("#feed").hidden = !text; if (!S.okAt && text) { $("#status").textContent = text; $("#status").hidden = false; }
    const ready = S.startedAt && Date.now() - S.startedAt > REPLAY_MIN; $("#replay").setAttribute("aria-disabled", String(!ready));
    if (ready && $("#replayhint").dataset.wait) $("#replayhint").hidden = true;
    buildGroups();
  }
  let cardHTML = "";
  const fact = (k, v) => v ? "<li><span>" + k + "</span><b>" + esc(v) + "</b></li>" : "";
  function doing(p) {
    const f = p.fix, a = p.shown ? p.shown.alt : f.alt; if (f.ground) return f.gs > 40 ? "On the runway" : f.gs > 3 ? "Taxiing" : "Parked";
    const near = nearby().map(x => [nmLL(p.shown || f, x), x]).sort((x, y) => x[0] - y[0])[0], low = near && near[0] < 12 && a - near[1].elev < 4000;
    if (low && f.vr < -250) return "Landing near " + near[1].iata; if (low && f.vr > 400) return "Just left " + near[1].iata;
    return f.vr > 350 ? "Climbing" : f.vr < -350 ? "Descending" : a > 27000 ? "Cruising" : "Level";
  }
  function paintCard() {
    const card = $("#card"); let html = ""; const p = S.sel, close = '<button type="button" class="pl-x" aria-label="Close">×</button>';
    if (p && p.shown) {
      const r = routeOf(p), f = p.fix, d = r && nmLL(p.shown, r.d), v = d > 150 && /jet|heavy/.test(p.shape) ? Math.max(f.gs, 430) : f.gs,          // still climbing: it will not stay this slow
        eta = r && f.gs > 100 ? d / v * 60 : 0;
      html = '<div class="pl-card-top"><div>' + badge(p) + "<h2>" + esc(p.cs) + "</h2><p>" + esc(p.desc || "Aircraft type not given") + "</p></div>" + close + "</div>" +
        (r ? '<p class="pl-route"><b>' + esc(r.o.city) + "</b> to <b>" + esc(r.d.city) + "</b></p>" : "") + '<p class="pl-basis live">' + doing(p) + "</p><ol>" +
        fact("Altitude", f.ground ? "" : (Math.round(p.shown.alt / 100) * 100).toLocaleString() + " ft") + fact("Speed", f.gs ? Math.round(f.gs) + " kt" : "") + fact("Heading", f.gs > 30 ? String(Math.round((p.fix.trk + 360) % 360)).padStart(3, "0") + "°" : "") +
        fact("To go", r && !f.ground ? Math.round(d).toLocaleString() + " nm" + (eta && eta < 1200 ? ", about " + (eta > 90 ? Math.floor(eta / 60) + " h " + Math.round(eta % 60) + " min" : Math.max(1, Math.round(eta)) + " min") : "") : "") + fact("Registration", p.reg) + "</ol>" +
        '<div class="pl-acts"><button type="button" class="pl-follow" aria-pressed="' + !!(S.follow || S.boarding) + '">' + (S.follow || S.boarding ? "Stop following" : "Fly along") + "</button></div>";
    } else if (S.airport) {
      const a = S.airport, t = traffic(a), row = (x, end) => '<li><button type="button" data-hex="' + x.p.hex + '">' + badge(x.p) + "<span>" + esc(x.p.cs) + "</span><b>" + end + "</b></button></li>";
      html = '<div class="pl-card-top"><div><h2>' + esc(a.name) + "</h2><p>" + a.iata + "</p></div>" + close + "</div>" +
        '<h3>Looks to be arriving</h3>' + (t.in.length ? '<ol class="pl-list">' + t.in.slice(0, 6).map(x => row(x, x.min < 1.5 ? "landing" : Math.round(x.min) + " min")).join("") + "</ol>" : '<p class="pl-more">Nothing on the way in right now.</p>') +
        (t.out.length ? '<h3>Looks to have just left</h3><ol class="pl-list">' + t.out.slice(0, 4).map(x => row(x, Math.round(x.d) + " nm out")).join("") + "</ol>" : "") + '<p class="pl-more"><a href="night.html?airport=' + a.icao + '">Open the airport view</a></p>';
    }
    card.hidden = !html; if (html !== cardHTML) { const had = card.contains(document.activeElement) && document.activeElement.className; card.innerHTML = html; cardHTML = html; if (had) { const b = card.getElementsByClassName(had)[0]; if (b) b.focus(); } }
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
    S.city = c; S.planes.clear(); seenAt.clear(); S.past = []; S.sel = S.airport = null; S.focus = ""; S.count = null; S.okAt = 0; S.counts = {}; S.fault = ""; S.startedAt = Date.now(); waitUntil = 0; fails = 0; radius = RADIUS_NM;
    $("#city").value = c.key; $("#status").textContent = "Loading planes…"; $("#status").hidden = false; paintCard(); paintLook();
    try {
      if (!AIRPORTS.length) json("airport-runways.json?v=1").then(j => { AIRPORTS = j.airports; layAirports(); }).catch(() => {});
      poll(true);                                                                      // the planes need not wait for the streets
      await inTurn(async () => { if (token !== S.token) return; if (map) map.jumpTo(home(c)); else { await makeMap(home(c).center, zoomFor(c.zoom)); wanted = map.lite ? "radar" : "streets"; } });
      if (token !== S.token) return false;
      layAirports(); paintLook(); tries = 0;
      store.set("tb.planes.city", c.key); document.title = c.name + " live plane map — Transit Project";
      const u = new URL(location); u.searchParams.set("city", c.key); history.replaceState(null, "", u);
      return true;
    } catch (e) {
      console.warn(e); if (token !== S.token) return false;
      const wait = Math.min(60, 5 * Math.pow(2, tries++)); $("#status").textContent = "The plane map could not load. Trying again in " + wait + " seconds."; retry = setTimeout(() => open(c.key), wait * 1000); return false;
    }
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
    $("#card").onclick = e => {
      const h = e.target.closest("[data-hex]");
      if (h) { const p = S.planes.get(h.dataset.hex); if (p) { pick(p); map.easeTo({ center: [p.shown.lon, p.shown.lat], duration: 1200 }); } }
      else if (e.target.closest(".pl-x")) pick(null, null); else if (e.target.closest(".pl-follow")) setFollow(!(S.follow || S.boarding));
    };
    $("#livebtn").onclick = () => setReplay(false);
    $("#replay").onclick = () => { if (setReplay(true)) return; const el = $("#replayhint"); el.dataset.wait = "1"; el.textContent = "Replay speeds up what this screen has seen. Ready in " + Math.max(1, Math.ceil((REPLAY_MIN - (Date.now() - S.startedAt)) / 60000)) + " min."; el.hidden = false; };
    $("#scrub").oninput = e => { S.scrubbing = Date.now(); S.simAt = S.replayFrom + (Date.now() - S.replayFrom) * e.target.value / 1000; S.simWall = performance.now(); };
    $("#fold").onclick = () => { const o = document.body.classList.toggle("pl-open"); $("#fold").setAttribute("aria-expanded", String(o)); };
    addEventListener("keydown", e => { if (e.key === "Escape") pick(null, null); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden && S.city) { S.planes.forEach(p => { p.shown = null; p.err = null; p.trail = []; }); poll(); } });
    setInterval(poll, POLL_MS); setInterval(() => { if (!document.hidden && !S.replay) sample(); }, 8000);
    setInterval(() => {
      if (document.hidden || !S.city) return; $("#clock").textContent = clock(now(), !S.replay);
      if (S.replay && Date.now() - (S.scrubbing || 0) > 400) $("#scrub").value = (now() - S.replayFrom) / (Date.now() - S.replayFrom) * 1000; paintPanel(); paintCard();
    }, 1000);
    requestAnimationFrame(frame);
    const q = new URLSearchParams(location.search).get("city") || store.get("tb.planes.city"); open(ALIAS[q] || q || "nyc");
  }
  document.addEventListener("click", e => { const l = e.target.closest("[data-look]"); if (l) useLook(l.dataset.look); if (e.target.closest("[data-full]")) fullscreen(); });
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const paintFs = () => { document.querySelectorAll("[data-full]").forEach(b => { b.textContent = fsEl() ? "Leave full screen" : "Full screen"; }); };
  function fullscreen(on) {
    const root = document.documentElement, want = on == null ? !fsEl() : on; if (want === !!fsEl()) return;
    const f = want ? root.requestFullscreen || root.webkitRequestFullscreen : document.exitFullscreen || document.webkitExitFullscreen;
    try { const p = f && f.call(want ? root : document); if (p && p.catch) p.catch(() => {}); } catch (_) {}
  }
  document.addEventListener("fullscreenchange", paintFs); document.addEventListener("webkitfullscreenchange", paintFs);
  if (!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen)) document.documentElement.classList.add("no-fs");
  /* What plane-show.js drives, and handy from the console. */
  window.TBPlanes = { state: S, CITIES, now, open, setReplay, setFollow, pick, askRoute, routeOf, traffic, nearby, whole, zoomFor, clock, badge, esc, store, fullscreen, inFull: () => !!fsEl(), map: () => map, paintLook, doing, hidden, teams, nmLL, predict, takeFix, ahead, REPLAY_MIN };
  start();
})();
