// The party "server", run inside the host's browser. Every player (the host included) talks to it
// with plain message objects; it keeps the lobby, starts races, hands out items and decides results.
import { cleanName, isOffensive } from './names.js?v=s8';

const MAX_PLAYERS = 8;
const MODES = ['race', 'fun', 'elim'];
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const BODIES = ['racer', 'muscle', 'buggy', 'formula', 'truck'];

const num = (v, fallback = 0) => {
  const f = Number(v);
  return Number.isFinite(f) && Math.abs(f) < 1e7 ? f : fallback;
};

function weightedPick(table) {
  const entries = Object.entries(table);
  let r = Math.random() * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [kind, w] of entries) if ((r -= w) < 0) return kind;
  return entries[0][0];
}

export class PartyRoom {
  constructor(code) {
    this.code = code;
    this.players = new Map();
    this.hostId = null;
    this.state = 'lobby';
    this.settings = { map: 'meadow', mode: 'fun', laps: 3 };
    this.boxes = [];
    this.hazards = new Map();
    this.hazardId = 0;
    this.racers = [];
    this.finishOrder = [];
    this.raceId = 0;
    this.endTimer = null;
    this.race = null;
    // Elimination: the racers knocked out so far (first out first), the next lap that knocks one out, the lap length
    this.out = [];
    this.elimLap = 1;
    this.elimDone = false;
    this.lapLength = 0;
    this.nextId = 0;
  }

  get isFull() { return this.players.size >= MAX_PLAYERS; }

  // send(message) delivers to that player's browser
  addPlayer(send) {
    const p = { id: String(++this.nextId), send, name: 'Racer', color: '#ff4757', body: 'racer', item: null, tp: -1e9, finished: false, time: null, lastSeen: Date.now() };
    this.players.set(p.id, p);
    if (!this.hostId) this.hostId = p.id;
    return p;
  }

  join(p, m) {
    this.setProfile(p, m);
    p.send({ t: 'joined', you: p.id, room: this.snapshot() });
    this.broadcastRoom();
  }

  removePlayer(id) {
    if (!this.players.delete(id)) return;
    this.broadcast({ t: 'left', id });
    this.broadcastRoom();
    this.checkEnd();
  }

