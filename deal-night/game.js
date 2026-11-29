'use strict';
// Deal Night rules engine. Pure game logic, no networking.

const COLORS = {
  brown:     { name: 'Brown',      size: 2, rent: [1, 2],       build: true },
  lightblue: { name: 'Light Blue', size: 3, rent: [1, 2, 3],    build: true },
  pink:      { name: 'Pink',       size: 3, rent: [1, 2, 4],    build: true },
  orange:    { name: 'Orange',     size: 3, rent: [1, 3, 5],    build: true },
  red:       { name: 'Red',        size: 3, rent: [2, 3, 6],    build: true },
  yellow:    { name: 'Yellow',     size: 3, rent: [2, 4, 6],    build: true },
  green:     { name: 'Green',      size: 3, rent: [2, 4, 7],    build: true },
  darkblue:  { name: 'Dark Blue',  size: 2, rent: [3, 8],       build: true },
  railroad:  { name: 'Station',    size: 4, rent: [1, 2, 3, 4], build: false },
  utility:   { name: 'Utility',    size: 2, rent: [1, 2],       build: false },
};
const COLOR_KEYS = Object.keys(COLORS);

const RULES = {
  universalNo:    { name: 'Universal No',     desc: 'Any player can No any play (needs a Just Say No). No\'d cards go to the discard pile.' },
  freeBuildings:  { name: 'Free Buildings',   desc: 'Houses and hotels don\'t use up a play and can\'t be No\'d.' },
  bankWithdrawal: { name: 'Bank Withdrawal',  desc: 'Take a card from your bank back into your hand (uses 1 play).' },
  discardDive:    { name: 'Discard Dive',     desc: 'Instead of drawing, take any card from the discard pile. Your turn ends, your next turn is skipped, and the card is dormant until the turn after.' },
  handSwipe:      { name: 'Hand Swipe',       desc: 'Sly Deal can instead steal a random card from a player\'s hand.' },
  rentLock:       { name: 'Rent Lock',        desc: 'Properties you charged rent with can\'t be moved for the rest of that turn.' },
  propertyStrike: { name: 'Property Strike',  desc: 'One marked Wild Rent can be played so the target must pay with property only.' },
  doubleAnything: { name: 'Double Anything',  desc: 'Double the Rent also works on Debt Collector and It\'s My Birthday.' },
  stackDoubles:   { name: 'Stacking Doubles', desc: 'Double the Rents multiply: x2, x4, ...' },
  handSwap:       { name: 'Hand Swap',        desc: 'One marked Forced Deal can swap your whole hand with another player.' },
  moneyFirst:     { name: 'Money First',      desc: 'You must pay with money while you have any. If it isn\'t enough, all of it goes and the rest is paid in property.' },
  buildingLock:   { name: 'Building Lock',    desc: 'Once a set has a house, it is locked for the rest of the game and can only be paid or taken as a whole set.' },
};

const DEFAULT_SETTINGS = {
  universalNo: false, freeBuildings: false, bankWithdrawal: false, discardDive: false,
  handSwipe: false, rentLock: false, propertyStrike: false, doubleAnything: false,
  stackDoubles: false, handSwap: false, moneyFirst: false, buildingLock: false,
  noTimer: 30, autoPass: true, setsToWin: 3, handLimit: 7, playsPerTurn: 3,
};

