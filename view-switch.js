/* view-switch.js — the row of views on the live train and plane maps.

   Board · Trains · Planes · Sky, always for the city on the map, so nobody has
   to go back through the homepage to change how they are watching. The map
   engine calls TBViewSwitch(city) each time it opens a city.

   Only the seven US systems have a train map. Elsewhere the Trains link is left
   out rather than quietly opening New York. */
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
  var here = /planes\.html$/.test(location.pathname) ? "planes" : "trains";
  // New Jersey's trains are drawn on the New York map. Someone who came from the
  // New Jersey board still goes back to it, until they pick a city themselves.
  var fromNJ = here === "trains" && /[?&]city=(nj|newjersey)(&|$)/.test(location.search);

  window.TBViewSwitch = function (city) {
    var nav = document.getElementById("views"), key = fromNJ && city === "nyc" ? "newjersey" : city, c = CITIES[key];
    if (!nav || !c) return;
    var q = "?city=" + c[0], views = [["board", "Board", c[1], "Live board"]];
    if (c[2]) views.push(["trains", "Trains", "trains.html" + q, "Live train map"]);
    views.push(["planes", "Planes", "planes.html" + q, "Live plane map"], ["sky", "Sky", "night.html" + q, "Sky, the nearest flight"]);
    nav.textContent = "";
    views.forEach(function (v) {
      var a = document.createElement("a");
      a.href = v[2]; a.textContent = v[1]; a.title = v[3];
      if (v[0] === here) a.setAttribute("aria-current", "page");
      if (v[0] === "sky") a.addEventListener("click", function (e) { if (window.TBGate && !TBGate.require("sky")) e.preventDefault(); });
      nav.appendChild(a);
    });
  };
  document.addEventListener("change", function (e) { if (e.target.id === "city") fromNJ = false; }, true);
})();
