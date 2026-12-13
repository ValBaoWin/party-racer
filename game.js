import * as R from './render3d.js?v=s2';
import { PartyRoom } from './party.js?v=s10';
import * as Board from './leaderboard.js?v=s7';
import { nameProblem, cleanName } from './names.js?v=s8';

const $ =(sel) => document.querySelector(sel);
const COLORS = ['#ff4757', '#ff9f1a', '#ffd32a', '#2fe08b', '#18dcff', '#4b7bec', '#a55eea', '#ff6bcb', '#f5f6fa', '#3d3d4e'];
const FUN_NAMES = ['Turbo Taco', 'Zoom Noodle', 'Drift Llama', 'Captain Skid', 'Nitro Nugget', 'Speedy Bean', 'Vroom Goblin', 'Lil Piston'];
const ITEMS = {
  boost: { icon: '🚀', name: 'Rocket Boost' },
  oil: { icon: '🛢️', name: 'Oil Slick' },
  shield: { icon: '🛡️', name: 'Shield' },
  bomb: { icon: '💣', name: 'Bomb' },
  zap: { icon: '⚡', name: 'Zap' },
};
const MODE_DESC = {
  race: 'Pure driving. No items, no excuses.',
  fun: 'Grab ? boxes for boosts, bombs, oil slicks, shields and zaps.',
  elim: 'Last place at the end of every lap is out. Last car standing wins. No items.',
};
const PHYS = { accel: 430, brake: 820, maxSpeed: 520, offroadMax: 210, reverse: 160, turn: 3.0, latGrip: 9 };
const STEP = 1 / 120;
const CAR_R = 17;
const carStats = (body) => CARS[body] || CARS.racer; // CARS (maps.js): each car's handling
// What each car is good and bad at, shown under the car picker (matches CARS).
const CAR_INFO = {
  racer: 'Best grip in turns. No weak spot.',
  formula: 'Highest top speed. Slow off the line, slow to turn, bad on grass.',
  muscle: 'Fastest off the line. Heavy in bumps. Turns a bit slower.',
  buggy: 'Barely slows on grass. Turns sharpest. Lower top speed.',
  truck: 'Heaviest: wins bumps. Good on grass and ice. Slow off the line.',
};
// Stat bars under the car picker: each bar fills from the worst car (short) to the best car (full).
const CAR_BARS = [
  ['Speed', (c) => c.speed],
  ['Acceleration', (c) => c.accel],
  ['Handling', (c) => c.turn * c.grip],
  ['Grass', (c) => c.grass],
  ['Weight', (c) => c.mass],
];
function carBars(body) {
  const all = Object.values(CARS), c = carStats(body);
  return CAR_BARS.map(([label, stat]) => {
    const vals = all.map(stat), lo = Math.min(...vals), hi = Math.max(...vals);
    const fill = Math.round(20 + 80 * (hi > lo ? (stat(c) - lo) / (hi - lo) : 1));
    return `<div class="stat"><span class="stat-lbl">${label}</span><span class="stat-bar"><span style="width:${fill}%"></span></span></div>`;
  }).join('');
}
const BOMB_FLIGHT = 0.75;
const BOMB_RADIUS = 115;
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

const profile = {
  name: localStorage.getItem('pr_name') || '',
  color: localStorage.getItem('pr_color') || COLORS[Math.floor(Math.random() * 8)],
  body: R.BODIES.some((b) => b.id === localStorage.getItem('pr_body')) ? localStorage.getItem('pr_body') : 'racer',
};

// Body buttons + spinning 3D preview; the home and solo screens each have one.
const carPickers = [];
function addCarPicker(container, canvas) {
  R.BODIES.forEach((body) => {
    const b = document.createElement('button');
    b.className = 'body-btn';
    b.dataset.body = body.id;
    b.textContent = body.name;
    b.onclick = () => {
      profile.body = body.id;
      localStorage.setItem('pr_body', body.id);
      refreshCarPickers();
    };
    container.appendChild(b);
  });
  const info = document.createElement('div');
  info.className = 'car-info';
  container.after(info);
  carPickers.push({ container, info, preview: R.carPreview(canvas) });
}
function refreshCarPickers() {
  for (const { container, info, preview } of carPickers) {
    [...container.children].forEach((b) => b.classList.toggle('sel', b.dataset.body === profile.body));
    const fresh = document.createElement('div');
    fresh.innerHTML = carBars(profile.body);
    if (!info.firstChild) info.innerHTML = `<div class="stats">${fresh.innerHTML}</div><div class="car-note"></div>`;
    else info.querySelectorAll('.stat-bar span').forEach((bar, i) => { bar.style.width = fresh.querySelectorAll('.stat-bar span')[i].style.width; }); // slide to the new car
    info.querySelector('.car-note').textContent = CAR_INFO[profile.body] || '';
    preview.set(profile.color, profile.body);
  }
}
const app = { me: null, room: null, screen: 'home' };
let race = null;

// ------------------------------------------------------------------ helpers

function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  app.screen = id;
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function fmtTime(sec) {
  if (sec == null) return 'DNF';
  sec = Math.max(0, sec);
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(3).padStart(6, '0');
  return `${m}:${s}`;
}

function ordinal(n) {
  const suffix = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (suffix[(v - 20) % 10] || suffix[v] || suffix[0]);
}
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const r1 = (v) => Math.round(v * 10) / 10;

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v + amt * 255)));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

// ------------------------------------------------------------------ sound

const Sound = {
  ctx: null,
  muted: localStorage.getItem('pr_muted') === '1',
  engine: null,
  lastThud: 0,
  init() {
    if (!this.ctx) {
      // iPhone: play through the speaker even when the silent switch is on (the 🔊 button still mutes)
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* older Safari */ }
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    }
    // Browsers (iPhones especially) start audio paused until a tap; resume on every tap until it runs.
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
      // a silent blip during the tap is what actually unlocks older iPhones
      const src = this.ctx.createBufferSource();
      src.buffer = this.ctx.createBuffer(1, 1, 22050);
      src.connect(this.ctx.destination);
      src.start(0);
    }
  },
  tone(freq, dur = 0.15, type = 'square', vol = 0.12, slide = 0) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator(), gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  },
  noise(dur = 0.4, vol = 0.3, freq = 800) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = this.ctx.createBufferSource(), filter = this.ctx.createBiquadFilter(), gain = this.ctx.createGain();
    src.buffer = buf;
    filter.type = 'lowpass';
    filter.frequency.value = freq;
    gain.gain.value = vol;
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(t);
  },
  thud() {
    const now = performance.now();
    if (now - this.lastThud < 180) return;
    this.lastThud = now;
    this.noise(0.18, 0.35, 300);
  },
  engineOn() {
    if (!this.ctx || this.engine) return;
    const osc = this.ctx.createOscillator(), filter = this.ctx.createBiquadFilter(), gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = 50;
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    gain.gain.value = 0;
    osc.connect(filter).connect(gain).connect(this.ctx.destination);
    osc.start();
    this.engine = { osc, gain };
  },
  engineSet(speed, boosting) {
    if (!this.engine) return;
    const t = this.ctx.currentTime;
    this.engine.osc.frequency.setTargetAtTime(45 + speed * 0.22 + (boosting ? 40 : 0), t, 0.05);
    this.engine.gain.gain.setTargetAtTime(this.muted ? 0 : 0.06 + Math.min(speed, 500) / 500 * 0.07, t, 0.1);
  },
  engineOff() {
    if (!this.engine) return;
    this.engine.osc.stop();
    this.engine = null;
  },
};

// Any tap or key press unlocks audio (covers players who arrive through an invite link), and coming
// back to the tab wakes it up again after the phone paused it.
['touchend', 'pointerdown', 'keydown'].forEach((ev) => addEventListener(ev, () => Sound.init(), { capture: true, passive: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden && Sound.ctx) Sound.ctx.resume().catch(() => {}); });

// ------------------------------------------------------------------ network

// Peer-to-peer: the host's browser runs the party (party.js) and friends connect straight to it.
// A free public PeerJS service only helps browsers find each other; game traffic goes player to host.
const PEER_PREFIX = 'partyracer-v2-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const deliver = (m) => { const handler = handlers[m.t]; if (handler) handler(m); };

// Connection helpers: STUN finds a direct route; TURN relays the traffic when there isn't one.
// Fetched once per visit; if the relay service can't be reached in 4 s, play continues without it.
// Relay (TURN) servers from Metered (free 500 MB/month plan, app "partyracer"). The key only fetches relay
// logins and is meant to be used from the browser.
const TURN_CREDENTIALS_URL = 'https://partyracer.metered.live/api/v1/turn/credentials?apiKey=7cf6c9424b88c63ecae87e97998c7e1f6cf6';
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
let iceServers = null;
async function getIceServers() {
  if (iceServers) return iceServers;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(TURN_CREDENTIALS_URL, { signal: ctrl.signal });
    clearTimeout(timer);
    const list = await res.json();
    if (!Array.isArray(list) || !list.length) throw new Error('no relay servers');
    iceServers = [...STUN, ...list];
  } catch (e) {
    console.warn('relay servers unavailable, trying direct connections only', e);
    return STUN; // not cached, so the next party tries the relay again
  }
  return iceServers;
}
const newPeer = async (id) => {
  const config = { iceServers: await getIceServers() };
  return id ? new Peer(id, { debug: 0, config }) : new Peer({ debug: 0, config });
};

const Net = {
  peer: null,
  conn: null,      // guest: connection to the host
  room: null,      // host: the party itself
  local: null,     // host: our own player inside the party
  lastHeard: 0,
  busy: false,

  send(obj) {
    if (this.room) queueMicrotask(() => this.room.handle(this.local, obj));
    else if (this.conn && this.conn.open) this.conn.send(obj);
  },

  async host(profile, retry = false) {
    if ((this.busy && !retry) || this.peer) return;
    this.busy = true;
    const code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
    const peer = await newPeer(PEER_PREFIX + code);
    peer.on('open', () => {
      this.busy = false;
      this.peer = peer;
      this.room = new PartyRoom(code);
      this.local = this.room.addPlayer((m) => queueMicrotask(() => deliver(m)));
      this.room.join(this.local, profile);
      setInterval(() => { this.room.broadcast({ t: 'ping' }); this.room.dropSilent(12000); }, 2000);
    });
    peer.on('connection', (conn) => this.acceptGuest(conn));
    peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); }); // keeps friends connected
    peer.on('error', (err) => {
      if (err.type === 'unavailable-id' && !this.room) { peer.destroy(); this.host(profile, true); return; }
      if (!this.room) { this.busy = false; peer.destroy(); toast(networkError(err)); }
    });
  },

  acceptGuest(conn) {
    let player = null;
    conn.on('data', (m) => {
      if (player) { this.room.handle(player, m); return; }
      if (!m || m.t !== 'join') return;
      if (this.room.isFull) { conn.send({ t: 'error', msg: 'That party is full (8 racers max)' }); setTimeout(() => conn.close(), 500); return; }
      player = this.room.addPlayer((msg) => { if (conn.open) conn.send(msg); });
      this.room.join(player, m);
    });
    conn.on('close', () => { if (player) this.room.removePlayer(player.id); });
  },

  async join(code, profile) {
    if (this.busy || this.peer) return;
    this.busy = true;
    const peer = await newPeer();
    const fail = (msg) => { toast(msg); peer.destroy(); this.busy = false; };
    peer.on('open', () => {
      const conn = peer.connect(PEER_PREFIX + code, { reliable: true, serialization: 'json' });
      const timer = setTimeout(() => { if (!conn.open) fail("Couldn't connect to that party. Check the code and try again."); }, 15000);
      conn.on('open', () => {
        clearTimeout(timer);
        this.peer = peer;
        this.conn = conn;
        this.busy = false;
        this.lastHeard = Date.now();
        conn.send({ t: 'join', code, ...profile });
        setInterval(() => {
          this.send({ t: 'ping' });
          if (app.room && Date.now() - this.lastHeard > 12000) hostLost();
        }, 2000);
      });
      conn.on('data', (m) => { this.lastHeard = Date.now(); deliver(m); });
      conn.on('close', hostLost);
    });
    peer.on('error', (err) => {
      if (err.type === 'peer-unavailable') fail(`No party found with code ${code}`);
      else if (!this.conn) fail(networkError(err));
    });
  },
};

