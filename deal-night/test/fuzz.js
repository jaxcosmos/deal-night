'use strict';
// Random-play stress test: bots make random (often illegal) moves; the engine must never crash
// and must never lose or duplicate a card.
const { Game, GameError, RULES, COLORS } = require('../game');

function mulberry(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function allCards(g) {
  const out = [...g.deck, ...g.discard];
  for (const p of g.players) {
    out.push(...p.hand, ...p.bank);
    for (const gr of p.groups) { out.push(...gr.cards); if (gr.house) out.push(gr.house); if (gr.hotel) out.push(gr.hotel); }
  }
  if (g.window) out.push(g.window.play.card);
  return out;
}

function runGame(seed, stats) {
  const r = mulberry(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const settings = {};
  for (const k of Object.keys(RULES)) settings[k] = r() < 0.6;
  settings.autoPass = r() < 0.5;
  let now = 1e6;
  const n = 2 + Math.floor(r() * 4);
  const players = Array.from({ length: n }, (_, i) => ({ id: 'P' + i, name: 'Bot' + i }));
  const g = new Game(players, settings, { rng: r, clock: () => now });
  const total = allCards(g).length;
  if (total !== 106) throw new Error('deck size ' + total);
  for (let step = 0; step < 4000 && g.phase === 'playing'; step++) {
    const tryAct = (pid, a) => {
      try { g.act(pid, a); stats.ok++; stats.types[a.type] = (stats.types[a.type] || 0) + 1; return true; }
      catch (e) { if (!(e instanceof GameError)) throw e; stats.rej++; return false; }
    };
    if (g.window) {
      const w = g.window;
      const chain = pick(w.chains);
      const el = chain ? g.chainEligible(chain) : [];
      if (!el.length || r() < 0.1) { now += (g.settings.noTimer + 1) * 1000; g.tick(); }
      else {
        const pid = pick(el);
        tryAct(pid, { type: 'respond', chainId: chain.id, say: r() < 0.35 ? 'no' : 'allow' });
      }
    } else if (g.payments) {
      const pay = pick(g.payments);
      const p = g.player(pay.from);
      const assets = g.assets(p, pay.mode);
      const shuffled = assets.slice().sort(() => r() - 0.5);
      shuffled.sort((a, b) => (a.kind === 'bank' ? 0 : 1) - (b.kind === 'bank' ? 0 : 1));
      const picks = []; let sum = 0;
      for (const x of shuffled) { if (sum >= pay.amount) break; picks.push(x); sum += x.value; }
      if (!tryAct(p.id, { type: 'pay', items: picks })) {
        const bankOnly = assets.filter((x) => x.kind === 'bank');
        if (!tryAct(p.id, { type: 'pay', items: bankOnly })) if (!tryAct(p.id, { type: 'pay', items: assets })) throw new Error('cannot pay with everything');
      }
    } else {
      const p = g.current();
      const st = g.turn.stage;
      if (st === 'start') {
        if (g.discard.length && r() < 0.3) tryAct(p.id, { type: 'dive', cardId: pick(g.discard).id });
        else tryAct(p.id, { type: 'draw' });
      } else if (st === 'discard') {
        const need = p.hand.length - g.settings.handLimit;
        tryAct(p.id, { type: 'discard', cardIds: p.hand.slice().sort(() => r() - 0.5).slice(0, need).map((c) => c.id) });
      } else {
        const roll = r();
        if (roll < 0.12 || !p.hand.length) tryAct(p.id, { type: 'endTurn' });
        else if (roll < 0.17 && p.bank.length) tryAct(p.id, { type: 'withdraw', cardId: pick(p.bank).id });
        else if (roll < 0.22) {
          const wilds = p.groups.flatMap((x) => x.cards.filter((c) => c.kind === 'wild'));
          if (wilds.length) tryAct(p.id, { type: 'moveWild', cardId: pick(wilds).id, color: pick(Object.keys(COLORS)) });
        } else {
          const c = pick(p.hand);
          const other = pick(g.others(p));
          const theirCards = other.groups.flatMap((x) => x.cards);
          const myCards = p.groups.flatMap((x) => x.cards);
          const a = {
            type: 'play', cardId: c.id, as: pick(['bank', 'property', 'action', 'action']),
            color: c.colors && c.colors !== 'any' ? pick(c.colors) : (c.rentColors && c.rentColors !== 'any' ? pick(c.rentColors) : pick(Object.keys(COLORS))),
            targetId: other.id,
            groupId: pick([...p.groups, ...other.groups].map((x) => x.id).concat(['none'])),
            targetCardId: theirCards.length ? pick(theirCards).id : null,
            myCardId: myCards.length ? pick(myCards).id : null,
            mode: pick([undefined, 'hand', 'hands', 'strike']),
          };
          if (c.kind === 'rent' && myCards.length && r() < 0.7) a.color = pick(p.groups).color;
          tryAct(p.id, a);
        }
      }
    }
    const cards = allCards(g);
    if (cards.length !== 106 || new Set(cards.map((c) => c.id)).size !== 106) throw new Error(`card count broke at step ${step}: ${cards.length}`);
    for (const p of g.players) for (const gr of p.groups) {
      if (!gr.cards.length) throw new Error('empty group');
      if ((gr.house || gr.hotel) && !g.complete(gr)) throw new Error('building on incomplete set');
      if (gr.hotel && !gr.house) throw new Error('hotel without house');
    }
  }
  if (g.phase === 'ended') stats.wins++;
  else stats.unfinished++;
}

const stats = { ok: 0, rej: 0, wins: 0, unfinished: 0, types: {} };
const N = Number(process.argv[2] || 400);
for (let s = 1; s <= N; s++) {
  try { runGame(s, stats); }
  catch (e) { console.error('seed', s, e.stack); process.exit(1); }
}
console.log(JSON.stringify(stats));
