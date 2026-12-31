/* full-screen.js — the one full-screen button.

   Every page that can go full screen has the same button: the same symbol, the
   same words, F on a keyboard, and "Exit full screen" while it is on. On the
   boards, Trains, Planes, Sky and Airport it sits in the shared header, just
   before light/dark (view-switch.css sizes it there).

   A page marks its button class="tb-full" and keeps its own click handler. The
   words and symbol are drawn from here in CSS, because several pages rewrite
   the button's contents each time full screen changes.

   LOAD IT IN THE HEAD, not deferred, so the button never paints bare. */
(function () {
  "use strict";
  var root = document.documentElement;
  function icon(d) {
    return "url(\"data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>') + "\")";
  }
  var OPEN = icon("M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3");
  var SHUT = icon("M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3m8 0v-3a2 2 0 0 1 2-2h3");
  var css = document.createElement("style"); css.id = "tbFullCss";
  css.textContent =
    ".tb-full.tb-full.tb-full{ display:inline-flex; align-items:center; justify-content:center; gap:8px; width:auto; font-size:0; white-space:nowrap }" +
    ".tb-full.tb-full.tb-full > *{ display:none }" +
    ".tb-full::before{ content:''; flex:none; width:18px; height:18px; background:currentColor; -webkit-mask:" + OPEN + " center/contain no-repeat; mask:" + OPEN + " center/contain no-repeat }" +
    ".tb-full::after{ content:'Full screen'; font-size:14px; font-weight:600; line-height:1; letter-spacing:0; text-transform:none }" +
    ".tb-fs .tb-full::before{ -webkit-mask-image:" + SHUT + "; mask-image:" + SHUT + " } .tb-fs .tb-full::after{ content:'Exit full screen' }" +
    "@media(max-width:700px){ .tb-full::after{ display:none } }";      // the symbol alone where there is no room
  (document.head || root).appendChild(css);

  // A board can be running in a frame (cityswitch.js, kiosk-reload.js); the outer page owns full screen.
  function top() { try { if (window.top !== window && window.top.document) return window.top.document; } catch (e) {} return document; }
  var API = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  function on() { var d = top(); return !!(d.fullscreenElement || d.webkitFullscreenElement); }
  function paint() {
    // With no full screen to have (an iPhone), the button locks the page instead (screen-lock.js).
    var full = on() || !!(!API && window.TBLock && TBLock.locked), words = full ? "Exit full screen" : "Full screen";
    root.classList.toggle("tb-fs", full);
    [].forEach.call(document.querySelectorAll(".tb-full"), function (b) { b.setAttribute("aria-label", words); b.title = words + " (F)"; });
  }
  ["fullscreenchange", "webkitfullscreenchange"].forEach(function (k) {
    document.addEventListener(k, paint); try { if (top() !== document) top().addEventListener(k, paint); } catch (e) {}
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", paint); else paint();
  paint();
  window.TBFull = { paint: paint, on: on };
})();
