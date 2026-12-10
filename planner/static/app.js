/* Spinner planner — logika
 *
 * Pravda o kazdem bodu jsou STUPNE MOTORU (rotor r, rameno a1 = motor A, a2 = motor D),
 * protoze presne to robot dela. Poloha v cm se z nich jen pocita pres kalibraci.
 *
 * Kazdy krok trasy ma "mode" = jak se na nej dojede z predchoziho bodu:
 *   D      rotor i rameno najednou         -> 1x {'t':'D'}
 *   RA     nejdriv rotor, pak rameno        -> {'t':'R'} + {'t':'A'}
 *   AR     nejdriv rameno, pak rotor        -> {'t':'A'} + {'t':'R'}
 *   R      jen rotor (rameno zustava)       -> {'t':'R'}
 *   A      jen rameno (rotor zustava)       -> {'t':'A'}
 *   curve  Bezierova krivka v cm, rozsekana na kratke D prikazy
 *   raw    neznamy prikaz z importu (napr. S) - projde do exportu beze zmeny
 *
 * Trasa se sklada z BLOKU. Blok s dvojici dilku (dilek pro rameno A + protejsi pro D) ma tri typy,
 * blok bez dvojice (spolecny) jen jeden pevny (std). Kazdy blok konci na navazovacim bodu, takze
 * varianty jdou libovolne prohazovat. Kreslene varianty (B.variants):
 *   std   a) neni otoceny zadny z dvojice
 *   one   b) otoceny je prave jeden (kresli se pro dilek u ramene A, "otoceny A";
 *            otoceny D = stejne kroky s prohozenymi rameny A <-> D)
 *   both  c) otocene jsou oba (kdyz je prazdna, dopocita se z "one": rameno D dela to co A)
 * Klice pri jizde / exportu: std, A, D (= typ b), AD (= typ c).
 */
"use strict";

// ================================================================ konstanty hriste
// Polovina hriste 1280 x 1720 mm. Mapa je v cm, pocatek vlevo nahore, y dolu
// (stejna orientace jako obrazek zadani: T nahore, L vlevo).
const FIELD = { w: 128, h: 172 };
/** mm od stredu hriste (x doprava, y nahoru) -> cm na mape */
const mm = (x, y) => ({ x: FIELD.w / 2 + x / 10, y: FIELD.h / 2 - y / 10 });
const BLACK = { w: 70, h: 112 };                     // cerny obdelnik, uprostred
const YELLOW = { w: 44, h: 84.5 };                   // zluty obdelnik (zmereno z obrazku, +-1 cm)
const BRICK = { long: 9.6, short: 3.2 };             // dilek domina (cm)

// pozice dilku z vykresu (mm od stredu). Jmena jako v graphics.py.
const BRICKS = [];
[-300, -100, 100, 300].forEach((x, i) => {
  BRICKS.push({ name: "T" + (i + 1), ...mm(x, 708), vertical: true });
  BRICKS.push({ name: "B" + (i + 1), ...mm(x, -708), vertical: true });
});
[420, 140, -140, -420].forEach((y, i) => {
  BRICKS.push({ name: "L" + (i + 1), ...mm(-498, y), vertical: false });
  BRICKS.push({ name: "R" + (i + 1), ...mm(498, y), vertical: false });
});
BRICKS.sort((a, b) => a.name.localeCompare(b.name));

// protejsi dilek (stredova soumernost): T1<->B4, L1<->R4 ...
const OPPOSITE = {};
for (const b of BRICKS) {
  const o = BRICKS.find((x) => Math.abs(x.x - (FIELD.w - b.x)) < 0.1 && Math.abs(x.y - (FIELD.h - b.y)) < 0.1);
  OPPOSITE[b.name] = o.name;
}
// poradi 16 cisel z graphics.py (select_bricks): T1-T4, R1-R4, B4-B1, L4-L1
const ORDER = ["T1", "T2", "T3", "T4", "R1", "R2", "R3", "R4", "B4", "B3", "B2", "B1", "L4", "L3", "L2", "L1"];
const VARIANT_NAME = { std: "standard", A: "otočený A", D: "otočený D", AD: "oba otočené" };
// kreslene varianty bloku: typ a) zadny otoceny, b) jeden otoceny, c) oba otocene
const EDIT_VARS = ["std", "one", "both"];
const EDIT_NAME = { std: "žádný otočený", one: "jeden otočený", both: "oba otočené" };
const editKey = (v) => (v === "one" ? "A" : v === "both" ? "AD" : "std");      // varianta -> klic jizdy
const keyBase = (k) => (k === "std" ? "std" : k === "AD" ? "both" : "one");    // klic jizdy -> varianta
const normV = (v) => (EDIT_VARS.includes(v) ? v : "std");

// ================================================================ fyzika dilku (domino_sim.js, v2)
// Souradnice simulace: mm od osy rotoru, x doprava, y nahoru, uhly proti hodinkam od +x.
const SIM = window.DominoSim || null;
const TOOL_OFF = SIM ? -SIM.TOOL.offset / 10 : 5.5;   // cm, + = po směru hodin (mapa)
// poradi dilku v simulaci (START_POS): T1-T4, B1-B4, L1-L4, R1-R4
const SIM_NAMES = ["T1", "T2", "T3", "T4", "B1", "B2", "B3", "B4", "L1", "L2", "L3", "L4", "R1", "R2", "R3", "R4"];
const PIECE_COL = { B: "#2f6fd6", R: "#e03b3b", G: "#2fa84f", Y: "#f2c40f" };
/** bod mapy (cm, y dolu) -> mm simulace */
const toSim = (q) => ({ x: (q.x - FIELD.w / 2) * 10, y: (FIELD.h / 2 - q.y) * 10 });
const simUI = { layout: "A", slots: true, show: true, result: null, frame: 0, playing: false, running: false,
                auto: true, blockOnly: false, speed: 1, pending: null, lastKeys: null, noise: false, seed: 1, stale: false, jobId: 0, tol: 1, joints: false };

const MODE_TAG = { D: "2D", RA: "R›A", AR: "A›R", R: "R", A: "A", curve: "křivka", raw: "?" };

// ================================================================ stav aplikace
let CONST = { v: { max: [1000, 1000], ultra: [900, 500], fast: [700, 300], quick: [500, 200], slow: [250, 50] },
              rot_m: 10400, arm_m: 1002 / 60, safety_delay: 100, game_ms: 90000 };
let SERVER = false;
let REPO_FILES = [];          // .py soubory v repu (kvuli hledani MAPA_X_blocks.py)
let P = null;                 // projekt
let sel = -1;                 // vybrany krok (-1 = nic)
let tool = "select";
let view = null;              // viewBox {x,y,w,h}
let compiled = null;          // vysledek compile()
let hover = null;             // pozice mysi v cm
let undoStack = [], redoStack = [];
let exportFormat = "dict";
let bgImage = null;
let bgOpacity = 0.6;
let activeArm = 1;            // ktere rameno ovlada klik a pole x/y: 1 = motor A, 2 = motor D
const edit = { b: 0, v: "std" };   // upravovany blok a varianta (std / one)
let exportKind = "flat";      // flat = Move_log cele trasy, blocks = BLOCKS pro run_blocks.py
const robot = { connected: false, state: null, s: null, timer: null, playing: false, abort: false,
                follow: false, speed: "quick", waitEnter: null, maxSpeed: false };

/**
 * Vychozi kalibrace (zmereno tymem 29. 11. + fit z videa):
 *  - rotor: 10400 st. motoru = pul otacky -> 20800 na 360 deg; kladny rotor = proti hodinkam (video)
 *  - rameno: 22 cm na 500 st. -> 22,73 st/cm; kladne rameno = ven; cep U 68,8 cm od osy pri rameni 0 (video)
 *  - rameno A (motor A) zacina u zlutomodreho dilku (R4, vpravo dole) -> smer 134,4 deg
 *    (0 = nahoru, po smeru hodin); rameno D miri presne naproti
 *  - cep U 5,8 cm bokem od osy ramene, po smeru hodin (strana z videa)
 *  - vule rotoru celkem ~9 deg: tolik musi motor otocit pri zmene smeru, nez se ramena pohnou
 *  - dosah cepu 12-96 cm (video) -> rameno -1291 az 618
 */
function defaultCalib() {
  return { px: FIELD.w / 2, py: FIELD.h / 2, th0: 134.4, rotDir: -1, rotM: 20800, R0: 68.8, armDir: 1,
           armM: +(500 / 22).toFixed(3), backlash: 9, slack0: 1, aMin: -1291, aMax: 618,
           armBack: 0, armSlack0: 0,          // vule ramen (mm celkem, 0 = bez vule) a kde je rameno ve vuli na startu
           acc: 2000, over: CONST.safety_delay };
}
function defaultProject() {
  return { version: 3, name: "trasa", map: "A", jauto: 1, calib: defaultCalib(), anchors: [], start: { r: 0, a1: 0, a2: 0 },
           blocks: [newBlock({ name: "Blok 1" })], export: { file: "Main_Log.py", var: "Move_log", format: "dict" } };
}
let nextId = 1;
function newBlock(o) {
  return Object.assign({ id: nextId++, name: "Blok", pair: null, mono: null, junction: null, jPin: null, jmode: "D", jv: "fast",
                         preview: "std", startOne: null, variants: { std: [], one: [], both: [] } }, o);
}
/**
 * Start jizdy pro variantu prvniho bloku. Pri otocenem dilku muze robot startovat jinde
 * (startOne = start pro "otoceny A" v souradnicich standardniho startu). Otoceny D = prohozena
 * ramena, oba = rameno D jako A. Na kostce se motory nastavi na tyto hodnoty misto na 0.
 */
function blockStart(B, key) {
  const o = B.startOne;
  if (!o || key === "std" || !B.pair) return startState();
  const st = key === "D" ? { r: o.r, a1: o.a2, a2: o.a1 } : key === "AD" ? { r: o.r, a1: o.a1, a2: o.a1 } : { r: o.r, a1: o.a1, a2: o.a2 };
  return { ...st, s: sigma0(), s1: armSigma0(), s2: armSigma0() };
}
/** P.steps = kroky prave upravovaneho bloku a varianty (stejne pole, ne kopie) */
function bindSteps() {
  if (!P.blocks.length) P.blocks.push(newBlock({ name: "Blok 1" }));
  edit.b = Math.max(0, Math.min(edit.b, P.blocks.length - 1));
  const B = P.blocks[edit.b];
  edit.v = B.pair ? normV(edit.v) : "std";
  for (const v of EDIT_VARS) if (!B.variants[v]) B.variants[v] = [];
  P.steps = B.variants[edit.v];
}
function newStep(o) {
  // pin = bod pripnuty k mape {x, y (cm), arm, trim (cm)}: motory r/a1/a2 se z nej pri kazdem prepoctu
  // spocitaji znovu podle kalibrace a predchozi polohy. null = bod drzi stupne motoru (napr. import logu).
  return Object.assign({ id: nextId++, mode: "D", r: 0, a1: 0, a2: 0, v: "fast", split: null,
                         c: "", h1: null, h2: null, cstep: 4, raw: null, arm: 1, pin: null }, o);
}

// ================================================================ geometrie
const rad = (d) => d * Math.PI / 180;
const deg = (r) => r * 180 / Math.PI;
const round = (x) => Math.round(x);
const fmt = (x, d = 1) => (Math.round(x * 10 ** d) / 10 ** d).toLocaleString("cs-CZ", { minimumFractionDigits: d, maximumFractionDigits: d });

// Robot ma DVE ramena proti sobe: rameno 1 = motor A (a1), rameno 2 = motor D (a2), o 180 deg dal.
// Na konci ramene je cep U posunuty bokem o TOOL_OFF (cm, + = po smeru hodin) - vzdy podle DominoSim.TOOL, ne z kalibrace.
// Vule rotoru: hridel ramen (hub) se muze vuci motoru protocit o +-backlash. Stav robota proto
// nese i s = hub - motor (v motorovych stupnich); pri pohybu motoru hub "zaostava".

/** polovina vule v motorovych stupnich (C.backlash = cela vule ve stupnich na rameni) */
function bm() { const C = P.calib; return Math.abs(C.backlash) / 2 * C.rotM / 360; }
/** hub - motor na startu (motorove stupne); +1 = rameno ve vuli napred ve smeru kladneho rotoru */
function sigma0() { return P.calib.slack0 * bm(); }
function startState() { return { ...P.start, s: sigma0(), s1: armSigma0(), s2: armSigma0() }; }
/** poloha hridele ramen v motorovych stupnich */
function hub(st) { return st.r + (st.s ?? sigma0()); }
/** vule po pohybu motoru o dr */
function slackAfter(s, dr) { const B = bm(); return Math.max(-B, Math.min(B, s - dr)); }

// Vule ramen (vysuv dopredu / dozadu): kazde rameno ma vlastni motor a hreben, takze vlastni vuli.
// Stav robota nese s1 / s2 = skutecne rameno - motor (motorove stupne), stejne jako s u rotoru.
/** polovina vule ramene v motorovych stupnich (C.armBack = cela vule v mm) */
function bmA() { const C = P.calib; return Math.abs(C.armBack || 0) / 10 / 2 * C.armM; }
/** vule ramene na startu: +1 = rameno ve vuli napred (ve smeru + motoru), 0 = uprostred, -1 = vzadu */
function armSigma0() { return (P.calib.armSlack0 || 0) * bmA(); }
/** vule ramene po pohybu jeho motoru o da */
function armSlackAfter(s, da) { const B = bmA(); return Math.max(-B, Math.min(B, (s ?? armSigma0()) - da)); }
/** skutecna poloha ramene `arm` (motorove stupne v souradnicich kalibrace): motor + vule */
function armEff(st, arm) {
  const a = arm === 2 ? st.a2 : st.a1, s = arm === 2 ? st.s2 : st.s1;
  return a + (s ?? armSigma0()) - armSigma0();
}
/** vule vsech motoru po pohybu ze stavu `from` na motory `to` */
function slacksAfter(from, to) {
  return { s: slackAfter(from.s ?? sigma0(), to.r - from.r),
           s1: armSlackAfter(from.s1, to.a1 - from.a1), s2: armSlackAfter(from.s2, to.a2 - from.a2) };
}
/** hridel -> smer ramene 1 na mape (deg, 0 = nahoru, po smeru hodin +) */
function heading(H) { const C = P.calib; return C.th0 + C.rotDir * (H - sigma0()) * 360 / C.rotM; }
/** stupne motoru ramene -> vzdalenost cepu od osy (cm, bez bocniho posunu) */
function radius(a) { const C = P.calib; return C.R0 + C.armDir * a / C.armM; }
/** bod ramene se smerem hArm (deg) a vysunutim rho: {x,y} cep U, {ex,ey} konec ramene */
function polarXY(hArm, rho) {
  const C = P.calib, h = rad(hArm), ux = Math.sin(h), uy = -Math.cos(h);
  return { x: C.px + rho * ux + TOOL_OFF * Math.cos(h), y: C.py + rho * uy + TOOL_OFF * Math.sin(h),
           ex: C.px + rho * ux, ey: C.py + rho * uy };
}
function armXY(H, a, arm) { return polarXY(heading(H) + (arm === 2 ? 180 : 0), radius(a)); }
/** cep U ramene 1 nebo 2 pro stav robota {r,a1,a2,s,s1,s2} (s vuli rotoru i ramen) */
function tip(st, arm) { return armXY(hub(st), armEff(st, arm), arm); }
/** smer ramene `arm` na mape */
function armHeading(st, arm) { return heading(hub(st)) + (arm === 2 ? 180 : 0); }
/**
 * bod na mape -> motory pro rameno `arm`, kdyz robot prijede ze stavu `prev`.
 * Rotor se vybere nejbliz predchozi poloze a pocita s vuli (motor dojede o vuli dal).
 */
function fromXY(x, y, arm, prev) {
  const C = P.calib;
  let dx = x - C.px, dy = y - C.py;
  if (arm === 2) { dx = -dx; dy = -dy; }
  const d = Math.hypot(dx, dy), rho = Math.sqrt(Math.max(d * d - TOOL_OFF * TOOL_OFF, 0.01));
  const h = deg(Math.atan2(dx, -dy)) - deg(Math.atan2(TOOL_OFF, rho));
  let H = sigma0() + (h - C.th0) * C.rotM / (360 * C.rotDir);
  const Hp = hub(prev);
  H += Math.round((Hp - H) / C.rotM) * C.rotM;
  const B = bm();
  // "rotor se nehybe", kdyz je bod do 1 mm od predchoziho smeru (zaokrouhleni stupnu nesmi spustit vuli)
  const thr = Math.max(0.5, deg(0.1 / Math.max(rho, 1)) * C.rotM / 360);
  const r = H > Hp + thr ? H + B : H < Hp - thr ? H - B : prev.r;
  return { r: round(r), a: armMotorFor((rho - C.R0) * C.armM / C.armDir, arm, prev), H, rho };
}
/**
 * skutecna poloha ramene aPhys -> stupne motoru, kdyz rameno prijede ze stavu `prev`:
 * motor dojede o vuli ramene dal ve smeru pohybu (jako rotor). Bez vule = aPhys.
 */
function armMotorFor(aPhys, arm, prev) {
  const ap = armEff(prev, arm), BA = bmA(), a0 = armSigma0();
  if (BA === 0) return aPhys;
  const thr = Math.max(0.5, 0.1 * P.calib.armM);      // do 1 mm = rameno se nehybe
  return aPhys > ap + thr ? aPhys + BA + a0 : aPhys < ap - thr ? aPhys - BA + a0 : (arm === 2 ? prev.a2 : prev.a1);
}
function clampArm(a) { const C = P.calib; return Math.min(C.aMax, Math.max(C.aMin, a)); }

// ================================================================ body pripnute k mape
/** rozdil vysunuti druhého ramene oproti rameni `arm` ve stavu st (cm, skutecne polohy) */
function trimAt(st, arm) { return radius(armEff(st, arm === 1 ? 2 : 1)) - radius(armEff(st, arm)); }
/** spendlik z polohy robota: kde je cep ramene `arm` na mape + rozdil ramen */
function pinFrom(st, arm) { const q = tip(st, arm); return { x: q.x, y: q.y, arm, trim: trimAt(st, arm) }; }
/**
 * spendlik -> motory pri prijezdu ze stavu prev (pres aktualni kalibraci, s vuli rotoru i ramen).
 * Vrati {r, a1, a2, out}; out = rameno muselo byt omezeno na dosah.
 */
function resolvePin(p, prev) {
  const C = P.calib, m = fromXY(p.x, p.y, p.arm, prev);
  const act = clampArm(m.a), aPhys = (m.rho - C.R0) * C.armM / C.armDir;
  const other = p.arm === 1 ? 2 : 1;
  const oth = clampArm(armMotorFor(aPhys + (p.trim || 0) * C.armM / C.armDir, other, prev));
  const a1 = round(p.arm === 1 ? act : oth), a2 = round(p.arm === 1 ? oth : act);
  return { r: m.r, a1, a2, out: act !== m.a };
}
/**
 * Navazovaci bod bloku je VZDY posledni bod jeho standardu. Posledni bod otoceneho A je jeho pevna
 * kopie (step.sync), takze oba bloky maji stejny pevny zacatek (konec predchoziho) i konec.
 */
function resolveJunctions() {
  let st = startState();
  P.blocks.forEach((B, bi) => {
    const std = B.variants.std || [];
    const end = compileSteps(std, st).end;
    if (std.length) {
      B.junction = { r: round(end.r), a1: round(end.a1), a2: round(end.a2) };
      B.jPin = null;
      syncOneEnd(B, bi === 0 ? blockStart(B, "A") : st, "one");
      syncOneEnd(B, bi === 0 ? blockStart(B, "AD") : st, "both");
    } else { B.junction = null; B.jPin = null; }
    st = B.junction ? { ...B.junction, ...slacksAfter(end, B.junction) } : end;
  });
}
/**
 * Stare projekty meli navazovaci bod zvlast (konec bloku = dojezd z posledniho kroku). Ted je to posledni bod
 * standardu, takze se dojezd prevede na normalni posledni krok standardu (trasa zustane stejna).
 */
function migrateJunctions() {
  let st = startState();
  P.blocks.forEach((B) => {
    const std = B.variants.std || [], J = B.junction;
    let end = compileSteps(std, st).end;
    if (std.length && J && !sameState(end, J)) {
      const m = B.jmode;
      std.push(newStep({ mode: m === "RA" || m === "AR" ? m : "D", r: J.r, a1: J.a1, a2: J.a2, v: B.jv || "fast",
                         pin: B.jPin && !B.jPin.pending && Number.isFinite(B.jPin.x) ? { ...B.jPin } : null }));
      end = compileSteps(std, st).end;
    }
    st = std.length ? end : st;
  });
  P.jauto = 1;
}
/** posledni krok varianty "jeden otoceny" / "oba otocene" = kopie posledniho kroku standardu (dojezd na navazovaci bod) */
function syncOneEnd(B, start, v = "one") {
  const one = B.variants[v] || [], std = B.variants.std, J = B.junction;
  one.forEach((s, i) => { if (s.sync && i < one.length - 1) delete s.sync; });   // uz neni posledni
  if (!one.length || !J) return;
  const ls = std[std.length - 1], last = one[one.length - 1];
  const fill = (s) => Object.assign(s, { mode: "D", r: J.r, a1: J.a1, a2: J.a2, v: ls.v, split: ls.split ? [...ls.split] : null,
                                         c: ls.c || "", pin: null, h1: null, h2: null, sync: true });
  if (last.sync) { fill(last); return; }
  const end = compileSteps(one, start).end;
  if (sameState(end, J)) {                   // uz tam konci
    if (last.mode === "D" || last.mode === "R" || last.mode === "A" || last.mode === "RA" || last.mode === "AR") fill(last);
    return;
  }
  one.push(fill(newStep({})));
}
/** a pro rameno arm -> {a1,a2} se zachovanim rozdilu trim = a2 - a1 */
function armsFrom(a, arm, trim) { return arm === 2 ? { a1: a - trim, a2: a } : { a1: a, a2: a + trim }; }

// ================================================================ rychlosti a cas
function speedNames() { return Object.keys(CONST.v); }
/** [rotor, A, D] v deg/s pro krok */
function speedVals(s) {
  const n = s.split || [s.v, s.v, s.v];
  const g = (name, i) => (CONST.v[name] || CONST.v.fast)[i];
  return [g(n[0], 0), g(n[1], 1), g(n[2], 1)];
}
/** lichobeznikovy profil: vrati {T, at(t)->ujeta draha} */
function profile(d, v, A) {
  d = Math.abs(d);
  if (d < 0.5 || v <= 0) return { T: 0, at: () => d };
  if (d >= v * v / A) {
    const ta = v / A, T = d / v + ta;
    return { T, at: (t) => t <= 0 ? 0 : t >= T ? d : t < ta ? 0.5 * A * t * t
             : t < T - ta ? 0.5 * A * ta * ta + v * (t - ta) : d - 0.5 * A * (T - t) ** 2 };
  }
  const tp = Math.sqrt(d / A), T = 2 * tp;
  return { T, at: (t) => t <= 0 ? 0 : t >= T ? d : t < tp ? 0.5 * A * t * t : d - 0.5 * A * (T - t) ** 2 };
}
/**
 * Plynuly 2D pohyb (prikaz D, stejne jako _2D v main.py): motor s nejdelsim pohybem jede svou
 * rychlosti, ostatni se zpomali tak, aby vsechny dojely na cil najednou.
 * Motor, ktery se nehybe, si necha puvodni rychlost (na kostce stejne nic neudela).
 */
function syncV(from, to, V) {
  const d = [to.r - from.r, to.a1 - from.a1, to.a2 - from.a2].map(Math.abs);
  const T = Math.max(...d.map((x, i) => (V[i] > 0 ? x / V[i] : 0)));
  if (!(T > 0)) return [...V];
  // pod ~1 deg/s kostka rychlost zaokrouhli na 0 a motor odmitne ("Invalid argument"), tak aspon MIN_V
  return d.map((x, i) => (x < 0.5 ? V[i] : Math.min(V[i], Math.max(MIN_V, x / T))));
}
const MIN_V = 5;
/** simulace jednoho prikazu: drahy cepu obou ramen, cas a vule na konci (t = "D" -> plynuly 2D) */
function simulate(from, to, V, t) {
  if (t === "D") V = syncV(from, to, V);
  const A = P.calib.acc;
  const pr = profile(to.r - from.r, V[0], A), p1 = profile(to.a1 - from.a1, V[1], A), p2 = profile(to.a2 - from.a2, V[2], A);
  const T = Math.max(pr.T, p1.T, p2.T);
  const n = Math.max(2, Math.min(80, Math.ceil(Math.abs(to.r - from.r) / 80) + 8));
  const pts1 = [], pts2 = [];
  const sg = (x) => (x < 0 ? -1 : 1);
  let s = from.s ?? sigma0(), lastR = from.r;
  let s1 = from.s1 ?? armSigma0(), s2 = from.s2 ?? armSigma0(), last1 = from.a1, last2 = from.a2;
  for (let i = 0; i <= n; i++) {
    const t = T * i / n;
    const r = from.r + sg(to.r - from.r) * pr.at(t);
    s = slackAfter(s, r - lastR); lastR = r;
    const a1 = from.a1 + sg(to.a1 - from.a1) * p1.at(t), a2 = from.a2 + sg(to.a2 - from.a2) * p2.at(t);
    s1 = armSlackAfter(s1, a1 - last1); last1 = a1;
    s2 = armSlackAfter(s2, a2 - last2); last2 = a2;
    const st = { r, s, a1, a2, s1, s2 };
    pts1.push(tip(st, 1)); pts2.push(tip(st, 2));
  }
  return { pts1, pts2, T, s, s1, s2 };
}

