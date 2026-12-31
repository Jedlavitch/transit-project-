/* view-switch.js — the header the boards, the live maps, Sky and the airport view share: the
   row of views, and one light/dark choice that follows you between them.

   LOAD IT IN THE HEAD, not deferred: TBTheme sets the colours before first paint.

   Board · Trains · Planes · Sky · Airport, always for the city on screen, in
   the same place on every page (view-switch.css), so nobody has to go back
   through the homepage or hunt in a menu to change how they are watching.

     Trains   every train in the city     trains.html
     Planes   every plane over the city   planes.html
     Sky      the one nearest you         night.html
     Airport  landings and take-offs      night.html?airport=  (sky-airport.js)

   A board knows its city from its file name and calls TBViewSwitch.here() right
   after its header, so the row is there at first paint. It also keeps its own
   theme code (setBoardTheme recolours its map); TBTheme asks it to change rather
   than changing the page underneath it, and follows whatever it does.

   The map engines call TBViewSwitch(city) each time they open a city. Sky calls
   nothing: it is one city per page load, so the row fills itself in. Sky and
   Airport are one page, so there the row switches between them without a reload.

   Only the US systems have a train map. Elsewhere the Trains link is left out
   rather than quietly opening New York. */
(function () {
  "use strict";
  // map key: [the name Sky uses, board page, has a train map]
  var CITIES = {
    dc: ["dc", "dc.html", 1], philadelphia: ["philly", "philadelphia.html", 1], newjersey: ["nj", "newjersey.html", 1],
    nyc: ["nyc", "nyc.html", 1], boston: ["boston", "boston.html", 1], chicago: ["chicago", "chicago.html", 1],
    losangeles: ["la", "losangeles.html", 1], sanfrancisco: ["sf", "sanfrancisco.html", 1],
    amsterdam: ["amsterdam", "amsterdam.html"], cologne: ["cologne", "cologne.html"], stuttgart: ["stuttgart", "stuttgart.html"],
    rome: ["rome", "rome.html"], zurich: ["zurich", "zurich.html"]
  };
  var ICONS = {
    board: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M8 14h8"/>',
    trains: '<rect x="6" y="3" width="12" height="14" rx="3.5"/><path d="M6 10h12M9 17l-2 4m8-4 2 4"/>',
    planes: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 12l6.3-6.3"/>',
    sky: '<path d="M12 3c.9 0 1.4 1.2 1.4 2.8V10l7 4v1.8l-7-2v4l2 1.6V21L12 20l-3.4 1v-1.6l2-1.6v-4l-7 2V14l7-4V5.8C10.6 4.2 11.1 3 12 3z"/>',
    airport: '<path d="M3 20h18M4 11.5l3.5 3.2 12-3.7c1-.3 1.4-1.2 1.1-1.9-.3-.8-1.2-1.1-2.2-.8l-3.9 1.2L8.7 5.2l-1.6.5 3 5.2-3.3 1L5.2 10.8z"/>'
  };
  /* ---- light and dark ---------------------------------------------------------
     The boards already keep one choice: tb.theme is "dark", "black" or "day", and
     a board given its own look keeps that in tb.cityLook.<board>
     (city-preferences.js). This reads and writes the same two places, so a switch
     made on any view holds on every other, maps included. */
  var root = document.documentElement, THEMES = { dark: "#0F1115", black: "#000000", day: "#F3F4F6" };
  var file = (location.pathname.split("/").pop() || "").replace(/\.html$/, "");
  var onBoard = !!CITIES[file] || file === "stencil";
  var board = null, heard = [], shown = null;
  function put(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function pull(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function look() { try { var v = board && JSON.parse(pull("tb.cityLook." + board) || "null"); return v && v.local === true && v.look ? v : null; } catch (e) { return null; } }
  function theme() { var own = look(), t = own && THEMES[own.look.theme] ? own.look.theme : pull("tb.theme"); return THEMES[t] ? t : "dark"; }
  function dress() {
    var day = shown === "day";
    [].forEach.call(document.querySelectorAll(".vs-mark img"), function (i) { var src = "brand/mark-on-" + (day ? "light" : "dark") + ".svg"; if (i.getAttribute("src") !== src) i.setAttribute("src", src); });
    [].forEach.call(document.querySelectorAll(".vs-theme"), function (b) {
      b.title = b.ariaLabel = day ? "Switch to dark mode" : "Switch to light mode"; b.setAttribute("aria-label", b.title);
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (day ? '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>' : '<circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>') + "</svg>";
    });
    [].forEach.call(document.querySelectorAll('meta[name="theme-color"]'), function (m) { m.setAttribute("content", THEMES[shown]); });
  }
  function tell(t) { heard.forEach(function (f) { try { f(t); } catch (e) { console.error(e); } }); }
  function wear(t) {
    if (onBoard) { if (shown === null) shown = t; return; }     // the board dresses itself: see watch()
    if (t === shown) return; var first = shown === null; shown = t;
    root.setAttribute("data-theme", t);
    if (t === "day") root.removeAttribute("data-sky-dark"); else root.setAttribute("data-sky-dark", "");   // Sky's dark map
    dress(); if (!first) tell(t);
  }
  window.TBTheme = {
    get: function () { return shown; },
    day: function () { return shown === "day"; },
    set: function (t) {
      if (!THEMES[t]) return;
      if (onBoard) { if (window.setBoardTheme) setBoardTheme(t); return; }
      var own = look();
      if (own) { own.look.theme = t; put("tb.cityLook." + board, JSON.stringify(own)); } else put("tb.theme", t);
      if (t !== "day") put("tb.theme.night", t); wear(t);
    },
    // back to whichever dark they had: Dark, or Black for an OLED screen
    toggle: function () { var n = pull("tb.theme.night"); this.set(shown === "day" ? (n === "black" ? n : "dark") : "day"); },
    onChange: function (f) { heard.push(f); }
  };
  // On a board, Settings changes the theme as well as our button: follow the page.
  if (onBoard && window.MutationObserver) new MutationObserver(function () {
    var t = root.getAttribute("data-theme"); if (!THEMES[t]) t = "dark";
    if (t === shown) return;
    shown = t; if (t !== "day") put("tb.theme.night", t); dress(); tell(t);
  }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  // Changed in another tab, or on a board before pressing Back to here.
  addEventListener("storage", function (e) { if (!e.key || /^tb\.(theme$|cityLook)/.test(e.key)) wear(theme()); });
  addEventListener("pageshow", function (e) { if (e.persisted) wear(theme()); });
  document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest(".vs-theme")) TBTheme.toggle(); });

  var page = onBoard ? "board" : /planes\.html$/.test(location.pathname) ? "planes" : /trains\.html$/.test(location.pathname) ? "trains" : "sky";
  var here = page;
  // New Jersey's trains are drawn on the New York map. Someone who came from the
  // New Jersey board still goes back to it, until they pick a city themselves.
  var fromNJ = page === "trains" && /[?&]city=(nj|newjersey)(&|$)/.test(location.search);

  function paint(city) {
    var nav = document.getElementById("views"), key = fromNJ && city === "nyc" ? "newjersey" : city, c = CITIES[key];
    if (!c) return;
    board = c[1].replace(".html", ""); wear(theme());
    if (!nav) return;
    var q = "?city=" + c[0], views = [["board", "Board", c[1], "The live departures board"]];
    if (c[2]) views.push(["trains", "Trains", "trains.html" + q, "Every train in the city, moving"]);
    views.push(["planes", "Planes", "planes.html" + q, "Every plane over the city"],
      ["sky", "Sky", "night.html" + q, "The flight nearest you"],
      ["airport", "Airport", "night.html" + q + "&airport=near", "Landings and take-offs at the nearest airport"]);
    nav.textContent = "";
    views.forEach(function (v) {
      var a = document.createElement("a");
      a.href = v[2]; a.title = v[3]; a.setAttribute("data-view", v[0]);
      a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[v[0]] + "</svg>";
      a.appendChild(document.createTextNode(v[1]));
      if (v[0] === "sky" || v[0] === "airport") a.addEventListener("click", function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;     // a new tab is still a new tab
        if (page === "sky" && window.TBAirport) {
          e.preventDefault();
          if (v[0] === "airport") { if (!TBAirport.isOpen()) TBAirport.open(); } else TBAirport.close();
        } else if (window.TBGate && !TBGate.require("sky")) e.preventDefault();
      });
      nav.appendChild(a);
    });
    nav.appendChild(hideBtn());
    mark();
  }
  /* ---- put the header away -----------------------------------------------------
     The arrow at the end of the row hides the whole header; a small tab at the top
     of the screen brings it back. Remembered (tb.bar), so it stays away on the next
     view and after a reload. The tab never goes, or a screen could be left with no
     way out of the page it is on. */
  function setBar(on, focus) {
    root.classList.toggle("vs-off", !on); put("tb.bar", on ? "on" : "off");
    [].forEach.call(document.querySelectorAll(".vs-bar details[open]"), function (d) { d.open = false; });
    if (focus) { var b = document.querySelector(on ? ".vs-hide" : ".vs-show"); if (b) b.focus({ preventScroll: true }); }
    dispatchEvent(new Event("resize"));                    // maps and cards take the room, or give it back
  }
  function hideBtn() {
    var b = document.createElement("button"); b.type = "button"; b.className = "vs-hide"; b.title = "Hide this bar"; b.setAttribute("aria-label", b.title);
    b.innerHTML = 'Hide<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14.5l6-6 6 6"/></svg>';
    b.addEventListener("click", function () { setBar(false, true); }); return b;
  }
  function showTab() {
    if (document.querySelector(".vs-show") || !document.querySelector(".vs-bar")) return;
    var b = document.createElement("button"); b.type = "button"; b.className = "vs-show"; b.setAttribute("aria-label", "Show the menu bar");
    b.innerHTML = 'Menu<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>';
    b.addEventListener("click", function () { setBar(true, true); }); document.body.appendChild(b);
  }
  if (pull("tb.bar") === "off") root.classList.add("vs-off");
  addEventListener("storage", function (e) { if (e.key === "tb.bar") { root.classList.toggle("vs-off", e.newValue === "off"); dispatchEvent(new Event("resize")); } });
  function mark() {
    [].forEach.call(document.querySelectorAll("#views a"), function (a) {
      if (a.getAttribute("data-view") === here) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
  }
  /* ---- More -------------------------------------------------------------------
     One button, on every view, just before Settings or full screen: every feature
     in one panel (features.js, fetched after the page or on the first press). The
     boards and Sky bring their own button; the maps are given one here. If the
     panel cannot be fetched, a board's own menu still opens. */
  var asked = null, FEATURES = "features.js?v=2", FEATURES_CSS = "features.css?v=1";
  function features() {
    return asked || (asked = Promise.all([["link", "href", FEATURES_CSS], ["script", "src", FEATURES]].map(function (x) {
      return new Promise(function (ok, no) { var el = document.createElement(x[0]); if (x[0] === "link") el.rel = "stylesheet"; el[x[1]] = x[2]; el.onload = ok; el.onerror = no; document.head.appendChild(el); });
    })).catch(function (e) { asked = null; throw e; }));
  }
  var letThrough = false;
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".vs-bar .vs-open"); if (!b || letThrough) return;
    e.preventDefault(); e.stopImmediatePropagation();
    features().then(function () { TBFeatures.open(b); }, function () { letThrough = true; b.click(); letThrough = false; });
  }, true);
  function moreBtn() {
    var full = document.querySelector(".vs-bar .vs-full");
    if ((page === "trains" || page === "planes") && full && !document.querySelector(".vs-bar .vs-open")) {
      var b = document.createElement("button"); b.type = "button"; b.className = "vs-btn vs-open"; b.textContent = "More"; full.parentNode.insertBefore(b, full);
    }
    [].forEach.call(document.querySelectorAll(".vs-bar .vs-open"), function (b) { b.setAttribute("aria-haspopup", "dialog"); b.setAttribute("aria-expanded", "false"); b.title = "Every feature, in one place"; });
  }
  if (/[?&]open=/.test(location.search)) features().catch(function () {});
  else addEventListener("load", function () { setTimeout(function () { features().catch(function () {}); }, 2500); });

  window.TBViewSwitch = paint;
  window.TBViewSwitch.page = function () { return page; };
  window.TBViewSwitch.now = function () { return CITIES[board] ? CITIES[fromNJ ? "newjersey" : board][0] : ""; };
  // Sky says which of its two views is up.
  window.TBViewSwitch.at = function (view) { here = view; mark(); };

  document.addEventListener("change", function (e) { if (e.target.id === "city") fromNJ = false; }, true);
  // Either name for a city works in ?city=: Sky says philly, the maps philadelphia.
  var code = null; try { code = new URLSearchParams(location.search).get("city"); } catch (e) {}
  var city = CITIES[file] ? file : Object.keys(CITIES).filter(function (x) { return x === code || CITIES[x][0] === code; })[0];
  if (city) board = CITIES[city][1].replace(".html", "");
  wear(theme());
  // Sky's name for this board's city, for the links in its More menu.
  window.TBViewSwitch.code = city ? CITIES[city][0] : "";
  function ready() { dress(); if (page === "sky") paint(city || "dc"); else if (page === "board" && city) paint(city); }
  window.TBViewSwitch.here = ready;
  window.TBViewSwitch.bar = setBar;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { ready(); showTab(); moreBtn(); }); else { ready(); showTab(); moreBtn(); }
})();
