/**
 * Flight times: a Cloudflare Worker that asks AeroDataBox about one flight.
 *
 * WHAT IT ANSWERS
 *   Scheduled and revised times, delay, terminal and gate for the plane somebody
 *   just tapped on the plane map. The live aircraft feed has none of that.
 *
 * WHY IT IS A WORKER
 *   Lookups come out of a monthly allowance, so the key stays here, and so does
 *   the count of what has been used.
 *
 * PLANS (rapidapi.com, checked December 2026; one lookup is 2 units)
 *   Basic  free        400 units, about 200 lookups a month. Not for commercial
 *                      use, and the AeroDataBox credit must show (it always does).
 *   Pro    $8 a month  5,000 units, about 2,500 lookups. Commercial use allowed.
 *
 * SETUP
 *   1. rapid.aerodatabox.com -> subscribe to a plan -> copy your RapidAPI key.
 *   2. Cloudflare -> Workers & Pages -> Create -> name it "flighttimes" ->
 *      Deploy -> Edit code -> paste THIS file -> Deploy.
 *   3. Storage & Databases -> KV -> create one called "flighttimes". Then in the
 *      Worker: Settings -> Bindings -> add KV namespace, variable name STORE.
 *   4. Settings -> Variables and Secrets -> add two SECRETS:
 *        AERODATABOX_KEY   the RapidAPI key
 *        SCREEN_CODE       a long password you make up (12 characters or more)
 *   5. Open <worker>/health. key, store and code should all say true.
 *   6. Put the Worker's address in config.js as flightStatusUrl.
 *   7. On each of your screens open planes.html#times=<SCREEN_CODE> once.
 *   On Pro: add the variable MAX_PER_DAY = 80. To let every visitor see times,
 *   also add PUBLIC = 1. Without it, only screens with the code get answers.
 *
 * STAYING INSIDE THE PLAN
 *   MAX_PER_DAY (default 6, so at most 186 in any 31 days) is counted in STORE
 *   BEFORE each lookup. By the day, because a plan's month need not start on the
 *   1st. No STORE, or a failed count, means no lookup: it fails closed. Two
 *   lookups in the same instant can count as one, so it is close, not exact.
 *   An answer is kept 30 minutes and shared by every screen.
 *
 * ROUTES
 *   GET /flight?cs=UAL2202&reg=N38467&hex=a46d70&air=1   header X-Screen-Code
 *     -> { ok, flight: {...} | null, at }
 *   GET /health
 */
const HOST = "aerodatabox.p.rapidapi.com";
const ORIGINS = ["https://transitproject.online", "https://www.transitproject.online"];
const KEEP_S = 1800;