// ================================================================ krivky
function bez(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return { x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
           y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y };
}
function bezLen(p0, p1, p2, p3) {
  let L = 0, last = p0;
  for (let i = 1; i <= 30; i++) { const q = bez(p0, p1, p2, p3, i / 30); L += Math.hypot(q.x - last.x, q.y - last.y); last = q; }
  return L;
}
function ensureHandles(s, A, B) {
  if (!s.h1) s.h1 = { x: A.x + (B.x - A.x) / 3, y: A.y + (B.y - A.y) / 3 };
  if (!s.h2) s.h2 = { x: A.x + (B.x - A.x) * 2 / 3, y: A.y + (B.y - A.y) * 2 / 3 };
}

// ================================================================ preklad trasy na prikazy
/**
 * Projde celou trasu: stav robota po kazdem kroku, prikazy logu, simulovane drahy a casy.
 * Kroky R/A si dopocitaji zamcene hodnoty z predchoziho bodu (at inspektor ukazuje pravdu).
 */
function compileSteps(steps, start) {
  const C = P.calib;
  let cur = { ...start };
  const out = { states: [], cmds: [], perStep: [], total: 0, warnings: [] };

  steps.forEach((s, i) => {
    const prev = { ...cur };
    const V = speedVals(s);
    const vOut = s.split ? [...s.split] : s.v;
    const step = { cmds: [], paths: [], paths2: [], T: 0, warn: [], from: prev };

    // bod pripnuty k mape: motory spocitat z polohy na mape (kalibrace / start se mohly zmenit)
    if (s.pin && !s.pin.pending && s.mode !== "raw") {
      const q = resolvePin(s.pin, prev);
      s.r = q.r; s.a1 = q.a1; s.a2 = q.a2;
      if (q.out) step.warn.push("bod na mapě je mimo dosah ramene, rameno je omezené");
    }
    if (s.mode === "R") { s.a1 = prev.a1; s.a2 = prev.a2; }
    if (s.mode === "A") { s.r = prev.r; }

    const tgt = { r: s.r, a1: s.a1, a2: s.a2 };
    const push = (t, to) => {
      const sim = simulate(cur, to, V, t);
      const T = sim.T + C.over / 1000;
      const cmd = { step: i, t, to: { r: to.r, a1: to.a1, a2: to.a2 }, V, vname: s.v,
                    vsplit: s.split ? [...s.split] : null, c: "", T };
      cmd.entry = entryFor(cmd);
      step.cmds.push(cmd); out.cmds.push(cmd);
      step.paths.push(sim.pts1); step.paths2.push(sim.pts2); step.T += T;
      cur = { r: to.r, a1: to.a1, a2: to.a2, s: sim.s, s1: sim.s1, s2: sim.s2 };
    };

    switch (s.mode) {
      case "D": push("D", tgt); break;
      case "R": push("R", { ...prev, r: tgt.r }); break;
      case "A": push("A", { ...prev, a1: tgt.a1, a2: tgt.a2 }); break;
      case "RA": push("R", { ...prev, r: tgt.r }); push("A", tgt); break;
      case "AR": push("A", { ...prev, a1: tgt.a1, a2: tgt.a2 }); push("R", tgt); break;
      case "curve": {
        const arm = s.arm || 1;
        const A = tip(prev, arm), B = tip({ ...tgt, ...slacksAfter(prev, tgt) }, arm);
        ensureHandles(s, A, B);
        const n = Math.max(2, Math.ceil(bezLen(A, s.h1, s.h2, B) / Math.max(0.5, s.cstep || 4)));
        const t0 = prev.a2 - prev.a1, t1 = tgt.a2 - tgt.a1;
        for (let k = 1; k < n; k++) {
          const q = bez(A, s.h1, s.h2, B, k / n);
          const m = fromXY(q.x, q.y, arm, cur);
          const a = clampArm(m.a);
          if (a !== m.a) step.warn.push("křivka vede mimo dosah ramene");
          const am = armsFrom(a, arm, t0 + (t1 - t0) * k / n);
          push("D", { r: m.r, a1: round(am.a1), a2: round(am.a2) });
        }
        push("D", tgt);
        step.curve = { A, B, h1: s.h1, h2: s.h2 };
        break;
      }
      case "raw": {
        const cmd = { step: i, t: "raw", to: { ...cur }, V, entry: s.raw, T: C.over / 1000, raw: true };
        step.cmds.push(cmd); out.cmds.push(cmd); step.T += cmd.T;
        step.warn.push("tenhle příkaz planner neumí zobrazit, do logu projde beze změny");
        break;
      }
    }
    if (step.cmds.length && s.c && s.mode !== "raw") {
      step.cmds[0].c = s.c; step.cmds[0].entry = entryFor(step.cmds[0]);
    }
    if (s.mode !== "raw" && [cur.a1, cur.a2].some((a) => a < C.aMin - 0.5 || a > C.aMax + 0.5))
      step.warn.push("rameno mimo dosah (" + C.aMin + " až " + C.aMax + ")");
    step.warn = [...new Set(step.warn)];
    // pripnuty bod upraveny ve stupnich (sipky, pole motoru, robot): prepinout na mapu tam, kde ted skoncil
    if (s.pin && s.pin.pending && s.mode !== "raw") s.pin = pinFrom(cur, s.pin.arm || 1);
    out.states.push({ ...cur });
    out.perStep.push(step);
    out.total += step.T;
  });
  out.end = cur;
  return out;
}

/** prikaz -> polozka logu (format Main_Log.py) */
function entryFor(c) {
  if (c.raw) return c.entry;
  // xy = [rotor, A, D] = cil VSECH motoru (i tech, ktere se v prikazu nehybou)
  // R = jen rotor, A = jen ramena, D = vse najednou (plynule, viz syncV)
  const xy = [round(c.to.r), round(c.to.a1), round(c.to.a2)];
  return { xy, t: c.t, c: c.c || "", v: (c.t === "D" && c.vsplit) || c.vname };
}
const sameState = (a, b) => Math.abs(a.r - b.r) < 1 && Math.abs(a.a1 - b.a1) < 1 && Math.abs(a.a2 - b.a2) < 1;

/**
 * Prikazy jednoho bloku pro variantu key (std / A / D / AD) od stavu start,
 * vcetne dojezdu na navazovaci bod. Drahy a casy se po uprave prikazu znovu nasimuluji.
 */
function blockCmds(B, key, start) {
  const C = P.calib, warn = [];
  let base = keyBase(key), derived = false;
  if (base === "both" && !(B.variants.both || []).length) {
    base = "one"; derived = true;                // "oba" nenakreslene: z "jeden otoceny", D zopakuje A
  }
  if (base === "one" && !(B.variants.one || []).length) {
    warn.push(key === "AD" ? "varianty „oba otočené“ i „jeden otočený“ jsou prázdné, jede standard"
                           : "varianta „jeden otočený“ je prázdná, jede standard");
    base = "std"; derived = false;
  }
  const comp = compileSteps(B.variants[base] || [], start);
  let cmds = comp.cmds.map((c) => ({ ...c, to: { ...c.to }, V: [...c.V], vsplit: c.vsplit ? [...c.vsplit] : null }));
  if (base === "one" && key === "D") {          // otoceny dilek je u ramene D: prohodit ramena
    for (const c of cmds) {
      if (c.raw) { warn.push("neznámý příkaz se nedá prohodit, jde beze změny"); continue; }
      c.to = { r: c.to.r, a1: c.to.a2, a2: c.to.a1 };
      c.V = [c.V[0], c.V[2], c.V[1]];
      if (c.vsplit) c.vsplit = [c.vsplit[0], c.vsplit[2], c.vsplit[1]];
    }
  }
  if (base === "one" && key === "AD" && derived) {   // oba otocene dopocitane: rameno D kopiruje rameno A
    for (const c of cmds) {
      if (c.raw) continue;
      c.to = { ...c.to, a2: c.to.a1 };
      c.V = [c.V[0], c.V[1], c.V[1]];
      if (c.vsplit) c.vsplit = [c.vsplit[0], c.vsplit[1], c.vsplit[1]];
    }
  }
  // dojezd na navazovaci bod
  const endOf = () => { const l = [...cmds].reverse().find((c) => !c.raw); return l ? l.to : start; };
  if (B.junction) {
    const J = { r: round(B.junction.r), a1: round(B.junction.a1), a2: round(B.junction.a2) }, e = endOf();
    if (!sameState(e, J)) {
      const V = speedVals({ v: B.jv, split: null });
      const mk = (t, to) => ({ t, to, V, vname: B.jv, vsplit: null, c: "", junction: true });
      if (B.jmode === "RA") cmds.push(mk("R", { ...e, r: J.r }), mk("A", J));
      else if (B.jmode === "AR") cmds.push(mk("A", { ...e, a1: J.a1, a2: J.a2 }), mk("R", J));
      else cmds.push(mk("D", J));
    }
    if (J.a1 !== J.a2) warn.push("navazovací bod má rozdílné A a D, prohozené varianty pak nenavážou");
  } else if (B.pair) warn.push("blok nemá navazovací bod");
  // znovu nasimulovat
  let cur = { ...start };
  const paths1 = [], paths2 = [];
  let T = 0;
  for (const c of cmds) {
    if (c.raw) { c.T = C.over / 1000; T += c.T; continue; }
    const to = c.t === "R" ? { ...cur, r: c.to.r } : c.t === "A" ? { ...cur, a1: c.to.a1, a2: c.to.a2 } : c.to;
    const sim = simulate(cur, to, c.V, c.t);
    c.T = sim.T + C.over / 1000; T += c.T;
    paths1.push({ pts: sim.pts1, junction: !!c.junction }); paths2.push({ pts: sim.pts2, junction: !!c.junction });
    cur = { r: to.r, a1: to.a1, a2: to.a2, s: sim.s, s1: sim.s1, s2: sim.s2 };
    c.to = { r: to.r, a1: to.a1, a2: to.a2 };     // xy v logu = cil vsech motoru
    c.entry = entryFor(c);
  }
  return { cmds, paths1, paths2, T, end: cur, start, warn, base, comp };
}

/**
 * Jednobarevny dilek dvojice (B.mono = 0 prvni / 1 druhy dilek) vypada stejne otoceny i neotoceny,
 * takze jeho otoceni je volne: z obou variant jede ta s kratsim casem (napr. misto "otoceny A"
 * rovnou "oba otocene", kdyz je to kratsi). startFor(k) = start bloku ve variante k.
 */
function bestKey(B, key, startFor) {
  if (!B.pair || (B.mono !== 0 && B.mono !== 1)) return key;
  const f = [key === "A" || key === "AD", key === "D" || key === "AD"];
  f[B.mono] = !f[B.mono];
  const alt = f[0] && f[1] ? "AD" : f[0] ? "A" : f[1] ? "D" : "std";
  const T = (k) => blockCmds(B, k, startFor(k)).T;
  return T(alt) < T(key) - 1e-6 ? alt : key;
}

/** cela trasa: bloky za sebou, kazdy ve variante z nahledu (B.preview) */
function compileRoute() {
  let st = startState();
  const out = { blocks: [], cmds: [], total: 0 };
  P.blocks.forEach((B, bi) => {
    const asked = B.pair ? (B.preview || "std") : "std";
    const key = bestKey(B, asked, (k) => (bi === 0 ? blockStart(B, k) : st));
    if (bi === 0) st = blockStart(B, key);
    const r = blockCmds(B, key, st);
    r.key = key;
    r.asked = asked;
    r.cmds.forEach((c) => { c.block = bi; out.cmds.push(c); });
    out.blocks.push(r);
    out.total += r.T;
    st = r.end;
  });
  out.end = st;
  return out;
}

/** hlavni preklad: cela trasa + kroky upravovaneho bloku */
function compile() {
  resolveJunctions();                                 // navazovaci body pripnute k mape -> stupne motoru
  const route = compileRoute();
  const B = P.blocks[edit.b], key = editKey(edit.v);
  const start = edit.b === 0 ? blockStart(B, key) : route.blocks[edit.b].start;
  const out = compileSteps(P.steps, start);
  out.route = route;
  out.editStart = start;
  out.editRes = blockCmds(B, key, start);
  out.total = route.total;
  return out;
}

/** dict -> starý formát main.py ['A', hodnota, motor, rychlost, komentar] */
function toOldFormat(entries, warn) {
  const out = [];
  const speed = (v) => (Array.isArray(v) ? v[0] : v);
  for (const e of entries) {
    if (Array.isArray(e)) { out.push(e); continue; }
    const c = e.c ? [e.c] : [];
    const [r, a1, a2] = e.xy || [];               // novy format: xy = [rotor, A, D]
    if (e.t === "R") out.push(["A", r, 0, speed(e.v), ...c]);
    else if (e.t === "A") {
      if (a1 !== a2) warn.add("starý formát neumí rozdílné A a D, použije se A");
      out.push(["A", a1, 1, speed(e.v), ...c]);
    } else if (e.t === "D") {
      if (a1 !== a2) warn.add("starý formát neumí rozdílné A a D, použije se A");
      if (Array.isArray(e.v)) warn.add("starý formát neumí rychlost zvlášť pro motory, použije se rychlost rotoru");
      out.push(["D", r, a1, speed(e.v), ...c]);
    } else warn.add("příkaz '" + e.t + "' se do starého formátu nedá převést, vynechán");
  }
  return out;
}

/** vypise hodnotu jako python repr (stejne jako server pri ukladani) */
function pyRepr(v) {
  if (v === null || v === undefined) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === "string") {             // stejne jako python repr()
    const t = v.replace(/\\/g, "\\\\");
    if (v.includes("'") && !v.includes('"')) return '"' + t + '"';
    return "'" + t.replace(/'/g, "\\'") + "'";
  }
  if (Array.isArray(v)) return "[" + v.map(pyRepr).join(", ") + "]";
  return "{" + Object.entries(v).map(([k, x]) => pyRepr(k) + ": " + pyRepr(x)).join(", ") + "}";
}
function exportEntries() {
  const warn = new Set();
  let entries = compiled.route.cmds.map((c) => c.entry).filter(Boolean);
  if (exportFormat === "list") entries = toOldFormat(entries, warn);
  else if (entries.some(Array.isArray)) warn.add("v trase jsou příkazy ve starém formátu, nový formát je neumí");
  return { entries, warn: [...warn] };
}
function exportText(name) {
  const calib = "\n" + calibText(name);
  if (exportKind === "blocks") return blocksText(name, exportBlocks().blocks) + calib;
  const { entries } = exportEntries();
  if (!entries.length) return name + "= []\n" + calib;
  return name + "= [\n" + entries.map((e) => " " + pyRepr(e)).join(",\n") + "]\n" + calib;
}
/** kalibrace ramen + start robota, uklada se vedle logu jako <log>_calib */
function exportCalib() {
  return { calib: { ...P.calib }, start: [round(P.start.r), round(P.start.a1), round(P.start.a2)] };
}
/** stejny tvar textu, jaky zapise server (format_calib) */
function calibText(name) {
  const c = exportCalib();
  return name + "_calib= {\n" + Object.entries(c).map(([k, v]) => " " + pyRepr(k) + ": " + pyRepr(v) + ",").join("\n") + "\n}\n";
}
/** nacte kalibraci a start ulozene vedle logu; vrati true, kdyz neco nacetl */
function applyCalib(c) {
  if (!c || typeof c !== "object") return false;
  if (c.calib && typeof c.calib === "object") { P.calib = Object.assign(defaultCalib(), c.calib); delete P.calib.off; }
  if (Array.isArray(c.start) && c.start.length === 3 && c.start.every(Number.isFinite))
    P.start = { r: c.start[0], a1: c.start[1], a2: c.start[2] };
  return true;
}
/** vsechny bloky se vsemi variantami pro run_blocks.py */
function exportBlocks() {
  const warn = new Set(), blocks = [];
  P.blocks.forEach((B, bi) => {
    const o = { name: B.name, pair: B.pair ? [...B.pair] : null };
    const keys = B.pair ? ["std", "A", "D", "AD"] : ["std"];
    if (bi === 0) {
      o.start = {};
      for (const key of keys) { const st = blockStart(B, key); o.start[key] = [round(st.r), round(st.a1), round(st.a2)]; }
    }
    for (const key of keys) {
      const start = bi === 0 ? blockStart(B, key) : compiled.route.blocks[bi].start;
      const r = blockCmds(B, key, start);
      r.warn.forEach((w) => warn.add(B.name + ": " + w));
      o[key] = r.cmds.map((c) => c.entry).filter(Boolean);
      if (o[key].some(Array.isArray)) warn.add(B.name + ": příkazy ve starém formátu run_blocks.py neumí");
    }
    if (B.pair && (B.mono === 0 || B.mono === 1)) {   // jednobarevny dilek: kostka pojede kratsi variantu
      const use = {};
      for (const key of keys) {
        const alt = bestKey(B, key, (k) => (bi === 0 ? blockStart(B, k) : compiled.route.blocks[bi].start));
        if (alt !== key) use[key] = alt;
      }
      o.mono = B.mono;
      if (Object.keys(use).length) o.use = use;
    }
    blocks.push(o);
  });
  return { blocks, warn: [...warn] };
}
/** stejny tvar textu, jaky zapise server (format_blocks) */
function blocksText(name, blocks) {
  const out = [name + "= ["];
  for (const b of blocks) {
    out.push(" {'name': " + pyRepr(b.name) + ", 'pair': " + pyRepr(b.pair) + ",");
    if (b.mono !== undefined) out.push("  'mono': " + pyRepr(b.mono) + ",");
    if (b.use) out.push("  'use': " + pyRepr(b.use) + ",");
    if (b.start) out.push("  'start': " + pyRepr(b.start) + ",");
    for (const k of ["std", "A", "D", "AD"]) {
      if (!(k in b)) continue;
      out.push("  " + pyRepr(k) + ": [");
      for (const e of b[k]) out.push("   " + pyRepr(e) + ",");
      out.push("  ],");
    }
    out.push(" },");
  }
  out.push("]");
  return out.join("\n") + "\n";
}

// ================================================================ import
/** prevede log (novy i stary format) na kroky trasy */
let importWarn = new Set();         // upozorneni z posledniho importu
function importEntries(entries, from) {
  const steps = [];
  if (!from) importWarn = new Set();
  let cur = { ...(from || compiled.editStart) };
  if (!from && P.steps.length && importMode === "append") cur = { ...compiled.states[compiled.states.length - 1] };
  for (const e of entries) {
    if (Array.isArray(e)) {                       // stary format
      const [t, val, idx, sp, c] = e;
      if (t === "A" && idx === 0) steps.push(newStep({ mode: "R", r: val, a1: cur.a1, a2: cur.a2, v: sp, c: c || "" }));
      else if (t === "A") steps.push(newStep({ mode: "A", r: cur.r, a1: val, a2: val, v: sp, c: c || "" }));
      else if (t === "D") steps.push(newStep({ mode: "D", r: val, a1: idx, a2: idx, v: sp, c: e[4] || "" }));
      else { steps.push(newStep({ mode: "raw", raw: e, r: cur.r, a1: cur.a1, a2: cur.a2, c: "" })); continue; }
    } else {
      const v = Array.isArray(e.v) ? e.v[0] : (e.v || "fast");
      const split = Array.isArray(e.v) ? [...e.v] : null;
      const xy = Array.isArray(e.xy) ? e.xy : [];
      if (xy.length === 3 && xy.every(Number.isFinite) && ["R", "A", "D"].includes(e.t)) {
        // novy format: xy = [rotor, A, D], cil vsech motoru
        const [r, a1, a2] = xy;
        if (e.t === "R" && (a1 !== cur.a1 || a2 !== cur.a2)) importWarn.add("R příkaz s jinými rameny, než kde robot je – ramena se v R nehýbou");
        if (e.t === "A" && r !== cur.r) importWarn.add("A příkaz s jiným rotorem, než kde robot je – rotor se v A nehýbe");
        if (e.t === "R") steps.push(newStep({ mode: "R", r, a1: cur.a1, a2: cur.a2, v, c: e.c || "" }));
        else if (e.t === "A") steps.push(newStep({ mode: "A", r: cur.r, a1, a2, v, c: e.c || "" }));
        else steps.push(newStep({ mode: "D", r, a1, a2, v, split, c: e.c || "" }));
      }
      // predchozi dict format (xy jen menenych motoru)
      else if (e.t === "R" && xy.length === 1) steps.push(newStep({ mode: "R", r: e.xy[0], a1: cur.a1, a2: cur.a2, v, c: e.c || "" }));
      else if (e.t === "A" && xy.length === 2 && xy.every(Number.isFinite))
        steps.push(newStep({ mode: "A", r: cur.r, a1: e.xy[0], a2: e.xy[1], v, c: e.c || "" }));
      else if (e.t === "D" && xy.length === 2 && Array.isArray(xy[0]))
        steps.push(newStep({ mode: "D", r: e.xy[0][0], a1: e.xy[1][0], a2: e.xy[1][1] ?? e.xy[1][0], v, split, c: e.c || "" }));
      else { steps.push(newStep({ mode: "raw", raw: e, r: cur.r, a1: cur.a1, a2: cur.a2 })); continue; }
    }
    const s = steps[steps.length - 1];
    cur = { r: s.r, a1: s.a1, a2: s.a2 };
  }
  return steps;
}
let importMode = "replace";

// ================================================================ historie (zpet / znovu)
function snapshot() { return JSON.stringify({ blocks: P.blocks, calib: P.calib, start: P.start, anchors: P.anchors, edit }); }
function pushHistory() { undoStack.push(snapshot()); if (undoStack.length > 150) undoStack.shift(); redoStack = []; }
function restore(json) {
  const o = JSON.parse(json);
  P.blocks = o.blocks; P.calib = o.calib; P.anchors = o.anchors;
  if (o.start) P.start = o.start;
  if (o.edit) { edit.b = o.edit.b; edit.v = o.edit.v; }
  viewSet.clear();
  bindSteps();
  sel = Math.min(sel, P.steps.length - 1);
}
function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); refresh(true); }
function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); refresh(true); }