function networkError(err) {
  if (err.type === 'browser-incompatible') return "This browser can't do online play";
  if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') return "Can't reach the internet right now";
  return `Connection problem (${err.type})`;
}

function hostLost() {
  if (!app.room || !$('#disconnected').classList.contains('hidden')) return;
  $('#disconnected').classList.remove('hidden');
}

// ------------------------------------------------------------------ car + track drawing (shared)

function drawCarShape(c, color, boosting) {
  if (boosting) {
    const len = 26 + Math.random() * 16;
    const g = c.createLinearGradient(-20, 0, -20 - len, 0);
    g.addColorStop(0, '#fff6a0');
    g.addColorStop(0.4, '#ffb020');
    g.addColorStop(1, 'rgba(255,60,0,0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(-18, -7); c.lineTo(-20 - len, 0); c.lineTo(-18, 7);
    c.fill();
  }
  c.fillStyle = 'rgba(0,0,0,0.28)';
  roundRect(c, -18, -9, 42, 24, 7); c.fill();
  c.fillStyle = '#16161d';
  [[-15, -14], [8, -14], [-15, 9], [8, 9]].forEach(([x, y]) => { roundRect(c, x, y, 10, 5, 2); c.fill(); });
  c.fillStyle = color;
  roundRect(c, -21, -12, 42, 24, 8); c.fill();
  c.fillStyle = shade(color, 0.18);
  roundRect(c, -12, -3, 30, 6, 3); c.fill();
  c.fillStyle = shade(color, -0.25);
  roundRect(c, -23, -11, 6, 22, 2); c.fill();
  c.fillStyle = 'rgba(20,28,48,0.85)';
  roundRect(c, 3, -9, 9, 18, 3); c.fill();
  c.fillStyle = 'rgba(255,255,255,0.35)';
  roundRect(c, 5, -7, 3, 8, 1); c.fill();
  c.fillStyle = '#fff7c2';
  c.fillRect(18, -10, 3, 5); c.fillRect(18, 5, 3, 5);
}

function drawCarIcon(canvas, color) {
  const c = canvas.getContext('2d');
  const s = canvas.width / 60;
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.save();
  c.translate(canvas.width / 2, canvas.height / 2);
  c.scale(s, s);
  drawCarShape(c, color, false);
  c.restore();
}

function drawTrack(c, tr, th) {
  const outer = tr.width + tr.runoff * 2;
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = th.barrier; c.lineWidth = outer + 28; c.stroke(tr.path);
  c.setLineDash([22, 22]); c.strokeStyle = 'rgba(255,255,255,0.35)'; c.stroke(tr.path); c.setLineDash([]);
  c.strokeStyle = th.runoff; c.lineWidth = outer; c.stroke(tr.path);
  c.strokeStyle = th.curbB; c.lineWidth = tr.width + 24; c.stroke(tr.path);
  c.setLineDash([34, 34]); c.strokeStyle = th.curbA; c.stroke(tr.path); c.setLineDash([]);
  c.strokeStyle = th.track; c.lineWidth = tr.width; c.stroke(tr.path);
  c.globalAlpha = 0.4; c.setLineDash([46, 54]); c.strokeStyle = th.line; c.lineWidth = 5; c.stroke(tr.path);
  c.setLineDash([]); c.globalAlpha = 1;
}

function drawTrackThumb(canvas, map) {
  const tr = getTrack(map);
  const c = canvas.getContext('2d');
  const { minX, minY, maxX, maxY } = tr.bounds;
  const pad = tr.width + tr.runoff + 60;
  const scale = Math.min(canvas.width / (maxX - minX + pad * 2), canvas.height / (maxY - minY + pad * 2));
  c.fillStyle = map.theme.ground;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.save();
  c.translate(canvas.width / 2, canvas.height / 2);
  c.scale(scale, scale);
  c.translate(-(minX + maxX) / 2, -(minY + maxY) / 2);
  drawTrack(c, tr, map.theme);
  const start = tr.pointAt(0);
  c.translate(start.x, start.y);
  c.rotate(start.angle);
  c.fillStyle = '#fff';
  c.fillRect(-18, -tr.width / 2, 36, tr.width);
  c.restore();
}

// ------------------------------------------------------------------ home screen

function initHome() {
  const nameInput = $('#name');
  nameInput.value = profile.name;
  nameInput.addEventListener('input', () => {
    profile.name = nameInput.value.trim();
    localStorage.setItem('pr_name', profile.name);
  });

  const colorsEl = $('#colors');
  COLORS.forEach((col) => {
    const b = document.createElement('button');
    b.style.background = col;
    b.setAttribute('aria-label', `Color ${col}`);
    b.onclick = () => {
      profile.color = col;
      localStorage.setItem('pr_color', col);
      refreshColors();
    };
    colorsEl.appendChild(b);
  });
  function refreshColors() {
    [...colorsEl.children].forEach((b, i) => b.classList.toggle('sel', COLORS[i] === profile.color));
    refreshCarPickers();
  }
  addCarPicker($('#bodies'), $('#car-preview'));
  refreshColors();

  const invite = (new URLSearchParams(location.search).get('party') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (invite.length === 4) {
    $('#invite').classList.remove('hidden');
    $('#invite-code').textContent = invite;
    $('#code').value = invite;
  }

  const myProfile = () => {
    if (!profile.name) {
      profile.name = FUN_NAMES[Math.floor(Math.random() * FUN_NAMES.length)];
      nameInput.value = profile.name;
      localStorage.setItem('pr_name', profile.name);
    }
    const problem = nameProblem(profile.name);
    if (problem) { nameInput.focus(); toast(problem); return null; }
    Sound.init();
    return { name: cleanName(profile.name), color: profile.color, body: profile.body };
  };
  const join = (code) => {
    code = code.toUpperCase().trim();
    if (code.length !== 4) return toast('Party codes are 4 letters');
    const me = myProfile();
    if (me) Net.join(code, me);
  };
  $('#btn-create').onclick = () => { const me = myProfile(); if (me) Net.host(me); };
  $('#btn-join').onclick = () => join($('#code').value);
  $('#btn-join-invite').onclick = () => join(invite);
  $('#code').addEventListener('keydown', (e) => { if (e.key === 'Enter') join($('#code').value); });
  $('#code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); });
}

// ------------------------------------------------------------------ lobby screen

// Track cards grouped into Season 1 and Season 2.
// Daily Challenge: today's track, built from the date by maps.js (the same track for everyone, and for the
// leaderboard server). It sits at the top of the track lists; at midnight (Pacific) the next day's track
// takes its place.
let dailyId = null;
function syncDaily() {
  const map = dailyMap(dailyKey());
  if ((map ? map.id : null) === dailyId) return false; // unchanged (or no track today)
  const i = MAPS.findIndex((m) => m.daily);
  if (i >= 0) MAPS.splice(i, 1);
  if (map) MAPS.push(map);
  dailyId = map ? map.id : null;
  return true;
}
// Time until the day (Pacific) changes, as "5h 12m".
function untilNewDaily() {
  const now = Date.now(), key = dailyKey();
  let lo = now, hi = now + 26 * 3600e3;
  while (hi - lo > 30e3) { const mid = (lo + hi) / 2; if (dailyKey(new Date(mid)) === key) lo = mid; else hi = mid; }
  const mins = Math.ceil((hi - now) / 60e3);
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
}
function updateDailyTitles() {
  if (syncDaily()) { buildTrackCards(); if (solo.map && solo.map.startsWith('daily-') && $('#solo').classList.contains('active')) selectSoloTrack(dailyId); }
  document.querySelectorAll('.season-title.daily').forEach((h) => { h.textContent = `🔥 Daily Challenge · new track in ${untilNewDaily()}`; });
}

function seasonCards(container, makeCard) {
  container.innerHTML = '';
  const seasons = [...new Set(MAPS.map((m) => m.season || 1))].sort((a, b) => (b === 'daily') - (a === 'daily'));
  seasons.forEach((season) => {
    const h = document.createElement('div');
    h.className = 'season-title' + (season === 'daily' ? ' daily' : '');
    h.textContent = `Season ${season}`;
    container.appendChild(h);
    MAPS.filter((m) => (m.season || 1) === season).forEach(makeCard);
  });
  updateDailyTitles();
}
function buildTrackCards() { buildLobbyCards(); buildSoloCards(); showMedals(); }

function buildLobbyCards() {
  const mapsEl = $('#maps');
  seasonCards(mapsEl, (map) => {
    const card = document.createElement('button');
    card.className = 'map-card';
    card.dataset.map = map.id;
    const cv = document.createElement('canvas');
    cv.width = 340; cv.height = 220;
    card.appendChild(cv);
    card.insertAdjacentHTML('beforeend',
      `<div class="mc-diff">${'🔥'.repeat(map.difficulty)}</div><div class="mc-info"><div class="mc-name">${map.name}</div><div class="mc-blurb">${map.blurb}</div></div>`);
    card.onclick = () => Net.send({ t: 'settings', map: map.id });
    if (map.daily) card.classList.add('daily');
    mapsEl.appendChild(card);
    drawTrackThumb(cv, map);
  });
  if (app.room && app.room.settings) document.querySelectorAll('#maps .map-card').forEach((c) => c.classList.toggle('sel', c.dataset.map === app.room.settings.map));
}

function initLobby() {
  buildLobbyCards();
  document.querySelectorAll('#modes button').forEach((b) => { b.onclick = () => Net.send({ t: 'settings', mode: b.dataset.mode }); });
  document.querySelectorAll('#laps button').forEach((b) => { b.onclick = () => Net.send({ t: 'settings', laps: +b.dataset.laps }); });
  $('#btn-start').onclick = () => { Sound.init(); Net.send({ t: 'start' }); };
  $('#btn-leave').onclick = leaveParty;
  $('#btn-copy').onclick = shareInvite;
}

function inviteUrl() {
  return `${location.origin}${location.pathname}?party=${app.room.code}`;
}

async function shareInvite() {
  const url = inviteUrl();
  if (isTouch && navigator.share) {
    try { await navigator.share({ title: 'Party Racer', text: `Race me! Party code ${app.room.code}`, url }); return; } catch (e) { /* fall through */ }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Invite link copied!');
  } catch (e) {
    prompt('Copy this invite link:', url);
  }
}

function leaveParty() {
  location.href = location.pathname;
}

function renderLobby() {
  const room = app.room;
  if (!room) return;
  const isHost = room.hostId === app.me;
  $('#lobby-code').textContent = room.code;
  $('#player-count').textContent = `${room.players.length}/8`;

  const list = $('#players');
  list.innerHTML = '';
  room.players.forEach((p) => {
    const li = document.createElement('li');
    const cv = document.createElement('canvas');
    cv.width = 108; cv.height = 52;
    li.appendChild(cv);
    const name = document.createElement('span');
    name.textContent = p.name;
    li.appendChild(name);
    const tags = [];
    if (p.id === room.hostId) tags.push('👑 host');
    if (p.id === app.me) tags.push('you');
    if (tags.length) li.insertAdjacentHTML('beforeend', `<span class="tagx">${tags.join(' · ')}</span>`);
    list.appendChild(li);
    drawCarIcon(cv, p.color);
  });

  const s = room.settings;
  document.querySelectorAll('.map-card').forEach((c) => c.classList.toggle('sel', c.dataset.map === s.map));
  document.querySelectorAll('#modes button').forEach((b) => b.classList.toggle('sel', b.dataset.mode === s.mode));
  document.querySelectorAll('#laps button').forEach((b) => b.classList.toggle('sel', +b.dataset.laps === s.laps));
  $('#laps').classList.toggle('off', s.mode === 'elim'); // elimination: one lap per racer
  $('#laps-note').classList.toggle('hidden', s.mode !== 'elim');
  $('#mode-desc').textContent = MODE_DESC[s.mode];
  $('.settings').classList.toggle('locked', !isHost);
  $('#host-note').textContent = isHost ? '(you pick)' : '(host picks)';
  $('#btn-start').classList.toggle('hidden', !isHost);
  $('#host-tip').classList.toggle('hidden', !isHost);
  $('#btn-start').textContent = room.players.length === 1 ? 'Start solo practice' : 'Start race';
  $('#wait-host').classList.toggle('hidden', isHost);
  $('#wait-host').textContent = room.state === 'racing' ? 'A race is in progress…' : 'Waiting for the host to start…';
}

// ------------------------------------------------------------------ solo time trial

const SOLO_LAPS = 3;
const soloLaps = (id) => ((MAPS.find((m) => m.id === id) || {}).laps || SOLO_LAPS); // the daily track has its own
const GHOST_STEP = 0.05; // seconds between ghost samples
const GHOST_COLOR = '#bfeaff';
const LEADER_COLOR = '#ffd23f';
const RIVAL_COLOR = '#ff5ec4';
const PERIODS = { week: 'This week', all: 'All time' };
const solo = {
  map: null,
  rival: null, // { track, name }: the racer whose ghost to race in 'rival' mode
  lists: { week: [], all: [] },
  ranks: { week: -1, all: -1 },
  period: PERIODS[localStorage.getItem('pr_board_period')] ? localStorage.getItem('pr_board_period') : 'week',
};

function loadGhost(track) {
  try { return JSON.parse(localStorage.getItem(`pr_ghost_${track}`)); } catch (e) { return null; }
}
// Keeps the fastest run per track; returns true when this run became the ghost.
function saveGhost(track, time, samples, air, body) {
  const old = loadGhost(track);
  if (old && old.time <= time) return false;
  try { localStorage.setItem(`pr_ghost_${track}`, JSON.stringify({ time, body, samples, air })); } catch (e) { return false; }
  return true;
}
// Which ghost to race: off, mine (this device's best run), leader (the #1 time's run) or rival (the run of
// any racer on the board: tap their name, or "Race their ghost" on a you-got-passed alert).
// Shared runs come from the server, one per racer per track.
const GHOST_MODES = ['off', 'mine', 'leader', 'rival'];
function ghostMode() {
  const saved = localStorage.getItem('pr_ghost_mode');
  if (saved === 'rival') return solo.rival && solo.rival.track === solo.map ? 'rival' : 'leader';
  if (GHOST_MODES.includes(saved)) return saved;
  return localStorage.getItem('pr_ghost_on') === '0' ? 'off' : 'mine';
}
// The board entry whose run the shared ghost modes race: the #1 time, or the chosen rival's best time.
function ghostTarget(mode = ghostMode(), lists = solo.lists) {
  if (!lists) return null;
  if (mode === 'leader') return lists.all[0] || null;
  if (mode !== 'rival' || !solo.rival) return null;
  const key = Board.nameKey(solo.rival.name);
  const rows = [...lists.all, ...lists.week, ...everyone.filter((r) => r.track === solo.map)];
  const found = rows.filter((e) => Board.nameKey(e.name) === key).sort((a, b) => a.time - b.time);
  return found[0] || { name: solo.rival.name, time: null };
}
// The shared ghost being loaded or shown: { key: 'track|name', ghost (or null), loading }.
let shared = { key: null, ghost: null, loading: null };
const sharedKey = (track, name) => `${track}|${Board.nameKey(name)}`;
function fetchSharedGhost(track, name) {
  const key = sharedKey(track, name);
  if (shared.key === key && (shared.ghost || shared.loading)) return shared.loading || Promise.resolve();
  shared = { key, ghost: null, loading: null };
  shared.loading = Board.ghostOf(track, name)
    .then((g) => { if (shared.key === key) shared.ghost = g && Array.isArray(g.samples) && g.samples.length >= 8 ? g : null; })
    .catch(() => {})
    .finally(() => { if (shared.key === key) { shared.loading = null; showGhostInfo(); } });
  return shared.loading;
}
// Load the ghost the selected mode needs, once the board for the track is known.
function wantSharedGhost() {
  const entry = ghostTarget();
  if (entry) fetchSharedGhost(solo.map, entry.name);
}
// A shared ghost only counts while it is the run of that racer's time on the board (a beaten or removed time hides it).
function sharedGhostFor(track, entry) {
  const g = entry && shared.key === sharedKey(track, entry.name) ? shared.ghost : null;
  return g && entry.time != null && Math.abs(entry.time - g.time) < 0.002 ? g : null;
}
// Race someone's ghost: picked from the board or from an alert.
function pickRival(track, name) {
  solo.rival = { track, name };
  localStorage.setItem('pr_ghost_mode', 'rival');
}
function showGhostInfo() {
  const mode = ghostMode(), id = solo.map;
  const rivalBtn = $('#ghost-rival');
  rivalBtn.classList.toggle('hidden', !(solo.rival && solo.rival.track === id));
  if (solo.rival) rivalBtn.textContent = solo.rival.name;
  document.querySelectorAll('#ghost-modes button').forEach((b) => b.classList.toggle('sel', b.dataset.mode === mode));
  let text = '';
  if (mode === 'mine') {
    const ghost = loadGhost(id);
    text = ghost ? `Your best run (${fmtTime(ghost.time)})` : 'Finish a run to make one';
  } else if (mode === 'leader' || mode === 'rival') {
    const entry = ghostTarget(mode), g = sharedGhostFor(id, entry);
    const loading = entry && shared.key === sharedKey(id, entry.name) && shared.loading;
    if (!entry) text = 'No record yet. Set one and everyone can race it';
    else if (loading) text = `Loading ${entry.name}'s run…`;
    else if (g) text = `${g.name}'s ${mode === 'leader' ? 'record ' : ''}run (${fmtTime(g.time)})`;
    else if (entry.time == null) text = `${entry.name} has no saved time on this track`;
    else text = `${entry.name}'s time has no replay yet. Their next board time saves one`;
    if (Board.isOnline) text += ' · Tap a name on the board to race their ghost';
  }
  const info = $('#ghost-info');
  info.textContent = text;
  info.classList.toggle('hidden', !text);
}

// ------------------------------------------------------------------ medals and you-got-passed alerts

// Medal target times per track in seconds [gold, silver, bronze]. Gold is 4% off the fastest known run (the
// record or our AI driver, whichever was faster in December 2026), silver 12% off and bronze 30% off.
const MEDALS = {
  meadow: [42.6, 45.8, 53.2], forest: [56.2, 60.5, 70.2], neon: [68.1, 73.4, 85.2], desert: [64.0, 69.0, 80.1],
  frost: [67.0, 72.2, 83.8], candy: [76.4, 82.3, 95.5], volcano: [79.3, 85.4, 99.1], bay: [59.4, 64.0, 74.3],
  speedway: [89.5, 96.4, 111.9], glacier: [126.8, 136.6, 158.6], overdrive: [114.4, 123.2, 142.9],
  cloudtop: [83.7, 90.1, 104.6], canyon: [101.5, 109.3, 126.9], harbor: [76.1, 81.9, 95.1],
  autumn: [80.7, 86.9, 100.9], lavacore: [95.6, 102.9, 119.4], jungle: [96.9, 104.4, 121.1],
};
const MEDAL_ICONS = ['🥇', '🥈', '🥉'], MEDAL_NAMES = ['Gold', 'Silver', 'Bronze'];
// 0 gold, 1 silver, 2 bronze, -1 none
const medalFor = (track, time) => (time == null || !MEDALS[track] ? -1 : MEDALS[track].findIndex((t) => time <= t));
const fmtMedal = (t) => fmtTime(t).replace(/0+$/, '').replace(/\.$/, '');

// Every time on every board (Board.allTimes), loaded on start and after each run.
let everyone = [];
// Your best on a track: the faster of this device's best and your name's times on the boards.
function myBestTime(track) {
  const me = Board.nameKey(profile.name);
  const times = [Board.personalBest(track)];
  for (const r of everyone) if (r.track === track && me && Board.nameKey(r.name) === me) times.push(r.time);
  for (const e of [...solo.lists.all, ...solo.lists.week]) if (track === solo.map && me && Board.nameKey(e.name) === me) times.push(e.time);
  const ok = times.filter((t) => t != null);
  return ok.length ? Math.min(...ok) : null;
}
// Medal icons on the track cards, the medal count, and the medal targets of the selected track.
function showMedals() {
  let count = 0;
  document.querySelectorAll('#solo-maps .map-card').forEach((card) => {
    const m = medalFor(card.dataset.map, myBestTime(card.dataset.map));
    if (m >= 0) count += 3 - m; // gold counts as all three medals
    card.querySelector('.mc-medal').textContent = m >= 0 ? MEDAL_ICONS[m] : '';
  });
  $('#medal-count').textContent = `🏅 ${count} / ${MAPS.filter((m) => !m.daily).length * 3}`;
  const targets = MEDALS[solo.map], el = $('#medals');
  if (!targets) { el.innerHTML = ''; return; }
  const best = myBestTime(solo.map), got = medalFor(solo.map, best);
  el.innerHTML = targets.map((t, i) => `<span class="medal${got >= 0 && got <= i ? ' got' : ''}">${MEDAL_ICONS[i]} ${fmtMedal(t)}</span>`).join('');
  const next = got === 0 ? -1 : got < 0 ? 2 : got - 1;
  const note = document.createElement('div');
  note.className = 'medal-note';
  note.textContent = got === 0 ? 'Gold! Every medal on this track' : best == null ? `Finish under ${fmtMedal(targets[2])} for bronze`
    : `${(best - targets[next]).toFixed(2)}s faster for ${MEDAL_NAMES[next].toLowerCase()}`;
  el.appendChild(note);
}

// "You got passed" alerts. For each track where you have a time, the game remembers who was faster than you
// (pr_rivals). When the boards load again, anyone new who beat your time becomes an alert on the home screen
// (pr_alerts), until you race them or dismiss it.
function readJSON(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; } }
function writeJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage full or blocked */ } }
function checkPassed() {
  const me = Board.nameKey(profile.name);
  if (!me || !everyone.length) return;
  const rivals = readJSON('pr_rivals', {}), alerts = readJSON('pr_alerts', []);
  for (const map of MAPS) {
    const mine = myBestTime(map.id);
    if (mine == null) continue;
    const best = new Map(); // fastest time per racer
    for (const r of everyone) {
      const k = Board.nameKey(r.name);
      if (r.track === map.id && k !== me && r.time < mine && !best.has(k)) best.set(k, r);
    }
    const snap = rivals[map.id];
    if (snap && snap.me === me) {
      for (const [k, r] of best) {
        if (snap.ahead.includes(k) || r.time >= snap.t) continue;
        const i = alerts.findIndex((a) => a.track === map.id && Board.nameKey(a.name) === k);
        if (i >= 0) alerts.splice(i, 1);
        alerts.unshift({ track: map.id, name: r.name, time: r.time, mine, at: Date.now() });
      }
    }
    rivals[map.id] = { me, t: mine, ahead: [...best.keys()] };
  }
  const week = Date.now() - 7 * 24 * 3600 * 1000;
  writeJSON('pr_rivals', rivals);
  writeJSON('pr_alerts', alerts.filter((a) => a.at > week).slice(0, 6));
  showPassed();
}
function showPassed() {
  const alerts = readJSON('pr_alerts', []), box = $('#passed'), list = $('#passed-list');
  box.classList.toggle('hidden', !alerts.length);
  list.innerHTML = '';
  for (const a of alerts.slice(0, 3)) {
    const map = MAPS.find((m) => m.id === a.track);
    if (!map) continue;
    const li = document.createElement('li');
    li.innerHTML = '<span class="passed-text"><b class="who"></b> beat your <b></b> time by <b></b></span><button class="btn small">Race their ghost 👻</button>';
    const b = li.querySelectorAll('b');
    b[0].textContent = a.name;
    b[1].textContent = map.name;
    b[2].textContent = `${Math.max(0.001, a.mine - a.time).toFixed(3)}s`;
    li.querySelector('button').onclick = () => {
      writeJSON('pr_alerts', readJSON('pr_alerts', []).filter((x) => x !== a && !(x.track === a.track && x.name === a.name)));
      showPassed();
      Sound.init();
      pickRival(a.track, a.name);
      solo.map = a.track;
      openSolo();
    };
    list.appendChild(li);
  }
  if (alerts.length > 3) list.insertAdjacentHTML('beforeend', `<li class="passed-more">and ${alerts.length - 3} more…</li>`);
}
// Reload every board time, then update medals and alerts.
async function refreshEveryone() {
  try { everyone = await Board.allTimes(); } catch (e) { return; }
  checkPassed();
  if (app.screen === 'solo' || $('#solo-maps').children.length) showMedals();
}

