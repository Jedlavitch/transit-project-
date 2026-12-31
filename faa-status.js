/* ============================================================================
   faa-status.js — the FAA's airport delays, in words.

   The deploy republishes the FAA's status as faa-delays.json about every 15
   minutes. This drops what does not belong and rewrites the FAA's shorthand:

     - "Airport closed" when the notice only bars some aircraft. Honolulu read as
       closed for a year because of "HNL AD AP CLSD TO V-22 VTOL".
     - "TM Initiatives:ESP:VOL" becomes "heavy traffic".
     - A file more than 90 minutes old is not used: the delay has moved on.

   These are delays at an AIRPORT. No flight is ever called late because of one.
   Used by planes.html and night.html.
   ============================================================================ */
(function () {
  "use strict";
  const WHY = [[/VOL/, "heavy traffic"], [/WX|THUNDER|TSTM/, "weather"], [/WIND/, "wind"], [/SNOW|ICE/, "snow and ice"], [/VIS|FOG|CEIL/, "low cloud or fog"], [/RWY|RUNWAY/, "runway work"], [/STAFF/, "staffing"], [/EQUIP|OUTAGE/, "equipment trouble"]];
  function why(reason) {
    const s = String(reason || ""); if (!/^TM Initiatives/i.test(s)) return s;
    const hit = WHY.find(w => w[0].test(s.toUpperCase().split(":").slice(1).join(":"))); return hit ? hit[1] : "air traffic control";
  }
  const shorter = s => String(s || "").replace(/(\d+) hours? and (\d+) minutes?/g, "$1 h $2 min").replace(/(\d+) hours?/g, "$1 h").replace(/(\d+) minutes?/g, "$1 min").replace(/^(\d+) min\u2013(\d+) min/, "$1\u2013$2 min");
  function clean(airports) {
    const out = {};
    Object.keys(airports || {}).forEach(code => {
      const list = (airports[code] || []).filter(e => !(e.kind === "closure" && /CLSD\s+TO\s/i.test(e.reason || ""))).map(e => {
        const o = Object.assign({}, e, { reason: e.kind === "closure" ? "" : why(e.reason) }), parts = String(e.text || "").split(" \u2014 ");
        if (e.kind !== "closure") o.text = parts[0].replace(/averaging (.+)$/, (m, t) => "averaging " + shorter(t)).replace(/delays (.+)$/, (m, t) => "delays " + shorter(t)) + (o.reason ? " \u2014 " + o.reason : "") + (e.trend ? " (" + String(e.trend).toLowerCase() + ")" : "");
        return o;
      });
      if (list.length) out[code] = list;
    });
    return out;
  }
  const fresh = d => { const t = Date.parse(d && d.fetched); return !!t && Date.now() - t < 90 * 60000; };
  window.TBFaa = { clean, fresh };
})();
