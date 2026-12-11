// Mesa de póker privada — servidor sin dependencias (Node 18+)
// Arranque: node server.js   (puerto: variable PORT, por defecto 3000)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const HTML = fs.readFileSync([path.join(__dirname, 'public', 'index.html'), path.join(__dirname, 'index.html')].find(f => fs.existsSync(f)));
const rooms = new Map();
const RK = '23456789TJQKA';
const HN = ['Carta alta', 'Pareja', 'Doble pareja', 'Trío', 'Escalera', 'Color', 'Full', 'Póker', 'Escalera de color'];
const fmt = x => Number(x || 0).toLocaleString('es-ES');
const pidOf = id => crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 12);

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
const L = (R, u, m) => { R.log.push({ u: u || '', m }); if (R.log.length > 40) R.log = R.log.slice(-40); };
const betting = R => ['preflop', 'flop', 'turn', 'river'].includes(R.phase);
const inHand = R => Object.keys(R.players).filter(u => R.players[u].inHand).sort((a, b) => R.players[a].seat - R.players[b].seat);
const live = R => inHand(R).filter(u => !R.players[u].folded);
const seatTaken = (R, i) => Object.values(R.players).some(p => p.seat === i);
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
function addPlayer(R, u, name, seat) {
  const st = R.settings.stack;
  R.players[u] = { name, seat, stack: st, bet: 0, total: 0, inHand: false, folded: false, allin: false, acted: false, sitout: false };
  const l = R.ledger[u] || (R.ledger[u] = { name, in: 0, out: 0 });
  l.name = name; l.in += st;
  L(R, u, `se sienta con ${fmt(st)}`);
}
function addChips(R, u) { const p = R.players[u], st = R.settings.stack; p.stack += st; R.ledger[u].in += st; L(R, u, `recompra ${fmt(st)}`); }
function finalizeLeave(R, u) { const p = R.players[u]; if (!p) return; R.ledger[u].out += p.stack; delete R.players[u]; L(R, u, 'se levanta de la mesa'); }
function removePlayer(R, u) {
  const p = R.players[u]; if (!p) return;
  if (betting(R) && p.inHand && !p.folded) {
    p.folded = true; p.leaving = true; L(R, u, 'se retira');
    if (R.toAct === u) advance(R, u); else if (live(R).length === 1) winAlone(R, live(R)[0]);
  } else if (p.inHand && !betting(R) && R.phase !== 'waiting') p.leaving = true;
  else finalizeLeave(R, u);
}
function scheduleNext(R) {
  clearTimeout(R.timer); R.nextAt = 0;
  if (!R.settings.auto) return;
  const h = R.hand; R.nextAt = Date.now() + 7000;
  R.timer = setTimeout(() => { if (R.hand === h && !betting(R)) { startHand(R); broadcast(R); } }, 7000);
}
function startHand(R) {
  clearTimeout(R.timer);
  for (const u of Object.keys(R.players)) if (R.players[u].leaving) finalizeLeave(R, u);
  for (const u of Object.keys(R.players)) {
    const p = R.players[u];
    if (p.rebuy) { addChips(R, u); p.rebuy = false; }
    Object.assign(p, { inHand: false, bet: 0, total: 0, folded: false, allin: false, acted: false });
  }
  R.sb = R.settings.sb; R.bb = R.settings.bb; R.nextAt = 0;
  const S = Object.keys(R.players).filter(u => !R.players[u].sitout && R.players[u].stack > 0)
    .sort((a, b) => R.players[a].seat - R.players[b].seat);
  if (S.length < 2) { R.phase = 'waiting'; R.toAct = null; return 'Hacen falta al menos 2 jugadores sentados con fichas'; }
  S.forEach(u => R.players[u].inHand = true);
  R.hand++; R.shown = {}; R.winners = []; R.board = [];
  const seats = S.map(u => R.players[u].seat);
  let d = seats.find(s => s > R.dealerSeat); if (d === undefined) d = seats[0]; R.dealerSeat = d;
  const di = seats.indexOf(d), n = S.length;
  const sbU = n === 2 ? S[di] : S[(di + 1) % n], bbU = n === 2 ? S[(di + 1) % n] : S[(di + 2) % n];
  const deck = []; for (const r of RK) for (const s of 'shdc') deck.push(r + s);
  for (let i = deck.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  R.holes = {}; S.forEach((u, i) => R.holes[u] = [deck[i], deck[i + n]]);
  R.fullBoard = deck.slice(2 * n + 1, 2 * n + 6);
  L(R, '', `— Mano #${R.hand} —`);
  put(R.players[sbU], R.sb); put(R.players[bbU], R.bb);
  L(R, sbU, `pone ciega pequeña ${fmt(R.players[sbU].bet)}`); L(R, bbU, `pone ciega grande ${fmt(R.players[bbU].bet)}`);
  R.curBet = Math.max(R.players[sbU].bet, R.players[bbU].bet, R.bb); R.minRaise = R.bb; R.phase = 'preflop';
  R.toAct = nextActor(R, R.players[bbU].seat); if (!R.toAct) endStreet(R);
  return null;
}
function act(R, u, a, amt) {
  const p = R.players[u], toCall = R.curBet - p.bet;
  if (a === 'fold') { p.folded = true; L(R, u, 'se retira'); return true; }
  if (a === 'check' || (a === 'call' && toCall <= 0)) { if (toCall > 0) return false; p.acted = true; L(R, u, 'pasa'); return true; }
  if (a === 'call') { const x = put(p, toCall); p.acted = true; L(R, u, `iguala ${fmt(x)}${p.allin ? ' (all-in)' : ''}`); return true; }
  if (a === 'raise') {
    const max = p.bet + p.stack; let to = Math.floor(amt) || 0;
    if (to >= max) to = max;
    if (to <= R.curBet) return act(R, u, 'call');
    const minTo = R.curBet + R.minRaise;
    if (to < minTo && to < max) to = Math.min(minTo, max);
    const was = R.curBet; put(p, to - p.bet);
    if (to - R.curBet >= R.minRaise) { R.minRaise = to - R.curBet; for (const o of inHand(R)) if (o !== u) R.players[o].acted = false; }
    R.curBet = to; p.acted = true;
    L(R, u, `${was === 0 ? 'apuesta' : 'sube a'} ${fmt(to)}${p.allin ? ' (all-in)' : ''}`);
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
  for (const u of inHand(R)) { R.players[u].bet = 0; R.players[u].acted = false; }
  R.curBet = 0; R.minRaise = R.bb;
  if (R.phase === 'river') return showdown(R);
  if (live(R).filter(u => !R.players[u].allin).length <= 1) { R.board = R.fullBoard.slice(); return showdown(R); }
  const n = { preflop: 3, flop: 4, turn: 5 }[R.phase];
  R.phase = { preflop: 'flop', flop: 'turn', turn: 'river' }[R.phase];
  R.board = R.fullBoard.slice(0, n);
  R.toAct = nextActor(R, R.dealerSeat); if (!R.toAct) endStreet(R);
}
function winAlone(R, u) {
  let t = 0; for (const x of inHand(R)) { t += R.players[x].total; R.players[x].bet = 0; }
  R.players[u].stack += t; R.phase = 'ended'; R.toAct = null; R.winners = [{ u, a: t, h: '' }];
  L(R, u, `gana ${fmt(t)} sin mostrar`); scheduleNext(R);
}
function showdown(R) {
  R.phase = 'showdown'; R.toAct = null; R.board = R.fullBoard.slice();
  const all = inHand(R), lv = live(R), sc = {};
  for (const u of lv) { R.shown[u] = R.holes[u]; sc[u] = best([...R.holes[u], ...R.fullBoard]); }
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
  R.winners = Object.entries(won).map(([u, a]) => { R.players[u].stack += a; L(R, u, `gana ${fmt(a)} con ${HN[sc[u].cat]}`); return { u, a, h: HN[sc[u].cat] }; });
  for (const u of all) R.players[u].bet = 0;
  scheduleNext(R);
}

// ---------- vistas y conexiones ----------
function view(R, pid) {
  const online = new Set([...R.clients].map(c => c.pid));
  const players = {};
  for (const [u, p] of Object.entries(R.players))
    players[u] = { name: p.name, seat: p.seat, stack: p.stack, bet: p.bet, total: p.total, inHand: p.inHand, folded: p.folded,
      allin: p.allin, sitout: p.sitout, leaving: !!p.leaving, rebuy: !!p.rebuy, online: online.has(u) };
  const mine = R.players[pid];
  return {
    code: R.code, host: R.host, hostOnline: online.has(R.host), me: pid, hand: R.hand, phase: R.phase, settings: R.settings,
    sb: R.sb, bb: R.bb, players, board: R.board, shown: R.shown, winners: R.winners, dealerSeat: R.dealerSeat,
    curBet: R.curBet, minRaise: R.minRaise, toAct: R.toAct, nextAt: R.nextAt, log: R.log, ledger: R.ledger,
    myCards: mine && mine.inHand ? R.holes[pid] || null : null, watchers: online.size,
  };
}
function broadcast(R) {
  R.active = Date.now();
  for (const c of R.clients) c.res.write(`data: ${JSON.stringify(view(R, c.pid))}\n\n`);
}
function newRoom(hostPid, s) {
  const ch = 'abcdefghjkmnpqrstuvwxyz23456789';
  let code; do { code = ''; for (let i = 0; i < 5; i++) code += ch[crypto.randomInt(ch.length)]; } while (rooms.has(code));
  const R = { code, host: hostPid, created: Date.now(), active: Date.now(), hand: 0, phase: 'waiting', settings: s, sb: s.sb, bb: s.bb,
    players: {}, ledger: {}, log: [], board: [], fullBoard: [], holes: {}, shown: {}, winners: [], dealerSeat: -1,
    curBet: 0, minRaise: s.bb, toAct: null, nextAt: 0, timer: null, clients: new Set() };
  rooms.set(code, R);
  return R;
}
const clean = (v, lo, hi, d) => { v = Math.floor(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const cleanName = n => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 18);

function handle(R, u, b) {
  const p = R.players[u], isHost = u === R.host;
  const hostOk = isHost || (!view(R, u).hostOnline && !!p);
  switch (b.a) {
    case 'sit': {
      const name = cleanName(b.name), seat = clean(b.seat, -1, 8, -1);
      if (!name) return 'Escribe un apodo';
      if (p) return 'Ya estás sentado';
      if (seat < 0 || seatTaken(R, seat)) return 'Ese asiento está ocupado';
      if (Object.values(R.players).some(x => x.name.toLowerCase() === name.toLowerCase())) return 'Ese apodo ya está en la mesa';
      addPlayer(R, u, name, seat); return null;
    }
    case 'leave': removePlayer(R, u); return null;
    case 'sitout': if (!p) return 'No estás sentado'; p.sitout = !p.sitout; L(R, u, p.sitout ? 'se ausenta' : 'vuelve a la mesa'); return null;
    case 'rebuy':
      if (!p) return 'No estás sentado';
      if (betting(R) && p.inHand && !p.folded) { p.rebuy = true; L(R, u, 'recomprará al acabar la mano'); } else addChips(R, u);
      return null;
    case 'show':
      if (R.holes[u] && !betting(R) && R.phase !== 'waiting') { R.shown[u] = R.holes[u]; L(R, u, 'enseña sus cartas'); }
      return null;
    case 'fold': case 'check': case 'call': case 'raise':
      if (R.toAct !== u || !betting(R) || b.hand !== R.hand) return 'No es tu turno';
      if (!act(R, u, b.a, clean(b.amt, 0, 1e12, 0))) return 'Jugada no válida';
      advance(R, u); return null;
    case 'deal':
      if (!hostOk) return 'Solo el anfitrión reparte';
      if (betting(R)) return 'Hay una mano en juego';
      return startHand(R);
    case 'cfg': {
      if (!isHost) return 'Solo el anfitrión';
      const sb = clean(b.sb, 1, 1e9, R.settings.sb), bb = clean(b.bb, sb, 1e9, Math.max(sb, R.settings.bb)), st = clean(b.stack, 10, 1e10, R.settings.stack);
      R.settings = { ...R.settings, sb, bb, stack: st }; L(R, '', `Nuevas ciegas ${fmt(sb)}/${fmt(bb)}, compra ${fmt(st)}`); return null;
    }
    case 'auto':
      if (!isHost) return 'Solo el anfitrión';
      R.settings.auto = !!b.on; if (R.settings.auto && !betting(R) && R.phase !== 'waiting') scheduleNext(R); else if (!R.settings.auto) { clearTimeout(R.timer); R.nextAt = 0; }
      return null;
    case 'kick': {
      if (!isHost) return 'Solo el anfitrión';
      const t = String(b.target || ''); if (!R.players[t]) return 'Ese jugador ya no está';
      removePlayer(R, t); if (R.players[t] && !R.players[t].leaving) finalizeLeave(R, t); return null;
    }
    case 'force':
      if (!hostOk) return 'Solo el anfitrión';
      if (R.toAct && betting(R)) { const t = R.toAct; act(R, t, 'fold'); advance(R, t); }
      return null;
  }
  return 'Acción desconocida';
}

// ---------- HTTP ----------
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
function body(req) {
  return new Promise((ok, bad) => {
    let s = ''; req.on('data', c => { s += c; if (s.length > 10000) { bad(new Error('too big')); req.destroy(); } });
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
      const R = newRoom(pidOf(b.id), { sb, bb, stack: st, auto: true });
      return json(res, 200, { code: R.code });
    }
    if (req.method === 'POST' && url.pathname === '/api/act') {
      const b = await body(req), R = rooms.get(String(b.room));
      if (!R) return json(res, 404, { error: 'Mesa no encontrada' });
      if (!validId(b.id)) return json(res, 400, { error: 'Identificador no válido' });
      const err = handle(R, pidOf(b.id), b);
      broadcast(R);
      return json(res, err ? 400 : 200, err ? { error: err } : { ok: true });
    }
    json(res, 404, { error: 'No encontrado' });
  } catch (e) { json(res, 400, { error: 'Petición no válida' }); }
}).listen(PORT, () => console.log(`Mesa de póker en http://localhost:${PORT}`));

// mantener vivas las conexiones y limpiar mesas abandonadas
setInterval(() => { for (const R of rooms.values()) for (const c of R.clients) c.res.write(': ping\n\n'); }, 20000);
setInterval(() => {
  for (const [k, R] of rooms) if (!R.clients.size && Date.now() - R.active > 12 * 3600e3) { clearTimeout(R.timer); rooms.delete(k); }
}, 30 * 60e3);
