// Turns a map's control points into a smooth closed track with elevation and fast nearest-point lookups.
(function (root) {
  const RUNOFF = 95; // grass strip between the track edge and the barrier

  // Centripetal Catmull-Rom: smooth curve through points without loops or overshoot.
  function catmullRom(p0, p1, p2, p3, t) {
    const knot = (a, b) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-4;
    const t1 = knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
    const tt = t1 + (t2 - t1) * t;
    const lerp = (a, b, ta, tb) => {
      const u = (tt - ta) / (tb - ta);
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    };
    const a1 = lerp(p0, p1, 0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
    return lerp(lerp(a1, a2, 0, t2), lerp(a2, a3, t1, t3), t1, t2);
  }

  function seededRandom(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Smooth, looping height profile from [lapFraction, height] knots.
  function hillProfile(knots) {
    const k = (knots || []).slice().sort((a, b) => a[0] - b[0]);
    return (u) => {
      if (!k.length) return 0;
      let i = k.findIndex((p) => p[0] > u);
      let a, b, ua, ub;
      if (i === -1) { a = k[k.length - 1]; b = k[0]; ua = a[0]; ub = b[0] + 1; }
      else if (i === 0) { a = k[k.length - 1]; b = k[0]; ua = a[0] - 1; ub = b[0]; }
      else { a = k[i - 1]; b = k[i]; ua = a[0]; ub = b[0]; }
      const t = (u - ua) / ((ub - ua) || 1);
      return a[1] + (b[1] - a[1]) * (1 - Math.cos(Math.PI * t)) / 2;
    };
  }

  function buildTrack(map) {
    const ctrl = map.points.map(([x, y]) => [x * map.scale, y * map.scale]);
    const n = ctrl.length;
    const xs = [], ys = [];
    for (let i = 0; i < n; i++) {
      const p0 = ctrl[(i - 1 + n) % n], p1 = ctrl[i], p2 = ctrl[(i + 1) % n], p3 = ctrl[(i + 2) % n];
      const steps = Math.max(4, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 18));
      for (let s = 0; s < steps; s++) {
        const [x, y] = catmullRom(p0, p1, p2, p3, s / steps);
        xs.push(x); ys.push(y);
      }
    }
    const count = xs.length;
    const cum = new Float64Array(count + 1);
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      cum[i + 1] = cum[i] + Math.hypot(xs[j] - xs[i], ys[j] - ys[i]);
    }
    const length = cum[count];

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]);
      minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]);
    }

    // outline for drawing track maps (browsers only: the leaderboard server builds tracks too)
    const path = typeof Path2D === 'undefined' ? null : new Path2D();
    if (path) {
      path.moveTo(xs[0], ys[0]);
      for (let i = 1; i < count; i++) path.lineTo(xs[i], ys[i]);
      path.closePath();
    }

    // Nearest point on the centerline. With a hint index, only searches nearby segments,
    // which keeps each car on its own branch where the track crosses itself.
    function nearest(x, y, hint, window) {
      let best = null, bestD = Infinity;
      const from = hint == null ? 0 : hint - window;
      const to = hint == null ? count : hint + window;
      for (let k = from; k < to; k++) {
        const i = ((k % count) + count) % count, j = (i + 1) % count;
        const ax = xs[i], ay = ys[i], dx = xs[j] - ax, dy = ys[j] - ay;
        const segLen2 = dx * dx + dy * dy || 1;
        let u = ((x - ax) * dx + (y - ay) * dy) / segLen2;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const px = ax + dx * u, py = ay + dy * u;
        const d = (x - px) * (x - px) + (y - py) * (y - py);
        if (d < bestD) { bestD = d; best = { i, px, py, u }; }
      }
      best.d = Math.sqrt(bestD);
      best.s = cum[best.i] + (cum[best.i + 1] - cum[best.i]) * best.u;
      return best;
    }

    function indexAt(s) {
      s = ((s % length) + length) % length;
      let lo = 0, hi = count;
      while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
      return { i: lo, j: (lo + 1) % count, u: (s - cum[lo]) / ((cum[lo + 1] - cum[lo]) || 1) };
    }

    // ---- elevation
    const heights = new Float32Array(count);
    const hills = hillProfile(map.hills);
    for (let i = 0; i < count; i++) heights[i] = hills(cum[i] / length);

    let crossing = null;
    if (map.bridge) {
      // Find where the loop crosses itself, then lift one branch over the other.
      let best = Infinity;
      for (let i = 0; i < count; i++) {
        for (let j = i + Math.floor(count / 4); j < i + Math.floor(count * 3 / 4) && j < count; j++) {
          const d = Math.hypot(xs[i] - xs[j], ys[i] - ys[j]);
          if (d < best) { best = d; crossing = [i, j]; }
        }
      }
      const distFromStart = (i) => Math.min(cum[i], length - cum[i]);
      const lifted = distFromStart(crossing[0]) > distFromStart(crossing[1]) ? crossing[0] : crossing[1];
      const plateau = 380, ramp = 1150;
      for (let i = 0; i < count; i++) {
        let d = Math.abs(cum[i] - cum[lifted]);
        d = Math.min(d, length - d);
        const k = d < plateau ? 1 : d < plateau + ramp ? (1 + Math.cos(Math.PI * (d - plateau) / ramp)) / 2 : 0;
        heights[i] += map.bridge * k;
      }
    }

    // Several crossings (season 2 knots): lift the branch farther from the start at every crossing.
    const crossings = [];
    if (map.overpass) {
      const seg = (i) => [xs[i], ys[i], xs[(i + 1) % count], ys[(i + 1) % count]];
      for (let i = 0; i < count; i++) {
        const [ax, ay, bx, by] = seg(i);
        for (let j = i + 2; j < count; j++) {
          let ds = Math.abs(cum[i] - cum[j]); ds = Math.min(ds, length - ds);
          if (ds < 600) continue;
          const [cx, cy, dx, dy] = seg(j);
          const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
          if (!d) continue;
          const u = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
          const v = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
          if (u >= 0 && u <= 1 && v >= 0 && v <= 1) crossings.push([i, j]);
        }
      }
      const distFromStart = (i) => Math.min(cum[i], length - cum[i]);
      const plateau = 380, ramp = 1150;
      for (const [ci, cj] of crossings) {
        const lifted = distFromStart(ci) > distFromStart(cj) ? ci : cj;
        for (let i = 0; i < count; i++) {
          let d = Math.abs(cum[i] - cum[lifted]);
          d = Math.min(d, length - d);
          const k = d < plateau ? 1 : d < plateau + ramp ? (1 + Math.cos(Math.PI * (d - plateau) / ramp)) / 2 : 0;
          heights[i] += map.overpass * k;
        }
      }
    }

    // ---- features (season 2): per-point surface, width and the special sections
    const f = map.features || {};
    const half = new Float32Array(count).fill(map.width / 2);
    const runoff = new Float32Array(count).fill(RUNOFF);
    const surf = new Uint8Array(count); // 0 road, 1 water, 2 sand, 3 ice
    const tunnel = new Uint8Array(count);
    const special = new Int16Array(count).fill(-1); // index into `sections` (loops, corkscrews, jump gaps)
    const inRange = (s, a, b) => (a <= b ? s >= a && s <= b : s >= a || s <= b);
    const wrap = (s) => ((s % length) + length) % length;
    const forRange = (a, b, fn) => { for (let i = 0; i < count; i++) if (inRange(cum[i], a, b)) fn(i); };
    [['water', 1], ['sand', 2], ['ice', 3]].forEach(([key, code]) => (f[key] || []).forEach(([a, b]) => forRange(a * length, b * length, (i) => { surf[i] = code; })));
    (f.tunnel || []).forEach(([a, b]) => forRange(a * length, b * length, (i) => { tunnel[i] = 1; }));
    (f.narrow || []).forEach(([a, b, w]) => {
      const s0 = a * length, s1 = b * length, taper = 160;
      for (let i = 0; i < count; i++) {
        const s = cum[i];
        let d = inRange(s, s0, s1) ? 0 : Math.min(Math.abs(wrap(s - s1)), Math.abs(wrap(s0 - s)));
        if (d > taper) continue;
        const k = d === 0 ? 1 : (1 + Math.cos(Math.PI * d / taper)) / 2;
        half[i] = Math.min(half[i], map.width / 2 + (w / 2 - map.width / 2) * k);
        runoff[i] = Math.min(runoff[i], RUNOFF + (35 - RUNOFF) * k);
      }
    });
    const boosts = (f.boost || []).map((u) => u * length);
    const sections = [];
    // Loop: lead-in, the loop itself (on a narrower road so it needs less sideways drift), lead-out.
    const LOOP_L = 700, LOOP_LEAD = 380, LOOP_HALF = 85, LOOP_RUNOFF = 12, LOOP_RISE = 2.0, CORK_L = 760, RAMP = 170, GAP = 220, KICK = 30, RAISE = 70;
    (f.loop || []).forEach((u) => sections.push({ type: 'loop', s0: wrap(u * length - LOOP_L / 2 - LOOP_LEAD), len: LOOP_L + 2 * LOOP_LEAD }));
    (f.corkscrew || []).forEach((u) => sections.push({ type: 'cork', s0: wrap(u * length - CORK_L / 2), len: CORK_L }));
    (f.jump || []).forEach((u) => {
      const lip = u * length;
      // raise the road into a crest, put a kicker ramp before the lip and leave a gap after it
      for (let i = 0; i < count; i++) {
        let d = cum[i] - (lip + GAP / 2); d = wrap(d + length / 2) - length / 2;
        const ad = Math.abs(d), plateau = GAP / 2 + 260, rampLen = 700;
        heights[i] += RAISE * (ad < plateau ? 1 : ad < plateau + rampLen ? (1 + Math.cos(Math.PI * (ad - plateau) / rampLen)) / 2 : 0);
        const k = wrap(cum[i] - (lip - RAMP));
        if (k <= RAMP) heights[i] += KICK * (k / RAMP) * (k / RAMP);
      }
      sections.push({ type: 'gap', s0: wrap(lip), len: GAP, kickFrom: wrap(lip - RAMP) });
    });
    sections.forEach((sec, n) => {
      sec.mid = wrap(sec.s0 + sec.len / 2);
      forRange(sec.s0, sec.s0 + sec.len, (i) => { special[i] = n; });
      if (sec.type === 'cork') forRange(sec.s0 - 40, sec.s0 + sec.len + 40, (i) => { runoff[i] = Math.min(runoff[i], 22); });
      if (sec.type === 'loop') {
        forRange(sec.s0, sec.s0 + sec.len, (i) => {
          const v = wrap(cum[i] - sec.s0), w = Math.min(1, Math.min(v, sec.len - v) / LOOP_LEAD);
          const k = w - Math.sin(Math.PI * 2 * w) / (Math.PI * 2);
          half[i] = Math.min(half[i], map.width / 2 + (LOOP_HALF - map.width / 2) * k);
          runoff[i] = Math.min(runoff[i], RUNOFF + (LOOP_RUNOFF - RUNOFF) * k);
        });
      }
    });
    // a kicker ramp's points, for the striped paint
    const kicker = new Uint8Array(count);
    sections.forEach((sec) => { if (sec.type === 'gap') forRange(sec.kickFrom, sec.s0, (i) => { kicker[i] = 1; }); });

    // Where along a section is distance s? (0..1, or -1 outside)
    function sectionAt(s) {
      s = wrap(s);
      for (const sec of sections) {
        const k = wrap(s - sec.s0);
        if (k <= sec.len) return { sec, u: k / sec.len };
      }
      return null;
    }

    function heightAt(s) {
      const { i, j, u } = indexAt(s);
      return heights[i] + (heights[j] - heights[i]) * u;
    }
    const slopeAt = (s) => (heightAt(s + 10) - heightAt(s - 10)) / 20;

    // Position + heading at distance s along the track, offset sideways by `side` (−1..1 of half width).
    function pointAt(s, side = 0) {
      const { i, j, u } = indexAt(s);
      const dx = xs[j] - xs[i], dy = ys[j] - ys[i];
      const angle = Math.atan2(dy, dx);
      const half = map.width / 2;
      return {
        x: xs[i] + dx * u - Math.sin(angle) * side * half,
        y: ys[i] + dy * u + Math.cos(angle) * side * half,
        h: heights[i] + (heights[j] - heights[i]) * u,
        angle,
      };
    }

    // 3D frame at distance s, offset o sideways: position p and axes fwd/up/side, in render space (x, height, y).
    // Flat road gives the usual frame; loops and corkscrews bend the road up and over.
    function frame(s, o = 0) {
      const at = sectionAt(s);
      const pt = pointAt(s);
      const ca = Math.cos(pt.angle), sa = Math.sin(pt.angle);
      const F = [ca, 0, sa], N = [-sa, 0, ca], Y = [0, 1, 0];
      if (!at || at.sec.type === 'gap') {
        return { p: [pt.x + N[0] * o, pt.h, pt.y + N[2] * o], fwd: F, up: Y, side: N, warped: false };
      }
      const TAU = Math.PI * 2, v = at.u * at.sec.len;
      const ease = (w) => w - Math.sin(TAU * w) / TAU, easeD = (w) => 1 - Math.cos(TAU * w); // 0→1 with flat ends
      let off, d; // offset from the straight [forward, side, up] and its rate of change per unit of distance
      if (at.sec.type === 'loop') {
        // ease sideways, go up and over in one loop that drifts across by D (so the exit clears the entry), ease back
        // the climbing and falling legs cross at u≈0.2 and 0.8, where the eased drift has moved them 0.9·D apart
        const L = LOOP_L, T = LOOP_LEAD, A = LOOP_RISE * L / TAU, D = (2 * LOOP_HALF + 2 * LOOP_RUNOFF + 24) / 0.9;
        if (v < T) { const w = v / T; off = [0, -D / 2 * ease(w), 0]; d = [0, -D / 2 * easeD(w) / T, 0]; }
        else if (v > T + L) { const w = (v - T - L) / T; off = [0, D / 2 * (1 - ease(w)), 0]; d = [0, -D / 2 * easeD(w) / T, 0]; }
        else {
          const u = (v - T) / L, t = TAU * u;
          off = [A * Math.sin(t), -D / 2 + D * ease(u), A * (1 - Math.cos(t))];
          d = [A * Math.cos(t) * TAU / L, D * easeD(u) / L, A * Math.sin(t) * TAU / L];
        }
      } else {
        const L = at.sec.len, R = 130, u = v / L, t = TAU * ease(u), dt = TAU * easeD(u) / L;
        off = [0, -R * Math.sin(t), R * (1 - Math.cos(t))];
        d = [0, -R * Math.cos(t) * dt, R * Math.sin(t) * dt];
      }
      const p = [pt.x + F[0] * off[0] + N[0] * off[1], pt.h + off[2], pt.y + F[2] * off[0] + N[2] * off[1]];
      const fw = [F[0] * (1 + d[0]) + N[0] * d[1], d[2], F[2] * (1 + d[0]) + N[2] * d[1]];
      const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
      const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const fwd = norm(fw);
      let side, up;
      if (at.sec.type === 'loop') {
        const dot = N[0] * fwd[0] + N[1] * fwd[1] + N[2] * fwd[2];
        side = norm([N[0] - fwd[0] * dot, N[1] - fwd[1] * dot, N[2] - fwd[2] * dot]);
        up = cross(side, fwd);
      } else {
        const t = TAU * ease(v / at.sec.len);
        const roll = [N[0] * Math.sin(t), Math.cos(t), N[2] * Math.sin(t)];
        side = norm(cross(fwd, roll));
        up = cross(side, fwd);
      }
      return { p: [p[0] + side[0] * o, p[1] + side[1] * o, p[2] + side[2] * o], fwd, up, side, warped: true };
    }

    const boxes = [];
    map.boxes.forEach((frac) => {
      [-0.5, 0, 0.5].forEach((side) => boxes.push(pointAt(frac * length, side)));
    });

    // Scenery scattered outside the barriers (and clear of embankments).
    const rand = seededRandom(map.id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
    const decor = [];
    const pad = 900;
    const minClear = map.width / 2 + RUNOFF + 45;
    for (let tries = 0; tries < 3000 && decor.length < 340; tries++) {
      const x = minX - pad + rand() * (maxX - minX + pad * 2);
      const y = minY - pad + rand() * (maxY - minY + pad * 2);
      const size = 0.7 + rand() * 0.8;
      const near = nearest(x, y);
      if (tunnel[near.i] && near.d < minClear + 380) continue;
      if (near.d > minClear + size * 30 + heights[near.i] * 1.7) decor.push({ x, y, size, r: rand(), d: near.d });
    }

    return {
      map, xs, ys, count, cum, length, path, nearest, pointAt, heightAt, slopeAt, heights, crossing,
      boxes, decor, width: map.width, runoff: RUNOFF, bounds: { minX, minY, maxX, maxY },
      crossings, half, runoffAt: runoff, surf, tunnel, special, kicker, sections, sectionAt, boosts, frame, wrap,
    };
  }

  const cache = {};
  root.getTrack = (map) => cache[map.id] || (cache[map.id] = buildTrack(map));
  root.RUNOFF = RUNOFF;
})(this);