function cleanSettings(s) {
  const out = { ...DEFAULT_SETTINGS };
  if (!s || typeof s !== 'object') return out;
  for (const k of Object.keys(RULES)) if (k in s) out[k] = !!s[k];
  out.autoPass = 'autoPass' in s ? !!s.autoPass : out.autoPass;
  const num = (v, lo, hi, d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  out.noTimer = num(s.noTimer, 5, 120, out.noTimer);
  out.setsToWin = num(s.setsToWin, 1, 6, out.setsToWin);
  out.handLimit = num(s.handLimit, 3, 15, out.handLimit);
  out.playsPerTurn = num(s.playsPerTurn, 1, 6, out.playsPerTurn);
  return out;
}

const ACTION_INFO = {
  dealBreaker:  { name: 'Deal Breaker',      value: 5, count: 2, text: 'Steal a complete set from any player (buildings included).' },
  justSayNo:    { name: 'Just Say No',       value: 4, count: 3, text: 'Cancel an action played against you.' },
  slyDeal:      { name: 'Sly Deal',          value: 3, count: 3, text: 'Steal a property that isn\'t part of a complete set.' },
  forcedDeal:   { name: 'Forced Deal',       value: 3, count: 3, text: 'Swap one of your properties with one of another player\'s (not from complete sets).' },
  debtCollector:{ name: 'Debt Collector',    value: 3, count: 3, text: 'One player pays you 5M.' },
  birthday:     { name: "It's My Birthday",  value: 2, count: 3, text: 'Every player pays you 2M.' },
  passGo:       { name: 'Pass Go',           value: 1, count: 10, text: 'Draw 2 cards.' },
  house:        { name: 'House',             value: 3, count: 3, text: 'Add to a complete set: +3M rent.' },
  hotel:        { name: 'Hotel',             value: 4, count: 2, text: 'Add to a complete set with a house: +4M rent.' },
  doubleRent:   { name: 'Double the Rent',   value: 1, count: 2, text: 'Doubles the next rent you charge this turn.' },
};

const PROPERTY_NAMES = {
  brown: ['Cinder Lane', 'Mudflat Row'],
  lightblue: ['Gull Street', 'Tidewater Ave', 'Harbor Walk'],
  pink: ['Rosewood Court', 'Petal Place', 'Blossom Way'],
  orange: ['Ember Road', 'Marigold Street', 'Copper Court'],
  red: ['Cardinal Ave', 'Brickyard Street', 'Scarlet Row'],
  yellow: ['Lemon Grove', 'Goldfinch Road', 'Saffron Street'],
  green: ['Fern Hollow', 'Mossbank Road', 'Evergreen Terrace'],
  darkblue: ['Sapphire Heights', 'Midnight Park'],
  railroad: ['North Station', 'South Station', 'East Station', 'West Station'],
  utility: ['Power Grid', 'Reservoir'],
};
const PROPERTY_VALUES = { brown: 1, lightblue: 1, pink: 2, orange: 2, red: 3, yellow: 3, green: 4, darkblue: 4, railroad: 2, utility: 2 };

function buildDeck() {
  const cards = [];
  let n = 0;
  const add = (c) => { c.id = 'c' + (++n); cards.push(c); };
  for (const [v, cnt] of [[1, 6], [2, 5], [3, 3], [4, 3], [5, 2], [10, 1]])
    for (let i = 0; i < cnt; i++) add({ kind: 'money', value: v, name: v + 'M' });
  for (const color of COLOR_KEYS)
    for (const name of PROPERTY_NAMES[color]) add({ kind: 'property', colors: [color], value: PROPERTY_VALUES[color], name });
  const wilds = [
    [['darkblue', 'green'], 4, 1], [['lightblue', 'brown'], 1, 1], [['orange', 'pink'], 2, 2],
    [['lightblue', 'railroad'], 4, 1], [['green', 'railroad'], 4, 1], [['utility', 'railroad'], 2, 1],
    [['red', 'yellow'], 3, 2],
  ];
  for (const [colors, value, cnt] of wilds)
    for (let i = 0; i < cnt; i++) add({ kind: 'wild', colors, value, name: 'Wild Property' });
  for (let i = 0; i < 2; i++) add({ kind: 'wild', colors: 'any', value: 0, name: 'Rainbow Wild' });
  for (const [action, info] of Object.entries(ACTION_INFO))
    for (let i = 0; i < info.count; i++) {
      const c = { kind: 'action', action, value: info.value, name: info.name };
      if (action === 'forcedDeal' && i === 0) c.special = 'handSwap';
      add(c);
    }
  for (let i = 0; i < 3; i++) {
    const c = { kind: 'rent', rentColors: 'any', value: 3, name: 'Wild Rent' };
    if (i === 0) c.special = 'propertyStrike';
    add(c);
  }
  for (const pair of [['darkblue', 'green'], ['red', 'yellow'], ['pink', 'orange'], ['lightblue', 'brown'], ['railroad', 'utility']])
    for (let i = 0; i < 2; i++) add({ kind: 'rent', rentColors: pair, value: 1, name: 'Rent' });
  return cards;
}

class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };

class Game {
  constructor(players, settings, opts = {}) {
    if (players.length < 2 || players.length > 5) fail('Need 2 to 5 players.');
    this.settings = cleanSettings(settings);
    this.rng = opts.rng || Math.random;
    this.clock = opts.clock || (() => Date.now());
    this.players = players.map((p) => ({ id: p.id, name: p.name, hand: [], bank: [], groups: [], turnsTaken: 0, skip: 0 }));
    this.deck = this.shuffle(buildDeck());
    this.discard = [];
    this.log = [];
    this.groupSeq = 0;
    this.seq = 0;
    this.window = null;
    this.payments = null;
    this.winner = null;
    this.phase = 'playing';
    this.turnIdx = Math.floor(this.rng() * this.players.length);
    this.turn = { serial: 0, stage: 'start', playsLeft: 0, armed: 0 };
    for (const p of this.players) this.drawCards(p, 5);
    this.addLog('Game started. House rules: ' + (Object.keys(RULES).filter((k) => this.settings[k]).map((k) => RULES[k].name).join(', ') || 'none') + '.');
    this.startTurn();
  }

  // ---------- helpers ----------
  shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  addLog(text, to, extra) {
    this.log.push({ n: ++this.seq, text, to: to || null, turn: this.turn ? this.turn.serial : 0, ...(extra || {}) });
    if (this.log.length > 400) this.log.shift();
  }
  player(id) { return this.players.find((p) => p.id === id) || fail('Unknown player.'); }
  current() { return this.players[this.turnIdx]; }
  others(p) { return this.players.filter((q) => q.id !== p.id); }
  label(c) {
    if (!c) return '?';
    if (c.kind === 'property') return `${c.name} (${COLORS[c.colors[0]].name})`;
    if (c.kind === 'wild') return c.colors === 'any' ? 'Rainbow Wild' : `Wild (${c.colors.map((k) => COLORS[k].name).join('/')})`;
    if (c.kind === 'rent') {
      const base = c.rentColors === 'any' ? 'Wild Rent' : `Rent (${c.rentColors.map((k) => COLORS[k].name).join('/')})`;
      return c.special === 'propertyStrike' && this.settings.propertyStrike ? base + ' [Property Strike]' : base;
    }
    if (c.kind === 'action' && c.special === 'handSwap' && this.settings.handSwap) return c.name + ' [Hand Swap]';
    return c.name;
  }
  isDormant(c) { return !!(c && c.dormant); }
  drawCards(p, n) {
    const got = [];
    for (let i = 0; i < n; i++) {
      if (!this.deck.length) {
        if (!this.discard.length) break;
        this.deck = this.shuffle(this.discard);
        this.discard = [];
        this.addLog('Draw pile reshuffled from the discard pile.');
      }
      const c = this.deck.pop();
      p.hand.push(c); got.push(c);
    }
    return got;
  }
  takeFromHand(p, cardId) {
    const i = p.hand.findIndex((c) => c.id === cardId);
    if (i < 0) fail('That card is not in your hand.');
    return p.hand.splice(i, 1)[0];
  }
  activeJSN(p) { return p.hand.find((c) => c.kind === 'action' && c.action === 'justSayNo' && !c.dormant); }

