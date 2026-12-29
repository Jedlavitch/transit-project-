/* Sky — motion (styles in sky-motion.css).

   What moves, and what each movement is made of:

   1. EVERY PLANE FLIES. Between the 12 s position fixes each aircraft is
      carried along its own track at its own ground speed, and a new fix is
      eased in while it keeps moving. The Follow camera (sky-glass.js) and the
      airport view already did this for theirs; this covers everything else.
   2. THE MAP TRAVELS to a new flight instead of cutting to it, and that
      flight's route draws itself in from its origin.
   3. THE RADAR SWEEP turns inside your 30 nm ring (planes only).
   4. THE STARFIELD streams past the way the plane is really heading, faster
      for a faster plane, with a shooting star now and then. Starfield view only.

   The rest (moving route dashes, pulses, trails, the card's entrance) is CSS.

   Off entirely, leaving Sky exactly as still as it was, for anyone who asks
   their device for reduced motion and on low-effects screens (Echo Show, Fire
   TV: .tb-lowfx, set by keepalive.js). */
(function () {
  "use strict";
  var root = document.documentElement, glass = root.hasAttribute("data-sky-glass");
  var still = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var API = window.TBSkyMotion = { on: false, arm: function () {}, fly: null, flyTo: null, ahead: ahead };
  if (still.matches || root.classList.contains("tb-lowfx")) return;
  API.on = true;
  root.classList.add("sky-motion");

  var D = Math.PI / 180;
  function getMap() { try { return typeof miniMap !== "undefined" ? miniMap : null; } catch (e) { return null; } }
  function subject() { var s = window.__lastSubject; return s && s.posLL ? s : null; }
  function modeNow() { try { return mode; } catch (e) { return ""; } }
  function following() { return root.classList.contains("sg-following"); }

  /* Where something at f is after ms, on its own track and speed. */
  function ahead(f, ms) {
    if (!(f.gs > 30) || typeof f.trk !== "number") return { lat: f.lat, lon: f.lon };
    var d = f.gs * ms / 3600000, r = f.trk * D;
    return { lat: f.lat + d * Math.cos(r) / 60, lon: f.lon + d * Math.sin(r) / (60 * Math.cos(f.lat * D)) };
  }

  /* ---- 1. every plane flies ------------------------------------------------ */
  var tracks = {};          // "p" + hex, or the subject's id -> { fix, at, err, shown }
  function feed(key, lat, lon, gs, trk, now) {
    var t = tracks[key];
    if (!t) t = tracks[key] = { fix: { lat: lat, lon: lon, gs: gs, trk: trk }, at: now, err: null, shown: { lat: lat, lon: lon } };
    else if (t.fix.lat !== lat || t.fix.lon !== lon) {
      t.err = { lat: t.shown.lat - lat, lon: t.shown.lon - lon };
      // half a degree out is a different place, not a drift: go straight there
      if (Math.abs(t.err.lat) + Math.abs(t.err.lon) > 0.5 && modeNow() !== "iss") t.err = null;
      t.fix = { lat: lat, lon: lon, gs: gs, trk: trk }; t.at = now;
    }
    t.seen = now;
    return t;
  }
  function step(t, now) {
    // 40 s past the last fix it stops, rather than flying on into fiction
    var p = ahead(t.fix, Math.min(now - t.at, 40000));
    if (t.err) {
      var k = Math.min(1, (now - t.at) / 2500), left = 1 - k * k * (3 - 2 * k);
      p.lat += t.err.lat * left; p.lon += t.err.lon * left;
      if (k >= 1) t.err = null;
    }
    t.shown = p;
    return p;
  }
  /* Leaflet rounds a marker to whole pixels, which at these speeds reads as
     ticking. Place it to the quarter pixel, and only when that changes. */
  function place(m, marker, p) {
    var el = marker._icon; if (!el) return;
    marker._latlng = L.latLng(p.lat, p.lon);
    var pt = m.project(marker._latlng).subtract(m.getPixelOrigin());
    pt.x = Math.round(pt.x * 4) / 4; pt.y = Math.round(pt.y * 4) / 4;
    var was = L.DomUtil.getPosition(el);
    if (!was || was.x !== pt.x || was.y !== pt.y) L.DomUtil.setPosition(el, pt);
  }
  function fleetMarkers() { try { return miniFleetMk; } catch (e) { return null; } }
  function vehicle() { try { return miniVeh; } catch (e) { return null; } }

  var last = 0, trailAt = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (now - last < 33) return;
    last = now;
    var m = getMap();
    if (!m || m._animatingZoom || root.classList.contains("sg-airport-on")) return;
    var fm = fleetMarkers();
    if (fm) fm.forEach(function (mk, hex) { var t = tracks["p" + hex]; if (t) place(m, mk, step(t, now)); });
    var s = subject(), v = vehicle(), t = s && tracks[s.id];
    if (!t) return;
    var p = step(t, now);
    if (following()) return;                       // the Follow camera moves this one
    if (v) place(m, v, p);
    if (now - trailAt > 400) {                     // the trail ends at the plane, not at its last fix
      trailAt = now;
      try { if (miniTrail && miniTrailPts.length > 1) miniTrail.setLatLngs(miniTrailPts.slice(0, -1).concat([[p.lat, p.lon]])); } catch (e) {}
    }
  }
  requestAnimationFrame(frame);

  /* ---- 2. the map travels --------------------------------------------------- */
  var armed = false, flight = null, queued = null;
  function land(run) {
    var f = flight; if (!f) return;
    flight = null;
    clearTimeout(f.t); f.m.off("moveend", f.end);
    if (run) f.done();
  }
  API.arm = function () { armed = true; };
  API.flyTo = function (m, centre, zoom, ms, done) {
    land(false); queued = null;
    var f = flight = { m: m, done: done || function () {} };
    f.end = function () { if (flight === f) land(true); };
    m._stop();
    m.flyTo(centre, zoom, { duration: ms / 1000 });
    m.on("moveend", f.end);
    f.t = setTimeout(f.end, ms + 600);             // a hidden tab, or a flight something else cut short
  };
  /* Called by sky-glass.js wherever the page frames a flight. True: handled
     here. A re-frame that arrives mid-flight (the card settling to its new
     size) waits for the landing, so it doesn't cut the flight short. */
  API.fly = function (m, bounds, opts) {
    if (flight && !armed) { queued = [bounds, opts]; return true; }
    if (!armed) return false;
    armed = false;
    if (document.hidden || !m._loaded) return false;
    var to = m._getBoundsCenterZoom(bounds, opts), z = to.zoom;
    if (!isFinite(z)) return false;
    var move = m.project(to.center, m.getZoom()).distanceTo(m.project(m.getCenter(), m.getZoom()));
    if (move < 12 && Math.abs(z - m.getZoom()) < 0.2) return false;
    if (move > 6 * Math.max(m.getSize().x, m.getSize().y)) return false;     // another part of the world: cut
    API.flyTo(m, to.center, z, 1900, function () {
      var q = queued; queued = null;
      if (q) m.fitBounds(q[0], q[1]);
    });
    return true;
  };
  // A hand on the map ends the flight there and then.
  ["pointerdown", "mousedown", "touchstart", "wheel"].forEach(function (t) {
    document.addEventListener(t, function (e) {
      if (!flight || !e.target.closest || !e.target.closest("#miniMap")) return;
      queued = null; flight.m._stop(); land(true);
    }, { passive: true, capture: true });
  });

  /* A new route draws itself in. pathLength=1 makes the dash a fraction of the
     line, so it holds while the map is still flying and the line rescales. */
  function drawRoute(m) {
    var f = m.getContainer().querySelector("path.sky-flown"), g = m.getContainer().querySelector("path.sky-togo");
    if (f && f.animate) {
      f.setAttribute("pathLength", "1");
      var a = f.animate([{ strokeDasharray: "0 1" }, { strokeDasharray: "1 0" }], { duration: 1700, delay: 250, easing: "cubic-bezier(.45,0,.2,1)", fill: "backwards" });
      a.onfinish = a.oncancel = function () { f.removeAttribute("pathLength"); };
    }
    var k = m.getContainer().querySelector("path.sky-casing");
    [[k, 0], [g, 500]].forEach(function (x) {
      if (x[0] && x[0].animate) x[0].animate([{ opacity: 0 }, { opacity: 1 }], { duration: 900, delay: x[1], fill: "backwards" });
    });
  }

  /* ---- 3. the radar sweep --------------------------------------------------- */
  var sweep = null, sweepKey = "";
  function sizeSweep() {
    var m = getMap(); if (!m || !sweep || !sweep._icon) return;
    var d = sweep._icon.firstChild, a = sweep.getLatLng(), z = m.getZoom();
    var px = Math.abs(m.project([a.lat + sweep._nm / 60, a.lng], z).y - m.project(a, z).y) * 2;
    // too small to read as a sweep, or bigger than the screen: leave it out
    var ok = px >= 24 && px <= 1400;
    d.style.width = d.style.height = Math.round(px) + "px";
    d.style.marginLeft = d.style.marginTop = -Math.round(px) / 2 + "px";
    d.classList.toggle("on", ok);
  }
  function paintSweep(m) {
    var here = null, nm = 0, watching = false;
    try { here = loc; nm = CFG.radiusNm; watching = !!watch; } catch (e) {}
    var want = modeNow() === "planes" && here && typeof here.lat === "number" && nm && !watching;
    var key = want ? here.lat + "," + here.lon + "," + nm : "";
    if (key === sweepKey) return;
    sweepKey = key;
    if (sweep) { m.removeLayer(sweep); sweep = null; }
    if (!want) return;
    if (!m.getPane("skySweep")) {
      var pane = m.createPane("skySweep"); pane.style.zIndex = 390; pane.style.pointerEvents = "none";
      m.on("zoomstart", function () { if (sweep && sweep._icon) sweep._icon.firstChild.classList.remove("on"); });
      m.on("zoomend", sizeSweep);
    }
    sweep = L.marker([here.lat, here.lon], { pane: "skySweep", interactive: false, keyboard: false,
      icon: L.divIcon({ className: "sky-sweep-wrap", html: '<div class="sky-sweep"><i></i></div>', iconSize: [0, 0], iconAnchor: [0, 0] }) });
    sweep._nm = nm;
    sweep.addTo(m); sizeSweep();
  }

  /* ---- hook: every refresh goes through renderMiniMap ----------------------- */
  var orig = window.renderMiniMap, shownKey = null, rot = null, rotFor = null;
  if (typeof orig === "function") window.renderMiniMap = function (id, oLL, dLL, posLL, fleet) {
    var key = posLL ? id + (oLL && dLL ? "|route" : "") : null, fresh = key && key !== shownKey, first = shownKey === null;
    // The very first view just appears; after that, travel. (While following, the camera does it.)
    if (fresh && !first && !following()) armed = true;
    var r = orig.apply(this, arguments);
    try {
      if (key) shownKey = key;
      var m = getMap(); if (!m || !posLL) return r;
      var now = performance.now(), s = null;
      (fleet || []).forEach(function (v) {
        if (!v.hex || !v.ll) return;
        feed("p" + v.hex, v.ll.lat, v.ll.lon, v.gs, v.trk, now);
        if (v.hex === String(id).slice(1)) s = v;
      });
      var t = tracks[id] && s ? tracks[id] : feed(id, posLL.lat, posLL.lon, null, null, now);
      Object.keys(tracks).forEach(function (k) { if (now - tracks[k].seen > 90000) delete tracks[k]; });
      // The page has just put every marker back on its raw fix. Undo that before it is painted.
      var fm = fleetMarkers();
      if (!m._animatingZoom) {
        if (fm) fm.forEach(function (mk, hex) {
          var k = tracks["p" + hex]; if (k) place(m, mk, step(k, now));
          var tail = mk._icon && mk._v.gs > 60 ? Math.min(34, 8 + mk._v.gs / 18) : 0;
          if (mk._icon) mk._icon.style.setProperty("--tail", tail.toFixed(0) + "px");
        });
        if (vehicle() && !following()) place(m, vehicle(), step(t, now));
      }
      // Point the plane the way it is flying (Follow already does).
      var el = vehicle() && vehicle()._icon, svg = el && el.querySelector("svg");
      if (svg && !following()) {
        if (modeNow() === "planes" && s && typeof s.trk === "number") {
          rot = rotFor === id && rot != null ? rot + ((s.trk - rot) % 360 + 540) % 360 - 180 : s.trk;
          rotFor = id; svg.style.transform = "rotate(" + rot + "deg)";
        } else svg.style.transform = "";
      }
      if (fresh) drawRoute(m);
      paintSweep(m);
    } catch (e) { if (window.console) console.warn("sky-motion:", e); }
    return r;
  };

  /* ---- 4. the starfield ------------------------------------------------------ */
  if (!glass) (function () {
    var sky = document.getElementById("sky"), old = document.getElementById("stars");
    if (!sky || !old) return;
    var c = document.createElement("canvas"); c.id = "skyStars"; c.setAttribute("aria-hidden", "true");
    var g = c.getContext && c.getContext("2d"); if (!g) return;
    sky.insertBefore(c, old);
    root.classList.add("sky-stars");               // hides the fixed stars this replaces
    var W = 0, H = 0, dpr = 1, ink = "#dfe9ff", stars = [], vx = -3, vy = 0, was = 0, checkAt = 0, seen = true;
    var shot = null, shotAt = performance.now() + 9000 + Math.random() * 12000;
    function size() {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5); W = innerWidth; H = innerHeight;
      c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
    }
    size(); addEventListener("resize", size);
    for (var i = 0; i < 170; i++) {
      var z = Math.pow(Math.random(), 1.8);        // most are far away: small, dim and slow
      stars.push({ x: Math.random(), y: Math.random(), z: 0.2 + 0.8 * z, r: 0.55 + 1.15 * z,
        a: 0.3 + 0.45 * z, w: 0.8 + Math.random() * 1.7, ph: Math.random() * 6.28 });
    }
    function sky1(now) {
      requestAnimationFrame(sky1);
      if (now - was < 33) return;
      var dt = Math.min(0.1, (now - was) / 1000); was = now;
      if (now > checkAt) {
        checkAt = now + 2000;
        seen = getComputedStyle(sky).display !== "none" && !root.classList.contains("sg-airport-on");
        ink = (getComputedStyle(root).getPropertyValue("--city") || "").trim() || "#dfe9ff";
      }
      if (!seen) return;
      /* Up is north, as on the map: a plane heading east has the stars going
         west. 450 kt moves the nearest ones about 17 px a second. With no
         plane they keep a slow westward drift, as the real sky does. */
      var s = subject(), tx = -3, ty = 0;
      if (s && s.gsKt > 30 && typeof s.trkDeg === "number") {
        var v = 3 + s.gsKt / 32; tx = -Math.sin(s.trkDeg * D) * v; ty = Math.cos(s.trkDeg * D) * v;
      }
      var e = Math.min(1, dt * 0.7); vx += (tx - vx) * e; vy += (ty - vy) * e;    // a new heading is a turn, not a jerk
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      g.fillStyle = ink;
      for (var i = 0; i < stars.length; i++) {
        var q = stars[i];
        q.x = (q.x + vx * q.z * dt / W + 1) % 1; q.y = (q.y + vy * q.z * dt / H + 1) % 1;
        g.globalAlpha = q.a * (0.62 + 0.38 * Math.sin(now / 1000 * q.w + q.ph));
        g.beginPath(); g.arc(q.x * W, q.y * H, q.r, 0, 6.283); g.fill();
      }
      if (!shot && now > shotAt) {
        var dir = Math.random() < 0.5 ? 1 : -1, ang = (18 + Math.random() * 24) * D;
        shot = { x: W * (0.25 + Math.random() * 0.5), y: H * (0.05 + Math.random() * 0.3), dx: Math.cos(ang) * dir, dy: Math.sin(ang), t: now, len: Math.max(W, H) * 0.3 };
      }
      if (shot) {
        var k = (now - shot.t) / 1000;
        if (k >= 1) { shot = null; shotAt = now + 20000 + Math.random() * 35000; }
        else {
          var far = shot.len * (1 - (1 - k) * (1 - k)), tail = Math.max(0, far - shot.len * 0.38);
          var x1 = shot.x + shot.dx * far, y1 = shot.y + shot.dy * far, x0 = shot.x + shot.dx * tail, y0 = shot.y + shot.dy * tail;
          var gr = g.createLinearGradient(x0, y0, x1, y1);
          gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(1, "rgba(255,255,255,.95)");
          g.globalAlpha = Math.sin(Math.PI * Math.min(1, k * 1.05)); g.strokeStyle = gr; g.lineWidth = 1.8; g.lineCap = "round";
          g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
        }
      }
      g.globalAlpha = 1;
    }
    requestAnimationFrame(sky1);
  })();
})();
