/* ============================================================================
   train-map-lite.js — the train map without the street map.

   The detailed map is MapLibre 6, which needs a 2021-or-later browser, WebGL 2
   and module workers. A Facebook Portal, an old tablet or a television may have
   none of those, and a board that cannot draw its map draws nothing. This is
   the same view (lines, stations, trains) on two plain canvases: no WebGL, no
   tiles, nothing to download, and next to no work per frame.

   It answers the handful of MapLibre calls train-map.js makes, so the engine
   does not care which one it has. Also offered as a look: "Lines only".
   ============================================================================ */
(function () {
  "use strict";
  const TILE = 512, rad = Math.PI / 180;
  const mx = lon => (lon + 180) / 360, my = lat => (1 - Math.log(Math.tan(lat * rad) + 1 / Math.cos(lat * rad)) / Math.PI) / 2;
  const lonOf = x => x * 360 - 180, latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / rad;

  class TBLiteMap {
    constructor(box, view) {
      this.lite = true; this.box = box; this.on_ = {}; this.view = { x: mx(view.center[0]), y: my(view.center[1]), z: view.zoom };
      this.min = 7; this.max = 18; this.base = document.createElement("canvas"); this.base.className = "train-canvas"; this.base.style.pointerEvents = "auto";
      box.appendChild(this.base); this.lines = []; this.dirty = true; this.hands();
      this.onsize = () => { this.dirty = true; this.fire("resize"); }; addEventListener("resize", this.onsize);
    }
    on(k, f) { (this.on_[k] || (this.on_[k] = [])).push(f); return this; }
    fire(k, e) { (this.on_[k] || []).forEach(f => f(e || {})); }
    remove() { removeEventListener("resize", this.onsize); this.box.innerHTML = ""; this.on_ = {}; }
    getContainer() { return this.box; }
    getCanvas() { return this.base; }
    getCanvasContainer() { return this.box; }
    getZoom() { return this.view.z; }
    getCenter() { return { lng: lonOf(this.view.x), lat: latOf(this.view.y) }; }
    size() { return TILE * Math.pow(2, this.view.z); }
    project(p) { const s = this.size(); return { x: (mx(p[0]) - this.view.x) * s + this.box.clientWidth / 2, y: (my(p[1]) - this.view.y) * s + this.box.clientHeight / 2 }; }
    getBounds() {
      const s = this.size(), w = this.box.clientWidth / 2 / s, h = this.box.clientHeight / 2 / s, v = this.view;
      return { getWest: () => lonOf(v.x - w), getEast: () => lonOf(v.x + w), getNorth: () => latOf(v.y - h), getSouth: () => latOf(v.y + h) };
    }
    jumpTo(o) {
      if (!o.quiet) this.anim = null;
      if (o.center) { const c = o.center; this.view.x = mx(c[0] != null ? c[0] : c.lng); this.view.y = my(c[1] != null ? c[1] : c.lat); }
      if (o.zoom != null) this.view.z = Math.max(this.min, Math.min(this.max, o.zoom));
      this.dirty = true;
    }
    easeTo(o) {
      const c = o.center || [lonOf(this.view.x), latOf(this.view.y)];
      this.anim = { t0: performance.now(), ms: o.duration || 1500, a: Object.assign({}, this.view), b: { x: mx(c[0]), y: my(c[1]), z: o.zoom == null ? this.view.z : o.zoom } };
      this.fire("movestart");
    }
    tick(now) {
      const m = this.anim; if (!m) return;
      const p = Math.min(1, (now - m.t0) / m.ms), e = p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      ["x", "y", "z"].forEach(k => { this.view[k] = m.a[k] + (m.b[k] - m.a[k]) * e; }); this.dirty = true;
      if (p >= 1) { this.anim = null; this.fire("moveend"); }
    }
    hands() {
      const el = this.base, at = new Map(); let far = 0, moved = 0, spread = 0;
      const here = e => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      const zoomAt = (p, dz) => {
        const z = Math.max(this.min, Math.min(this.max, this.view.z + dz)), s0 = this.size(), dx = p.x - this.box.clientWidth / 2, dy = p.y - this.box.clientHeight / 2;
        this.view.x += dx / s0; this.view.y += dy / s0; this.view.z = z; const s1 = this.size(); this.view.x -= dx / s1; this.view.y -= dy / s1; this.dirty = true;
      };
      el.style.touchAction = "none";
      el.addEventListener("pointerdown", e => { at.set(e.pointerId, here(e)); moved = at.size > 1 ? 99 : 0; spread = 0; this.anim = null; try { el.setPointerCapture(e.pointerId); } catch (_) {} });
      el.addEventListener("pointermove", e => {
        if (!at.has(e.pointerId)) { this.fire("mousemove", { point: here(e) }); return; }
        const was = at.get(e.pointerId), is = here(e); at.set(e.pointerId, is);
        if (at.size === 1) {
          far = Math.hypot(is.x - was.x, is.y - was.y); if (moved < 6 && moved + far >= 6) this.fire("dragstart"); moved += far;
          if (moved >= 6) { const s = this.size(); this.view.x -= (is.x - was.x) / s; this.view.y -= (is.y - was.y) / s; this.dirty = true; }
        } else {
          const [a, b] = [...at.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
          if (spread) zoomAt({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, Math.log2(d / spread)); spread = d;
        }
      });
      const up = e => { if (!at.delete(e.pointerId)) return; spread = 0; if (e.type === "pointerup" && moved < 6) this.fire("click", { point: here(e) }); };
      el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
      el.addEventListener("wheel", e => { e.preventDefault(); this.fire("dragstart"); zoomAt(here(e), -e.deltaY / 400); }, { passive: false });
      this.zoomAt = zoomAt;
    }
    /* lines: [{key,color,rail,pts}]  stops: [{name,lon,lat,keys,tram}] */
    setNetwork(lines, stops) {
      const m = p => [mx(p[0]), my(p[1])];
      this.lines = lines.slice().sort((a, b) => b.rail - a.rail).map(l => ({ key: l.key, color: l.color, bright: l.bright, pts: l.pts.map(m) }));
      this.stops = stops.map(s => ({ name: s.name, keys: s.keys, tram: s.tram, at: m([s.lon, s.lat]) })); this.dirty = true;
    }
    paint(k, off, focus) {
      if (!this.dirty) return; this.dirty = false;
      const w = this.box.clientWidth, h = this.box.clientHeight, c = this.base;
      if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); c.style.width = w + "px"; c.style.height = h + "px"; }
      const g = c.getContext("2d"), s = this.size(), ox = w / 2 - this.view.x * s, oy = h / 2 - this.view.y * s, z = this.view.z;
      const day = !!window.TBTheme && TBTheme.day(), bg = day ? "#F3F4F6" : "#0F1115";
      g.setTransform(k, 0, 0, k, 0, 0); g.fillStyle = bg; g.fillRect(0, 0, w, h); g.lineCap = g.lineJoin = "round";
      g.lineWidth = z < 11 ? 2 : z < 14 ? 2 + (z - 11) * .9 : 4.7 + (z - 14) * 1.4;
      this.lines.forEach(l => {
        if (off.has(l.key)) return;
        g.globalAlpha = focus && l.key !== focus ? .22 : 1; g.strokeStyle = focus && l.key === focus ? l.bright : l.color; g.beginPath(); let lx = 0, ly = 0, out = true;
        l.pts.forEach((p, i) => { const x = p[0] * s + ox, y = p[1] * s + oy;
          const gone = Math.max(x, lx) < -20 || Math.min(x, lx) > w + 20 || Math.max(y, ly) < -20 || Math.min(y, ly) > h + 20;
          if (!i) out = true; else if (gone) out = true; else { if (out) g.moveTo(lx, ly); g.lineTo(x, y); out = false; } lx = x; ly = y; });
        g.stroke();
      });
      g.globalAlpha = 1; if (z < 11) return;
      g.font = "12px 'IBM Plex Sans', system-ui, sans-serif"; g.textBaseline = "middle"; const used = [];
      this.stops.forEach(t => {
        if (t.tram && z < 13 || t.keys.every(x => off.has(x)) || focus && t.keys.indexOf(focus) < 0) return;
        const x = t.at[0] * s + ox, y = t.at[1] * s + oy; if (x < -90 || y < 0 || x > w || y > h) return;
        g.beginPath(); g.arc(x, y, z < 13 ? 1.6 : Math.min(5.5, 2.6 + (z - 13)), 0, 7); g.fillStyle = bg; g.fill(); g.strokeStyle = day ? "#4a5362" : "#c3cfdd"; g.lineWidth = z < 13 ? .8 : 1.5; g.stroke();
        if (z < 12.6) return;
        const tw = g.measureText(t.name).width; if (used.some(u => Math.abs(u[1] - y) < 15 && x < u[0] + u[2] + 8 && x + tw + 8 > u[0])) return;
        used.push([x, y, tw + 10]); g.fillStyle = day ? "#1c222c" : "#c9d4e2"; g.fillText(t.name, x + 9, y);
      });
    }
  }
  window.TBLiteMap = TBLiteMap;
})();