function buildSoloCards() {
  const mapsEl = $('#solo-maps');
  seasonCards(mapsEl, (map) => {
    const card = document.createElement('button');
    card.className = 'map-card';
    card.dataset.map = map.id;
    const cv = document.createElement('canvas');
    cv.width = 340; cv.height = 220;
    card.appendChild(cv);
    card.insertAdjacentHTML('beforeend',
      `<div class="mc-diff">${'🔥'.repeat(map.difficulty)}</div><div class="mc-medal"></div><div class="mc-info"><div class="mc-name">${map.name}</div><div class="mc-blurb">${map.blurb}</div></div>`);
    card.onclick = () => selectSoloTrack(map.id);
    if (map.daily) card.classList.add('daily');
    mapsEl.appendChild(card);
    drawTrackThumb(cv, map);
  });
  document.querySelectorAll('#solo-maps .map-card').forEach((c) => c.classList.toggle('sel', c.dataset.map === solo.map));
}

function initSolo() {
  buildSoloCards();
  setInterval(updateDailyTitles, 30e3);
  const nameInput = $('#solo-name');
  nameInput.addEventListener('input', () => {
    profile.name = nameInput.value.trim();
    localStorage.setItem('pr_name', profile.name);
    $('#name').value = profile.name;
  });
  addCarPicker($('#solo-bodies'), $('#solo-car-preview'));
  document.querySelectorAll('#ghost-modes button').forEach((b) => {
    b.onclick = () => {
      localStorage.setItem('pr_ghost_mode', b.dataset.mode);
      wantSharedGhost();
      showGhostInfo();
    };
  });
  document.querySelectorAll('.tabs:not(#ghost-modes) button').forEach((b) => {
    b.onclick = () => {
      solo.period = b.dataset.period;
      localStorage.setItem('pr_board_period', solo.period);
      renderBoards();
    };
  });
  $('#btn-solo').onclick = () => { Sound.init(); openSolo(); };
  $('#btn-solo-back').onclick = () => { show('home'); showPassed(); };
  $('#btn-passed-clear').onclick = () => { writeJSON('pr_alerts', []); showPassed(); };
  showPassed();
  refreshEveryone();
  $('#btn-solo-go').onclick = startSoloRace;
  $('#btn-solo-again').onclick = startSoloRace;
  $('#btn-solo-tracks').onclick = () => { leaveRaceView(); openSolo(); };
}

