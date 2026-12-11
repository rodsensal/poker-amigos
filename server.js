// Mesa de póker privada — servidor sin dependencias (Node 18+)
// Arranque: node server.js   (puerto: variable PORT, por defecto 3000)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const HTML = fs.readFileSync([path.join(__dirname, 'public', 'index.html'), path.join(__dirname, 'index.html')].find(f => fs.existsSync(f)));
const rooms = new Map();
const RK = '23456789TJQKA';
const SU = { s: '♠', h: '♥', d: '♦', c: '♣' };
const HN = ['Carta alta', 'Pareja', 'Doble pareja', 'Trío', 'Escalera', 'Color', 'Full', 'Póker', 'Escalera de color'];
const fmt = x => Number(x || 0).toLocaleString('es-ES');
const pidOf = id => crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 12);
const cardTxt = c => (c[0] === 'T' ? '10' : c[0]) + SU[c[1]];

// ---------- tipos de partida y niveles de ciegas ----------
const MODES = { fixed: 'Ciegas fijas', hyper: 'Torneo híper-turbo', turbo: 'Torneo turbo', regular: 'Torneo regular', slow: 'Torneo lento' };
const DUR = { hyper: 3, turbo: 5, regular: 10, slow: 20 }; // minutos por nivel
const DUR_SCALE = Number(process.env.DUR_SCALE || 1); // solo para pruebas
const MULT = [1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000];
const nice = x => { if (x < 20) return Math.max(1, Math.round(x)); const d = 10 ** (Math.floor(Math.log10(x)) - 1); return Math.round(x / d) * d; };
const isTour = R => R.settings.mode !== 'fixed';
const levelDur = R => (DUR[R.settings.mode] || 10) * 60000 * DUR_SCALE;
function blindsAt(R, lv) {
  const s = R.settings;
  if (lv <= 0) return { sb: s.sb, bb: s.bb };
  const m = lv < MULT.length ? MULT[lv] : MULT[MULT.length - 1] * 2 ** (lv - MULT.length + 1);
  const bb = nice(s.bb * m);
  return { sb: nice(bb / 2), bb };
}
const clockLeft = R => R.levelLeft - (R.levelRef ? Date.now() - R.levelRef : 0);
function clockStop(R) { if (R.levelRef) { R.levelLeft = clockLeft(R); R.levelRef = 0; } }
function clockStart(R) { if (!R.levelRef && isTour(R) && R.tourStarted && !R.paused && !R.tourOver) R.levelRef = Date.now(); }
const TURN_OPTS = [0, 15, 20, 30, 45, 60, 90];
const TURN_SCALE = Number(process.env.TURN_SCALE || 1); // solo para pruebas
const turnMs = R => (R.settings.turnSec || 0) * 1000 * TURN_SCALE;

// ---------- tiempo por turno ----------
// Cada turno tiene su reloj; si se acaba, pasa (o se retira si debe igualar). Dos veces seguidas: queda ausente.
function armTurn(R) {
  const sec = R.settings.turnSec || 0;
  if (!betting(R) || !R.toAct || !sec) { clearTimeout(R.turnT); R.turnEnds = 0; R.turnKey = ''; R.turnLeft = 0; return; }
  const key = R.hand + ':' + R.actN + ':' + R.toAct;
  if (R.paused) { if (R.turnEnds) { R.turnLeft = Math.max(0, R.turnEnds - Date.now()); clearTimeout(R.turnT); R.turnEnds = 0; } return; }
  if (key === R.turnKey && R.turnEnds) return;
  clearTimeout(R.turnT);
  const ms = key === R.turnKey && R.turnLeft ? R.turnLeft : turnMs(R);
  R.turnKey = key; R.turnLeft = 0; R.turnEnds = Date.now() + ms;
  R.turnT = setTimeout(() => turnTimeout(R, key), ms);
}
function turnTimeout(R, key) {
  if (R.turnKey !== key || R.paused || !betting(R) || !R.toAct) return;
  const u = R.toAct, p = R.players[u]; if (!p) return;
  R.turnKey = ''; R.turnEnds = 0;
  L(R, u, 'se queda sin tiempo', 'timeout');
  act(R, u, R.curBet - p.bet > 0 ? 'fold' : 'check');
  p.timeouts = (p.timeouts || 0) + 1;
  if (p.timeouts >= 2 && !p.sitout) { p.sitout = true; L(R, u, 'queda ausente por no jugar a tiempo', 'admin'); }
  advance(R, u); applyPending(R); broadcast(R);
}

