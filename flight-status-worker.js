/**
 * Flight times: a Cloudflare Worker that asks AeroDataBox, on RapidAPI.
 *
 * WHAT IT ANSWERS
 *   Scheduled and revised times, delay, terminal and gate for the plane somebody
 *   just tapped on the plane map. The live aircraft feed has none of that.
 *
 * WHY TAPPING IS UNLIMITED
 *   It does not look up the plane. It fetches an airport's whole board, 12 hours of
 *   departures and arrivals for the price of one lookup, keeps it, and answers
 *   every tap by every visitor from that. Only board refreshes are counted.
 *   A flight on no board gets a lookup of its own while the day's share lasts.
 *
 * PLANS (rapidapi.com, checked December 2026; a board or a flight is 2 units)
 *   Basic  free        400 units a month. MAX_PER_DAY 6: Washington's three
 *                      airports, twice a day. Not for commercial use.
 *   Pro    $8 a month  5,000 units. MAX_PER_DAY 80: every airport below, about
 *                      every 3 hours, and single flights. Commercial use allowed.
 *   Both stop at the limit instead of charging more.
 *
 * SETUP
 *   Worker "flighttimes" -> Settings: secret AERODATABOX_KEY (the RapidAPI key),
 *   KV namespace bound as STORE, and on Pro the variable MAX_PER_DAY = 80.
 *   Its address goes in config.js as flightStatusUrl. <worker>/health shows the
 *   state and today's count. SCREEN_CODE and PUBLIC are no longer used.
 *
 * STAYING INSIDE THE PLAN
 *   Every request to AeroDataBox is counted in STORE first, by the day, because a
 *   plan's month need not start on the 1st. No STORE, or a failed count, means no
 *   request. Two in the same instant can count as one, so it is close, not exact.
 *
 * ROUTES
 *   GET /flight?cs=UAL2202&reg=N38467&hex=a46d70&air=1&ap=KIAD,KDEN
 *     -> { ok, flight: {...} | null, at }   at: when AeroDataBox was asked
 *   GET /health
 */
const HOST = "aerodatabox.p.rapidapi.com";
const ORIGINS = ["https://transitproject.online", "https://www.transitproject.online"];
const H = 3600000, HOME = ["KDCA", "KIAD", "KBWI"];
/* Airports whose boards may be fetched: city, time zone, code if it is not the
   ICAO one less its K. A board leaves out its own airport. */
const E = "America/New_York", C = "America/Chicago", P = "America/Los_Angeles", D = "Europe/Berlin";
const AP = {
  KDCA: ["Washington", E], KIAD: ["Washington", E], KBWI: ["Baltimore", E], KPHL: ["Philadelphia", E], KJFK: ["New York", E], KLGA: ["New York", E], KEWR: ["Newark", E], KISP: ["Islip", E],
  KBOS: ["Boston", E], KPVD: ["Providence", E], KBDL: ["Hartford", E], KABE: ["Allentown", E], KACY: ["Atlantic City", E], KMDT: ["Harrisburg", E], KRIC: ["Richmond", E], KORF: ["Norfolk", E],
  KATL: ["Atlanta", E], KCLT: ["Charlotte", E], KMIA: ["Miami", E], KMCO: ["Orlando", E], KORD: ["Chicago", C], KMDW: ["Chicago", C], KDFW: ["Dallas", C], KDEN: ["Denver", "America/Denver"], KSEA: ["Seattle", P],
  KLAX: ["Los Angeles", P], KBUR: ["Burbank", P], KLGB: ["Long Beach", P], KONT: ["Ontario", P], KSNA: ["Santa Ana", P], KSFO: ["San Francisco", P], KOAK: ["Oakland", P], KSJC: ["San Jose", P],
  EDDF: ["Frankfurt", D, "FRA"], EDDK: ["Cologne", D, "CGN"], EDDL: ["Düsseldorf", D, "DUS"], EDDM: ["Munich", D, "MUC"], EDDS: ["Stuttgart", D, "STR"], EGLL: ["London", "Europe/London", "LHR"], EHAM: ["Amsterdam", "Europe/Amsterdam", "AMS"], EHRD: ["Rotterdam", "Europe/Amsterdam", "RTM"],
  LFPG: ["Paris", "Europe/Paris", "CDG"], LFSB: ["Basel", "Europe/Zurich", "BSL"], LIRF: ["Rome", "Europe/Rome", "FCO"], LIRA: ["Rome", "Europe/Rome", "CIA"], LSZH: ["Zurich", "Europe/Zurich", "ZRH"]
};

