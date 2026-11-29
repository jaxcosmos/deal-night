'use strict';
// Scenario tests for each house rule.
const assert = require('assert');
const { Game } = require('../game');

let now = 1e6;
function setup(settings, n = 3) {
  const g = new Game(Array.from({ length: n }, (_, i) => ({ id: 'ABCDE'[i], name: 'ABCDE'[i] })), { noTimer: 10, autoPass: true, ...settings }, { clock: () => now, rng: Math.random });
  // put everything back in the deck, start A's turn in play stage
  for (const p of g.players) { g.deck.push(...p.hand); p.hand = []; }
  g.deck.push(...g.discard); g.discard = [];
  g.turnIdx = 0; g.window = null; g.payments = null;
  g.turn = { serial: 50, stage: 'play', playsLeft: 3, armed: 0 };
  return g;
}
const P = (g, id) => g.player(id);
function take(g, pred) { const i = g.deck.findIndex(pred); assert(i >= 0, 'card not found'); return g.deck.splice(i, 1)[0]; }
const isProp = (color) => (c) => c.kind === 'property' && c.colors[0] === color;
const isAct = (a, special) => (c) => c.kind === 'action' && c.action === a && (special === undefined || c.special === special);
const isMoney = (v) => (c) => c.kind === 'money' && c.value === v;
const hand = (g, id, pred) => { const c = take(g, pred); P(g, id).hand.push(c); return c; };
const bank = (g, id, pred) => { const c = take(g, pred); P(g, id).bank.push(c); return c; };
const board = (g, id, pred, color) => { const c = take(g, pred); g.placeProperty(P(g, id), c, color || c.colors[0]); return c; };
const expire = (g) => { now += 11000; g.tick(); };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('Universal No: a No\'d property goes to discard and still uses a play', () => {
  const g = setup({ universalNo: true });
  const c = hand(g, 'A', isProp('green'));
  hand(g, 'C', isAct('justSayNo'));
  g.act('A', { type: 'play', cardId: c.id, as: 'property' });
  assert(g.window, 'window open');
  g.act('C', { type: 'respond', chainId: g.window.chains[0].id, say: 'no' });
  expire(g);
  assert(g.discard.includes(c));
  assert.strictEqual(P(g, 'A').groups.length, 0);
  assert.strictEqual(g.turn.playsLeft, 2);
});

