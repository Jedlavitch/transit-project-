/* Sky's flight card: is this plane on time, and how big is the card.
   -----------------------------------------------------------------------------
   ON TIME. Scheduled and revised times come from the same Worker the plane map's
   card uses (flight-status-worker.js, address in config.js as flightStatusUrl).
   It answers from whole airport boards it keeps, but every fresh board and every
   flight that is on none of them comes out of one daily allowance for the whole
   site, and Sky runs on screens nobody is touching. So Sky:
     - asks once per flight, and again only after half an hour;
     - waits until a plane has been the subject for a few seconds;
     - names the local airport's board when one end of the route is local, and
       reads further boards only for planes passing over;
     - asks nothing while the page is hidden.
   No schedule (private, military, not on a board): the row is left off. A flight
   is never called late from an airport-wide delay.

   CARD SIZE. "Smaller" keeps the airline, route, progress, times and the main
   buttons. Remembered per screen in nightmode.card (small | full). With no choice
   made, narrow screens start small, because there the full card covers the map.
   ----------------------------------------------------------------------------- */
(function () {
  "use strict";
  var root = document.documentElement, $ = function (s) { return document.querySelector(s); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };

  /* ---- times ---- */
  var HALF = 1800000, SETTLE = 5000, got = {}, timer = 0, since = { k: "", t: 0 };
  // Airports the Worker keeps boards for, by the code Sky knows them by.
  var EU = { FRA: "EDDF", CGN: "EDDK", DUS: "EDDL", MUC: "EDDM", STR: "EDDS", LHR: "EGLL", AMS: "EHAM", CDG: "LFPG", BSL: "LFSB", FCO: "LIRF", CIA: "LIRA", ZRH: "LSZH" };
  var US = " DCA IAD BWI PHL JFK LGA EWR ISP BOS PVD BDL ABE ACY MDT RIC ORF ATL CLT MIA MCO ORD MDW DFW DEN SEA LAX BUR LGB ONT SNA SFO OAK SJC ";
  function icao(code) { code = String(code || "").toUpperCase(); return EU[code] || (code && US.indexOf(" " + code + " ") >= 0 ? "K" + code : ""); }
  function base() { return String((window.TB_CONFIG || {}).flightStatusUrl || "").replace(/\/+$/, ""); }
  function key(s) { return s.callsign + "|" + s.hex; }
  function boards(s) {
    var ends = [s.dCode, s.oCode].filter(icao), at = function (code) { return NEAR_AIRPORTS.find(function (a) { return a[0] === code; }); };
    var local = ends.filter(function (c) { var a = at(c); return a && haversineNm(loc, { lat: a[2], lon: a[3] }) < 60; });
    if (local.length) return local.map(icao);
    if (typeof s.altFt === "number" && s.altFt < 20000) {
      var near = NEAR_AIRPORTS.map(function (a) { return [haversineNm(s.posLL, { lat: a[2], lon: a[3] }), a[0]]; })
        .filter(function (x) { return x[0] < 60 && icao(x[1]); }).sort(function (x, y) { return x[0] - y[0]; }).slice(0, 3).map(function (x) { return icao(x[1]); });
      if (near.length) return near;
    }
    return ends.map(icao);
  }
  function want(s) {
    if (!base() || !s || !s.hex || !s.posLL || !/^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/.test(s.callsign || "")) return;
    var k = key(s), now = Date.now(), had = got[k];
    if (since.k !== k) since = { k: k, t: now };
    clearTimeout(timer);
    if (had && now - had.t < HALF) return;
    timer = setTimeout(function () { ask(k); }, Math.max(since.t + SETTLE - now, 0));
  }
  function ask(k) {
    var s = window.__lastSubject; if (!s || key(s) !== k || document.hidden) return;
    var ap = boards(s); if (!ap.length) { got[k] = { t: Date.now(), f: null }; return; }
    var old = got[k], again = function (ms) { got[k] = { t: Date.now() - HALF + ms, at: old && old.at, f: old && old.f }; };      // ask again for this plane soon; others need not wait
    got[k] = { t: Date.now(), at: old && old.at, f: old && old.f };
    fetch(base() + "/flight?cs=" + encodeURIComponent(s.callsign) + "&reg=" + encodeURIComponent(s.reg || "") + "&hex=" + (/^[0-9a-f]{6}$/i.test(s.hex) ? s.hex : "") + "&air=" + (s.altFt == null ? 0 : 1) + "&ap=" + ap.join())
      .then(function (r) { return r.json().then(function (j) {
        if (!r.ok || !j.ok) { again(j.error === "busy" ? 8000 : 60000); return; }
        var f = j.flight;
        if (f && f.from.scheduled && f.to.scheduled && f.to.scheduled - f.from.scheduled < 600000) [f.from, f.to].forEach(function (e) { e.scheduled = e.late = null; if (!e.live) e.time = null; });      // due in before it is due out: the plan is wrong, so nothing can be "late" against it
        got[k] = { t: Date.now(), at: j.at || Date.now(), f: f };
        var n = Object.keys(got); if (n.length > 80) delete got[n[0]];
        if (window.__lastSubject && key(window.__lastSubject) === k && !settle(window.__lastSubject, j.flight)) paint(window.__lastSubject);
      }); })
      .catch(function () { again(15000); });
  }
  /* The times are matched to this very aircraft; the route on the card is looked up
     by callsign and can be another day's. Where they disagree the matched one wins. */
  function settle(s, f) {
    if (!f || f.diverted || !f.from.code || !f.to.code || s.oCode === f.from.code && s.dCode === f.to.code) return false;
    var end = function (e) {
      var a = NEAR_AIRPORTS.find(function (x) { return x[0] === e.code; }), lat = typeof e.lat === "number" ? e.lat : a && a[2], lon = typeof e.lon === "number" ? e.lon : a && a[3];
      return typeof lat === "number" && typeof lon === "number" ? { municipality: e.city, iata_code: e.code, icao_code: icao(e.code), name: "", latitude: lat, longitude: lon } : null;
    }, o = end(f.from), d = end(f.to), was = routeCache[s.callsign];
    if (!o || !d) return false;
    routeCache[s.callsign] = { t: Date.now() - 216e5 + 72e5, v: { airline: was && was.v && was.v.airline || null, origin: o, destination: d, _sure: true } };   // kept 2 hours: the next leg uses the same callsign
    saveRouteCache(); tick(); return true;
  }
  /* A board can be hours old. At cruise, the distance left says more about the
     arrival; 12 minutes covers the approach and the taxi in. Marked "about". */
  function dueNow(s, f, at) {
    var e = f.to; if (!e.scheduled || !s.dLL || !(s.gsKt > 200) || !(s.altFt >= 18000) || f.diverted || e.live && Date.now() - at < 1500000) return f;
    var mins = haversineNm(s.posLL, s.dLL) / s.gsKt * 60; if (mins > 1200) return f;
    var time = Math.round((Date.now() + (mins + 12) * 60000) / 300000) * 300000, late = Math.round((time - e.scheduled) / 60000);
    if (Math.abs(late) > 360) return f;
    return Object.assign({}, f, { to: Object.assign({}, e, { time: time, late: late, live: true, done: false, guess: true }) });
  }
  function clock(e, t) { try { return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: e.tz || undefined }); } catch (_) { return ""; } }
  function span(n) { n = Math.abs(n); return n < 60 ? n + " min" : Math.floor(n / 60) + " h" + (n % 60 ? " " + n % 60 + " min" : ""); }
  function verdict(f) {
    if (f.diverted) return ["bad", "Diverted"];
    var n = f.to.late != null ? f.to.late : f.from.late; if (n == null) return null;
    return n > 5 ? [n > 15 ? "bad" : "warn", span(n) + " late"] : n < -5 ? ["good", span(n) + " early"] : ["good", "On time"];
  }
  function side(e, did, will, plan) {
    if (!e.time) return "";
    var moved = e.scheduled && (e.guess ? Math.abs(e.late) > 5 : clock(e, e.scheduled) !== clock(e, e.time));
    return "<span>" + (!e.live ? plan : e.done ? did : e.guess ? "Due about" : will) + (e.code ? " " + esc(e.code) : "") + " <b>" + esc(clock(e, e.time)) + "</b>" + (moved ? " <s>" + esc(clock(e, e.scheduled)) + "</s>" : "") + "</span>";
  }
  function paint(s) {
    var el = $("#times"); if (!el) return;
    var x = s && s.hex && got[key(s)], f = x && x.f;
    if (f && (s.oCode && s.oCode !== f.from.code || s.dCode && s.dCode !== f.to.code) && !f.diverted) f = null;   // could not be settled: better none than another flight's
    if (f) f = dueNow(s, f, x.at);
    var v = f && verdict(f), html = f ? (v ? '<strong class="' + v[0] + '">' + v[1] + "</strong>" : "") + side(f.from, "Left", "Leaves", "Scheduled from") + side(f.to, "Arrived", "Due", "Scheduled into") : "";
    el.hidden = !html; root.classList.toggle("has-times", !!html);
    if (el._h !== html) { el._h = html; el.innerHTML = html; el.title = html ? "Local times at each airport. Flight times from AeroDataBox." : ""; if (typeof queueFit === "function") queueFit(); }
  }
  window.TBSkyTimes = { show: function (s) { paint(s); want(s); } };
  document.addEventListener("visibilitychange", function () { if (!document.hidden && window.__lastSubject) want(window.__lastSubject); });

  /* ---- card size ---- */
  var row = $("#flight .distrow"), btn = null;
  function saved() { try { return localStorage.getItem("nightmode.card"); } catch (_) { return null; } }
  function small() { var s = saved(); return s ? s === "small" : innerWidth <= 1000; }
  function size() {
    var on = small() && root.hasAttribute("data-sky-glass"); root.classList.toggle("sg-small", on);
    if (btn) { btn.textContent = on ? "More" : "Smaller"; btn.setAttribute("aria-expanded", String(!on)); btn.setAttribute("aria-label", on ? "Show all flight details" : "Make this box smaller"); }
    if (typeof queueFit === "function") queueFit();
  }
  if (row && root.hasAttribute("data-sky-glass")) {
    btn = document.createElement("button"); btn.type = "button"; btn.id = "sgSize"; row.appendChild(btn);
    btn.addEventListener("click", function () { try { localStorage.setItem("nightmode.card", root.classList.contains("sg-small") ? "full" : "small"); } catch (_) {} size(); });      // by what is on screen
    addEventListener("resize", size); addEventListener("load", size); addEventListener("storage", function (e) { if (e.key === "nightmode.card") size(); }); size();
  }
  if (window.__lastSubject) window.TBSkyTimes.show(window.__lastSubject);
})();