function openSolo() {
  if (app.room && app.room.code === 'SOLO') { app.room = null; app.me = null; }
  $('#solo-name').value = profile.name;
  show('solo');
  refreshCarPickers();
  updateDailyTitles();
  const want = solo.map || localStorage.getItem('pr_solo_map');
  selectSoloTrack(MAPS.some((m) => m.id === want) ? want : want && want.startsWith('daily-') && dailyId ? dailyId : MAPS[0].id);
}

async function selectSoloTrack(id) {
  solo.map = id;
  solo.ranks = { week: -1, all: -1 };
  solo.lists = { week: [], all: [] }; // don't show the previous track's times while this one loads
  localStorage.setItem('pr_solo_map', id);
  const map = MAPS.find((m) => m.id === id);
  document.querySelectorAll('#solo-maps .map-card').forEach((c) => c.classList.toggle('sel', c.dataset.map === id));
  $('#lb-title').textContent = `Top ${Board.TOP_N} · ${map.name}`;
  $('#btn-solo-go').textContent = `Race ${soloLaps(id)} laps`;
  if (solo.rival && solo.rival.track !== id) solo.rival = null;
  showMyBest();
  showMedals();
  showGhostInfo();
  $('#lb-list').innerHTML = '<li class="empty">Loading…</li>';
  try {
    const lists = await Board.topBoth(id);
    if (solo.map !== id) return;
    solo.lists = lists;
    renderBoards();
    wantSharedGhost();
    showGhostInfo();
  } catch (e) {
    if (solo.map === id) $('#lb-list').innerHTML = '<li class="empty">Couldn\'t load the leaderboard</li>';
  }
}

// Draws the solo-screen board and, after a run, the results board for the chosen period.
// Your best = the faster of this device's saved best and your name's time on the online board.
function showMyBest() {
  const name = Board.nameKey($('#solo-name').value || profile.name);
  const mine = solo.lists && solo.lists.all ? solo.lists.all.find((e) => Board.nameKey(e.name) === name) : null;
  const times = [Board.personalBest(solo.map), mine && mine.time].filter((t) => t != null);
  $('#lb-mine').textContent = times.length ? `Your best: ${fmtTime(Math.min(...times))}` : '';
}

function renderBoards() {
  showMyBest();
  showMedals();
  document.querySelectorAll('.tabs:not(#ghost-modes) button').forEach((b) => b.classList.toggle('sel', b.dataset.period === solo.period));
  const where = Board.isOnline ? 'from everyone' : 'on this device';
  const daily = solo.map && solo.map.startsWith('daily-');
  document.querySelector('.solo-side .tabs:not(#ghost-modes)').classList.toggle('hidden', !!daily);
  if (daily) {
    $('#lb-source').textContent = `Today's fastest ${soloLaps(solo.map)}-lap times ${where} · new track at midnight (Pacific)`;
    renderBoard($('#lb-list'), solo.lists.all, solo.ranks.all);
    if (race && race.solo) renderBoard($('#results-list'), solo.lists.all, solo.ranks.all);
    return;
  }
  $('#lb-source').textContent = solo.period === 'week' ? `Fastest 3-lap times this week ${where} · resets Monday (UTC)` : `Fastest 3-lap times ever ${where}`;
  renderBoard($('#lb-list'), solo.lists[solo.period], solo.ranks[solo.period]);
  if (race && race.solo) renderBoard($('#results-list'), solo.lists[solo.period], solo.ranks[solo.period]);
}

function renderBoard(listEl, list, highlight) {
  listEl.innerHTML = '';
  if (!list.length) { listEl.innerHTML = '<li class="empty">No times yet. Set the first one!</li>'; return; }
  list.forEach((entry, i) => {
    const li = document.createElement('li');
    if (i === highlight) li.className = 'new';
    const car = R.BODIES.find((b) => b.id === entry.body);
    li.innerHTML = `<span class="rank">${['🥇', '🥈', '🥉'][i] || i + 1}</span><span class="nm"></span><span class="car">${car ? car.name : ''}</span><span class="tm">${fmtTime(entry.time)}</span>`;
    li.querySelector('.nm').textContent = entry.name;
    if (listEl.id === 'lb-list' && Board.isOnline) {
      li.classList.add('pick');
      li.title = `Race ${entry.name}'s ghost`;
      li.onclick = () => { pickRival(solo.map, entry.name); wantSharedGhost(); showGhostInfo(); };
    }
    listEl.appendChild(li);
  });
}

function startSoloRace() {
  let name = cleanName($('#solo-name').value);
  if (!name && app.screen !== 'solo') name = profile.name || FUN_NAMES[0];
  const problem = nameProblem(name);
  if (problem) {
    if (app.screen !== 'solo') openSolo();
    $('#solo-name').focus();
    return toast(problem);
  }
  profile.name = name;
  localStorage.setItem('pr_name', name);
  Sound.init();
  app.me = 'solo';
  app.room = { code: 'SOLO', hostId: 'solo', state: 'racing', settings: {}, players: [{ id: 'solo', name, color: profile.color, body: profile.body }] };
  startRace({ map: solo.map, mode: 'race', laps: soloLaps(solo.map), grid: ['solo'] }, 4000);
  solo.ranks = { week: -1, all: -1 };
  Object.assign(race, { solo: true, boards: solo.lists, recording: [], recAir: {}, nextSample: 0, ghost: null, ghostPose: null, ghostLabel: 'Ghost' });
  const mode = ghostMode();
  const ghost = mode === 'mine' ? loadGhost(solo.map) : sharedGhostFor(solo.map, ghostTarget(mode));
  if (ghost && ghost.samples && ghost.samples.length >= 8) {
    race.ghost = ghost;
    race.ghostLabel = mode === 'leader' ? 'Leader' : mode === 'rival' ? ghost.name : 'Ghost';
    R.setGhost(mode === 'leader' ? LEADER_COLOR : mode === 'rival' ? RIVAL_COLOR : GHOST_COLOR, ghost.body);
  }
}

// Every frame of a solo race: record this run and move the ghost.
function updateSolo() {
  const me = race.myCar;
  if (!race.finished && race.clock >= 0) {
    while (race.clock >= race.nextSample) {
      if (me.z != null) race.recAir[race.recording.length / 4] = Math.round(me.z); // height while flying off a jump
      race.recording.push(Math.round(me.x), Math.round(me.y), Math.round(me.a * 1000) / 1000, Math.round(me.tp));
      race.nextSample += GHOST_STEP;
    }
  }
  race.ghostPose = race.ghost ? ghostPose(race.ghost.samples, Math.max(0, race.clock), race.ghost.air) : null;
}

// Ghost samples are [x, y, angle, progress] every GHOST_STEP seconds.
function ghostPose(S, t, air) {
  const f = t / GHOST_STEP, i = Math.floor(f);
  if (i >= S.length / 4 - 1) return null; // the ghost has finished
  const k = f - i, a = i * 4, b = a + 4, L = race.track.length;
  const tp = S[a + 3] + (S[b + 3] - S[a + 3]) * k;
  return {
    x: S[a] + (S[b] - S[a]) * k,
    y: S[a + 1] + (S[b + 1] - S[a + 1]) * k,
    a: S[a + 2] + angleDiff(S[b + 2], S[a + 2]) * k,
    s: ((tp % L) + L) % L,
    z: air && air[i] != null && air[i + 1] != null ? air[i] + (air[i + 1] - air[i]) * k : null,
    speed: Math.hypot(S[b] - S[a], S[b + 1] - S[a + 1]) / GHOST_STEP,
  };
}

// When did the ghost reach this much progress? (seconds, or null if it never got that far)
function ghostTimeAt(S, tp) {
  let lo = 0, hi = S.length / 4 - 1;
  if (tp < S[3] || tp > S[hi * 4 + 3]) return null;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (S[mid * 4 + 3] < tp) lo = mid; else hi = mid;
  }
  const p0 = S[lo * 4 + 3], p1 = S[hi * 4 + 3];
  return (lo + (p1 > p0 ? (tp - p0) / (p1 - p0) : 0)) * GHOST_STEP;
}

