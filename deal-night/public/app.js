'use strict';
/* Deal Night client */
(() => {
const app = document.getElementById('app');
const modalRoot = document.getElementById('modal-root');
const STORE = 'dealnight.session';
const SETTINGS_STORE = 'dealnight.settings';

let S = null;            // last state from server
let receivedAt = 0;      // performance.now() when S arrived
let es = null;           // EventSource
let session = loadSession();
let ui = { modal: null, log: false, paySel: new Set(), payId: null, discSel: new Set(), lastLogN: 0 };

// ---------- utils ----------
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function loadSession() { try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch (e) { return null; } }
function saveSession(s) { session = s; try { s ? localStorage.setItem(STORE, JSON.stringify(s)) : localStorage.removeItem(STORE); } catch (e) {} }
function toast(msg, kind) {
  const t = document.createElement('div');
  t.className = 'toast' + (kind ? ' ' + kind : '');
  t.textContent = msg;
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => t.remove(), 3200);
}
async function post(path, body) {
  const res = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
async function call(path, extra) {
  try { return await post(path, { code: session.code, token: session.token, ...extra }); }
  catch (e) { toast(e.message); throw e; }
}
function act(action) { return call('action', { action }).catch(() => {}); }

// ---------- game helpers ----------
const M = () => S.meta;
const G = () => S.game;
const CN = (c) => M().colors[c].name;
const meP = () => G().players.find((p) => p.id === S.you);
const pById = (id) => G().players.find((p) => p.id === id) || S.room.players.find((p) => p.id === id) || { name: '?' };
const isComplete = (g) => g.cards.length >= M().colors[g.color].size;
function rentFor(g) {
  if (!g || !g.cards.length) return 0;
  const info = M().colors[g.color];
  const n = Math.min(g.cards.length, info.size);
  let r = info.rent[n - 1];
  if (isComplete(g)) { if (g.house) r += 3; if (g.hotel) r += 4; }
  return r;
}
function bestRent(p, color) { return Math.max(0, ...p.groups.filter((g) => g.color === color).map(rentFor)); }
const myTurn = () => G() && G().phase === 'playing' && G().turn.playerId === S.you;
const busy = () => !!(G().window || G().payments);
const canPlay = () => myTurn() && G().turn.stage === 'play' && !busy();
const rentLocked = (c) => G().settings.rentLock && c.rentLockTurn === G().turn.serial;
const colorVar = (c) => `var(--c-${c})`;

// ---------- card rendering ----------
const ICONS = { dealBreaker: '💥', justSayNo: '✋', slyDeal: '🦊', forcedDeal: '🔄', debtCollector: '💼', birthday: '🎂', passGo: '➡️', house: '🏠', hotel: '🏨', doubleRent: '✖️2' };
function cardLabel(c) {
  if (!c) return '';
  if (c.kind === 'property') return `${c.name} (${CN(c.colors[0])})`;
  if (c.kind === 'wild') return c.colors === 'any' ? 'Rainbow Wild' : `Wild ${c.colors.map(CN).join('/')}`;
  if (c.kind === 'rent') return c.rentColors === 'any' ? 'Wild Rent' : `Rent ${c.rentColors.map(CN).join('/')}`;
  return c.name;
}
function specialTag(c) {
  const st = G() ? G().settings : (S && S.room.settings) || {};
  if (c.special === 'propertyStrike' && st.propertyStrike) return '<div class="tag">🎯 PROPERTY STRIKE</div>';
  if (c.special === 'handSwap' && st.handSwap) return '<div class="tag">🤝 HAND SWAP</div>';
  return '';
}
function cardHTML(c, opts = {}) {
  const cls = ['card'];
  if (opts.mini) cls.push('mini');
  if (opts.tiny) cls.push('tiny');
  if (opts.click) cls.push('click');
  if (opts.sel) cls.push('sel');
  if (c.dormant) cls.push('dormant');
  const attrs = (opts.attrs || '') + ` title="${esc(cardLabel(c))}"`;
  const val = c.value > 0 ? `<div class="val">${c.value}</div>` : '';
  if (c.kind === 'money') {
    cls.push('money');
    return `<div class="${cls.join(' ')}" ${attrs}>${val}<div class="body"><div class="big">${c.value}M</div><div class="nm">MONEY</div></div></div>`;
  }
  if (c.kind === 'property') {
    const col = c.colors[0], info = M().colors[col];
    return `<div class="${cls.join(' ')}" ${attrs}>${val}<div class="band" style="background:${colorVar(col)}">${esc(info.name.toUpperCase())}</div><div class="body"><div class="nm">${esc(c.name)}</div><div class="ladder">${info.rent.map((r, i) => `${i + 1}:${r}M`).join(' ')}</div></div></div>`;
  }
  if (c.kind === 'wild') {
    const band = c.colors === 'any'
      ? `<div class="band rainbow">ANY COLOR</div>`
      : `<div class="band" style="background:linear-gradient(90deg, ${colorVar(c.colors[0])} 50%, ${colorVar(c.colors[1])} 50%)">WILD</div>`;
    const sub = c.colors === 'any' ? 'Rainbow Wild' : c.colors.map(CN).join(' / ');
    const as = opts.asColor ? `<div class="ladder">as ${esc(CN(opts.asColor))}</div>` : '';
    return `<div class="${cls.join(' ')}" ${attrs}>${val}${band}<div class="body"><div class="nm">${esc(sub)}</div>${as}</div></div>`;
  }
  if (c.kind === 'rent') {
    cls.push('rent');
    const band = c.rentColors === 'any'
      ? `<div class="band rainbow">WILD RENT</div>`
      : `<div class="band" style="background:linear-gradient(90deg, ${colorVar(c.rentColors[0])} 50%, ${colorVar(c.rentColors[1])} 50%)">RENT</div>`;
    const sub = c.rentColors === 'any' ? 'Any color · 1 player' : c.rentColors.map(CN).join(' / ') + ' · all players';
    return `<div class="${cls.join(' ')}" ${attrs}>${val}${band}<div class="body"><div class="icon">💲</div><div class="nm">${esc(sub)}</div></div>${specialTag(c)}</div>`;
  }
  cls.push('action');
  return `<div class="${cls.join(' ')}" ${attrs}>${val}<div class="band">ACTION</div><div class="body"><div class="icon">${ICONS[c.action] || '★'}</div><div class="nm">${esc(c.name)}</div></div>${specialTag(c)}</div>`;
}
function chipHTML(g) {
  const info = M().colors[g.color];
  const full = isComplete(g);
  return `<span class="chip ${full ? 'full' : ''}" style="background:${colorVar(g.color)}">${g.cards.length}/${info.size}${g.house ? '🏠' : ''}${g.hotel ? '🏨' : ''}${g.locked ? '🔒' : ''}</span>`;
}
function setHTML(g, opts = {}) {
  const info = M().colors[g.color];
  const full = isComplete(g);
  const cards = g.cards.map((c) => {
    const clickable = opts.clickWild && c.kind === 'wild';
    return cardHTML(c, { mini: opts.mini, tiny: opts.tiny, asColor: c.kind === 'wild' ? g.color : null, click: clickable, attrs: clickable ? `data-wild="${c.id}"` : '' });
  }).join('');
  const blds = [g.house, g.hotel].filter(Boolean).map((b) => cardHTML(b, { mini: opts.mini, tiny: opts.tiny })).join('');
  return `<div class="set ${full ? 'full' : ''}"><div class="stack">${cards}${blds}</div><div class="lbl">${opts.tiny ? '' : esc(info.name) + ' '}${g.cards.length}/${info.size}${g.locked ? ' 🔒' : ''}<br>${opts.tiny ? '' : 'rent '}${rentFor(g)}M</div></div>`;
}

// ---------- screens ----------
function render() {
  if (session && !S) { app.innerHTML = '<div class="center-wrap"><div class="logo">Deal <span>Night</span></div><div class="muted">Connecting… (if the server was asleep this can take up to a minute)</div><button class="ghost" id="forget" style="margin-top:14px">Back to start</button></div>'; document.getElementById('forget').onclick = disconnect; return; }
  if (!session) return renderHome();
  if (S.room.state === 'lobby') return renderLobby();
  renderGame();
}

function renderHome() {
  const params = new URLSearchParams(location.search);
  const code = params.get('room') || '';
  const lastName = localStorage.getItem('dealnight.name') || '';
  app.innerHTML = `<div class="center-wrap">
    <div class="logo">Deal <span>Night</span></div>
    <div class="muted">Private rooms for you and your friends, with your own house rules. No accounts.</div>
    <div class="box">
      <label class="muted">Your nickname</label>
      <input id="nm" maxlength="16" placeholder="e.g. Sam" value="${esc(lastName)}">
    </div>
    <div class="box">
      <h3>Join a room</h3>
      <div class="row"><input id="code" class="grow" maxlength="4" placeholder="Room code" style="text-transform:uppercase;letter-spacing:4px;font-weight:800" value="${esc(code)}"><button class="primary" id="join">Join</button></div>
    </div>
    <div class="box">
      <h3>Host a game</h3>
      <div class="muted" style="margin-bottom:10px">Create a room, then send the code to your friends.</div>
      <button class="primary" id="create">Create room</button>
    </div>
  </div>`;
  modalRoot.innerHTML = '';
  const nm = () => { const v = document.getElementById('nm').value.trim(); localStorage.setItem('dealnight.name', v); return v; };
  document.getElementById('create').onclick = async () => {
    try { const r = await post('create', { name: nm(), settings: loadHostSettings() }); saveSession({ code: r.code, token: r.token }); connect(); }
    catch (e) { toast(e.message); }
  };
  const join = async () => {
    try { const r = await post('join', { name: nm(), code: document.getElementById('code').value.trim().toUpperCase() }); saveSession({ code: r.code, token: r.token }); connect(); }
    catch (e) { toast(e.message); }
  };
  document.getElementById('join').onclick = join;
  document.getElementById('code').onkeydown = (e) => { if (e.key === 'Enter') join(); };
}

function loadHostSettings() { try { return JSON.parse(localStorage.getItem(SETTINGS_STORE)) || undefined; } catch (e) { return undefined; } }

function renderLobby() {
  modalRoot.innerHTML = '';
  const room = S.room, rules = M().rules, st = room.settings;
  const host = room.hostId === S.you;
  const link = `${location.origin}/?room=${room.code}`;
  const dis = host ? '' : 'disabled';
  app.innerHTML = `<div class="center-wrap">
    <div class="logo">Deal <span>Night</span></div>
    <div class="box">
      <div class="muted">Room code</div>
      <div class="row"><div class="code-big">${esc(room.code)}</div><div class="grow"></div><button id="copy">Copy invite link</button></div>
      <div class="muted" style="font-size:13px">Friends open <b>${esc(location.host)}</b> and enter the code, or use the invite link.</div>
    </div>
    <div class="box">
      <h3>Players (${room.players.length}/5)</h3>
      <div class="plist">${room.players.map((p) => `<div class="pitem"><span class="dot ${p.connected ? '' : 'off'}"></span><b>${esc(p.name)}</b>${p.id === room.hostId ? ' <span class="muted">👑 host</span>' : ''}${p.id === S.you ? ' <span class="muted">(you)</span>' : ''}<span class="grow"></span>${host && p.id !== S.you ? `<button class="small ghost" data-kick="${p.id}">Remove</button>` : ''}</div>`).join('')}</div>
    </div>
    <div class="box">
      <div class="row"><h3 class="grow" style="margin:0">House rules</h3>${host ? '<button class="small" id="all">Select all</button><button class="small ghost" id="none">Clear</button>' : '<span class="muted">The host picks the rules</span>'}</div>
      <div class="rules">${Object.entries(rules).map(([k, r]) => `<label class="rule ${st[k] ? 'on' : ''}"><input type="checkbox" data-rule="${k}" ${st[k] ? 'checked' : ''} ${dis}><div><b>${esc(r.name)}</b><small>${esc(r.desc)}</small></div></label>`).join('')}</div>
      <h3 style="margin-top:16px">Game settings</h3>
      <div class="basics">
        <label>"No" timer
          <select data-num="noTimer" ${dis}>${[5, 10, 15, 20, 30, 45, 60, 90].map((v) => `<option value="${v}" ${st.noTimer === v ? 'selected' : ''}>${v} seconds</option>`).join('')}</select></label>
        <label>Sets to win<input type="number" min="1" max="6" data-num="setsToWin" value="${st.setsToWin}" ${dis}></label>
        <label>Hand limit<input type="number" min="3" max="15" data-num="handLimit" value="${st.handLimit}" ${dis}></label>
        <label>Plays per turn<input type="number" min="1" max="6" data-num="playsPerTurn" value="${st.playsPerTurn}" ${dis}></label>
      </div>
      <label class="rule ${st.autoPass ? 'on' : ''}" style="margin-top:10px"><input type="checkbox" data-rule="autoPass" ${st.autoPass ? 'checked' : ''} ${dis}><div><b>Skip players with no Just Say No</b><small>Don't wait for players who have no Just Say No in hand. Faster, but the table can tell when someone is holding one.</small></div></label>
    </div>
    <div class="box row">
      ${host ? `<button class="primary" id="start" ${room.players.length < 2 ? 'disabled' : ''}>Start game</button><span class="muted">${room.players.length < 2 ? 'Waiting for at least one more player…' : ''}</span>` : '<span class="muted">Waiting for the host to start…</span>'}
      <span class="grow"></span><button class="ghost" id="leave">Leave room</button>
    </div>
  </div>`;
  document.getElementById('copy').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(link).then(() => toast('Invite link copied', 'info'), () => toast(link, 'info')); };
  document.getElementById('leave').onclick = async () => { try { await call('leave'); } catch (e) { return; } disconnect(); };
  app.querySelectorAll('[data-kick]').forEach((b) => b.onclick = () => call('kick', { playerId: b.dataset.kick }));
  if (!host) return;
  const push = (next) => { try { localStorage.setItem(SETTINGS_STORE, JSON.stringify(next)); } catch (e) {} call('settings', { settings: next }); };
  app.querySelectorAll('[data-rule]').forEach((el) => el.onchange = () => push({ ...st, [el.dataset.rule]: el.checked }));
  app.querySelectorAll('[data-num]').forEach((el) => el.onchange = () => push({ ...st, [el.dataset.num]: Number(el.value) }));
  const setAll = (v) => { const n = { ...st }; for (const k of Object.keys(rules)) n[k] = v; push(n); };
  document.getElementById('all').onclick = () => setAll(true);
  document.getElementById('none').onclick = () => setAll(false);
  document.getElementById('start').onclick = () => call('start');
}

const TRACK_LABELS = { dealBreaker: 'Deal Breaker', justSayNo: 'Just Say No', slyDeal: 'Sly Deal', forcedDeal: 'Forced Deal', debtCollector: 'Debt Collector', birthday: 'Birthday', passGo: 'Pass Go', house: 'House', hotel: 'Hotel', doubleRent: 'Double Rent', wildRent: 'Wild Rent' };
function trackKey(c) {
  if (c.kind === 'action') return c.action;
  if (c.kind === 'rent') return c.rentColors === 'any' ? 'wildRent' : 'rent:' + c.rentColors.join('-');
  return null;
}
function trackerHTML() {
  const g = G(), totals = M().trackTotals || {};
  const seen = {};
  const count = (c) => { const k = c && trackKey(c); if (k) seen[k] = (seen[k] || 0) + 1; };
  g.discard.forEach(count);
  for (const p of g.players) {
    p.bank.forEach(count); p.hand.forEach(count);
    for (const gr of p.groups) { count(gr.house); count(gr.hotel); }
  }
  if (g.window) count(g.window.play.card);
  return Object.keys(totals).map((k) => {
    const left = totals[k] - (seen[k] || 0);
    let label;
    if (TRACK_LABELS[k]) label = esc(TRACK_LABELS[k]);
    else { const [a, b] = k.slice(5).split('-'); label = `<span class="sw2" style="background:linear-gradient(90deg, ${colorVar(a)} 50%, ${colorVar(b)} 50%)"></span>Rent`; }
    return `<div class="trk ${left ? '' : 'zero'}" title="${left} of ${totals[k]} not yet seen (still in the deck or someone's hand)"><span class="tl">${label}</span><b>${left}</b></div>`;
  }).join('');
}
function denomHTML(bank) {
  const cnt = {};
  for (const c of bank) cnt[c.value] = (cnt[c.value] || 0) + 1;
  return [10, 5, 4, 3, 2, 1].map((v) => `<div class="den ${cnt[v] ? 'has' : ''}"><span>${v}</span>x${cnt[v] || 0}</div>`).join('');
}
function playerRowHTML(p, idx) {
  const g = G(), st = g.settings, isMe = p.id === S.you;
  const conn = (S.room.players.find((x) => x.id === p.id) || {}).connected;
  const bankTotal = p.bank.reduce((s, c) => s + c.value, 0);
  const sets = p.groups.map((gr) => {
    const info = M().colors[gr.color], full = isComplete(gr);
    const cards = gr.cards.map((c) => {
      const click = isMe && canPlay() && c.kind === 'wild';
      return cardHTML(c, { mini: true, asColor: c.kind === 'wild' ? gr.color : null, click, attrs: click ? `data-wild="${c.id}"` : '' });
    }).join('') + [gr.house, gr.hotel].filter(Boolean).map((b) => cardHTML(b, { mini: true })).join('');
    return `<div class="pset ${full ? 'full' : ''}" style="--sc:${colorVar(gr.color)}"><div class="psetcards">${cards}</div><div class="psetlbl">${gr.cards.length}/${info.size} · ${rentFor(gr)}M${gr.locked ? ' 🔒' : ''}${full ? ' ✓' : ''}</div></div>`;
  }).join('');
  const dormant = isMe ? '' : p.hand.map((c) => cardHTML(c, { mini: true })).join('');
  return `<div class="prow ${g.turn.playerId === p.id ? 'turn' : ''} ${isMe ? 'me' : ''}">
    <div class="pinfo">
      <div class="pname"><span class="seat">P${idx + 1}</span><span class="dot ${conn ? '' : 'off'}"></span><b>${esc(p.name)}</b>${isMe ? '<span class="muted"> (you)</span>' : ''}</div>
      <div class="row" style="gap:6px;margin:4px 0"><span class="pill">Hand: ${p.handCount}</span>${p.skip ? '<span class="badge">skips next</span>' : ''}</div>
      <div class="bankline ${isMe ? 'mybank' : ''}" ${isMe ? 'data-mybank="1"' : ''}><div class="banktot">${bankTotal}M<small>bank</small></div><div class="denoms">${denomHTML(p.bank)}</div></div>
      <div class="setsline"><b>${p.complete}</b>/${st.setsToWin} sets</div>
    </div>
    <div class="psets">${sets || '<div class="empty">No properties yet</div>'}${dormant ? `<div class="pset dorm"><div class="psetcards">${dormant}</div><div class="psetlbl">dormant in hand</div></div>` : ''}</div>
  </div>`;
}
const LOG_ICONS = { draw: '🂠', end: '⏭️', pay: '💰', win: '🏆', skip: '💤' };
function historyHTML() {
  const g = G();
  return g.log.slice().reverse().map((e) => {
    if (e.icon === 'turn') return `<div class="hdiv">${esc(e.text.replace(/\.$/, ''))}</div>`;
    const who = e.by ? pById(e.by).name : '';
    const thumb = e.card ? cardHTML(e.card, { tiny: true }) : e.icon ? `<div class="hicon">${LOG_ICONS[e.icon] || '•'}</div>` : '';
    return `<div class="hitem ${e.to ? 'priv' : ''}"><div class="htext">${who ? `<div class="hwho">${esc(who)}</div>` : ''}${esc(e.text)}</div>${thumb}</div>`;
  }).join('');
}

function renderGame() {
  const g = G(), me = meP(), turnP = pById(g.turn.playerId);
  const st = g.settings;
  const stage = g.turn.stage;
  const top = g.discard[g.discard.length - 1];
  const isHost = S.room.hostId === S.you;
  const used = st.playsPerTurn - g.turn.playsLeft;
  const segs = Array.from({ length: st.playsPerTurn }, (_, i) => `<i class="${i < used ? 'used' : ''}"></i>`).join('');
  let status = '';
  if (g.phase === 'ended') status = `${esc(pById(g.winner).name)} won!`;
  else if (g.window) status = 'Waiting for responses…';
  else if (g.payments) status = 'Waiting for payment: ' + g.payments.map((x) => `${esc(pById(x.from).name)} owes ${x.amount}M`).join(', ');
  else if (myTurn()) status = stage === 'start' ? 'Draw to start your turn.' : stage === 'discard' ? 'Discard down to your hand limit.' : 'Tap a card in your hand to play it.';
  else status = `${esc(turnP.name)} is playing…`;
  let btns = '';
  if (myTurn() && !busy() && g.phase === 'playing') {
    if (stage === 'start') {
      btns += `<button class="primary" id="draw">Draw ${me.hand.length ? 2 : 5}</button>`;
      if (st.discardDive && g.discard.length) btns += `<button id="dive">🤿 Discard Dive</button>`;
    } else if (stage === 'play') btns += `<button class="primary" id="end">End turn</button>`;
  }
  app.innerHTML = `<div class="board">
    <div class="topbar">
      <b>Deal <span style="color:var(--accent)">Night</span></b>
      <span class="muted">Room</span><span class="code">${esc(S.room.code)}</span>
      <span class="grow"></span>
      <button class="small ghost" id="rulesbtn">Rules in play</button>
      <button class="small ghost histbtn" id="logbtn">History</button>
      ${isHost ? '<button class="small ghost" id="endgame">End game</button>' : ''}
    </div>
    <aside class="left">
      <div class="turnbox ${g.turn.playerId === S.you ? 'myturn' : ''}">
        <div class="muted" style="font-size:12px">Turn</div>
        <div class="tname">${g.turn.playerId === S.you ? 'You' : esc(turnP.name)}</div>
        <div class="tmove">${stage === 'start' ? 'Drawing' : `Move ${Math.min(used + 1, st.playsPerTurn)}`} <span class="muted">of ${st.playsPerTurn}</span></div>
        <div class="segs">${segs}</div>
        ${g.turn.armed ? `<div class="badge" style="margin:6px 0 0">Rent x${2 ** g.turn.armed} ready</div>` : ''}
        <div class="tstatus">${status}</div>
        <div class="row">${btns}</div>
      </div>
      <div class="piles">
        <div class="pile"><div class="card back"></div>Deck ${g.deckCount}</div>
        <div class="pile" id="discardpile">${top ? cardHTML(top) : '<div class="card back" style="opacity:.3"></div>'}Discard ${g.discard.length}</div>
      </div>
    </aside>
    <main class="center">
      <div class="tracker"><div class="trkhead">Cards not yet seen</div><div class="trkgrid">${trackerHTML()}</div></div>
      <div class="prows">${g.players.map(playerRowHTML).join('')}</div>
    </main>
    <aside class="history ${ui.log ? 'open' : ''}"><div class="hhead"><b>History</b><button class="small ghost histbtn" id="closelog">Close</button></div><div class="hlist">${historyHTML()}</div></aside>
    <div class="handbar"><div class="section-title">Your hand (${me.hand.length})</div>
      <div class="hand">${me.hand.map((c) => cardHTML(c, { click: canPlay() && !c.dormant, attrs: `data-hand="${c.id}"` })).join('') || '<div class="empty">No cards</div>'}</div></div>
  </div>`;

  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on('draw', () => act({ type: 'draw' }));
  on('dive', () => { ui.modal = { type: 'discardView', dive: true }; renderModal(); });
  on('end', () => act({ type: 'endTurn' }));
  on('logbtn', () => { ui.log = !ui.log; render(); });
  on('closelog', () => { ui.log = false; render(); });
  on('rulesbtn', () => { ui.modal = { type: 'rules' }; renderModal(); });
  on('endgame', () => { ui.modal = { type: 'confirmEnd' }; renderModal(); });
  on('discardpile', () => { ui.modal = { type: 'discardView', dive: false }; renderModal(); });
  app.querySelectorAll('[data-hand]').forEach((el) => el.onclick = () => {
    if (!canPlay()) return;
    const c = me.hand.find((x) => x.id === el.dataset.hand);
    if (!c || c.dormant) return;
    ui.modal = { type: 'play', cardId: c.id, d: {} }; renderModal();
  });
  app.querySelectorAll('[data-wild]').forEach((el) => el.onclick = () => { if (canPlay()) { ui.modal = { type: 'moveWild', cardId: el.dataset.wild }; renderModal(); } });
  app.querySelectorAll('[data-mybank]').forEach((el) => el.onclick = () => { ui.modal = { type: 'mybank' }; renderModal(); });
  renderModal();
}

function renderMyBank() {
  const me = meP(), st = G().settings;
  const can = st.bankWithdrawal && canPlay() && G().turn.playsLeft > 0;
  modal(`<h2>Your bank · ${me.bank.reduce((s, c) => s + c.value, 0)}M</h2>
    ${st.bankWithdrawal ? `<div class="hint">${can ? 'Bank Withdrawal: tap a card to take it back into your hand (uses 1 play).' : 'Bank Withdrawal is on. You can use it on your turn when you have a play left.'}</div>` : ''}
    <div class="cardopts">${me.bank.map((c) => cardHTML(c, { click: can, attrs: `data-b="${c.id}"` })).join('') || '<div class="empty">Empty</div>'}</div>
    <div class="bigbtns"><button id="cls">Close</button></div>`);
  modalRoot.querySelector('#cls').onclick = closeModal;
  if (can) modalRoot.querySelectorAll('[data-b]').forEach((el) => el.onclick = () => { ui.modal = { type: 'withdraw', cardId: el.dataset.b }; renderModal(); });
}

// ---------- modals ----------
function modal(inner, closable = true) {
  modalRoot.innerHTML = `<div class="overlay" ${closable ? 'data-close="1"' : ''}><div class="modal">${inner}</div></div>`;
  if (closable) modalRoot.querySelector('.overlay').onclick = (e) => { if (e.target.dataset.close) closeModal(); };
}
function closeModal() { ui.modal = null; modalRoot.innerHTML = ''; }
// Docked panel: sits at the bottom of the screen so the board stays visible above it.
function dock(inner, key, minLabel) {
  if (ui.dockMin === key) {
    modalRoot.innerHTML = `<div class="dock min"><div class="dockbar"><b class="grow">${minLabel}</b><button class="primary small" id="dockshow">Show</button></div></div>`;
    modalRoot.querySelector('#dockshow').onclick = () => { ui.dockMin = null; renderModal(); };
    return false;
  }
  modalRoot.innerHTML = `<div class="dock"><button class="small ghost dockhide" id="dockhide" title="Shrink this panel to see the whole board">▾ Hide</button><div class="dockinner">${inner}</div></div>`;
  modalRoot.querySelector('#dockhide').onclick = () => { ui.dockMin = key; renderModal(); };
  return true;
}
new MutationObserver(() => document.body.classList.toggle('docked', !!modalRoot.querySelector('.dock:not(.min)'))).observe(modalRoot, { childList: true });

function renderModal() {
  if (!S || !G()) { modalRoot.innerHTML = ''; return; }
  const g = G();
  if (g.phase === 'ended') return renderGameOver();
  if (g.window) return renderResponse();
  if (g.payments && g.payments.some((x) => x.from === S.you)) return renderPayment();
  if (myTurn() && g.turn.stage === 'discard') return renderDiscard();
  if (!ui.modal) { modalRoot.innerHTML = ''; return; }
  const m = ui.modal;
  if (m.type === 'play') return renderPlayFlow();
  if (m.type === 'moveWild') return renderMoveWild();
  if (m.type === 'withdraw') return renderWithdraw();
  if (m.type === 'discardView') return renderDiscardView();
  if (m.type === 'opp') return renderOpp();
  if (m.type === 'mybank') return renderMyBank();
  if (m.type === 'rules') return renderRules();
  if (m.type === 'confirmEnd') {
    modal(`<h2>End this game?</h2><p class="muted">Everyone goes back to the lobby. The game can't be resumed.</p><div class="bigbtns"><button class="ghost" id="no">Cancel</button><button class="danger" id="yes">End game</button></div>`);
    modalRoot.querySelector('#no').onclick = closeModal;
    modalRoot.querySelector('#yes').onclick = () => { closeModal(); call('toLobby'); };
    return;
  }
  modalRoot.innerHTML = '';
}

function renderGameOver() {
  const g = G();
  const host = S.room.hostId === S.you;
  modal(`<div class="winner"><div class="trophy">🏆</div><h2>${g.winner === S.you ? 'You win!' : esc(pById(g.winner).name) + ' wins!'}</h2>
    <div class="muted">${esc((g.log[g.log.length - 1] || {}).text || '')}</div>
    <div class="bigbtns">${host ? '<button class="primary" id="again">Back to lobby</button>' : '<span class="muted">Waiting for the host…</span>'}</div></div>`, false);
  const b = modalRoot.querySelector('#again');
  if (b) b.onclick = () => call('toLobby');
}

function renderResponse() {
  const g = G(), w = g.window, me = meP();
  const actor = pById(w.actorId);
  const jsn = me.hand.find((c) => c.kind === 'action' && c.action === 'justSayNo' && !c.dormant);
  const elapsed = performance.now() - receivedAt;
  const total = g.settings.noTimer * 1000;
  let mine = null;
  const chainsHTML = w.chains.map((k) => {
    const rem = Math.max(0, k.remainingMs - elapsed);
    if (k.open && k.eligible.includes(S.you) && !mine) mine = k;
    const label = w.universal ? '' : `<div><b>${esc(pById(k.scope).name)}</b>${k.open ? '' : ' <span class="muted">(done)</span>'}</div>`;
    const nos = k.nos.map((n, i) => `<span>${esc(pById(n.by).name)}: NO${i % 2 ? ' back' : ''}!</span>`).join('');
    return `<div style="margin-top:8px">${label}${nos ? `<div class="nochain">${nos}</div>` : ''}${k.open ? `<div class="timerbar"><div data-rem="${k.remainingMs}" style="width:${(100 * rem) / total}%"></div></div>` : ''}</div>`;
  }).join('');
  const cancelled = (k) => k.nos.length % 2 === 1;
  const anyNo = w.chains.some(cancelled);
  const targets = (w.play.targets || []).map((t) => pById(t).name);
  let buttons = '';
  if (mine) {
    const lastNo = mine.nos.length ? mine.nos[mine.nos.length - 1] : null;
    const verb = mine.nos.length % 2 === 0 ? 'Just Say No!' : 'No back! (let it happen)';
    buttons = `<div class="bigbtns"><button class="danger" id="sayno" ${jsn ? '' : 'disabled'}>✋ ${verb}</button><button class="good" id="allow">${lastNo && mine.nos.length % 2 === 1 ? 'Accept the No' : 'Allow'}</button></div>
      ${jsn ? '' : '<div class="muted" style="margin-top:6px">You have no Just Say No card.</div>'}`;
  } else buttons = `<div class="muted" style="margin-top:10px">${w.actorId === S.you ? 'Waiting to see if anyone says No…' : 'Waiting for responses…'}</div>`;
  const shown = dock(`<div class="row" style="align-items:flex-start;gap:14px">${cardHTML(w.play.card)}<div class="grow" style="min-width:220px"><h2>${esc(w.play.text)}</h2>
    ${targets.length ? `<div class="muted">Target: ${esc(targets.join(', '))}</div>` : ''}${describeDetail(w.play)}${chainsHTML}
    ${anyNo ? `<div class="hint">${w.universal ? 'Right now this play is cancelled.' : 'Right now it is blocked for the players marked NO.'}</div>` : ''}</div>
    <div class="dockact">${buttons}</div></div>`, 'w' + w.id, `${esc(w.play.text)}${mine ? ' — you can respond' : ''}`);
  if (!shown) return;
  const no = modalRoot.querySelector('#sayno');
  if (no) no.onclick = () => act({ type: 'respond', chainId: mine.id, say: 'no', cardId: jsn && jsn.id });
  const al = modalRoot.querySelector('#allow');
  if (al) al.onclick = () => act({ type: 'respond', chainId: mine.id, say: 'allow' });
}
function describeDetail(play) {
  const g = G();
  const owner = (pid) => g.players.find((p) => p.id === pid);
  const findCard = (id) => { for (const p of g.players) for (const gr of p.groups) for (const c of gr.cards) if (c.id === id) return c; return null; };
  if (play.type === 'sly' || play.type === 'forced') {
    const t = findCard(play.targetCardId), m = play.myCardId && findCard(play.myCardId);
    return `<div class="row">${t ? `<div><div class="muted" style="font-size:12px">Takes</div>${cardHTML(t, { mini: true })}</div>` : ''}${m ? `<div><div class="muted" style="font-size:12px">Gives</div>${cardHTML(m, { mini: true })}</div>` : ''}</div>`;
  }
  if (play.type === 'dealBreaker') {
    const t = owner(play.targets[0]); const gr = t && t.groups.find((x) => x.id === play.groupId);
    return gr ? `<div class="muted" style="font-size:12px">Takes the whole ${esc(CN(gr.color))} set</div>` : '';
  }
  if (play.type === 'rent' || play.type === 'strike') {
    const actor = owner(g.window.actorId); const amt = bestRent(actor, play.color) * 2 ** g.turn.armed;
    return `<div class="muted">${esc(CN(play.color))} rent: <b style="color:var(--text)">${amt}M</b>${g.turn.armed ? ` (x${2 ** g.turn.armed})` : ''}${play.type === 'strike' ? ' — must be paid in property' : ''}</div>`;
  }
  if (play.type === 'debt' || play.type === 'birthday') {
    const mult = g.settings.doubleAnything && g.turn.armed ? 2 ** g.turn.armed : 1;
    return `<div class="muted">Amount: <b style="color:var(--text)">${(play.type === 'debt' ? 5 : 2) * mult}M</b></div>`;
  }
  return '';
}

function assetRefs() {
  const me = meP();
  const out = [];
  for (const a of G().myAssets || []) {
    let html = '', label = `${a.value}M`;
    if (a.kind === 'bank') html = cardHTML(me.bank.find((c) => c.id === a.id), { mini: true });
    else if (a.kind === 'card') { for (const gr of me.groups) { const c = gr.cards.find((x) => x.id === a.id); if (c) html = cardHTML(c, { mini: true, asColor: gr.color }); } }
    else if (a.kind === 'house' || a.kind === 'hotel') { const gr = me.groups.find((x) => x.id === a.id); html = cardHTML(gr[a.kind], { mini: true }); label += ' ' + CN(gr.color); }
    else if (a.kind === 'group') { const gr = me.groups.find((x) => x.id === a.id); html = `<div class="grpbox">${gr.cards.concat([gr.house, gr.hotel].filter(Boolean)).map((c) => cardHTML(c, { mini: true })).join('')}</div>`; label = `🔒 whole ${CN(gr.color)} set · ${a.value}M`; }
    out.push({ key: a.kind + ':' + a.id, a, html, label });
  }
  return out;
}
function renderPayment() {
  const g = G();
  const pay = g.payments.find((x) => x.from === S.you);
  if (ui.payId !== pay.id) { ui.payId = pay.id; ui.paySel = new Set(); }
  const refs = assetRefs();
  const total = refs.filter((r) => ui.paySel.has(r.key)).reduce((s, r) => s + r.a.value, 0);
  const bankTotal = refs.filter((r) => r.a.kind === 'bank').reduce((s, r) => s + r.a.value, 0);
  let hint = 'Pick cards worth at least the amount. No change is given.';
  if (pay.mode === 'property') hint = '🎯 Property Strike: you must pay with property only. Your bank is ignored.';
  else if (g.settings.moneyFirst) hint = bankTotal >= pay.amount ? 'Money First: you have enough money, so pay from your bank only.' : 'Money First: all your money must go, plus property for the rest.';
  if (g.settings.buildingLock && refs.some((r) => r.a.kind === 'group')) hint += ' Locked sets can only be paid as a whole set.';
  const shown = dock(`<div class="row" style="align-items:flex-start;gap:14px"><div class="grow" style="min-width:240px"><h2>You owe ${esc(pById(pay.to).name)} ${pay.amount}M</h2>
    <div class="hint">${esc(hint)}</div>
    <div class="cardopts">${refs.map((r) => `<div class="asset ${ui.paySel.has(r.key) ? 'sel' : ''}" data-k="${esc(r.key)}">${r.html}<span>${esc(r.label)}</span></div>`).join('')}</div></div>
    <div class="dockact"><div class="paytotal">Selected: <span style="color:${total >= pay.amount ? 'var(--good)' : 'var(--accent)'}">${total}M</span> / ${pay.amount}M</div>
    <div class="bigbtns" style="margin-top:4px"><button class="ghost" id="clr">Clear</button><button class="primary" id="paybtn">Pay ${total}M</button></div></div></div>`, 'p' + pay.id, `You owe ${esc(pById(pay.to).name)} ${pay.amount}M`);
  if (!shown) return;
  modalRoot.querySelectorAll('[data-k]').forEach((el) => el.onclick = () => {
    const k = el.dataset.k;
    ui.paySel.has(k) ? ui.paySel.delete(k) : ui.paySel.add(k);
    renderPayment();
  });
  modalRoot.querySelector('#clr').onclick = () => { ui.paySel = new Set(); renderPayment(); };
  modalRoot.querySelector('#paybtn').onclick = () => {
    const items = refs.filter((r) => ui.paySel.has(r.key)).map((r) => ({ kind: r.a.kind, id: r.a.id }));
    act({ type: 'pay', items });
  };
}

function renderDiscard() {
  const me = meP(), g = G();
  const need = me.hand.length - g.settings.handLimit;
  for (const id of [...ui.discSel]) if (!me.hand.some((c) => c.id === id)) ui.discSel.delete(id);
  modal(`<h2>Discard ${need} card${need > 1 ? 's' : ''}</h2><div class="muted">Hand limit is ${g.settings.handLimit}. Selected ${ui.discSel.size}/${need}.</div>
    <div class="cardopts">${me.hand.map((c) => cardHTML(c, { click: true, sel: ui.discSel.has(c.id), attrs: `data-d="${c.id}"` })).join('')}</div>
    <div class="bigbtns"><button class="primary" id="disc" ${ui.discSel.size === need ? '' : 'disabled'}>Discard</button></div>`, false);
  modalRoot.querySelectorAll('[data-d]').forEach((el) => el.onclick = () => {
    const id = el.dataset.d;
    if (ui.discSel.has(id)) ui.discSel.delete(id); else if (ui.discSel.size < need) ui.discSel.add(id);
    renderDiscard();
  });
  modalRoot.querySelector('#disc').onclick = () => { act({ type: 'discard', cardIds: [...ui.discSel] }); ui.discSel = new Set(); };
}

function renderDiscardView() {
  const g = G(), m = ui.modal;
  const diving = m.dive && myTurn() && g.turn.stage === 'start' && !busy();
  const cards = g.discard.slice().reverse();
  modal(`<h2>${diving ? '🤿 Discard Dive' : 'Discard pile'} (${g.discard.length})</h2>
    ${diving ? '<div class="hint">Pick any card. Your turn ends now, your next turn is skipped, and the card stays dormant until the turn after that. Everyone will see which card you took.</div>' : ''}
    <div class="cardopts">${cards.map((c) => cardHTML(c, { click: diving, sel: m.pick === c.id, attrs: `data-c="${c.id}"` })).join('') || '<div class="empty">Empty</div>'}</div>
    <div class="bigbtns"><button class="ghost" id="cls">${diving ? 'Cancel' : 'Close'}</button>${diving ? `<button class="primary" id="go" ${m.pick ? '' : 'disabled'}>Dive for this card</button>` : ''}</div>`);
  modalRoot.querySelector('#cls').onclick = closeModal;
  if (!diving) return;
  modalRoot.querySelectorAll('[data-c]').forEach((el) => el.onclick = () => { m.pick = el.dataset.c; renderDiscardView(); });
  modalRoot.querySelector('#go').onclick = () => { const id = m.pick; closeModal(); act({ type: 'dive', cardId: id }); };
}

function renderOpp() {
  const p = G().players.find((x) => x.id === ui.modal.id);
  if (!p) return closeModal();
  modal(`<h2>${esc(p.name)}</h2><div class="muted">${p.handCount} cards in hand · bank ${p.bank.reduce((s, c) => s + c.value, 0)}M · ${p.complete} complete sets</div>
    <div class="section-title" style="margin-top:12px">Properties</div><div class="sets">${p.groups.map((g) => setHTML(g, { mini: true })).join('') || '<div class="empty">None</div>'}</div>
    <div class="section-title" style="margin-top:12px">Bank</div><div class="bankrow">${p.bank.map((c) => cardHTML(c, { mini: true })).join('') || '<div class="empty">Empty</div>'}</div>
    ${p.hand.length ? `<div class="section-title" style="margin-top:12px">Dormant cards in hand (visible to all)</div><div class="row">${p.hand.map((c) => cardHTML(c, { mini: true })).join('')}</div>` : ''}
    <div class="bigbtns"><button id="cls">Close</button></div>`);
  modalRoot.querySelector('#cls').onclick = closeModal;
}

function renderRules() {
  const st = G().settings, rules = M().rules;
  const on = Object.entries(rules).filter(([k]) => st[k]);
  modal(`<h2>Rules in play</h2>
    ${on.length ? on.map(([, r]) => `<div class="hint"><b>${esc(r.name)}</b><br>${esc(r.desc)}</div>`).join('') : '<div class="muted">Standard rules (no house rules on).</div>'}
    <div class="muted" style="margin-top:10px">No timer: ${st.noTimer}s · Sets to win: ${st.setsToWin} · Hand limit: ${st.handLimit} · Plays per turn: ${st.playsPerTurn}</div>
    <div class="bigbtns"><button id="cls">Close</button></div>`);
  modalRoot.querySelector('#cls').onclick = closeModal;
}

function renderMoveWild() {
  const me = meP();
  let card = null, grp = null;
  for (const gr of me.groups) { const c = gr.cards.find((x) => x.id === ui.modal.cardId); if (c) { card = c; grp = gr; } }
  if (!card || !canPlay()) return closeModal();
  const colors = (card.colors === 'any' ? Object.keys(M().colors) : card.colors).filter((c) => c !== grp.color);
  const locked = grp.locked ? 'This set is locked (Building Lock).' : rentLocked(card) ? 'Rent-locked this turn (Rent Lock).' : '';
  modal(`<h2>Move wild card</h2><div class="muted">Currently ${esc(CN(grp.color))}. Moving a wild doesn't use a play.</div>
    <div class="row" style="margin-top:10px">${cardHTML(card)}</div>
    ${locked ? `<div class="hint">${esc(locked)}</div>` : `<div class="opts">${colors.map((c) => `<button data-col="${c}"><span class="sw" style="background:${colorVar(c)}"></span>${esc(CN(c))}</button>`).join('')}</div>`}
    <div class="bigbtns"><button class="ghost" id="cls">Cancel</button></div>`);
  modalRoot.querySelector('#cls').onclick = closeModal;
  modalRoot.querySelectorAll('[data-col]').forEach((b) => b.onclick = () => { closeModal(); act({ type: 'moveWild', cardId: card.id, color: b.dataset.col }); });
}

function renderWithdraw() {
  const me = meP();
  const card = me.bank.find((c) => c.id === ui.modal.cardId);
  if (!card || !canPlay()) return closeModal();
  modal(`<h2>Bank Withdrawal</h2><div class="muted">Take this card back into your hand. Uses 1 play (${G().turn.playsLeft} left).</div>
    <div class="row" style="margin-top:10px">${cardHTML(card)}</div>
    <div class="bigbtns"><button class="ghost" id="cls">Cancel</button><button class="primary" id="go" ${G().turn.playsLeft ? '' : 'disabled'}>Take it back</button></div>`);
  modalRoot.querySelector('#cls').onclick = closeModal;
  modalRoot.querySelector('#go').onclick = () => { closeModal(); act({ type: 'withdraw', cardId: card.id }); };
}

// ----- play flow (wizard) -----
function flow(card, d) {
  const g = G(), st = g.settings, me = meP();
  const opps = g.players.filter((p) => p.id !== me.id);
  const allColors = Object.keys(M().colors);
  const pick = (key, title, options, extra) => ({ key, title, options, ...extra });
  const playerOpts = (list) => list.map((p) => ({ value: p.id, label: p.name }));
  const free = st.freeBuildings && card.kind === 'action' && (card.action === 'house' || card.action === 'hotel');
  const playsLeft = g.turn.playsLeft;
  if (card.kind === 'money') return { done: { as: 'bank' }, confirm: `Bank ${card.value}M` };
  if (card.kind === 'property') return { done: { as: 'property' }, confirm: 'Play to your board' };
  if (card.kind === 'wild') {
    if (!d.color) return pick('color', 'Play as which color?', (card.colors === 'any' ? allColors : card.colors).map((c) => ({ value: c, label: CN(c), swatch: c })));
    return { done: { as: 'property', color: d.color } };
  }
  if (!d.how) {
    const opts = [];
    if (!(card.kind === 'action' && card.action === 'justSayNo')) opts.push({ value: 'action', label: card.kind === 'rent' ? 'Charge rent' : `Play ${card.name}${free ? ' (free)' : ''}` });
    opts.push({ value: 'bank', label: `Bank it as ${card.value}M` });
    const note = card.kind === 'action' && card.action === 'justSayNo' ? 'Just Say No is used when someone plays against you. You can also bank it.' : '';
    return pick('how', 'What do you want to do?', opts, { note });
  }
  if (d.how === 'bank') return { done: { as: 'bank' } };
  const A = { as: 'action' };
  if (card.kind === 'rent') {
    const strikeable = st.propertyStrike && card.special === 'propertyStrike';
    if (strikeable && !d.mode) return pick('mode', 'Normal Wild Rent or Property Strike?', [{ value: 'rent', label: 'Wild Rent (normal)' }, { value: 'strike', label: '🎯 Property Strike (paid in property only)' }]);
    const colors = (card.rentColors === 'any' ? allColors : card.rentColors).filter((c) => bestRent(me, c) > 0);
    if (!colors.length) return { error: "You don't have any properties in this card's colors." };
    const mult = 2 ** g.turn.armed;
    if (!d.color) return pick('color', 'Charge rent for which color?', colors.map((c) => ({ value: c, label: `${CN(c)} · ${bestRent(me, c) * mult}M`, swatch: c })));
    A.color = d.color;
    if (d.mode === 'strike') A.mode = 'strike';
    if (card.rentColors === 'any') {
      if (!d.target) return pick('target', 'Charge which player?', playerOpts(opps));
      A.targetId = d.target;
    }
    return { done: A };
  }
  switch (card.action) {
    case 'passGo': return { done: A, confirm: 'Draw 2 cards' };
    case 'birthday': {
      const mult = st.doubleAnything && g.turn.armed ? 2 ** g.turn.armed : 1;
      return { done: A, confirm: `Everyone pays you ${2 * mult}M` };
    }
    case 'doubleRent':
      if (!st.stackDoubles && g.turn.armed) return { error: 'Stacking Doubles is off, and you already have a Double the Rent ready.' };
      return { done: A, confirm: `Get Double the Rent ready (the next ${st.doubleAnything ? 'rent, Debt Collector or Birthday' : 'rent'} this turn x${2 ** (g.turn.armed + 1)})`, note: playsLeft < 2 ? "Heads up: you won't have a play left to charge rent." : '' };
    case 'house': case 'hotel': {
      const ok = me.groups.filter((x) => M().colors[x.color].build && isComplete(x) && (card.action === 'house' ? !x.house : x.house && !x.hotel));
      if (!ok.length) return { error: card.action === 'house' ? 'You need a complete set (not a station or utility) without a house.' : 'You need a complete set with a house and no hotel.' };
      if (!d.group) return pick('group', `Put the ${card.name} on which set?`, ok.map((x) => ({ value: x.id, label: `${CN(x.color)} (rent ${rentFor(x)}M → ${rentFor(x) + (card.action === 'house' ? 3 : 4)}M)`, swatch: x.color })),
        { note: st.buildingLock && card.action === 'house' ? 'Building Lock is on: this set will be locked for the rest of the game.' : '' });
      A.groupId = d.group; return { done: A };
    }
    case 'debtCollector':
      if (!d.target) return pick('target', 'Who pays you 5M' + (st.doubleAnything && g.turn.armed ? ` x${2 ** g.turn.armed}` : '') + '?', playerOpts(opps));
      A.targetId = d.target; return { done: A };
    case 'slyDeal': {
      if (st.handSwipe && !d.mode) return pick('mode', 'Sly Deal: what do you want to steal?', [{ value: 'prop', label: 'A property' }, { value: 'hand', label: '🃏 Random card from their hand (Hand Swipe)' }]);
      if (d.mode === 'hand') {
        const ok = opps.filter((p) => p.handCount > 0);
        if (!ok.length) return { error: 'Nobody has cards in hand.' };
        if (!d.target) return pick('target', 'Swipe from whose hand?', ok.map((p) => ({ value: p.id, label: `${p.name} (${p.handCount} cards)` })));
        A.mode = 'hand'; A.targetId = d.target; return { done: A };
      }
      const stealable = (p) => p.groups.filter((x) => !isComplete(x) && !x.locked).flatMap((x) => x.cards.map((c) => ({ c, color: x.color })));
      const ok = opps.filter((p) => stealable(p).length);
      if (!ok.length) return { error: 'Nobody has a property outside a complete set.' };
      if (!d.target) return pick('target', 'Steal from whom?', playerOpts(ok));
      if (!d.card) return pick('card', 'Steal which property?', stealable(g.players.find((p) => p.id === d.target)).map(({ c, color }) => ({ value: c.id, card: c, asColor: color })));
      A.targetId = d.target; A.targetCardId = d.card; return { done: A };
    }
    case 'forcedDeal': {
      if (st.handSwap && card.special === 'handSwap' && !d.mode) return pick('mode', 'Forced Deal or Hand Swap?', [{ value: 'prop', label: 'Swap a property (Forced Deal)' }, { value: 'hands', label: '🤝 Swap whole hands (Hand Swap)' }]);
      if (d.mode === 'hands') {
        if (!d.target) return pick('target', 'Swap hands with whom?', opps.map((p) => ({ value: p.id, label: `${p.name} (${p.handCount} cards)` })));
        A.mode = 'hands'; A.targetId = d.target; return { done: A };
      }
      const loose = (p, mine) => p.groups.filter((x) => !isComplete(x) && !x.locked).flatMap((x) => x.cards.filter((c) => !(mine && rentLocked(c))).map((c) => ({ c, color: x.color })));
      if (!loose(me, true).length) return { error: 'You need a property of your own outside a complete set to give.' };
      const ok = opps.filter((p) => loose(p).length);
      if (!ok.length) return { error: 'Nobody has a property outside a complete set.' };
      if (!d.target) return pick('target', 'Swap with whom?', playerOpts(ok));
      if (!d.card) return pick('card', 'Take which of their properties?', loose(g.players.find((p) => p.id === d.target)).map(({ c, color }) => ({ value: c.id, card: c, asColor: color })));
      if (!d.mine) return pick('mine', 'Give which of yours?', loose(me, true).map(({ c, color }) => ({ value: c.id, card: c, asColor: color })));
      A.targetId = d.target; A.targetCardId = d.card; A.myCardId = d.mine; return { done: A };
    }
    case 'dealBreaker': {
      const ok = opps.filter((p) => p.groups.some(isComplete));
      if (!ok.length) return { error: 'Nobody has a complete set to steal.' };
      if (!d.target) return pick('target', 'Deal Breaker: steal from whom?', playerOpts(ok));
      const t = g.players.find((p) => p.id === d.target);
      if (!d.group) return pick('group', 'Take which set?', t.groups.filter(isComplete).map((x) => ({ value: x.id, label: `${CN(x.color)}${x.house ? ' 🏠' : ''}${x.hotel ? ' 🏨' : ''}${x.locked ? ' 🔒' : ''}`, swatch: x.color })));
      A.targetId = d.target; A.groupId = d.group; return { done: A };
    }
  }
  return { error: 'This card can only be banked.' };
}

function renderPlayFlow() {
  const m = ui.modal, me = meP();
  const card = me.hand.find((c) => c.id === m.cardId);
  if (!card || !canPlay()) return closeModal();
  const step = flow(card, m.d);
  const back = Object.keys(m.d).length ? '<button class="ghost" id="back">Back</button>' : '';
  const send = (a) => { closeModal(); act({ type: 'play', cardId: card.id, ...a }); };
  let body = '';
  if (step.error) body = `<div class="hint">${esc(step.error)}</div>`;
  else if (step.done) body = `${step.note ? `<div class="hint">${esc(step.note)}</div>` : ''}<div class="bigbtns"><button class="primary" id="confirm">${esc(step.confirm || 'Play it')}</button></div>`;
  else {
    const hasCards = step.options.some((o) => o.card);
    body = `<h3 style="margin-top:12px">${esc(step.title)}</h3>${step.note ? `<div class="hint">${esc(step.note)}</div>` : ''}` + (hasCards
      ? `<div class="cardopts">${step.options.map((o) => `<div class="opt" data-v="${esc(o.value)}">${cardHTML(o.card, { click: true, asColor: o.asColor })}</div>`).join('')}</div>`
      : `<div class="opts">${step.options.map((o) => `<button data-v="${esc(o.value)}">${o.swatch ? `<span class="sw" style="background:${colorVar(o.swatch)}"></span>` : ''}${esc(o.label)}</button>`).join('')}</div>`);
  }
  modal(`<div class="row" style="align-items:flex-start">${cardHTML(card)}<div class="grow"><h2>${esc(cardLabel(card))}</h2><div class="muted">${esc(cardText(card))}</div></div></div>
    ${body}<div class="bigbtns">${back}<button class="ghost" id="cls">Cancel</button></div>`);
  modalRoot.querySelector('#cls').onclick = closeModal;
  const bk = modalRoot.querySelector('#back');
  if (bk) bk.onclick = () => { const keys = Object.keys(m.d); delete m.d[keys[keys.length - 1]]; renderPlayFlow(); };
  const cf = modalRoot.querySelector('#confirm');
  if (cf) cf.onclick = () => send(step.done);
  modalRoot.querySelectorAll('[data-v]').forEach((el) => el.onclick = () => {
    m.d[step.key] = el.dataset.v;
    const next = flow(card, m.d);
    if (next.done && !next.confirm && !next.note) send(next.done); else renderPlayFlow();
  });
}
function cardText(c) {
  const st = G().settings;
  if (c.kind === 'money') return 'Bank it to pay debts.';
  if (c.kind === 'property') return `Set of ${M().colors[c.colors[0]].size}. Rent: ${M().colors[c.colors[0]].rent.join(' / ')}M.`;
  if (c.kind === 'wild') return c.colors === 'any' ? 'Counts as any color. No cash value (can\'t be used to pay).' : 'Counts as either color. You can move it on your turn for free.';
  if (c.kind === 'rent') {
    let t = c.rentColors === 'any' ? 'Charge one player rent for any color you own.' : 'Charge every player rent for one of these colors.';
    if (c.special === 'propertyStrike' && st.propertyStrike) t += ' Can be played as a Property Strike: they must pay with property.';
    return t;
  }
  let t = M().actions[c.action] ? M().actions[c.action].text : '';
  if (c.action === 'slyDeal' && st.handSwipe) t += ' Or: steal a random card from their hand.';
  if (c.action === 'forcedDeal' && c.special === 'handSwap' && st.handSwap) t += ' Or: swap your whole hand with theirs.';
  if (c.action === 'doubleRent' && st.doubleAnything) t = 'Doubles your next rent, Debt Collector or Birthday this turn.';
  if ((c.action === 'house' || c.action === 'hotel') && st.freeBuildings) t += " Doesn't use a play.";
  return t;
}

// ---------- connection ----------
function connect() {
  if (!session) return render();
  if (es) es.close();
  es = new EventSource(`/api/events?code=${encodeURIComponent(session.code)}&token=${encodeURIComponent(session.token)}`);
  es.onmessage = (ev) => {
    const prev = S;
    S = JSON.parse(ev.data);
    receivedAt = performance.now();
    if (prev && prev.game && S.game && !S.game.window && prev.game.window) { /* window closed */ }
    if (S.game) {
      const newest = S.game.log[S.game.log.length - 1];
      if (newest && newest.to && newest.n > ui.lastLogN && ui.lastLogN) toast(newest.text, 'info');
      if (newest) ui.lastLogN = newest.n;
    }
    if (history.replaceState && location.search) history.replaceState(null, '', '/');
    render();
  };
  es.addEventListener('kicked', () => { toast('You were removed from the room.'); disconnect(); });
  es.onerror = async () => {
    // if the room is gone (server restarted), stop retrying
    try { await post('resume', { code: session.code, token: session.token }); }
    catch (e) { if (/not found|not in this room/i.test(e.message)) { toast('That room no longer exists.'); disconnect(); } }
  };
}
function disconnect() { if (es) es.close(); es = null; S = null; saveSession(null); render(); }

// countdown animation for the No prompt
setInterval(() => {
  if (!S || !G() || !G().window) return;
  const total = G().settings.noTimer * 1000;
  const elapsed = performance.now() - receivedAt;
  modalRoot.querySelectorAll('[data-rem]').forEach((el) => { el.style.width = Math.max(0, (100 * (Number(el.dataset.rem) - elapsed)) / total) + '%'; });
}, 200);
// keep the server awake during long thinks
setInterval(() => { if (session && S) post('ping', { code: session.code, token: session.token }).catch(() => {}); }, 4 * 60 * 1000);

render();
if (session) connect();
})();
