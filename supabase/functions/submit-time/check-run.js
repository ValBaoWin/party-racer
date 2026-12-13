// Checks a solo run's replay before its time goes on the leaderboard.
// The game records the car's position every STEP seconds while racing ([x, y, x, y, ...], whole numbers,
// plus one last sample at the finish). This rebuilds the track (maps.js + track.js, loaded as globals
// MAPS and getTrack) and checks that the replay is a real 3-lap drive:
//   - the number of samples matches the time (the clock can't be faked without making the replay longer)
//   - the car never goes faster than the game allows (top speed, more just after a boost pad)
//   - nor faster than the car's physics allow where it is: it starts from a standstill, speeds up at the
//     game's acceleration, and slows to grass speed on the grass (a forged line across the grass at top
//     speed is refused)
//   - the car stays inside the barriers
//   - it actually drives all its laps (3, or the map's laps) (jumps across the track get no credit, as in the game)
// Every limit is the one for the car the run was driven with (CARS in maps.js: top speed, grass speed,
// acceleration). Old games that don't say which car are checked as the Racer, which drives like every
// car did before cars had their own handling.
// Returns null when the run is fine, or a short reason it was refused.
// The same file runs in the browser for testing and in the submit-time Edge Function.

export const STEP = 0.05; // seconds between samples (GHOST_STEP in game.js)
const LAPS = 3;
const TOP = 520; // PHYS.maxSpeed in game.js
const SPEED_OK = 565; // top speed plus slack for downhill runs and whole-number positions
const BOOST_OK = 860; // boost pads allow 1.5x top speed for a moment
const BOOST_WINDOW = 2.2; // seconds a boost (and slowing back down from it) can last
const EDGE_SLACK = 25; // the barrier is at half + runoff - car radius; allow rounding
// The game gives no lap credit for a jump of 250 or more in one physics step (updateProgress). A replay
// sample spans several steps, so it also holds the car's own movement (up to ~45 at boost speed).
const SKIP = 250 + 50;
// ...except a jump under 450 (CORNER_FLIP in game.js) while the car is inside the barriers on both sides of it:
// on the grass inside a tight corner the closest road point flips across the bend, and the game credits that.
const CORNER = 450 + 50;
const WINDOW = 20; // speed is checked over 20 samples (1 s): samples are taken on screen frames, so each
                   // one can be a frame late, which makes single steps look faster than they were
const JITTER = 0.06; // seconds of timing slack per window (a few screen frames)
// The car's physics (PHYS and stepCar in game.js), with a little slack, for the most speed it can have.
const ACCEL = 430 * 1.15, BOOST_ACCEL = 430 * 1.8 + 350;
const ROAD_TOP = 520, GRASS_TOP = 210, OFFROAD_AT = 10 + 15; // offroad past half + 10 (+ rounding)
const DOWNHILL = 650; // speed gained per second per unit of downhill slope
const LONG_WINDOW = 100; // a second, longer check (5 s) where frame timing matters less
const FLIGHT = 1.2; // seconds a car can still be flying after the end of a jump's gap (keeps its speed)
const LOOP_SPEED = 230; // LOOP_MIN_SPEED in game.js: loops keep the car at least this fast