// ================================================================ server
async function api(path, body) {
  try {
    const r = await fetch(path, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch (e) {
    return { ok: false, error: "server neběží (spusť python planner/server.py)" };
  }
}

// ================================================================ vykresleni mapy
const svg = document.getElementById("map");
function fitView() {
  // nahore nechat misto na listu nastroju, dole na popisky
  const r = svg.getBoundingClientRect(), padTop = 62, padBot = 14, m = 4;
  const hAvail = Math.max(50, r.height - padTop - padBot);
  const W = FIELD.w + 2 * m, H = FIELD.h + 2 * m;
  const k = Math.max(W / Math.max(1, r.width), H / hAvail);    // cm na pixel
  view = { w: r.width * k, h: r.height * k };
  view.x = FIELD.w / 2 - view.w / 2;
  view.y = -m - padTop * k + (hAvail * k - H) / 2;
}
function ptsAttr(pts) { return pts.map((p) => p.x.toFixed(2) + "," + p.y.toFixed(2)).join(" "); }

function renderMap() {
  if (!view) fitView();
  svg.setAttribute("viewBox", [view.x, view.y, view.w, view.h].join(" "));
  const C = P.calib, h = [];
  const rect = (cls, cx, cy, w, hh, extra = "") => `<rect class="${cls}" x="${cx - w / 2}" y="${cy - hh / 2}" width="${w}" height="${hh}" ${extra}/>`;
  const line = (cls, a, b) => `<line class="${cls}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;

  // hriste
  h.push(`<rect class="f-field" x="0" y="0" width="${FIELD.w}" height="${FIELD.h}"/>`);
  if (bgImage) h.push(`<image href="${bgImage}" x="0" y="0" width="${FIELD.w}" height="${FIELD.h}" preserveAspectRatio="none" opacity="${bgOpacity}"/>`);
  for (let x = 4; x < FIELD.w; x += 10) h.push(`<line class="f-grid" x1="${x}" y1="0" x2="${x}" y2="${FIELD.h}"/>`);
  for (let y = 6; y < FIELD.h; y += 10) h.push(`<line class="f-grid" x1="0" y1="${y}" x2="${FIELD.w}" y2="${y}"/>`);
  h.push(rect("f-black", FIELD.w / 2, FIELD.h / 2, BLACK.w, BLACK.h));
  h.push(rect("f-start", FIELD.w / 2, FIELD.h / 2, YELLOW.w, YELLOW.h));

  // dosah ramen (kruh mezi min a max vysunutim)
  if (document.getElementById("optReach").checked) {
    const rr = (a) => Math.hypot(radius(a), TOOL_OFF);
    const r1 = Math.min(rr(C.aMin), rr(C.aMax)), r2 = Math.max(rr(C.aMin), rr(C.aMax));
    const ring = (r) => `M ${C.px - r} ${C.py} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0`;
    h.push(`<path class="f-reach" fill-rule="evenodd" d="${ring(r2)} ${r1 > 0.1 ? ring(r1) : ""}"/>`);
  }

  // mustr uprostred + cilova mista
  if (SIM) {
    h.push(`<polygon class="f-muster" points="${SIM.MUSTER_POLY.map(([x, y]) => { const q = mm(x, y); return q.x + "," + q.y; }).join(" ")}"/>`);
    const plan = SIM.PLANS[simUI.layout];
    if (simUI.slots && plan) SIM.SLOTS.forEach(([x, y, a], i) => h.push(pieceSVG(x, y, a, plan.need[i][0], plan.need[i][1], "slot")));
  }
  // dilky: vysledek simulace v case, jinak startovni rozlozeni (otocene podle nahledu)
  const simFrame = simShown();
  const flipped = editedFlipped();                    // otocene dilky upravovane varianty bloku -> zvyraznit
  if (SIM) {
    const start = simStartPieces();
    const poses = simFrame ? simFrame.pieces : start.map((q) => [q.x, q.y, q.a]);
    // ve variante "otočený A" se jeji dilek kresli otoceny (prohozene barvy), pokud uz neni otoceny v 16 cislech
    const fl = simFlips();
    poses.forEach(([x, y, a], i) => {
      const swap = flipped.includes(SIM_NAMES[i]) && !fl[i];
      h.push(pieceSVG(x, y, a, swap ? start[i].back : start[i].front, swap ? start[i].front : start[i].back, simFrame ? "moved" : ""));
    });
    if (simUI.joints && simFrame && simShown()) {     // spojene dilky: ramecek skupiny (zelena = uzavreny kruh) a znacka spoje
      const sc = simScoreOf(simUI.result, simFrame.pieces), Lh = SIM.PIECE.L / 2;
      for (const g of sc.groups) {
        if (g.n < 2) continue;
        for (const i of g.pieces) {
          const [x, y, a] = simFrame.pieces[i], q = mm(x, y);
          h.push(`<rect class="join-hl${g.closed ? " closed" : ""}" x="-6.2" y="-3" width="12.4" height="6" rx="1" transform="translate(${q.x.toFixed(2)} ${q.y.toFixed(2)}) rotate(${(-a).toFixed(2)})"><title>spojená skupina ${g.n} dílků${g.closed ? " (uzavřená)" : ""}, ${g.pts} b.</title></rect>`);
        }
      }
      const endXY = (i, e) => { const [x, y, a] = simFrame.pieces[i], r = a * Math.PI / 180, s = e ? 1 : -1; return mm(x + s * Lh * Math.cos(r), y + s * Lh * Math.sin(r)); };
      for (const J of sc.joints) {
        const A = endXY(J.i, J.ei), B = endXY(J.j, J.ej);
        h.push(`<circle class="join-dot${J.perp ? " perp" : ""}" cx="${((A.x + B.x) / 2).toFixed(2)}" cy="${((A.y + B.y) / 2).toFixed(2)}" r="1.1"><title>spoj${J.perp ? " do T" : ""}</title></circle>`);
      }
    }
    for (const n of flipped) {                        // ramecek jde s dilkem i behem prehravani simulace
      const i = SIM_NAMES.indexOf(n); if (i < 0 || !poses[i]) continue;
      const [x, y, a] = poses[i], q = mm(x, y);
      h.push(`<rect class="flip-hl" x="-6.2" y="-3" width="12.4" height="6" rx="1" transform="translate(${q.x.toFixed(2)} ${q.y.toFixed(2)}) rotate(${(-a).toFixed(2)})"><title>${n}: otočený dílek (rameno A)</title></rect>`);
    }
  } else {
    for (const b of BRICKS) {
      const w = b.vertical ? BRICK.short : BRICK.long, hh = b.vertical ? BRICK.long : BRICK.short;
      h.push(rect("f-brick", b.x, b.y, w, hh, `rx=".4"`));
      if (flipped.includes(b.name)) h.push(rect("flip-hl", b.x, b.y, w + 2.8, hh + 2.8, `rx="1"`));
    }
  }
  for (const b of BRICKS) {
    const ly = b.vertical ? (b.name[0] === "T" ? b.y + 8.2 : b.y - 6.6) : b.y + 5.2;
    const fl = flipped.includes(b.name);
    h.push(`<text class="f-brick-lbl${fl ? " flip" : ""}" x="${b.x}" y="${ly}" text-anchor="middle">${b.name}${fl ? " otočený" : ""}</text>`);
  }
  // body prirazene k dilkum (kalibrace)
  for (const a of P.anchors) {
    const b = BRICKS.find((x) => x.name === a.brick); if (!b) continue;
    const q = armXY(a.H, a.a, a.arm || 1);
    h.push(line("f-anchor", b, q) + `<circle class="f-anchor" cx="${q.x}" cy="${q.y}" r="1.1"/>`);
  }
  // osa
  h.push(line("f-pivot", { x: C.px - 2, y: C.py }, { x: C.px + 2, y: C.py }) + line("f-pivot", { x: C.px, y: C.py - 2 }, { x: C.px, y: C.py + 2 }));

  // drahy obou ramen
  const real = document.getElementById("optReal").checked;
  const show2 = document.getElementById("optArm2").checked;
  // ostatni bloky trasy (podle nahledu) slabe, v barve bloku; Shift+klik v seznamu bloku = jen vybrane
  compiled.route.blocks.forEach((rb, bi) => {
    if (bi === edit.b || !blockShown(bi)) return;
    h.push(`<g style="--route:${blockColor(bi)}">`);
    if (show2) rb.paths2.forEach((p) => h.push(`<polyline class="p-path p2 other" points="${ptsAttr(p.pts)}"/>`));
    rb.paths1.forEach((p) => h.push(`<polyline class="p-path other" points="${ptsAttr(p.pts)}"/>`));
    h.push(`</g>`);
  });
  h.push(`<g style="--route:${blockColor(edit.b)}">`);
  // dojezd upravovaneho bloku na navazovaci bod
  compiled.editRes.paths1.forEach((p, k) => {
    if (!p.junction) return;
    if (show2) h.push(`<polyline class="p-path p2 jleg" points="${ptsAttr(compiled.editRes.paths2[k].pts)}"/>`);
    h.push(`<polyline class="p-path jleg" points="${ptsAttr(p.pts)}"/>`);
  });
  // navazovaci body vsech bloku
  P.blocks.forEach((B, bi) => {
    if (!B.junction || !blockShown(bi)) return;
    const E0 = compiled.route.blocks[bi].end, J = { ...B.junction, s: E0.s, s1: E0.s1, s2: E0.s2 };
    for (const arm of show2 ? [2, 1] : [1]) {
      const q = tip(J, arm), r = 1.7;
      const cls = "p-junction" + (arm === 2 ? " p2" : "") + (bi === edit.b ? " cur" : "");
      h.push(`<path class="${cls}" d="M${q.x} ${q.y - r} L${q.x + r} ${q.y} L${q.x} ${q.y + r} L${q.x - r} ${q.y} Z"><title>navazovací bod: ${esc(B.name)}</title></path>`);
    }
  });
  compiled.perStep.forEach((st, i) => {
    const on = i === sel ? " sel" : "";
    if (st.curve) {
      const { A, B, h1, h2 } = st.curve;
      h.push(`<path class="p-guide" d="M${A.x},${A.y} C${h1.x},${h1.y} ${h2.x},${h2.y} ${B.x},${B.y}"/>`);
    }
    if (real) {
      if (show2) st.paths2.forEach((pts) => h.push(`<polyline class="p-path p2${on}" points="${ptsAttr(pts)}"/>`));
      st.paths.forEach((pts) => h.push(`<polyline class="p-path${on}" points="${ptsAttr(pts)}"/>`));
    } else if (st.cmds.length && !st.cmds[0].raw) {
      const e = compiled.states[i];
      if (show2) h.push(line("p-path p2" + on, tip(st.from, 2), tip(e, 2)));
      h.push(line("p-path" + on, tip(st.from, 1), tip(e, 1)));
    }
  });
  h.push(`</g>`);

  // carkovana ramena pro lepsi navazovani: vsechny body (volba), bod pod mysi, a pri tazeni i predchozi bod
  {
    const ghost = (e, cls) => {
      for (const arm of show2 ? [1, 2] : [1]) {
        const q = tip(e, arm);
        h.push(`<polyline class="p-arm ${cls}" points="${C.px},${C.py} ${q.ex},${q.ey} ${q.x},${q.y}"/>`);
      }
    };
    if ($("optArmsAll").checked) compiled.states.forEach((e, i) => { if (i !== sel && i !== armHover) ghost(e, "faint"); });
    if (armHover !== null && armHover !== sel && compiled.states[armHover]) ghost(compiled.states[armHover], "hov");
    if (drag && drag.kind === "pt" && sel >= 0 && sel < compiled.states.length) ghost(sel > 0 ? compiled.states[sel - 1] : compiled.editStart, "prev");
  }

  // vybrany bod: carkovana ramena + uchyty krivky
  if (sel >= 0 && compiled.states[sel]) {
    const e = compiled.states[sel];
    for (const arm of show2 ? [1, 2] : [1]) {
      const q = tip(e, arm);
      h.push(`<polyline class="p-arm" points="${C.px},${C.py} ${q.ex},${q.ey} ${q.x},${q.y}"/>`);
      if (!simFrame) h.push(holderSVG(q, 90 - armHeading(e, arm) + (SIM ? SIM.TOOL.rest : -55), "plan" + (arm === 2 ? " p2" : "")));
    }
    const st = compiled.perStep[sel];
    if (st.curve) {
      const { A, B, h1, h2 } = st.curve;
      h.push(line("p-hline", A, h1) + line("p-hline", B, h2));
      h.push(`<circle class="p-handle" data-kind="h1" data-i="${sel}" cx="${h1.x}" cy="${h1.y}" r="1.3"/>`);
      h.push(`<circle class="p-handle" data-kind="h2" data-i="${sel}" cx="${h2.x}" cy="${h2.y}" r="1.3"/>`);
    }
  }

  // body: start bloku + cil kazdeho kroku pro obe ramena
  const s0 = compiled.editStart, dragStart = edit.b === 0 && edit.v !== "std" && P.blocks[0].pair;
  const dragStart0 = edit.b === 0 && !dragStart;        // start cele trasy: tahnout = smer / vysunuti na startu
  for (const arm of show2 ? [2, 1] : [1]) {
    const q = tip(s0, arm);
    if (dragStart0) h.push(`<circle class="p-starthit" data-kind="start0" data-arm="${arm}" cx="${q.x}" cy="${q.y}" r="2.4"><title>start trasy, táhni (Shift = jen směr)</title></circle>`);
    if (dragStart) h.push(`<circle class="p-starthit" data-kind="start" data-arm="${arm}" cx="${q.x}" cy="${q.y}" r="2.4"><title>start pro otočený dílek, táhni</title></circle>`);
    if (edit.b === 0) h.push(`<text class="p-num p-zero${arm === 2 ? " p2" : ""}" x="${q.x + 2.1}" y="${q.y - 1.6}">0</text>`);
    h.push(`<rect class="p-start${arm === 2 ? " p2" : ""}${dragStart || dragStart0 ? " movable" : ""}" x="${q.x - 1.2}" y="${q.y - 1.2}" width="2.4" height="2.4"><title>${edit.b ? "začátek bloku" : "start"}, rameno ${arm === 2 ? "D" : "A"}</title></rect>`);
  }
  for (const arm of show2 ? [2, 1] : [1]) {
    compiled.states.forEach((e, i) => {
      const q = tip(e, arm), step = P.steps[i];
      const cls = "p-pt" + (arm === 2 ? " p2" : "") + (i === sel ? " sel" : "") + (step.mode === "raw" ? " raw" : "") + (compiled.perStep[i].warn.length ? " warn" : "");
      const r = (i === sel ? 1.9 : 1.5) * (arm === 2 ? 0.85 : 1);
      h.push(`<circle class="${cls}" data-kind="pt" data-arm="${arm}" data-i="${i}" cx="${q.x}" cy="${q.y}" r="${r}"><title>${i + 1}, rameno ${arm === 2 ? "D" : "A"}${step.c ? ": " + esc(step.c) : ""}</title></circle>`);
      h.push(`<text class="p-num${arm === 2 ? " p2" : ""}" x="${q.x + 2.1}" y="${q.y - 1.6}">${i + 1}</text>`);
    });
  }

  // simulace v case: ramena a packy tak, jak je spocitala fyzika
  if (simFrame) {
    for (const a of simFrame.arms) {
      const [tx, ty, ta] = a.tool, piv = mm(tx, ty);
      const pl = SIM.armPolyline(a).map(([x, y]) => mm(x, y));
      h.push(`<polyline class="s-arm" points="${pl.map((q) => q.x + "," + q.y).join(" ")}"/>`);
      h.push(holderSVG(piv, ta, "sim" + (a.id === "D" ? " p2" : "")));
    }
  }

  // robot nazivo
  if (robot.connected && robot.state && robot.state.ok) {
    const st = robotState();
    for (const arm of [1, 2]) {
      const q = tip(st, arm);
      h.push(`<polyline class="r-arm${arm === 2 ? " r2" : ""}" points="${C.px},${C.py} ${q.ex},${q.ey} ${q.x},${q.y}"/><circle class="r-tip" cx="${q.x}" cy="${q.y}" r="1.3"/>`);
      h.push(holderSVG(q, 90 - armHeading(st, arm) + (SIM ? SIM.TOOL.rest : -55), "robot"));
    }
    h.push(`<circle class="r-hub" cx="${C.px}" cy="${C.py}" r="1.6"/>`);
  }
  svg.innerHTML = h.join("");
}
/** dilek domina (mm simulace) jako SVG: dve barevne poloviny, front je ve smeru uhlu a */
/**
 * Ktere dilky jsou otocene ve variante bloku, kterou prave upravujes (jmena jako "R4").
 * "otočený A" = otoceny dilek dvojice u ramene A (pair[0]); standard = nic otoceneho.
 */
function editedFlipped() {
  const B = P.blocks[edit.b];
  return !B || !B.pair ? [] : edit.v === "one" ? [B.pair[0]] : edit.v === "both" ? [...B.pair] : [];
}
function pieceSVG(x, y, a, front, back, cls) {
  const q = mm(x, y), L = 4.8, W = 1.6;
  return `<g class="piece ${cls}" transform="translate(${q.x.toFixed(2)} ${q.y.toFixed(2)}) rotate(${(-a).toFixed(2)})">`
    + `<rect x="${-L}" y="${-W}" width="${L}" height="${2 * W}" fill="${PIECE_COL[back] || "#ccc"}"/>`
    + `<rect x="0" y="${-W}" width="${L}" height="${2 * W}" fill="${PIECE_COL[front] || "#ccc"}"/>`
    + `<rect class="pc-edge" x="${-L}" y="${-W}" width="${2 * L}" height="${2 * W}"/></g>`;
}
/**
 * packa L na konci ramene: cep v bode q (mapa), natoceni packy angDeg (mm souradnice, proti hodinkam).
 * Tvar podle domino_sim.js: zakladna 107 x 11 mm, na jejim konci pevny hrot 80 mm.
 */
function holderSVG(q, angDeg, cls) {
  const T = SIM ? SIM.TOOL : { base: 107, thick: 11, prong: 80 };
  const hb = T.base / 2, th = T.thick, gp = T.prong;
  const poly = [[th, -hb], [th, hb], [-gp, hb], [-gp, hb - th], [0, hb - th], [0, -hb]];
  const c = Math.cos(rad(angDeg)), s = Math.sin(rad(angDeg)), o = toSim(q);
  const pts = poly.map(([x, y]) => { const p = mm(o.x + c * x - s * y, o.y + s * x + c * y); return p.x.toFixed(2) + "," + p.y.toFixed(2); });
  return `<polygon class="holder ${cls}" points="${pts.join(" ")}"/><circle class="holder-pin ${cls}" cx="${q.x}" cy="${q.y}" r=".7"/>`;
}
function esc(t) { return String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

// ================================================================ seznam kroku
function valsText(s, st) {
  if (s.mode === "raw") return esc(pyRepr(s.raw));
  const a = st.a1 === st.a2 ? st.a1 : st.a1 + "/" + st.a2;
  return `r ${st.r}&ensp;a ${a}`;
}
// barvy bloku (seznam kroku i mapa) a vyber bloku zobrazenych v mape (Shift+klik)
const BLOCK_COLORS = ["#1f5fd1", "#e8590c", "#2f9e44", "#ae3ec9", "#c2255c", "#0c8599", "#b08900", "#5f3dc4", "#846358", "#495057"];
const blockColor = (bi) => BLOCK_COLORS[bi % BLOCK_COLORS.length];
let viewSet = new Set();                 // indexy bloku; prazdne = v mape vsechny
const blockShown = (bi) => !viewSet.size || viewSet.has(bi);
/** Shift+klik na blok (seznam bloku i kroku): pridat / odebrat ho z bloku ukazanych v mape */
/**
 * Shift+klik v seznamu bloku i kroku se zpracuje uz pri stisku tlacitka mysi: "click" by se ztratil,
 * kdyby se seznam mezi stiskem a pustenim prekreslil (simulace, robot, ulozeni).
 */
function shiftPick(ev) {
  const li = ev.target.closest(".block, .step, .step-head");
  if (!li || li.dataset.zero || ev.target.closest(".vchip, button, .bshow")) return;
  ev.preventDefault();                   // zadne oznacovani textu
  toggleView(+li.dataset.b);
}
function toggleView(b) {
  if (viewSet.has(b)) viewSet.delete(b); else viewSet.add(b);
  if (viewSet.size && !viewSet.has(edit.b)) { selectBlock(viewSet.has(b) ? b : [...viewSet][0], "std"); }
  else refresh();
  toast(viewSet.size ? "V mapě jen bloky " + [...viewSet].sort((x, y) => x - y).map((x) => x + 1).join(", ") + " (zaškrtávátka u bloků, nebo Ukázat vše)" : "V mapě všechny bloky");
}
function renderBlocks() {
  const h = [];
  P.blocks.forEach((B, bi) => {
    const rb = compiled.route.blocks[bi], on = bi === edit.b;
    const warn = rb.warn.length ? `<span class="w">${esc(rb.warn[0])}</span>` : "";
    const chips = B.pair
      ? EDIT_VARS.map((v) => `<button class="vchip" data-b="${bi}" data-v="${v}" aria-pressed="${on && edit.v === v}">${EDIT_NAME[v]}${v !== "std" && !(B.variants[v] || []).length ? (v === "both" && (B.variants.one || []).length ? " (z jednoho)" : " (prázdný)") : ""}</button>`).join("")
        + `<span class="pv" title="Která varianta jede v mapě a v Move_log">jede: ${VARIANT_NAME[rb.key]}</span>`
      : `<span class="pv">společný blok, bez variant</span>`;
    const shown = viewSet.size && blockShown(bi) ? " shown" : viewSet.size ? " hidden-map" : "";
    h.push(`<li class="block${on ? " sel" : ""}${shown}" data-b="${bi}" style="--bc:${blockColor(bi)}" title="Shift+klik: ukázat v mapě jen vybrané bloky">
      <input type="checkbox" class="bshow" data-b="${bi}" ${blockShown(bi) ? "checked" : ""} title="Ukázat tento blok v mapě${on ? " (upravovaný blok je v mapě vidět vždy)" : ""}" aria-label="Ukázat ${esc(B.name)} v mapě">
      <span class="n">${bi + 1}</span><span class="bn">${esc(B.name)}</span><span class="t">${fmt(rb.T)} s</span>
      <div class="vars">${chips}</div>${warn}</li>`);
  });
  if (viewSet.size) h.push(`<li class="hint view-all">V mapě jen zaškrtnuté bloky. <button class="btn small" id="btnViewAll">Ukázat vše</button></li>`);
  $("blocks").innerHTML = h.join("");
  const B = P.blocks[edit.b];
  $("stepsTitle").textContent = "Celá trasa, upravuješ " + B.name + (B.pair ? ", " + EDIT_NAME[edit.v] : "");
}
/**
 * Seznam kroku = cela trasa po blocich, obarvena podle bloku. Upravovany blok (a varianta) jsou
 * P.steps; ostatni bloky ukazuji variantu, ktera jede v trase. Klik na krok jineho bloku ho otevre.
 */
function renderList() {
  renderBlocks();
  const ol = document.getElementById("steps"), h = [];
  const stepLi = (s, i, st, ps, bi, v, isSel) => {
    const cls = "step" + (bi === edit.b ? "" : " other") + (isSel ? " sel" : "") + (robot.playing === i && robot.playBlock === bi ? " playing" : "");
    return `<li class="${cls}" data-b="${bi}" data-v="${v}" data-i="${i}" style="--bc:${blockColor(bi)}">
      <span class="n">${i + 1}</span>
      <span class="m${s.mode === "raw" ? " raw" : ""}${s.pin ? " pinned" : ""}" title="${s.pin ? "připnutý k mapě" : s.mode === "raw" ? "" : "drží stupně motorů"}">${MODE_TAG[s.mode]}</span>
      <span class="vals">${st ? valsText(s, st) : ""}</span>
      <span class="t">${ps ? fmt(ps.T) + " s" : ""}</span>
      ${s.sync ? `<span class="c" title="Kopie posledního bodu standardu, upravuj ten">🔒 navazovací bod (kopie standardu)</span>` : s.c ? `<span class="c">${esc(s.c)}</span>` : ""}
      ${ps && ps.warn.length ? `<span class="w">${esc(ps.warn[0])}</span>` : ""}
    </li>`;
  };
  P.blocks.forEach((B, bi) => {
    const rb = compiled.route.blocks[bi], cur = bi === edit.b;
    const v = cur ? edit.v : normV(rb.base);
    h.push(`<li class="step-head${cur ? " cur" : ""}" data-b="${bi}" data-v="${v}" style="--bc:${blockColor(bi)}">${bi + 1}. ${esc(B.name)}${B.pair ? ", " + EDIT_NAME[v] : ""}</li>`);
    if (bi === 0) {                       // bod 0 = start (nulova poloha motoru), posouva se nastrojem Start
      const s0 = rb.start;
      h.push(`<li class="step zero" data-zero="1" style="--bc:${blockColor(0)}" title="Start = nulová poloha motorů. Klikni a pak klikni / táhni v mapě (nástroj Start, klávesa S)">
        <span class="n">0</span><span class="m">START</span>
        <span class="vals">r ${round(s0.r)}&ensp;a ${round(s0.a1) === round(s0.a2) ? round(s0.a1) : round(s0.a1) + "/" + round(s0.a2)}</span>
        <span class="t">${fmt(P.calib.th0)}°</span></li>`);
    }
    if (cur) {
      if (!P.steps.length) {
        h.push(`<li class="empty">${edit.v === "one" ? "Varianta „jeden otočený“ je prázdná, robot by jel standard." : edit.v === "both" ? "Varianta „oba otočené“ je prázdná, robot pojede „jeden otočený“ a rameno D zopakuje rameno A (Blok → Jeden otočený → oba)." : "Blok je prázdný."} Přidej bod kliknutím do hřiště (nástroj <b>Přidat bod</b>), nebo načti log v záložce <b>Log</b>.</li>`);
      }
      P.steps.forEach((s, i) => h.push(stepLi(s, i, compiled.states[i], compiled.perStep[i], bi, v, i === sel)));
    } else {
      (B.variants[v] || []).forEach((s, i) => h.push(stepLi(s, i, rb.comp.states[i], rb.comp.perStep[i], bi, v, false)));
    }
  });
  ol.innerHTML = h.join("");
  document.getElementById("stepCount").textContent = P.steps.length
    ? `${P.steps.length} bodů, ${compiled.cmds.length} příkazů` : "";
  const selEl = ol.querySelector(".sel");
  if (selEl) selEl.scrollIntoView({ block: "nearest" });
}

// ================================================================ horni lista
function renderTop() {
  const game = CONST.game_ms / 1000, t = compiled.total;
  const fill = document.getElementById("budgetFill");
  fill.style.width = Math.min(100, 100 * t / game) + "%";
  fill.classList.toggle("over", t > game);
  document.getElementById("budgetTxt").textContent =
    `${fmt(t)} s z ${game} s` + (t > game ? `, o ${fmt(t - game)} s víc` : `, zbývá ${fmt(game - t)} s`);
  const cs = document.getElementById("chipServer");
  cs.classList.toggle("server-off", !SERVER);
  cs.querySelector("span").textContent = SERVER ? "server běží" : "bez serveru";
  const cr = document.getElementById("chipRobot");
  cr.classList.toggle("on", robot.connected);
  cr.querySelector("span").textContent = robot.connected ? (robot.playing !== false ? "robot jede" : "robot připojen") : "robot odpojen";
}

// ================================================================ inspektor bodu
const $ = (id) => document.getElementById(id);
function fillSpeedSelect(el, val) {
  el.innerHTML = speedNames().map((n) => `<option value="${n}">${n} (${CONST.v[n][0]} / ${CONST.v[n][1]})</option>`).join("");
  el.value = val;
}
function renderInspector() {
  const has = sel >= 0 && P.steps[sel];
  $("pointEmpty").hidden = !!has; $("pointForm").hidden = !has;
  if (!has) return;
  const s = P.steps[sel];
  fillSpeedSelect($("fV"), s.v);
  ["fV0", "fV1", "fV2"].forEach((id, k) => fillSpeedSelect($(id), s.split ? s.split[k] : s.v));
  syncInspector();
}
/** prepise hodnoty v inspektoru (krome pole, do ktereho se zrovna pise) */
function syncInspector() {
  if (sel < 0 || !P.steps[sel]) return;
  const s = P.steps[sel], st = compiled.states[sel], ps = compiled.perStep[sel];
  const focus = document.activeElement;
  const set = (id, v) => { const el = $(id); if (el !== focus) el.value = v; };
  $("pointTitle").textContent = "Bod " + (sel + 1);
  $("pointTime").textContent = `${fmt(ps.T)} s, ${ps.cmds.length} ${ps.cmds.length === 1 ? "příkaz" : ps.cmds.length < 5 ? "příkazy" : "příkazů"}`;
  document.querySelectorAll("#modeSeg button, #modeSeg2 button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === s.mode));
  const raw = s.mode === "raw";
  $("rawNote").hidden = !raw;
  if (raw) $("rawNote").textContent = "Příkaz z importu, který planner neumí kreslit: " + pyRepr(s.raw) + ". Do logu projde beze změny. Když vybereš jiný pohyb, nahradíš ho.";
  set("fR", st.r); set("fA1", st.a1); set("fA2", st.a2);
  $("fR").disabled = s.mode === "A" || raw;
  $("fA1").disabled = $("fA2").disabled = s.mode === "R" || raw;
  const q = tip(st, activeArm);
  $("armLbl").textContent = activeArm === 2 ? "D" : "A";
  set("fX", q.x.toFixed(1)); set("fY", q.y.toFixed(1));
  $("fPin").checked = !!s.pin; $("fPin").disabled = raw;
  set("fTh", (((armHeading(st, activeArm) % 360) + 360) % 360).toFixed(1));
  set("fRho", radius(armEff(st, activeArm)).toFixed(1));
  ["fX", "fY", "fTh", "fRho"].forEach((id) => ($(id).disabled = raw));
  set("fC", s.c || ""); set("fCurveStep", s.cstep || 4);
  $("fV").value = s.v; $("fSplit").checked = !!s.split; $("splitRow").hidden = !s.split;
  $("fV").disabled = !!s.split;
  $("splitWrap").hidden = !(s.mode === "D" || s.mode === "curve");
  $("curveStepWrap").hidden = s.mode !== "curve";
  const w = ps.warn.filter((x) => !x.startsWith("tenhle"));
  $("limitNote").hidden = !w.length; $("limitNote").textContent = w.join(", ");
  $("btnGoHere").disabled = !robot.connected || raw;
  $("btnTakeRobot").disabled = !robot.connected || raw;
}

// ================================================================ hlavni prekresleni
let saveTimer = null;
function refresh(full = false) {
  compiled = compile();
  renderMap(); renderList(); renderTop();
  if (full) renderInspector(); else syncInspector();
  renderReadout(); renderExport(); renderCalib(false); renderBlockTab();
  const sig = simSignature();
  if (sig !== lastSimSig) { lastSimSig = sig; simRouteChanged(); }
  renderSim();
  scheduleSave();
}
let lastSimSig = null;
/** otisk trasy pro simulaci: zmena = vysledek simulace je zastaraly */
function simSignature() {
  return JSON.stringify([compiled.route.cmds.map((c) => [c.t, c.to, c.V]), compiled.route.blocks[0] && compiled.route.blocks[0].start,
                         P.flips, P.calib, simUI.blockOnly ? edit.b : -1, edit.b, edit.v,
                         // upravovana varianta (napr. otoceny A) se simuluje misto nahledu: jeji zmena musi simulaci zneplatnit
                         compiled.editRes.cmds.map((c) => [c.t, c.to, c.V]), compiled.editRes.start]);
}
/** nastaveni zobrazeni (zaskrtavatka): spolecne pro vsechny mapy, pamatuje se v prohlizeci */
const VIEW_OPTS = ["optArm2", "optArmsAll", "optReal", "optReach", "simSlots", "simShow", "simAuto", "simBlockOnly", "simNoise", "simJoints"];
const VIEW_SEL = ["simTol"];                       // vyberove seznamy zobrazeni (hodnota, ne zaskrtnuti)
function saveViewOpts() {
  const o = {}; VIEW_OPTS.forEach((id) => { o[id] = $(id).checked; }); VIEW_SEL.forEach((id) => { o[id] = $(id).value; });
  try { localStorage.setItem("spinner-view-opts", JSON.stringify(o)); } catch (e) { /* nic */ }
}
function restoreViewOpts() {
  let o = null; try { o = JSON.parse(localStorage.getItem("spinner-view-opts")); } catch (e) { /* nic */ }
  if (!o) return;
  VIEW_OPTS.forEach((id) => { if (typeof o[id] === "boolean") $(id).checked = o[id]; });
  simUI.slots = $("simSlots").checked; simUI.show = $("simShow").checked; simUI.auto = $("simAuto").checked;
  VIEW_SEL.forEach((id) => { if (typeof o[id] === "string" && [...$(id).options].some((x) => x.value === o[id])) $(id).value = o[id]; });
  simUI.blockOnly = $("simBlockOnly").checked; simUI.noise = $("simNoise").checked;
  simUI.joints = $("simJoints").checked; simUI.tol = +$("simTol").value || 1;
}
document.addEventListener("change", (ev) => { if (VIEW_OPTS.includes(ev.target.id) || VIEW_SEL.includes(ev.target.id)) saveViewOpts(); });
/** co je zrovna vybrane a otevrene: ulozi se s mapou, po obnoveni stranky je to zase tam */
let curTab = "point";
function uiState() {
  return { b: edit.b, v: edit.v, sel, view: [...viewSet], tab: curTab, trim: trimMode, arm: activeArm,
           exportKind, vb: view ? { x: view.x, y: view.y, w: view.w, h: view.h } : null };
}
/** withUi: jen pro prohlizec; v souboru mapy (planner/maps, jde do gitu) vyber neni, ten je kazdeho vlastni */
function serializeProject(withUi = false) { return JSON.stringify(withUi ? { ...P, ui: uiState() } : P, (k, v) => (k === "steps" ? undefined : v)); }

// ================================================================ ukladani map (kazda mapa A-D ma svuj projekt)
let loadingMap = false;            // behem nacitani mapy se nic neuklada
let mapRev = "";                   // otisk souboru MAPA_X.json, ktery jsme naposled cetli / psali
let srvTimer = null, savePromise = Promise.resolve();
const LS = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
function persistLocal() {
  try {
    localStorage.setItem("spinner-map-" + P.map, serializeProject(true));
    localStorage.setItem("spinner-ui", JSON.stringify({ map: P.map }));
  } catch (e) { /* plny storage */ }
}
function scheduleSave() {
  if (loadingMap || !P) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistLocal, 300);
  clearTimeout(srvTimer);
  srvTimer = setTimeout(() => saveMapNow(), 1500);
}
function setSaveInd(txt, bad) {
  const el = $("saveInd"); if (!el) return;
  el.textContent = txt; el.classList.toggle("err", !!bad);
}
/** ulozi projekt aktualni mapy do planner/maps/MAPA_X.json; stejne volani se radi za sebou */
function saveMapNow(o = {}) {
  savePromise = savePromise.then(() => doSaveMap(o)).catch(() => {});
  return savePromise;
}
async function doSaveMap({ backup = false, force = false } = {}) {
  if (loadingMap || !P) return;
  clearTimeout(srvTimer); clearTimeout(saveTimer);
  persistLocal();
  if (!SERVER) { setSaveInd("uloženo v prohlížeči"); return; }
  const m = P.map;
  const r = await api("/api/map", { map: m, project: JSON.parse(serializeProject()), base: mapRev, backup, force });
  if (r.ok) { mapRev = r.rev; try { localStorage.setItem("spinner-synced-" + m, mapRev); } catch (e) { /* nic */ } setSaveInd("uloženo " + new Date().toLocaleTimeString("cs-CZ")); return; }
  if (r.conflict) { await mapConflict(m); return; }
  setSaveInd("neuloženo!", true);
  toast("Mapa " + m + " se neuložila: " + r.error, true);
}
/** MAPA_X.json se na disku zmenil jinde (git pull, druhy prohlizec) */
async function mapConflict(m) {
  const disk = confirm(`Soubor MAPA_${m}.json se na disku změnil mimo tenhle planner (třeba po git pull).\n\n`
    + `OK = načíst verzi z disku (tvoje současná verze se uloží do záloh)\nZrušit = přepsat disk tou, co máš tady (disková verze se uloží do záloh)`);
  if (disk) {
    await api("/api/map", { map: m, project: JSON.parse(serializeProject()), backup_only: true, tag: ".local" });
    await openMap(m, { fromDisk: true });
    toast(`Mapa ${m} načtená z disku, tvoje předchozí verze je v planner/backups/maps`);
  } else {
    const r = await api("/api/map", { map: m, project: JSON.parse(serializeProject()), force: true, backup: true });
    if (r.ok) { mapRev = r.rev; setSaveInd("uloženo " + new Date().toLocaleTimeString("cs-CZ")); toast(`Disk přepsán, původní verze je v planner/backups/maps`); }
  }
}
/** po navratu do okna: zmenil se soubor aktualni mapy na disku (git pull)? Pak ho nacist. */
async function checkDisk() {
  if (!SERVER || loadingMap || !P || srvTimer) return;      // cekajici ulozeni resi konflikt pri ukladani
  const r = await api("/api/maps");
  if (!r.ok || r.revs[P.map] === undefined) return;
  const rev = r.revs[P.map];
  if (rev && rev !== mapRev && !srvTimer) {
    await openMap(P.map, { fromDisk: true });
    toast(`Mapa ${P.map} se změnila na disku (git pull?), načteno znovu`);
  }
}
window.addEventListener("focus", checkDisk);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkDisk(); else if (P && !loadingMap) { persistLocal(); if (srvTimer) saveMapNow(); } });
window.addEventListener("pagehide", () => {
  if (!P || loadingMap) return;
  persistLocal();
  if (SERVER && srvTimer) {          // nestihlo se ulozit: poslat na pozadi i pri zavreni stranky
    try { navigator.sendBeacon("/api/map", new Blob([JSON.stringify({ map: P.map, project: JSON.parse(serializeProject()), base: mapRev })], { type: "application/json" })); } catch (e) { /* nic */ }
  }
});
function select(i) {
  sel = i;
  refresh(true);
  showTab("point");
}

// ================================================================ upravy bodu
/** nastavi cil vybraneho kroku (motory), respektuje pohyb R / A */
function setTarget(i, t, { push = true } = {}) {
  const s = P.steps[i];
  if (!s || s.mode === "raw") return;
  if (s.sync) { toast("Poslední bod otočené varianty je kopie konce standardu, upravuj poslední bod standardu", true); return; }
  if (push) pushHistory();
  // posledni bod standardu, ktery lezi na navazovacim bodu, ho tahne s sebou
  const B = P.blocks[edit.b];
  const linkJ = edit.v === "std" && i === P.steps.length - 1 && B.junction && compiled.states[i] && sameState(compiled.states[i], B.junction);
  if ("r" in t && s.mode !== "A") s.r = round(t.r);
  if ("a1" in t && s.mode !== "R") s.a1 = round(t.a1);
  if ("a2" in t && s.mode !== "R") s.a2 = round(t.a2);
  // pripnuty bod zustane pripnuty: po prepoctu se spendlik presune tam, kam ted motory dojedou
  if (s.pin) s.pin = { pending: true, arm: s.pin.arm || 1 };
  if (linkJ) { B.junction = { r: s.r, a1: s.a1, a2: s.a1 }; if (B.jPin) B.jPin = { pending: true, arm: B.jPin.arm || 1 }; }
}
/**
 * bod na mape (cm) pro rameno `arm` -> pripne krok k mape; motory se dopocitaji pri prepoctu.
 * Rozdil vysunuti A/D (trim, cm) zustava. Posledni bod standardu na navazovacim bodu ho tahne s sebou.
 */
function setPinXY(i, x, y, arm = activeArm) {
  const s = P.steps[i];
  if (!s || s.mode === "raw") return;
  const B = P.blocks[edit.b], st = compiled.states[i];
  const linkJ = edit.v === "std" && i === P.steps.length - 1 && B.junction && st && sameState(st, B.junction);
  const trim = s.pin && !s.pin.pending && s.pin.arm === arm ? s.pin.trim : trimAt(st, arm);
  s.pin = { x, y, arm, trim };
  if (linkJ) B.jPin = { x, y, arm };
}
/** prevede bod v cm na cil kroku pro rameno `arm` (drzi rozdil A/D, pocita s vuli) */
function targetFromXY(i, x, y, arm = activeArm) {
  const prev = compiled.perStep[i].from, st = compiled.states[i];
  const m = fromXY(x, y, arm, prev), a = clampArm(m.a);
  return { r: m.r, ...armsFrom(a, arm, st.a2 - st.a1) };
}
/**
 * Vysunuti zvlast: rameno `arm` bodu i se vysune tak, aby cep byl co nejbliz (x, y) na sve primce.
 * Rotor (spolecny uhel obou ramen) a druhe rameno zustanou.
 */
function trimArmTo(i, x, y, arm) {
  const s = P.steps[i];
  if (!s || s.mode === "raw" || s.mode === "R") return;
  const C = P.calib, st = compiled.states[i], h = rad(armHeading(st, arm));
  const rho = (x - C.px) * Math.sin(h) - (y - C.py) * Math.cos(h);   // prumet na smer ramene
  const a = round(clampArm(armMotorFor((rho - C.R0) * C.armM / C.armDir, arm, compiled.perStep[i].from)));
  setTarget(i, arm === 2 ? { a2: a } : { a1: a }, { push: false });
}
let trimMode = false;
function setTrimMode(on) {
  trimMode = on;
  $("toolTrim").setAttribute("aria-pressed", on);
  toast(on ? "Vysunutí zvlášť: tažení bodu a šipky ↑↓ mění jen rameno " + (activeArm === 2 ? "D" : "A") + ", úhel zůstává" : "Vysunutí zvlášť vypnuto");
}
function nudge(dr, da) {
  if (sel < 0) return;
  const st = compiled.states[sel], C = P.calib;
  if (trimMode && da && !dr) {           // jen aktivni rameno
    setTarget(sel, activeArm === 2 ? { a2: st.a2 + da * C.armDir } : { a1: st.a1 + da * C.armDir });
    refresh(); liveFollow(); return;
  }
  setTarget(sel, { r: st.r + dr * C.rotDir, a1: st.a1 + da * C.armDir, a2: st.a2 + da * C.armDir });
  refresh();
  liveFollow();
}

function addPointAt(x, y) {
  pushHistory();
  const at = sel >= 0 ? sel + 1 : P.steps.length;
  const ref = at > 0 ? compiled.states[at - 1] : compiled.editStart;
  const m = fromXY(x, y, activeArm, ref);
  const a = clampArm(m.a), am = armsFrom(a, activeArm, ref.a2 - ref.a1);
  const prevStep = at > 0 ? P.steps[at - 1] : null;
  const s = newStep({ mode: "D", r: m.r, a1: round(am.a1), a2: round(am.a2), arm: activeArm,
                      v: prevStep && prevStep.mode !== "raw" ? prevStep.v : "fast",
                      pin: { x, y, arm: activeArm, trim: trimAt(ref, activeArm) } });   // novy bod je pripnuty k mape
  P.steps.splice(at, 0, s);
  sel = at;
  refresh(true);
  if (a !== m.a) toast("Bod je mimo dosah ramene, rameno jsem omezil na " + (a === P.calib.aMin ? P.calib.aMin : P.calib.aMax));
  liveFollow();
}

// ================================================================ ovladani mapy
let drag = null;
let armHover = null;          // bod pod mysi: ukaze se jeho rameno carkovane
svg.addEventListener("pointerover", (ev) => {
  if (drag) return;
  const t = ev.target.closest ? ev.target.closest('[data-kind="pt"]') : null;
  const i = t ? +t.dataset.i : null;
  if (i !== armHover) { armHover = i; renderMap(); }
});
svg.addEventListener("pointerleave", () => { if (armHover !== null) { armHover = null; renderMap(); } });
$("optArmsAll").onchange = () => { renderMap(); scheduleSave(); };
function svgPoint(ev) {
  const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY;
  const q = p.matrixTransform(svg.getScreenCTM().inverse());
  return { x: q.x, y: q.y };
}
svg.addEventListener("pointerdown", (ev) => {
  const p = svgPoint(ev), t = ev.target, kind = t.dataset ? t.dataset.kind : null;
  if (ev.button === 1 || ev.button === 2 || spaceDown) {
    if (spaceDown) spacePanned = true;                // mezernik se pouzil na posun mapy, ne na video
    drag = { kind: "pan", sx: ev.clientX, sy: ev.clientY, v: { ...view } };
    svg.classList.add("panning"); svg.setPointerCapture(ev.pointerId); ev.preventDefault(); return;
  }
  if (ev.button !== 0) return;
  if (kind === "pt") {
    const i = +t.dataset.i;
    if (i !== sel) select(i);
    if (P.steps[i].sync) { toast("Poslední bod otočené varianty je kopie konce standardu, upravuj poslední bod standardu"); return; }
    if (P.steps[i].mode !== "raw") { drag = { kind: "pt", i, arm: +t.dataset.arm || 1, moved: false, start: snapshot() }; svg.setPointerCapture(ev.pointerId); }
    return;
  }
  if (kind === "h1" || kind === "h2") {
    drag = { kind, i: +t.dataset.i, moved: false, start: snapshot() }; svg.setPointerCapture(ev.pointerId); return;
  }
  if (kind === "start") {
    drag = { kind: "start", arm: +t.dataset.arm || 1, moved: false, start: snapshot() }; svg.setPointerCapture(ev.pointerId);
    showTab("block"); return;
  }
  if (kind === "j") {
    drag = { kind: "j", arm: +t.dataset.arm || 1, moved: false, start: snapshot() }; svg.setPointerCapture(ev.pointerId);
    showTab("block"); return;
  }
  if (kind === "start0" || tool === "start") {          // start cele trasy (kalibrace smeru / vysunuti)
    const arm = kind === "start0" ? (+t.dataset.arm || 1) : activeArm;
    drag = { kind: "start0", arm, moved: false, start: snapshot() }; svg.setPointerCapture(ev.pointerId);
    if (tool === "start") { undoStack.push(drag.start); redoStack = []; drag.moved = true; setStartAt(p.x, p.y, arm, ev.shiftKey); refresh(); renderCalib(true); }
    return;
  }
  if (tool === "add") { addPointAt(p.x, p.y); return; }
  drag = { kind: "pan", sx: ev.clientX, sy: ev.clientY, v: { ...view }, click: true };
  svg.setPointerCapture(ev.pointerId);
});
svg.addEventListener("pointermove", (ev) => {
  const p = svgPoint(ev);
  hover = p;
  if (!drag) { renderReadout(); return; }
  if (drag.kind === "pan") {
    const r = svg.getBoundingClientRect(), k = view.w / r.width;
    const dx = (ev.clientX - drag.sx) * k, dy = (ev.clientY - drag.sy) * k;
    if (Math.abs(ev.clientX - drag.sx) + Math.abs(ev.clientY - drag.sy) > 3) { drag.click = false; svg.classList.add("panning"); }
    view = { ...drag.v, x: drag.v.x - dx, y: drag.v.y - dy };
    svg.setAttribute("viewBox", [view.x, view.y, view.w, view.h].join(" "));
    return;
  }
  if (!drag.moved) { undoStack.push(drag.start); redoStack = []; drag.moved = true; }
  if (drag.kind === "start0") { setStartAt(p.x, p.y, drag.arm, ev.shiftKey); refresh(); renderCalib(true); return; }
  if (drag.kind === "start") {
    const B = P.blocks[0], m = fromXY(p.x, p.y, drag.arm, startState()), a = round(clampArm(m.a));
    const o = B.startOne || { r: 0, a1: 0, a2: 0 };
    B.startOne = { r: round(m.H - sigma0()), a1: drag.arm === 1 ? a : o.a1, a2: drag.arm === 2 ? a : o.a2 };
    refresh(); return;
  }
  if (drag.kind === "j") {
    const B = P.blocks[edit.b], m = fromXY(p.x, p.y, drag.arm, compiled.editRes.end), a = round(clampArm(m.a));
    B.junction = { r: m.r, a1: a, a2: a };
    B.jPin = { x: p.x, y: p.y, arm: drag.arm };          // navazovaci bod pripnuty k mape
    refresh(); return;
  }
  const s = P.steps[drag.i];
  if (drag.kind === "pt") {
    const ca = s.mode === "curve" ? (s.arm || 1) : drag.arm;
    if (trimMode && s.mode !== "curve") { trimArmTo(drag.i, p.x, p.y, drag.arm); refresh(); return; }
    const before = tip(compiled.states[drag.i], ca);
    setPinXY(drag.i, p.x, p.y, drag.arm);
    compiled = compile();
    const after = tip(compiled.states[drag.i], ca);
    // uchyty krivky jedou s bodem
    const dx = after.x - before.x, dy = after.y - before.y;
    if (s.mode === "curve" && s.h2) { s.h2.x += dx; s.h2.y += dy; }
    const nx = P.steps[drag.i + 1];
    if (nx && nx.mode === "curve" && nx.h1 && (nx.arm || 1) === ca) { nx.h1.x += dx; nx.h1.y += dy; }
  } else {
    s[drag.kind] = { x: p.x, y: p.y };
  }
  refresh();
});
svg.addEventListener("pointerup", () => {
  if (!drag) return;
  if (drag.kind === "pan" && drag.click && sel >= 0) { sel = -1; refresh(true); }
  if (drag.kind === "pt" && drag.moved) liveFollow();
  if (drag.kind === "start0" && drag.moved) toast(`Start: směr ramene A ${fmt(P.calib.th0)}°, čep při rameni 0 ${fmt(P.calib.R0, 2)} cm (Kalibrace). Ctrl+Z vrátí`);
  const wasPt = drag.kind === "pt";
  drag = null; svg.classList.remove("panning");
  if (wasPt) renderMap();                     // zmizi ramena predchoziho bodu
});
svg.addEventListener("pointerleave", () => { hover = null; renderReadout(); });
svg.addEventListener("contextmenu", (e) => e.preventDefault());
svg.addEventListener("wheel", (ev) => {
  ev.preventDefault();
  const p = svgPoint(ev), k = Math.exp(ev.deltaY * 0.0015);
  const w = Math.min(400, Math.max(20, view.w * k)), f = w / view.w;
  view = { x: p.x - (p.x - view.x) * f, y: p.y - (p.y - view.y) * f, w, h: view.h * f };
  renderMap();
}, { passive: false });
window.addEventListener("resize", () => { fitView(); renderMap(); });

function renderReadout() {
  const el = $("readout");
  if (!hover) { el.innerHTML = `<span>Kolečko</span><b>přiblížit</b><span>Pravé tlačítko</span><b>posun mapy</b>`; return; }
  const ref = sel >= 0 && compiled.states[sel] ? compiled.states[sel] : compiled.editStart;
  const m = fromXY(hover.x, hover.y, activeArm, ref);
  const out = m.a < P.calib.aMin || m.a > P.calib.aMax;
  const mmx = round((hover.x - FIELD.w / 2) * 10), mmy = round((FIELD.h / 2 - hover.y) * 10);
  el.innerHTML = `<span>od středu</span><b>${mmx}, ${mmy} mm</b>
    <span>rotor</span><b>${m.r}</b><span>rameno ${activeArm === 2 ? "D" : "A"}</span><b>${round(m.a)}${out ? " (mimo dosah)" : ""}</b>`;
}

// ================================================================ nastroje a klavesy
function setTool(t) {
  tool = t;
  $("toolSelect").setAttribute("aria-pressed", t === "select");
  $("toolAdd").setAttribute("aria-pressed", t === "add");
  $("toolStart").setAttribute("aria-pressed", t === "start");
  svg.classList.toggle("add", t === "add" || t === "start");
}
$("toolStart").onclick = () => { setTool("start"); toast("Klikni nebo táhni v mapě, kde na startu stojí čep ramene " + (activeArm === 2 ? "D" : "A") + ". Shift = jen směr"); };
/**
 * Start cele trasy z bodu v mape: cep ramene `arm` stoji na startu v (x, y) pri motorech P.start.
 * Nastavi kalibraci th0 (smer ramene A na startu) a R0 (cep od osy pri rameni 0); keepR = jen smer.
 * Body pripnute k mape zustanou na miste, body ve stupnich se posunou s robotem.
 */
function setStartAt(x, y, arm, keepR) {
  const C = P.calib;
  let dx = x - C.px, dy = y - C.py;
  if (arm === 2) { dx = -dx; dy = -dy; }
  const d = Math.hypot(dx, dy), rho = Math.sqrt(Math.max(d * d - TOOL_OFF * TOOL_OFF, 0.01));
  const h = deg(Math.atan2(dx, -dy)) - deg(Math.atan2(TOOL_OFF, rho));
  const th0 = h - C.rotDir * P.start.r * 360 / C.rotM;
  C.th0 = +((((th0 % 360) + 360) % 360).toFixed(1));
  if (!keepR) {
    const a = arm === 2 ? P.start.a2 : P.start.a1;
    C.R0 = +(rho - C.armDir * a / C.armM).toFixed(2);
  }
}
function setArm(a) {
  activeArm = a;
  $("armA").setAttribute("aria-pressed", a === 1);
  $("armD").setAttribute("aria-pressed", a === 2);
  if (a === 2 && !$("optArm2").checked) { $("optArm2").checked = true; }
  renderMap(); syncInspector(); renderReadout();
}
$("armA").onclick = () => setArm(1);
$("armD").onclick = () => setArm(2);
$("optArm2").onchange = () => { if (!$("optArm2").checked && activeArm === 2) setArm(1); else renderMap(); };
$("toolSelect").onclick = () => setTool("select");
$("toolAdd").onclick = () => setTool("add");
$("toolTrim").onclick = () => setTrimMode(!trimMode);
$("btnFit").onclick = () => { fitView(); renderMap(); };
$("optReal").onchange = $("optReach").onchange = () => renderMap();

let spaceDown = false, spacePanned = false;
document.addEventListener("keydown", (ev) => {
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName) && document.activeElement.type !== "checkbox" && document.activeElement.type !== "range";
  if (ev.key === "Escape") { stopRobot(); if (typing) document.activeElement.blur(); return; }
  if (robot.waitEnter && ev.key === "Enter") { ev.preventDefault(); const f = robot.waitEnter; robot.waitEnter = null; f(); return; }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); saveProject(); return; }
  if (typing) return;
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z") { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "y") { ev.preventDefault(); redo(); return; }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "d") { ev.preventDefault(); duplicate(); return; }
  // mezernik: kratky stisk = prehrat / zastavit video simulace, drzeni + tazeni = posun mapy
  if (ev.key === " ") { if (!ev.repeat) { spaceDown = true; spacePanned = false; } ev.preventDefault(); return; }
  const step = Math.max(1, +$("fStep").value || 10) * (ev.shiftKey ? 5 : 1);
  const st = ev.altKey ? 1 : step;
  switch (ev.key) {
    case "ArrowLeft": ev.preventDefault(); nudge(-st, 0); break;
    case "ArrowRight": ev.preventDefault(); nudge(st, 0); break;
    case "ArrowUp": ev.preventDefault(); nudge(0, st); break;
    case "ArrowDown": ev.preventDefault(); nudge(0, -st); break;
    case "Delete": case "Backspace": del(); break;
    case "Enter": goHere(); break;
    case "p": case "P": setTool("add"); break;
    case "1": setArm(1); break;
    case "2": setArm(2); break;
    case "v": case "V": setTool("select"); break;
    case "s": case "S": if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) $("toolStart").onclick(); break;
    case "t": case "T": if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) setTrimMode(!trimMode); break;
    case "b": case "B": if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) splitBlockAt(); break;
    case "f": case "F": fitView(); renderMap(); break;
    case "[": if (sel > 0) select(sel - 1); break;
    case "]": if (sel < P.steps.length - 1) select(sel + 1); break;
  }
});
document.addEventListener("keyup", (ev) => {
  if (ev.key !== " ") return;
  const wasDown = spaceDown;
  spaceDown = false;
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName) && document.activeElement.type !== "checkbox" && document.activeElement.type !== "range";
  if (typing || !wasDown) return;
  ev.preventDefault();                                // at mezernik zaroven "neklikne" na tlacitko s fokusem
  if (!spacePanned) toggleSimPlay();
});

