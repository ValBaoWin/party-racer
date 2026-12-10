// Track definitions. Each track is a closed loop of control points, smoothed into a curve.
// boxes  = where item-box rows sit (fraction of a lap). Row counts must match MAPS in server.py.
// hills  = [lapFraction, height] knots for the road's elevation (smoothly interpolated, loops around).
// bridge = height of the overpass where a figure-eight crosses itself.
// supports = 'pillars' (road stands on columns) or 'bank' (road sits on a grassy embankment).
(function (root) {
  function figureEight(count, halfWidth, halfHeight, startAngle) {
    return Array.from({ length: count }, (_, i) => {
      const t = startAngle + (i / count) * Math.PI * 2;
      return [halfWidth * Math.cos(t), halfHeight * Math.sin(2 * t)];
    });
  }

  const MAPS = [
    {
      id: 'meadow', name: 'Sunny Meadow', blurb: 'Wide, fast and friendly', difficulty: 1,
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
      id: 'forest', name: 'Pine Twister', blurb: 'Tight turns and rolling hills', difficulty: 2,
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
      id: 'neon', name: 'Neon City', blurb: 'Night highway on stilts', difficulty: 2,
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
      id: 'desert', name: 'Desert Eight', blurb: 'Figure-eight with a big bridge', difficulty: 3,
      width: 200, grip: 0.9, scale: 1.25, supports: 'pillars', bridge: 80,
      theme: { ground: '#e2bf78', runoff: '#d4ac63', barrier: '#ff7b1c', track: '#6b5f55',
        curbA: '#ff7b1c', curbB: '#fff3dc', line: '#fff3dc', decor: 'cactus', pillar: '#c99a5b',
        skyTop: '#3f9ae0', skyHorizon: '#ffe2a8', mountain: '#c98a4b', sun: '#fff0cc', sunIntensity: 2.6 },
      points: figureEight(24, 1450, 760, Math.PI / 2 + 0.22),
      boxes: [0.2, 0.42, 0.7, 0.92],
    },
    {
      id: 'frost', name: 'Frosty Lake', blurb: 'Slippery ice. Drift or die', difficulty: 3,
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
      id: 'candy', name: 'Candy Canyon', blurb: 'Sweet S-curves and bouncy hills', difficulty: 2,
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
      id: 'volcano', name: 'Volcano Ridge', blurb: 'Steep climbs past rivers of lava', difficulty: 3,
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
      id: 'bay', name: 'Tropical Bay', blurb: 'Island coast road with palm trees', difficulty: 1,
      width: 220, grip: 0.95, scale: 1.3, supports: 'bank',
      hills: [[0, 0], [0.3, 25], [0.6, 0], [0.8, 30]],
      theme: { ground: '#1fb0d6', runoff: '#f3dfa2', barrier: '#ff9f43', track: '#6c6f7d',
        curbA: '#ff6b6b', curbB: '#ffffff', line: '#ffffff', decor: 'palm', water: true, sand: '#f0d898',
        skyTop: '#2fb4ff', skyHorizon: '#dcf7ff', sun: '#fff6e0', sunIntensity: 2.6 },
      points: [[0, 0], [1000, -100], [1700, 200], [1900, 800], [1500, 1300], [1700, 1900], [1200, 2300],
        [500, 2100], [200, 1500], [-400, 1300], [-700, 700], [-400, 200]],
      boxes: [0.22, 0.5, 0.78],
    },
  ];

  if (typeof module !== 'undefined' && module.exports) module.exports = MAPS;
  else root.MAPS = MAPS;
})(this);