  snapshot() {
    const snap = {
      code: this.code, hostId: this.hostId, state: this.state, settings: this.settings,
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, body: p.body })),
    };
    if (this.state === 'racing' && this.race) snap.race = { ...this.race, boxes: this.boxes };
    return snap;
  }

  broadcast(msg, skip) {
    for (const p of this.players.values()) if (p !== skip) p.send(msg);
  }

  broadcastRoom() { this.broadcast({ t: 'room', room: this.snapshot() }); }

  setProfile(p, m) {
    // the host re-checks names, so a modified client still can't show a bad name to the party
    const name = cleanName(m.name).slice(0, 16);
    p.name = name && !isOffensive(name) ? name : 'Racer';
    if (COLOR_RE.test(String(m.color || ''))) p.color = m.color;
    if (BODIES.includes(m.body)) p.body = m.body;
  }

  rollItem(p) {
    const racers = this.racers.map((id) => this.players.get(id)).filter(Boolean).sort((a, b) => b.tp - a.tp);
    const rank = Math.max(0, racers.indexOf(p));
    const frac = racers.length > 1 ? rank / (racers.length - 1) : 0;
    if (frac < 0.34) return weightedPick({ oil: 35, shield: 25, boost: 25, bomb: 15 });
    if (frac < 0.67) return weightedPick({ boost: 30, bomb: 30, oil: 20, shield: 10, zap: 10 });
    return weightedPick({ boost: 35, zap: 25, bomb: 25, shield: 15 });
  }

  startRace() {
    const s = this.settings;
    this.raceId++;
    this.state = 'racing';
    const racers = [...this.players.values()].sort(() => Math.random() - 0.5);
    this.racers = racers.map((p) => p.id);
    racers.forEach((p) => Object.assign(p, { item: null, tp: -1e9, finished: false, time: null }));
    const map = MAPS.find((m) => m.id === s.map);
    this.boxes = s.mode === 'fun' ? new Array(map.boxes.length * 3).fill(true) : [];
    this.hazards.clear();
    this.finishOrder = [];
    clearTimeout(this.endTimer);
    // Elimination lasts one lap per racer after the first: each lap knocks one out, until one is left.
    // (Alone, it is a normal race.)
    const elim = s.mode === 'elim' && this.racers.length > 1;
    this.out = [];
    this.elimLap = 1;
    this.elimDone = false;
    this.lapLength = elim ? getTrack(map).length : 0;
    this.race = { map: s.map, mode: s.mode, laps: elim ? this.racers.length - 1 : s.laps, grid: this.racers };
    this.broadcast({ t: 'start', ...this.race, delay: 4000 });
    this.broadcastRoom();
  }

  endRace(raceId) {
    if (this.state !== 'racing' || this.raceId !== raceId) return;
    clearTimeout(this.endTimer);
    this.state = 'results';
    const entry = (p) => ({ id: p.id, name: p.name, color: p.color, time: p.time });
    if (this.lapLength) {
      // winner, then the racers knocked out, last out first (each with the lap they went out on)
      const alive = this.alive().map((p) => ({ ...entry(p), time: null, win: true }));
      const out = this.out.map((o) => this.players.get(o.id) && { ...entry(this.players.get(o.id)), time: null, elim: o.lap }).filter(Boolean).reverse();
      this.broadcast({ t: 'results', order: [...alive, ...out] });
      this.broadcastRoom();
      return;
    }
    const order = this.finishOrder.map((id) => this.players.get(id)).filter(Boolean).map(entry);
    const rest = this.racers.filter((id) => this.players.has(id) && !this.finishOrder.includes(id))
      .map((id) => this.players.get(id)).sort((a, b) => b.tp - a.tp);
    rest.forEach((p) => order.push({ ...entry(p), time: null }));
    this.broadcast({ t: 'results', order });
    this.broadcastRoom();
  }

  // Elimination: racers still in, and whether the lap knocks someone out yet.
  alive() {
    return this.racers.filter((id) => this.players.has(id) && !this.out.some((o) => o.id === id)).map((id) => this.players.get(id));
  }

  checkElim() {
    if (this.state !== 'racing' || !this.lapLength || this.elimDone) return;
    let alive = this.alive();
    while (alive.length > 1) {
      // once everyone but one has finished this lap, the one still on it is out
      const line = this.elimLap * this.lapLength;
      if (alive.filter((p) => p.tp >= line).length < alive.length - 1) break;
      const loser = alive.reduce((a, b) => (b.tp < a.tp ? b : a));
      this.out.push({ id: loser.id, lap: this.elimLap });
      this.broadcast({ t: 'out', id: loser.id, place: alive.length, lap: this.elimLap });
      this.elimLap++;
      alive = this.alive();
    }
    if (alive.length <= 1) {
      this.elimDone = true; // the end is scheduled once (position updates keep coming)
      const raceId = this.raceId;
      if (alive[0] && !alive[0].finished) {
        alive[0].finished = true;
        this.broadcast({ t: 'finished', id: alive[0].id, place: 1, time: null });
      }
      clearTimeout(this.endTimer);
      this.endTimer = setTimeout(() => this.endRace(raceId), 3000);
    }
  }

  checkEnd() {
    if (this.state !== 'racing') return;
    if (this.lapLength) { this.checkElim(); return; }
    const active = this.racers.filter((id) => this.players.has(id));
    if (!active.length || active.every((id) => this.players.get(id).finished)) {
      const raceId = this.raceId;
      setTimeout(() => this.endRace(raceId), 1500);
    }
  }

  handle(p, m) {
    if (!m || typeof m !== 'object' || !this.players.has(p.id)) return;
    p.lastSeen = Date.now();
    const isHost = this.hostId === p.id;
    const t = m.t;

    if (t === 'ping') return;
    if (t === 'profile') { this.setProfile(p, m); this.broadcastRoom(); return; }
    if (t === 'settings' && isHost && this.state !== 'racing') {
      const s = this.settings;
      if (MAPS.some((x) => x.id === m.map)) s.map = m.map;
      if (MODES.includes(m.mode)) s.mode = m.mode;
      const laps = Math.trunc(num(m.laps, s.laps));
      if (laps >= 1 && laps <= 5) s.laps = laps;
      this.broadcastRoom();
      return;
    }
    if (t === 'start' && isHost && this.state !== 'racing') { this.startRace(); return; }
    if (t === 'lobby' && isHost && this.state === 'results') { this.state = 'lobby'; this.broadcastRoom(); return; }
    if (this.state !== 'racing') return;

    if (t === 's') {
      p.tp = num(m.tp, p.tp);
      if (this.lapLength) this.checkElim();
      this.broadcast({ t: 's', id: p.id, x: num(m.x), y: num(m.y), a: num(m.a), vx: num(m.vx), vy: num(m.vy), tp: num(m.tp), z: m.z == null ? undefined : num(m.z), f: Math.trunc(num(m.f)) }, p);
    } else if (t === 'pickup') {
      const bid = Math.trunc(num(m.bid, -1));
      const valid = bid >= 0 && bid < this.boxes.length;
      if (valid && this.boxes[bid] && p.item === null && !p.finished) {
        this.boxes[bid] = false;
        p.item = this.rollItem(p);
        p.send({ t: 'item', kind: p.item });
        this.broadcast({ t: 'box', bid, on: false });
        const raceId = this.raceId;
        setTimeout(() => {
          if (this.raceId !== raceId || this.state !== 'racing') return;
          this.boxes[bid] = true;
          this.broadcast({ t: 'box', bid, on: true });
        }, 5000);
      } else {
        p.send({ t: 'box', bid, on: valid && this.boxes[bid] });
      }
    } else if (t === 'use') {
      if (!m.kind || m.kind !== p.item) return;
      p.item = null;
      const out = { t: 'used', id: p.id, kind: m.kind, x: num(m.x), y: num(m.y), vx: num(m.vx), vy: num(m.vy) };
      if (m.kind === 'oil') {
        out.hid = ++this.hazardId;
        this.hazards.set(out.hid, true);
        if (this.hazards.size > 24) {
          const oldest = this.hazards.keys().next().value;
          this.hazards.delete(oldest);
          this.broadcast({ t: 'gone', hid: oldest });
        }
      }
      this.broadcast(out);
    } else if (t === 'hit') {
      const hid = Math.trunc(num(m.hid, -1));
      if (this.hazards.delete(hid)) this.broadcast({ t: 'gone', hid });
    } else if (t === 'finish') {
      if (p.finished || !this.racers.includes(p.id) || this.lapLength) return; // elimination has no finish line
      p.finished = true;
      p.time = Math.round(num(m.time) * 1000) / 1000;
      this.finishOrder.push(p.id);
      const place = this.finishOrder.length;
      this.broadcast({ t: 'finished', id: p.id, place, time: p.time });
      if (place === 1) {
        const raceId = this.raceId;
        this.endTimer = setTimeout(() => this.endRace(raceId), 30000);
        this.broadcast({ t: 'endsIn', secs: 30 });
      }
      this.checkEnd();
    }
  }

  // Drops players whose browsers stopped answering (closed tab, lost signal).
  dropSilent(maxAgeMs) {
    const now = Date.now();
    for (const p of [...this.players.values()]) {
      if (p.id !== this.hostId && now - p.lastSeen > maxAgeMs) this.removePlayer(p.id);
    }
  }
}