  // ----- board -----
  size(color) { return COLORS[color].size; }
  complete(g) { return g.cards.length >= this.size(g.color); }
  findGroupOfCard(p, cardId) {
    for (const g of p.groups) { const c = g.cards.find((x) => x.id === cardId); if (c) return { g, c }; }
    return null;
  }
  placeProperty(p, card, color) {
    let g = p.groups.find((x) => x.color === color && !x.locked && !this.complete(x));
    if (!g) { g = { id: 'g' + (++this.groupSeq), color, cards: [], house: null, hotel: null, locked: false }; p.groups.push(g); }
    g.cards.push(card);
    return g;
  }
  rentFor(g) {
    if (!g || !g.cards.length) return 0;
    const n = Math.min(g.cards.length, this.size(g.color));
    let r = COLORS[g.color].rent[n - 1];
    if (this.complete(g)) { if (g.house) r += 3; if (g.hotel) r += 4; }
    return r;
  }
  bestGroup(p, color) {
    let best = null;
    for (const g of p.groups) if (g.color === color && g.cards.length && (!best || this.rentFor(g) > this.rentFor(best))) best = g;
    return best;
  }
  normalize(p) {
    // buildings fall off incomplete (unlocked) sets; merge loose incomplete groups of the same color
    for (const g of p.groups) {
      if (g.locked) continue;
      if (!this.complete(g) || !g.house) {
        if (g.hotel) { p.bank.push(g.hotel); g.hotel = null; }
        if (!this.complete(g) && g.house) { p.bank.push(g.house); g.house = null; }
      }
    }
    const keep = [], loose = {};
    for (const g of p.groups) {
      if (!g.cards.length) { for (const b of [g.house, g.hotel]) if (b) p.bank.push(b); continue; }
      if (g.locked || this.complete(g)) keep.push(g);
      else (loose[g.color] = loose[g.color] || []).push(...g.cards);
    }
    p.groups = keep;
    for (const [color, cards] of Object.entries(loose)) for (const c of cards) this.placeProperty(p, c, color);
  }
  completeColors(p) { return new Set(p.groups.filter((g) => this.complete(g)).map((g) => g.color)); }
  checkWin() {
    if (this.phase !== 'playing') return;
    const order = [this.current(), ...this.others(this.current())];
    for (const p of order) {
      if (this.completeColors(p).size >= this.settings.setsToWin) {
        this.phase = 'ended'; this.winner = p.id; this.window = null; this.payments = null;
        this.addLog(`${p.name} wins with ${this.settings.setsToWin} complete sets!`, null, { icon: 'win', by: p.id });
        return true;
      }
    }
    return false;
  }

  // ---------- turn flow ----------
  startTurn() {
    if (this.phase !== 'playing') return;
    for (let guard = 0; guard < 20; guard++) {
      const p = this.current();
      this.turn = { serial: this.turn.serial + 1, stage: 'start', playsLeft: this.settings.playsPerTurn, armed: 0 };
      p.turnsTaken++;
      for (const q of this.players) for (const c of q.hand)
        if (c.dormant && c.dormant.diver === p.id && p.turnsTaken >= c.dormant.wakeAt) {
          delete c.dormant;
          this.addLog(`${this.label(c)} (from ${p.name}'s Discard Dive) is now active.`);
        }
      if (p.skip > 0) {
        p.skip--;
        this.addLog(`${p.name}'s turn is skipped.`, null, { icon: 'skip', by: p.id });
        this.turnIdx = (this.turnIdx + 1) % this.players.length;
        continue;
      }
      this.addLog(`${p.name}'s turn.`, null, { icon: 'turn', by: p.id });
      if (!(this.settings.discardDive && this.discard.length)) this.doDraw(p);
      return;
    }
  }
  doDraw(p) {
    const n = p.hand.length === 0 ? 5 : 2;
    this.drawCards(p, n);
    this.addLog(`${p.name} draws ${n}.`, null, { icon: 'draw', by: p.id });
    this.turn.stage = 'play';
  }
  nextTurn() {
    this.turnIdx = (this.turnIdx + 1) % this.players.length;
    this.startTurn();
  }
  busy() { return !!(this.window || this.payments); }
  mustBeTurn(p, stage) {
    if (this.phase !== 'playing') fail('The game is over.');
    if (this.current().id !== p.id) fail("It's not your turn.");
    if (this.busy()) fail('Wait for the current action to finish.');
    if (stage && this.turn.stage !== stage) fail(stage === 'play' ? 'You need to draw first.' : 'Not right now.');
  }

