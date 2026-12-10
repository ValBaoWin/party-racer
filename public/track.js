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

    const path = new Path2D();
    path.moveTo(xs[0], ys[0]);
    for (let i = 1; i < count; i++) path.lineTo(xs[i], ys[i]);
    path.closePath();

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
      if (near.d > minClear + size * 30 + heights[near.i] * 1.7) decor.push({ x, y, size, r: rand(), d: near.d });
    }

    return {
      map, xs, ys, count, cum, length, path, nearest, pointAt, heightAt, slopeAt, heights, crossing,
      boxes, decor, width: map.width, runoff: RUNOFF, bounds: { minX, minY, maxX, maxY },
    };
  }

  const cache = {};
  root.getTrack = (map) => cache[map.id] || (cache[map.id] = buildTrack(map));
  root.RUNOFF = RUNOFF;
})(this);