test('Universal No: a No can be No\'d back by anyone, and the play goes through', () => {
  const g = setup({ universalNo: true });
  const c = hand(g, 'A', isProp('green'));
  hand(g, 'B', isAct('justSayNo'));
  hand(g, 'C', isAct('justSayNo'));
  g.act('A', { type: 'play', cardId: c.id, as: 'property' });
  const k = g.window.chains[0].id;
  g.act('B', { type: 'respond', chainId: k, say: 'no' });
  assert.throws(() => g.act('B', { type: 'respond', chainId: k, say: 'no' }), /can't respond/, 'B cannot No their own No');
  g.act('C', { type: 'respond', chainId: k, say: 'no' });
  expire(g);
  assert.strictEqual(P(g, 'A').groups[0].cards[0], c);
});

test('Universal No: banking can be No\'d (card discarded)', () => {
  const g = setup({ universalNo: true });
  const m = hand(g, 'A', isMoney(5));
  hand(g, 'B', isAct('justSayNo'));
  g.act('A', { type: 'play', cardId: m.id, as: 'bank' });
  g.act('B', { type: 'respond', chainId: g.window.chains[0].id, say: 'no' });
  expire(g);
  assert(g.discard.includes(m)); assert.strictEqual(P(g, 'A').bank.length, 0);
});

test('Universal No + Stacking: rent No\'d keeps both doubles armed for a second rent card', () => {
  const g = setup({ universalNo: true, stackDoubles: true, playsPerTurn: 5 });
  board(g, 'A', isProp('darkblue')); board(g, 'A', isProp('darkblue'));
  const d1 = hand(g, 'A', isAct('doubleRent')), d2 = hand(g, 'A', isAct('doubleRent'));
  const r1 = hand(g, 'A', (c) => c.kind === 'rent' && c.rentColors !== 'any' && c.rentColors.includes('darkblue'));
  const r2 = hand(g, 'A', (c) => c.kind === 'rent' && c.rentColors !== 'any' && c.rentColors.includes('darkblue'));
  hand(g, 'B', isAct('justSayNo'));
  g.turn.playsLeft = 5;
  g.act('A', { type: 'play', cardId: d1.id, as: 'action' }); expire(g);
  g.act('A', { type: 'play', cardId: d2.id, as: 'action' }); expire(g);
  assert.strictEqual(g.turn.armed, 2);
  g.act('A', { type: 'play', cardId: r1.id, as: 'action', color: 'darkblue' });
  g.act('B', { type: 'respond', chainId: g.window.chains[0].id, say: 'no' });
  expire(g);
  assert.strictEqual(g.turn.armed, 2, 'doubles still armed');
  assert(!g.payments);
  bank(g, 'B', isMoney(10)); bank(g, 'B', isMoney(10 - 5));
  g.act('A', { type: 'play', cardId: r2.id, as: 'action', color: 'darkblue' }); expire(g);
  assert(g.log.some((e) => e.text === 'Rent is x4!'));
  assert(g.log.some((e) => /B pays A 15M/.test(e.text)), 'B paid everything (8 x4 = 32 owed)');
});

test('Stacking off: second double rejected', () => {
  const g = setup({});
  const d1 = hand(g, 'A', isAct('doubleRent')), d2 = hand(g, 'A', isAct('doubleRent'));
  g.act('A', { type: 'play', cardId: d1.id, as: 'action' });
  assert.throws(() => g.act('A', { type: 'play', cardId: d2.id, as: 'action' }), /Stacking/);
});

test('Double Anything: doubled birthday = 4 each', () => {
  const g = setup({ doubleAnything: true });
  const d = hand(g, 'A', isAct('doubleRent')), b = hand(g, 'A', isAct('birthday'));
  bank(g, 'B', isMoney(1)); bank(g, 'C', isMoney(1));
  for (const id of ['B', 'C']) board(g, id, isProp('green'));
  g.act('A', { type: 'play', cardId: d.id, as: 'action' });
  g.act('A', { type: 'play', cardId: b.id, as: 'action' });
  // both have 1 + 4 = 5 >= 4, so they must choose
  assert.deepStrictEqual(g.payments.map((x) => x.amount), [4, 4]);
});

test('Money First: enough money means bank only; not enough means all money then property', () => {
  const g = setup({ moneyFirst: true });
  const debt = hand(g, 'A', isAct('debtCollector'));
  const m2 = bank(g, 'B', isMoney(2)), m3 = bank(g, 'B', isMoney(3));
  const gr = board(g, 'B', isProp('green'));
  g.act('A', { type: 'play', cardId: debt.id, as: 'action', targetId: 'B' }); // owe 5, bank 5
  assert.throws(() => g.act('B', { type: 'pay', items: [{ kind: 'card', id: gr.id }, { kind: 'bank', id: m2.id }] }), /Money First/);
  g.act('B', { type: 'pay', items: [{ kind: 'bank', id: m2.id }, { kind: 'bank', id: m3.id }] });
  assert(!g.payments);

  const g2 = setup({ moneyFirst: true });
  const debt2 = hand(g2, 'A', isAct('debtCollector'));
  const a1 = bank(g2, 'B', isMoney(1)), a2 = bank(g2, 'B', isMoney(2));
  const p1 = board(g2, 'B', isProp('green')), p2 = board(g2, 'B', isProp('red'));
  g2.act('A', { type: 'play', cardId: debt2.id, as: 'action', targetId: 'B' }); // owe 5, bank 3
  assert.throws(() => g2.act('B', { type: 'pay', items: [{ kind: 'bank', id: a1.id }, { kind: 'card', id: p1.id }] }), /all your money/);
  g2.act('B', { type: 'pay', items: [{ kind: 'bank', id: a1.id }, { kind: 'bank', id: a2.id }, { kind: 'card', id: p2.id }] });
  assert.strictEqual(P(g2, 'A').bank.length, 2);
  assert.strictEqual(P(g2, 'A').groups[0].cards[0], p2);
});

test('No change: overpaying with a 10 is allowed and no change is returned; underpaying rejected', () => {
  const g = setup({});
  const debt = hand(g, 'A', isAct('debtCollector'));
  const ten = bank(g, 'B', isMoney(10)); bank(g, 'B', isMoney(1));
  g.act('A', { type: 'play', cardId: debt.id, as: 'action', targetId: 'B' });
  assert.throws(() => g.act('B', { type: 'pay', items: [] }), /only 0M/);
  g.act('B', { type: 'pay', items: [{ kind: 'bank', id: ten.id }] });
  assert.strictEqual(P(g, 'A').bank[0], ten);
});

test('Property Strike: ignores bank, payer picks property', () => {
  const g = setup({ propertyStrike: true, moneyFirst: true });
  board(g, 'A', isProp('orange'));
  const strike = hand(g, 'A', (c) => c.special === 'propertyStrike');
  bank(g, 'B', isMoney(10));
  const gr = board(g, 'B', isProp('green'));
  g.act('A', { type: 'play', cardId: strike.id, as: 'action', mode: 'strike', color: 'orange', targetId: 'B' });
  // rent 1, B has a 4M green property only in property -> total 4 > 1, must choose
  assert.throws(() => g.act('B', { type: 'pay', items: [{ kind: 'bank', id: P(g, 'B').bank[0].id }] }), /can't pay with/);
  g.act('B', { type: 'pay', items: [{ kind: 'card', id: gr.id }] });
  assert.strictEqual(P(g, 'B').bank.length, 1);
});

test('Building Lock: house locks set, wild cannot move, set paid as a whole and stays locked', () => {
  const g = setup({ buildingLock: true });
  const w = take(g, (c) => c.kind === 'wild' && c.colors !== 'any' && c.colors.includes('orange'));
  g.placeProperty(P(g, 'A'), w, 'orange'); board(g, 'A', isProp('orange')); board(g, 'A', isProp('orange'));
  const house = hand(g, 'A', isAct('house'));
  g.act('A', { type: 'play', cardId: house.id, as: 'action', groupId: P(g, 'A').groups[0].id });
  assert(P(g, 'A').groups[0].locked);
  assert.throws(() => g.act('A', { type: 'moveWild', cardId: w.id, color: 'pink' }), /locked/);
  // now B charges A; A has only the locked set
  g.turnIdx = 1; g.turn.playsLeft = 3;
  board(g, 'B', isProp('darkblue'));
  const debt = hand(g, 'B', isAct('debtCollector'));
  g.act('B', { type: 'play', cardId: debt.id, as: 'action', targetId: 'A' });
  // locked set worth 2+2+2+3=9 > 5 -> A must choose; only option is the whole group
  const assets = g.assets(P(g, 'A'), 'normal');
  assert.deepStrictEqual(assets.map((x) => x.kind), ['group']);
  g.act('A', { type: 'pay', items: [{ kind: 'group', id: assets[0].id }] });
  const got = P(g, 'B').groups.find((x) => x.color === 'orange');
  assert(got && got.locked && got.house && got.cards.length === 3);
});

test('No Building Lock: house can be paid on its own', () => {
  const g = setup({});
  for (let i = 0; i < 3; i++) board(g, 'A', isProp('orange'));
  P(g, 'A').groups[0].house = take(g, isAct('house'));
  const items = g.assets(P(g, 'A'), 'normal');
  assert(items.some((x) => x.kind === 'house'));
});

test('Free Buildings: no play used and no No prompt even with Universal No', () => {
  const g = setup({ freeBuildings: true, universalNo: true });
  for (let i = 0; i < 3; i++) board(g, 'A', isProp('orange'));
  hand(g, 'B', isAct('justSayNo'));
  const house = hand(g, 'A', isAct('house'));
  g.turn.playsLeft = 0;
  g.act('A', { type: 'play', cardId: house.id, as: 'action', groupId: P(g, 'A').groups[0].id });
  assert(!g.window); assert(P(g, 'A').groups[0].house);
});

test('Bank Withdrawal: costs a play; No\'d sends card to discard', () => {
  const g = setup({ bankWithdrawal: true, universalNo: true });
  const db = bank(g, 'A', isAct('dealBreaker'));
  g.act('A', { type: 'withdraw', cardId: db.id }); expire(g);
  assert(P(g, 'A').hand.includes(db)); assert.strictEqual(g.turn.playsLeft, 2);
  P(g, 'A').bank.push(P(g, 'A').hand.pop());
  hand(g, 'B', isAct('justSayNo'));
  g.act('A', { type: 'withdraw', cardId: db.id });
  g.act('B', { type: 'respond', chainId: g.window.chains[0].id, say: 'no' }); expire(g);
  assert(g.discard.includes(db));
});

test('Discard Dive: turn ends, next turn skipped, card dormant until turn C, visible to all, swipeable', () => {
  const g = setup({ discardDive: true, handSwipe: true }, 2);
  const jsn = take(g, isAct('justSayNo')); g.discard.push(jsn);
  g.turn.stage = 'start';
  const a = P(g, 'A'); a.turnsTaken = 4;
  g.act('A', { type: 'dive', cardId: jsn.id });
  assert(jsn.dormant); assert.strictEqual(g.current().id, 'B');
  assert(g.view('B').players[0].hand.some((c) => c.id === jsn.id), 'visible to B');
  assert.throws(() => { g.turnIdx = 0; g.turn.stage = 'play'; g.act('A', { type: 'play', cardId: jsn.id, as: 'bank' }); }, /dormant/);
  g.turnIdx = 1; g.turn.stage = g.turn.stage === 'start' ? 'start' : 'play';
  // B ends turn -> A's turn B is skipped -> back to B
  if (g.turn.stage === 'start') g.act('B', { type: 'draw' });
  g.turn.stage = 'play';
  g.act('B', { type: 'endTurn' });
  if (g.turn.stage === 'discard') g.act('B', { type: 'discard', cardIds: P(g, 'B').hand.slice(0, P(g, 'B').hand.length - 7).map((c) => c.id) });
  assert.strictEqual(g.current().id, 'B', 'A skipped');
  assert(jsn.dormant, 'still dormant');
  if (g.turn.stage === 'start') g.act('B', { type: 'draw' });
  g.turn.stage = 'play';
  g.act('B', { type: 'endTurn' });
  if (g.turn.stage === 'discard') g.act('B', { type: 'discard', cardIds: P(g, 'B').hand.slice(0, P(g, 'B').hand.length - 7).map((c) => c.id) });
  assert.strictEqual(g.current().id, 'A');
  assert(!jsn.dormant, 'awake on turn C');
});

test('Discard Dive No\'d: card stays in pile, only that turn skipped', () => {
  const g = setup({ discardDive: true, universalNo: true }, 2);
  const c = take(g, isMoney(10)); g.discard.push(c);
  hand(g, 'B', isAct('justSayNo'));
  g.turn.stage = 'start';
  g.act('A', { type: 'dive', cardId: c.id });
  g.act('B', { type: 'respond', chainId: g.window.chains[0].id, say: 'no' }); expire(g);
  assert(g.discard.includes(c)); assert.strictEqual(P(g, 'A').skip, 0); assert.strictEqual(g.current().id, 'B');
});

test('Hand Swipe: random hand card goes to thief, private log', () => {
  const g = setup({ handSwipe: true });
  const sly = hand(g, 'A', isAct('slyDeal'));
  const m = hand(g, 'B', isMoney(10));
  g.act('A', { type: 'play', cardId: sly.id, as: 'action', mode: 'hand', targetId: 'B' });
  assert(P(g, 'A').hand.includes(m));
  assert(!g.view('C').log.some((e) => e.text.includes('10M')), 'C does not see which card');
  assert(g.view('A').log.some((e) => e.text.includes('You swiped: 10M')));
});

test('Hand Swap: only the marked Forced Deal; hands swap (dormant cards go too)', () => {
  const g = setup({ handSwap: true });
  const plain = hand(g, 'A', isAct('forcedDeal', undefined) && ((c) => c.action === 'forcedDeal' && !c.special));
  assert.throws(() => g.act('A', { type: 'play', cardId: plain.id, as: 'action', mode: 'hands', targetId: 'B' }), /cannot Hand Swap/);
  const hs = hand(g, 'A', (c) => c.special === 'handSwap');
  const bcard = hand(g, 'B', isMoney(10)); bcard.dormant = { diver: 'B', wakeAt: 99 };
  g.act('A', { type: 'play', cardId: hs.id, as: 'action', mode: 'hands', targetId: 'B' });
  assert(P(g, 'A').hand.includes(bcard) && bcard.dormant);
  assert(P(g, 'B').hand.includes(plain));
});

test('Rent Lock: charged properties cannot move that turn; can add to the set and charge again', () => {
  const g = setup({ rentLock: true });
  const w = take(g, (c) => c.kind === 'wild' && c.colors !== 'any' && c.colors.includes('orange'));
  g.placeProperty(P(g, 'A'), w, 'orange');
  const r1 = hand(g, 'A', (c) => c.kind === 'rent' && c.rentColors !== 'any' && c.rentColors.includes('orange'));
  const r2 = hand(g, 'A', (c) => c.kind === 'rent' && c.rentColors !== 'any' && c.rentColors.includes('orange'));
  const o = hand(g, 'A', isProp('orange'));
  for (const id of ['B', 'C']) bank(g, id, isMoney(1));
  g.act('A', { type: 'play', cardId: r1.id, as: 'action', color: 'orange' });
  assert(!g.payments); // both auto-paid 1
  assert.throws(() => g.act('A', { type: 'moveWild', cardId: w.id, color: 'pink' }), /rent-locked/);
  g.act('A', { type: 'play', cardId: o.id, as: 'property' });
  for (const id of ['B', 'C']) bank(g, id, isMoney(5));
  g.act('A', { type: 'play', cardId: r2.id, as: 'action', color: 'orange' });
  assert.strictEqual(g.payments[0].amount, 3);
});

test('Standard JSN (Universal off): only the target, and the actor can counter', () => {
  const g = setup({});
  const debt = hand(g, 'A', isAct('debtCollector'));
  hand(g, 'C', isAct('justSayNo'));
  hand(g, 'B', isAct('justSayNo'));
  bank(g, 'B', isMoney(10)); bank(g, 'B', isMoney(1));
  hand(g, 'A', isAct('justSayNo'));
  g.act('A', { type: 'play', cardId: debt.id, as: 'action', targetId: 'B' });
  const k = g.window.chains[0].id;
  assert.throws(() => g.act('C', { type: 'respond', chainId: k, say: 'no' }), /can't respond/);
  g.act('B', { type: 'respond', chainId: k, say: 'no' });
  g.act('A', { type: 'respond', chainId: k, say: 'no' });
  assert(g.payments && g.payments[0].from === 'B');
});

test('Win: 3 complete sets ends the game', () => {
  const g = setup({});
  board(g, 'A', isProp('brown')); board(g, 'A', isProp('brown'));
  board(g, 'A', isProp('darkblue')); board(g, 'A', isProp('darkblue'));
  board(g, 'A', isProp('utility'));
  const u = hand(g, 'A', isProp('utility'));
  g.act('A', { type: 'play', cardId: u.id, as: 'property' });
  assert.strictEqual(g.phase, 'ended'); assert.strictEqual(g.winner, 'A');
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log('  ok  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); }
}
console.log(failed ? `${failed} failed` : `all ${tests.length} passed`);
process.exit(failed ? 1 : 0);