  // ---------- public entry ----------
  act(playerId, a) {
    if (!a || typeof a !== 'object') fail('Bad action.');
    const p = this.player(playerId);
    switch (a.type) {
      case 'draw': this.mustBeTurn(p, 'start'); this.doDraw(p); break;
      case 'dive': this.actDive(p, a); break;
      case 'play': this.actPlay(p, a); break;
      case 'withdraw': this.actWithdraw(p, a); break;
      case 'moveWild': this.actMoveWild(p, a); break;
      case 'endTurn': this.actEndTurn(p); break;
      case 'discard': this.actDiscard(p, a); break;
      case 'respond': this.actRespond(p, a); break;
      case 'pay': this.actPay(p, a); break;
      default: fail('Unknown action.');
    }
  }

  actDive(p, a) {
    this.mustBeTurn(p, 'start');
    if (!this.settings.discardDive) fail('Discard Dive is off.');
    const i = this.discard.findIndex((c) => c.id === a.cardId);
    if (i < 0) fail('That card is not in the discard pile.');
    const card = this.discard.splice(i, 1)[0];
    this.turn.stage = 'play'; this.turn.playsLeft = 0;
    this.addLog(`${p.name} dives into the discard pile for ${this.label(card)}.`, null, { card, by: p.id });
    this.beginPlay(p, { type: 'dive', card, targets: [] });
  }

  actWithdraw(p, a) {
    this.mustBeTurn(p, 'play');
    if (!this.settings.bankWithdrawal) fail('Bank Withdrawal is off.');
    if (this.turn.playsLeft <= 0) fail('No plays left.');
    const i = p.bank.findIndex((c) => c.id === a.cardId);
    if (i < 0) fail('That card is not in your bank.');
    const card = p.bank.splice(i, 1)[0];
    this.turn.playsLeft--;
    this.addLog(`${p.name} withdraws ${this.label(card)} from their bank.`, null, { card, by: p.id });
    this.beginPlay(p, { type: 'withdraw', card, targets: [] });
  }

  actMoveWild(p, a) {
    this.mustBeTurn(p, 'play');
    const f = this.findGroupOfCard(p, a.cardId);
    if (!f || f.c.kind !== 'wild') fail('Pick a wild card on your board.');
    const { g, c } = f;
    const color = a.color;
    if (!COLORS[color]) fail('Bad color.');
    if (c.colors !== 'any' && !c.colors.includes(color)) fail("That wild can't be that color.");
    if (color === g.color) fail('It is already that color.');
    if (g.locked) fail('That set is locked (Building Lock).');
    if (this.settings.rentLock && c.rentLockTurn === this.turn.serial) fail('That card is rent-locked this turn (Rent Lock).');
    g.cards.splice(g.cards.indexOf(c), 1);
    this.placeProperty(p, c, color);
    this.normalize(p);
    this.addLog(`${p.name} moves a wild to ${COLORS[color].name}.`);
    this.checkWin();
  }

  actEndTurn(p) {
    this.mustBeTurn(p, 'play');
    if (p.hand.length > this.settings.handLimit) { this.turn.stage = 'discard'; return; }
    this.addLog(`${p.name} ends their turn.`, null, { icon: 'end', by: p.id });
    this.nextTurn();
  }

  actDiscard(p, a) {
    this.mustBeTurn(p, 'discard');
    const need = p.hand.length - this.settings.handLimit;
    const ids = Array.isArray(a.cardIds) ? [...new Set(a.cardIds)] : [];
    if (ids.length !== need) fail(`Discard exactly ${need} card(s).`);
    for (const id of ids) if (!p.hand.some((c) => c.id === id)) fail('Card not in hand.');
    for (const id of ids) this.discard.push(this.takeFromHand(p, id));
    this.addLog(`${p.name} discards ${need} card(s) and ends their turn.`, null, { icon: 'end', by: p.id });
    this.nextTurn();
  }

  // ---------- playing cards ----------
  actPlay(p, a) {
    this.mustBeTurn(p, 'play');
    const card = p.hand.find((c) => c.id === a.cardId) || fail('That card is not in your hand.');
    if (card.dormant) fail('That card is dormant (Discard Dive).');
    const S = this.settings;
    const isBuilding = card.kind === 'action' && (card.action === 'house' || card.action === 'hotel') && a.as === 'action';
    const free = isBuilding && S.freeBuildings;
    if (!free && this.turn.playsLeft <= 0) fail('No plays left this turn.');
    let play;
    if (a.as === 'bank') {
      if (card.kind === 'property' || card.kind === 'wild') fail("Properties can't be banked.");
      play = { type: 'bank', card, targets: [] };
    } else if (a.as === 'property') {
      if (card.kind !== 'property' && card.kind !== 'wild') fail('Not a property.');
      const color = card.kind === 'property' ? card.colors[0] : a.color;
      if (!COLORS[color]) fail('Pick a color.');
      if (card.kind === 'wild' && card.colors !== 'any' && !card.colors.includes(color)) fail("That wild can't be that color.");
      play = { type: 'property', card, color, targets: [] };
    } else if (a.as === 'action') {
      play = this.buildActionPlay(p, card, a);
    } else fail('Choose how to play the card.');
    this.takeFromHand(p, card.id);
    if (!free) this.turn.playsLeft--;
    play.free = free;
    this.addLog(this.describePlay(p, play), null, { card, by: p.id });
    this.beginPlay(p, play);
  }

