// Track definitions. Each track is a closed loop of control points, smoothed into a curve.
// boxes  = where item-box rows sit (fraction of a lap). Row counts must match MAPS in server.py.
// hills  = [lapFraction, height] knots for the road's elevation (smoothly interpolated, loops around).
// bridge = height of the overpass where a figure-eight crosses itself (one crossing).
// overpass = the same for tracks that cross themselves several times.
// features = season 2 extras (lap fractions): boost pads, loop, corkscrew, jump, water/sand/ice/tunnel [from, to],
//            narrow [from, to, width].
// season = which chapter of the track list it's in.
// supports = 'pillars' (road stands on columns) or 'bank' (road sits on a grassy embankment).
(function (root) {
  function figureEight(count, halfWidth, halfHeight, startAngle) {
    return Array.from({ length: count }, (_, i) => {
      const t = startAngle + (i / count) * Math.PI * 2;
      return [halfWidth * Math.cos(t), halfHeight * Math.sin(2 * t)];
    });
  }

  // Season 2 shapes: turtle commands ['s', len] straight, ['r'|'l', degrees, radius] turn, and two ['S', len]
  // straights whose lengths are solved so the loop closes. Heading 0 = east, y points down.
  function walk(cmds, lengths) {
    let x = 0, y = 0, heading = 0, turning = 0, k = 0;
    const pts = [[0, 0]], solvedDirs = [];
    for (const [op, amount, radius] of cmds) {
      if (op === 's' || op === 'S') {
        const len = op === 'S' ? lengths[k++] : amount;
        if (op === 'S') solvedDirs.push([Math.cos(heading), Math.sin(heading)]);
        const n = Math.max(1, Math.round(len / 420));
        for (let i = 1; i <= n; i++) pts.push([x + Math.cos(heading) * len * i / n, y + Math.sin(heading) * len * i / n]);
        x += Math.cos(heading) * len; y += Math.sin(heading) * len;
        continue;
      }
      const dir = op === 'r' ? 1 : -1, sweep = amount * Math.PI / 180;
      turning += dir * amount;
      const cx = x - Math.sin(heading) * radius * dir, cy = y + Math.cos(heading) * radius * dir;
      const from = Math.atan2(y - cy, x - cx);
      const n = Math.max(2, Math.ceil(sweep * radius / 140));
      for (let i = 1; i <= n; i++) {
        const t = from + dir * sweep * i / n;
        pts.push([cx + Math.cos(t) * radius, cy + Math.sin(t) * radius]);
      }
      [x, y] = pts[pts.length - 1];
      heading += dir * sweep;
    }
    return { pts, end: [x, y], turning, solvedDirs };
  }

  function turtle(cmds) {
    const base = cmds.filter((c) => c[0] === 'S').map((c) => c[1]);
    const first = walk(cmds, base);
    let lengths = base;
    if (base.length === 2) {
      const [[ax, ay], [bx, by]] = first.solvedDirs, [gx, gy] = first.end;
      const det = ax * by - ay * bx;
      if (Math.abs(det) > 0.3) lengths = [base[0] + (-gx * by + gy * bx) / det, base[1] + (-ax * gy + ay * gx) / det];
      if (lengths.some((len) => !(len > 50 && len < 20000))) lengths = base; // unsolvable: keep the gap, the preview flags it
    }
    const { pts, end, turning } = walk(cmds, lengths);
    pts.pop();
    return Object.assign(pts, { turning, gap: Math.round(Math.hypot(...end)), solved: lengths.map(Math.round) });
  }
  const param = (n, fn) => Array.from({ length: n }, (_, i) => fn((i / n) * Math.PI * 2));


  const MAPS = [
    {
      id: 'meadow', name: 'Sunny Meadow', blurb: 'Wide, fast and friendly', difficulty: 1, season: 1,
      width: 230, grip: 1, scale: 1.35, supports: 'bank',
      hills: [[0, 0], [0.4, 0], [0.55, 45], [0.7, 0]],
      theme: { ground: '#5cae4f', runoff: '#76c262', barrier: '#e8473b', track: '#575c68',
        curbA: '#ef4136', curbB: '#ffffff', line: '#f5f5f5', decor: 'tree',
        skyTop: '#3d9bff', skyHorizon: '#cdefff', mountain: '#6fae62', sun: '#fff4dd', sunIntensity: 2.4 },
      points: [[0, 0], [900, 0], [1500, 100], [1800, 500], [1600, 900], [1100, 950], [800, 1200],
        [300, 1250], [-200, 1000], [-350, 500], [-250, 100]],
      boxes: [0.28, 0.58, 0.84],
    },
    {
      id: 'forest', name: 'Pine Twister', blurb: 'Tight turns and rolling hills', difficulty: 2, season: 1,
      width: 190, grip: 1, scale: 1.25, supports: 'bank',
      hills: [[0, 0], [0.2, 35], [0.35, 0], [0.6, 55], [0.8, 10]],
      theme: { ground: '#2c6531', runoff: '#3b7a3e', barrier: '#ffd23f', track: '#4a4c55',
        curbA: '#ffd23f', curbB: '#222222', line: '#e9e9e9', decor: 'pine',
        skyTop: '#3b8fd9', skyHorizon: '#c4e8d6', mountain: '#3d6b4a', sun: '#fff1d6', sunIntensity: 2.2 },
      points: [[0, 0], [700, -100], [1100, 200], [900, 600], [1300, 900], [1900, 700], [2200, 1100],
        [1900, 1600], [1300, 1700], [800, 1400], [400, 1700], [-200, 1500], [-300, 900], [100, 600],
        [-300, 300]],
      boxes: [0.15, 0.4, 0.62, 0.85],
    },
    {
      id: 'neon', name: 'Neon City', blurb: 'Night highway on stilts', difficulty: 2, season: 1,
      width: 210, grip: 1, scale: 1.3, supports: 'pillars',
      hills: [[0, 0], [0.2, 0], [0.3, 85], [0.5, 85], [0.6, 0]],
      theme: { ground: '#0e0d24', runoff: '#1b1940', barrier: '#ff2fd0', track: '#26254a',
        curbA: '#ff2fd0', curbB: '#26f0ff', line: '#26f0ff', decor: 'building', pillar: '#2a2858',
        skyTop: '#05041a', skyHorizon: '#5b2a9c', sun: '#b9c6ff', sunIntensity: 1.6, glow: true, night: true },
      points: [[0, 0], [1000, 0], [1200, 200], [1200, 700], [1000, 900], [600, 900], [500, 1000],
        [500, 1400], [700, 1600], [1400, 1600], [1600, 1800], [1600, 2200], [1400, 2400], [-200, 2400],
        [-400, 2200], [-400, 200], [-200, 0]],
      boxes: [0.12, 0.37, 0.6, 0.82],
    },
    {
      id: 'desert', name: 'Desert Eight', blurb: 'Figure-eight with a big bridge', difficulty: 3, season: 1,
      width: 200, grip: 0.9, scale: 1.25, supports: 'pillars', bridge: 80,
      theme: { ground: '#e2bf78', runoff: '#d4ac63', barrier: '#ff7b1c', track: '#6b5f55',
        curbA: '#ff7b1c', curbB: '#fff3dc', line: '#fff3dc', decor: 'cactus', pillar: '#c99a5b',
        skyTop: '#3f9ae0', skyHorizon: '#ffe2a8', mountain: '#c98a4b', sun: '#fff0cc', sunIntensity: 2.6 },
      points: figureEight(24, 1450, 760, Math.PI / 2 + 0.22),
      boxes: [0.2, 0.42, 0.7, 0.92],
    },
    {
      id: 'frost', name: 'Frosty Lake', blurb: 'Slippery ice. Drift or die', difficulty: 3, season: 1,
      width: 230, grip: 0.32, scale: 1.3, supports: 'bank',
      theme: { ground: '#e9f3fb', runoff: '#d3e6f4', barrier: '#2f7fd6', track: '#a8cde6',
        curbA: '#2f7fd6', curbB: '#ffffff', line: '#ffffff', decor: 'snowpine', ice: true,
        skyTop: '#7dbdff', skyHorizon: '#f2f8ff', mountain: '#dde9f5', snowcaps: true, sun: '#ffffff', sunIntensity: 2.0 },
      points: [[0, 0], [1200, 0], [1700, 300], [1700, 800], [1300, 1000], [800, 800], [500, 1000],
        [700, 1400], [1400, 1500], [1600, 1900], [1000, 2100], [0, 2000], [-400, 1500], [-300, 700],
        [-400, 300]],
      boxes: [0.25, 0.55, 0.8],
    },
    {
      id: 'candy', name: 'Candy Canyon', blurb: 'Sweet S-curves and bouncy hills', difficulty: 2, season: 1,
      width: 210, grip: 1, scale: 1.3, supports: 'bank',
      hills: [[0, 0], [0.15, 40], [0.3, 0], [0.55, 60], [0.7, 10], [0.85, 35]],
      theme: { ground: '#ffc6e0', runoff: '#ffe0ef', barrier: '#8fd3ff', track: '#7b5ea7',
        curbA: '#ff5fa2', curbB: '#ffffff', line: '#fff36b', decor: 'candy',
        skyTop: '#ff8fcb', skyHorizon: '#ffe8f4', mountain: '#c79bff', sun: '#fff0fa', sunIntensity: 2.3 },
      points: [[0, 0], [800, -150], [1400, 100], [1600, 600], [1300, 1000], [700, 900], [300, 1200],
        [500, 1700], [1200, 1800], [1700, 2200], [1300, 2600], [400, 2500], [-300, 2100], [-500, 1400],
        [-200, 800], [-500, 300]],
      boxes: [0.2, 0.45, 0.7, 0.9],
    },
    {
      id: 'volcano', name: 'Volcano Ridge', blurb: 'Steep climbs past rivers of lava', difficulty: 3, season: 1,
      width: 200, grip: 1, scale: 1.3, supports: 'bank',
      hills: [[0, 0], [0.12, 30], [0.25, 95], [0.35, 20], [0.5, 0], [0.62, 70], [0.75, 115], [0.88, 30]],
      theme: { ground: '#5e403e', runoff: '#70504a', barrier: '#ff3d00', track: '#403c47',
        curbA: '#ff5a1f', curbB: '#ffd23f', line: '#ffb347', decor: 'volcano',
        skyTop: '#5a1f3a', skyHorizon: '#ff8a4a', mountain: '#6e3a32', sun: '#ffc08a', sunIntensity: 2.6, glow: true, volcano: true },
      points: [[0, 0], [900, 0], [1500, -300], [2100, 0], [2200, 600], [1700, 900], [1100, 800], [700, 1100],
        [900, 1600], [1500, 1800], [1600, 2300], [900, 2600], [0, 2400], [-400, 1800], [-200, 1200],
        [-500, 700], [-400, 200]],
      boxes: [0.18, 0.42, 0.66, 0.9],
    },
    {
      id: 'bay', name: 'Tropical Bay', blurb: 'Island coast road with palm trees', difficulty: 1, season: 1,
      width: 220, grip: 0.95, scale: 1.3, supports: 'bank',
      hills: [[0, 0], [0.3, 25], [0.6, 0], [0.8, 30]],
      theme: { ground: '#1fb0d6', runoff: '#f3dfa2', barrier: '#ff9f43', track: '#6c6f7d',
        curbA: '#ff6b6b', curbB: '#ffffff', line: '#ffffff', decor: 'palm', water: true, sand: '#f0d898',
        skyTop: '#2fb4ff', skyHorizon: '#dcf7ff', sun: '#fff6e0', sunIntensity: 2.6 },
      points: [[0, 0], [1000, -100], [1700, 200], [1900, 800], [1500, 1300], [1700, 1900], [1200, 2300],
        [500, 2100], [200, 1500], [-400, 1300], [-700, 700], [-400, 200]],
      boxes: [0.22, 0.5, 0.78],
    },
    // ---------------- Season 2
    {
      id: 'speedway', name: 'Sunset Speedway', blurb: 'Beach circuit with a loop-the-loop', difficulty: 2, season: 2,
      width: 220, grip: 1, scale: 1.3, supports: 'bank',
      hills: [[0, 0], [0.35, 0], [0.45, 30], [0.6, 0]],
      theme: { ground: '#2a9fd6', runoff: '#f0b878', barrier: '#ff3d6e', track: '#4d4a5c',
        curbA: '#ff3d6e', curbB: '#ffffff', line: '#ffe9c4', decor: 'palm', water: true, sand: '#f2c27b',
        skyTop: '#3b2a7a', skyHorizon: '#ffad66', sunDisc: '#ffcf6b', sun: '#ffc58a', sunIntensity: 2.4, gap: '#2a9fd6' },
      points: [[0, 0], [1600, 0], [3200, 0], [3650, 200], [3600, 600], [3200, 700], [2600, 650],
        [2250, 850], [2200, 1100], [2450, 1350], [2400, 1750], [2450, 2150], [2150, 2500], [1600, 2550], [900, 2550],
        [400, 2450], [250, 2050], [550, 1700], [400, 1300], [0, 1200], [-300, 900], [-250, 450]],
      features: { boost: [0.03], loop: [0.176], jump: [0.652], water: [[0.86, 0.885]] },
      boxes: [0.1, 0.4, 0.75, 0.93],
    },
    {
      id: 'glacier', name: 'Glacier Pass', blurb: 'Icy switchbacks under the northern lights', difficulty: 3, season: 2,
      width: 210, grip: 0.8, scale: 1, supports: 'bank',
      hills: [[0, 0], [0.1, 0], [0.45, 210], [0.6, 210], [0.92, 0]],
      theme: { ground: '#e6f1fa', runoff: '#d6e8f5', barrier: '#2f7fd6', track: '#7fa6c6',
        curbA: '#2f7fd6', curbB: '#ffffff', line: '#ffffff', decor: 'snowpine', tunnel: '#8aa6bf',
        skyTop: '#061433', skyHorizon: '#1d4a6e', mountain: '#c8d8e8', snowcaps: true, stars: true, aurora: true, dark: true,
        sun: '#a8c8ff', sunIntensity: 1.5, gap: '#9fc9e8' },
      points: turtle([
        ['S', 2000], ['l', 90, 400], ['s', 700], ['l', 90, 320], ['s', 1200], ['r', 180, 320],
        ['s', 1200], ['l', 180, 320], ['s', 1200], ['r', 180, 320], ['s', 1200], ['l', 180, 320],
        ['s', 3600], ['l', 90, 500],
        ['S', 900], ['r', 45, 420], ['l', 90, 420], ['r', 45, 420], ['s', 900], ['l', 90, 500], ['s', 300],
      ]),
      features: { ice: [[0.47, 0.55], [0.8, 0.86]], tunnel: [[0.56, 0.61]], jump: [0.664], water: [[0.93, 0.955]] },
      boxes: [0.15, 0.35, 0.72, 0.88],
    },
    {
      id: 'overdrive', name: 'Neon Overdrive', blurb: 'Knotted synthwave freeway, upside-down', difficulty: 3, season: 2,
      width: 210, grip: 1, scale: 1, supports: 'pillars', overpass: 85,
      theme: { ground: '#0d0b22', runoff: '#1b1940', barrier: '#26f0ff', track: '#25234a',
        curbA: '#ff2fd0', curbB: '#26f0ff', line: '#26f0ff', decor: 'building', pillar: '#2a2858', grid: '#ff2fd0',
        skyTop: '#05041a', skyHorizon: '#7a2a9c', sunDisc: '#ff5ab8', sun: '#b9c6ff', sunIntensity: 1.6, glow: true, night: true, gap: '#0d0b22' },
      points: param(60, (t) => [820 * (Math.sin(t) + 2 * Math.sin(2 * t)), 820 * (Math.cos(t) - 2 * Math.cos(2 * t))]),
      features: { boost: [0.13, 0.46, 0.79], corkscrew: [0.332], loop: [0.666] },
      boxes: [0.06, 0.25, 0.55, 0.88],
    },
    {
      id: 'cloudtop', name: 'Cloudtop Spiral', blurb: 'Sky road with island gap jumps', difficulty: 3, season: 2,
      width: 210, grip: 1, scale: 1, supports: 'pillars', overpass: 90,
      hills: [[0, 0], [0.2, 60], [0.45, 140], [0.7, 50]],
      theme: { ground: '#fbf4ff', runoff: '#e8f5ff', barrier: '#ffb3e6', track: '#6d76a8',
        curbA: '#ff8de1', curbB: '#ffffff', line: '#ffffff', decor: 'cloud', pillar: '#f4eeff', clouds: true, rainbow: true,
        skyTop: '#7cc4ff', skyHorizon: '#ffe6f6', sun: '#fff6fb', sunIntensity: 2.3, gap: '#ffffff' },
      points: turtle([
        ['S', 3200], ['r', 90, 600], ['s', 2000], ['l', 270, 420], ['s', 2600], ['r', 90, 600],
        ['S', 2000], ['l', 270, 420],
      ]),
      features: { loop: [0.068], corkscrew: [0.566], jump: [0.302, 0.8] },
      boxes: [0.18, 0.42, 0.68, 0.92],
    },
    {
      id: 'canyon', name: 'Canyon Rush', blurb: 'Fast red-rock sweepers and big jumps', difficulty: 2, season: 2,
      width: 210, grip: 0.9, scale: 1, supports: 'bank',
      hills: [[0, 0], [0.2, 40], [0.33, 0], [0.55, 70], [0.7, 20], [0.85, 50]],
      theme: { ground: '#c8643c', runoff: '#b8582f', barrier: '#ffffff', track: '#6e5a50',
        curbA: '#d63c2f', curbB: '#ffffff', line: '#ffe0b0', decor: 'cactus',
        skyTop: '#2f8fe0', skyHorizon: '#ffd9a8', mountain: '#a8482a', sun: '#fff0d0', sunIntensity: 2.6, gap: '#4a2414' },
      points: turtle([
        ['S', 1800], ['r', 70, 700], ['l', 110, 500], ['r', 130, 450], ['s', 900], ['r', 60, 800],
        ['l', 140, 420], ['s', 600], ['r', 160, 380], ['s', 1500], ['l', 50, 600], ['r', 120, 500],
        ['S', 1600], ['r', 80, 600], ['s', 400], ['l', 30, 500], ['r', 70, 600], ['s', 200],
      ]),
      features: { jump: [0.236, 0.5], water: [[0.4, 0.43]], sand: [[0.3, 0.34], [0.74, 0.78]], boost: [0.47] },
      boxes: [0.1, 0.36, 0.62, 0.86],
    },
    {
      id: 'harbor', name: 'Harbor Docks', blurb: 'Container port at dusk with a drawbridge', difficulty: 2, season: 2,
      width: 200, grip: 0.95, scale: 1, supports: 'pillars', overpass: 80,
      theme: { ground: '#1f5f8f', runoff: '#9a9ea8', barrier: '#ffb000', track: '#4a4d57',
        curbA: '#ffb000', curbB: '#222222', line: '#ffffff', decor: 'harbor', pillar: '#6b6f7a', water: true, sand: '#8b8f99',
        skyTop: '#2a2a6e', skyHorizon: '#ff9a6a', sunDisc: '#ff8a4a', sun: '#ffb88a', sunIntensity: 2.0, gap: '#1f5f8f' },
      points: turtle([
        ['s', 1800], ['l', 90, 240], ['s', 1400], ['l', 90, 240], ['S', 2200], ['l', 90, 240],
        ['s', 2600], ['r', 90, 240],
        ['s', 1700], ['r', 90, 240], ['S', 1500], ['r', 90, 240], ['s', 500],
        ['r', 45, 200], ['l', 90, 200], ['r', 45, 200], ['s', 700],
      ]),
      features: { boost: [0.02], jump: [0.49], water: [[0.25, 0.28]], narrow: [[0.9, 0.95, 150]] },
      boxes: [0.12, 0.38, 0.62, 0.8],
    },
    {
      id: 'autumn', name: 'Autumn Ridge', blurb: 'Rollercoaster hills through a fall forest', difficulty: 2, season: 2,
      width: 210, grip: 1, scale: 1, supports: 'bank',
      hills: [[0, 0], [0.1, 40], [0.2, 0], [0.32, 65], [0.45, 10], [0.6, 80], [0.72, 20], [0.86, 50]],
      theme: { ground: '#8a8a3a', runoff: '#a89a48', barrier: '#c0392b', track: '#55505a',
        curbA: '#e67e22', curbB: '#ffffff', line: '#fff0d6', decor: 'tree', tunnel: '#7a6a5a',
        leaves: ['#e67e22', '#d35400', '#c0392b', '#f1c40f', '#e5a23a'],
        skyTop: '#5aa0e0', skyHorizon: '#ffe2b8', mountain: '#a0703a', sun: '#ffe6c0', sunIntensity: 2.3, gap: '#3a7fb0' },
      points: [[0, 0], [1100, -200], [1900, 100], [2200, 700], [1950, 1200], [2300, 1700], [3100, 1500],
        [3500, 2100], [3100, 2800], [2300, 2900], [1700, 2500], [1100, 2900], [400, 3300], [-400, 3000],
        [-500, 2300], [0, 1900], [-300, 1300], [-900, 1100], [-1100, 500], [-700, 100]],
      features: { tunnel: [[0.3, 0.36]], boost: [0.2, 0.53], jump: [0.575], water: [[0.8, 0.83]] },
      boxes: [0.1, 0.42, 0.68, 0.9],
    },
    {
      id: 'lavacore', name: 'Lava Core', blurb: 'Knife-edge ridges over a sea of lava', difficulty: 3, season: 2,
      width: 200, grip: 1, scale: 1, supports: 'pillars', overpass: 90,
      hills: [[0, 20], [0.3, 60], [0.6, 30], [0.85, 70]],
      theme: { ground: '#ff4a10', runoff: '#4a302e', barrier: '#ffd23f', track: '#3b3742',
        curbA: '#ffd23f', curbB: '#3b3742', line: '#ffb347', decor: 'volcano', pillar: '#2e2226', lava: true, ash: true,
        skyTop: '#3a0f1a', skyHorizon: '#ff6a2a', mountain: '#4a2420', volcano: true, glow: true,
        sun: '#ffb080', sunIntensity: 2.2, gap: '#ff5a1f' },
      points: turtle([
        ['S', 2000], ['l', 270, 400], ['s', 1500], ['r', 90, 350], ['s', 700],
        ['l', 90, 300], ['s', 900], ['r', 180, 320], ['s', 900], ['l', 90, 300], ['s', 900],
        ['r', 30, 450], ['l', 60, 450], ['r', 30, 450], ['s', 500], ['r', 90, 350], ['S', 1500],
        ['r', 90, 350],
      ]),
      features: { narrow: [[0.2, 0.28, 140], [0.5, 0.58, 140]], boost: [0.02, 0.62], corkscrew: [0.79], jump: [0.444] },
      boxes: [0.12, 0.36, 0.66, 0.92],
    },
    {
      id: 'jungle', name: 'Jungle Temple', blurb: 'Waterfalls, a temple tunnel and a loop', difficulty: 3, season: 2,
      width: 190, grip: 0.95, scale: 1.25, supports: 'bank',
      hills: [[0, 0], [0.18, 30], [0.4, 0], [0.62, 45], [0.8, 0]],
      theme: { ground: '#2f7d3a', runoff: '#4d8f3c', barrier: '#d9a441', track: '#6b5d4f',
        curbA: '#d9a441', curbB: '#2b2b2b', line: '#f5e6c4', decor: 'jungle', tunnel: '#8a8070', waterfall: true,
        skyTop: '#3fa0d0', skyHorizon: '#d8f0d0', mountain: '#2f6a3a', sun: '#fff4d6', sunIntensity: 2.2, gap: '#2f8fb0' },
      points: turtle([
        ['S', 1200], ['r', 90, 260], ['l', 90, 240], ['r', 60, 260], ['l', 120, 240], ['r', 150, 260],
        ['s', 1400], ['l', 90, 260], ['r', 120, 260], ['l', 90, 260], ['r', 60, 280], ['s', 400],
        ['r', 90, 300], ['l', 60, 250], ['r', 120, 260], ['l', 90, 260], ['r', 60, 280],
        ['s', 700], ['r', 60, 300], ['S', 900], ['l', 90, 260], ['r', 120, 260], ['l', 90, 260],
        ['r', 60, 280], ['s', 300], ['l', 60, 260], ['r', 150, 260],
      ]),
      features: { tunnel: [[0.33, 0.39]], jump: [0.282], water: [[0.2, 0.23]], loop: [0.748], narrow: [[0.12, 0.17, 150]] },
      boxes: [0.06, 0.45, 0.6, 0.88],
    },
  ];

  // Car handling, as multiples of the game's base physics (PHYS in game.js). Each car is better at
  // something and worse at something else, so the best car depends on the track. Shared with the
  // submit-time server, which checks every run against the limits of the car it was driven with.
  //   speed: top speed  accel: acceleration  grass: top speed on the grass  turn: steering
  //   grip: sideways grip (less sliding)  mass: who gets pushed more in a bump  ice: grip on ice
  const CARS = {
    racer: { speed: 1, accel: 1, grass: 1, turn: 1, grip: 1.2, mass: 1, ice: 1 },
    formula: { speed: 1.004, accel: 0.85, grass: 0.8, turn: 0.76, grip: 0.95, mass: 0.9, ice: 0.9 },
    muscle: { speed: 0.996, accel: 1.5, grass: 1, turn: 0.9, grip: 0.95, mass: 1.25, ice: 1 },
    buggy: { speed: 0.992, accel: 1.15, grass: 1.6, turn: 1.15, grip: 1, mass: 0.85, ice: 1.3 },
    truck: { speed: 1.001, accel: 0.88, grass: 1.3, turn: 0.9, grip: 1, mass: 1.7, ice: 2 },
  };

  // ---------------- Daily Challenge
  // A new track every day, built from the date (Pacific time), so every player and the leaderboard server
  // build the same track with nothing to upload: at midnight the next day's track takes its place.
  // Its id is 'daily-YYYY-MM-DD'. Hard on purpose: narrow, mostly tight turns, hairpins and chicanes,
  // 5 short laps (a fast run takes about 1:30).
  const DAY_ZONE = 'America/Los_Angeles';
  function dailyKey(date) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: DAY_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(date || new Date());
  }
  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  // Look of the day: borrowed from a track with open ground (no lava, sea or sky gaps under the road).
  const DAILY_LOOKS = ['meadow', 'forest', 'neon', 'desert', 'candy', 'autumn', 'canyon', 'glacier'];
  const DAILY_LEN = 10000; // target lap length (about 18 s flat out)
  // Points of the route every ~40 units, to check that no two parts of the track touch.
  function dense(pts) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 40));
      for (let k = 0; k < n; k++) out.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
    }
    return out;
  }
  function selfClear(pts, gap) {
    const d = dense(pts), n = d.length, apart = Math.ceil(gap * 2.2 / 40); // neighbors along the road don't count
    let len = 0;
    for (let i = 0; i < n; i++) len += Math.hypot(d[(i + 1) % n][0] - d[i][0], d[(i + 1) % n][1] - d[i][1]);
    for (let i = 0; i < n; i++) {
      for (let j = i + apart; j < n - apart + i && j < n; j++) {
        if (Math.abs(d[i][0] - d[j][0]) < gap && Math.abs(d[i][1] - d[j][1]) < gap
          && Math.hypot(d[i][0] - d[j][0], d[i][1] - d[j][1]) < gap) return { ok: false, len };
      }
    }
    return { ok: true, len };
  }
  function dailyCommands(r) {
    const cmds = [['S', 700]];
    let heading = 0, side = r() < 0.5 ? 1 : -1;
    const turn = (deg, rad) => { cmds.push([side > 0 ? 'r' : 'l', deg, rad]); heading += side * deg; };
    const flip = () => { side = -side; };
    const pieces = 6 + Math.floor(r() * 4);
    let second = false; // the second solved straight goes where the road points across the first one
    for (let i = 0; i < pieces; i++) {
      if (!second && i >= 2 && Math.abs(Math.sin(heading * Math.PI / 180)) > 0.7) { cmds.push(['S', 700]); second = true; }
      const kind = r();
      if (kind < 0.22) turn(160 + Math.round(r() * 2) * 10, 290 + r() * 30); // hairpin
      else if (kind < 0.42) { const deg = 70 + Math.round(r() * 3) * 10, rad = 170 + r() * 50; turn(deg, rad); flip(); turn(deg, rad); flip(); } // chicane
      else if (kind < 0.7) turn(90 + Math.round(r() * 4) * 10, 160 + r() * 70); // sharp corner
      else if (kind < 0.85) { const rad = 190 + r() * 40; turn(70, rad); flip(); turn(120, rad); flip(); turn(70, rad); } // esses
      else { turn(90, 200 + r() * 40); cmds.push(['s', 120 + r() * 120]); turn(90, 200 + r() * 40); } // square U-turn
      if (r() < 0.25) cmds.push(['s', 120 + r() * 200]);
      if (r() < 0.55) flip();
    }
    if (!second) return null;
    // close the loop: turn the rest of the way round (one full turn left or right)
    const want = heading >= 0 ? 360 : -360;
    let left = want - heading;
    while (Math.abs(left) > 1) {
      const step = Math.sign(left) * Math.min(Math.abs(left), 150);
      cmds.push([step > 0 ? 'r' : 'l', Math.abs(step), 200 + r() * 80]);
      left -= step;
      if (Math.abs(left) > 1) cmds.push(['s', 150 + r() * 150]);
    }
    return cmds;
  }
  // From Dec 13 2026: 3 long laps. The route is the outline of a random blob of grid cells (columns and
  // rows of different widths): an outline never crosses itself, thin arms of the blob become hairpins
  // and its steps become chicanes. Every corner is a tight 90.
  const GRID_FROM = '2026-12-13';
  const GRID_LEN = 16800; // lap length: a fast 3-lap run takes about 1:30
  const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  function gridRoute(r) {
    const N = 8;
    const cw = Array.from({ length: N }, () => 520 + Math.round(r() * 6) * 50);
    const rh = Array.from({ length: N }, () => 520 + Math.round(r() * 6) * 50);
    const filled = new Set(), id = (x, y) => x + ',' + y, has = (x, y) => filled.has(id(x, y));
    filled.add(id(4, 4));
    const cells = 12 + Math.floor(r() * 7);
    while (filled.size < cells) {
      const cands = [];
      for (const k of filled) {
        const [x, y] = k.split(',').map(Number);
        for (const [dx, dy] of SIDES) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N || has(nx, ny)) continue;
          cands.push([nx, ny, SIDES.filter(([a, b]) => has(nx + a, ny + b)).length]);
        }
      }
      const thin = cands.filter((c) => c[2] === 1), pool = thin.length && r() < 0.8 ? thin : cands; // grow thin arms
      const [nx, ny] = pool[Math.floor(r() * pool.length)];
      filled.add(id(nx, ny));
    }
    // no pinches (cells touching only at a corner) and no holes, so the outline is one clean loop
    for (let x = -1; x < N; x++) for (let y = -1; y < N; y++) {
      const a = has(x, y), b = has(x + 1, y), c = has(x, y + 1), d = has(x + 1, y + 1);
      if (a === d && b === c && a !== b) return null;
    }
    const seen = new Set([id(-1, -1)]), todo = [[-1, -1]];
    while (todo.length) {
      const [x, y] = todo.pop();
      for (const [dx, dy] of SIDES) {
        const nx = x + dx, ny = y + dy;
        if (nx < -1 || ny < -1 || nx > N || ny > N || has(nx, ny) || seen.has(id(nx, ny))) continue;
        seen.add(id(nx, ny)); todo.push([nx, ny]);
      }
    }
    if (seen.size + filled.size !== (N + 2) * (N + 2)) return null;
    // outline edges, clockwise on screen (y down), each from one grid corner to the next
    const out = new Map();
    for (const k of filled) {
      const [x, y] = k.split(',').map(Number);
      if (!has(x, y - 1)) out.set(id(x, y), [x + 1, y, 0, cw[x]]);
      if (!has(x + 1, y)) out.set(id(x + 1, y), [x + 1, y + 1, 1, rh[y]]);
      if (!has(x, y + 1)) out.set(id(x + 1, y + 1), [x, y + 1, 2, cw[x]]);
      if (!has(x - 1, y)) out.set(id(x, y + 1), [x, y, 3, rh[y]]);
    }
    const runs = []; // [direction 0 E 1 S 2 W 3 N, length]
    let at = out.keys().next().value;
    for (let n = 0; n < out.size; n++) {
      const [x, y, dir, len] = out.get(at);
      if (runs.length && runs[runs.length - 1][0] === dir) runs[runs.length - 1][1] += len; else runs.push([dir, len]);
      at = id(x, y);
    }
    if (runs.length > 1 && runs[0][0] === runs[runs.length - 1][0]) runs[0][1] += runs.pop()[1];
    // start halfway along the longest run
    const longest = runs.reduce((m, run, i) => (run[1] > runs[m][1] ? i : m), 0);
    const loop = runs.slice(longest).concat(runs.slice(0, longest));
    const rad = loop.map(() => 150 + r() * 80); // corner after each run
    const cmds = [['s', (loop[0][1] - rad[loop.length - 1] - rad[0]) / 2]];
    for (let i = 0; i < loop.length; i++) {
      if (i > 0) cmds.push(['s', loop[i][1] - rad[i - 1] - rad[i]]);
      const next = loop[(i + 1) % loop.length][0];
      cmds.push([(next - loop[i][0] + 4) % 4 === 1 ? 'r' : 'l', 90, rad[i]]);
    }
    cmds.push(['s', (loop[0][1] - rad[loop.length - 1] - rad[0]) / 2]);
    return { cmds, corners: loop.length, straight: Math.max(...loop.map((run) => run[1])) };
  }
  function gridDaily(key) {
    let pts = null, len = 0, best = -Infinity, found = 0, tries = 0;
    for (; tries < 3000 && found < 25; tries++) {
      const g = gridRoute(rng(hash(key + '#' + tries)));
      if (!g) continue;
      const route = turtle(g.cmds);
      if (route.gap > 5) continue;
      const scale = GRID_LEN / selfClear(route, 1).len;
      if (scale < 0.9 || scale > 1.12) continue;
      const scaled = route.map(([x, y]) => [x * scale, y * scale]);
      const check = selfClear(scaled, 460);
      if (!check.ok) continue;
      found++;
      const score = g.corners * 100 - g.straight * scale * 0.15; // the most corners, the shortest longest straight
      if (score > best) { best = score; pts = scaled; len = check.len; }
    }
    return { pts, len, tries };
  }

  const dailyCache = {};
  function dailyMap(key) {
    if (dailyCache[key]) return dailyCache[key];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const grid = key >= GRID_FROM;
    let pts = null, len = 0, best = -Infinity, found = 0, tries = 0;
    if (grid) ({ pts, len, tries } = gridDaily(key));
    // Before Dec 13 2026 (5 short laps): valid random walks, keeping the twistiest.
    for (; !grid && tries < 6000 && found < 15; tries++) {
      const r = rng(hash(key + '#' + tries));
      const cmds = dailyCommands(r);
      if (!cmds) continue;
      const route = turtle(cmds);
      if (route.gap > 5) continue;
      const scale = DAILY_LEN / selfClear(route, 1).len;
      if (scale < 0.85 || scale > 1.45) continue;
      const solved = route.solved.map((l) => l * scale), straight = Math.max(...solved, ...cmds.filter((c) => c[0] === 's').map((c) => c[1] * scale));
      if (straight > 1500) continue;
      const scaled = route.map(([x, y]) => [x * scale, y * scale]);
      const check = selfClear(scaled, 470);
      if (!check.ok) continue;
      found++;
      const turning = cmds.reduce((t, c) => t + (c[0] === 'r' || c[0] === 'l' ? c[1] : 0), 0);
      const score = turning - straight * 0.5;
      if (score > best) { best = score; pts = scaled; len = check.len; }
    }
    if (!pts) return null;
    const r = rng(hash(key + '!'));
    const lookId = DAILY_LOOKS[Math.floor(r() * DAILY_LOOKS.length)];
    const look = MAPS.find((m) => m.id === lookId);
    const [y, mo, d] = key.split('-').map(Number);
    const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][mo - 1];
    const hills = [[0, 0]];
    for (let k = 1; k < 5; k++) hills.push([k / 5 + (r() - 0.5) * 0.08, Math.round(r() * 70)]);
    const n1 = 0.15 + r() * 0.25, n2 = 0.55 + r() * 0.25;
    return (dailyCache[key] = {
      id: `daily-${key}`, name: `Daily · ${month} ${d}`, blurb: 'New every day. Narrow, twisty, brutal', difficulty: 3,
      season: 'daily', daily: key, year: y,
      width: 150, grip: 1, laps: grid ? 3 : 5, scale: 1, supports: look.supports || 'bank', hills,
      theme: look.theme, points: pts,
      features: { narrow: [[n1, n1 + 0.07, 130], [n2, n2 + 0.07, 130]] },
      boxes: [0.2, 0.45, 0.7, 0.9],
      tries, length: Math.round(len),
    });
  }
  // The daily track for an id, but only today's or yesterday's (a run that started before midnight).
  function dailyById(id, now) {
    const m = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(String(id));
    if (!m) return null;
    const t = now || Date.now();
    if (m[1] !== dailyKey(new Date(t)) && m[1] !== dailyKey(new Date(t - 20 * 3600 * 1000))) return null;
    return dailyMap(m[1]);
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = MAPS;
  else { root.MAPS = MAPS; root.CARS = CARS; root.dailyKey = dailyKey; root.dailyMap = dailyMap; root.dailyById = dailyById; }
})(this);