const allowed = o => ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || "");
const reply = (o, status, origin) => new Response(JSON.stringify(o), { status: status || 200, headers: {
  "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin",
  "Access-Control-Allow-Origin": allowed(origin) ? origin : ORIGINS[0], "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Max-Age": "86400" } });

const ms = d => { const t = d && d.utc ? Date.parse(String(d.utc).replace(" ", "T")) : NaN; return isFinite(t) ? t : 0; };        // "2026-12-30 23:05Z"
const best = e => ms(e && e.revisedTime) || ms(e && e.runwayTime) || ms(e && e.scheduledTime);
const tail = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
/* The same callsign can fly more than one leg. This plane must be the one named,
   when the answer names one, and the clock must fit. No match means no answer:
   another leg's times would be worse than none. */
export function pickLeg(list, reg, hex, air, now) {
  return (Array.isArray(list) ? list : []).filter(f => {
    if (!f || !f.departure || !f.arrival || /^Canceled/.test(f.status || "")) return false;
    const c = f.aircraft || {}; if (c.modeS && hex ? tail(c.modeS) !== tail(hex) : c.reg && reg && tail(c.reg) !== tail(reg)) return false;
    const out = best(f.departure), inn = best(f.arrival); if (!out) return false;
    if (air) return f.status !== "Arrived" && out < now + H / 2 && now - out < 20 * H && (!inn || now - inn < 6 * H);
    return Math.min(Math.abs(out - now), inn ? Math.abs(inn - now) : Infinity) < 3 * H;
  }).sort((a, b) => Math.abs(best(a.departure) - now) - Math.abs(best(b.departure) - now))[0] || null;
}
export function slim(f, air, now) {
  if (!f) return null;
  const end = (e, done) => {
    const a = e.airport || {}, was = ms(e.scheduledTime), rev = ms(e.revisedTime), run = ms(e.runwayTime), l = a.location || {};
    return { code: a.iata || a.icao || "", city: a.municipalityName || a.shortName || a.name || "", tz: a.timeZone || "", lat: typeof l.lat === "number" ? l.lat : null, lon: typeof l.lon === "number" ? l.lon : null,
      scheduled: was || null, time: rev || run || was || null, live: !!(rev || run), done: !!(done && (rev || run)),
      late: was && rev ? Math.round((rev - was) / 60000) : null,                   // never from the runway time: the schedule is gate to gate
      terminal: e.terminal || "", gate: e.gate || "" };
  };
  const from = end(f.departure, air || /^(EnRoute|Departed|Approaching|Arrived|Diverted)$/.test(f.status || ""));
  if (air && from.live && from.time > now + 180000) Object.assign(from, { time: from.scheduled, live: false, done: false, late: null });        // it is in the air, so a later departure time is out of date
  return { status: f.status || "", diverted: f.status === "Diverted", bags: f.arrival.baggageBelt || "", from, to: end(f.arrival, f.status === "Arrived") };
}

/* One board entry, cut to what pickLeg and slim read. Boards name the other
   airport and leave out their own. A callsign can be missing; the airline and
   flight number then give the usual one. */
export function trim(f, own) {
  const t = d => d && d.utc ? { utc: d.utc } : undefined, a = f.aircraft || {}, num = /(\d+[A-Z]?)\s*$/.exec(String(f.number || "").toUpperCase());
  const end = e => { e = e || {}; const x = e.airport || {}, me = !x.iata && !x.icao; return {
    airport: me ? { iata: AP[own][2] || own.slice(1), icao: own, municipalityName: AP[own][0], timeZone: AP[own][1] } : { iata: x.iata, icao: x.icao, municipalityName: x.municipalityName || x.shortName || x.name, timeZone: x.timeZone, location: x.location },
    scheduledTime: t(e.scheduledTime), revisedTime: t(e.revisedTime), runwayTime: t(e.runwayTime), terminal: e.terminal, gate: e.gate, baggageBelt: e.baggageBelt }; };
  return { radio: !!f.callSign, cs: tail(f.callSign) || (f.airline && f.airline.icao && num ? tail(f.airline.icao + num[1]) : ""), status: f.status, aircraft: { reg: a.reg, modeS: a.modeS }, departure: end(f.departure), arrival: end(f.arrival) };
}
/* This plane on a board. By callsign first. A board can be hours old and the
   aircraft swapped since, so a lone leg whose clock fits is taken as well. By tail
   only for a leg already under way: a plane flies several in a day. */