  buildActionPlay(p, card, a) {
    const S = this.settings;
    const target = () => {
      const t = this.players.find((q) => q.id === a.targetId);
      if (!t || t.id === p.id) fail('Pick another player.');
      return t;
    };
    if (card.kind === 'rent') {
      const strike = a.mode === 'strike';
      if (strike && !(S.propertyStrike && card.special === 'propertyStrike')) fail('This card cannot be a Property Strike.');
      const color = a.color;
      if (!COLORS[color]) fail('Pick a color to charge.');
      if (card.rentColors !== 'any' && !card.rentColors.includes(color)) fail("This rent card doesn't cover that color.");
      if (!this.bestGroup(p, color)) fail('You have no properties of that color.');
      if (card.rentColors === 'any') return { type: strike ? 'strike' : 'rent', card, color, targets: [target().id] };
      return { type: 'rent', card, color, targets: this.others(p).map((q) => q.id) };
    }
    if (card.kind !== 'action') fail('That card has no action.');
    switch (card.action) {
      case 'justSayNo': fail('Just Say No is played in response to an action (or bank it).');
      case 'passGo': return { type: 'passGo', card, targets: [] };
      case 'doubleRent':
        if (!S.stackDoubles && this.turn.armed >= 1) fail('Stacking Doubles is off: only one Double the Rent per rent.');
        return { type: 'double', card, targets: [] };
      case 'house': case 'hotel': {
        const g = p.groups.find((x) => x.id === a.groupId) || fail('Pick one of your sets.');
        this.checkBuild(g, card.action);
        return { type: 'build', card, groupId: g.id, targets: [] };
      }
      case 'debtCollector': return { type: 'debt', card, targets: [target().id] };
      case 'birthday': return { type: 'birthday', card, targets: this.others(p).map((q) => q.id) };
      case 'slyDeal': {
        const t = target();
        if (a.mode === 'hand') {
          if (!S.handSwipe) fail('Hand Swipe is off.');
          if (!t.hand.length) fail('That player has no cards in hand.');
          return { type: 'swipe', card, targets: [t.id] };
        }
        const f = this.findGroupOfCard(t, a.targetCardId) || fail('Pick a property of theirs.');
        if (this.complete(f.g) || f.g.locked) fail("You can't take from a complete set.");
        return { type: 'sly', card, targetCardId: f.c.id, targets: [t.id] };
      }
      case 'forcedDeal': {
        const t = target();
        if (a.mode === 'hands') {
          if (!(S.handSwap && card.special === 'handSwap')) fail('This card cannot Hand Swap.');
          return { type: 'handSwap', card, targets: [t.id] };
        }
        const mine = this.findGroupOfCard(p, a.myCardId) || fail('Pick one of your properties to give.');
        if (this.complete(mine.g) || mine.g.locked) fail("You can't give from a complete set.");
        if (S.rentLock && mine.c.rentLockTurn === this.turn.serial) fail('That card is rent-locked this turn.');
        const theirs = this.findGroupOfCard(t, a.targetCardId) || fail('Pick a property of theirs.');
        if (this.complete(theirs.g) || theirs.g.locked) fail("You can't take from a complete set.");
        return { type: 'forced', card, myCardId: mine.c.id, targetCardId: theirs.c.id, targets: [t.id] };
      }
      case 'dealBreaker': {
        const t = target();
        const g = t.groups.find((x) => x.id === a.groupId) || fail('Pick one of their sets.');
        if (!this.complete(g)) fail('Deal Breaker needs a complete set.');
        return { type: 'dealBreaker', card, groupId: g.id, targets: [t.id] };
      }
    }
    fail('Unknown action card.');
  }

  checkBuild(g, kind) {
    if (!COLORS[g.color].build) fail("Stations and utilities can't have buildings.");
    if (!this.complete(g)) fail('Buildings need a complete set.');
    if (kind === 'house' && g.house) fail('That set already has a house.');
    if (kind === 'hotel' && !g.house) fail('A hotel needs a house first.');
    if (kind === 'hotel' && g.hotel) fail('That set already has a hotel.');
  }

  describePlay(p, play) {
    const name = (id) => this.player(id).name;
    const c = this.label(play.card);
    switch (play.type) {
      case 'bank': return `${p.name} banks ${c}.`;
      case 'property': return `${p.name} plays ${c}${play.card.kind === 'wild' ? ' as ' + COLORS[play.color].name : ''}.`;
      case 'passGo': return `${p.name} plays Pass Go.`;
      case 'double': return `${p.name} plays Double the Rent.`;
      case 'build': return `${p.name} plays a ${play.card.name}.`;
      case 'rent': return `${p.name} charges ${COLORS[play.color].name} rent to ${play.targets.map(name).join(', ')}.`;
      case 'strike': return `${p.name} plays a Property Strike (${COLORS[play.color].name}) on ${name(play.targets[0])}.`;
      case 'debt': return `${p.name} plays Debt Collector on ${name(play.targets[0])}.`;
      case 'birthday': return `${p.name} plays It's My Birthday!`;
      case 'swipe': return `${p.name} plays Sly Deal (Hand Swipe) on ${name(play.targets[0])}.`;
      case 'sly': return `${p.name} plays Sly Deal on ${name(play.targets[0])}.`;
      case 'forced': return `${p.name} plays Forced Deal on ${name(play.targets[0])}.`;
      case 'handSwap': return `${p.name} plays Hand Swap on ${name(play.targets[0])}.`;
      case 'dealBreaker': return `${p.name} plays Deal Breaker on ${name(play.targets[0])}.`;
    }
    return `${p.name} plays ${c}.`;
  }