// ================================================================ seznam: tlacitka
// Seznamy reaguji uz na stisk mysi (ne "click"): kdyz se seznam mezi stiskem a pustenim prekresli
// (simulace, robot, ulozeni), prohlizec by "click" vubec neposlal a klik by se ztratil.
// "click" s detail === 0 = Enter / mezernik z klavesnice, ten jde dal stejnou cestou.
function stepsPick(ev) {
  const li = ev.target.closest(".step, .step-head"); if (!li) return;
  if (li.dataset.zero) { if (edit.b !== 0) selectBlock(0, "std"); $("toolStart").onclick(); return; }
  const b = +li.dataset.b, v = li.dataset.v;
  if (b !== edit.b || v !== edit.v) selectBlock(b, v, true);
  if (li.classList.contains("step")) select(+li.dataset.i);
}
$("steps").addEventListener("pointerdown", (ev) => {
  if (ev.button !== 0) return;
  if (ev.shiftKey) { shiftPick(ev); return; }
  stepsPick(ev);
});
$("steps").addEventListener("click", (ev) => { if (ev.detail === 0) stepsPick(ev); });
function move(d) {
  const j = sel + d;
  if (sel < 0 || j < 0 || j >= P.steps.length) return;
  pushHistory();
  [P.steps[sel], P.steps[j]] = [P.steps[j], P.steps[sel]];
  sel = j; refresh(true);
}
function duplicate() {
  if (sel < 0) return;
  pushHistory();
  const c = JSON.parse(JSON.stringify(P.steps[sel])); c.id = nextId++;
  P.steps.splice(sel + 1, 0, c); sel++; refresh(true);
}
function del() {
  const B = P.blocks[edit.b];
  if (sel < 0) { if (B.junction) toast("Navazovací bod je vždy poslední bod standardu, nejde smazat zvlášť"); return; }
  if (P.steps[sel] && P.steps[sel].sync) { toast("Tenhle bod je kopie navazovacího bodu standardu, nejde smazat", true); return; }
  pushHistory();
  P.steps.splice(sel, 1);
  // prazdny blok: smazat i navazovaci bod, jinak by v mape zustal bod, ktery nejde vybrat ani smazat
  const empty = EDIT_VARS.every((v) => !(B.variants[v] || []).length);
  if (empty && B.junction) { B.junction = null; B.jPin = null; toast("Blok je prázdný, smazal jsem i jeho navazovací bod"); }
  sel = Math.min(sel, P.steps.length - 1); refresh(true);
}
// pripnuti k mape: jeden bod (inspektor) nebo cela trasa
$("fPin").onchange = () => {
  const s = P.steps[sel]; if (!s || s.mode === "raw") return;
  pushHistory();
  s.pin = $("fPin").checked ? { pending: true, arm: activeArm } : null;   // pending = pripnout tam, kde ted je
  refresh(true);
};
$("btnPinAll").onclick = () => {
  pushHistory();
  let n = 0;
  for (const B of P.blocks) {
    for (const k of Object.keys(B.variants)) for (const s of B.variants[k]) {
      if (s.mode === "raw" || (s.pin && !s.pin.pending)) continue;
      s.pin = { pending: true, arm: s.arm || 1 }; n++;
    }
    if (B.junction && !B.jPin) B.jPin = { pending: true, arm: 1 };
  }
  // projet vsechny bloky v obou variantach, at se spendliky usadi i u variant, ktere se ted nekresli
  compiled = compile();
  P.blocks.forEach((B, bi) => {
    const start = bi === 0 ? startState() : compiled.route.blocks[bi].start;
    blockCmds(B, "std", start);
    if (B.pair) for (const k of ["A", "AD"]) blockCmds(B, k, bi === 0 ? blockStart(B, k) : start);
  });
  refresh(true);
  toast(n ? `Připnuto k mapě: ${n} bodů` : "Všechny body už jsou připnuté k mapě");
};
$("btnUp").onclick = () => move(-1);
$("btnDown").onclick = () => move(1);
$("btnDup").onclick = duplicate;
$("btnDel").onclick = del;
$("btnUndo").onclick = undo;
$("btnRedo").onclick = redo;