function updateSoloHud(me) {
  const { week, all } = race.boards;
  const parts = [];
  if (all[0]) parts.push(`Record ${fmtTime(all[0].time)}`);
  if (week.length >= Board.TOP_N) parts.push(`Week top ${Board.TOP_N}: ${fmtTime(week[Board.TOP_N - 1].time)}`);
  else if (week[0]) parts.push(`Week best ${fmtTime(week[0].time)}`);
  $('#hud-target').textContent = parts.join(' · ');
  $('#hud-target').classList.toggle('hidden', !parts.length);

  const ghostEl = $('#hud-ghost');
  const ghostT = race.ghost && !race.finished && race.clock > 1 ? ghostTimeAt(race.ghost.samples, me.tp) : null;
  ghostEl.classList.toggle('hidden', ghostT == null);
  if (ghostT != null) {
    const delta = race.clock - ghostT;
    ghostEl.textContent = `${race.ghostLabel} ${delta >= 0 ? '+' : '−'}${Math.abs(delta).toFixed(2)}`;
    ghostEl.classList.toggle('ahead', delta < 0);
  }
}

async function finishSolo(time, recording, air) {
  const track = solo.map, name = profile.name, thisRace = race;
  const car = race.myCar ? race.myCar.body : profile.body; // the car this run was driven with
  const medalBefore = medalFor(track, myBestTime(track));
  const newBest = Board.savePersonalBest(track, time);
  const newGhost = Boolean(recording && recording.length >= 8 && saveGhost(track, time, recording, air, car));
  let lists = solo.lists, error = null;
  const ranks = { week: -1, all: -1 };
  try {
    lists = await Board.topBoth(track);
    const onBoard = Board.qualifies(lists.week, time, name) || Board.qualifies(lists.all, time, name);
    // online, every run is sent (the server keeps a private history); offline, only board times are kept
    // the replay (x, y every GHOST_STEP) goes along so the server can check the run was real
    const path = [];
    for (let i = 0; recording && i + 1 < recording.length; i += 4) path.push(recording[i], recording[i + 1]);
    // a run that makes a board also sends its full ghost, so everyone can race it
    const ghost = onBoard && recording && recording.length >= 8 ? { samples: recording, air, body: car } : null;
    if (Board.isOnline || onBoard) await Board.submitTime(track, name, time, path, ghost, car);
    if (onBoard) {
      lists = await Board.topBoth(track);
      for (const p of Object.keys(PERIODS)) ranks[p] = lists[p].findIndex((e) => Board.nameKey(e.name) === Board.nameKey(name) && Math.abs(e.time - time) < 0.002);
    }
    // this run is now your shared ghost on the board (the server saved the same run), ready for the next race
    if (ghost && (ranks.all >= 0 || ranks.week >= 0)) shared = { key: sharedKey(track, name), ghost: { name, time, body: car, samples: recording, air }, loading: null };
  } catch (e) {
    error = e.refused ? e.message : 'Couldn\'t reach the leaderboard, so this time wasn\'t saved online.';
  }
  solo.lists = lists;
  solo.ranks = ranks;
  if (!race || race !== thisRace) return; // left, or pressed R for a new run while the time was saving
  const map = MAPS.find((m) => m.id === track) || dailyById(track) || { name: 'Daily' }; // a daily run can end after midnight
  $('#results-title').textContent = `Time Trial · ${map.name}`;
  const verdict = $('#solo-verdict');
  verdict.classList.remove('hidden');
  const big = (text) => `<span class="big">${text}</span>`;
  if (error) { verdict.innerHTML = big(fmtTime(time)); verdict.append(error); }
  else if (ranks.all === 0) verdict.innerHTML = big('NEW RECORD!') + fmtTime(time);
  else if (ranks.week === 0) verdict.innerHTML = big('FASTEST THIS WEEK!') + fmtTime(time) + (ranks.all > 0 ? ` · #${ranks.all + 1} all time` : '');
  else if (ranks.week > 0 || ranks.all > 0) {
    const places = [ranks.week >= 0 && `#${ranks.week + 1} this week`, ranks.all >= 0 && `#${ranks.all + 1} all time`].filter(Boolean);
    verdict.innerHTML = big(`${places.join(' · ')}!`) + fmtTime(time);
  } else {
    const cutoff = lists.week[Board.TOP_N - 1];
    verdict.innerHTML = big(fmtTime(time)) + (cutoff ? `This week's top ${Board.TOP_N} needs ${fmtTime(cutoff.time)} (${(time - cutoff.time).toFixed(2)}s faster)` : '');
  }
  const medal = medalFor(track, time), targets = MEDALS[track];
  const medalNote = medal >= 0 && (medalBefore < 0 || medal < medalBefore) ? `${MEDAL_ICONS[medal]} ${MEDAL_NAMES[medal]} medal!`
    : targets && medal !== 0 ? `${(time - targets[medal < 0 ? 2 : medal - 1]).toFixed(2)}s off ${MEDAL_NAMES[medal < 0 ? 2 : medal - 1].toLowerCase()}` : null;
  const notes = [medalNote, newBest && 'New personal best!', newGhost && 'Saved as your ghost 👻'].filter(Boolean);
  if (notes.length && !error) verdict.insertAdjacentHTML('beforeend', `<br>${notes.join(' · ')}`);
  if (ranks.week < 0 && ranks.all >= 0) solo.period = 'all';
  if (ranks.week >= 0 && ranks.all < 0) solo.period = 'week';
  $('#res-tabs').classList.toggle('hidden', track.startsWith('daily-')); // the daily board is just today's
  renderBoards();
  refreshEveryone();
  $('#results-host').classList.add('hidden');
  $('#results-wait').classList.add('hidden');
  $('#solo-actions').classList.remove('hidden');
  $('#results').classList.remove('hidden');
  $('#touch').classList.add('hidden');
  if (ranks.week >= 0 || ranks.all >= 0) { Sound.tone(784, 0.15); setTimeout(() => Sound.tone(988, 0.15), 160); setTimeout(() => Sound.tone(1318, 0.5), 320); }
}

// ------------------------------------------------------------------ input

const keys = { up: false, down: false, left: false, right: false, steer: 0, throttle: 0 };
const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  Space: 'item', KeyE: 'item', ShiftLeft: 'item', ShiftRight: 'item',
};

addEventListener('keydown', (e) => {
  if (app.screen !== 'game' || e.target.tagName === 'INPUT') return;
  const k = KEYMAP[e.code];
  if (!k) return;
  e.preventDefault();
  if (k === 'item') { if (!e.repeat) useItem(); } else keys[k] = true;
});
addEventListener('keyup', (e) => {
  const k = KEYMAP[e.code];
  if (k && k !== 'item') keys[k] = false;
});
addEventListener('blur', () => { keys.up = keys.down = keys.left = keys.right = false; keys.steer = keys.throttle = 0; });

// Touch: a joystick appears wherever the left thumb lands (drag up = gas, down = brake, sideways = steer),
// plus GAS / BRAKE / item buttons on the right. Real touches use touch events with preventDefault, because
// iPhone Safari otherwise treats an upward drag as a page scroll and cancels the gesture halfway.
const JOY_R = 60;
const joy = { id: null, sx: 0, sy: 0 };
function joyStart(id, x, y) {
  if (joy.id !== null) return;
  joy.id = id; joy.sx = x; joy.sy = y;
  const el = $('#joy');
  el.style.left = x + 'px'; el.style.top = y + 'px';
  el.classList.add('on');
}
function joyMove(x, y) {
  let dx = (x - joy.sx) / JOY_R, dy = (y - joy.sy) / JOY_R;
  const l = Math.hypot(dx, dy);
  if (l > 1) { dx /= l; dy /= l; }
  $('#joy').firstElementChild.style.transform = `translate(${dx * 34}px,${dy * 34}px)`;
  const dead = (v) => (Math.abs(v) < 0.12 ? 0 : Math.sign(v) * ((Math.abs(v) - 0.12) / 0.88));
  // softer near the middle so small thumb moves don't swing the car; full lock still reachable
  keys.steer = Math.sign(dx) * Math.abs(dead(dx)) ** 1.4;
  keys.throttle = Math.max(-1, Math.min(1, -dead(dy) * 1.25)); // full gas a little before the edge
}
function joyEnd() {
  joy.id = null;
  keys.steer = keys.throttle = 0;
  const el = $('#joy');
  el.classList.remove('on');
  el.firstElementChild.style.transform = '';
}
function initTouch() {
  const zone = $('#joy-zone');
  const opts = { passive: false };
  const find = (list) => [...list].find((t) => t.identifier === joy.id);
  zone.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const t = e.changedTouches[0];
    joyStart(t.identifier, t.clientX, t.clientY);
  }, opts);
  zone.addEventListener('touchmove', (e) => {
    e.preventDefault();
    const t = find(e.changedTouches);
    if (t) joyMove(t.clientX, t.clientY);
  }, opts);
  const touchEnd = (e) => { if (find(e.changedTouches)) joyEnd(); };
  zone.addEventListener('touchend', touchEnd);
  zone.addEventListener('touchcancel', touchEnd);
  // mouse (desktop testing)
  zone.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') joyStart('mouse', e.clientX, e.clientY); });
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && joy.id === 'mouse') joyMove(e.clientX, e.clientY); });
  addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse' && joy.id === 'mouse') joyEnd(); });
  // Buttons also use touch events on phones (preventDefault stops scrolling, zooming and long-press menus);
  // pointer events cover the mouse when testing on a computer.
  document.querySelectorAll('#touch button').forEach((b) => {
    const k = b.dataset.k;
    const set = (on) => {
      if (b.classList.contains('on') === on) return;
      b.classList.toggle('on', on);
      if (k === 'item') { if (on) useItem(); } else keys[k] = on;
    };
    b.addEventListener('touchstart', (e) => { e.preventDefault(); set(true); }, opts);
    b.addEventListener('touchend', (e) => { e.preventDefault(); set(false); }, opts);
    b.addEventListener('touchcancel', () => set(false));
    b.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') set(true); });
    ['pointerup', 'pointerleave'].forEach((ev) => b.addEventListener(ev, (e) => { if (e.pointerType === 'mouse') set(false); }));
  });
}

// ------------------------------------------------------------------ race setup

function startRace(info, delay) {
  const map = MAPS.find((m) => m.id === info.map) || MAPS[0];
  const track = getTrack(map);
  const players = new Map(app.room.players.map((p) => [p.id, p]));
  race = {
    map, track, mode: info.mode, laps: info.laps,
    startAt: performance.now() + delay, clock: -delay / 1000,
    cars: new Map(), myCar: null, myId: app.me, spectator: !info.grid.includes(app.me),
    acc: 0, sendTimer: 0, hudTimer: 0,
    boxes: info.mode === 'fun' ? track.boxes.map((b, i) => ({ ...b, on: info.boxes ? !!info.boxes[i] : true })) : [],
    hazards: new Map(), bombs: [],
    item: null, rolling: 0, awaitingItem: false,
    places: new Map(), finished: false, finishTime: null, out: 0, // out: racers knocked out (elimination)
    lapShown: 1, countdownShown: null, zapFlash: 0, shake: 0, endsAt: null,
    leader: () => rankedCars()[0],
  };
  info.grid.forEach((id, k) => {
    const p = players.get(id) || { name: 'Racer', color: '#888888' };
    const s = track.length - 90 - Math.floor(k / 2) * 95;
    const pos = track.pointAt(s, k % 2 ? 0.42 : -0.42);
    race.cars.set(id, {
      id, name: p.name, color: p.color, body: p.body, x: pos.x, y: pos.y, a: pos.angle, vx: 0, vy: 0, vr: 0,
      s, tp: s - track.length, hint: null, boost: 0, shield: 0, spin: 0, offroad: false, target: null, zapFx: 0,
    });
  });
  race.myCar = race.cars.get(app.me) || null;
  if (race.myCar) race.myCar.hint = track.nearest(race.myCar.x, race.myCar.y).i;

  show('game');
  $('#results').classList.add('hidden');
  $('#hud-target').classList.add('hidden');
  $('#hud-ghost').classList.add('hidden');
  $('#res-tabs').classList.add('hidden');
  $('#spectate').textContent = 'Race in progress, you\'re spectating. You\'ll join the next race.';
  $('#spectate').classList.toggle('hidden', !race.spectator);
  $('#hud-item').classList.toggle('hidden', race.mode !== 'fun' || race.spectator);
  $('#touch .t-item').classList.toggle('hidden', race.mode !== 'fun'); // items only exist in Fun mode
  $('#ends-in').classList.add('hidden');
  $('#touch').classList.toggle('hidden', !isTouch || race.spectator);
  joyEnd();
  $('#banner').classList.remove('show');
  $('#countdown').textContent = '';
  setupMinimap();
  R.buildRace(race);
  Sound.engineOn();
}

