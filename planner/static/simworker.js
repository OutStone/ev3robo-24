/* Spinner planner v2 — fyzika dilku na pozadi (Web Worker), at se UI nezasekava.
 * Prijme {pieces, traj, params, tool, fps, plan} a vrati snimky, konecne pozice, body a chyby slotu.
 */
importScripts("sim/planck.min.js", "sim/domino_sim.js");

onmessage = (ev) => {
  const { id, pieces, traj, params, tool, fps, layout } = ev.data;
  const S = self.DominoSim;
  try {
    const t0 = Date.now();
    const res = S.simulate({ pieces, traj, params, tool, fps: fps || 20 });
    const sc = S.score(S.piecesAfter(pieces, res.final));
    const P = S.PLANS[layout];
    const slotErr = P ? P.piece.map((k, s) => Math.hypot(res.final[k][0] - S.SLOTS[s][0], res.final[k][1] - S.SLOTS[s][1])) : null;
    postMessage({ id, ok: true, frames: res.frames, final: res.final, start: pieces, total: sc.total,
                  groups: sc.groups.map((g) => ({ n: g.n, closed: g.closed, pts: g.pts })),
                  slotErr, ms: Date.now() - t0 });
  } catch (e) {
    postMessage({ id, ok: false, error: String(e && e.message || e) });
  }
};