export function checkRun(trackId, time, path, body = 'racer') {
  const map = globalThis.MAPS.find((m) => m.id === trackId) || globalThis.dailyById(trackId);
  if (!map) return 'Unknown track';
  const laps = map.laps || LAPS; // the daily track is 5 laps
  const car = globalThis.CARS[body] || globalThis.CARS.racer;
  const speedOk = SPEED_OK * car.speed, boostOk = BOOST_OK * car.speed;
  const roadTop = ROAD_TOP * car.speed, grassTop = GRASS_TOP * car.grass;
  const accel = ACCEL * car.accel, boostAccel = BOOST_ACCEL - 430 * 1.8 * (1 - car.accel);
  if (!Array.isArray(path) || path.length < 8 || path.length % 2) return 'Missing replay';
  if (!path.every((v) => Number.isFinite(v) && Math.abs(v) < 1e6)) return 'Bad replay';
  const n = path.length / 2;
  // samples at 0, STEP, 2*STEP ... while racing, plus one at the finish
  const expected = Math.floor(time / STEP) + 2;
  if (Math.abs(n - expected) > 3) return 'Replay does not match the time';

  const tr = globalThis.getTrack(map), L = tr.length;
  const gaps = tr.sections.filter((s) => s.type === 'gap');
  const near0 = tr.nearest(path[0], path[1]);
  let hint = near0.i, s = near0.s, progress = 0, boostUntil = -1;
  const steps = [0], boosted = [false]; // distance moved into each sample, and whether a boost was allowed
  // most distance the car's physics allow into each sample, and the speed limit it comes from
  const reach = [0], limit = [0];
  let env = 0; // the most speed the car can have now: it starts from a standstill
  let flyUntil = -1;
  if (near0.d > tr.half[near0.i] + tr.runoffAt[near0.i] + EDGE_SLACK) return 'Replay starts off the track';

  for (let k = 1; k < n; k++) {
    const x = path[k * 2], y = path[k * 2 + 1], px = path[k * 2 - 2], py = path[k * 2 - 1];
    const t = k * STEP;
    let near = tr.nearest(x, y, hint, 40);
    if (near.d > tr.width / 2 + tr.runoff + 150) near = tr.nearest(x, y);
    let ds = tr.wrap(near.s - s);
    if (ds > L / 2) ds -= L;

    // missed a jump: the game puts you back 120 past the end of the gap
    const respawn = Math.abs(ds) >= 40 && gaps.some((g) => {
      const into = tr.wrap(s - g.s0 + 60);
      return into <= g.len + 120 && Math.abs(tr.wrap(near.s - (g.s0 + g.len + 120) + L / 2) - L / 2) < 30;
    });
    if (!respawn) {
      if (near.d > tr.half[near.i] + tr.runoffAt[near.i] + EDGE_SLACK) return 'Car left the track';
      if (tr.boosts.some((b) => { const a = tr.wrap(b - s); return a <= Math.max(0, ds) + 40; })) boostUntil = t + BOOST_WINDOW;
    }
    // a loop the car was too slow for rolls it back: that move isn't driving
    const rollback = ds < -20 && tr.sections.some((sec) => sec.type === 'loop' && Math.abs(tr.wrap(near.s - sec.s0 + 40 + L / 2) - L / 2) < 60);
    steps.push(respawn || rollback ? 0 : Math.hypot(x - px, y - py));
    boosted.push(t <= boostUntil);

    // speed the physics allow here: road or grass top speed (more downhill or boosted), reached at the
    // game's acceleration, and lost again only gradually when going past it
    const at = tr.sectionAt(near.s);
    if (at && at.sec.type === 'gap') flyUntil = t + FLIGHT; // flying off a jump: no grip, speed is kept
    const flying = t <= flyUntil;
    const offroad = near.d > tr.half[near.i] + OFFROAD_AT;
    const down = Math.max(0, -tr.slopeAt(near.s)) * DOWNHILL;
    const boost = t <= boostUntil;
    let top = ((offroad ? grassTop : roadTop) * (boost ? 1.5 : 1) + down / 2.5) * 1.03 + 8;
    if (at && at.sec.type === 'loop') top = Math.max(top, LOOP_SPEED * 1.03 + 8);
    if (respawn) env = Math.max(env, top);
    const start = env;
    if (env < top) env = Math.min(top, env + ((boost ? boostAccel : accel) + down) * STEP);
    else if (!flying) env = top + (env - top) * Math.exp(-(offroad ? 3.5 : 2.5) * 0.8 * STEP);
    env = Math.max(env, 0);
    reach.push((start + env) / 2 * STEP);
    limit.push(Math.max(start, env));
    if (steps[k] > boostOk * (STEP + JITTER)) return 'Car went faster than possible';
    if (k >= WINDOW) {
      let dist = 0, boost = false;
      for (let j = k - WINDOW + 1; j <= k; j++) { dist += steps[j]; boost = boost || boosted[j]; }
      if (dist > (boost ? boostOk : speedOk) * (WINDOW * STEP + JITTER) + 4) return 'Car went faster than possible';
    }
    for (const W of [WINDOW, LONG_WINDOW]) {
      if (k < W) continue;
      let dist = 0, allowed = 0, fastest = 0;
      for (let j = k - W + 1; j <= k; j++) { dist += steps[j]; allowed += reach[j]; fastest = Math.max(fastest, limit[j]); }
      if (dist > allowed + fastest * JITTER + 6) return 'Car went faster than possible';
    }
    // A bigger jump gets no lap credit, exactly like the game, so it can't help: the laps still have to be
    // driven. A corner flip (see CORNER) is credited, as in the game.
    const was = tr.pointAt(s), wasI = hint;
    const cornerFlip = Math.abs(ds) < CORNER && Math.hypot(x - was.x, y - was.y) <= tr.half[wasI] + tr.runoffAt[wasI] + EDGE_SLACK;
    if (respawn || Math.abs(ds) < SKIP || cornerFlip) progress += ds;
    s = near.s;
    hint = near.i;
  }
  // The game starts the car just behind the line and finishes it at 3 laps, so the replay covers about 3 laps.
  if (progress < laps * L - 300) return `Replay does not cover ${laps} laps`;
  return null;
}

export { TOP };
