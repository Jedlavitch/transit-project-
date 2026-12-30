/* Decodes GTFS-Realtime off the main thread for train-map.js. The MTA decoder
   uses BigInt for every number, and eight subway feeds in one go would drop
   frames on the page that is busy animating them. */
self.window = self;
importScripts("mta-live.js?v=4");
self.onmessage = async function (e) {
  const { id, urls } = e.data;
  const got = await Promise.allSettled(urls.map(async u => {
    const r = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return self.TBMta.decodeGtfsRt(new Uint8Array(await r.arrayBuffer()));
  }));
  const trips = [], gps = {}, cars = {}; let ok = 0;
  got.forEach(g => {
    if (g.status !== "fulfilled") return;
    ok++;
    g.value.vehicles.forEach(v => {
      if (v.lat && v.lon) gps[v.tripId] = [v.lon, v.lat];
      // WMATA writes the consist where a bus would have its plate: "8_7416-7417.7249-7248..." is eight cars.
      const n = parseInt(v.plate, 10); if (v.tripId && /^\d+_/.test(v.plate || "") && n > 0 && n < 13) cars[v.tripId] = n;
    });
    for (const trip in g.value.updates) {
      const u = g.value.updates[trip];
      if (u.cancelled) continue;
      const stops = u.stops.filter(s => s.timeSec && !s.skipped).map(s => [s.stopId, s.timeSec]);
      if (stops.length) trips.push({ trip, route: u.routeId || "", stops });
    }
  });
  self.postMessage({ id, ok, total: urls.length, trips, gps, cars });
};