  // ---------- response windows ----------
  beginPlay(p, play) {
    const S = this.settings;
    const now = this.clock();
    let chains = [];
    if (S.universalNo && !play.free) chains = [{ id: 'k' + (++this.seq), scope: null, nos: [], allowed: [], deadline: now + S.noTimer * 1000 }];
    else if (!S.universalNo && play.targets.length) chains = play.targets.map((t) => ({ id: 'k' + (++this.seq), scope: t, nos: [], allowed: [], deadline: now + S.noTimer * 1000 }));
    this.window = { id: 'w' + (++this.seq), actorId: p.id, play, chains, universal: S.universalNo };
    this.maybeResolve();
  }
  chainEligible(chain) {
    const w = this.window;
    let ids;
    if (w.universal) {
      const last = chain.nos.length ? chain.nos[chain.nos.length - 1].by : w.actorId;
      ids = this.players.map((q) => q.id).filter((id) => id !== last);
    } else {
      ids = [chain.nos.length % 2 === 0 ? chain.scope : w.actorId];
    }
    ids = ids.filter((id) => !chain.allowed.includes(id));
    if (this.settings.autoPass) ids = ids.filter((id) => this.activeJSN(this.player(id)));
    return ids;
  }
  chainOpen(chain, now) { return now < chain.deadline && this.chainEligible(chain).length > 0; }
  actRespond(p, a) {
    const w = this.window;
    if (!w) fail('Nothing to respond to.');
    const chain = w.chains.find((k) => k.id === a.chainId) || fail('That prompt is over.');
    const now = this.clock();
    if (!this.chainOpen(chain, now)) fail('That prompt is over.');
    if (!this.chainEligible(chain).includes(p.id)) fail("You can't respond to this right now.");
    if (a.say === 'no') {
      const jsn = (a.cardId && p.hand.find((c) => c.id === a.cardId && c.action === 'justSayNo' && !c.dormant)) || this.activeJSN(p);
      if (!jsn) fail('You need a Just Say No card.');
      this.discard.push(this.takeFromHand(p, jsn.id));
      chain.nos.push({ by: p.id });
      chain.allowed = [];
      chain.deadline = now + this.settings.noTimer * 1000;
      const odd = chain.nos.length % 2 === 1;
      this.addLog(`${p.name} says NO!` + (odd ? '' : ' (the play is back on)'), null, { card: jsn, by: p.id });
    } else {
      if (!chain.allowed.includes(p.id)) chain.allowed.push(p.id);
    }
    this.maybeResolve();
  }
  tick() {
    if (this.window) return this.maybeResolve();
    return false;
  }
  maybeResolve() {
    const w = this.window;
    if (!w) return false;
    const now = this.clock();
    if (w.chains.some((k) => this.chainOpen(k, now))) return false;
    this.window = null;
    const blocked = new Set(w.chains.filter((k) => k.nos.length % 2 === 1).map((k) => k.scope));
    const cancelled = w.universal ? blocked.size > 0 : false;
    const exempt = w.universal ? new Set() : blocked;
    this.resolve(this.player(w.actorId), w.play, cancelled, exempt);
    return true;
  }

