/* features.js — More: every feature, in one panel, the same on every view.

   The header's row holds the five ways to watch a city. Everything else the
   project does was scattered: some in the board's own More menu, some in Sky's,
   some a button inside a map's side panel, some only in Settings, and some with
   no link at all. This is the one list. view-switch.js loads it and points the
   More button of every view here; the homepage opens it too.

   ADD A FEATURE by adding one line to LIST. Its fields:
     n name · d what it does, in a few words · i icon · k extra search words
     href   a page, or a function (city) -> address
     at     the view it lives on ("board", "sky", "planes", "trains") with
     sel      the control there that opens it. On that view the control is
              pressed; from anywhere else the link goes there with ?open=<id>
              and it is pressed on arrival.
     set    words to look up in the board's Settings instead of a control
     box    a box on the board to scroll to
     once   a saved setting the control changes, put back after: a look at the
              Space Station should not be what Sky opens with from then on
     here   only listed while you are on its view, under "On this page"
     when   a function; false leaves it out */
(function () {
  "use strict";
  if (window.TBFeatures) return;
  var root = document.documentElement, V = window.TBViewSwitch || {}, US = /^(dc|philly|nj|nyc|boston|chicago|la|sf)$/;
  var BOARD = { philly: "philadelphia", nj: "newjersey", la: "losangeles", sf: "sanfrancisco" };
  function pull(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function city() { var c = V.now && V.now() || V.code || pull("tb.lastCity") || "dc"; return /^[a-z]{2,10}$/.test(c) ? c : "dc"; }
  function page() { return V.page ? V.page() : ""; }
  function boardFile(c) { return (BOARD[c] || c) + ".html"; }
  function to(file) { return function (c) { return file + (file.indexOf("?") < 0 ? "?" : "&") + "city=" + c; }; }
  var trains = function (c) { return US.test(c); };
  var season = function () { var m = new Date().getMonth(), d = new Date().getDate(); return m > 9 && m < 12 || m === 0 && d === 1; };      // with holiday.js

  var LIST = [
    ["On this page"],
    { id: "mapOnly", n: "Map only", d: "Just the map, no lists", i: "map", at: "board", sel: "#mapOnlyBtn", here: 1 },
    { id: "minAll", n: "Shrink the boxes", d: "Fold every box to its title, or open them again", i: "boxes", at: "board", sel: "#minAllBtn", here: 1 },
    { id: "bare", n: "Hide the info", d: "Clear the title, clock and stats, or bring them back", i: "eye", at: "board", sel: "#tbGlassHideBtn", here: 1, when: function () { return root.getAttribute("data-style") === "glass"; } },
    { id: "shareNow", n: "Share this flight", d: "Send someone a link to follow it", i: "share", at: "sky", sel: "#sgShareBtn", here: 1 },
    { id: "skyBare", n: "Hide the info", d: "Leave only the map and the plane, or bring it back", i: "eye", at: "sky", sel: "#sgHideBtn", here: 1 },
    { id: "nearPlane", n: "Nearest plane", d: "Back to the flight closest to you", i: "plane", at: "sky", sel: "#modeSeg [data-mode=planes]:not(.active)", here: 1, once: "nightmode.subject" },
    { id: "replay", n: "Replay", d: "What this screen has seen, sped up", i: "clock", at: "planes", sel: "#replay", here: 1 },
    { id: "rain", n: "Rain on the map", d: "Turn the live rain on or off", i: "rain", at: "planes", sel: "#rainbtn", here: 1 },
    { id: "lines", n: "Lines only", d: "The train lines without the street map", i: "map", at: "trains", sel: "[data-look=lines]", here: 1 },

    ["Watch"],
    { id: "tour", n: "Grand Tour", d: "Every city, one after another, on one live map", i: "globe", href: "tour.html", k: "shuffle world" },
    { id: "planesShow", n: "Planes on their own", d: "Ambient mode: the plane map runs itself", i: "play", at: "planes", sel: "#ambient", href: to("planes.html?show=1"), k: "ambient hands free screensaver" },
    { id: "trainsShow", n: "Trains on their own", d: "Ambient mode: the train map runs itself", i: "play", at: "trains", sel: "#ambient", href: to("trains.html?show=1"), when: trains, k: "ambient hands free screensaver" },
    { id: "radar", n: "Radar scope", d: "The planes on a controller's screen", i: "radar", at: "planes", sel: "[data-look=radar]", href: to("planes.html?look=radar"), k: "atc air traffic" },
    { id: "lapse", n: "Train time-lapse", d: "A whole day of trains, sped up", i: "clock", at: "trains", sel: "#lapse", when: trains, k: "day speed" },
    { id: "best", n: "Highlights", d: "Today's most interesting planes and trains", i: "star", href: function (c) { return "leaderboard.html?city=" + c + "&from=" + boardFile(c); }, k: "leaderboard best rare" },
    { id: "cam", n: "Runway camera", d: "Live from Chicago Midway, with the planes marked", i: "camera", href: "night.html?city=chicago&airport=KMDW&cam=kmdw-streamtime", k: "webcam video midway" },
    { id: "iss", n: "Space Station", d: "Where it is right now", i: "orbit", at: "sky", sel: "#modeSeg [data-mode=iss]", once: "nightmode.subject", k: "iss nasa satellite" },
    { id: "nearTrain", n: "Nearest train", d: "The train closest to you, followed live", i: "train", at: "sky", sel: "#modeSeg [data-mode=trains]", once: "nightmode.subject", k: "sky" },
    { id: "nearBus", n: "Nearest bus", d: "The bus closest to you, followed live", i: "bus", at: "sky", sel: "#modeSeg [data-mode=buses]", once: "nightmode.subject", k: "sky" },
    { id: "rush", n: "Holiday travel rush", d: "Airport delays and late trains, nationwide", i: "gift", href: "rush.html", when: season, k: "christmas thanksgiving new year" },

    ["Get around"],
    { id: "guide", n: "City guide & passport", d: "Places to go, and stamps to collect", i: "compass", at: "board", sel: "#cityDiscoveryBtn", k: "explore outings things to do" },
    { id: "tools", n: "City tools", d: "Airports, connections and saved places", i: "pin", at: "board", sel: "#cityToolkitBtn", k: "toolkit shortcuts directions" },
    { id: "commute", n: "Your commute", d: "When to leave for the train you take", i: "walk", at: "board", box: "commuteCard", k: "leave now work home" },
    { id: "ontime", n: "Track record", d: "How often your line runs late", i: "chart", at: "board", box: "ontimeCard", k: "on time reliability late" },
    { id: "share", n: "Share your own flight", d: "A link so family can follow you", i: "share", href: to("share.html"), k: "track send" },

    ["Put it on a screen"],
    { id: "flip", n: "Departure board", d: "The classic split-flap board", i: "board", href: to("flipboard.html"), k: "flipboard station solari" },
    { id: "station", n: "Station screen", d: "The New York subway platform sign, live", i: "sign", href: "station.html", k: "mta nyc platform" },
    { id: "home", n: "Home screen", d: "Next train, weather and sky for a small display", i: "home", href: "home.html", k: "echo portal tablet smart display" },
    { id: "projector", n: "Projector", d: "Your skyline and sky, for a wall or ceiling", i: "projector", href: to("projector.html?surface=wall"), k: "night dome" },
    { id: "nights", n: "City nights", d: "Thirteen skylines after dark", i: "moon", href: "projector-cities.html", k: "projector skyline" },
    { id: "tv", n: "TV menu", d: "Pick a city and view with a remote, or cast it", i: "tv", href: "tv.html", k: "airplay chromecast fire television" },
    { id: "signin", n: "Sign in a screen", d: "Put your account on a TV or tablet", i: "key", href: "signin.html", k: "pair code qr" },

    ["Yours"],
    { id: "spot", n: "Spotter", d: "Log the trains, buses and planes you see", i: "check", href: "spot.html", k: "collect" },
    { id: "log", n: "Spotter's log", d: "Every kind of plane Sky has shown you", i: "list", at: "sky", sel: "#logBtn", k: "history" },
    { id: "account", n: "Account", d: "Your account and saved settings", i: "user", href: function (c) { return "profile.html?from=" + boardFile(c); }, k: "profile login" },
    { id: "style", n: "Board style", d: "Change how the whole board looks", i: "paint", at: "board", set: "board style", k: "theme design glass classic" },
    { id: "face", n: "Clock face", d: "Choose a different clock for the board", i: "clock", at: "board", set: "clock", k: "analog digital" },
    { id: "boxes", n: "Choose your boxes", d: "Which trains, buses and extras to show", i: "boxes", at: "board", sel: ".sb-customize", k: "cards hide customize" },
    { id: "wet", n: "Rain radar", d: "Live rain on the board's map", i: "rain", at: "board", set: "rain radar", k: "weather" },
    { id: "walk", n: "Guided tour", d: "A quick walk through the board", i: "help", at: "board", run: function () { if (window.TBTour) TBTour.start(); }, k: "help how to" }
  ];
  // The five in the header row: not repeated in the list, but found by a search.
  var ROW = [["board", "Board", "The live departures board", "board"], ["trains", "Trains", "Every train in the city, moving", "train"], ["planes", "Planes", "Every plane over the city", "radar"], ["sky", "Sky", "The flight nearest you", "plane"], ["airport", "Airport", "Landings and take-offs", "plane"]];

  var I = {
    map: '<path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14m6-12v14"/>', boxes: '<rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="4" width="8" height="7" rx="1.5"/><rect x="3" y="13" width="8" height="7" rx="1.5"/><rect x="13" y="13" width="8" height="7" rx="1.5"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>', share: '<path d="M12 15V4m0 0L8 8m4-4 4 4M5 13v6h14v-6"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>', rain: '<path d="M7 15a4 4 0 1 1 .8-7.9A5 5 0 0 1 17.3 9 3.2 3.2 0 0 1 17 15M8.5 18l-1 2.5m5-2.5-1 2.5m5-2.5-1 2.5"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c5 5.5 5 11.500 0 17-5-5.500-5-11.500 0-17z"/>', play: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m10.500 9 4.500 3-4.500 3z"/>',
    radar: '<circle cx="12" cy="12" r="8.500"/><circle cx="12" cy="12" r="4"/><path d="m12 12 6-6"/>', star: '<path d="m12 3.500 2.600 5.600 6 .7-4.500 4.100 1.200 6-5.300-3-5.300 3 1.200-6L3.400 9.800l6-.7z"/>',
    camera: '<rect x="3" y="7" width="12" height="10" rx="2"/><path d="m15 11 6-3v8l-6-3"/>', orbit: '<circle cx="12" cy="12" r="4"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(-30 12 12)"/>',
    train: '<rect x="6" y="3" width="12" height="14" rx="3.500"/><path d="M6 10h12M9 17l-2 4m8-4 2 4"/>', bus: '<rect x="4" y="4" width="16" height="13" rx="2.500"/><path d="M4 11h16M7.500 17v3m9-3v3"/>',
    gift: '<rect x="4" y="9" width="16" height="11" rx="1.500"/><path d="M12 9v11M4 13h16M12 9C9 9 7 7.800 7.500 6S11 5 12 9c1-4 4-4.800 4.500-3S15 9 12 9z"/>', compass: '<circle cx="12" cy="12" r="8.500"/><path d="m15.500 8.500-2 5-5 2 2-5z"/>',
    pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0z"/><circle cx="12" cy="10" r="2.500"/>', walk: '<circle cx="13" cy="4.500" r="1.700"/><path d="m9 21 2.500-6L9 12l1.500-4.500 3 1L15 11l3 1M12 15l2.500 2.500L15 21M10.500 7.500 7 10v3"/>',
    chart: '<path d="M4 20h16M7 16v-5m5 5V6m5 10V9"/>', board: '<rect x="3" y="4" width="18" height="16" rx="2.500"/><path d="M3 12h18M9 4v16m6-16v16"/>', sign: '<rect x="3" y="5" width="18" height="10" rx="2"/><path d="M8 15v5m8-5v5M7 10h.01M11 10h6"/>',
    home: '<path d="m3 11 9-7 9 7M5.500 9.500V20h13V9.500M10 20v-6h4v6"/>', projector: '<path d="M3 4h18v12H3zM12 16v4m-4 0h8M6 13l4-4 3 2.500L18 7"/>', moon: '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z"/>',
    tv: '<rect x="3" y="4" width="18" height="13" rx="2.500"/><path d="M8 21h8"/>', key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8m-3 3 2.500 2.500M13.500 9.500 15 11"/>', check: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4.500 20.500a7.500 7.500 0 0 1 15 0"/>', paint: '<path d="M12 3.500a8.500 8.500 0 1 0 0 17c1.500 0 2-1 1.500-2.200-.6-1.500.3-2.800 2-2.800H18a2.500 2.500 0 0 0 2.500-2.700C20.200 7.500 16.500 3.500 12 3.500z"/><path d="M8 10h.01M12 7.500h.01M16 10h.01"/>',
    help: '<circle cx="12" cy="12" r="8.500"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.3-1 .8-1 1.700M12 16.500h.01"/>', plane: '<path d="M12 3c.9 0 1.400 1.200 1.400 2.800V10l7 4v1.800l-7-2v4l2 1.600V21L12 20l-3.400 1v-1.600l2-1.600v-4l-7 2V14l7-4V5.800C10.600 4.200 11.100 3 12 3z"/>'
  };
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function byId(id) { return LIST.filter(function (x) { return x.id === id; })[0]; }
  function hrefOf(x, c) {
    if (typeof x.href === "function") return x.href(c); if (x.href) return x.href;
    var f = x.at === "board" ? boardFile(c) : x.at === "sky" ? "night.html?city=" + c : x.at + ".html?city=" + c;
    return f + (f.indexOf("?") < 0 ? "?" : "&") + "open=" + x.id;
  }
  function onPage(x) { return x.at && x.at === page() && (!x.sel || !!document.querySelector(x.sel)); }

  /* Do it here. A control that is folded away or lives in a closed panel can
     still be pressed; its own handler does the work. */
  function run(x) {
    if (x.run) { x.run(); return true; }
    if (x.box) {
      var el = document.getElementById(x.box), cm = x.id === "commute" && window.TBCommute; if (!el) return false;
      if (el.classList.contains("user-hidden")) return lookUp("show on board");      // put away in Settings: that is where it comes back
      if (cm && !cm.trip()) { cm.openSetup(); return true; }                          // no trip saved yet: go straight to saving one
      if (window.TBSmartBoard && TBSmartBoard.bring) TBSmartBoard.bring(x.box);       // most boxes take turns: this one is up for the next minute
      if (!el.offsetParent) return lookUp("show on board");
      el.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" }); el.classList.add("tf-flash"); setTimeout(function () { el.classList.remove("tf-flash"); }, 2600); return true;
    }
    if (x.set) return lookUp(x.set);
    var b = document.querySelector(x.sel); if (!b) return false; var was = x.once && pull(x.once); b.click();
    if (x.once) try { if (was === null || x.id === "nearPlane") localStorage.removeItem(x.once); else localStorage.setItem(x.once, was); } catch (e) {}
    return true;
  }
  function lookUp(words) {
    var gear = document.getElementById("settingsBtn"); if (!gear) return false; gear.click();
    var n = 0, t = setInterval(function () {                                   // Settings builds its search the first time it opens, and clears it each time
      var q = document.querySelector("#setup .tbset-search"); if (!q && ++n < 20) return;
      clearInterval(t); if (q) { q.value = words; q.dispatchEvent(new Event("input", { bubbles: true })); }
    }, 120); return true;
  }

  /* ---- the panel ---- */
  var sheet = null, list, find, back = null;
  function build() {
    sheet = document.createElement("div"); sheet.className = "tf"; sheet.id = "tbFeatures"; sheet.hidden = true;
    sheet.innerHTML = '<section class="tf-box" role="dialog" aria-modal="true" aria-labelledby="tfTitle"><div class="tf-head"><h2 id="tfTitle">Everything you can do</h2>' +
      '<input type="search" class="tf-find" placeholder="Find a feature" aria-label="Find a feature" autocomplete="off" spellcheck="false"><button type="button" class="tf-x" aria-label="Close">×</button></div><div class="tf-list"></div></section>';
    document.body.appendChild(sheet); list = sheet.querySelector(".tf-list"); find = sheet.querySelector(".tf-find");
    find.addEventListener("input", paint);
    sheet.addEventListener("click", function (e) {
      if (e.target === sheet || e.target.closest(".tf-x")) return close(true);
      var a = e.target.closest("a.tf-item"); if (!a) return;
      var x = byId(a.getAttribute("data-id"));
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;          // a new tab is still a new tab
      if (x && onPage(x)) { e.preventDefault(); close(true); setTimeout(function () { run(x); }, 30); }
    });
    // Capture on window, so a board's own keys (M, H, F, the TV remote's arrows) rest while this is open.
    window.addEventListener("keydown", function (e) {
      if (sheet.hidden) return; var inFind = document.activeElement === find;
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); if (inFind && find.value) { find.value = ""; paint(); } else close(true); return; }
      if (e.key === "Tab") { e.stopImmediatePropagation(); var all = focusable(), at = all.indexOf(document.activeElement); if (at < 0 || e.shiftKey && at === 0 || !e.shiftKey && at === all.length - 1) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus(); } return; }
      if (inFind && e.key === "Enter") { var one = list.querySelector("a.tf-item"); e.preventDefault(); e.stopImmediatePropagation(); if (one && find.value.trim()) one.click(); return; }
      if (/^Arrow/.test(e.key) && !(inFind && /Left|Right/.test(e.key))) { e.preventDefault(); e.stopImmediatePropagation(); step(e.key.slice(5)); return; }
      e.stopImmediatePropagation();                                            // the key still does its own job here: typing, or pressing a button
    }, true);
  }
  function focusable() { return [].filter.call(sheet.querySelectorAll("input,button,a"), function (n) { return n.getClientRects().length; }); }
  function step(dir) {                                                          // the nearest thing that way, for arrow keys and a TV remote
    var all = focusable(), from = document.activeElement, best = null, score = 1e9;
    if (all.indexOf(from) < 0) { (all[2] || all[0]).focus(); return; }
    var a = from.getBoundingClientRect(), v = dir === "Up" || dir === "Down", s = dir === "Down" || dir === "Right" ? 1 : -1;
    all.forEach(function (n) {
      if (n === from) return; var b = n.getBoundingClientRect(), dx = b.left - a.left, dy = b.top - a.top, along = (v ? dy : dx) * s, off = Math.abs(v ? dx : dy);
      if (along < 6) return; var d = along + off * (v ? .4 : 6); if (d < score) { score = d; best = n; }
    });
    if (best) { best.focus({ preventScroll: true }); best.scrollIntoView({ block: "nearest" }); }
  }
  function item(x, c) {
    return '<a class="tf-item" data-id="' + x.id + '" href="' + esc(hrefOf(x, c)) + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + (I[x.i] || I.star) + "</svg><span><b>" + esc(x.n) + "</b><small>" + esc(x.d) + "</small></span></a>";
  }
  function paint() {
    var c = city(), words = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean), html = "", group = "", held = "";
    var hit = function (x) { var t = (x.n + " " + x.d + " " + (x.k || "") + " " + x.id).toLowerCase(); return words.every(function (w) { return t.indexOf(w) >= 0; }); };
    var flush = function () { if (held) html += '<section><h3>' + esc(group) + '</h3><div class="tf-grid">' + held + "</div></section>"; held = ""; };
    if (words.length) {
      var links = {}; [].forEach.call(document.querySelectorAll("#views a"), function (a) { links[a.getAttribute("data-view")] = a.getAttribute("href"); });
      group = "Views"; ROW.forEach(function (r) { var x = { id: "view-" + r[0], n: r[1], d: r[2], i: r[3], href: links[r[0]] }; if (x.href && hit(x)) held += item(x, c); }); flush();
    }
    LIST.forEach(function (x) {
      if (!x.id) { flush(); group = x[0]; return; }
      if (x.when && !x.when(c) || x.here && !onPage(x) || words.length && !hit(x)) return;
      held += item(x, c);
    }); flush();
    list.innerHTML = html || '<p class="tf-none">Nothing by that name. Try a shorter word, like “plane” or “TV”.</p>';
  }
  function open(from) {
    if (!sheet) build(); if (!sheet.hidden) return close(true);
    back = from || document.activeElement; find.value = ""; paint(); sheet.hidden = false; root.classList.add("tf-open"); list.scrollTop = 0;
    if (from && from.setAttribute) from.setAttribute("aria-expanded", "true");
    var touch = window.matchMedia && matchMedia("(pointer:coarse)").matches;      // no keyboard over the list the moment it opens
    (touch ? sheet.querySelector(".tf-x") : find).focus({ preventScroll: true });
  }
  function close(focus) {
    if (!sheet || sheet.hidden) return; sheet.hidden = true; root.classList.remove("tf-open");
    if (back && back.setAttribute && back.hasAttribute("aria-expanded")) back.setAttribute("aria-expanded", "false");
    if (focus && back && back.focus) back.focus({ preventScroll: true });
  }
  window.TBFeatures = { open: open, close: close, isOpen: function () { return !!(sheet && !sheet.hidden); }, list: LIST };

  /* Arrived from another view with ?open=<id>: wait for its control, press it
     once (the train map goes back to Now when its trains arrive, so not before),
     and take the word out of the address so a reload does not repeat it. */
  function boxReady(id, tries) { var el = document.getElementById(id); return el && (el.style.display !== "none" || tries > 40); }      // some boxes wait for the first departures
  var want = null; try { want = byId(new URLSearchParams(location.search).get("open")); } catch (e) {}
  if (want && want.at === page()) {
    try { var u = new URL(location.href); u.searchParams.delete("open"); history.replaceState(history.state, "", u); } catch (e) {}
    var tries = 0, timer = setInterval(function () {
      var ready = document.readyState === "complete" && (want.at === "trains" && !(window.TBTrains && TBTrains.state.openedAt) ? false : want.sel ? document.querySelector(want.sel) : want.box ? boxReady(want.box, tries) : want.set ? document.getElementById("settingsBtn") : true);
      if (ready || ++tries > 160) { clearInterval(timer); if (ready) setTimeout(function () { run(want); }, 500); }
    }, 250);
  }
})();