// ---------- evaluador de manos ----------
function score5(cs) {
  const r = cs.map(c => RK.indexOf(c[0]) + 2).sort((a, b) => b - a), s = cs.map(c => c[1]);
  const fl = s.every(x => x === s[0]), cnt = {};
  r.forEach(x => cnt[x] = (cnt[x] || 0) + 1);
  const g = Object.entries(cnt).map(([k, v]) => [v, +k]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const u = [...new Set(r)];
  let st = 0;
  if (u.length === 5) { if (u[0] - u[4] === 4) st = u[0]; else if (u.join() === '14,5,4,3,2') st = 5; }
  let c, k;
  if (st && fl) { c = 8; k = [st]; }
  else if (g[0][0] === 4) { c = 7; k = [g[0][1], g[1][1]]; }
  else if (g[0][0] === 3 && g[1][0] === 2) { c = 6; k = [g[0][1], g[1][1]]; }
  else if (fl) { c = 5; k = r; }
  else if (st) { c = 4; k = [st]; }
  else if (g[0][0] === 3) { c = 3; k = g.map(x => x[1]); }
  else if (g[0][0] === 2 && g[1][0] === 2) { c = 2; k = g.map(x => x[1]); }
  else if (g[0][0] === 2) { c = 1; k = g.map(x => x[1]); }
  else { c = 0; k = r; }
  let v = c;
  for (let i = 0; i < 5; i++) v = v * 15 + (k[i] || 0);
  return v;
}
function best(cs) {
  let b = -1; const n = cs.length;
  for (let a = 0; a < n; a++) for (let b2 = a + 1; b2 < n; b2++) for (let c = b2 + 1; c < n; c++)
    for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
      const v = score5([cs[a], cs[b2], cs[c], cs[d], cs[e]]); if (v > b) b = v;
    }
  return { v: b, cat: Math.floor(b / 15 ** 5) };
}

// ---------- motor de la mesa ----------
// Cada línea del registro lleva un número (n) y un tipo (k) que el cliente usa para los sonidos.
const L = (R, u, m, k) => { R.logN++; R.log.push({ n: R.logN, u: u || '', m, k: k || '' }); if (R.log.length > 50) R.log = R.log.slice(-50); };
const betting = R => ['preflop', 'flop', 'turn', 'river'].includes(R.phase);
const inHand = R => Object.keys(R.players).filter(u => R.players[u].inHand).sort((a, b) => R.players[a].seat - R.players[b].seat);
const live = R => inHand(R).filter(u => !R.players[u].folded);
const active = (R, p) => betting(R) && p.inHand && !p.folded;
const seatTaken = (R, i) => Object.values(R.players).some(p => p.seat === i);
const freeSeat = R => { for (let i = 0; i < 9; i++) if (!seatTaken(R, i)) return i; return -1; };
const nameTaken = (R, name, except) => {
  const n = name.toLowerCase();
  return Object.entries(R.players).some(([k, p]) => k !== except && p.name.toLowerCase() === n) ||
    Object.entries(R.requests).some(([k, q]) => k !== except && q.name.toLowerCase() === n);
};
function nextActor(R, seat) {
  const Lh = inHand(R), can = Lh.filter(u => !R.players[u].folded && !R.players[u].allin);
  if (!can.length) return null;
  if (can.length === 1 && R.players[can[0]].bet >= R.curBet && live(R).length > 1) return null;
  let st = Lh.findIndex(u => R.players[u].seat > seat); if (st < 0) st = 0;
  for (let k = 0; k < Lh.length; k++) {
    const u = Lh[(st + k) % Lh.length], p = R.players[u];
    if (!p.folded && !p.allin && (!p.acted || p.bet < R.curBet)) return u;
  }
  return null;
}
function put(p, x) { x = Math.min(x, p.stack); p.stack -= x; p.bet += x; p.total += x; if (p.stack === 0) p.allin = true; return x; }