  resolve(p, play, cancelled, exempt) {
    const S = this.settings;
    const card = play.card;
    if (cancelled) {
      if (play.type === 'dive') {
        this.discard.push(card);
        this.addLog(`${p.name}'s Discard Dive was No'd. The card stays in the discard pile and their turn ends.`);
        this.nextTurn();
        return;
      }
      this.discard.push(card);
      this.addLog(`${this.label(card)} was No'd and goes to the discard pile.`);
      return;
    }
    for (const t of exempt) this.addLog(`${this.player(t).name} is protected by Just Say No.`);
    const live = play.targets.filter((t) => !exempt.has(t)).map((t) => this.player(t));
    const consumeMult = (applies) => {
      if (!applies) return 1;
      const m = 2 ** this.turn.armed;
      this.turn.armed = 0;
      return m;
    };
    switch (play.type) {
      case 'bank': p.bank.push(card); break;
      case 'withdraw': p.hand.push(card); break;
      case 'dive':
        card.dormant = { diver: p.id, wakeAt: p.turnsTaken + 2 };
        p.hand.push(card);
        p.skip += 1;
        this.addLog(`${p.name} takes ${this.label(card)}. It stays dormant until their turn after next.`);
        this.nextTurn();
        return;
      case 'property': this.placeProperty(p, card, play.color); break;
      case 'passGo': this.discard.push(card); this.drawCards(p, 2); break;
      case 'double': this.discard.push(card); this.turn.armed++; break;
      case 'build': {
        const g = p.groups.find((x) => x.id === play.groupId);
        let ok = !!g;
        try { if (g) this.checkBuild(g, card.action); } catch (e) { ok = false; }
        if (!ok) { p.bank.push(card); this.addLog(`The ${card.name} couldn't be placed and went to the bank.`); break; }
        g[card.action] = card;
        if (S.buildingLock && !g.locked) { g.locked = true; this.addLog(`${p.name}'s ${COLORS[g.color].name} set is now locked.`); }
        break;
      }
      case 'rent': case 'strike': {
        this.discard.push(card);
        const g = this.bestGroup(p, play.color);
        const mult = consumeMult(true);
        const amount = this.rentFor(g) * mult;
        if (S.rentLock && g) for (const c of g.cards) c.rentLockTurn = this.turn.serial;
        if (mult > 1) this.addLog(`Rent is x${mult}!`);
        this.requestPayments(p, live, amount, play.type === 'strike' ? 'property' : 'normal');
        break;
      }
      case 'debt': case 'birthday': {
        this.discard.push(card);
        const mult = consumeMult(S.doubleAnything && this.turn.armed > 0);
        if (mult > 1) this.addLog(`Doubled: x${mult}!`);
        this.requestPayments(p, live, (play.type === 'debt' ? 5 : 2) * mult, 'normal');
        break;
      }
      case 'swipe': {
        this.discard.push(card);
        const t = live[0];
        if (t && t.hand.length) {
          const c = t.hand.splice(Math.floor(this.rng() * t.hand.length), 1)[0];
          p.hand.push(c);
          this.addLog(`${p.name} swipes a random card from ${t.name}'s hand.` + (c.dormant ? ` It's the dormant ${this.label(c)}.` : ''));
          this.addLog(`You swiped: ${this.label(c)}.`, [p.id]);
          this.addLog(`${p.name} swiped your ${this.label(c)}.`, [t.id]);
        }
        break;
      }
      case 'sly': {
        this.discard.push(card);
        const t = live[0];
        const f = t && this.findGroupOfCard(t, play.targetCardId);
        if (f && !this.complete(f.g) && !f.g.locked) {
          f.g.cards.splice(f.g.cards.indexOf(f.c), 1);
          this.placeProperty(p, f.c, f.g.color);
          this.normalize(t); this.normalize(p);
          this.addLog(`${p.name} steals ${this.label(f.c)} from ${t.name}.`);
        }
        break;
      }
      case 'forced': {
        this.discard.push(card);
        const t = live[0];
        const a = t && this.findGroupOfCard(p, play.myCardId);
        const b = t && this.findGroupOfCard(t, play.targetCardId);
        if (a && b) {
          a.g.cards.splice(a.g.cards.indexOf(a.c), 1);
          b.g.cards.splice(b.g.cards.indexOf(b.c), 1);
          this.placeProperty(t, a.c, a.g.color);
          this.placeProperty(p, b.c, b.g.color);
          this.normalize(t); this.normalize(p);
          this.addLog(`${p.name} swaps ${this.label(a.c)} for ${t.name}'s ${this.label(b.c)}.`);
        }
        break;
      }
      case 'handSwap': {
        this.discard.push(card);
        const t = live[0];
        if (t) { [p.hand, t.hand] = [t.hand, p.hand]; this.addLog(`${p.name} and ${t.name} swap hands!`); }
        break;
      }
      case 'dealBreaker': {
        this.discard.push(card);
        const t = live[0];
        const g = t && t.groups.find((x) => x.id === play.groupId);
        if (g && this.complete(g)) {
          t.groups.splice(t.groups.indexOf(g), 1);
          p.groups.push(g);
          this.addLog(`${p.name} takes ${t.name}'s ${COLORS[g.color].name} set!`);
        }
        break;
      }
    }
    this.checkWin();
  }

