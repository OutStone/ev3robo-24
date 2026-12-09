/*
 * domino_sim.js — 2D fyzika pro Robosoutěž 2026 Domino (robot s rotorem uprostřed a dvěma rameny A a D).
 *
 * Co to umí:
 *   - dílky domina (96 × 32 mm) se třením o podložku, mantinel, středový mustr,
 *   - obě ramena na společném rotoru (stejný úhel), každé s vlastní délkou výsuvu,
 *   - na konci každého ramene packa L na pasivním čepu (pružina, ±45°) s pevným hrotem 80 mm,
 *   - přehrání trasy (seznam bodů [úhel rotoru, výsuv A, výsuv D, doba]) a záznam snímků,
 *   - bodování podle pravidel (řada n×n, kolmé spoje, uzavřený tvar, barvy).
 *
 * Souřadnice: mm, polovina hřiště, počátek = osa rotoru = střed poloviny hřiště, x doprava, y nahoru,
 * úhly ve stupních proti směru hodinových ručiček od +x (stejně jako obrázek zadání: T nahoře, L vlevo).
 * Úhel rotoru = směr ramene A. Rameno D míří vždy o 180° jinam.
 *
 * Funguje v prohlížeči (planck.js načtený jako globální `planck`) i v Node (require('planck') / cesta).
 *
 * Úpravy pro planner v2 (bez nich se modul chová jako originál):
 *  - simulate() bere volitelně opts.tool, které přepíše hodnoty TOOL (boční posun čepu z kalibrace planneru),
 *  - bod trasy může mít 5. prvek 'lin' = přejezd k němu je lineární místo smoothstep. Planner tak
 *    posílá přesný průběh motorů po malých krocích (rozjezd, jízda, brzdění každého motoru zvlášť).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require(process.env.PLANCK_PATH || 'planck'));
  else root.DominoSim = factory(root.planck);
})(typeof self !== 'undefined' ? self : this, function (pl) {
  'use strict';
  const D = Math.PI / 180, K = 0.1;           // K: mm -> jednotky fyziky
  const PIECE = { L: 96, W: 32 };

  // ------------------------------------------------------------------ geometrie (vše v souřadnicích hřiště)
  const FIELD = { halfX: 640, halfY: 860, yellow: { hx: 220, hy: 422, line: 20 } };
  const MUSTER_ROT = 36;                       // mustr je vůči hřišti pootočený o 36°
  // obrys mustru ve vlastních souřadnicích (mm od osy rotoru), viz mustr_stred.pdf
  const MUSTER_POLY_LOCAL = [[96, 192], [96, 96], [160, 96], [160, 0], [96, 0], [96, -96], [0, -96], [0, -192], [-96, -192],
    [-96, -96], [-160, -96], [-160, 0], [-96, 0], [-96, 96], [0, 96], [0, 192]];
  // stejný tvar složený z obdélníků [cx, cy, půl-šířka, půl-výška] (pro fyziku)
  const MUSTER_RECTS_LOCAL = [[-48, -144, 48, 48], [-128, -48, 32, 48], [-48, -48, 48, 48], [48, -48, 48, 48], [-48, 48, 48, 48],
    [48, 48, 48, 48], [128, 48, 32, 48], [48, 144, 48, 48]];
  // 16 cílových míst dílků (střed x, y, úhel konce „front“) v souřadnicích mustru; pořadí = pořadí ve smyčce
  const SLOTS_LOCAL = [[48, 208, 0], [112, 176, -90], [144, 112, 0], [176, 48, -90], [144, -16, 180], [112, -80, -90], [48, -112, 180],
    [16, -176, -90], [-48, -208, 180], [-112, -176, 90], [-144, -112, 180], [-176, -48, 90], [-144, 16, 0], [-112, 80, 90], [-48, 112, 0], [-16, 176, 90]];
  const rot = (x, y, a) => { const c = Math.cos(a * D), s = Math.sin(a * D); return [c * x - s * y, s * x + c * y]; };
  const MUSTER_POLY = MUSTER_POLY_LOCAL.map(([x, y]) => rot(x, y, MUSTER_ROT));
  const MUSTER_RECTS = MUSTER_RECTS_LOCAL.map(([x, y, hw, hh]) => { const [X, Y] = rot(x, y, MUSTER_ROT); return [X, Y, hw, hh, MUSTER_ROT]; });
  const SLOTS = SLOTS_LOCAL.map(([x, y, a]) => { const [X, Y] = rot(x, y, MUSTER_ROT); return [X, Y, a + MUSTER_ROT]; });
  // mantinel poloviny hřiště
  const WALLS = [[0, 880, 700, 20, 0], [0, -880, 700, 20, 0], [660, 0, 20, 900, 0], [-660, 0, 20, 900, 0]];
  // startovní pozice 16 dílků (levá polovina; střed x, y, úhel konce „front“ = konec u středu)
  const START_POS = [[-300, 708, -90], [-100, 708, -90], [100, 708, -90], [300, 708, -90], [-300, -708, 90], [-100, -708, 90], [100, -708, 90], [300, -708, 90],
    [-498, 420, 0], [-498, 140, 0], [-498, -140, 0], [-498, -420, 0], [498, 420, 180], [498, 140, 180], [498, -140, 180], [498, -420, 180]];
  // barvy [front, back] pro varianty rozložení (levá polovina hřiště, přečteno ze zadání)
  const VARIANTS = {"A": [["R", "B"], ["G", "R"], ["Y", "G"], ["Y", "Y"], ["B", "R"], ["R", "R"], ["R", "Y"], ["Y", "B"], ["B", "G"], ["G", "G"], ["G", "B"], ["B", "B"], ["G", "Y"], ["R", "G"], ["Y", "R"], ["B", "Y"]], "B": [["R", "B"], ["G", "B"], ["Y", "B"], ["B", "B"], ["B", "R"], ["Y", "R"], ["G", "R"], ["R", "R"], ["B", "Y"], ["Y", "Y"], ["G", "Y"], ["R", "Y"], ["R", "G"], ["G", "G"], ["Y", "G"], ["B", "G"]], "C": [["B", "Y"], ["Y", "Y"], ["Y", "B"], ["G", "B"], ["R", "G"], ["G", "G"], ["G", "R"], ["R", "R"], ["B", "B"], ["R", "B"], ["R", "Y"], ["R", "Y"], ["G", "Y"], ["G", "Y"], ["G", "B"], ["R", "B"]], "D": [["B", "B"], ["B", "Y"], ["B", "Y"], ["Y", "Y"], ["G", "G"], ["G", "R"], ["G", "R"], ["R", "R"], ["R", "B"], ["R", "B"], ["R", "Y"], ["R", "Y"], ["G", "Y"], ["G", "Y"], ["G", "B"], ["G", "B"]]};
  // které dílky jdou do kterých slotů (index dílku podle START_POS) a jak otočené barvy má slot mít [front, back]
  const PLANS = {"A": {"piece": [0, 1, 2, 3, 12, 13, 14, 15, 7, 6, 5, 4, 11, 10, 9, 8], "need": [["R", "B"], ["G", "R"], ["Y", "G"], ["Y", "Y"], ["G", "Y"], ["R", "G"], ["Y", "R"], ["B", "Y"], ["Y", "B"], ["R", "Y"], ["R", "R"], ["B", "R"], ["B", "B"], ["G", "B"], ["G", "G"], ["B", "G"]], "note": "plan pro A: oba ramena zrcadlově, ověřeno v simulaci (352)"}, "B": {"piece": [3, 1, 13, 12, 7, 5, 14, 15, 4, 6, 10, 11, 0, 2, 9, 8], "need": [["B", "B"], ["G", "B"], ["G", "G"], ["R", "G"], ["R", "R"], ["Y", "R"], ["G", "Y"], ["B", "G"], ["R", "B"], ["G", "R"], ["Y", "G"], ["R", "Y"], ["B", "R"], ["Y", "B"], ["Y", "Y"], ["B", "Y"]], "note": "plan pro B: plně symetrický; simulace kroků hotová kromě slotu 4"}, "D": {"piece": [0, 1, 3, 12, 15, 14, 13, 11, 7, 6, 4, 5, 8, 9, 10, 2], "need": [["B", "B"], ["Y", "B"], ["Y", "Y"], ["G", "Y"], ["B", "G"], ["G", "B"], ["Y", "G"], ["R", "Y"], ["R", "R"], ["G", "R"], ["G", "G"], ["R", "G"], ["B", "R"], ["R", "B"], ["Y", "R"], ["B", "Y"]], "note": "plan pro D: 5 párů symetricky, 3 páry každé rameno zvlášť; ověřeno v simulaci (352)"}};

  // packa (souřadnice packy: počátek = čep, x = normála pracovní plochy pryč od dílků, y podél základny, hrot na +y)
  const TOOL = { base: 107, thick: 11, prong: 80, chamfer: 4, offset: -55, rest: -55.26, swingLimit: 45 };

  // ------------------------------------------------------------------ fyzika
  const DEFAULTS = { mass: 35, muF: 0.34, muT: 0.25, muP: 0.15, armK: 1.5, slipF: 31.5, uK: 0.08, zeta: 0.5, kt: 3000, ktMax: 20000,
    seed: 0, noiseTheta: 1.0, noiseR: 6, noiseFriction: 0.35 };

  /**
   * simulate(opts) -> {frames, final}
   * opts.pieces: [{x, y, a, front, back}]  (úhel a = směr konce front)
   * opts.traj:   [[thetaDeg, rA, rD, dur], ...]  první bod = start (dur se ignoruje); mezi body plynulý přejezd (smoothstep) za dur sekund
   *              rD = null -> rameno D zatažené na rIdle (viz opts.rIdle) a bez packy v cestě
   * opts.arms:   ['A','D'] nebo ['A'] (které packy jsou fyzicky namontované), výchozí obě
   * opts.params: přepsání DEFAULTS (seed > 0 zapne náhodné chyby: tření, úhel, délka ramen)
   * opts.fps:    snímků za sekundu do výstupu (výchozí 30)
   */
  function simulate(opts) {
    const P = Object.assign({}, DEFAULTS, opts.params || {});
    let s = ((P.seed | 0) * 7919 + 1013) % 233280; const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    const sym = a => (P.seed ? (rnd() * 2 - 1) * a : 0);
    const dt = 1 / 240, g = 981, L = PIECE.L, W = PIECE.W;
    const w = new pl.World({ gravity: pl.Vec2(0, 0) }), env = w.createBody();
    for (const [cx, cy, hw, hh, ad] of (opts.muster || MUSTER_RECTS)) env.createFixture(pl.Box(hw * K, hh * K, pl.Vec2(cx * K, cy * K), ad * D), { friction: 0.2 });
    for (const [cx, cy, hw, hh, ad] of (opts.walls || WALLS)) env.createFixture(pl.Box(hw * K, hh * K, pl.Vec2(cx * K, cy * K), ad * D), { friction: 0.2 });
    const FP = []; for (const fx of [-3, -1, 1, 3]) for (const fy of [-1, 1]) FP.push(pl.Vec2(fx * L / 8 * K, fy * W / 4 * K));
    const muF = P.muF * (1 + sym(P.noiseFriction)), muT = P.muT * (1 + sym(P.noiseFriction));
    const pieces = opts.pieces.map(q => {
      const b = w.createBody({ type: 'dynamic', position: pl.Vec2(q.x * K, q.y * K), angle: q.a * D });
      b.createFixture(pl.Box(L / 2 * K - 0.03, W / 2 * K - 0.03), { density: P.mass / 1000 / (L * W * K * K), friction: muT });
      b.fN = muF * b.getMass() * g / FP.length; b.mp = b.getMass() / FP.length; return b; });
    const tr = opts.traj, armsOn = opts.arms || ['A', 'D'], rIdle = opts.rIdle || 330;
    const TL = Object.assign({}, TOOL, opts.tool || {});
    const T = TL.thick, Lb = TL.base, GP = TL.prong, rest = TL.rest * D, off = TL.offset;
    const arms = armsOn.map(id => {
      const sgn = id === 'A' ? 0 : Math.PI;
      const thN = sym(P.noiseTheta) * D, rN = sym(P.noiseR);
      const pivot = (th, r) => { const t = th + sgn; return [r * Math.cos(t) - off * Math.sin(t), r * Math.sin(t) + off * Math.cos(t)]; };
      const r0 = id === 'A' ? tr[0][1] : (tr[0][2] == null ? rIdle : tr[0][2]);
      const th0 = tr[0][0] * D + thN, [px, py] = pivot(th0, r0 + rN);
      const car = w.createBody({ type: 'dynamic', position: pl.Vec2(px * K, py * K), angle: th0 + sgn });
      car.createFixture(pl.Circle(2), { density: 0.2 / (Math.PI * 4), filterMaskBits: 0 });
      const ta = th0 + sgn + rest;
      const tool = w.createBody({ type: 'dynamic', position: pl.Vec2(px * K, py * K), angle: ta });
      tool.createFixture(pl.Box(T / 2 * K, Lb / 2 * K, pl.Vec2(T / 2 * K, 0), 0), { density: 0.05 / ((Lb * T + 28 * T) * K * K), friction: muT });
      w.createJoint(pl.RevoluteJoint({ enableLimit: true, lowerAngle: -TL.swingLimit * D, upperAngle: TL.swingLimit * D }, car, tool, car.getPosition()));
      const ym = Lb / 2 - T / 2, ch = TL.chamfer;   // pevný hrot (bez pružiny), přidaný k tělu packy
      tool.createFixture(pl.Polygon([[GP / 2, T / 2], [-GP / 2, T / 2], [-GP / 2, -T / 2 + ch], [-GP / 2 + ch, -T / 2], [GP / 2, -T / 2]].map(([x, y]) => pl.Vec2((x - GP / 2) * K, (y + ym) * K))),
        { density: 0.02 / (GP * T * K * K), friction: P.muP });
      return { id, sgn, thN, rN, pivot, car, tool, slipAcc: 0, ym };
    });
    const kA = P.armK * 1000, slip = P.slipF * 100;
    let t = 0, seg = 1, segT = 0; const frames = [];
    const target = () => {
      const q1 = tr[Math.min(seg, tr.length - 1)], q0 = tr[Math.min(seg - 1, tr.length - 1)];
      const u = seg >= tr.length ? 1 : Math.min(1, segT / q1[3]), e = q1[4] === 'lin' ? u : u * u * (3 - 2 * u);
      const rD0 = q0[2] == null ? rIdle : q0[2], rD1 = q1[2] == null ? rIdle : q1[2];
      return [q0[0] + (q1[0] - q0[0]) * e, q0[1] + (q1[1] - q0[1]) * e, rD0 + (rD1 - rD0) * e];
    };
    const total = tr.slice(1).reduce((a, q) => a + q[3], 0) + 0.8, fps = opts.fps || 30;
    const rec = () => frames.push({ t,
      arms: arms.map(a => ({ id: a.id, car: [a.car.getPosition().x / K, a.car.getPosition().y / K, a.car.getAngle() / D],
        tool: [a.tool.getPosition().x / K, a.tool.getPosition().y / K, a.tool.getAngle() / D], prong: (() => { const q = a.tool.getWorldPoint(pl.Vec2(-GP / 2 * K, a.ym * K)); return [q.x / K, q.y / K, a.tool.getAngle() / D]; })() })),
      pieces: pieces.map(b => [b.getPosition().x / K, b.getPosition().y / K, b.getAngle() / D]) });
    let nextF = 0;
    const wrapR = a => Math.atan2(Math.sin(a), Math.cos(a));
    while (t < total) {
      const [thd, rA, rD] = target();
      for (const a of arms) {
        const th = thd * D + a.thN, rr = (a.id === 'A' ? rA : rD) + a.rN;
        const [qx, qy] = a.pivot(th, rr - a.slipAcc), tt = th + a.sgn;
        const cp = a.car.getPosition(), cv = a.car.getLinearVelocity(), ur = [Math.cos(tt), Math.sin(tt)], ut = [-ur[1], ur[0]];
        const ex = qx * K - cp.x, ey = qy * K - cp.y, er = ex * ur[0] + ey * ur[1], et = ex * ut[0] + ey * ut[1];
        let Fr = kA * er; if (Math.abs(Fr) > slip) { a.slipAcc -= (Fr - Math.sign(Fr) * slip) / kA / K * 0.02; Fr = Math.sign(Fr) * slip; }
        const Ft = Math.max(-P.ktMax, Math.min(P.ktMax, P.kt * et)), m = a.car.getMass(), c = 2 * P.zeta * Math.sqrt(kA * m);
        a.car.applyForceToCenter(pl.Vec2(ur[0] * Fr + ut[0] * Ft - c * cv.x, ur[1] * Fr + ut[1] * Ft - c * cv.y), true);
        a.car.setAngularVelocity(wrapR(tt - a.car.getAngle()) / dt * 0.3);
        const rel = wrapR(a.tool.getAngle() - a.car.getAngle() - rest), wr = a.tool.getAngularVelocity() - a.car.getAngularVelocity(), kU = P.uK * 1e4;
        a.tool.applyTorque(-kU * rel - 2 * P.zeta * Math.sqrt(kU * a.tool.getInertia()) * wr, true);
      }
      for (const p of pieces) { if (!p.isAwake()) continue;
        for (const lp of FP) { const wp = p.getWorldPoint(lp), v = p.getLinearVelocityFromWorldPoint(wp), sp = Math.hypot(v.x, v.y); if (sp < 1e-4) continue;
          const f = Math.min(p.fN, 0.5 * p.mp * sp / dt) / sp; p.applyForce(pl.Vec2(-v.x * f, -v.y * f), wp, false); } }
      w.step(dt, 10, 6);
      for (const p of pieces) { const lv = p.getLinearVelocity(); if (Math.hypot(lv.x, lv.y) < 0.3 && Math.abs(p.getAngularVelocity()) < 0.003) { p.setLinearVelocity(pl.Vec2(0, 0)); p.setAngularVelocity(0); } }
      t += dt; segT += dt; if (seg < tr.length && segT >= tr[seg][3]) { seg++; segT = 0; }
      if (t >= nextF) { rec(); nextF += 1 / fps; }
    }
    rec();
    return { frames, final: frames[frames.length - 1].pieces };
  }

  // ------------------------------------------------------------------ bodování (podle zadání 2026; stejné jako sim/core.js)
  // pieces: [{x, y, a, front, back}]  (a = směr konce front ve stupních, střed zóny = osa rotoru)
  function score(pieces, k = 1) {      // k = shovivavost: nasobi vsechny tolerance spoje (1 = presne podle zadani)
    const L = PIECE.L, W = PIECE.W, YEL = FIELD.yellow;
    const G = pieces.map(p => ({ x: p.x, y: p.y, ux: Math.cos(p.a * D), uy: Math.sin(p.a * D), m: p }));
    const corners = g => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([su, sv]) => [g.x + su * L / 2 * g.ux - sv * W / 2 * g.uy, g.y + su * L / 2 * g.uy + sv * W / 2 * g.ux]);
    const hx = YEL.hx - YEL.line / 2, hy = YEL.hy - YEL.line / 2;
    const fullyIn = g => corners(g).every(([x, y]) => Math.abs(x) < hx && Math.abs(y) < hy);
    const partlyIn = g => { for (let i = 0; i <= 8; i++) for (let j = 0; j <= 2; j++) { const su = i / 4 - 1, sv = j - 1;
      const x = g.x + su * L / 2 * g.ux - sv * W / 2 * g.uy, y = g.y + su * L / 2 * g.uy + sv * W / 2 * g.ux; if (Math.abs(x) < hx && Math.abs(y) < hy) return true; } return false; };
    const endInfo = (g, e) => { const s = e ? 1 : -1; return { px: g.x + s * L / 2 * g.ux, py: g.y + s * L / 2 * g.uy, dx: s * g.ux, dy: s * g.uy, col: e ? g.m.front : g.m.back }; };
    const angDeg = (ax, ay, bx, by) => Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by))) * 180 / Math.PI;
    const n0 = G.length, inF = G.map(fullyIn), cand = [];
    for (let i = 0; i < n0; i++) for (let j = 0; j < n0; j++) {
      if (i === j || !inF[i] || !inF[j]) continue;
      for (let ei = 0; ei < 2; ei++) { const A = endInfo(G[i], ei);
        for (let ej = 0; ej < 2; ej++) { const B = endInfo(G[j], ej);
          if (A.col !== B.col) continue;
          if (i < j) { const dev = angDeg(A.dx, A.dy, -B.dx, -B.dy), rx = B.px - A.px, ry = B.py - A.py, gap = rx * A.dx + ry * A.dy, lat = -rx * A.dy + ry * A.dx;
            if (dev <= 10 * k && Math.abs(gap) <= 5 * k && Math.abs(lat) <= 5 * k) cand.push({ i, ei, j, ej, perp: false, q: dev / 10 + Math.abs(gap) / 5 + Math.abs(lat) / 5 }); }
          const dev = Math.abs(90 - angDeg(A.dx, A.dy, B.dx, B.dy));
          if (dev <= 10 * k) for (const side of [1, -1]) { const nx = -A.dy * side, ny = A.dx * side;
            if (angDeg(-B.dx, -B.dy, nx, ny) > 15 * k) continue;
            const faceX = G[i].x + nx * W / 2, faceY = G[i].y + ny * W / 2, gap = (B.px - faceX) * nx + (B.py - faceY) * ny;
            const bOuter = (B.px + A.dx * W / 2 - A.px) * A.dx + (B.py + A.dy * W / 2 - A.py) * A.dy;
            if (Math.abs(gap) <= 5 * k && Math.abs(bOuter) <= 5 * k) cand.push({ i, ei, j, ej, perp: true, q: dev / 10 + Math.abs(gap) / 5 + Math.abs(bOuter) / 5 }); }
        } } }
    cand.sort((a, b) => a.q - b.q);
    const used = new Set(), J = [];
    for (const c of cand) { const k1 = c.i + ':' + c.ei, k2 = c.j + ':' + c.ej; if (used.has(k1) || used.has(k2)) continue; used.add(k1); used.add(k2); J.push(c); }
    const adj = Array.from({ length: n0 }, () => []); J.forEach((c, k) => { adj[c.i].push([c.j, k]); adj[c.j].push([c.i, k]); });
    const seen = new Array(n0).fill(false); let total = 0; const groups = [];
    for (let s = 0; s < n0; s++) { if (seen[s]) continue;
      const comp = [], edges = new Set(), stack = [s]; seen[s] = true;
      while (stack.length) { const v = stack.pop(); comp.push(v); for (const [w, k] of adj[v]) { edges.add(k); if (!seen[w]) { seen[w] = true; stack.push(w); } } }
      const n = comp.length;
      if (n === 1) { total += partlyIn(G[s]) ? 1 : 0; continue; }
      const perp = [...edges].filter(k => J[k].perp).length, closed = edges.size === n && n >= 4;
      let pts = n * n + perp; if (closed) pts += n >= 16 ? 80 : n >= 12 ? 60 : n >= 8 ? 40 : 20;
      total += pts; groups.push({ n, perp, closed, pts, pieces: comp }); }
    return { total, groups, joints: J };
  }

  // pomocné: startovní dílky pro variantu, trasa ramene -> body packy
  function startPieces(variant, flips) {
    const cols = VARIANTS[variant]; return START_POS.map(([x, y, a], i) => { const f = flips && flips[i];
      return { x, y, a: f ? a + 180 : a, front: cols[i][0], back: cols[i][1] }; });
  }
  function piecesAfter(start, finalPoses) { return start.map((q, i) => ({ x: finalPoses[i][0], y: finalPoses[i][1], a: finalPoses[i][2], front: q.front, back: q.back })); }

  function armPolyline(arm) {
    const [x, y, ang] = arm.car, a = ang * Math.PI / 180, o = TOOL.offset;
    return [[0, 0], [x + Math.sin(a) * o, y - Math.cos(a) * o], [x, y]];
  }

  return { simulate, score, startPieces, piecesAfter, armPolyline, FIELD, MUSTER_ROT, MUSTER_POLY, MUSTER_POLY_LOCAL, MUSTER_RECTS, SLOTS, SLOTS_LOCAL, WALLS, START_POS, VARIANTS, PLANS, TOOL, PIECE, DEFAULTS };
});