export function onBoard(legs, cs, reg, hex, air, now) {
  const mine = legs.filter(l => l.cs && l.cs === cs), hit = pickLeg(mine, reg, hex, air, now); if (hit) return hit;
  const fits = l => { const o = best(l.departure), i = best(l.arrival); return o && o < now + H / 2 && (!i || i > now - 2 * H); };
  const lone = mine.filter(fits); if (lone.length === 1) return pickLeg(lone, "", "", air, now);
  if (!air) return null;
  return pickLeg(legs.filter(l => (hex && tail(l.aircraft.modeS) === hex || reg && tail(l.aircraft.reg) === tail(reg)) && fits(l) && best(l.departure) <= now), reg, hex, air, now);
}
/* Keep yesterday's long flights: they left before the new board starts. */
export function merge(fresh, old, now) {
  const id = l => l.cs + "|" + ms(l.departure.scheduledTime), have = new Set(fresh.map(id));
  return fresh.concat((old || []).filter(l => !have.has(id(l)) && best(l.departure) > now - 18 * H && (!best(l.arrival) || best(l.arrival) > now - 2 * H)));
}

const max = env => Number(env.MAX_PER_DAY || 6), pro = env => max(env) >= 30, dayOf = now => new Date(now).toISOString().slice(0, 10);
/* Counts one request before it is made. false: today's share is spent. Throws
   when it cannot count, and then nothing is asked. */
async function spend(env, now, solo) {
  const day = dayOf(now), n = Number(await env.STORE.get("used:" + day)) || 0; if (!(n < max(env))) return false;
  if (solo) { const s = Number(await env.STORE.get("solo:" + day)) || 0; if (!(s < Math.floor(max(env) * .35))) return false; await env.STORE.put("solo:" + day, String(s + 1), { expirationTtl: 3 * 86400 }); }
  await env.STORE.put("used:" + day, String(n + 1), { expirationTtl: 3 * 86400 }); return true;
}
async function ask(env, path) {
  const r = await fetch("https://" + HOST + path, { headers: { "X-RapidAPI-Key": env.AERODATABOX_KEY, "X-RapidAPI-Host": HOST, Accept: "application/json" } });
  if (r.status === 204 || r.status === 404) return null; if (!r.ok) throw new Error("aerodatabox " + r.status); return r.json();
}
/* Returns the new board, or null when it may not or need not be fetched now. */
async function refresh(env, ap, old, now) {
  if (await env.STORE.get("busy:" + ap)) return null;
  await env.STORE.put("busy:" + ap, "1", { expirationTtl: 60 });
  if (!await spend(env, now)) return null;                                          // spent: not trouble, just no newer board today
  let j; try { j = await ask(env, "/flights/airports/icao/" + ap + "?offsetMinutes=-180&durationMinutes=720&direction=Both&withLeg=true&withCancelled=true&withCodeshared=false&withCargo=true&withPrivate=false&withLocation=false"); }
  catch (e) { await env.STORE.put("busy:" + ap, "1", { expirationTtl: 600 }); throw e; }
  const legs = [].concat(j && j.departures || [], j && j.arrivals || []).map(f => trim(f, ap)), b = { at: now, legs: merge(legs, old && old.legs, now) };
  await env.STORE.put("board:" + ap, JSON.stringify(b), { expirationTtl: 86400 }); return b;
}