  // ---------- payments ----------
  assets(p, mode) {
    const items = [];
    if (mode !== 'property') for (const c of p.bank) items.push({ kind: 'bank', id: c.id, value: c.value });
    for (const g of p.groups) {
      if (g.locked) {
        const v = g.cards.reduce((s, c) => s + c.value, 0) + (g.house ? g.house.value : 0) + (g.hotel ? g.hotel.value : 0);
        items.push({ kind: 'group', id: g.id, value: v });
        continue;
      }
      for (const c of g.cards) if (c.value > 0) items.push({ kind: 'card', id: c.id, value: c.value });
      if (g.house) items.push({ kind: 'house', id: g.id, value: g.house.value });
      if (g.hotel) items.push({ kind: 'hotel', id: g.id, value: g.hotel.value });
    }
    return items;
  }
  requestPayments(to, payers, amount, mode) {
    if (amount <= 0) return;
    const list = payers.map((q) => ({ id: 'p' + (++this.seq), from: q.id, to: to.id, amount, mode }));
    this.payments = list;
    for (const pay of [...list]) {
      const from = this.player(pay.from);
      const all = this.assets(from, mode);
      const total = all.reduce((s, x) => s + x.value, 0);
      if (total <= amount) this.settle(pay, all, total < amount ? ' (everything they had)' : '');
      if (this.phase !== 'playing') return;
    }
    if (this.payments && !this.payments.length) this.payments = null;
  }
  validatePayment(p, pay, picks) {
    const all = this.assets(p, pay.mode);
    const key = (x) => x.kind + ':' + x.id;
    const map = new Map(all.map((x) => [key(x), x]));
    const chosen = [];
    for (const it of picks || []) {
      const x = map.get(it && it.kind + ':' + it.id);
      if (!x) fail('You picked something you can\'t pay with.');
      if (!chosen.includes(x)) chosen.push(x);
    }
    // hotel can't be paid while house stays without it being removed? allowed; normalize handles it.
    const sum = (xs) => xs.reduce((s, x) => s + x.value, 0);
    const total = sum(chosen);
    const everything = chosen.length === all.length;
    if (pay.mode === 'normal' && this.settings.moneyFirst) {
      const bank = all.filter((x) => x.kind === 'bank');
      const bankTotal = sum(bank);
      if (bankTotal >= pay.amount) {
        if (chosen.some((x) => x.kind !== 'bank')) fail('Money First: you have enough money, so pay from your bank.');
      } else if (bank.some((b) => !chosen.includes(b))) fail('Money First: all your money must go before any property.');
    }
    if (total < pay.amount && !everything) fail(`That's only ${total}M of ${pay.amount}M.`);
    return chosen;
  }
  actPay(p, a) {
    if (!this.payments) fail('You don\'t owe anything.');
    const pay = this.payments.find((x) => x.from === p.id) || fail('You don\'t owe anything.');
    const chosen = this.validatePayment(p, pay, a.items);
    this.settle(pay, chosen, '');
  }
  settle(pay, chosen, note) {
    const from = this.player(pay.from), to = this.player(pay.to);
    const parts = [];
    let total = 0;
    // buildings first, then cards, then locked groups, then bank
    const order = { house: 0, hotel: 0, card: 1, group: 2, bank: 3 };
    for (const x of [...chosen].sort((a, b) => order[a.kind] - order[b.kind])) {
      total += x.value;
      if (x.kind === 'bank') {
        const i = from.bank.findIndex((c) => c.id === x.id);
        const c = from.bank.splice(i, 1)[0]; to.bank.push(c); parts.push(this.label(c));
      } else if (x.kind === 'house' || x.kind === 'hotel') {
        const g = from.groups.find((y) => y.id === x.id);
        const c = g[x.kind]; g[x.kind] = null; to.bank.push(c); parts.push(c.name);
      } else if (x.kind === 'card') {
        const f = this.findGroupOfCard(from, x.id);
        f.g.cards.splice(f.g.cards.indexOf(f.c), 1);
        this.placeProperty(to, f.c, f.g.color); parts.push(this.label(f.c));
      } else if (x.kind === 'group') {
        const g = from.groups.find((y) => y.id === x.id);
        from.groups.splice(from.groups.indexOf(g), 1); to.groups.push(g);
        parts.push(`the whole locked ${COLORS[g.color].name} set`);
      }
    }
    this.normalize(from); this.normalize(to);
    this.addLog(`${from.name} pays ${to.name} ${total}M${parts.length ? ': ' + parts.join(', ') : ''}${note}.`, null, { icon: 'pay', by: from.id });
    this.payments = this.payments.filter((x) => x !== pay);
    if (!this.payments.length) this.payments = null;
    this.checkWin();
  }

  // ---------- views ----------
  view(forId) {
    const S = this.settings;
    const now = this.clock();
    const w = this.window;
    return {
      phase: this.phase,
      me: forId,
      settings: S,
      winner: this.winner,
      deckCount: this.deck.length,
      discard: this.discard,
      turn: { playerId: this.current().id, ...this.turn },
      players: this.players.map((p) => ({
        id: p.id, name: p.name, handCount: p.hand.length,
        hand: p.id === forId ? p.hand : p.hand.filter((c) => c.dormant),
        bank: p.bank, groups: p.groups, skip: p.skip,
        complete: this.completeColors(p).size,
      })),
      window: w && {
        id: w.id, actorId: w.actorId, universal: w.universal,
        play: { type: w.play.type, card: w.play.card, color: w.play.color, targets: w.play.targets, groupId: w.play.groupId, targetCardId: w.play.targetCardId, myCardId: w.play.myCardId, text: this.describePlay(this.player(w.actorId), w.play) },
        chains: w.chains.map((k) => ({ id: k.id, scope: k.scope, nos: k.nos, remainingMs: Math.max(0, k.deadline - now), open: this.chainOpen(k, now), eligible: this.chainEligible(k) })),
      },
      payments: this.payments && this.payments.map((x) => ({ ...x })),
      myAssets: this.payments && this.payments.some((x) => x.from === forId) ? this.assets(this.player(forId), this.payments.find((x) => x.from === forId).mode) : null,
      log: this.log.filter((e) => !e.to || e.to.includes(forId)).slice(-150),
    };
  }
}

function trackKey(c) {
  if (c.kind === 'action') return c.action;
  if (c.kind === 'rent') return c.rentColors === 'any' ? 'wildRent' : 'rent:' + c.rentColors.join('-');
  return null;
}
const TRACK_TOTALS = {};
for (const c of buildDeck()) { const k = trackKey(c); if (k) TRACK_TOTALS[k] = (TRACK_TOTALS[k] || 0) + 1; }

module.exports = { trackKey, TRACK_TOTALS, Game, GameError, COLORS, RULES, DEFAULT_SETTINGS, ACTION_INFO, cleanSettings, buildDeck };
