/* ============================================================================
   plane-radar.js — the plane map as a radar scope, without the street map.

   For the "Radar" look, and for devices that cannot run MapLibre (it needs a
   2021-or-later browser, WebGL 2 and module workers; a Facebook Portal or an
   older television may have none of them). One plain canvas: range rings,
   runways, airport codes and a turning sweep. No tiles, nothing to download.
   It answers the handful of MapLibre calls plane-map.js makes.
   ============================================================================ */
(function () {
  "use strict";
  const TILE = 512, RAD = Math.PI / 180;
  const mx = lon => (lon + 180) / 360, my = lat => (1 - Math.log(Math.tan(lat * RAD) + 1 / Math.cos(lat * RAD)) / Math.PI) / 2;
  const lonOf = x => x * 360 - 180, latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;

  class TBPlaneRadar {
    constructor(box, o) {
      this.lite = true; this.box = box; this.heard = {}; this.x = mx(o.center[0]); this.y = my(o.center[1]); this.z = o.zoom; this.airports = [];
      this.base = document.createElement("canvas"); this.base.className = "plane-canvas"; this.base.style.pointerEvents = "auto"; this.base.style.touchAction = "none"; box.appendChild(this.base);
      this.onsize = () => this.fire("resize"); addEventListener("resize", this.onsize); this.hands();
    }
    on(k, f) { (this.heard[k] || (this.heard[k] = [])).push(f); return this; }
    fire(k, e) { (this.heard[k] || []).forEach(f => f(e || {})); }
    remove() { removeEventListener("resize", this.onsize); this.box.innerHTML = ""; this.heard = {}; }
    getContainer() { return this.box; } getCanvas() { return this.base; } getCanvasContainer() { return this.box; }
    getZoom() { return this.z; } getCenter() { return { lng: lonOf(this.x), lat: latOf(this.y) }; }
    world() { return TILE * Math.pow(2, this.z); }
    project(p) { const s = this.world(); return { x: (mx(p[0]) - this.x) * s + this.box.clientWidth / 2, y: (my(p[1]) - this.y) * s + this.box.clientHeight / 2 }; }
    jumpTo(o) { if (!o.quiet) this.anim = null; if (o.center) { this.x = mx(o.center[0]); this.y = my(o.center[1]); } if (o.zoom != null) this.z = Math.max(6, Math.min(16, o.zoom)); }
    easeTo(o) {
      const c = o.center || [lonOf(this.x), latOf(this.y)];
      this.anim = { t0: performance.now(), ms: o.duration || 1500, a: [this.x, this.y, this.z], b: [mx(c[0]), my(c[1]), o.zoom == null ? this.z : o.zoom] }; this.fire("movestart");
    }
    tick(now) {
      const m = this.anim; if (!m) return; const p = Math.max(0, Math.min(1, (now - m.t0) / m.ms)), e = p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      [this.x, this.y, this.z] = m.a.map((v, i) => v + (m.b[i] - v) * e); if (p >= 1) { this.anim = null; this.fire("moveend"); }
    }
    setAirports(list, city) { this.airports = list; this.city = city; }
    zoomAt(p, dz) {
      const z = Math.max(6, Math.min(16, this.z + dz)), dx = p.x - this.box.clientWidth / 2, dy = p.y - this.box.clientHeight / 2, s0 = this.world();
      this.x += dx / s0; this.y += dy / s0; this.z = z; const s1 = this.world(); this.x -= dx / s1; this.y -= dy / s1;
    }
    hands() {
      const el = this.base, at = new Map(); let moved = 0, spread = 0; const here = e => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      el.addEventListener("pointerdown", e => { at.set(e.pointerId, here(e)); moved = at.size > 1 ? 99 : 0; spread = 0; this.anim = null; try { el.setPointerCapture(e.pointerId); } catch (_) {} });
      el.addEventListener("pointermove", e => {
        if (!at.has(e.pointerId)) { this.fire("mousemove", { point: here(e) }); return; }
        const was = at.get(e.pointerId), is = here(e); at.set(e.pointerId, is);
        if (at.size === 1) {
          const far = Math.hypot(is.x - was.x, is.y - was.y); if (moved < 6 && moved + far >= 6) this.fire("dragstart"); moved += far;
          if (moved >= 6) { const s = this.world(); this.x -= (is.x - was.x) / s; this.y -= (is.y - was.y) / s; }
        } else { const [a, b] = [...at.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (spread) this.zoomAt({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, Math.log2(d / spread)); spread = d; }
      });
      const up = e => { if (!at.delete(e.pointerId)) return; spread = 0; if (e.type === "pointerup" && moved < 6) this.fire("click", { point: here(e) }); };
      el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
      el.addEventListener("wheel", e => { e.preventDefault(); this.zoomAt(here(e), -e.deltaY / 400); }, { passive: false });
    }
    paint(k, wall, still) {
      const w = this.box.clientWidth, h = this.box.clientHeight, c = this.base, W = Math.round(w * k), H = Math.round(h * k);
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c.style.width = w + "px"; c.style.height = h + "px"; }
      const g = c.getContext("2d"); g.setTransform(k, 0, 0, k, 0, 0); const day = !!window.TBTheme && TBTheme.day(), P = day ? { bg: "#EEF3F1", sweep: "#00A78F", ring: "#B9CFC8", text: "#4C6E65", rwy: "#1F5D50", code: "#143D34" } : { bg: "#07110f", sweep: "#2fe0b0", ring: "#1d4a40", text: "#4f9583", rwy: "#a9f0dc", code: "#b9efe0" };
      g.fillStyle = P.bg; g.fillRect(0, 0, w, h); if (!this.city) return;
      const o = this.project([this.city.lon, this.city.lat]), nm = this.world() / (360 * 60 * Math.cos(this.city.lat * RAD)), R = 40 * nm;
      if (!still) {                                                    // the sweep, as thin wedges: conic gradients are too new for these devices
        const a = wall / 9000 * 2 * Math.PI % (2 * Math.PI) - Math.PI / 2; g.fillStyle = P.sweep;
        for (let i = 0; i < 26; i++) { g.globalAlpha = .15 * Math.pow(1 - i / 26, 2); g.beginPath(); g.moveTo(o.x, o.y); g.arc(o.x, o.y, R, a - (i + 1) * .034, a - i * .034 + .002); g.fill(); }
      }
      g.globalAlpha = 1; g.strokeStyle = P.ring; g.lineWidth = 1; g.font = "11px 'IBM Plex Sans', system-ui, sans-serif"; g.fillStyle = P.text; g.textAlign = "center"; g.textBaseline = "bottom";
      [10, 20, 30, 40].forEach(n => { g.beginPath(); g.arc(o.x, o.y, n * nm, 0, 7); g.stroke(); g.fillText(n + " nm", o.x, o.y - n * nm - 3); });
      g.beginPath(); for (let i = 0; i < 12; i++) { const s = Math.sin(i * Math.PI / 6), q = Math.cos(i * Math.PI / 6); g.moveTo(o.x + s * R, o.y - q * R); g.lineTo(o.x + s * R * (i % 3 ? .96 : .1), o.y - q * R * (i % 3 ? .96 : .1)); } g.stroke();
      g.strokeStyle = P.rwy; g.lineWidth = this.z < 9 ? 2 : this.z < 12 ? 3 : 7; g.textBaseline = "top"; g.font = "600 12px 'IBM Plex Sans', system-ui, sans-serif";
      if (!this.solo) this.airports.forEach(a => {                              // not over a whole route, where they pile up
        const p = this.project([a.lon, a.lat]); if (p.x < -80 || p.y < -80 || p.x > w + 80 || p.y > h + 80) return;
        g.beginPath(); a.rwy.forEach(r => { const q = this.project([r.a[1], r.a[0]]), s = this.project([r.b[1], r.b[0]]); g.moveTo(q.x, q.y); g.lineTo(s.x, s.y); }); g.stroke();
        g.fillStyle = P.code; g.fillText(a.iata, p.x, p.y + 11 + Math.max(0, this.z - 9) * 5);
      });
    }
  }
  window.TBPlaneRadar = TBPlaneRadar;
})();
