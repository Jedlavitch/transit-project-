/* A local, explainable attention policy. It reads the cards' existing data,
   never stops their feeds, never changes user-hidden cards, and uses a
   separate per-city preference. No remote model or extra network request. */
(function () {
  "use strict";
  var city = location.pathname.split("/").pop().replace(/\.html$/, "");
  var key = "tb.smartBoard." + city + ".v1", prefs = read();
  var box, bar, ctl, settings, page = 0, pages = 1, lastTurn = Date.now(), timer;
  var signature = "", busy = false, updating = false, reasons = {};
  function read() {
    try {
      var p = JSON.parse(localStorage.getItem(key) || "null");
      if (p && typeof p === "object") return { mode: p.mode === "all" || p.mode === "pick" ? p.mode : "smart", paused: p.paused === true,
        pins: Array.isArray(p.pins) ? p.pins.filter(ok).slice(0, 2) : [],
        picked: Array.isArray(p.picked) ? p.picked.filter(ok).slice(0, 40) : null,
        excluded: Array.isArray(p.excluded) ? p.excluded.filter(ok).slice(0, 40) : [] };
    } catch (_) {}
    return { mode: "smart", paused: false, pins: [], picked: null, excluded: [] };
  }
  function ok(id) { return typeof id === "string" && /^[\w-]+$/.test(id); }
  function save() { try { localStorage.setItem(key, JSON.stringify(prefs)); return true; } catch (_) { return false; } }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  function cards() { return [].slice.call(box.children).filter(function (c) { return c.classList.contains("card") && c.id; }); }
  function label(c) {
    var title=c.querySelector("h2 .t"), heading=c.querySelector("h2");
    if(title) return title.textContent.trim();
    var text=heading ? [].slice.call(heading.childNodes).filter(function(n){return n.nodeType===3;}).map(function(n){return n.textContent;}).join("").trim() : "";
    return text || c.id;
  }
  function activity(c) {
    if (c.id === "alertCard") return c.querySelector(".alert-row") ? {show:true, urgent:true, why:"Active service alerts"} : {show:false, why:"No active alert card"};
    if (c.id === "liftCard") return c.querySelector(".row.top") ? {show:true, urgent:true, why:"Step-free access affected at your station"} : {show:false, why:c.querySelector(".empty") ? c.querySelector(".empty").textContent.trim() : "No reported lift outage at your watched stations"};
    if (c.id === "commuteCard") {
      var n = c.querySelector(".cm-num"), t = n && n.textContent.trim(), min = t === "NOW" ? 0 : Number(t);
      return n && t !== "" && isFinite(min) && min >= 0 && min <= 30
        ? {show:true, urgent:min<=10, why:"Your commute leaves soon"}
        : {show:false, why:"No commute within 30 minutes"};
    }
    if (c.id === "spotCard") return {show:!!c.querySelector(".spot-passing,.spot-route"), why:"Shown when a logged vehicle is passing nearby"};
    if (c.id === "leaderCard") return {show:[].slice.call(c.querySelectorAll(".pts")).some(function(n){return Number(n.textContent)>=60;}), why:"Shown for a notable find"};
    if (c.id === "cityAdvisoryCard") return {show:!!c.querySelector(".cab-resource,.cab-note"), why:"Your pinned city guidance"};
    if (c.id === "cityDiscoveryCard") return {show:true, why:"City outings and your passport"};
    if (c.id === "ontimeCard") return {show:!!c.querySelector(".list .row"), why:"Reliability history"};
    if (c.id === "planeCard") return {show:!!c.querySelector(".list .row"), why:"Shown when aircraft are in range"};
    return {show:!!c.querySelector(".list .row"), departure:true, why:"Waiting for departures or feed data"};
  }
  function active() { return prefs.mode === "smart" && innerWidth >= 481; }
  /* "My boxes": exactly the boxes the viewer ticked, on every width, no
     rotation and no automatic additions. A box turned off under Settings →
     Show on board stays off; the picker only lists the ones that are on. */
  function choosable() { return cards().filter(function(c){return !c.classList.contains("user-hidden") && c.style.display!=="none";}); }
  function picking() { return prefs.mode === "pick" && prefs.picked; }
  function capacity() {
    var col = box.parentElement, cr = col.getBoundingClientRect(), br = box.getBoundingClientRect();
    var scale = br.width / box.offsetWidth || 1;
    var h = Math.max(0, (cr.bottom - br.top) / scale - col.scrollTop - (parseFloat(getComputedStyle(col).paddingBottom) || 0));
    if(document.documentElement.getAttribute("data-tv-layout")==="true"){
      var columns=box.clientWidth>=650?2:1;
      return columns*Math.max(1,Math.min(2,Math.floor(h/200)));
    }
    var rail = getComputedStyle(box).display === "flex";
    var cols = rail ? 1 : Math.max(1, Math.floor((box.clientWidth + 12) / (280 / scale + 12)));
    return Math.max(2, Math.min(6, cols * Math.max(1, Math.floor((h + 8) / (155 / scale + 8)))));
  }
  function held() {
    return prefs.paused || busy || document.hidden || box.contains(document.activeElement) ||
      !!document.querySelector('#cityToolkit:not([hidden]),#cityDiscovery:not([hidden])') ||
      ["setup","settings"].some(function(id){var e=document.getElementById(id);return e && getComputedStyle(e).display!=="none" && e.getBoundingClientRect().height>0;});
  }
  function renderSettings() {
    if (!settings) return;
    var list = settings.querySelector(".sb-pins"), available = cards();
    var sig = available.map(function(c){return c.id+":"+label(c);}).join("|");
    if (list.dataset.cards !== sig) {
      list.dataset.cards = sig;
      list.innerHTML = available.filter(function(c){return c.id!=="alertCard";}).map(function(c){return '<label><input type="checkbox" data-sb-pin="'+esc(c.id)+'"><span>'+esc(label(c))+'</span></label>';}).join("");
    }
    [].slice.call(list.querySelectorAll("input")).forEach(function(n){n.checked=prefs.pins.indexOf(n.dataset.sbPin)>=0;});
    [].slice.call(settings.querySelectorAll("[data-sb-mode]")).forEach(function(b){var on=b.dataset.sbMode===prefs.mode;b.classList.toggle("active",on);b.setAttribute("aria-pressed",String(on));});
    var note=settings.querySelector(".sb-explanation");
    note.textContent=active() ? "Active alerts stay visible. Other useful panels rotate every 20 seconds; empty or quiet extras rest. Hover or focus a panel to hold it. You can keep up to two panels on screen." : picking() ? "Only the boxes you chose are shown, in every screen size. Change them from Customize on the board." : prefs.mode === "smart" ? "Smart rotation starts on tablet and desktop widths. Phone screens keep their full readable lists." : "Every enabled panel is shown. The board can scroll when space is tight.";
    settings.querySelector(".sb-reasons").textContent=Object.keys(reasons).map(function(id){var c=document.getElementById(id);return (c?label(c):id)+": "+reasons[id];}).join(" · ");
  }
  /* The box somebody asked More for (features.js): on screen for the next minute
     whatever the layout is doing, then back to its turn. Nothing is saved. */
  var guest="", guestUntil=0;
  function visiting(c){return c.id===guest && Date.now()<guestUntil;}
  function bring(id){guest=id;guestUntil=Date.now()+60000;update();requestAnimationFrame(refit);setTimeout(function(){if(guest===id && Date.now()>=guestUntil){guest="";update();}},60500);}
  function update() {
    if (!box || updating) return;
    updating=true;
    var all=cards(), on=active();
    document.documentElement.setAttribute("data-board-layout",on?"smart":picking()?"pick":"all");
    bar.hidden=false; reasons={};
    if (picking()) {
      var pickedShown=0, offered=choosable();
      all.forEach(function(c){
        var keep=prefs.picked.indexOf(c.id)>=0;
        c.classList.remove("sb-alert"); c.classList.toggle("sb-resting",!keep && !visiting(c));
        if(keep && offered.indexOf(c)>=0) pickedShown++;
      });
      bar.querySelector(".sb-status").textContent="My boxes · "+pickedShown+" of "+offered.length;
      bar.querySelector(".sb-status").title="Only the boxes you chose are shown. Choose Customize to change them.";
      [].slice.call(ctl.querySelectorAll("[data-sb-turn],.sb-pause")).forEach(function(b){b.hidden=true;});
      renderSettings(); renderPicker(); updating=false;
      try { if(typeof fitAll==="function") fitAll(); } catch (_) {}
      return;
    }
    [].slice.call(ctl.querySelectorAll("[data-sb-turn],.sb-pause")).forEach(function(b){b.hidden=false;});
    if (!on) {
      all.forEach(function(c){c.classList.remove("sb-alert"); c.classList.toggle("sb-resting", prefs.mode==="smart" && prefs.excluded.indexOf(c.id)>=0 && !visiting(c));});
      bar.querySelector(".sb-status").textContent=prefs.mode==="smart"?"All boxes · rotation starts on wider screens":"All boxes";
      bar.querySelector(".sb-status").title="Choose Customize to pick exactly which boxes show.";
      [].slice.call(ctl.querySelectorAll("[data-sb-turn],.sb-pause")).forEach(function(b){b.hidden=true;});
      renderSettings(); renderPicker(); updating=false;
      try { if(typeof fitAll==="function") fitAll(); } catch (_) {}
      return;
    }
    var eligible=[], fixed=[], waiting=[];
    all.forEach(function(c){
      if(c.classList.contains("user-hidden") || c.style.display==="none") return;
      /* Unticked in Customize while on Smart rotate: out of the rotation, and
         that wins over "urgent" too — an active alert used to force the
         Service alerts box back on however many times you turned it off. */
      if(prefs.excluded.indexOf(c.id)>=0 && !visiting(c)){ c.classList.remove("sb-alert"); reasons[c.id]="Turned off in Customize"; return; }
      var a=activity(c), pinned=prefs.pins.indexOf(c.id)>=0;
      c.classList.toggle("sb-alert",!!a.urgent);
      if(a.urgent || pinned || visiting(c) || c.contains(document.activeElement)) fixed.push(c);
      else if(a.show) eligible.push(c);
      else {reasons[c.id]=a.why;if(a.departure)waiting.push(c);}
    });
    // A missing feed is never an all-clear: retain one status panel when no
    // transport has data, and make every resting reason available in Settings.
    if(!eligible.concat(fixed).some(function(c){return activity(c).departure || c.id==="planeCard";}) && waiting.length){eligible.unshift(waiting[0]);delete reasons[waiting[0].id];}
    // Keep a real departure panel visible while TV extras rotate.
    if(document.documentElement.getAttribute("data-tv-layout")==="true" && !fixed.some(function(c){return activity(c).departure;})){
      var anchor=eligible.find(function(c){return activity(c).departure;});
      if(anchor){fixed.push(anchor);eligible.splice(eligible.indexOf(anchor),1);}
    }
    var slots=Math.max(1,capacity()-fixed.length);
    var nextSig=fixed.map(function(c){return c.id;}).join(",")+"|"+eligible.map(function(c){return c.id;}).join(",")+"|"+slots;
    if(signature!==nextSig){signature=nextSig;page=0;lastTurn=Date.now();}
    pages=Math.max(1,Math.ceil(eligible.length/slots));page=Math.min(page,pages-1);
    var shown=fixed.concat(eligible.slice(page*slots,(page+1)*slots));
    all.forEach(function(c){c.classList.toggle("sb-resting",shown.indexOf(c)<0);});
    var status=bar.querySelector(".sb-status"), resting=Object.keys(reasons).length;
    status.textContent="Smart board · "+(page+1)+"/"+pages+(resting?" · "+resting+" resting":"");
    status.title="Useful panels rotate; active alerts remain visible. Choose Customize to see why other panels are resting.";
    ctl.querySelector(".sb-pause").textContent=prefs.paused?"Resume":"Pause";
    ctl.querySelector(".sb-pause").setAttribute("aria-pressed",String(prefs.paused));
    [].slice.call(ctl.querySelectorAll("[data-sb-turn],.sb-pause")).forEach(function(b){b.disabled=pages<=1;});
    renderSettings();renderPicker();updating=false;
    try { if(typeof fitAll==="function") fitAll(); } catch (_) {}
  }
  /* The picker opens right under the bar from Customize: the three layouts,
     then one checkbox per box. Ticking a box in any layout switches to
     My boxes, so what you tick is what you get. */
  var picker;
  function renderPicker() {
    if (!picker || picker.hidden) return;
    var list=picker.querySelector(".sb-pick-list"), offered=choosable();
    var sig=offered.map(function(c){return c.id+":"+label(c);}).join("|");
    if(list.dataset.cards!==sig){
      list.dataset.cards=sig;
      list.innerHTML=offered.map(function(c){return '<label><input type="checkbox" data-sb-pick="'+esc(c.id)+'"><span>'+esc(label(c))+'</span></label>';}).join("");
    }
    // Smart rotate: a tick means "in the rotation". My boxes: "on screen". All: everything.
    var chosen=picking()?prefs.picked
      : prefs.mode==="smart" ? offered.map(function(c){return c.id;}).filter(function(id){return prefs.excluded.indexOf(id)<0;})
      : offered.map(function(c){return c.id;});
    var note=picker.querySelector(".sb-pick-note");
    if(note) note.textContent = prefs.mode==="smart"
      ? "Smart rotate: untick a box to keep it out of the rotation, alerts included. Boxes turned off in Settings → Show on board aren\u2019t listed."
      : "Boxes turned off in Settings → Show on board aren\u2019t listed. Saved for this city.";
    [].slice.call(list.querySelectorAll("input")).forEach(function(n){n.checked=chosen.indexOf(n.dataset.sbPick)>=0;});
    [].slice.call(picker.querySelectorAll("[data-sb-mode]")).forEach(function(b){var on=b.dataset.sbMode===(picking()?"pick":prefs.mode==="pick"?"all":prefs.mode);b.classList.toggle("active",on);b.setAttribute("aria-pressed",String(on));});
  }
  function openPicker(){
    if(!picker){
      picker=document.createElement("div");picker.className="sb-picker";picker.hidden=true;
      picker.setAttribute("role","dialog");picker.setAttribute("aria-label","Choose which boxes show");
      picker.innerHTML='<div class="sb-pick-head"><b>Boxes on screen</b><button type="button" class="sb-pick-close" aria-label="Close">×</button></div>'+
        '<div class="sb-pick-modes" role="group" aria-label="Board layout"><button type="button" data-sb-mode="pick">My boxes</button><button type="button" data-sb-mode="smart">Smart rotate</button><button type="button" data-sb-mode="all">All</button></div>'+
        '<div class="sb-pick-list"></div><div class="sb-pick-foot"><button type="button" data-sb-bulk="all">Select all</button><button type="button" data-sb-bulk="none">Clear</button><button type="button" class="sb-pick-more">More in Settings</button></div>'+
        '<p class="sb-pick-note">Boxes turned off in Settings → Show on board aren\u2019t listed. Saved for this city.</p>';
      bar.parentNode.insertBefore(picker,bar.nextSibling);
      picker.addEventListener("click",function(e){
        var b=e.target.closest("button");if(!b)return;
        if(b.classList.contains("sb-pick-close")){closePicker();return;}
        if(b.classList.contains("sb-pick-more")){closePicker();openSettings();return;}
        if(b.dataset.sbMode){
          if(b.dataset.sbMode==="pick" && !prefs.picked) prefs.picked=choosable().filter(function(c){return !c.classList.contains("sb-resting");}).map(function(c){return c.id;});
          prefs.mode=b.dataset.sbMode;save();lastTurn=Date.now();update();renderPicker();requestAnimationFrame(refit);return;
        }
        if(b.dataset.sbBulk){
          var everyId=choosable().map(function(c){return c.id;});
          if(prefs.mode==="smart") prefs.excluded = b.dataset.sbBulk==="all" ? [] : everyId;
          else { prefs.picked = b.dataset.sbBulk==="all" ? everyId : []; prefs.mode="pick"; }
          save();update();renderPicker();requestAnimationFrame(refit);
        }
      });
      picker.addEventListener("change",function(e){
        if(!e.target.matches("[data-sb-pick]"))return;
        var boxes=[].slice.call(picker.querySelectorAll("[data-sb-pick]"));
        if(prefs.mode==="smart"){
          // stay on Smart rotate; unticked boxes leave the rotation
          prefs.excluded=boxes.filter(function(n){return !n.checked;}).map(function(n){return n.dataset.sbPick;});
        } else {
          prefs.picked=boxes.filter(function(n){return n.checked;}).map(function(n){return n.dataset.sbPick;});
          prefs.mode="pick";
        }
        save();update();renderPicker();
        requestAnimationFrame(refit);
      });
      document.addEventListener("keydown",function(e){if(e.key==="Escape" && picker && !picker.hidden){closePicker();ctl.querySelector(".sb-customize").focus();}});
      document.addEventListener("pointerdown",function(e){if(picker && !picker.hidden && !picker.contains(e.target) && !bar.contains(e.target) && !ctl.contains(e.target))closePicker();});
    }
    picker.hidden=false;busy=true;renderPicker();placePicker();
    var first=picker.querySelector("input,button");if(first)first.focus();
  }
  /* The picker floats over the boxes instead of sitting in the column: in
     the column it took their space, the fitter shrank every box to fit
     around it, and nothing re-fitted them once it closed — so boxes looked
     like they were "loading" for seconds after every change. */
  function placePicker(){
    var col=box.parentElement, anchor=ctl.getBoundingClientRect(), cr=col.getBoundingClientRect();
    var scale=cr.width/(col.offsetWidth||cr.width)||1;
    if(getComputedStyle(col).position==="static") col.style.position="relative";
    picker.style.top=Math.round((anchor.bottom-cr.top)/scale+col.scrollTop+6)+"px";
  }
  function refit(){try{if(typeof fitAll==="function")fitAll();}catch(_){}}
  function closePicker(){if(picker){picker.hidden=true;busy=false;lastTurn=Date.now();refit();}}
  function openSettings(){document.getElementById("settingsBtn").click();var tab=document.querySelector('#setup [data-tab="display"]');if(tab)tab.click();if(settings){settings.scrollIntoView({block:"center"});settings.querySelector("button").focus();}}
  function queue(){clearTimeout(timer);timer=setTimeout(update,150);}
  function turn(step){page=(page+step+pages)%pages;lastTurn=Date.now();update();}
  function buildSettings(){
    var anchor=document.getElementById("tbMapRow");if(!anchor || settings)return;
    settings=document.createElement("div");settings.id="smartBoardSettings";
    settings.innerHTML='<div class="accent-lbl">Board layout</div><div class="theme-row" role="group" aria-label="Board layout"><button type="button" class="theme-btn" data-sb-mode="smart">Smart board</button><button type="button" class="theme-btn" data-sb-mode="all">All panels</button><button type="button" class="theme-btn" data-sb-mode="pick">My boxes</button></div><p class="sb-explanation"></p><details><summary>Keep panels on screen</summary><div class="sb-pins"></div><p class="sb-feedback" role="status"></p></details><details><summary>Why panels are resting</summary><p class="sb-reasons"></p></details>';
    anchor.parentNode.insertBefore(settings,anchor.previousElementSibling||anchor);
    settings.addEventListener("click",function(e){var b=e.target.closest("[data-sb-mode]");if(b){if(b.dataset.sbMode==="pick" && !prefs.picked)prefs.picked=choosable().map(function(c){return c.id;});prefs.mode=b.dataset.sbMode;save();lastTurn=Date.now();update();}});
    settings.addEventListener("change",function(e){if(!e.target.matches("[data-sb-pin]"))return;var selected=[].slice.call(settings.querySelectorAll("[data-sb-pin]:checked"));var msg=settings.querySelector(".sb-feedback");if(selected.length>2){e.target.checked=false;msg.textContent="Keep up to two panels on screen. Active alerts are kept automatically.";return;}prefs.pins=selected.map(function(n){return n.dataset.sbPin;});msg.textContent=save()?"Saved for this city.":"Saved for this visit; browser storage is unavailable.";update();});
  }
  function init(){
    box=document.querySelector(".cards");if(!box)return;
    bar=document.createElement("div");bar.className="sb-bar";bar.hidden=true;
    bar.innerHTML='<span class="sb-status"></span><div class="sb-controls"><button type="button" data-sb-turn="-1" aria-label="Previous panels">‹</button><button type="button" class="sb-pause" aria-label="Pause or resume panel rotation">Pause</button><button type="button" data-sb-turn="1" aria-label="Next panels">›</button><button type="button" class="sb-customize">Customize</button></div>';
    box.parentNode.insertBefore(bar,box);
    /* The controls may be moved out of the bar (Glass puts them in the
       Departures heading), so they are addressed directly, never via bar. */
    ctl=bar.querySelector(".sb-controls");
    ctl.onclick=function(e){var b=e.target.closest("button");if(!b)return;if(b.hasAttribute("data-sb-turn"))turn(Number(b.dataset.sbTurn));else if(b.classList.contains("sb-pause")){prefs.paused=!prefs.paused;save();lastTurn=Date.now();update();}else if(b.classList.contains("sb-customize")){if(picker && !picker.hidden)closePicker();else openPicker();}};
    box.addEventListener("pointerenter",function(){busy=true;});box.addEventListener("pointerleave",function(){busy=false;lastTurn=Date.now();});
    new MutationObserver(queue).observe(box,{childList:true,subtree:true,characterData:true});
    new MutationObserver(queue).observe(document.documentElement,{attributes:true,attributeFilter:["data-style","data-map","data-rows","data-tv-layout"]});
    addEventListener("resize",function(){queue();if(picker && !picker.hidden)placePicker();});
    document.addEventListener("change",queue);document.addEventListener("click",function(e){if(e.target.closest(".card-x,.mini-btn"))queue();},true);
    addEventListener("storage",function(e){if(e.key===key || e.key===null){prefs=read();update();}});
    setInterval(function(){buildSettings();if(active() && pages>1){if(held())lastTurn=Date.now();else if(Date.now()-lastTurn>=20000)turn(1);}},1000);
    buildSettings();update();
    window.TBSmartBoard={refresh:update,bring:bring};
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