// Sentarse: quien ya jugó vuelve con las fichas que tenía al irse; nadie recibe fichas nuevas por su cuenta.
function seatPlayer(R, u, name, seat) {
  const l = R.ledger[u];
  let st;
  if (l) { st = l.out; l.out = 0; l.name = name; L(R, u, `vuelve a la mesa con ${fmt(st)}`, 'sit'); }
  else { st = R.settings.stack; R.ledger[u] = { name, in: st, out: 0 }; L(R, u, `se sienta con ${fmt(st)}`, 'sit'); }
  R.players[u] = { name, seat, stack: st, bet: 0, total: 0, inHand: false, folded: false, allin: false, acted: false, sitout: false };
  delete R.requests[u];
}
function finalizeLeave(R, u) {
  const p = R.players[u]; if (!p) return;
  R.ledger[u].out += p.stack; delete R.players[u]; L(R, u, 'se levanta de la mesa', 'leave');
}
function removePlayer(R, u) {
  const p = R.players[u]; if (!p) return;
  if (betting(R) && p.inHand) {
    // La mano sigue: lo que apostó se queda en el bote y se va al acabar la mano.
    p.leaving = true;
    if (!p.folded) {
      p.folded = true; L(R, u, 'se retira', 'fold');
      if (R.toAct === u) advance(R, u); else if (live(R).length === 1) winAlone(R, live(R)[0]);
    }
  } else finalizeLeave(R, u);
}
// Ajuste de fichas del anfitrión: inmediato si el jugador no está jugando la mano; si no, al acabarla.
function applyChips(R, u, amount) {
  const p = R.players[u]; if (!p) return;
  R.ledger[u].in += amount - p.stack; p.stack = amount; delete p.pend;
  if (amount > 0) delete p.elim;
  L(R, u, `tiene ahora ${fmt(amount)} fichas (ajuste del anfitrión)`, 'admin');
}
function setChips(R, u, amount) {
  const p = R.players[u]; if (!p) return;
  if (active(R, p)) { p.pend = amount; L(R, u, `tendrá ${fmt(amount)} fichas al acabar la mano (ajuste del anfitrión)`, 'admin'); }
  else applyChips(R, u, amount);
}
function applyPending(R) { for (const [u, p] of Object.entries(R.players)) if (p.pend != null && !active(R, p)) applyChips(R, u, p.pend); }
// Torneo: quien se queda sin fichas queda eliminado; el último con fichas gana.
function eliminate(R) {
  if (!isTour(R) || !R.tourStarted || R.tourOver) return;
  const busted = inHand(R).filter(u => { const p = R.players[u]; return p.stack === 0 && !p.elim && !p.leaving; })
    .sort((a, b) => R.players[b].total - R.players[a].total);
  const alive = Object.keys(R.players).filter(u => R.players[u].stack > 0 && !R.players[u].leaving);
  busted.forEach((u, i) => { const place = alive.length + 1 + i; R.players[u].elim = place; L(R, u, `queda eliminado (${place}º)`, 'out'); });
  if (alive.length === 1 && Object.values(R.players).some(p => p.elim)) {
    R.tourOver = true; R.champ = alive[0]; clockStop(R); clearTimeout(R.timer); R.nextAt = 0;
    L(R, alive[0], '¡gana el torneo!', 'champ');
  }
}
function settle(R) {
  applyPending(R); eliminate(R);
  for (const u of Object.keys(R.players)) if (R.players[u].leaving) finalizeLeave(R, u);
}
function scheduleNext(R) {
  clearTimeout(R.timer); R.nextAt = 0;
  if (!R.settings.auto || R.paused || R.tourOver) return;
  const h = R.hand; R.nextAt = Date.now() + 7000;
  R.timer = setTimeout(() => { if (R.hand === h && !betting(R) && !R.paused) { startHand(R); broadcast(R); } }, 7000);
}
function startHand(R) {
  if (R.paused) return 'La partida está en pausa';
  if (isTour(R) && R.tourOver) return 'El torneo ha terminado: pulsa «Nuevo torneo» para empezar otro';
  clearTimeout(R.timer);
  for (const u of Object.keys(R.players)) if (R.players[u].leaving) finalizeLeave(R, u);
  for (const p of Object.values(R.players)) Object.assign(p, { inHand: false, bet: 0, total: 0, folded: false, allin: false, acted: false });
  applyPending(R);
  R.nextAt = 0;
  const S = Object.keys(R.players).filter(u => !R.players[u].sitout && R.players[u].stack > 0)
    .sort((a, b) => R.players[a].seat - R.players[b].seat);
  if (S.length < 2) { R.phase = 'waiting'; R.toAct = null; return 'Hacen falta al menos 2 jugadores sentados con fichas'; }
  if (isTour(R)) {
    if (!R.tourStarted) { R.tourStarted = true; R.level = 0; R.levelLeft = levelDur(R); L(R, '', `Empieza el ${MODES[R.settings.mode].toLowerCase()}: niveles de ${DUR[R.settings.mode]} min`, 'level'); }
    clockStart(R);
    let up = false;
    while (clockLeft(R) <= 0) { R.level++; R.levelLeft += levelDur(R); up = true; }
    const b = blindsAt(R, R.level); R.sb = b.sb; R.bb = b.bb;
    if (up) L(R, '', `Nivel ${R.level + 1}: ciegas ${fmt(R.sb)}/${fmt(R.bb)}`, 'level');
  } else { R.sb = R.settings.sb; R.bb = R.settings.bb; }
  S.forEach(u => R.players[u].inHand = true);
  R.hand++; R.actN++; R.shown = {}; R.winners = []; R.board = [];
  const seats = S.map(u => R.players[u].seat);
  let d = seats.find(s => s > R.dealerSeat); if (d === undefined) d = seats[0]; R.dealerSeat = d;
  const di = seats.indexOf(d), n = S.length;
  const sbU = n === 2 ? S[di] : S[(di + 1) % n], bbU = n === 2 ? S[(di + 1) % n] : S[(di + 2) % n];
  const deck = []; for (const r of RK) for (const s of 'shdc') deck.push(r + s);
  for (let i = deck.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  R.holes = {}; S.forEach((u, i) => R.holes[u] = [deck[i], deck[i + n]]);
  R.fullBoard = deck.slice(2 * n + 1, 2 * n + 6);
  L(R, '', `— Mano #${R.hand} —`, 'deal');
  put(R.players[sbU], R.sb); put(R.players[bbU], R.bb);
  L(R, sbU, `pone ciega pequeña ${fmt(R.players[sbU].bet)}`, 'blind'); L(R, bbU, `pone ciega grande ${fmt(R.players[bbU].bet)}`, 'blind');
  R.curBet = Math.max(R.players[sbU].bet, R.players[bbU].bet, R.bb); R.minRaise = R.bb; R.phase = 'preflop';
  R.toAct = nextActor(R, R.players[bbU].seat); if (!R.toAct) endStreet(R);
  return null;
}
function act(R, u, a, amt) {
  R.actN++;
  const p = R.players[u], toCall = R.curBet - p.bet;
  if (a === 'fold') { p.folded = true; L(R, u, 'se retira', 'fold'); return true; }
  if (a === 'check' || (a === 'call' && toCall <= 0)) { if (toCall > 0) return false; p.acted = true; L(R, u, 'pasa', 'check'); return true; }
  if (a === 'call') { const x = put(p, toCall); p.acted = true; L(R, u, `iguala ${fmt(x)}${p.allin ? ' (all-in)' : ''}`, p.allin ? 'allin' : 'call'); return true; }
  if (a === 'raise') {
    const max = p.bet + p.stack; let to = Math.floor(amt) || 0;
    if (to >= max) to = max;
    if (to <= R.curBet) return act(R, u, 'call');
    const minTo = R.curBet + R.minRaise;
    if (to < minTo && to < max) to = Math.min(minTo, max);
    const was = R.curBet; put(p, to - p.bet);
    if (to - R.curBet >= R.minRaise) { R.minRaise = to - R.curBet; for (const o of inHand(R)) if (o !== u) R.players[o].acted = false; }
    R.curBet = to; p.acted = true;
    L(R, u, `${was === 0 ? 'apuesta' : 'sube a'} ${fmt(to)}${p.allin ? ' (all-in)' : ''}`, p.allin ? 'allin' : (was === 0 ? 'bet' : 'raise'));
    return true;
  }
  return false;
}
function advance(R, u) {
  const lv = live(R); if (lv.length === 1) return winAlone(R, lv[0]);
  const nx = nextActor(R, R.players[u].seat); if (nx) { R.toAct = nx; return; }
  endStreet(R);
}
function endStreet(R) {
  R.actN++;
  for (const u of inHand(R)) { R.players[u].bet = 0; R.players[u].acted = false; }
  R.curBet = 0; R.minRaise = R.bb;
  if (R.phase === 'river') return showdown(R);
  if (live(R).filter(u => !R.players[u].allin).length <= 1) {
    const rest = R.fullBoard.slice(R.board.length);
    if (rest.length) L(R, '', `Se reparte el resto: ${rest.map(cardTxt).join(' ')}`, 'board');
    R.board = R.fullBoard.slice(); return showdown(R);
  }
  const n = { preflop: 3, flop: 4, turn: 5 }[R.phase];
  R.phase = { preflop: 'flop', flop: 'turn', turn: 'river' }[R.phase];
  const prev = R.board.length;
  R.board = R.fullBoard.slice(0, n);
  L(R, '', `${{ flop: 'Flop', turn: 'Turn', river: 'River' }[R.phase]}: ${R.board.slice(prev).map(cardTxt).join(' ')}`, 'board');
  R.toAct = nextActor(R, R.dealerSeat); if (!R.toAct) endStreet(R);
}
function winAlone(R, u) {
  let t = 0; for (const x of inHand(R)) { t += R.players[x].total; R.players[x].bet = 0; }
  R.players[u].stack += t; R.phase = 'ended'; R.toAct = null; R.winners = [{ u, a: t, h: '' }];
  L(R, u, `gana ${fmt(t)} sin mostrar`, 'win'); settle(R); scheduleNext(R);
}
function showdown(R) {
  R.phase = 'showdown'; R.toAct = null; R.board = R.fullBoard.slice();
  const all = inHand(R), lv = live(R), sc = {};
  for (const u of lv) {
    R.shown[u] = R.holes[u]; sc[u] = best([...R.holes[u], ...R.fullBoard]);
    L(R, u, `enseña ${R.holes[u].map(cardTxt).join(' ')} (${HN[sc[u].cat]})`, 'show');
  }
  const levels = [...new Set(all.map(u => R.players[u].total).filter(x => x > 0))].sort((a, b) => a - b);
  const won = {}, order = u => (R.players[u].seat - R.dealerSeat + 9) % 9 || 9;
  let prev = 0, carry = 0, lastW = [];
  for (const lvl of levels) {
    let amt = carry;
    for (const u of all) { const t = R.players[u].total; amt += Math.min(t, lvl) - Math.min(t, prev); }
    prev = lvl;
    const el = lv.filter(u => R.players[u].total >= lvl);
    if (!el.length) { carry = amt; continue; }
    carry = 0;
    const top = Math.max(...el.map(u => sc[u].v));
    const W = el.filter(u => sc[u].v === top).sort((a, b) => order(a) - order(b));
    const sh = Math.floor(amt / W.length);
    W.forEach((u, i) => won[u] = (won[u] || 0) + sh + (i === 0 ? amt - sh * W.length : 0));
    lastW = W;
  }
  if (carry && lastW.length) won[lastW[0]] += carry;
  R.winners = Object.entries(won).map(([u, a]) => { R.players[u].stack += a; L(R, u, `gana ${fmt(a)} con ${HN[sc[u].cat]}`, 'win'); return { u, a, h: HN[sc[u].cat] }; });
  for (const u of all) R.players[u].bet = 0;
  settle(R); scheduleNext(R);
}

// ---------- vistas y conexiones ----------
function view(R, pid) {
  const online = new Set([...R.clients].map(c => c.pid));
  const players = {};
  for (const [u, p] of Object.entries(R.players))
    players[u] = { name: p.name, seat: p.seat, stack: p.stack, bet: p.bet, total: p.total, inHand: p.inHand, folded: p.folded,
      allin: p.allin, sitout: p.sitout, leaving: !!p.leaving, pend: p.pend == null ? null : p.pend, elim: p.elim || null, online: online.has(u), av: R.av[u] || null };
  const mine = R.players[pid], isHost = pid === R.host, m = R.settings.mode;
  return {
    code: R.code, host: R.host, hostOnline: online.has(R.host), me: pid, hand: R.hand, phase: R.phase, settings: R.settings,
    paused: R.paused, sb: R.sb, bb: R.bb, players, board: R.board, shown: R.shown, winners: R.winners, dealerSeat: R.dealerSeat,
    curBet: R.curBet, minRaise: R.minRaise, toAct: R.toAct, nextAt: R.nextAt, log: R.log, ledger: R.ledger,
    tour: isTour(R) ? { name: MODES[m], min: DUR[m], level: R.level + 1, cur: blindsAt(R, R.level), next: blindsAt(R, R.level + 1),
      left: Math.max(0, clockLeft(R)), total: levelDur(R), running: !!R.levelRef, started: !!R.tourStarted, over: !!R.tourOver, champ: R.champ || null } : null,
    turn: betting(R) && R.toAct && R.settings.turnSec ? { left: R.paused ? (R.turnLeft || turnMs(R)) : Math.max(0, R.turnEnds - Date.now()), total: turnMs(R), paused: !!R.paused } : null,
    myCards: mine && mine.inHand ? R.holes[pid] || null : null,
    myRequest: R.requests[pid] ? { seat: R.requests[pid].seat } : null,
    myAv: R.av[pid] || null, fx: R.fx,
    requests: isHost ? Object.entries(R.requests).map(([u, q]) => ({ u, name: q.name, seat: q.seat, back: R.ledger[u] ? R.ledger[u].out : null, online: online.has(u), av: R.av[u] || null })) : [],
  };
}
function broadcast(R) {
  armTurn(R);
  R.active = Date.now();
  for (const c of R.clients) c.res.write(`data: ${JSON.stringify(view(R, c.pid))}\n\n`);
}
function newRoom(hostPid, s) {
  const ch = 'abcdefghjkmnpqrstuvwxyz23456789';
  let code; do { code = ''; for (let i = 0; i < 5; i++) code += ch[crypto.randomInt(ch.length)]; } while (rooms.has(code));
  const R = { code, host: hostPid, created: Date.now(), active: Date.now(), hand: 0, phase: 'waiting', settings: s, sb: s.sb, bb: s.bb,
    players: {}, requests: {}, ledger: {}, log: [], logN: 0, board: [], fullBoard: [], holes: {}, shown: {}, winners: [], dealerSeat: -1,
    curBet: 0, minRaise: s.bb, toAct: null, nextAt: 0, paused: false, timer: null, clients: new Set(),
    level: 0, levelLeft: 0, levelRef: 0, tourStarted: false, tourOver: false, champ: null,
    actN: 0, turnT: null, turnEnds: 0, turnKey: '', turnLeft: 0, av: {}, avImg: {}, fx: [], fxN: 0 };
  R.levelLeft = levelDur(R);
  rooms.set(code, R);
  return R;
}
const clean = (v, lo, hi, d) => { v = Math.floor(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const cleanName = n => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 18);

function handle(R, u, b) {
  const p = R.players[u], isHost = u === R.host, NO = 'Solo el anfitrión puede hacer eso';
  const t = String(b.target || '');
  switch (b.a) {
    case 'sit': {
      const name = cleanName(b.name), seat = clean(b.seat, -1, 8, -1);
      if (!name) return 'Escribe un apodo';
      if (p) return 'Ya estás sentado';
      if (seat < 0 || seatTaken(R, seat)) return 'Ese asiento está ocupado';
      if (nameTaken(R, name, u)) return 'Ese apodo ya está en la mesa';
      if (isHost || !R.settings.approve) { seatPlayer(R, u, name, seat); return null; }
      R.requests[u] = { name, seat, t: Date.now() };
      return null;
    }
    case 'cancelreq': delete R.requests[u]; return null;
    case 'leave': delete R.requests[u]; removePlayer(R, u); return null;
    case 'sitout': if (!p) return 'No estás sentado'; p.sitout = !p.sitout; if (!p.sitout) p.timeouts = 0; L(R, u, p.sitout ? 'se ausenta' : 'vuelve al juego', 'admin'); return null;
    case 'show':
      if (R.holes[u] && !betting(R) && R.phase !== 'waiting' && !R.shown[u]) { R.shown[u] = R.holes[u]; L(R, u, `enseña ${R.holes[u].map(cardTxt).join(' ')}`, 'show'); }
      return null;
    case 'fold': case 'check': case 'call': case 'raise':
      if (R.paused) return 'La partida está en pausa';
      if (R.toAct !== u || !betting(R) || b.hand !== R.hand) return 'No es tu turno';
      if (!act(R, u, b.a, clean(b.amt, 0, 1e12, 0))) return 'Jugada no válida';
      p.timeouts = 0; advance(R, u); return null;
    // ----- solo el anfitrión -----
    case 'approve': {
      if (!isHost) return NO;
      const q = R.requests[t]; if (!q) return 'Esa solicitud ya no existe';
      if (R.players[t]) { delete R.requests[t]; return null; }
      const seat = seatTaken(R, q.seat) ? freeSeat(R) : q.seat;
      if (seat < 0) return 'La mesa está llena';
      if (nameTaken(R, q.name, t)) { delete R.requests[t]; return 'Ya hay alguien con ese apodo en la mesa'; }
      seatPlayer(R, t, q.name, seat); return null;
    }
    case 'reject': if (!isHost) return NO; delete R.requests[t]; return null;
    case 'deal':
      if (!isHost) return NO;
      if (R.paused) return 'Reanuda la partida primero';
      if (betting(R)) return 'Hay una mano en juego';
      return startHand(R);
    case 'pause':
      if (!isHost) return NO;
      R.paused = !!b.on;
      if (R.paused) { clearTimeout(R.timer); R.nextAt = 0; clockStop(R); L(R, '', 'Partida en pausa', 'admin'); }
      else { clockStart(R); L(R, '', 'Partida reanudada', 'admin'); if (!betting(R) && R.phase !== 'waiting') scheduleNext(R); }
      return null;
    case 'cfg': {
      if (!isHost) return NO;
      const sb = clean(b.sb, 1, 1e9, R.settings.sb), bb = clean(b.bb, sb, 1e9, Math.max(sb, R.settings.bb)), st = clean(b.stack, 10, 1e10, R.settings.stack);
      R.settings = { ...R.settings, sb, bb, stack: st };
      if (isTour(R)) { const x = blindsAt(R, R.level); L(R, '', `Ciegas del nivel 1: ${fmt(sb)}/${fmt(bb)} (nivel actual: ${fmt(x.sb)}/${fmt(x.bb)} desde la próxima mano); los nuevos empiezan con ${fmt(st)}`, 'admin'); }
      else L(R, '', `Ciegas ${fmt(sb)}/${fmt(bb)} desde la próxima mano; los nuevos empiezan con ${fmt(st)}`, 'admin');
      return null;
    }
    case 'mode': {
      if (!isHost) return NO;
      const m = String(b.mode || '');
      if (!MODES[m]) return 'Tipo de partida no válido';
      if (m === R.settings.mode) return null;
      const wasTour = isTour(R), running = !!R.levelRef;
      clockStop(R);
      R.settings = { ...R.settings, mode: m };
      if (m === 'fixed') L(R, '', `Tipo de partida: ${MODES[m]} (${fmt(R.settings.sb)}/${fmt(R.settings.bb)} desde la próxima mano)`, 'admin');
      else {
        if (!wasTour) { R.level = 0; R.tourStarted = false; R.tourOver = false; R.champ = null; }
        R.levelLeft = levelDur(R);
        if (running) clockStart(R);
        L(R, '', `Tipo de partida: ${MODES[m]} · niveles de ${DUR[m]} min`, 'admin');
      }
      return null;
    }
    case 'level': {
      if (!isHost) return NO;
      if (!isTour(R)) return 'Solo se puede en torneo';
      const nl = Math.max(0, R.level + (Number(b.dir) < 0 ? -1 : 1));
      const running = !!R.levelRef; clockStop(R);
      R.level = nl; R.levelLeft = levelDur(R); if (running) clockStart(R);
      const x = blindsAt(R, nl);
      L(R, '', `El anfitrión pone el nivel ${nl + 1}: ciegas ${fmt(x.sb)}/${fmt(x.bb)} desde la próxima mano`, 'level');
      return null;
    }
    case 'newtour': {
      if (!isHost) return NO;
      if (!isTour(R)) return 'Solo se puede en torneo';
      if (betting(R)) return 'Espera a que acabe la mano';
      const st = R.settings.stack;
      for (const [k, x] of Object.entries(R.players)) { R.ledger[k].in += st - x.stack; x.stack = st; delete x.pend; delete x.elim; }
      clearTimeout(R.timer); R.nextAt = 0;
      R.level = 0; R.levelLeft = levelDur(R); R.levelRef = 0; R.tourStarted = false; R.tourOver = false; R.champ = null;
      R.phase = 'waiting'; R.winners = []; R.shown = {}; R.board = [];
      L(R, '', `Nuevo torneo: todos empiezan con ${fmt(st)} fichas`, 'level');
      return null;
    }
    case 'auto':
      if (!isHost) return NO;
      R.settings.auto = !!b.on;
      if (R.settings.auto && !betting(R) && R.phase !== 'waiting') scheduleNext(R); else if (!R.settings.auto) { clearTimeout(R.timer); R.nextAt = 0; }
      return null;
    case 'approvemode': if (!isHost) return NO; R.settings.approve = !!b.on; return null;
    case 'avatar': {
      if (!R.av[u] && Object.keys(R.av).length >= 60) return 'Demasiados avatares en esta mesa';
      if (b.img) {
        const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+\/=]+)$/.exec(String(b.img));
        if (!m) return 'Imagen no válida';
        const buf = Buffer.from(m[2], 'base64');
        if (buf.length > 80000) return 'La imagen es demasiado grande';
        R.avImg[u] = { buf, mime: 'image/' + m[1] };
        R.av[u] = { img: ((R.av[u] && R.av[u].img) || 0) + 1 };
        return null;
      }
      const idx = (v, n) => Number.isInteger(v) && v >= 0 && v < n ? v : -1;
      const e = idx(b.e, 20), c = Math.max(0, idx(b.c, 8));
      if (e < 0) return 'Avatar no válido';
      R.av[u] = { e, c }; delete R.avImg[u]; return null;
    }
    case 'react': {
      if (!p) return 'Siéntate para reaccionar';
      const i = Number.isInteger(b.i) && b.i >= 0 && b.i < 10 ? b.i : -1; if (i < 0) return 'Reacción no válida';
      const now = Date.now(); if (p.lastReact && now - p.lastReact < 1200) return null;
      p.lastReact = now; R.fxN++; R.fx.push({ n: R.fxN, u, i }); if (R.fx.length > 8) R.fx = R.fx.slice(-8);
      return null;
    }
    case 'turnsec': {
      if (!isHost) return NO;
      const v = clean(b.sec, 0, 90, 30); if (!TURN_OPTS.includes(v)) return 'Tiempo no válido';
      R.settings = { ...R.settings, turnSec: v };
      L(R, '', v ? `Tiempo por turno: ${v} s (desde el próximo turno)` : 'Sin límite de tiempo por turno', 'admin'); return null;
    }
    case 'chips': {
      if (!isHost) return NO;
      const amount = clean(b.amount, 0, 1e10, -1);
      if (amount < 0) return 'Cantidad no válida';
      if (!R.players[t]) return 'Ese jugador ya no está';
      setChips(R, t, amount); return null;
    }
    case 'kick':
      if (!isHost) return NO;
      delete R.requests[t];
      if (!R.players[t]) return null;
      removePlayer(R, t); if (R.players[t] && !R.players[t].leaving) finalizeLeave(R, t); return null;
    case 'force':
      if (!isHost) return NO;
      if (R.toAct && betting(R)) { const x = R.toAct; act(R, x, 'fold'); advance(R, x); }
      return null;
  }
  return 'Acción desconocida';
}