function leaveRaceView() {
  race = null;
  R.disposeRace();
  Sound.engineOff();
  $('#results').classList.add('hidden');
}

// ------------------------------------------------------------------ physics

function stepCar(car, dt, ctl) {
  const tr = race.track;
  const cos = Math.cos(car.a), sin = Math.sin(car.a);
  let vf = car.vx * cos + car.vy * sin;
  let vr = -car.vx * sin + car.vy * cos;
  const prevAngle = car.a;
  const air = car.z != null;
  const sec = tr.special[car.hint ?? 0] >= 0 ? tr.sections[tr.special[car.hint ?? 0]] : null;
  const onRails = !air && sec && sec.type !== 'gap'; // loops and corkscrews steer for you
  const surface = air ? 0 : tr.surf[car.hint ?? 0];
  const C = carStats(car.body);
  const grip = race.map.grip * (surface === 3 ? Math.min(1, 0.3 * C.ice) : 1) * C.grip;
  if (car.boost > 0) car.boost -= dt;
  if (car.shield > 0) car.shield -= dt;

  if (car.spin > 0) {
    car.spin -= dt;
    car.a += 10 * dt;
    vf *= Math.exp(-2.2 * dt);
    vr *= Math.exp(-2.2 * dt);
  } else if (air) {
    vf -= vf * 0.05 * dt; // flying: no grip to steer or accelerate with
  } else {
    const boosting = car.boost > 0;
    const surfaceMax = surface === 1 ? 330 : surface === 2 ? 290 : Infinity;
    const top = Math.min(car.offroad ? PHYS.offroadMax * C.grass : PHYS.maxSpeed * C.speed, surfaceMax) * (boosting ? 1.5 : 1);
    // gas/brake are 0..1: keys give 1, the touch joystick gives anything in between
    const gas = ctl.up ? 1 : Math.max(0, ctl.throttle || 0), brake = ctl.down ? 1 : Math.max(0, -(ctl.throttle || 0));
    const thrust = gas * PHYS.accel * C.accel * (boosting ? 1.8 : 1) * (vf < 0 ? 2 : 1) + (boosting ? 350 : 0);
    if (thrust) vf = Math.min(vf + thrust * dt, Math.max(vf, top)); // accelerate up to top speed, never past it
    if (brake) vf -= brake * (vf > 5 ? PHYS.brake : PHYS.accel * 0.6) * dt;
    if (!gas && !brake && !boosting) vf -= vf * 0.9 * dt;
    if (vf > top) vf -= (vf - top) * (car.offroad ? 3.5 : 2.5) * dt;
    if (vf < -PHYS.reverse) vf = -PHYS.reverse;
    const steer = (ctl.right ? 1 : 0) - (ctl.left ? 1 : 0) || ctl.steer || 0;
    const authority = Math.min(1, Math.abs(vf) / 110) * (vf >= 0 ? 1 : -1);
    const highSpeedDamp = 1 - 0.3 * Math.min(1, Math.abs(vf) / (PHYS.maxSpeed * C.speed));
    if (onRails) {
      car.a += angleDiff(tr.pointAt(car.s).angle, car.a) * Math.min(1, 10 * dt);
      if (vf > -20) vf = Math.max(vf, LOOP_MIN_SPEED);
    } else car.a += steer * PHYS.turn * C.turn * highSpeedDamp * authority * dt;
  }
  // hills: slower going up, faster coming down
  if (!air && !onRails) vf -= 650 * tr.slopeAt(car.s) * Math.cos(car.a - tr.pointAt(car.s).angle) * dt;

  // World velocity, rotated part of the way toward the new heading (less on ice = slides).
  let vx = cos * vf - sin * vr, vy = sin * vf + cos * vr;
  const turned = (car.a - prevAngle) * (car.spin > 0 ? 0.1 : Math.min(1, 0.55 + 0.45 * grip));
  const tc = Math.cos(turned), ts = Math.sin(turned);
  [vx, vy] = [vx * tc - vy * ts, vx * ts + vy * tc];
  const nc = Math.cos(car.a), ns = Math.sin(car.a);
  vf = vx * nc + vy * ns;
  vr = (-vx * ns + vy * nc) * Math.exp(-PHYS.latGrip * grip * (car.offroad ? 0.7 : 1) * dt);
  car.vr = vr;
  car.vx = nc * vf - ns * vr;
  car.vy = ns * vf + nc * vr;
  car.x += car.vx * dt;
  car.y += car.vy * dt;

  const near = ownBranchNearest(car);
  const limit = tr.half[near.i] + tr.runoffAt[near.i] - CAR_R + 4;
  if (near.d > limit) {
    const nx = (car.x - near.px) / near.d, ny = (car.y - near.py) / near.d;
    car.x = near.px + nx * limit;
    car.y = near.py + ny * limit;
    const vn = car.vx * nx + car.vy * ny;
    if (vn > 0) {
      car.vx = (car.vx - nx * vn * 1.5) * 0.85;
      car.vy = (car.vy - ny * vn * 1.5) * 0.85;
      if (vn > 150) { race.shake = Math.min(8, vn / 40); Sound.thud(); }
    }
  }
  car.offroad = near.d > tr.half[near.i] + 10;
}

// Boost pads, jumps and loop entries, after the car has moved from prevS to car.s.
const GRAVITY = 700, LOOP_MIN_SPEED = 230, LOOP_ENTRY_SPEED = 170;
function trackFeatures(car, prevS, dt, isMe) {
  const tr = race.track, L = tr.length;
  const passed = (at) => { const a = tr.wrap(at - prevS), b = tr.wrap(car.s - prevS); return b < L / 2 && a > 0 && a <= b; };
  const fwdSpeed = car.vx * Math.cos(car.a) + car.vy * Math.sin(car.a);
  for (const b of tr.boosts) {
    if (car.z == null && passed(b) && car.spin <= 0) {
      car.boost = Math.max(car.boost, 1.2);
      if (isMe) Sound.noise(0.5, 0.2, 1800);
    }
  }
  for (const sec of tr.sections) {
    if (sec.type === 'gap') {
      if (car.z == null && passed(sec.s0)) { // off the lip
        let v = Math.hypot(car.vx, car.vy);
        if (v > 600) { car.vx *= 600 / v; car.vy *= 600 / v; v = 600; }
        car.z = tr.heightAt(sec.s0);
        car.vz = Math.max(60, 0.55 * Math.max(0, fwdSpeed));
      }
    } else if (sec.type === 'loop' && car.z == null && passed(sec.s0) && fwdSpeed < LOOP_ENTRY_SPEED) {
      // not enough speed to get round: roll back out
      const back = tr.pointAt(sec.s0 - 40);
      car.x = back.x + (car.x - tr.pointAt(car.s).x); car.y = back.y + (car.y - tr.pointAt(car.s).y);
      car.vx = -Math.cos(car.a) * 120; car.vy = -Math.sin(car.a) * 120;
      car.tp -= tr.wrap(car.s - (sec.s0 - 40));
      car.s = tr.wrap(sec.s0 - 40);
      if (isMe) toast('Too slow for the loop! Get a run-up');
    }
  }
  if (car.z == null) {
    const at = tr.sectionAt(car.s);
    if (at && at.sec.type === 'gap') { car.z = tr.heightAt(car.s); car.vz = 0; } // rolled into the gap
    return;
  }
  car.vz -= GRAVITY * dt;
  car.z += car.vz * dt;
  const at = tr.sectionAt(car.s);
  const ground = tr.heightAt(car.s);
  const landed = (!at || at.sec.type !== 'gap') && car.z <= ground;
  if (landed && car.z > ground - 30) {
    if (isMe && car.vz < -250) { race.shake = Math.min(8, -car.vz / 60); Sound.thud(); }
    car.z = null; car.vz = 0;
  } else if (landed || car.z < ground - 120) { // fell in (or hit the far cliff): back on the road just past the gap
    const gap = at && at.sec.type === 'gap' ? at.sec : tr.sections.filter((x) => x.type === 'gap')
      .reduce((best, x) => (tr.wrap(car.s - x.s0) < tr.wrap(car.s - best.s0) ? x : best));
    let s = tr.wrap(gap.s0 + gap.len + 120);
    if (tr.wrap(s - car.s) > L / 2) s = car.s; // already past that spot: put it back right here
    const p = tr.pointAt(s);
    car.tp += tr.wrap(s - car.s);
    Object.assign(car, { x: p.x, y: p.y, a: p.angle, vx: Math.cos(p.angle) * 120, vy: Math.sin(p.angle) * 120, s, z: null, vz: 0, spin: 0 });
    car.hint = tr.nearest(p.x, p.y).i;
    if (isMe) { toast('Missed the jump!'); Sound.thud(); }
  }
}

// Searches only near the car's last spot, so on a bridge you stay on the bridge.
function ownBranchNearest(car) {
  const tr = race.track;
  const near = tr.nearest(car.x, car.y, car.hint, 40);
  return near.d > tr.width / 2 + tr.runoff + 150 ? tr.nearest(car.x, car.y) : near;
}

const CORNER_FLIP = 450;
function insideBarriers(tr, car, near) {
  const was = tr.pointAt(car.s), i = car.hint ?? near.i;
  return near.d <= tr.half[near.i] + tr.runoffAt[near.i] && Math.hypot(car.x - was.x, car.y - was.y) <= tr.half[i] + tr.runoffAt[i];
}

function updateProgress(car) {
  const tr = race.track;
  const near = ownBranchNearest(car);
  car.hint = near.i;
  let ds = near.s - car.s;
  if (ds > tr.length / 2) ds -= tr.length;
  if (ds < -tr.length / 2) ds += tr.length;
  // Big jumps = shortcut or glitch, no credit. Except on the grass inside a tight corner, where the closest
  // road point flips across the bend while the car is still inside the barriers: that's a real drive.
  if (Math.abs(ds) < 250 || (Math.abs(ds) < CORNER_FLIP && insideBarriers(tr, car, near))) car.tp += ds;
  car.s = near.s;
}

function collideCars(me) {
  for (const c of race.cars.values()) {
    if (c === me || !c.target) continue;
    const dx = me.x - c.x, dy = me.y - c.y;
    const d = Math.hypot(dx, dy);
    if (d <= 0 || d >= CAR_R * 2) continue;
    const nx = dx / d, ny = dy / d;
    // Each player's game pushes its own car, so move only its share of the overlap, a little per step.
    // (Moving the whole overlap every step let a car glued to your bumper fling you along.)
    // The heavier car gets pushed less: share is half for equal cars.
    const mine = carStats(me.body).mass, theirs = carStats(c.body).mass, share = theirs / (mine + theirs);
    const push = Math.min(3, (CAR_R * 2 - d) * share);
    me.x += nx * push;
    me.y += ny * push;
    const rel = (me.vx - c.vx) * nx + (me.vy - c.vy) * ny;
    if (rel < 0) {
      const before = Math.hypot(me.vx, me.vy);
      me.vx -= nx * rel * share;
      me.vy -= ny * rel * share;
      const after = Math.hypot(me.vx, me.vy), cap = Math.max(before, PHYS.maxSpeed * carStats(me.body).speed);
      if (after > cap) { me.vx *= cap / after; me.vy *= cap / after; } // a bump never makes you faster than top speed
      if (rel < -120) Sound.thud();
    }
  }
}

