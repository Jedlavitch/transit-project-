/* ============================================================================
   aircraft-types.js — what an aircraft is, in words, and how old it is.

   The feed gives an ICAO type code ("E75L"), sometimes a registry description
   ("EMBRAER ERJ-170-200 (long wing)") and, for most US aircraft, the year it
   was built. This turns those into "Embraer 175", "Regional jet" and "2023,
   about 3 years old". Used by planes.html, night.html and tour.html.

   Two rules:
     - The year is only ever the feed's own. Many foreign aircraft come without
       one, and then nothing is said. It is never guessed from the type.
     - Seats are what airlines usually fit to that type, not a count for this
       one aircraft, so say "typical". Cargo flights get none.
   ============================================================================ */
(function () {
  "use strict";
  const N = "Narrow-body airliner", W = "Wide-body airliner", R = "Regional jet", T = "Regional turboprop", B = "Business jet", U = "Turboprop", P = "Light aircraft", H = "Helicopter", M = "Military transport", F = "Military jet";
  const J1 = "1 jet", J2 = "2 jets", J3 = "3 jets", J4 = "4 jets", T1 = "1 turboprop", T2 = "2 turboprops", T4 = "4 turboprops", P1 = "1 piston", P2 = "2 pistons", H1 = "1 turbine", H2 = "2 turbines";
  // ICAO type code: name, kind, engines, typical seats
  const TYPES = {
    A318: ["Airbus A318", N, J2, "107–132"], A319: ["Airbus A319", N, J2, "120–150"], A320: ["Airbus A320", N, J2, "150–180"], A321: ["Airbus A321", N, J2, "185–220"],
    A19N: ["Airbus A319neo", N, J2, "120–150"], A20N: ["Airbus A320neo", N, J2, "150–186"], A21N: ["Airbus A321neo", N, J2, "180–235"],
    BCS1: ["Airbus A220-100", N, J2, "105–130"], BCS3: ["Airbus A220-300", N, J2, "130–150"],
    A306: ["Airbus A300-600", W, J2], A310: ["Airbus A310", W, J2], A332: ["Airbus A330-200", W, J2, "220–260"], A333: ["Airbus A330-300", W, J2, "250–300"],
    A338: ["Airbus A330-800", W, J2, "220–260"], A339: ["Airbus A330-900", W, J2, "260–300"], A343: ["Airbus A340-300", W, J4, "250–290"], A346: ["Airbus A340-600", W, J4, "280–350"],
    A359: ["Airbus A350-900", W, J2, "280–350"], A35K: ["Airbus A350-1000", W, J2, "330–410"], A388: ["Airbus A380", W, J4, "470–550"],
    B712: ["Boeing 717", N, J2, "110–117"], B733: ["Boeing 737-300", N, J2, "126–149"], B734: ["Boeing 737-400", N, J2, "146–168"], B735: ["Boeing 737-500", N, J2, "108–132"],
    B737: ["Boeing 737-700", N, J2, "126–149"], B738: ["Boeing 737-800", N, J2, "160–189"], B739: ["Boeing 737-900", N, J2, "175–189"],
    B37M: ["Boeing 737 MAX 7", N, J2, "138–153"], B38M: ["Boeing 737 MAX 8", N, J2, "160–189"], B39M: ["Boeing 737 MAX 9", N, J2, "175–193"], B3XM: ["Boeing 737 MAX 10", N, J2, "188–230"],
    B744: ["Boeing 747-400", W, J4], B748: ["Boeing 747-8", W, J4], B752: ["Boeing 757-200", N, J2, "170–200"], B753: ["Boeing 757-300", N, J2, "230–245"],
    B762: ["Boeing 767-200", W, J2, "180–220"], B763: ["Boeing 767-300", W, J2, "200–260"], B764: ["Boeing 767-400", W, J2, "230–245"],
    B772: ["Boeing 777-200", W, J2, "270–340"], B77L: ["Boeing 777-200LR", W, J2], B773: ["Boeing 777-300", W, J2, "340–400"], B77W: ["Boeing 777-300ER", W, J2, "300–390"],
    B788: ["Boeing 787-8 Dreamliner", W, J2, "220–260"], B789: ["Boeing 787-9 Dreamliner", W, J2, "250–300"], B78X: ["Boeing 787-10 Dreamliner", W, J2, "300–340"],
    MD11: ["McDonnell Douglas MD-11", W, J3], DC10: ["McDonnell Douglas DC-10", W, J3], MD82: ["McDonnell Douglas MD-82", N, J2], MD83: ["McDonnell Douglas MD-83", N, J2], MD88: ["McDonnell Douglas MD-88", N, J2],
    CRJ2: ["Bombardier CRJ200", R, J2, "50"], CRJ7: ["Bombardier CRJ700", R, J2, "50–70"], CRJ9: ["Bombardier CRJ900", R, J2, "70–90"], CRJX: ["Bombardier CRJ1000", R, J2, "97–100"],
    E135: ["Embraer 135", R, J2, "30–37"], E145: ["Embraer 145", R, J2, "50"], E45X: ["Embraer 145XR", R, J2, "50"], E170: ["Embraer 170", R, J2, "65–76"], E75L: ["Embraer 175", R, J2, "70–78"], E75S: ["Embraer 175", R, J2, "70–78"],
    E190: ["Embraer 190", R, J2, "95–110"], E195: ["Embraer 195", R, J2, "110–125"], E290: ["Embraer 190-E2", R, J2, "95–114"], E295: ["Embraer 195-E2", R, J2, "120–146"],
    AT43: ["ATR 42", T, T2, "40–50"], AT45: ["ATR 42", T, T2, "40–50"], AT46: ["ATR 42", T, T2, "40–50"], AT72: ["ATR 72", T, T2, "66–78"], AT75: ["ATR 72", T, T2, "66–78"], AT76: ["ATR 72", T, T2, "66–78"],
    DH8A: ["Dash 8-100", T, T2, "37–39"], DH8B: ["Dash 8-200", T, T2, "37–39"], DH8C: ["Dash 8-300", T, T2, "50–56"], DH8D: ["Dash 8-400", T, T2, "70–78"], SF34: ["Saab 340", T, T2, "30–36"], SW4: ["Swearingen Metro", T, T2],
    C208: ["Cessna Caravan", U, T1, "9–13"], C408: ["Cessna SkyCourier", U, T2], PC12: ["Pilatus PC-12", U, T1, "6–9"], TBM7: ["TBM 700", U, T1, "4–5"], TBM8: ["TBM 850", U, T1, "4–5"], TBM9: ["TBM 900 series", U, T1, "4–5"],
    BE9L: ["Beechcraft King Air 90", U, T2, "5–7"], BE20: ["Beechcraft King Air 200", U, T2, "7–9"], B350: ["Beechcraft King Air 350", U, T2, "8–11"], P180: ["Piaggio Avanti", U, T2, "6–9"], DHC6: ["Twin Otter", U, T2, "15–19"],
    C25A: ["Cessna Citation CJ2", B, J2, "6–8"], C25B: ["Cessna Citation CJ3", B, J2, "6–9"], C25C: ["Cessna Citation CJ4", B, J2, "7–9"], C25M: ["Cessna Citation M2", B, J2, "5–7"], C525: ["Cessna CitationJet", B, J2, "5–6"], C510: ["Cessna Citation Mustang", B, J2, "4–5"],
    C550: ["Cessna Citation II", B, J2, "6–8"], C560: ["Cessna Citation V", B, J2, "7–8"], C56X: ["Cessna Citation Excel", B, J2, "7–9"], C650: ["Cessna Citation III", B, J2, "7–9"], C680: ["Cessna Citation Sovereign", B, J2, "8–12"], C68A: ["Cessna Citation Latitude", B, J2, "7–9"], C700: ["Cessna Citation Longitude", B, J2, "8–12"], C750: ["Cessna Citation X", B, J2, "8–12"],
    E50P: ["Embraer Phenom 100", B, J2, "4–6"], E55P: ["Embraer Phenom 300", B, J2, "6–9"], E545: ["Embraer Praetor 500", B, J2, "7–9"], E550: ["Embraer Praetor 600", B, J2, "8–12"], E35L: ["Embraer Legacy 600", B, J2, "10–13"], HDJT: ["HondaJet", B, J2, "4–6"], SF50: ["Cirrus Vision Jet", B, J1, "5–7"],
    CL30: ["Bombardier Challenger 300", B, J2, "8–10"], CL35: ["Bombardier Challenger 350", B, J2, "8–10"], CL60: ["Bombardier Challenger 600 series", B, J2, "9–12"], GL5T: ["Bombardier Global 5000", B, J2, "10–16"], GLEX: ["Bombardier Global 6000", B, J2, "10–17"], GL7T: ["Bombardier Global 7500", B, J2, "10–19"],
    LJ31: ["Learjet 31", B, J2, "6–8"], LJ35: ["Learjet 35", B, J2, "6–8"], LJ40: ["Learjet 40", B, J2, "6–7"], LJ45: ["Learjet 45", B, J2, "8–9"], LJ60: ["Learjet 60", B, J2, "6–8"], LJ75: ["Learjet 75", B, J2, "8–9"],
    GLF4: ["Gulfstream IV", B, J2, "12–16"], GLF5: ["Gulfstream V", B, J2, "12–18"], GLF6: ["Gulfstream G650", B, J2, "13–19"], GA5C: ["Gulfstream G500", B, J2, "13–19"], GA6C: ["Gulfstream G600", B, J2, "13–19"], G280: ["Gulfstream G280", B, J2, "8–10"], GALX: ["Gulfstream G200", B, J2, "8–10"], G150: ["Gulfstream G150", B, J2, "6–8"],
    F2TH: ["Dassault Falcon 2000", B, J2, "8–10"], F900: ["Dassault Falcon 900", B, J3, "12–14"], FA50: ["Dassault Falcon 50", B, J3, "8–9"], FA7X: ["Dassault Falcon 7X", B, J3, "12–16"], FA8X: ["Dassault Falcon 8X", B, J3, "12–16"], H25B: ["Hawker 800", B, J2, "8–9"], BE40: ["Beechjet 400", B, J2, "7–8"], PC24: ["Pilatus PC-24", B, J2, "6–10"],
    C150: ["Cessna 150", P, P1, "2"], C152: ["Cessna 152", P, P1, "2"], C172: ["Cessna 172 Skyhawk", P, P1, "4"], C182: ["Cessna 182 Skylane", P, P1, "4"], C206: ["Cessna 206 Stationair", P, P1, "6"], C210: ["Cessna 210 Centurion", P, P1, "6"], C310: ["Cessna 310", P, P2, "4–6"], C340: ["Cessna 340", P, P2, "6"], C414: ["Cessna 414", P, P2, "6–8"],
    P28A: ["Piper Cherokee", P, P1, "4"], P28R: ["Piper Arrow", P, P1, "4"], PA32: ["Piper Cherokee Six", P, P1, "6"], PA34: ["Piper Seneca", P, P2, "6"], PA44: ["Piper Seminole", P, P2, "4"], PA46: ["Piper Malibu", P, P1, "6"], P46T: ["Piper Meridian", U, T1, "6"], PA24: ["Piper Comanche", P, P1, "4"], J3: ["Piper Cub", P, P1, "2"],
    SR20: ["Cirrus SR20", P, P1, "4–5"], SR22: ["Cirrus SR22", P, P1, "4–5"], S22T: ["Cirrus SR22T", P, P1, "4–5"], BE33: ["Beechcraft Bonanza 33", P, P1, "4–5"], BE35: ["Beechcraft Bonanza 35", P, P1, "4–5"], BE36: ["Beechcraft Bonanza 36", P, P1, "6"], BE58: ["Beechcraft Baron 58", P, P2, "6"], DA40: ["Diamond DA40", P, P1, "4"], DA42: ["Diamond DA42", P, P2, "4"], DA62: ["Diamond DA62", P, P2, "5–7"], M20P: ["Mooney M20", P, P1, "4"], M20T: ["Mooney M20 Turbo", P, P1, "4"],
    R22: ["Robinson R22", H, P1, "2"], R44: ["Robinson R44", H, P1, "4"], R66: ["Robinson R66", H, H1, "5"], B06: ["Bell 206 JetRanger", H, H1, "5"], B407: ["Bell 407", H, H1, "7"], B412: ["Bell 412", H, H2], B429: ["Bell 429", H, H2, "8"], B505: ["Bell 505", H, H1, "5"],
    AS50: ["Airbus H125 / AS350", H, H1, "6"], EC20: ["Airbus H120", H, H1, "5"], EC30: ["Airbus H130", H, H1, "7–8"], EC35: ["Airbus H135", H, H2], EC45: ["Airbus H145", H, H2], AS65: ["Eurocopter Dauphin", H, H2], A109: ["Leonardo AW109", H, H2, "7–8"], A139: ["Leonardo AW139", H, H2, "12–15"], S76: ["Sikorsky S-76", H, H2], S92: ["Sikorsky S-92", H, H2], H60: ["Sikorsky Black Hawk", H, H2], H47: ["Boeing Chinook", H, H2],
    C17: ["Boeing C-17 Globemaster III", M, J4], C130: ["Lockheed C-130 Hercules", M, T4], C30J: ["Lockheed C-130J Super Hercules", M, T4], C5M: ["Lockheed C-5M Super Galaxy", M, J4], A400: ["Airbus A400M", M, T4], K35R: ["Boeing KC-135 Stratotanker", "Military tanker", J4], V22: ["Bell Boeing V-22 Osprey", "Military tiltrotor", H2], F16: ["F-16 Fighting Falcon", F, J1], F35: ["F-35 Lightning II", F, J1], F15: ["F-15 Eagle", F, J2], F18S: ["F/A-18 Super Hornet", F, J2], T38: ["T-38 Talon", F, J2]
  };
  const CARGO = /^(FDX|UPS|GTI|ABX|ATN|CKS|CLX|GEC|BCS|DHK|GSS|PAC|BOX|AJT|CKK|CAO|SQC|TAY|SRR|AHK|MTN|CFS|MPH)\d/;
  const LIGHT = { A1: P, A7: H, B1: "Glider", B2: "Balloon or airship" };
  const MAKERS = /\b(BOEING|AIRBUS HELICOPTERS|AIRBUS|EMBRAER|BOMBARDIER|CESSNA|PIPER|BEECH|GULFSTREAM|DASSAULT|PILATUS|CIRRUS|BELL|SIKORSKY|EUROCOPTER|AEROSPATIALE|ROBINSON|AGUSTA|LEONARDO|LEARJET|HONDA|DIAMOND|MOONEY|SWEARINGEN|DE HAVILLAND|LOCKHEED|MCDONNELL DOUGLAS)\b/g;
  const tidy = s => s.replace(MAKERS, w => w.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase())).replace(/\s*\((?:long|short) wing\)/i, "");

  /* a: one aircraft as the feed sends it. Anything not known is "". */
  function about(a) {
    const code = String(a.t || "").toUpperCase(), k = TYPES[code], y = /^\d{4}$/.test(a.year || "") ? +a.year : 0, now = new Date().getFullYear(), cargo = CARGO.test(String(a.flight || "").trim().toUpperCase());
    const year = y >= 1920 && y <= now ? y : 0, n = now - year;                       // the registry's year is to the nearest one, hence "about"
    const age = !year ? "" : n < 1 ? "new this year" : "about " + n + (n === 1 ? " year old" : " years old");
    const o = { name: k ? k[0] : tidy(String(a.desc || (code === "GND" ? "" : code))), kind: k ? k[1] : LIGHT[a.category] || "", engines: k ? k[2] : "", seats: k && !cargo ? k[3] || "" : "", year, age, cargo };
    if (cargo && /airliner|jet|turboprop/i.test(o.kind)) o.kind = o.kind === W ? "Wide-body cargo jet" : o.kind === N ? "Narrow-body cargo jet" : "Cargo " + o.kind.toLowerCase().replace("regional ", "");

    return o;
  }
  window.TBAircraft = { about, TYPES };
})();