// ---------- HTTP ----------
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
function body(req) {
  return new Promise((ok, bad) => {
    let s = ''; req.on('data', c => { s += c; if (s.length > 150000) { bad(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { bad(e); } });
  });
}
const validId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); return res.end(HTML);
    }
    if (req.method === 'GET' && url.pathname === '/api/av') {
      const R = rooms.get(String(url.searchParams.get('room'))), a = R && R.avImg[String(url.searchParams.get('u'))];
      if (!a) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': a.mime, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
      return res.end(a.buf);
    }
    if (req.method === 'GET' && url.pathname === '/api/exists') return json(res, 200, { exists: rooms.has(String(url.searchParams.get('room'))) });
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      const R = rooms.get(String(url.searchParams.get('room'))), id = url.searchParams.get('id');
      if (!R || !validId(id)) return json(res, 404, { error: 'Mesa no encontrada' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 2000\n\n');
      const c = { res, pid: pidOf(id) }; R.clients.add(c); broadcast(R);
      req.on('close', () => { R.clients.delete(c); broadcast(R); });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/create') {
      const b = await body(req);
      if (!validId(b.id)) return json(res, 400, { error: 'Identificador no válido' });
      if (rooms.size > 1000) return json(res, 503, { error: 'Demasiadas mesas abiertas' });
      const sb = clean(b.sb, 1, 1e9, 10), bb = clean(b.bb, sb, 1e9, Math.max(sb, 20)), st = clean(b.stack, 10, 1e10, 2000);
      const mode = MODES[b.mode] ? b.mode : 'fixed';
      const ts = clean(b.turn, 0, 90, 30), turnSec = TURN_OPTS.includes(ts) ? ts : 30;
      const R = newRoom(pidOf(b.id), { sb, bb, stack: st, auto: true, approve: b.approve !== false, mode, turnSec });
      return json(res, 200, { code: R.code });
    }
    if (req.method === 'POST' && url.pathname === '/api/act') {
      const b = await body(req), R = rooms.get(String(b.room));
      if (!R) return json(res, 404, { error: 'Mesa no encontrada' });
      if (!validId(b.id)) return json(res, 400, { error: 'Identificador no válido' });
      const err = handle(R, pidOf(b.id), b);
      applyPending(R);
      broadcast(R);
      return json(res, err ? 400 : 200, err ? { error: err } : { ok: true });
    }
    json(res, 404, { error: 'No encontrado' });
  } catch (e) { json(res, 400, { error: 'Petición no válida' }); }
}).listen(PORT, () => console.log(`Mesa de póker en http://localhost:${PORT}`));

// mantener vivas las conexiones y limpiar mesas abandonadas
setInterval(() => { for (const R of rooms.values()) for (const c of R.clients) c.res.write(': ping\n\n'); }, 20000);
setInterval(() => {
  for (const [k, R] of rooms) if (!R.clients.size && Date.now() - R.active > 12 * 3600e3) { clearTimeout(R.timer); clearTimeout(R.turnT); rooms.delete(k); }
}, 30 * 60e3);