/* What each kept board holds: minutes old, flights, how many name the radio callsign, how many the tail. */
async function state(env, now) {
  const o = {}; for (const a of Object.keys(AP)) { try { const t = await env.STORE.get("board:" + a), b = t && JSON.parse(t); if (b) o[a] = [Math.round((now - b.at) / 60000), b.legs.length, b.legs.filter(l => l.radio).length, b.legs.filter(l => l.aircraft.reg || l.aircraft.modeS).length]; } catch (_) {} } return o;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get("Origin") || "", now = Date.now();
    if (req.method === "OPTIONS") return reply({}, 200, origin);
    if (req.method !== "GET") return reply({ ok: false, error: "GET only" }, 405, origin);
    if (url.pathname === "/health") { let used = null; try { used = Number(await env.STORE.get("used:" + dayOf(now))) || 0; } catch (_) {} return reply({ ok: true, key: !!env.AERODATABOX_KEY, store: !!env.STORE, used, max: max(env), airports: pro(env) ? "all" : HOME.join(), ...(url.searchParams.get("boards") ? { boards: await state(env, now) } : {}) }, 200, origin); }
    if (url.pathname !== "/flight") return reply({ ok: false, error: "not found" }, 404, origin);
    if (!allowed(origin)) return reply({ ok: false, error: "not from here" }, 403, origin);
    if (!env.AERODATABOX_KEY || !env.STORE) return reply({ ok: false, error: "not set up" }, 503, origin);

    const q = k => String(url.searchParams.get(k) || "").toUpperCase(), cs = q("cs"), reg = q("reg"), hex = q("hex"), air = q("air") !== "0";
    if (!/^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/.test(cs) || !/^[A-Z0-9-]{0,10}$/.test(reg) || !/^([0-9A-F]{6})?$/.test(hex)) return reply({ ok: false, error: "bad flight" }, 400, origin);
    const aps = [...new Set(q("ap").split(","))].filter(a => Object.hasOwn(AP, a) && (pro(env) || HOME.includes(a))).slice(0, 3), boards = {}; let trouble = "";
    const answer = (f, at) => reply({ ok: true, flight: slim(f, air, now), at }, 200, origin), look = b => b && onBoard(b.legs, cs, reg, hex, air, now);
    try {
      const used = Number(await env.STORE.get("used:" + dayOf(now))) || 0, calm = pro(env) && used < 10 + max(env) * (now % 86400000) / 86400000, keep = !pro(env) ? 11 * H : calm ? 3 * H : 7 * H;          // calm: today's share is lasting
      for (const a of aps) { const t = await env.STORE.get("board:" + a); boards[a] = t ? JSON.parse(t) : null; }
      const fresh = a => boards[a] && now - boards[a].at < keep;
      for (const a of aps) if (fresh(a)) { const f = look(boards[a]); if (f) return answer(f, boards[a].at); }
      for (const a of aps) if (!fresh(a)) {
        try { const b = await refresh(env, a, boards[a], now); if (b) boards[a] = b; else if (!boards[a] && used < max(env)) trouble = "busy"; } catch (e) { trouble = String(e.message || e); }
        const f = look(boards[a]); if (f) return answer(f, boards[a].at);
      }
      /* Not found. Many airlines, most in Europe, fly under a radio name unlike the
         flight number, and a board learns it (and the tail) only near departure. A
         newer board costs the same as looking up this one flight and helps everybody. */
      const old = calm && aps.find(a => boards[a] && now - boards[a].at > 40 * 60000);
      if (old) { try { const b = await refresh(env, old, boards[old], now); if (b) boards[old] = b; } catch (_) {} const f = look(boards[old]); if (f) return answer(f, boards[old].at); }
      if (pro(env)) {
        const key = "f:" + cs + ":" + (hex || reg) + ":" + (air ? 1 : 0), had = await env.STORE.get(key); if (had) return reply(JSON.parse(had), 200, origin);
        if (await spend(env, now, true)) {
          const out = { ok: true, flight: slim(pickLeg(await ask(env, "/flights/callsign/" + cs + "?withAircraftImage=false&withLocation=false&withFlightPlan=false"), reg, hex, air, now), air, now), at: now };
          await env.STORE.put(key, JSON.stringify(out), { expirationTtl: 1800 }); return reply(out, 200, origin);
        }
      }
    } catch (e) { trouble = String(e && e.message || e); }
    return trouble ? reply({ ok: false, error: trouble.slice(0, 60) }, 503, origin) : reply({ ok: true, flight: null, at: now }, 200, origin);
  }
};