function autopilot(car) {
  const ahead = race.track.pointAt(car.s + 160);
  const diff = angleDiff(Math.atan2(ahead.y - car.y, ahead.x - car.x), car.a);
  const speed = Math.hypot(car.vx, car.vy);
  return { up: speed < 240, down: false, left: diff < -0.08, right: diff > 0.08 };
}

function hitSpin(car, secs) {
  if (car.shield > 0) {
    car.shield = 0;
    R.burst(race, car.x, car.y, '#7ff3ff', 24, 260, 5, car.h);
    Sound.tone(900, 0.2, 'triangle', 0.15, -500);
    return false;
  }
  car.spin = secs;
  car.boost = 0;
  race.shake = 7;
  Sound.tone(500, 0.5, 'sawtooth', 0.12, -380);
  return true;
}

// ------------------------------------------------------------------ items

function useItem() {
  const me = race && race.myCar;
  if (!me || !race.item || race.rolling > 0 || race.clock < 0 || race.finished || me.spin > 0) return;
  const kind = race.item;
  race.item = null;
  const fx = Math.cos(me.a), fy = Math.sin(me.a);
  const msg = { t: 'use', kind, x: me.x, y: me.y, vx: 0, vy: 0 };
  if (kind === 'boost') { me.boost = 1.4; Sound.noise(0.6, 0.25, 1600); }
  if (kind === 'shield') { me.shield = 8; Sound.tone(400, 0.3, 'triangle', 0.15, 500); }
  if (kind === 'oil') { msg.x = me.x - fx * 44; msg.y = me.y - fy * 44; }
  if (kind === 'bomb') {
    msg.x = me.x + fx * 26; msg.y = me.y + fy * 26;
    msg.vx = me.vx + fx * 520; msg.vy = me.vy + fy * 520;
  }
  Net.send(msg);
}

// ------------------------------------------------------------------ frame update

function updateRace(dt, now) {
  race.clock = (now - race.startAt) / 1000;
  const me = race.myCar;

  if (me && !race.spectator) {
    const ctl = race.finished ? autopilot(me) : race.clock >= 0 ? keys : {};
    race.acc += dt;
    let steps = 0;
    while (race.acc >= STEP && steps < 12) {
      const prevS = me.s;
      stepCar(me, STEP, ctl);
      updateProgress(me);
      trackFeatures(me, prevS, STEP, true);
      collideCars(me);
      race.acc -= STEP;
      steps++;
    }
    if (steps >= 12) race.acc = 0;
    checkLaps(me);
    checkPickups(me, now);
    sendState(me, dt);
    Sound.engineSet(Math.hypot(me.vx, me.vy), me.boost > 0);
  }

  if (race.solo && me) updateSolo();
  for (const c of race.cars.values()) if (c !== me) updateRemote(c, dt, now);
  updateBombs(now);
  updateEffects(dt);
  updateCountdown();
  if (race.rolling > 0) race.rolling -= dt;
  race.hudTimer -= dt;
  if (race.hudTimer <= 0) { race.hudTimer = 0.1; updateHud(); }
}

function checkLaps(me) {
  const L = race.track.length;
  if (race.finished) return;
  const elim = race.mode === 'elim' && race.cars.size + race.out > 1;
  if (me.tp >= race.laps * L && !elim) {
    race.finished = true;
    race.finishTime = race.clock;
    race.item = null;
    Net.send({ t: 'finish', time: race.clock });
    banner('FINISH!', 2000);
    if (race.solo) {
      const t = race.clock, rec = race.recording, air = race.recAir;
      rec.push(Math.round(me.x), Math.round(me.y), Math.round(me.a * 1000) / 1000, Math.round(me.tp));
      setTimeout(() => finishSolo(t, rec, air), 1300);
    }
    Sound.tone(523, 0.15); setTimeout(() => Sound.tone(659, 0.15), 150); setTimeout(() => Sound.tone(784, 0.4), 300);
    return;
  }
  const lap = Math.floor(me.tp / L) + 1;
  if (lap > race.lapShown && (!elim || lap <= race.laps)) {
    race.lapShown = lap;
    banner(elim ? (lap === race.laps ? 'FINAL DUEL!' : `LAP ${lap} · ${race.cars.size} LEFT`) : lap === race.laps ? 'FINAL LAP!' : `LAP ${lap}`, 1600);
    Sound.tone(880, 0.12, 'square', 0.1);
    setTimeout(() => Sound.tone(1175, 0.2, 'square', 0.1), 120);
  }
}

function checkPickups(me, now) {
  if (race.mode !== 'fun' || race.finished) return;
  if (!race.item && !race.awaitingItem && race.rolling <= 0) {
    race.boxes.forEach((b, i) => {
      if (b.on && Math.hypot(me.x - b.x, me.y - b.y) < CAR_R + 22) {
        b.on = false;
        race.awaitingItem = true;
        Net.send({ t: 'pickup', bid: i });
        R.burst(race, b.x, b.y, '#ffe66b', 14, 180, 5, b.h + 16);
        Sound.tone(660, 0.1, 'triangle', 0.15, 400);
      }
    });
  }
  for (const [hid, h] of race.hazards) {
    if (h.by === app.me && now - h.born < 1200) continue;
    if (Math.hypot(me.x - h.x, me.y - h.y) < CAR_R + 20) {
      race.hazards.delete(hid);
      Net.send({ t: 'hit', hid });
      hitSpin(me, 1.1);
    }
  }
}

function sendState(me, dt) {
  race.sendTimer += dt;
  if (race.sendTimer < 0.05) return;
  race.sendTimer = 0;
  Net.send({
    t: 's', x: r1(me.x), y: r1(me.y), a: Math.round(me.a * 1000) / 1000,
    vx: r1(me.vx), vy: r1(me.vy), tp: r1(me.tp), z: me.z == null ? undefined : r1(me.z),
    f: (me.boost > 0 ? 1 : 0) | (me.shield > 0 ? 2 : 0) | (me.spin > 0 ? 4 : 0) | (me.offroad ? 8 : 0),
  });
}

function updateRemote(c, dt, now) {
  const t = c.target;
  if (!t) return;
  const ahead = Math.min(0.25, (now - t.time) / 1000);
  const px = t.x + t.vx * ahead, py = t.y + t.vy * ahead;
  const k = 1 - Math.exp(-14 * dt);
  if (Math.hypot(px - c.x, py - c.y) > 400) { c.x = px; c.y = py; c.a = t.a; }
  else { c.x += (px - c.x) * k; c.y += (py - c.y) * k; c.a += angleDiff(t.a, c.a) * k; }
  c.vx = t.vx; c.vy = t.vy; c.tp = t.tp;
  c.z = t.z == null ? null : t.z;
  c.boost = t.f & 1 ? 1 : 0;
  c.shield = t.f & 2 ? 1 : 0;
  c.spin = t.f & 4 ? 1 : 0;
  c.offroad = !!(t.f & 8);
  c.vr = -c.vx * Math.sin(c.a) + c.vy * Math.cos(c.a);
}

function updateBombs(now) {
  race.bombs = race.bombs.filter((b) => {
    const t = (now - b.t0) / 1000;
    if (t < BOMB_FLIGHT) return true;
    const ex = b.x + b.vx * BOMB_FLIGHT, ey = b.y + b.vy * BOMB_FLIGHT;
    R.explosion(race, ex, ey, BOMB_RADIUS);
    Sound.noise(0.7, 0.5, 500);
    const me = race.myCar;
    if (me && !race.spectator && b.by !== app.me) {
      const d = Math.hypot(me.x - ex, me.y - ey);
      if (d < BOMB_RADIUS && hitSpin(me, 1.4)) {
        me.vx += (me.x - ex) / (d || 1) * 220;
        me.vy += (me.y - ey) / (d || 1) * 220;
      }
    }
    return false;
  });
}

function updateEffects(dt) {
  race.shake *= Math.exp(-8 * dt);
  race.zapFlash = Math.max(0, race.zapFlash - dt * 2);
  $('#flash').style.opacity = race.zapFlash * 0.6;
}

function updateCountdown() {
  const el = $('#countdown');
  const c = race.clock;
  let text = '';
  if (!race.spectator && c < 0 && c >= -3) text = String(Math.ceil(-c));
  else if (!race.spectator && c >= 0 && c < 0.9) text = 'GO!';
  if (text !== race.countdownShown) {
    race.countdownShown = text;
    el.textContent = text;
    el.classList.remove('pulse');
    void el.offsetWidth;
    if (text) {
      el.classList.add('pulse');
      if (text === 'GO!') Sound.tone(1046, 0.5, 'square', 0.14);
      else Sound.tone(523, 0.2, 'square', 0.12);
    }
  }
}

let bannerTimer;
function banner(text, ms) {
  const el = $('#banner');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ------------------------------------------------------------------ HUD

function rankedCars() {
  return [...race.cars.values()].sort((a, b) => {
    const pa = race.places.get(a.id), pb = race.places.get(b.id);
    if (pa && pb) return pa - pb;
    if (pa) return -1;
    if (pb) return 1;
    return b.tp - a.tp;
  });
}

function updateHud() {
  const ranked = rankedCars();
  const me = race.myCar;
  $('#hud-pos-of').textContent = `/${ranked.length}`;
  if (me && !race.spectator) {
    $('#hud-pos').textContent = ordinal(ranked.indexOf(me) + 1);
    const lap = Math.max(1, Math.min(race.laps, Math.floor(me.tp / race.track.length) + 1));
    $('#hud-lap').textContent = `${lap}/${race.laps}`;
    $('#hud-time').textContent = fmtTime(race.finished ? race.finishTime : Math.max(0, race.clock));
    $('#hud-speed').textContent = $('#hud-speed-inline').textContent = Math.round(Math.hypot(me.vx, me.vy) * 0.45);
    if (race.solo) updateSoloHud(me);
  } else {
    $('#hud-pos').textContent = '👀';
    $('#hud-lap').textContent = `-/${race.laps}`;
    $('#hud-time').textContent = '';
  }

  $('#board').innerHTML = ranked.map((c, i) => {
    const place = race.places.get(c.id);
    const safe = c.name.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
    return `<li class="${c === me ? 'me' : ''}"><span class="pl">${i + 1}</span><span class="dot" style="background:${safeColor(c.color)}"></span>${safe}${place ? '<span class="fin">🏁</span>' : ''}</li>`;
  }).join('');

  const slot = $('#hud-item');
  slot.classList.toggle('rolling', race.rolling > 0);
  const kinds = Object.keys(ITEMS);
  $('#item-icon').textContent = race.rolling > 0 ? ITEMS[kinds[Math.floor(Math.random() * kinds.length)]].icon
    : race.item ? ITEMS[race.item].icon : '';
  slot.style.opacity = race.item || race.rolling > 0 ? 1 : 0.45;

  const endsIn = $('#ends-in');
  if (race.mode === 'elim' && race.cars.size > 1 && race.clock >= 0) {
    const last = me && !race.spectator && !race.finished && ranked[ranked.length - 1] === me;
    endsIn.textContent = last ? '⚠ You\'re last! Pass someone before the line' : `${ranked.length} left · last place each lap is out`;
    endsIn.classList.toggle('danger', last);
    endsIn.classList.remove('hidden');
  } else if (race.endsAt && !race.finished) {
    const secs = Math.max(0, Math.ceil((race.endsAt - performance.now()) / 1000));
    endsIn.textContent = `Race ends in ${secs}s`;
    endsIn.classList.remove('hidden');
  } else endsIn.classList.add('hidden');
}

// ------------------------------------------------------------------ rendering

const canvas = $('#canvas');
const minimap = { canvas: $('#minimap'), scale: 1, ox: 0, oy: 0 };
addEventListener('resize', () => { if (app.screen === 'game') R.resize(); });

function setupMinimap() {
  const mc = minimap.canvas;
  mc.width = 360; mc.height = 280;
  const { minX, minY, maxX, maxY } = race.track.bounds;
  const pad = 30;
  minimap.scale = Math.min((mc.width - pad * 2) / (maxX - minX), (mc.height - pad * 2) / (maxY - minY));
  minimap.ox = mc.width / 2 - ((minX + maxX) / 2) * minimap.scale;
  minimap.oy = mc.height / 2 - ((minY + maxY) / 2) * minimap.scale;
}

function drawMinimap() {
  const mc = minimap.canvas, c = mc.getContext('2d');
  const s = minimap.scale;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, mc.width, mc.height);
  c.setTransform(s, 0, 0, s, minimap.ox, minimap.oy);
  c.lineJoin = 'round';
  c.strokeStyle = 'rgba(255,255,255,0.85)';
  c.lineWidth = 12 / s;
  c.stroke(race.track.path);
  c.strokeStyle = race.map.theme.track;
  c.lineWidth = 6 / s;
  c.stroke(race.track.path);
  const start = race.track.pointAt(0);
  c.fillStyle = '#fff';
  c.fillRect(start.x - 8 / s, start.y - 8 / s, 16 / s, 16 / s);
  const others = [...race.cars.values()].filter((car) => car !== race.myCar);
  const drawOrder = race.myCar ? [...others, race.myCar] : others; // own dot on top
  for (const car of drawOrder) {
    const me = car === race.myCar;
    c.fillStyle = car.color;
    c.strokeStyle = me ? '#fff' : 'rgba(0,0,0,0.6)';
    c.lineWidth = (me ? 4 : 2) / s;
    c.beginPath(); c.arc(car.x, car.y, (me ? 11 : 8) / s, 0, 7); c.fill(); c.stroke();
  }
}