// ================================================================ inspektor: udalosti
document.querySelectorAll("#modeSeg button, #modeSeg2 button").forEach((b) => b.onclick = () => {
  const s = P.steps[sel];
  if (!s || s.mode === b.dataset.mode) return;
  pushHistory();
  const st = compiled.states[sel];
  s.r = st.r; s.a1 = st.a1; s.a2 = st.a2;            // zachovat cil, kde to jde
  if (s.mode === "raw") { s.raw = null; }
  s.mode = b.dataset.mode;
  if (s.mode !== "curve") { s.h1 = s.h2 = null; }
  refresh(true);
});
function numField(id, fn) {
  $(id).addEventListener("change", () => {
    const v = parseFloat(String($(id).value).replace(",", "."));
    if (!Number.isFinite(v) || sel < 0) { syncInspector(); return; }
    fn(v); refresh(); liveFollow();
  });
}
numField("fR", (v) => setTarget(sel, { r: v }));
numField("fA1", (v) => {
  const st = compiled.states[sel];
  setTarget(sel, $("fLink").checked ? { a1: v, a2: st.a2 + (v - st.a1) } : { a1: v });
});
numField("fA2", (v) => {
  const st = compiled.states[sel];
  setTarget(sel, $("fLink").checked ? { a2: v, a1: st.a1 + (v - st.a2) } : { a2: v });
});
// pole "Na hristi" = poloha na mape -> bod se pripne k mape (motory dopocita prepocet, i s vuli)
numField("fX", (v) => { const q = curXY(); pushHistory(); setPinXY(sel, v, q.y); });
numField("fY", (v) => { const q = curXY(); pushHistory(); setPinXY(sel, q.x, v); });
numField("fTh", (v) => {
  const st = compiled.states[sel], q = polarXY(v, radius(armEff(st, activeArm)));
  pushHistory(); setPinXY(sel, q.x, q.y);
});
numField("fRho", (v) => {
  // zadana vzdalenost = skutecna poloha ramene, smer zustava
  const st = compiled.states[sel], q = polarXY(armHeading(st, activeArm), v);
  pushHistory(); setPinXY(sel, q.x, q.y);
});
function curXY() { return tip(compiled.states[sel], activeArm); }
$("fC").addEventListener("input", () => { if (sel >= 0) { P.steps[sel].c = $("fC").value; refresh(); } });
$("fC").addEventListener("focus", () => pushHistory());
$("fCurveStep").addEventListener("change", () => { if (sel >= 0) { pushHistory(); P.steps[sel].cstep = Math.max(0.5, +$("fCurveStep").value || 4); refresh(); } });
$("fV").onchange = () => { if (sel >= 0) { pushHistory(); P.steps[sel].v = $("fV").value; refresh(); } };
$("fSplit").onchange = () => {
  const s = P.steps[sel]; if (!s) return; pushHistory();
  s.split = $("fSplit").checked ? [s.v, s.v, s.v] : null; refresh(true);
};
["fV0", "fV1", "fV2"].forEach((id, k) => $(id).onchange = () => {
  const s = P.steps[sel]; if (!s || !s.split) return; pushHistory(); s.split[k] = $(id).value; refresh();
});
$("btnGoHere").onclick = goHere;
$("btnTakeRobot").onclick = () => {
  if (!robot.state || sel < 0) return;
  setTarget(sel, { r: robot.state.r, a1: robot.state.a1, a2: robot.state.a2 });
  const fromSt = compiled.perStep[sel].from, rs = robotState();
  if ((Math.abs(rs.s - fromSt.s) > 1 && P.calib.backlash > 0)
      || (bmA() > 0 && (Math.abs(rs.s1 - (fromSt.s1 ?? armSigma0())) > 1 || Math.abs(rs.s2 - (fromSt.s2 ?? armSigma0())) > 1)))
    toast("Pozor: robot přijel z jiné strany, kvůli vůli může bod v trase skončit jinde", true);
  refresh(); toast("Bod " + (sel + 1) + " má teď polohu robota");
};

// ================================================================ bloky
/**
 * chosen = uzivatel kliknul na variantu v tabulce vlevo: ta se stane tim, co jede v celé trase (B.preview),
 * takze simulace, mapa i log jedou vzdy to, co je vybrane. Jinak se upravuje varianta, ktera v bloku zrovna jede.
 */
/** otocene dilky dvojice bloku podle jeho varianty -> 16 cisel (P.flips), aby zustaly otocene i po vyberu jineho bloku */
function syncFlipsFromPreview(B) {
  if (!B || !B.pair) return;
  const k = B.preview || "std", d = (P.flips || "0".repeat(16)).split("");
  d[ORDER.indexOf(B.pair[0])] = k === "A" || k === "AD" ? "1" : "0";
  d[ORDER.indexOf(B.pair[1])] = k === "D" || k === "AD" ? "1" : "0";
  P.flips = d.join("");
}
function selectBlock(b, v, chosen = false) {
  const B = P.blocks[b];
  if (B && B.pair) {
    if (chosen && v) {
      if (B.mono === 0 || B.mono === 1) { B.mono = null; toast("Jednobarevný dílek u bloku vypnut: jede přesně to, co vybereš (zapneš ho znovu v záložce Blok)"); }
      const pv = B.preview || "std";
      B.preview = v === "std" ? "std" : v === "both" ? "AD" : (pv === "A" || pv === "D" ? pv : "A");
      syncFlipsFromPreview(B);
    }
    v = keyBase(B.preview || "std");          // std -> std, A / D -> one, AD -> both
  } else v = "std";
  edit.b = b; edit.v = v;
  bindSteps();
  sel = -1;
  refresh(true);
}
/** zaskrtavatko u bloku: ukazat / schovat blok v mape (vyber zustava, i kdyz se klika mezi bloky) */
function toggleShow(bi, on) {
  const shown = P.blocks.map((_, i) => (i === bi ? on : blockShown(i)));
  if (!shown.some(Boolean)) { toast("Aspoň jeden blok musí zůstat v mapě", true); renderBlocks(); return; }
  viewSet = shown.every(Boolean) ? new Set() : new Set(shown.flatMap((x, i) => (x ? [i] : [])));
  refresh();
}
$("blocks").addEventListener("change", (ev) => {
  const cb = ev.target.closest(".bshow");
  if (cb) toggleShow(+cb.dataset.b, cb.checked);
});
function blocksPick(ev) {
  if (ev.target.closest(".bshow")) return;           // zaskrtavatko nevybira blok
  if (ev.target.id === "btnViewAll") { viewSet.clear(); refresh(); return; }
  const chip = ev.target.closest(".vchip");
  if (chip) { const cb = P.blocks[+chip.dataset.b], monoOn = cb && (cb.mono === 0 || cb.mono === 1);
    if (+chip.dataset.b === edit.b && chip.dataset.v === edit.v && !monoOn) return; pushHistory(); selectBlock(+chip.dataset.b, chip.dataset.v, true); return; }
  const li = ev.target.closest(".block");
  if (!li) return;
  if (+li.dataset.b !== edit.b) selectBlock(+li.dataset.b, "std");
  showTab("block");
}
$("blocks").addEventListener("pointerdown", (ev) => {
  if (ev.button !== 0) return;
  if (ev.target.closest(".bshow")) return;
  if (ev.shiftKey) { shiftPick(ev); return; }
  blocksPick(ev);
});
$("blocks").addEventListener("click", (ev) => { if (ev.detail === 0) blocksPick(ev); });
function addBlock(o) {
  pushHistory();
  viewSet.clear();
  const prev = compiled.route.blocks[edit.b];
  const B = newBlock(Object.assign({ name: "Blok " + (P.blocks.length + 1) }, o));
  P.blocks.splice(edit.b + 1, 0, B);
  selectBlock(edit.b + 1, "std");
  if (prev && !P.blocks[edit.b - 1].junction) toast("Předchozí blok nemá navazovací bod, nový blok začne tam, kde skončí jeho kroky");
}
$("btnAddBlock").onclick = () => addBlock({});
/**
 * Rozdeli standard aktualniho bloku za krokem `sel`: kroky za nim jdou do noveho bloku hned za timto.
 * Puvodni navazovaci bod (konec bloku) se presune s nimi do noveho bloku. Prvni cast dostane novy
 * navazovaci bod presne v miste rozdeleni: na nej musi dojet standard i otoceny A (a z nej planner
 * dopocita otoceny D / oba), takze dalsi blok zacina vzdy ze stejneho mista.
 */
function splitBlockAt() {
  const B = P.blocks[edit.b], std = B.variants.std;
  if (edit.v !== "std") { toast("Rozdělit jde jen standardní variantu, přepni na standard", true); return; }
  if (sel < 0 || sel >= std.length - 1) { toast("Vyber bod, za kterým se má blok rozdělit (ne poslední)", true); return; }
  const st = compiled.states[sel];
  pushHistory();
  viewSet.clear();
  const tail = std.splice(sel + 1);
  const nb = newBlock({ name: "Blok " + (P.blocks.length + 1), variants: { std: tail, one: [], both: [] },
                        junction: B.junction, jPin: B.jPin, jmode: B.jmode, jv: B.jv });
  const a = round(st.a1);                 // A i D stejne, jinak prohozene varianty nenavazou
  B.junction = { r: round(st.r), a1: a, a2: a };
  B.jPin = { pending: true, arm: 1 };
  P.blocks.splice(edit.b + 1, 0, nb);
  const notes = [`Rozděleno: ${std.length} + ${tail.length} bodů, navazovací bod v místě rozdělení`];
  if (st.a1 !== st.a2) notes.push(`A a D se tam liší, navazovací bod má obě ramena na ${a} (přidá se dojezd)`);
  if ((B.variants.one || []).length || (B.variants.both || []).length) notes.push("varianty s otočenými dílky zůstaly v prvním bloku, musí dojet na stejný navazovací bod");
  toast(notes.join(". "));
  selectBlock(edit.b + 1, "std");
}
$("btnSplitBlock").onclick = splitBlockAt;
/**
 * Spoji blok i a i+1 do jednoho (opak splitBlockAt). Kroky maji cile v motorovych stupnich, takze se
 * jen pripojí. Navazovaci bod (konec bloku) prevezme druhy blok, protoze jeho kroky jsou ted poslední.
 * Varianty: "otočený A" se skládá z otočených variant, a kde některý blok otočenou variantu nemá,
 * použije se jeho standard (stejně jako při jízdě).
 */
function mergeBlocks(i) {
  if (i < 0 || i + 1 >= P.blocks.length) { toast("Není s čím spojit", true); return; }
  const A = P.blocks[i], B = P.blocks[i + 1];
  if (A.pair && B.pair && (A.pair[0] !== B.pair[0] || A.pair[1] !== B.pair[1])) {
    toast("Bloky mají každý jinou dvojici dílků, nejdou spojit. Nejdřív jim nastav stejnou dvojici (nebo jednomu žádnou).", true); return;
  }
  const pair = A.pair || B.pair;
  const one = (X) => ((X.variants.one || []).length ? X.variants.one : X.variants.std);
  const hasOne = (X) => !!X.pair && (X.variants.one || []).length > 0;
  const hasBoth = (X) => !!X.pair && (X.variants.both || []).length > 0;
  // "oba": vlastni kroky, jinak "jeden otoceny" s ramenem D jako A (jako pri jizde), jinak standard
  const both = (X) => (hasBoth(X) ? X.variants.both
    : (X.variants.one || []).length ? X.variants.one.map((s) => (s.mode === "raw" ? s : { ...s, a2: s.a1, split: s.split ? [s.split[0], s.split[1], s.split[1]] : s.split }))
    : X.variants.std);
  const std = [...A.variants.std, ...B.variants.std];
  // varianta se skládá i ze standardu, tak ho zkopírovat, ať dvě varianty nesdílí stejné kroky
  const copy = (arr) => arr.map((st) => { const c = JSON.parse(JSON.stringify(st)); delete c.id; return newStep(c); });
  const oneV = pair && (hasOne(A) || hasOne(B)) ? [...copy(one(A)), ...copy(one(B))] : [];
  const bothV = pair && (hasBoth(A) || hasBoth(B)) ? [...copy(both(A)), ...copy(both(B))] : [];
  const lostLeg = !!A.junction;                      // dojezd prvniho bloku na jeho navazovaci bod zanikne
  pushHistory();
  viewSet.clear();
  const M = newBlock({ name: A.name, pair, junction: B.junction, jPin: B.jPin, jmode: B.jmode, jv: B.jv,
                       preview: pair ? A.preview : "std", startOne: A.startOne, variants: { std, one: oneV, both: bothV } });
  P.blocks.splice(i, 2, M);
  selectBlock(i, "std");
  toast(`Spojeno: ${A.name} + ${B.name} = ${std.length} kroků`
        + (lostLeg ? ". Navazovací bod prvního bloku zanikl (včetně dojezdu na něj)" : ""));
}
$("btnMergeNext").onclick = () => mergeBlocks(edit.b);
$("btnMergePrev").onclick = () => mergeBlocks(edit.b - 1);
$("btnBlockUp").onclick = () => moveBlock(-1);
$("btnBlockDown").onclick = () => moveBlock(1);
function moveBlock(d) {
  const j = edit.b + d;
  if (j < 0 || j >= P.blocks.length) return;
  pushHistory();
  viewSet.clear();
  [P.blocks[edit.b], P.blocks[j]] = [P.blocks[j], P.blocks[edit.b]];
  selectBlock(j);
}
$("btnBlockDel").onclick = () => {
  const B = P.blocks[edit.b];
  if (EDIT_VARS.some((v) => (B.variants[v] || []).length) && !confirm("Smazat blok " + B.name + " i s jeho kroky?")) return;
  pushHistory();
  viewSet.clear();
  P.blocks.splice(edit.b, 1);
  selectBlock(Math.max(0, edit.b - 1), "std");
};
$("bName").addEventListener("focus", () => pushHistory());
$("bName").addEventListener("input", () => { P.blocks[edit.b].name = $("bName").value; renderBlocks(); });
$("bPair").onchange = () => {
  pushHistory();
  const B = P.blocks[edit.b], a = $("bPair").value;
  B.pair = a ? [a, OPPOSITE[a]] : null;
  if (a && /^Blok \d+$/.test(B.name)) B.name = a + " + " + OPPOSITE[a];
  if (!B.pair) B.preview = "std";
  bindSteps(); refresh(true);
};
$("bMono").onchange = () => {
  const B = P.blocks[edit.b]; if (!B.pair) return;
  pushHistory();
  B.mono = $("bMono").value === "" ? null : +$("bMono").value;
  refresh();
};
/** Zkopiruje / prohodi cele kroky standardu a otoceneho A (kopie maji nova id) */
/**
 * Kopie kroku s prohozenymi rameny A <-> D (rotor stejny): A pojede to, co jelo D, a naopak.
 * Body pripnute k mape se prepnou na druhe rameno (zustanou pripnute tam, kde ted skonci),
 * krivky se rozseknou na D kroky (jejich ridici body by po prohozeni davaly jinou drahu).
 */