const allowed = o => ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || "");
const reply = (o, status, origin) => new Response(JSON.stringify(o), { status: status || 200, headers: {
  "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin",
  "Access-Control-Allow-Origin": allowed(origin) ? origin : ORIGINS[0], "Access-Control-Allow-Headers": "X-Screen-Code", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Max-Age": "86400" } });

/* Compares every character, so timing does not say how much of a guess was right. */
function same(a, b) { a = String(a || ""); b = String(b || ""); let d = a.length ^ b.length; for (let i = 0; i < b.length; i++) d |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i); return d === 0; }

const ms = d => { const t = d && d.utc ? Date.parse(String(d.utc).replace(" ", "T")) : NaN; return isFinite(t) ? t : 0; };        // "2026-12-30 23:05Z"
const best = e => ms(e && e.revisedTime) || ms(e && e.runwayTime) || ms(e && e.scheduledTime);
const tail = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
/* The same callsign can fly more than one leg. This plane must be the one named,
   when the answer names one, and the clock must fit. No match means no answer:
   another leg's times would be worse than none. */
export function pickLeg(list, reg, hex, air, now) {
  const H = 3600000;
  return (Array.isArray(list) ? list : []).filter(f => {
    if (!f || !f.departure || !f.arrival || /^Canceled/.test(f.status || "")) return false;
    const c = f.aircraft || {}; if (c.modeS && hex ? tail(c.modeS) !== tail(hex) : c.reg && reg && tail(c.reg) !== tail(reg)) return false;
    const out = best(f.departure), inn = best(f.arrival); if (!out) return false;
    if (air) return f.status !== "Arrived" && out < now + H / 2 && now - out < 20 * H && (!inn || now - inn < 6 * H);
    return Math.min(Math.abs(out - now), inn ? Math.abs(inn - now) : Infinity) < 3 * H;
  }).sort((a, b) => Math.abs(best(a.departure) - now) - Math.abs(best(b.departure) - now))[0] || null;
}
export function slim(f, air) {
  if (!f) return null;
  const end = (e, done) => {
    const a = e.airport || {}, was = ms(e.scheduledTime), rev = ms(e.revisedTime), run = ms(e.runwayTime), l = a.location || {};
    return { code: a.iata || a.icao || "", city: a.municipalityName || a.shortName || a.name || "", tz: a.timeZone || "", lat: typeof l.lat === "number" ? l.lat : null, lon: typeof l.lon === "number" ? l.lon : null,
      scheduled: was || null, time: rev || run || was || null, live: !!(rev || run), done: !!(done && (rev || run)),
      late: was && rev ? Math.round((rev - was) / 60000) : null,                   // never from the runway time: the schedule is gate to gate
      terminal: e.terminal || "", gate: e.gate || "" };
  };
  return { status: f.status || "", diverted: f.status === "Diverted", bags: f.arrival.baggageBelt || "", from: end(f.departure, air || /^(EnRoute|Departed|Approaching|Arrived|Diverted)$/.test(f.status || "")), to: end(f.arrival, f.status === "Arrived") };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get("Origin") || "", open = String(env.PUBLIC || "") === "1";
    if (req.method === "OPTIONS") return reply({}, 200, origin);
    if (req.method !== "GET") return reply({ ok: false, error: "GET only" }, 405, origin);
    if (url.pathname === "/health") return reply({ ok: true, key: !!env.AERODATABOX_KEY, store: !!env.STORE, code: String(env.SCREEN_CODE || "").length >= 12, public: open }, 200, origin);
    if (url.pathname !== "/flight") return reply({ ok: false, error: "not found" }, 404, origin);
    if (!allowed(origin)) return reply({ ok: false, error: "not from here" }, 403, origin);
    if (!open && !(String(env.SCREEN_CODE || "").length >= 12 && same(req.headers.get("X-Screen-Code"), env.SCREEN_CODE))) return reply({ ok: false, error: "code" }, 401, origin);
    if (!env.AERODATABOX_KEY || !env.STORE) return reply({ ok: false, error: "not set up" }, 503, origin);

    const q = k => String(url.searchParams.get(k) || "").toUpperCase(), cs = q("cs"), reg = q("reg"), hex = q("hex"), air = q("air") !== "0";
    if (!/^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/.test(cs) || !/^[A-Z0-9-]{0,10}$/.test(reg) || !/^([0-9A-F]{6})?$/.test(hex)) return reply({ ok: false, error: "bad flight" }, 400, origin);

    const now = Date.now(), key = "f:" + cs + ":" + (hex || reg) + ":" + (air ? 1 : 0);
    try { const had = await env.STORE.get(key); if (had) return reply(JSON.parse(had), 200, origin); } catch (_) {}

    const day = "used:" + new Date(now).toISOString().slice(0, 10), max = Number(env.MAX_PER_DAY || 6);
    try {
      const n = Number(await env.STORE.get(day)) || 0;
      if (!(n < max)) return reply({ ok: false, error: "day" }, 429, origin);
      await env.STORE.put(day, String(n + 1), { expirationTtl: 3 * 86400 });
    } catch (_) { return reply({ ok: false, error: "count" }, 503, origin); }

    let list = [];
    try {
      const r = await fetch("https://" + HOST + "/flights/callsign/" + cs + "?withAircraftImage=false&withLocation=false&withFlightPlan=false", { headers: { "X-RapidAPI-Key": env.AERODATABOX_KEY, "X-RapidAPI-Host": HOST, Accept: "application/json" } });
      if (r.status !== 204 && r.status !== 404) { if (!r.ok) return reply({ ok: false, error: "aerodatabox " + r.status }, 502, origin); list = await r.json(); }
    } catch (_) { return reply({ ok: false, error: "aerodatabox" }, 502, origin); }
    const out = { ok: true, flight: slim(pickLeg(list, reg, hex, air, now), air), at: now };
    try { await env.STORE.put(key, JSON.stringify(out), { expirationTtl: KEEP_S }); } catch (_) {}
    return reply(out, 200, origin);
  }
};