// ------------------------------------------------------------------ results

function showResults(order) {
  $('#results-title').textContent = 'Results';
  $('#solo-verdict').classList.add('hidden');
  $('#solo-actions').classList.add('hidden');
  $('#res-tabs').classList.add('hidden');
  const list = $('#results-list');
  list.innerHTML = '';
  order.forEach((p, i) => {
    const li = document.createElement('li');
    li.style.animationDelay = `${i * 0.08}s`;
    const placed = p.time != null || p.win || p.elim != null; // elimination results have places but no times
    const medal = placed ? ['🥇', '🥈', '🥉'][i] || ordinal(i + 1) : '–';
    const right = p.win ? 'Winner 🏆' : p.elim != null ? `Out on lap ${Math.trunc(p.elim)}` : fmtTime(p.time);
    li.innerHTML = `<span class="medal">${medal}</span><span class="dot" style="width:14px;height:14px;border-radius:50%;background:${safeColor(p.color)}"></span><span class="nm"></span><span class="t">${right}</span>`;
    li.querySelector('.nm').textContent = p.name + (p.id === app.me ? ' (you)' : '');
    list.appendChild(li);
  });
  updateResultsButtons();
  $('#results').classList.remove('hidden');
  $('#touch').classList.add('hidden');
  if (order[0] && order[0].id === app.me && (order[0].time != null || order[0].win)) {
    Sound.tone(784, 0.15); setTimeout(() => Sound.tone(988, 0.15), 160); setTimeout(() => Sound.tone(1318, 0.5), 320);
  }
}

function updateResultsButtons() {
  if (race && race.solo) return;
  const isHost = app.room && app.room.hostId === app.me;
  $('#results-host').classList.toggle('hidden', !isHost);
  $('#results-wait').classList.toggle('hidden', isHost);
}

// ------------------------------------------------------------------ server messages

// Party messages come from the host's browser, which its owner can change: clean what gets shown, so a
// changed host can't put HTML into other players' pages (colors go into style attributes).
const COLOR_OK = /^#[0-9a-fA-F]{6}$/;
const safeColor = (c) => (COLOR_OK.test(String(c)) ? c : '#888888');
function cleanPlayer(p) {
  p = p && typeof p === 'object' ? p : {};
  const name = cleanName(p.name).slice(0, 16);
  return {
    ...p, id: String(p.id), name: name && !nameProblem(name) ? name : 'Racer', color: safeColor(p.color),
    body: R.BODIES.some((b) => b.id === p.body) ? p.body : 'racer', time: Number.isFinite(p.time) ? p.time : null,
    win: p.win === true, elim: Number.isFinite(p.elim) ? p.elim : null,
  };
}
function cleanRoom(room) {
  room = room && typeof room === 'object' ? room : {};
  return { ...room, code: String(room.code || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12), players: Array.isArray(room.players) ? room.players.slice(0, 8).map(cleanPlayer) : [] };
}

const handlers = {
  joined(m) {
    app.me = m.you;
    m.room = cleanRoom(m.room);
    app.room = m.room;
    history.replaceState(null, '', `?party=${m.room.code}`);
    if (m.room.state === 'racing' && m.room.race) startRace(m.room.race, 0);
    else { show('lobby'); renderLobby(); }
  },
  room(m) {
    m.room = cleanRoom(m.room);
    app.room = m.room;
    if (m.room.state === 'lobby' && app.screen === 'game') {
      leaveRaceView();
      show('lobby');
    }
    if (app.screen === 'lobby') renderLobby();
    updateResultsButtons();
    if (race) {
      for (const p of m.room.players) {
        const car = race.cars.get(p.id);
        if (car) { car.name = p.name; car.color = p.color; }
      }
    }
  },
  error(m) { toast(m.msg); },
  start(m) { startRace(m, m.delay); },
  s(m) {
    if (!race) return;
    const car = race.cars.get(m.id);
    if (car && car !== race.myCar) car.target = { ...m, time: performance.now() };
  },
  item(m) {
    if (!race) return;
    race.awaitingItem = false;
    race.item = m.kind;
    race.rolling = 1.0;
    setTimeout(() => { if (race && race.item === m.kind) Sound.tone(1200, 0.12, 'triangle', 0.12); }, 1000);
  },
  box(m) {
    if (!race || !race.boxes[m.bid]) return;
    race.boxes[m.bid].on = m.on;
    if (m.on === true && race.awaitingItem) race.awaitingItem = false;
  },
  used(m) {
    if (!race) return;
    const now = performance.now();
    const car = race.cars.get(m.id);
    if (m.kind === 'oil') {
      race.hazards.set(m.hid, { x: m.x, y: m.y, born: now, by: m.id });
      R.addHazard(race, m.hid, m.x, m.y);
      Sound.noise(0.25, 0.2, 400);
    } else if (m.kind === 'bomb') {
      race.bombs.push({ x: m.x, y: m.y, vx: m.vx, vy: m.vy, t0: now, by: m.id, flight: BOMB_FLIGHT });
      Sound.tone(300, 0.3, 'triangle', 0.12, 300);
    } else if (m.kind === 'zap' && car) {
      race.zapFlash = 0.7;
      Sound.noise(0.5, 0.4, 3000);
      for (const c of race.cars.values()) {
        if (c === car || c.tp <= car.tp) continue;
        c.zapFx = 0.8;
        R.zap(race, c);
        if (c === race.myCar && !race.finished) hitSpin(c, 1.4);
      }
      if (m.id !== app.me) toast(`${car.name} used ZAP!`);
    } else if (car && car !== race.myCar) {
      if (m.kind === 'boost') car.boost = 1;
      if (m.kind === 'shield') car.shield = 1;
    }
  },
  gone(m) {
    if (!race) return;
    race.hazards.delete(m.hid);
    R.removeHazard(m.hid);
  },
  finished(m) {
    if (!race) return;
    race.places.set(m.id, m.place);
    if (m.id === app.me) {
      if (race.mode === 'elim' && m.place === 1) { race.finished = true; race.finishTime = race.clock; }
      banner(race.mode === 'elim' && m.place === 1 ? 'LAST ONE STANDING! 🏆' : `${ordinal(m.place)} PLACE!`, 3500);
    } else {
      const car = race.cars.get(m.id);
      if (car && m.place === 1) toast(`${car.name} wins!${m.time == null ? '' : ' ' + fmtTime(m.time)}`);
    }
  },
  // Elimination: a racer was last at the end of a lap.
  out(m) {
    if (!race) return;
    const car = race.cars.get(m.id);
    if (!car) return;
    race.out++;
    race.cars.delete(m.id);
    R.removeCar(m.id);
    Sound.noise(0.4, 0.25, 600);
    if (car === race.myCar) {
      race.myCar = null;
      race.spectator = true;
      race.item = null;
      banner(`OUT! ${ordinal(m.place)} PLACE`, 3000);
      $('#spectate').textContent = `You were last on lap ${m.lap}. Watching the rest…`;
      $('#spectate').classList.remove('hidden');
      $('#touch').classList.add('hidden');
      Sound.engineOff();
    } else toast(`${car.name} is out!`);
  },
  endsIn(m) { if (race) race.endsAt = performance.now() + m.secs * 1000; },
  results(m) {
    if (!race) return;
    race.endsAt = null;
    showResults(Array.isArray(m.order) ? m.order.slice(0, 8).map(cleanPlayer) : []);
  },
  left(m) {
    if (!race) return;
    const car = race.cars.get(m.id);
    if (car) { toast(`${car.name} left`); race.cars.delete(m.id); R.removeCar(m.id); }
  },
};

// ------------------------------------------------------------------ boot

function frame(now) {
  const dt = Math.min(0.05, (now - (frame.last || now)) / 1000);
  frame.last = now;
  if (race && app.screen === 'game') {
    updateRace(dt, now);
    R.render(race, dt, now, keys);
    drawMinimap();
  }
  requestAnimationFrame(frame);
}

R.init(canvas);
initHome();
syncDaily();
initLobby();
initSolo();
initTouch();
$('#btn-quit').onclick = () => { if (race && race.solo) { leaveRaceView(); openSolo(); } else leaveParty(); };
const viewBtn = $('#btn-view');
function switchView() {
  const mode = R.toggleView();
  toast({ chase: 'Chase camera', far: 'Far chase camera', top: 'Top-down camera' }[mode]);
}
viewBtn.onclick = switchView;
addEventListener('keydown', (e) => { if (e.code === 'KeyC' && app.screen === 'game' && e.target.tagName !== 'INPUT') switchView(); });
addEventListener('keydown', (e) => { if (e.code === 'KeyR' && !e.repeat && app.screen === 'game' && e.target.tagName !== 'INPUT') resetCar(); });

// R restarts a solo time trial: back to the start line, timer and laps from zero. It does nothing in parties.
function resetCar() {
  if (race && race.solo) startSoloRace();
}
$('#btn-again').onclick = () => Net.send({ t: 'start' });
$('#btn-to-lobby').onclick = () => Net.send({ t: 'lobby' });
const muteBtn = $('#btn-mute');
muteBtn.textContent = Sound.muted ? '🔇' : '🔊';
muteBtn.onclick = () => {
  Sound.muted = !Sound.muted;
  localStorage.setItem('pr_muted', Sound.muted ? '1' : '0');
  muteBtn.textContent = Sound.muted ? '🔇' : '🔊';
};
requestAnimationFrame(frame);

// handy for debugging from the console
// Test hook for local bot tests only: never on the live site (it let people change their car from the console).
if (['localhost', '127.0.0.1'].includes(location.hostname)) window.__pr = { app, keys, get race() { return race; }, startRace, finishSolo, ghostPose, ghostTimeAt, stepCar, updateProgress, trackFeatures, collideCars, angleDiff, STEP, R };