function swapArmsSteps(steps, start) {
  const comp = compileSteps(steps, start);
  const out = [], sw = (v) => (v ? [v[0], v[2], v[1]] : null);
  steps.forEach((s, i) => {
    if (s.mode === "curve") {
      comp.perStep[i].cmds.forEach((cmd, k) => out.push(newStep({ mode: "D", r: cmd.to.r, a1: cmd.to.a2, a2: cmd.to.a1,
        v: cmd.vname, split: sw(cmd.vsplit), c: k === 0 ? s.c : "" })));
      return;
    }
    const c = { ...JSON.parse(JSON.stringify(s)), id: nextId++ };
    if (c.mode !== "raw") {
      [c.a1, c.a2] = [c.a2, c.a1];
      c.split = sw(c.split);
      if (c.pin) c.pin = { pending: true, arm: c.pin.arm === 2 ? 1 : 2 };
      c.h1 = c.h2 = null;
      if (c.arm) c.arm = c.arm === 2 ? 1 : 2;
    }
    out.push(c);
  });
  return out;
}
/** Obe ramena pojedou totez: z = 1 podle ramene A (D ho kopiruje), z = 2 podle ramene D (A ho kopiruje); rotor beze zmeny */
function unifyArmsSteps(steps, from) {
  const comp = compileSteps(steps, edit.b === 0 ? blockStart(P.blocks[edit.b], editKey(edit.v)) : compiled.route.blocks[edit.b].start);
  const out = [], u = (v) => (v ? [v[0], v[from], v[from]] : null);
  steps.forEach((s, i) => {
    if (s.mode === "curve") {
      comp.perStep[i].cmds.forEach((cmd, k) => { const a = from === 2 ? cmd.to.a2 : cmd.to.a1;
        out.push(newStep({ mode: "D", r: cmd.to.r, a1: a, a2: a, v: cmd.vname, split: u(cmd.vsplit), c: k === 0 ? s.c : "" })); });
      return;
    }
    const c = { ...JSON.parse(JSON.stringify(s)), id: nextId++ };
    if (c.mode !== "raw" && !c.sync) {
      const a = from === 2 ? c.a2 : c.a1;
      c.a1 = c.a2 = a;
      c.split = u(c.split);
      if (c.pin) c.pin = { pending: true, arm: from };
      c.h1 = c.h2 = null;
    }
    out.push(c);
  });
  return out;
}
function variantOp(op) {
  const B = P.blocks[edit.b];
  if (!B.pair) return;
  if (op === "unifyA" || op === "unifyD") {
    const cur = B.variants[edit.v] || [];
    if (!cur.length) { toast("Varianta je prázdná", true); return; }
    pushHistory();
    B.variants[edit.v] = unifyArmsSteps(cur, op === "unifyD" ? 2 : 1);
    sel = -1; bindSteps(); refresh(true);
    toast("Obě ramena jedou totéž podle ramene " + (op === "unifyD" ? "D" : "A") + " v téhle variantě (zpět: Ctrl+Z)");
    return;
  }
  const std = B.variants.std || [], one = B.variants.one || [];
  if (op.endsWith("Swap") || op === "armsHere") {      // kopie / zmena s prohozenymi rameny
    const startOf = (v) => (edit.b === 0 ? blockStart(B, editKey(v)) : compiled.route.blocks[edit.b].start);
    const from = op === "toStdSwap" ? "one" : op === "toOneSwap" ? "std" : edit.v;
    const to = op === "toStdSwap" ? "std" : op === "toOneSwap" ? "one" : edit.v;
    const src = B.variants[from] || [];
    if (!src.length) { toast("Zdrojová varianta je prázdná", true); return; }
    if (to !== from && (B.variants[to] || []).length && !confirm("Přepsat " + (to === "one" ? "otočený A" : "standard") + " kopií s prohozenými rameny?")) return;
    pushHistory();
    B.variants[to] = swapArmsSteps(src, startOf(from));
    sel = -1;
    bindSteps(); refresh(true);
    toast((to === from ? "Ramena A ⇄ D prohozena v této variantě" : "Zkopírováno s prohozenými rameny A ⇄ D") + ". Zkontroluj navazovací bod, musí mít A i D stejné");
    return;
  }
  const clone = (a) => a.map((s) => ({ ...JSON.parse(JSON.stringify(s)), id: nextId++ }));
  if (op === "oneToBoth" || op === "stdToBoth") {     // typ c) z jednoho otoceneho (D = A) nebo ze standardu
    const src = op === "oneToBoth" ? one : std;
    if (!src.length) { toast(op === "oneToBoth" ? "„Jeden otočený“ je prázdný" : "Standard je prázdný", true); return; }
    if ((B.variants.both || []).length && !confirm("Přepsat „oba otočené“?")) return;
    pushHistory();
    B.variants.both = clone(src).map((s) => (op !== "oneToBoth" || s.mode === "raw" ? s
      : { ...s, a2: s.a1, split: s.split ? [s.split[0], s.split[1], s.split[1]] : s.split, pin: s.pin ? { pending: true, arm: 1 } : null }));
    B.preview = "AD"; edit.v = "both"; sel = -1;
    bindSteps(); refresh(true);
    toast(op === "oneToBoth" ? "„Oba otočené“ = kopie „jeden otočený“, rameno D dělá to co A. Teď ho můžeš upravit." : "Standard zkopírován do „oba otočené“");
    return;
  }
  if (op === "swap" && !std.length && !one.length) { toast("Obě varianty jsou prázdné", true); return; }
  if (op === "toOne" && !std.length) { toast("Standard je prázdný", true); return; }
  if (op === "toStd" && !one.length) { toast("Otočený A je prázdný", true); return; }
  if (op !== "swap" && (op === "toOne" ? one : std).length &&
      !confirm(op === "toOne" ? "Přepsat otočený A kopií standardu?" : "Přepsat standard kopií otočeného A?")) return;
  pushHistory();
  if (op === "swap") { B.variants.std = one; B.variants.one = std; }
  else if (op === "toOne") B.variants.one = clone(std);
  else B.variants.std = clone(one);
  sel = -1;
  bindSteps(); refresh(true);
  const notes = { swap: "Standard a otočený A prohozeny", toOne: "Standard zkopírován do otočeného A", toStd: "Otočený A zkopírován do standardu" };
  toast(notes[op] + (edit.b === 0 && B.startOne ? ". Start pro otočený dílek zůstal, zkontroluj ho" : ""));
}
$("btnVarSwap").onclick = () => variantOp("swap");
$("btnVarToOne").onclick = () => variantOp("toOne");
$("btnVarToStd").onclick = () => variantOp("toStd");
$("btnVarToOneSwap").onclick = () => variantOp("toOneSwap");
$("btnVarToStdSwap").onclick = () => variantOp("toStdSwap");
$("btnVarArmsHere").onclick = () => variantOp("armsHere");
$("btnVarUnifyA").onclick = () => variantOp("unifyA");
$("btnVarUnifyD").onclick = () => variantOp("unifyD");
$("btnVarOneToBoth").onclick = () => variantOp("oneToBoth");
$("btnVarStdToBoth").onclick = () => variantOp("stdToBoth");
document.querySelectorAll("#bPreview button").forEach((b) => b.onclick = () => {
  const B = P.blocks[edit.b]; if (!B.pair) return;
  pushHistory(); B.preview = b.dataset.pv; syncFlipsFromPreview(B); selectBlock(edit.b);    // upravuje se varianta, ktera ted jede
});
$("btnJunctionSel").onclick = () => {
  const st = sel >= 0 ? compiled.states[sel] : compiled.editRes.comp.end;
  if (!st) return;
  pushHistory();
  const a = round(st.a1), B = P.blocks[edit.b];
  B.junction = { r: round(st.r), a1: a, a2: a };
  B.jPin = { pending: true, arm: 1 };                 // pripnout k mape tam, kde ted je
  refresh();
  toast(st.a1 !== st.a2 ? "Navazovací bod má A i D na " + a + " (musí být stejné kvůli prohazování ramen)" : "Navazovací bod nastaven");
};
$("btnJunctionClear").onclick = () => { pushHistory(); P.blocks[edit.b].junction = null; P.blocks[edit.b].jPin = null; refresh(); };
function junctionField(id, key) {
  $(id).addEventListener("change", () => {
    const v = parseFloat(String($(id).value).replace(",", "."));
    const B = P.blocks[edit.b];
    if (!Number.isFinite(v)) { renderBlockTab(); return; }
    pushHistory();
    const J = B.junction || { ...compiled.editRes.comp.end };
    if (key === "r") J.r = round(v); else { J.a1 = J.a2 = round(v); }
    B.junction = { r: J.r, a1: J.a1, a2: J.a2 };
    if (B.jPin) B.jPin = { pending: true, arm: B.jPin.arm || 1 };   // zadane stupne -> prepinout na novou polohu
    refresh();
  });
}
junctionField("bJr", "r"); junctionField("bJa", "a");
$("bJmode").onchange = () => { pushHistory(); P.blocks[edit.b].jmode = $("bJmode").value; refresh(); };
$("bJv").onchange = () => { pushHistory(); P.blocks[edit.b].jv = $("bJv").value; refresh(); };

// start pro otoceny dilek (jen prvni blok)
function startField(id, key) {
  $(id).addEventListener("change", () => {
    const v = parseFloat(String($(id).value).replace(",", "."));
    const B = P.blocks[0];
    if (!Number.isFinite(v)) { renderBlockTab(); return; }
    pushHistory();
    B.startOne = Object.assign({ r: 0, a1: 0, a2: 0 }, B.startOne, { [key]: round(v) });
    refresh();
  });
}
startField("bSr", "r"); startField("bSa1", "a1"); startField("bSa2", "a2");
$("btnStartClear").onclick = () => { pushHistory(); P.blocks[0].startOne = null; refresh(); };
$("btnStartRobot").onclick = () => {
  if (!robot.state) return;
  pushHistory();
  P.blocks[0].startOne = { r: robot.state.r, a1: robot.state.a1, a2: robot.state.a2 };
  refresh(); toast("Start pro otočený dílek = aktuální poloha robota (měřeno od standardního startu)");
};

/** 16 cisel jako z graphics.py -> nahled variant vsech bloku */
function applyFlips(str) {
  const d = String(str).replace(/[^01]/g, "");
  if (d.length !== 16) { toast("Potřebuju 16 nul a jedniček ve stejném pořadí jako graphics.py", true); return false; }
  pushHistory();
  for (const B of P.blocks) {
    if (!B.pair) continue;
    const fa = d[ORDER.indexOf(B.pair[0])] === "1", fd = d[ORDER.indexOf(B.pair[1])] === "1";
    B.preview = fa && fd ? "AD" : fa ? "A" : fd ? "D" : "std";
  }
  P.flips = d;
  selectBlock(edit.b);
  return true;
}
$("btnFlips").onclick = () => { if (applyFlips($("bFlips").value)) toast("Náhled nastaven podle otočených dílků"); };
$("btnFlipsReset").onclick = () => { $("bFlips").value = "0".repeat(16); applyFlips($("bFlips").value); };
$("btnMakePairs").onclick = () => {
  if (P.blocks.some((B) => EDIT_VARS.some((v) => (B.variants[v] || []).length)) &&
      !confirm("Přidat 8 nových bloků pro dvojice na konec trasy? Stávající bloky zůstanou.")) return;
  pushHistory();
  const empty = P.blocks.length === 1 && !P.blocks[0].variants.std.length && !P.blocks[0].pair;
  if (empty) P.blocks = [];
  // rameno A zacina u R4 a jede pravou stranou nahoru, pak horni radu
  for (const a of ["R4", "R3", "R2", "R1", "T4", "T3", "T2", "T1"]) P.blocks.push(newBlock({ name: a + " + " + OPPOSITE[a], pair: [a, OPPOSITE[a]] }));
  selectBlock(empty ? 0 : edit.b, "std");
  toast("Bloky vytvořené. Pořadí si uprav tlačítky Nahoru a Dolů.");
};

function renderBlockTab() {
  const B = P.blocks[edit.b], rb = compiled.route.blocks[edit.b], focus = document.activeElement;
  const set = (id, v) => { if ($(id) !== focus) $(id).value = v; };
  $("blockTitle").textContent = "Blok " + (edit.b + 1) + " z " + P.blocks.length;
  set("bName", B.name);
  if (!$("bPair").options.length)
    $("bPair").innerHTML = `<option value="">žádná (společný blok)</option>` + BRICKS.map((b) => `<option value="${b.name}">${b.name} na rameni A, ${OPPOSITE[b.name]} na rameni D</option>`).join("");
  $("bPair").value = B.pair ? B.pair[0] : "";
  $("bVarGroup").hidden = !B.pair;
  if (B.pair) {
    $("bMono").innerHTML = `<option value="">žádný (oba dvoubarevné)</option><option value="0">${B.pair[0]} (rameno A)</option><option value="1">${B.pair[1]} (rameno D)</option>`;
    $("bMono").value = B.mono === 0 || B.mono === 1 ? String(B.mono) : "";
    const k = rb.key !== rb.asked;
    $("bMonoInfo").textContent = B.mono === 0 || B.mono === 1
      ? (k ? `Teď jede ${VARIANT_NAME[rb.key]} místo ${VARIANT_NAME[rb.asked]}, protože je kratší.` : "Teď jede zadaná varianta, je kratší nebo stejně dlouhá.")
      : "";
  }
  document.querySelectorAll("#bPreview button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.pv === (B.pair ? B.preview : "std")));
  const J = B.junction;
  set("bJr", J ? J.r : ""); set("bJa", J ? J.a1 : "");
  $("bJr").readOnly = $("bJa").readOnly = true;                     // navazovaci bod = konec standardu
  $("btnJunctionSel").hidden = $("btnJunctionClear").hidden = true;
  $("bJr").placeholder = $("bJa").placeholder = "není";
  set("bJmode", B.jmode || "D");
  if (!$("bJv").options.length) fillSpeedSelect($("bJv"), B.jv || "fast"); else set("bJv", B.jv || "fast");
  // varovani: vule na konci bloku podle varianty
  const w = [...rb.warn];
  if (B.pair && B.junction && (P.calib.backlash > 0 || bmA() > 0)) {
    const E = ["std", "A", "D", "AD"].map((k) => blockCmds(B, k, rb.start).end);
    const spread = (k) => { const v = E.map((e) => e[k] ?? 0); return Math.max(...v) - Math.min(...v); };
    if (P.calib.backlash > 0 && spread("s") > 2) w.push("varianty přijíždějí na navazovací bod z různých stran, kvůli vůli se další blok může posunout. Dojeď na bod ve všech variantách stejným směrem rotoru.");
    if (bmA() > 0 && (spread("s1") > 2 || spread("s2") > 2)) w.push("ramena přijíždějí na navazovací bod v různých variantách z různých stran (ven / dovnitř), kvůli vůli ramen se další blok může posunout. Dojeď na bod ve všech variantách stejným směrem ramen.");
  }
  $("blockWarn").hidden = !w.length; $("blockWarn").textContent = [...new Set(w)].join(". ");
  set("bFlips", P.flips || "0".repeat(16));
  const showStart = edit.b === 0 && !!B.pair;
  $("bStartGroup").hidden = !showStart;
  if (showStart) {
    const o = B.startOne;
    set("bSr", o ? o.r : ""); set("bSa1", o ? o.a1 : ""); set("bSa2", o ? o.a2 : "");
    $("bStartInfo").textContent = o ? "Otočený D startuje se stejným rotorem a prohozenými rameny (A " + o.a2 + ", D " + o.a1 + "), oba otočené s ramenem D jako A."
                                    : "Teď startují všechny varianty stejně jako standard (vše na 0).";
    $("btnStartRobot").disabled = !robot.connected;
  }
  $("btnMergePrev").disabled = edit.b === 0; $("btnMergeNext").disabled = edit.b === P.blocks.length - 1;
  $("btnBlockUp").disabled = edit.b === 0; $("btnBlockDown").disabled = edit.b === P.blocks.length - 1;
}

// ================================================================ simulace fyziky dilku (v2)
/** otocene dilky podle nahledu (16 cisel v poradi graphics.py) -> pole podle poradi simulace */
function simFlips() {
  const d = P.flips || "0".repeat(16);
  // dvojice upravovaneho bloku: dilky podle varianty, kterou prave upravujes (standard = nic, otoceny A = dilek A otoceny)
  const pr = (P.blocks[edit.b] || {}).pair, rb = compiled && compiled.route.blocks[edit.b];
  const k = rb ? rb.key : editKey(edit.v);             // varianta, ktera opravdu jede
  const fl = [k === "A" || k === "AD", k === "D" || k === "AD"];
  return SIM_NAMES.map((n) => (pr && (n === pr[0] || n === pr[1]) ? fl[n === pr[0] ? 0 : 1] : d[ORDER.indexOf(n)] === "1"));
}
function simStartPieces() { return SIM.startPieces(simUI.layout, simFlips()); }
/** snimek simulace, ktery se ma kreslit (nebo null) */
function simShown() {
  const r = simUI.result;
  return SIM && simUI.show && r && r.frames.length ? r.frames[Math.min(simUI.frame, r.frames.length - 1)] : null;
}
/**
 * Cela trasa (varianty z nahledu) -> body pro simulaci [uhel rotoru, vysuv A mm, vysuv D mm, doba s].
 * Kazdy prikaz se rozseka po 50 ms podle rozjezdu a brzdeni kazdeho motoru zvlast (jako na robotu:
 * motory jedou kazdy svou rychlosti), mezi body linearne. Vule rotoru je zapoctena v uhlu.
 */
function buildTraj(starts, bi) {      // starts (volitelne pole): sem se zapise cas zacatku kazdeho prikazu [s]
  // bi = index bloku: simuluje se jen jeho prikazy, od jeho startu (dilky ve vychozim rozlozeni)
  const C = P.calib, route = compiled.route;
  const cmds = simCmds(bi);
  let cur = { ...simStartOf(bi) };
  let elapsed = 0;
  // vysuv ramen do fyziky = skutecna poloha ramene (motor + vule ramene)
  const pt = (st, dur) => { elapsed += dur; return [90 - heading(hub(st)), radius(armEff(st, 1)) * 10, radius(armEff(st, 2)) * 10, dur]; };
  const traj = [pt(cur, 0)];
  const sg = (x) => (x < 0 ? -1 : 1);
  for (const c of cmds) {
    if (starts) starts.push(elapsed);
    if (c.raw) { traj.push(pt(cur, C.over / 1000)); continue; }
    const to = c.t === "R" ? { ...cur, r: c.to.r } : c.t === "A" ? { ...cur, a1: c.to.a1, a2: c.to.a2 } : c.to;
    const V = c.t === "D" ? syncV(cur, to, c.V) : c.V;      // D = plynuly 2D
    const A = C.acc, pr = profile(to.r - cur.r, V[0], A), p1 = profile(to.a1 - cur.a1, V[1], A), p2 = profile(to.a2 - cur.a2, V[2], A);
    // presny prubeh motoru po 50 ms, mezi body linearne ('lin')
    const T = Math.max(pr.T, p1.T, p2.T), n = Math.ceil(T / 0.05);
    let s = cur.s, lastR = cur.r;
    let s1 = cur.s1 ?? armSigma0(), s2 = cur.s2 ?? armSigma0(), last1 = cur.a1, last2 = cur.a2;
    for (let k = 1; k <= n; k++) {
      const t = T * k / n, r = cur.r + sg(to.r - cur.r) * pr.at(t);
      s = slackAfter(s, r - lastR); lastR = r;
      const a1 = cur.a1 + sg(to.a1 - cur.a1) * p1.at(t), a2 = cur.a2 + sg(to.a2 - cur.a2) * p2.at(t);
      s1 = armSlackAfter(s1, a1 - last1); last1 = a1;
      s2 = armSlackAfter(s2, a2 - last2); last2 = a2;
      const q = pt({ r, s, a1, a2, s1, s2 }, T / n);
      q.push("lin"); traj.push(q);
    }
    cur = { r: to.r, a1: to.a1, a2: to.a2, s: slackAfter(s, to.r - lastR),
            s1: armSlackAfter(s1, to.a1 - last1), s2: armSlackAfter(s2, to.a2 - last2) };
    if (C.over > 0) traj.push(pt(cur, C.over / 1000));
  }
  return traj;
}
/** prikazy bloku bi (vcetne dojezdu na navazovaci bod), nebo cele trasy */
const simCmds = (bi) => {
  // upravovany blok jede ve variante, kterou prave upravujes (standard / otoceny A), ostatni podle nahledu
  // upravovana varianta = varianta, ktera jede (viz selectBlock), vcetne automatiky jednobarevneho dilku, takze
  // simulace bere vzdy presne to, co pojede v trase
  if (bi != null) return compiled.route.cmds.filter((c) => c.block === bi);
  return compiled.route.cmds;
};
const simStartOf = (bi) => { const i = bi == null ? 0 : bi; return compiled.route.blocks[i].start; };
const simScopeBlock = () => (simUI.blockOnly ? edit.b : null);       // null = cela trasa
let simWorker = null;
function runSim() {
  if (!SIM) { toast("Simulace se nenačetla (chybí planner/static/sim)", true); return; }
  if (!simWorker) {
    try { simWorker = new Worker("simworker.js"); }
    catch (e) { toast("Simulace potřebuje spuštěný server (python planner/server.py)", true); return; }
    simWorker.onmessage = (ev) => {
      const r = ev.data;
      if (r.id !== simUI.jobId) return;                // starsi vypocet, mezitim se trasa zmenila
      simUI.running = false;
      if (!r.ok) { toast("Simulace spadla: " + r.error, true); renderSim(); return; }
      simUI.result = r; simUI.stale = false;
      simUI.resultScope = simUI.pending ? simUI.pending.scope : null;
      // novy / zmeneny pohyb: skocit v prehravaci na jeho zacatek a prehrat ho; jinak ukazat konecny stav
      const job = simUI.pending, last = r.frames.length - 1;
      let jump = -1;
      if (job && job.changed >= 0 && job.changed < job.starts.length) {
        const t0 = job.starts[job.changed];
        jump = r.frames.findIndex((f) => f.t >= t0 - 1e-6);
      }
      simUI.lastKeys = job ? job.keys : null;
      if (jump >= 0 && jump < last) { simUI.frame = jump; simUI.playing = true; }
      else { simUI.frame = last; simUI.playing = false; }
      renderSim(); renderMap();
    };
  }
  simUI.jobId++;
  simUI.running = true;
  const scope = simScopeBlock();
  if (scope !== null && !simCmds(scope).length) {
    simUI.running = false; toast("Vybraný blok nemá žádné příkazy, není co simulovat", true); renderSim(); return;
  }
  const starts = [], traj = buildTraj(starts, scope);
  // ktery prikaz je prvni jiny nez pri minule simulaci (-1 = prvni simulace nebo zadny rozdil v prikazech)
  const keys = simCmds(scope).map((c) => JSON.stringify([c.t, c.to, c.V, c.entry]));
  let changed = -1;
  if (simUI.lastKeys && simUI.lastScope === scope) {
    const old = simUI.lastKeys, n = Math.min(old.length, keys.length);
    let i = 0;
    while (i < n && old[i] === keys[i]) i++;
    if (i < keys.length) changed = i;                 // pridany / upraveny / vlozeny pohyb
  }
  simUI.pending = { keys, starts, changed, scope };
  simUI.lastScope = scope;
  simUI.resultScope = null;
  simWorker.postMessage({ id: simUI.jobId, pieces: simStartPieces(), traj, layout: simUI.layout, fps: 20,
                          params: simUI.noise ? { seed: simUI.seed } : {} });
  renderSim();
}
/** body z koncove polohy dilku podle zvolene shovivavosti (bez nove simulace) */
function simScoreOf(r, poses) {
  const p = poses || r.final;
  return SIM.score(SIM.piecesAfter(r.start, p), simUI.tol);
}
function renderSim() {
  if (!SIM) { $("simNote").hidden = false; return; }
  $("simLayout").value = simUI.layout;
  $("simRun").disabled = simUI.running;
  $("simRun").textContent = simUI.running ? "Počítám…" : simUI.blockOnly ? "Simulovat blok" : "Simulovat trasu";
  $("simBlockOnly").checked = simUI.blockOnly;
  const r = simUI.result, out = $("simOut");
  if (!r) out.innerHTML = `<span class="hint">Zatím nesimulováno. Simuluje se celá trasa, upravovaný blok v té variantě, kterou právě upravuješ (standard nebo otočený A), ostatní podle náhledu.</span>`;
  else {
    const sc = r.start ? simScoreOf(r) : r;
    const g = sc.groups.filter((x) => x.n > 1).map((x) => x.n + (x.closed ? " uzavřená" : "")).join(", ") || "žádné spoje";
    let html = (simUI.resultScope != null && P.blocks[simUI.resultScope]
      ? `<div class="hint">Jen blok ${simUI.resultScope + 1} (${esc(P.blocks[simUI.resultScope].name)}), dílky začínají ve výchozím rozložení.</div>` : "") + `<div class="score"><b>${sc.total}</b> bodů${simUI.tol > 1 ? ` <span class="hint">(shovívavost ×${simUI.tol})</span>` : ""}</div><div class="hint">skupiny: ${esc(g)}<br>jízda ${fmt(r.frames[r.frames.length - 1].t)} s, výpočet ${fmt(r.ms / 1000)} s</div>`;
    if (r.slotErr) html += `<div class="slots">${r.slotErr.map((e, i) => `<span class="${e <= 5 ? "ok" : e <= 15 ? "mid" : "bad"}" title="cílové místo ${i + 1}">${Math.round(e)}</span>`).join("")}</div><div class="hint">odchylka od cílových míst v mm (plán ${simUI.layout}, do 5 mm se spoj počítá)</div>`;
    if (simUI.stale) html += `<div class="note warn">Trasa se od simulace změnila.</div>`;
    out.innerHTML = html;
  }
  // prehravac pod mapou
  const bar = $("simBar");
  bar.hidden = !r || !simUI.show;
  document.querySelector(".stage").classList.toggle("sim-on", !bar.hidden);
  if (r) {
    $("simT").max = r.frames.length - 1; $("simT").value = simUI.frame;
    $("simTl").textContent = fmt(r.frames[Math.min(simUI.frame, r.frames.length - 1)].t) + " s";
    $("simPlay").textContent = simUI.playing ? "Pauza" : "Přehrát";
    $("simSpeed").textContent = simUI.speed + "×";
    $("simScore").textContent = (r.start ? simScoreOf(r).total : r.total) + " b.";
  }
}
/** prehrat / zastavit video simulace (tlacitko Prehrat i mezernik); na konci zacne od zacatku */
function toggleSimPlay() {
  if (!simUI.result || !simUI.show) return;
  if (!simUI.playing && simUI.frame >= simUI.result.frames.length - 1) simUI.frame = 0;
  simUI.playing = !simUI.playing; renderSim();
}
let simAutoTimer = null;
/** trasa se zmenila (novy / upraveny pohyb...): oznacit vysledek jako stary, pri auto rovnou prepocitat */
function simRouteChanged() {
  if (simUI.result) simUI.stale = true;
  // auto simuluje i uplne poprve (bez predchoziho vysledku); prazdnou trasu nema smysl pocitat
  if (simUI.auto && SIM && compiled.route.cmds.length) {
    clearTimeout(simAutoTimer);
    simAutoTimer = setTimeout(runSim, 700);
  }
}
(function simLoop() {
  if (simUI.playing && simUI.result) {
    simUI.frame = Math.min(simUI.result.frames.length - 1, simUI.frame + simUI.speed);   // speed = video boost
    if (simUI.frame >= simUI.result.frames.length - 1) simUI.playing = false;
    renderMap(); renderSim();
  }
  setTimeout(simLoop, 50);                              // 20 snimku/s = realny cas
})();
if (SIM) {
  $("simLayout").innerHTML = Object.keys(SIM.VARIANTS).map((k) => `<option value="${k}">${k}</option>`).join("");
  $("simLayout").onchange = () => { simUI.layout = $("simLayout").value; simUI.result = null; renderSim(); renderMap(); };
  $("simSlots").onchange = () => { simUI.slots = $("simSlots").checked; renderMap(); };
  $("simShow").onchange = () => { simUI.show = $("simShow").checked; renderSim(); renderMap(); };
  $("simBlockOnly").onchange = () => {
    simUI.blockOnly = $("simBlockOnly").checked; simUI.result = null; simUI.lastKeys = null;
    if (simUI.auto) runSim(); else renderSim();
    renderMap();
  };
  $("simAuto").onchange = () => { simUI.auto = $("simAuto").checked; if (simUI.auto) runSim(); };
  $("simNoise").onchange = () => { simUI.noise = $("simNoise").checked; };
  $("simTol").onchange = () => { simUI.tol = +$("simTol").value || 1; renderSim(); renderMap(); };       // jen znovu spocitat body, bez nove simulace
  $("simJoints").onchange = () => { simUI.joints = $("simJoints").checked; renderMap(); };
  $("simSeed").onchange = () => { simUI.seed = Math.max(1, +$("simSeed").value || 1); };
  $("simRun").onclick = runSim;
  $("simPlay").onclick = toggleSimPlay;
  // video boost: rychlost prehravani 1x -> 2x -> 4x -> 8x -> 1x
  $("simSpeed").onclick = () => {
    const S = [1, 2, 4, 8];
    simUI.speed = S[(S.indexOf(simUI.speed) + 1) % S.length];
    renderSim();
  };
  $("simT").oninput = () => { simUI.frame = +$("simT").value; simUI.playing = false; renderMap(); renderSim(); };
  $("simHide").onclick = () => { simUI.show = false; $("simShow").checked = false; saveViewOpts(); renderSim(); renderMap(); };
}

// ================================================================ zalozky
function showTab(name) {
  curTab = name;
  scheduleSave();
  document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
  document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("on", p.id === "pane-" + name));
}
document.querySelectorAll(".tabs button").forEach((b) => b.onclick = () => showTab(b.dataset.tab));

// ================================================================ kalibrace
const CAL_FIELDS = { cPx: "px", cPy: "py", cTh0: "th0", cRotM: "rotM", cR0: "R0", cArmM: "armM", cAMin: "aMin", cAMax: "aMax",
                     cBack: "backlash", cArmBack: "armBack", cAcc: "acc", cOver: "over" };
function renderCalib(full) {
  const C = P.calib, focus = document.activeElement;
  for (const [id, k] of Object.entries(CAL_FIELDS)) if ($(id) !== focus) $(id).value = +(+C[k]).toFixed(3);
  $("cRotDir").checked = C.rotDir < 0;
  $("cArmDir").checked = C.armDir < 0;
  if ($("cSlack") !== focus) $("cSlack").value = String(C.slack0);
  if ($("cArmSlack") !== focus) $("cArmSlack").value = String(C.armSlack0 || 0);
  if (full !== false || !$("cBrick").options.length)
    $("cBrick").innerHTML = BRICKS.map((b) => `<option>${b.name}</option>`).join("");
  $("anchorList").innerHTML = P.anchors.length ? P.anchors.map((a, i) =>
    `<div><span>${a.brick}: rameno ${a.arm === 2 ? "D" : "A"} ${round(a.a)}, hřídel ${round(a.H)}</span><button class="btn small" data-del="${i}" aria-label="Odebrat">Odebrat</button></div>`).join("")
    : `<div class="hint" style="border:0;background:none;padding:0">Zatím nic. Potřeba jsou aspoň 2 body u různých dílků.</div>`;
  $("btnAnchorSel").disabled = sel < 0 || !P.steps[sel] || P.steps[sel].mode === "raw";
  $("btnAnchorRobot").disabled = !robot.connected;
}
for (const [id, k] of Object.entries(CAL_FIELDS)) {
  $(id).addEventListener("change", () => {
    const v = parseFloat(String($(id).value).replace(",", "."));
    if (!Number.isFinite(v) || ((k === "rotM" || k === "armM") && v === 0)) { renderCalib(); return; }
    pushHistory(); P.calib[k] = v; refresh();
  });
}
$("cRotDir").onchange = () => { pushHistory(); P.calib.rotDir = $("cRotDir").checked ? -1 : 1; refresh(); };
$("cArmDir").onchange = () => { pushHistory(); P.calib.armDir = $("cArmDir").checked ? -1 : 1; refresh(); };
$("cSlack").onchange = () => { pushHistory(); P.calib.slack0 = +$("cSlack").value; refresh(); };
$("cArmSlack").onchange = () => { pushHistory(); P.calib.armSlack0 = +$("cArmSlack").value; refresh(); };
$("btnCalibReset").onclick = () => {
  if (!confirm("Vrátit kalibraci na změřené hodnoty?")) return;
  pushHistory(); P.calib = defaultCalib(); refresh(); toast("Kalibrace vrácena na změřené hodnoty");
};
$("anchorList").addEventListener("click", (ev) => {
  const d = ev.target.dataset.del; if (d === undefined) return;
  pushHistory(); P.anchors.splice(+d, 1); refresh();
});
$("btnAnchorSel").onclick = () => {
  if (sel < 0) return;
  const st = compiled.states[sel];
  pushHistory(); P.anchors.push({ brick: $("cBrick").value, H: hub(st), arm: activeArm, a: armEff(st, activeArm) }); refresh();
};
$("btnAnchorRobot").onclick = () => {
  if (!robot.state) return;
  const st = robotState();
  pushHistory(); P.anchors.push({ brick: $("cBrick").value, H: hub(st), arm: activeArm, a: armEff(st, activeArm) }); refresh();
};

/**
 * najde kalibraci, ktera nejlip posadi kotvy na jejich dilky.
 * Kotva = {brick, H (hridel v motorovych stupnich), a (stupne ramene), arm}.
 * Hleda smer pri rotoru 0, smer rotoru, R0, smer ramene (+ prevod ramene, + stred); bocni posun drzi.
 */
function fitCalibration(fitPivot, fitArm) {
  const A = P.anchors.map((a) => ({ ...a, b: BRICKS.find((x) => x.name === a.brick) })).filter((a) => a.b && Number.isFinite(a.H));
  if (A.length < 2) return null;
  const C = P.calib, s0 = sigma0();
  const aSpread = Math.max(...A.map((a) => a.a)) - Math.min(...A.map((a) => a.a));
  const regress = fitArm && aSpread > 100;
  let best = null;
  const tryPivot = (pxv, pyv) => {
    // geometrie kazde kotvy vuci zkusmemu stredu: rho (bez posunu) a smer ramene 1
    const G = A.map((a) => {
      let dx = a.b.x - pxv, dy = a.b.y - pyv;
      if (a.arm === 2) { dx = -dx; dy = -dy; }
      const d = Math.hypot(dx, dy), rho = Math.sqrt(Math.max(d * d - TOOL_OFF * TOOL_OFF, 0.01));
      return { rho, h: deg(Math.atan2(dx, -dy)) - deg(Math.atan2(TOOL_OFF, rho)) };
    });
    let armOpts;
    if (regress) {
      const n = A.length, ma = A.reduce((t, a) => t + a.a, 0) / n, mr = G.reduce((t, g) => t + g.rho, 0) / n;
      let sxy = 0, sxx = 0;
      A.forEach((a, i) => { sxy += (a.a - ma) * (G[i].rho - mr); sxx += (a.a - ma) ** 2; });
      const k = sxy / sxx;
      if (!Number.isFinite(k) || Math.abs(k) < 1e-6) return;
      armOpts = [{ ad: Math.sign(k), armM: 1 / Math.abs(k), R0: mr - k * ma }];
    } else {
      armOpts = [1, -1].map((ad) => ({ ad, armM: C.armM, R0: A.reduce((t, a, i) => t + G[i].rho - ad * a.a / C.armM, 0) / A.length }));
    }
    for (const rd of [1, -1]) for (const o of armOpts) {
      let sx = 0, sy = 0;
      A.forEach((a, i) => { const phi = G[i].h - rd * (a.H - s0) * 360 / C.rotM; sx += Math.cos(rad(phi)); sy += Math.sin(rad(phi)); });
      const th0 = deg(Math.atan2(sy, sx));
      let err = 0;
      for (const a of A) {
        const hArm = th0 + rd * (a.H - s0) * 360 / C.rotM + (a.arm === 2 ? 180 : 0), rho = o.R0 + o.ad * a.a / o.armM;
        const t = rad(hArm);
        const x = pxv + rho * Math.sin(t) + TOOL_OFF * Math.cos(t), y = pyv - rho * Math.cos(t) + TOOL_OFF * Math.sin(t);
        err += (x - a.b.x) ** 2 + (y - a.b.y) ** 2;
      }
      if (!best || err < best.err) best = { err, th0, R0: o.R0, rotDir: rd, armDir: o.ad, armM: o.armM, px: pxv, py: pyv };
    }
  };
  if (fitPivot && A.length >= 3) {
    for (let dx = -8; dx <= 8; dx += 0.5) for (let dy = -8; dy <= 8; dy += 0.5) tryPivot(C.px + dx, C.py + dy);
  } else tryPivot(C.px, C.py);
  if (!best) return null;
  best.rms = Math.sqrt(best.err / A.length);
  best.armFitted = regress;
  best.armSkipped = fitArm && !regress;
  return best;
}
$("btnFitCalib").onclick = () => {
  const r = fitCalibration($("cFitPivot").checked, $("cFitArm").checked);
  if (!r) { toast("Přiřaď aspoň 2 body ke dvěma různým dílkům", true); return; }
  pushHistory();
  Object.assign(P.calib, { th0: +(((r.th0 % 360) + 360) % 360).toFixed(2), R0: +r.R0.toFixed(2), rotDir: r.rotDir,
                           armDir: r.armDir, armM: +r.armM.toFixed(3), px: +r.px.toFixed(2), py: +r.py.toFixed(2) });
  refresh();
  $("fitResult").textContent = `Hotovo. Body sedí na dílky s průměrnou odchylkou ${fmt(r.rms)} cm.`
    + (r.armSkipped ? " Převod ramene jsem nechal, body mají skoro stejné rameno." : "")
    + (r.rms > 4 ? " To je dost, zkontroluj, jestli jsou body přiřazené ke správným dílkům." : "");
};

// podklad hriste
$("bgFile").onchange = () => {
  const f = $("bgFile").files[0]; if (!f) return;
  const rd = new FileReader();
  rd.onload = () => { bgImage = rd.result; try { localStorage.setItem("spinner-bg", bgImage); } catch (e) { toast("Obrázek je moc velký na uložení, po obnovení stránky zmizí", true); } renderMap(); };
  rd.readAsDataURL(f);
};
$("btnBgClear").onclick = () => { bgImage = null; localStorage.removeItem("spinner-bg"); renderMap(); };
$("bgOpacity").oninput = () => { bgOpacity = +$("bgOpacity").value; localStorage.setItem("spinner-bg-op", bgOpacity); renderMap(); };

// ================================================================ import / export
function renderExport() {
  const { warn } = exportKind === "blocks" ? exportBlocks() : exportEntries();
  document.querySelectorAll("#exKind button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.kind === exportKind));
  $("exFormat").hidden = exportKind === "blocks";
  $("exPreview").value = exportText($("exVar").value || "Move_log");
  $("exWarn").hidden = !warn.length; $("exWarn").textContent = warn.join(". ");
  document.querySelectorAll("#exFormat button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.fmt === exportFormat));
}
document.querySelectorAll("#exFormat button").forEach((b) => b.onclick = () => { exportFormat = b.dataset.fmt; P.export.format = exportFormat; renderExport(); });
$("exVar").oninput = () => { if (exportKind === "flat") P.export.var = $("exVar").value; renderExport(); };
$("exFile").oninput = () => { if (exportKind === "flat") P.export.file = $("exFile").value; };
$("btnCopy").onclick = async () => {
  try { await navigator.clipboard.writeText($("exPreview").value); toast("Log zkopírovaný"); }
  catch (e) { $("exPreview").select(); toast("Označeno, zkopíruj Ctrl+C"); }
};
document.querySelectorAll("#exKind button").forEach((b) => b.onclick = () => {
  exportKind = b.dataset.kind;
  $("exFile").value = mapFile(exportKind);
  $("exVar").value = exportKind === "blocks" ? "BLOCKS" : (P.export.var || "Move_log");
  renderExport();
});
$("btnExport").onclick = async () => {
  const body = exportKind === "blocks"
    ? { file: $("exFile").value, var: $("exVar").value, blocks: exportBlocks().blocks, calib: exportCalib() }
    : { file: $("exFile").value, var: $("exVar").value, entries: exportEntries().entries, calib: exportCalib() };
  const r = await api("/api/export", body);
  if (r.ok) toast(`Uloženo do ${r.file} jako ${$("exVar").value}` + (r.backup ? `. Záloha: ${r.backup}` : ""));
  else toast("Neuloženo: " + r.error, true);
  loadLogList();
};

// ================================================================ mapa A-D
/** soubor logu pro aktualni mapu: MAPA_C_log.py (trasa) / MAPA_C_blocks.py (bloky) */
function mapFile(kind) { return `MAPA_${P.map || "A"}_${kind === "blocks" ? "blocks" : "log"}.py`; }
function applyMap() {
  P.map = P.map || "A";
  $("mapSel").value = P.map;
  if (SIM && SIM.VARIANTS[P.map]) {
    simUI.layout = P.map; $("simLayout").value = P.map; simUI.result = null;
    renderSim(); renderMap();
  }
  P.export.file = mapFile("flat");
  $("exFile").value = mapFile(exportKind);
  renderExport();
  const opts = [...$("ioFile").options].map((o) => o.value);
  if (opts.includes(mapFile("flat"))) { $("ioFile").value = mapFile("flat"); loadLogList(); }
}
/** stejny obsah projektu bez toho, co je vybrane (porovnani lokalni a diskove verze) */
const projCore = (o) => { const c = { ...o }; delete c.ui; return JSON.stringify(c, (k, v) => (k === "id" ? undefined : v)); };
/**
 * Otevre mapu: 1. projekt z planner/maps/MAPA_X.json, 2. verze z prohlizece (a stary jediny projekt),
 * 3. soubory MAPA_X_blocks.py / MAPA_X_log.py v repu, 4. prazdna mapa s kalibraci z predchozi.
 * opts: carry {calib, start, anchors} pro novou mapu, legacy = stary jediny projekt z prohlizece.
 */
async function openMap(map, opts = {}) {
  loadingMap = true;
  let fromFiles = false, o = null, notes = [];
  try {
    let local = null;
    try { local = JSON.parse(LS("spinner-map-" + map)); } catch (e) { /* nic */ }
    if (!local && opts.legacy && (opts.legacy.map || "A") === map) local = opts.legacy;
    let disk = null; mapRev = "";
    if (SERVER) { const r = await api("/api/map?map=" + map); if (r.ok && r.project) { disk = r.project; mapRev = r.rev; } }
    if (disk) {
      o = disk;
      if (local && local.ui) o.ui = local.ui;             // vyber a otevrene veci jsou jen z tohoto prohlizece
      // v prohlizeci je jina verze, kterou disk jeste nevidel: nesmi se ztratit, jde do zaloh
      if (local && !opts.fromDisk && LS("spinner-synced-" + map) !== mapRev && projCore(local) !== projCore(disk)) {
        await api("/api/map", { map, project: local, backup_only: true, tag: ".prohlizec" });
        notes.push("Verze mapy " + map + " z prohlížeče se lišila od souboru, je v planner/backups/maps");
      }
    } else if (local) { o = local; fromFiles = true; }
    if (o) { o = JSON.parse(JSON.stringify(o)); o.map = map; loadProject(o); }
    else {
      const fresh = defaultProject(); fresh.map = map;
      if (opts.carry) {      // hardware je stejny: kalibrace a start jako vychozi, dal je mapa samostatna
        fresh.calib = JSON.parse(JSON.stringify(opts.carry.calib)); fresh.start = { ...opts.carry.start };
        fresh.anchors = JSON.parse(JSON.stringify(opts.carry.anchors || []));
      }
      loadProject(fresh);
      fromFiles = true;
      if (SERVER && await importMapFiles(map)) notes.push("Načteno z MAPA_" + map + "_blocks.py / _log.py");
    }
    P.map = map;
    undoStack = []; redoStack = [];
  } finally { loadingMap = false; }
  applyMap();
  $("mapSel").value = map;
  try { localStorage.setItem("spinner-ui", JSON.stringify({ map })); } catch (e) { /* nic */ }
  if (fromFiles) await saveMapNow(); else if (SERVER) { try { localStorage.setItem("spinner-synced-" + map, mapRev); } catch (e) { /* nic */ } persistLocal(); }
  setSaveInd(SERVER ? "mapa " + map : "mapa " + map + " (bez serveru)");
  if (notes.length) toast(notes.join(". "));
}
/** prazdna mapa, ale v repu uz jsou jeji soubory (trasy od kamarada): nacist je */
async function importMapFiles(map) {
  for (const [file, blocks] of [[`MAPA_${map}_blocks.py`, true], [`MAPA_${map}_log.py`, false]]) {
    if (!REPO_FILES.includes(file)) continue;
    const r = await api("/api/logs?file=" + file);
    if (!r.ok || !r.logs) continue;
    const names = Object.keys(r.logs);
    const name = blocks ? names.find((n) => isBlocksLog(r.logs[n])) : names.find((n) => !isBlocksLog(r.logs[n]) && r.logs[n].length);
    if (!name) continue;
    if (blocks) importBlocks(r.logs[name], (r.calibs || {})[name]);
    else { const mode = importMode; importMode = "replace"; doImport(r.logs[name], "replace", (r.calibs || {})[name]); importMode = mode; }
    return true;
  }
  return false;
}
/** zkopiruje (nebo presune) celou aktualni mapu do jine a prepne na ni */
async function copyMapTo(to, move) {
  const from = P.map;
  await saveMapNow({ backup: true });
  const proj = JSON.parse(serializeProject()); proj.map = to;
  if (SERVER) {
    const t = await api("/api/map?map=" + to);
    if (t.project) await api("/api/map", { map: to, project: t.project, backup_only: true, tag: ".pred-kopii" });
    const r = await api("/api/map", { map: to, project: proj, base: t.rev || "", force: true, backup: true });
    if (!r.ok) { toast("Kopírování se nepovedlo: " + r.error, true); return; }
    try { localStorage.setItem("spinner-synced-" + to, r.rev); } catch (e) { /* nic */ }
  }
  try { localStorage.setItem("spinner-map-" + to, JSON.stringify(proj)); } catch (e) { /* nic */ }
  if (move) {                                          // zdroj se vyprazdni: smazat soubor i kopii v prohlizeci
    if (SERVER) await api("/api/map", { map: from, delete: true });
    try { localStorage.removeItem("spinner-map-" + from); localStorage.removeItem("spinner-synced-" + from); } catch (e) { /* nic */ }
  }
  await openMap(to, {});
  toast(move ? `Trasa přesunuta z mapy ${from} do ${to}, mapa ${from} je prázdná` : `Trasa zkopírována z mapy ${from} do ${to}`);
}
$("btnMapCopy").onclick = () => {
  $("copyTo").innerHTML = "ABCD".split("").filter((m) => m !== P.map).map((m) => `<option>${m}</option>`).join("");
  $("copyMove").checked = false;
  $("copyDlg").showModal();
};
$("copyCancel").onclick = () => $("copyDlg").close();
$("copyGo").onclick = async () => {
  const to = $("copyTo").value, move = $("copyMove").checked;
  $("copyDlg").close();
  if (!confirm(`${move ? "Přesunout" : "Zkopírovat"} celou mapu ${P.map} do mapy ${to}? Obsah mapy ${to} se přepíše.`)) return;
  await copyMapTo(to, move);
};
$("mapSel").onchange = async () => {
  const to = $("mapSel").value;
  if (!P || to === P.map) return;
  const from = P.map;
  await saveMapNow({ backup: true });                 // rozdelana mapa se ulozi (a zalohuje), pak se prepne
  if (P.map !== from) { $("mapSel").value = P.map; return; }
  await openMap(to, { carry: { calib: P.calib, start: P.start, anchors: P.anchors } });
  toast(`Mapa ${to}: vlastní trasa, kalibrace i výběr (planner/maps/MAPA_${to}.json)`);
};

let logCache = {}, calibCache = {};
async function loadLogList() {
  const file = $("ioFile").value || "Main_Log.py";
  const r = await api("/api/logs?file=" + encodeURIComponent(file));
  logCache = r.ok ? r.logs : {};
  calibCache = (r.ok && r.calibs) || {};
  const names = Object.keys(logCache);
  $("ioVar").innerHTML = names.length ? names.map((n) => `<option value="${n}">${n} (${logCache[n].length})</option>`).join("")
    : `<option value="">nic k načtení</option>`;
}
$("ioFile").onchange = () => { $("ioPickName").textContent = ""; loadLogList(); };
$("btnIoPick").onclick = () => $("ioPick").click();
$("ioPick").onchange = async () => {
  const f = $("ioPick").files[0]; if (!f) return;
  $("ioPick").value = "";                       // stejny soubor jde vybrat znovu
  const r = await api("/api/logs_text", { text: await f.text() });
  if (!r.ok) { toast("Soubor " + f.name + " se nedá přečíst: " + r.error, true); return; }
  logCache = r.logs;
  calibCache = r.calibs || {};
  const names = Object.keys(logCache);
  $("ioVar").innerHTML = names.length ? names.map((n) => `<option value="${n}">${n} (${logCache[n].length})</option>`).join("")
    : `<option value="">nic k načtení</option>`;
  $("ioPickName").textContent = "z počítače: " + f.name;
  toast(names.length ? `${f.name}: ${names.length} logů` : `V ${f.name} není žádný log`, !names.length);
};
/** log s bloky z exportu "Bloky pro kostku" (BLOCKS): [{name, pair, start?, std: [...], A, D, AD}] */
const isBlocksLog = (list) => Array.isArray(list) && list.length > 0 &&
  list.every((b) => b && typeof b === "object" && !Array.isArray(b) && Array.isArray(b.std));
/**
 * Nacte BLOCKS zpet do planneru jako bloky: standard = 'std', otoceny A = 'A' (kdyz se lisi).
 * Otoceny D a oba se z nich zase dopocitaji. Konec standardu = navazovaci bod (export do nej vzdy dojede).
 */
function importBlocks(list, calib) {
  pushHistory();
  importWarn = new Set();
  applyCalib(calib);
  const xyState = (xy) => (Array.isArray(xy) && xy.length === 3 && xy.every(Number.isFinite) ? { r: xy[0], a1: xy[1], a2: xy[2] } : null);
  const first = list[0], s0 = first.start && xyState(first.start.std);
  if (s0) P.start = s0;
  let st = startState();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  P.blocks = list.map((b, bi) => {
    const std = importEntries(b.std, st);
    const sA = bi === 0 && b.start ? xyState(b.start.A) : null;
    const startOne = sA && !(s0 && sameState(sA, s0)) ? sA : null;
    const hasOne = Array.isArray(b.A) && b.A.length && !same(b.A, b.std);
    const one = hasOne ? importEntries(b.A, startOne ? { ...st, ...startOne } : st) : [];
    // "oba" vlastni, jen kdyz se lisi od dopocitaneho (A s ramenem D jako A)
    const derivedAD = Array.isArray(b.A) ? b.A.map((e) => (e && Array.isArray(e.xy) && e.xy.length === 3 ? { ...e, xy: [e.xy[0], e.xy[1], e.xy[1]] } : e)) : null;
    const strip = (l) => (l || []).map((e) => (e && e.xy ? [e.t, e.xy] : e));
    const hasBoth = Array.isArray(b.AD) && b.AD.length && !same(strip(b.AD), strip(derivedAD)) && !same(b.AD, b.std);
    const startBoth = startOne ? { ...st, r: startOne.r, a1: startOne.a1, a2: startOne.a1 } : st;
    const both = hasBoth ? importEntries(b.AD, startBoth) : [];
    const pair = Array.isArray(b.pair) && b.pair.length === 2 ? [...b.pair] : null;
    const last = std.length ? std[std.length - 1] : st;
    const junction = pair && round(last.a1) === round(last.a2) ? { r: round(last.r), a1: round(last.a1), a2: round(last.a2) } : null;
    if (pair && !junction) importWarn.add((b.name || "blok " + (bi + 1)) + ": konec má rozdílné A a D, navazovací bod nenastaven");
    st = { ...st, r: last.r, a1: last.a1, a2: last.a2 };
    return newBlock({ name: b.name || "Blok " + (bi + 1), pair, variants: { std, one, both }, junction,
                      mono: pair && (b.mono === 0 || b.mono === 1) ? b.mono : null,
                      jPin: junction ? { pending: true, arm: 1 } : null, startOne });
  });
  edit.b = 0; edit.v = "std"; sel = -1; viewSet.clear();
  bindSteps();
  refresh(true); renderCalib(true);
  fitView(); renderMap();
  toast(`Načteno ${P.blocks.length} bloků` + (importWarn.size ? ". Pozor: " + [...importWarn].join("; ") : ""));
}
function doImport(entries, mode, calib) {
  if (!entries || !entries.length) { toast("Log je prázdný", true); return; }
  if (isBlocksLog(entries)) {
    if (mode !== "replace") { toast("Bloky jde jen načíst místo trasy (Nahradit), ne přidat", true); return; }
    if (!confirm("Načíst " + entries.length + " bloků? Nahradí všechny bloky v planneru.")) return;
    importBlocks(entries, calib); return;
  }
  pushHistory();
  importMode = mode;
  // kalibrace + start ulozene s logem: jen pri nahrazeni trasy v prvnim bloku
  const calibLoaded = mode === "replace" && edit.b === 0 && applyCalib(calib);
  if (calibLoaded) compiled = compile();         // importEntries vychazi z noveho startu
  const steps = importEntries(entries);
  if (mode === "replace") { P.steps.splice(0, P.steps.length, ...steps); sel = -1; } else { P.steps.push(...steps); }
  refresh(true);
  fitView(); renderMap();
  const raw = steps.filter((s) => s.mode === "raw").length;
  toast(`Načteno ${steps.length} příkazů` + (calibLoaded ? " i s kalibrací a startem" : "") + (raw ? `, ${raw} neumím zobrazit (projdou beze změny)` : "")
        + (importWarn.size ? ". Pozor: " + [...importWarn].join("; ") : ""));
}
$("btnImportReplace").onclick = () => doImport(logCache[$("ioVar").value], "replace", calibCache[$("ioVar").value]);
$("btnImportAppend").onclick = () => doImport(logCache[$("ioVar").value], "append");
$("btnImportPaste").onclick = async () => {
  const r = await api("/api/parse", { text: $("ioPaste").value });
  if (!r.ok) { toast("Text se nedá přečíst: " + r.error, true); return; }
  doImport(r.entries, "replace");
};

// ================================================================ projekty
async function saveProject() {
  P.name = $("projName").value.trim() || "trasa";
  const r = await api("/api/project", { name: P.name, project: JSON.parse(serializeProject()) });
  toast(r.ok ? `Projekt uložen do planner/projects/${P.name}.json` : "Neuloženo: " + r.error, !r.ok);
}
function loadProject(o) {
  P = Object.assign(defaultProject(), o);
  P.calib = Object.assign(defaultCalib(), o.calib || {});
  delete P.calib.off;                      // posun packy je vzdy z DominoSim.TOOL, starou hodnotu z projektu nepouzivat
  const mkSteps = (arr) => (arr || []).map((s) => { const c = { ...s }; delete c.id; return newStep(c); });
  if (o.blocks && o.blocks.length) {
    P.blocks = o.blocks.map((b) => { const c = { ...b }; delete c.id;
      return newBlock({ ...c, variants: { std: mkSteps(b.variants && b.variants.std), one: mkSteps(b.variants && b.variants.one),
                                          both: mkSteps(b.variants && b.variants.both) } }); });
  } else {
    P.blocks = [newBlock({ name: "Blok 1", variants: { std: mkSteps(o.steps), one: [], both: [] } })];   // stary projekt bez bloku
  }
  delete P.steps;
  if (!o.jauto) migrateJunctions();                      // starsi projekt: navazovaci bod byl zvlast
  const ui = P.ui || {}; delete P.ui;      // co bylo vybrane / otevrene, kdyz se projekt ukladal
  edit.b = Number.isInteger(ui.b) && P.blocks[ui.b] ? ui.b : 0;
  { const B0 = P.blocks[edit.b]; edit.v = B0.pair ? keyBase(B0.preview || "std") : "std"; }   // upravuje se to, co jede
  bindSteps();
  exportFormat = (P.export && P.export.format) || "dict";
  exportKind = ui.exportKind === "blocks" ? "blocks" : "flat";
  $("projName").value = P.name;
  $("exVar").value = exportKind === "blocks" ? "BLOCKS" : (P.export.var || "Move_log");
  undoStack = []; redoStack = [];
  sel = Number.isInteger(ui.sel) && ui.sel < P.steps.length ? ui.sel : -1;
  viewSet = new Set((ui.view || []).filter((i) => Number.isInteger(i) && i >= 0 && i < P.blocks.length));
  activeArm = ui.arm === 2 ? 2 : 1;
  $("armA").setAttribute("aria-pressed", activeArm === 1); $("armD").setAttribute("aria-pressed", activeArm === 2);
  if (activeArm === 2) $("optArm2").checked = true;
  trimMode = !!ui.trim; $("toolTrim").setAttribute("aria-pressed", trimMode);
  view = ui.vb && [ui.vb.x, ui.vb.y, ui.vb.w, ui.vb.h].every(Number.isFinite) && ui.vb.w > 0 ? { ...ui.vb } : null;
  setTool("select");
  showTab(["point", "block", "calib", "io", "sim", "live"].includes(ui.tab) ? ui.tab : "point");
  refresh(true); renderCalib(true);
  applyMap();
}
$("btnSave").onclick = saveProject;
$("btnOpen").onclick = async () => {
  const r = await api("/api/projects");
  const list = $("openList");
  if (!r.ok) list.innerHTML = `<div class="note warn">${esc(r.error)}</div>`;
  else if (!r.projects.length) list.innerHTML = `<div class="hint">Zatím žádný uložený projekt.</div>`;
  else list.innerHTML = r.projects.map((n) => `<button class="btn" data-open="${esc(n)}" style="text-align:left">${esc(n)}</button>`).join("");
  $("openDlg").showModal();
};
$("openList").addEventListener("click", async (ev) => {
  const n = ev.target.dataset.open; if (!n) return;
  const r = await api("/api/project?name=" + encodeURIComponent(n));
  if (r.ok) { loadProject(r.project); $("openDlg").close(); toast("Otevřeno: " + n); }
  else toast(r.error, true);
});
$("openClose").onclick = () => $("openDlg").close();
$("projName").onchange = () => { P.name = $("projName").value; };

// ================================================================ robot naziva
function setRobotUI() {
  $("btnConnect").disabled = robot.connected;
  $("btnDisconnect").disabled = !robot.connected;
  document.querySelectorAll("[data-jog]").forEach((b) => (b.disabled = !robot.connected));
  ["btnZero", "btnHome", "btnPlaySel", "btnPlayBlock", "btnPlayAll", "btnStop"].forEach((id) => ($(id).disabled = !robot.connected));
  renderTop(); syncInspector(); renderCalib(false);
}
async function connect() {
  const typed = $("lHost").value.trim();
  $("liveNote").textContent = typed ? "Připojuji se k " + typed + "…" : "Hledám kostku…";
  $("btnConnect").disabled = true;
  const r = await api("/api/robot/connect", { host: typed });
  if (!r.ok) {
    $("btnConnect").disabled = false;
    $("liveNote").textContent = "Nepřipojeno: " + r.error;
    return;
  }
  robot.connected = true;
  localStorage.setItem("spinner-host", typed);
  $("liveNote").textContent = "Připojeno" + (r.found ? " (kostka nalezena na " + r.host + ")" : "") + ". Rameno robota je v mapě vidět purpurově.";
  robot.timer = setInterval(poll, 250);
  setRobotUI();
}
async function disconnect() {
  robot.abort = true;
  clearInterval(robot.timer);
  await api("/api/robot/disconnect", {});
  robot.connected = false; robot.state = null; robot.s = null; robot.playing = false;
  $("liveNote").textContent = "Odpojeno.";
  setRobotUI(); renderMap();
}
let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  const r = await api("/api/robot/state");
  polling = false;
  if (!r.ok) { lostRobot(r.error); return; }
  setRobotState(r);
  renderMap();
}
/** novy stav z kostky; dopocita vuli rotoru podle toho, kam se motor hnul */
function setRobotState(r) {
  if (robot.s === null || !robot.state) { robot.s = sigma0(); robot.s1 = robot.s2 = armSigma0(); }
  else {
    robot.s = slackAfter(robot.s, r.r - robot.state.r);
    robot.s1 = armSlackAfter(robot.s1, r.a1 - robot.state.a1);
    robot.s2 = armSlackAfter(robot.s2, r.a2 - robot.state.a2);
  }
  robot.state = r;
  $("lR").textContent = r.r; $("lA1").textContent = r.a1; $("lA2").textContent = r.a2;
}
function robotState() {
  return { r: robot.state.r, a1: robot.state.a1, a2: robot.state.a2, s: robot.s ?? sigma0(),
           s1: robot.s1 ?? armSigma0(), s2: robot.s2 ?? armSigma0() };
}
function lostRobot(err) {
  if (!robot.connected) return;
  clearInterval(robot.timer);
  robot.connected = false; robot.state = null; robot.abort = true; robot.playing = false;
  $("liveNote").textContent = "Spojení s robotem spadlo: " + err;
  toast("Spojení s robotem spadlo", true);
  setRobotUI(); renderMap();
}
async function sendMove(to, V) {
  const r = await api("/api/robot/cmd", { op: "move", r: to.r, a1: to.a1, a2: to.a2, v: V });
  if (!r.ok) lostRobot(r.error);
  return r.ok;
}
async function stopRobot() {
  robot.abort = true;
  // ceka-li prehravani na Enter, pustit ho dal, at uvidi abort a skonci (jinak by viselo navzdy)
  if (robot.waitEnter) { const f = robot.waitEnter; robot.waitEnter = null; f(); }
  if (robot.connected) await api("/api/robot/cmd", { op: "stop" });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitDone() {
  await sleep(120);
  for (;;) {
    if (robot.abort || !robot.connected) return false;
    const r = await api("/api/robot/cmd", { op: "state" });
    if (!r.ok) { lostRobot(r.error); return false; }
    setRobotState(r);
    if (r.done) return true;
    await sleep(80);
  }
}
/** provede seznam prikazu na robotovi jeden po druhem (jako manual_drive pri prehravani) */
let runDone = Promise.resolve();         // konec prave bezici jizdy (Domu na nej pocka)
function runCmds(cmds) {
  if (!robot.connected) { toast("Robot není připojený", true); return runDone; }
  if (robot.playing !== false) { toast("Robot už jede, nejdřív STOP", true); return runDone; }
  runDone = runCmdsInner(cmds).catch((e) => toast("Jízda spadla: " + e.message, true))
    .finally(() => { robot.playing = false; robot.playBlock = null; robot.waitEnter = null; refresh(); });
  return runDone;
}
async function runCmdsInner(cmds) {
  robot.abort = false;
  robot.playing = -1;                      // hned obsazeno, at se dve jizdy nepotkaji
  for (const c of cmds) {
    if (robot.abort) break;
    if (c.raw) { toast(`Příkaz ${pyRepr(c.entry)} přeskočen`); continue; }
    const blk = c.block ?? edit.b, st = c.junction ? -1 : (c.step ?? -1);
    if (robot.playing !== st || robot.playBlock !== blk) {
      robot.playing = st; robot.playBlock = blk;
      if (blk === edit.b && st >= 0 && (c.block === undefined || compiled.route.blocks[blk].base === edit.v)) sel = st;
      refresh(true);
    }
    // D = plynuly 2D: rychlosti dopocitat od skutecne polohy robota (jako _2D v main.py)
    const cV = robot.maxSpeed ? [CONST.v.max[0], CONST.v.max[1], CONST.v.max[1]] : c.V;   // cervene tlacitko: vse na max
    const V = c.t === "D" && robot.state ? syncV(robot.state, c.to, cV) : cV;
    if (!(await sendMove(c.to, V))) return false;
    if (!(await waitDone())) return false;
    await sleep(P.calib.over);
    const nx = cmds[cmds.indexOf(c) + 1];
    const last = !nx || nx.step !== c.step || nx.block !== c.block;
    const blockEnd = nx && (nx.block ?? edit.b) !== (c.block ?? edit.b);
    const mode = $("lMode").value;
    const reached = mode === "until" && blockEnd && (c.block ?? edit.b) + 1 >= (+$("lUntil").value || 1);
    if (nx && ((mode === "step" && last) || ((mode === "block" || reached) && blockEnd))) {
      if (reached) {
        $("lMode").value = "step";             // cil dosazen: pri dalsim pokracovani se zeptat znovu
        $("lUntil").style.display = "none";
        $("lUntil").value = (c.block ?? edit.b) + 2;
        toast(`Blok ${(c.block ?? edit.b) + 1} hotov. Zvol režim jízdy a Enter = pokračovat, Esc = stop`);
      } else toast(mode === "block" ? "Blok hotov. Enter = další blok, Esc = stop" : "Hotovo. Enter = další krok, Esc = stop");
      await new Promise((res) => (robot.waitEnter = res));
      if (robot.abort) break;
    }
  }
  return !robot.abort;
}
function goHere() {
  if (sel < 0 || !robot.connected) return;
  runCmds(compiled.perStep[sel].cmds);
}
let followTimer = null;
function liveFollow() {
  if (!robot.connected || !$("lFollow").checked || sel < 0 || robot.playing !== false) return;
  clearTimeout(followTimer);
  followTimer = setTimeout(() => {
    const st = compiled.states[sel], n = $("lSpeed").value;
    const V = [CONST.v[n][0], CONST.v[n][1], CONST.v[n][1]];
    sendMove(st, V);
  }, 120);
}
$("btnMaxSpeed").onclick = () => {
  robot.maxSpeed = !robot.maxSpeed;
  $("btnMaxSpeed").textContent = robot.maxSpeed ? "MAX rychlost: ZAPNUTO" : "Vše na max rychlost";
  $("btnMaxSpeed").classList.toggle("on", robot.maxSpeed);
  if (robot.maxSpeed) toast("Testovací jízda poběží na maximální rychlost (platí od dalšího příkazu)", true);
};
$("lMode").onchange = () => { $("lUntil").style.display = $("lMode").value === "until" ? "" : "none"; };
$("btnConnect").onclick = connect;
$("btnDisconnect").onclick = disconnect;
$("btnStop").onclick = stopRobot;
$("btnHome").onclick = async () => {
  // domu = vsechny motory na 0 jednim plynulym D pohybem (STOP / Esc ho zastavi)
  if (!robot.connected) { toast("Robot není připojený", true); return; }
  if (robot.playing !== false) { await stopRobot(); await runDone; }     // bezici jizdu nejdriv ukoncit
  const n = $("lSpeed").value;
  toast("Robot jede domů (0, 0, 0)");
  const ok = await runCmds([{ t: "D", to: { r: 0, a1: 0, a2: 0 }, V: [CONST.v[n][0], CONST.v[n][1], CONST.v[n][1]] }]);
  if (ok) toast("Robot je doma (0, 0, 0)");
};
$("btnPlaySel").onclick = () => {
  if (sel < 0) return;
  // vybrany blok od vybraneho bodu (upravovana varianta) + dojezd + zbytek trasy
  const mine = compiled.editRes.cmds.filter((c) => c.junction || (c.step ?? -1) >= sel).map((c) => ({ ...c, block: edit.b }));
  runCmds([...mine, ...compiled.route.cmds.filter((c) => c.block > edit.b)]);
};
$("btnPlayAll").onclick = () => runCmds(compiled.route.cmds);
$("btnPlayBlock").onclick = () => runCmds(compiled.editRes.cmds.map((c) => ({ ...c, block: edit.b })));
$("btnZero").onclick = async () => {
  const st = compiled.route.blocks[0] ? compiled.route.blocks[0].start : startState();
  const shifted = !sameState(st, P.start);
  const msg = shifted
    ? `Robot stojí ve startu pro „${VARIANT_NAME[compiled.route.blocks[0].key]}“ (posunutý start)? Motory se nastaví na rotor ${round(st.r)}, A ${round(st.a1)}, D ${round(st.a2)}.`
    : "Robot stojí přesně ve standardní startovní poloze? Všechny motory se nastaví na 0.";
  if (!confirm(msg)) return;
  const r = await api("/api/robot/cmd", { op: "set_angles", r: round(st.r), a1: round(st.a1), a2: round(st.a2) });
  if (r.ok) { robot.state = null; robot.s = sigma0(); setRobotState(r); }
  toast(r.ok ? (shifted ? "Motory nastavené na posunutý start" : "Motory vynulované") : r.error, !r.ok);
};
document.querySelectorAll("[data-jog]").forEach((b) => {
  const go = (on) => {
    if (!robot.connected) return;
    const n = $("lSpeed").value, i = b.dataset.jog === "r" ? 0 : 1;
    api("/api/robot/cmd", on ? { op: "jog", m: b.dataset.jog, speed: CONST.v[n][i] * +b.dataset.dir } : { op: "stop" });
  };
  b.addEventListener("pointerdown", () => go(true));
  b.addEventListener("pointerup", () => go(false));
  b.addEventListener("pointerleave", (e) => { if (e.buttons) go(false); });
});

// ================================================================ zpravy
let toastTimer = null;
function toast(msg, err) {
  const t = $("toast");
  t.textContent = msg; t.classList.toggle("err", !!err); t.classList.add("on");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("on"), err ? 6000 : 3500);
}

// ================================================================ start
async function init() {
  const cfg = await api("/api/config");
  SERVER = !!cfg.ok;
  if (cfg.ok) {
    CONST = cfg.constants;
    REPO_FILES = cfg.logfiles || [];
    $("ioFile").innerHTML = (cfg.logfiles.length ? cfg.logfiles : ["Main_Log.py"]).map((f) => `<option>${f}</option>`).join("");
    if (cfg.logfiles.includes("Main_Log.py")) $("ioFile").value = "Main_Log.py";
  }
  fillSpeedSelect($("lSpeed"), CONST.v.quick ? "quick" : speedNames()[0]);
  let saved = null, ui = null;                 // saved = stary jediny projekt z prohlizece (pred mapami)
  try { saved = JSON.parse(localStorage.getItem("spinner-planner-3")); } catch (e) { /* nic */ }
  try { ui = JSON.parse(localStorage.getItem("spinner-ui")); } catch (e) { /* nic */ }
  bgImage = localStorage.getItem("spinner-bg");
  bgOpacity = +(localStorage.getItem("spinner-bg-op") || 0.6); $("bgOpacity").value = bgOpacity;
  $("lHost").value = localStorage.getItem("spinner-host") || "";
  P = defaultProject();
  restoreViewOpts();
  const map = (ui && /^[A-D]$/.test(ui.map) && ui.map) || (saved && /^[A-D]$/.test(saved.map) && saved.map) || "A";
  await openMap(map, { legacy: saved });
  if (saved) {                                   // stary jediny projekt: kdyz se nepouzil, schovat k jeho mape
    try {
      const k = "spinner-map-" + (/^[A-D]$/.test(saved.map) ? saved.map : "A");
      if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(saved));
      localStorage.removeItem("spinner-planner-3");
    } catch (e) { /* nic */ }
  }
  setRobotUI();
  if (SERVER) await loadLogList();
  else toast("Server neběží: export, import a robot nepůjdou. Spusť python planner/server.py", true);
}
init();

// ================================================================ velikost podoken (tazeni okraju), pismo se nemeni
(function layoutSplitters() {
  const main = document.querySelector(".main"), blocks = $("blocks"), key = "spinner-layout";
  if (!main || !blocks) return;
  let L = {}; try { L = JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { L = {}; }
  const save = () => { try { localStorage.setItem(key, JSON.stringify(L)); } catch (e) { /* nic */ } };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const apply = () => {
    const W = main.clientWidth;
    if (L.wl) main.style.setProperty("--wl", clamp(L.wl, 160, Math.max(160, W - L.wr - 200 || W / 2)) + "px");
    if (L.wr) main.style.setProperty("--wr", clamp(L.wr, 200, Math.max(200, W - 360)) + "px");
    if (L.hb) { blocks.style.maxHeight = "none"; blocks.style.height = clamp(L.hb, 50, Math.max(50, main.clientHeight - 160)) + "px"; }
  };
  const mk = (cls, title) => { const d = document.createElement("div"); d.className = "split " + cls; d.title = title; return d; };
  const drag = (el, onMove) => {
    el.addEventListener("pointerdown", (ev) => {
      ev.preventDefault(); el.setPointerCapture(ev.pointerId); el.classList.add("on");
      const move = (e) => { onMove(e); apply(); };
      const up = () => { el.classList.remove("on"); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); save(); renderMap(); };
      el.addEventListener("pointermove", move); el.addEventListener("pointerup", up);
    });
    el.addEventListener("dblclick", () => { onMove(null); apply(); save(); renderMap(); });
  };
  const sl = mk("v left", "Tahem změníš šířku levého panelu (dvojklik = původní)");
  const sr = mk("v right", "Tahem změníš šířku pravého panelu (dvojklik = původní)");
  main.appendChild(sl); main.appendChild(sr);
  drag(sl, (e) => { if (!e) { delete L.wl; main.style.removeProperty("--wl"); return; } L.wl = e.clientX - main.getBoundingClientRect().left; });
  drag(sr, (e) => { if (!e) { delete L.wr; main.style.removeProperty("--wr"); return; } L.wr = main.getBoundingClientRect().right - e.clientX; });
  const sh = mk("h", "Tahem změníš výšku seznamu bloků (dvojklik = původní)");
  blocks.after(sh);
  drag(sh, (e) => {
    if (!e) { delete L.hb; blocks.style.height = ""; blocks.style.maxHeight = ""; return; }
    L.hb = e.clientY - blocks.getBoundingClientRect().top;
  });
  // pomocne pozice dnes: vychozi sirky pro posuvniky
  const place = () => {
    const a = document.querySelector(".side.left"), b = document.querySelector(".side.right"), m = main.getBoundingClientRect();
    sl.style.left = (a.getBoundingClientRect().right - m.left - 3) + "px";
    sr.style.left = (b.getBoundingClientRect().left - m.left - 3) + "px";
  };
  const ro = new ResizeObserver(() => { apply(); place(); });
  ro.observe(main); ro.observe(document.querySelector(".side.left")); ro.observe(document.querySelector(".side.right"));
  apply(); place();
})();
