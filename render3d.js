// 3D view: low-poly world, cars, chase camera and effects, built with three.js.
// Game physics stay in 2D (x, y on the ground); here 2D (x, y) maps to 3D (x, height, y).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const MAX_PARTICLES = 600;
const MAX_SKIDS = 1400;
const WALL_H = 18;

const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  cone: new THREE.ConeGeometry(0.5, 1, 7),
  ico: new THREE.IcosahedronGeometry(0.5, 0),
  rock: new THREE.DodecahedronGeometry(0.5, 0),
  ball: new THREE.SphereGeometry(0.5, 10, 8),
};

let renderer, composer, bloomPass, scene, camera, sun, world;
let W = 1, H = 1;
const view = { mode: 'chase', yaw: 0, h: 0, init: false, fov: 70, up: new THREE.Vector3(0, 1, 0) };
const _camPos = new THREE.Vector3(), _camLook = new THREE.Vector3(), _camUp = new THREE.Vector3();

// ------------------------------------------------------------------ helpers

const color = (hex) => new THREE.Color(hex);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

// Adds a transformed, flat-colored copy of a base geometry to a list for merging.
function part(list, geom, hex, x, y, z, sx, sy, sz, ry = 0, rx = 0, rz = 0) {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  g.deleteAttribute('uv');
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
  g.applyMatrix4(_m);
  const c = color(hex);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  list.push(g);
}

function merge(list) {
  let total = 0;
  for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o);
    nor.set(g.attributes.normal.array, o);
    col.set(g.attributes.color.array, o);
    o += g.attributes.position.array.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function canvasTexture(size, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  return t;
}

const speckleTexture = (base, strength) => canvasTexture(256, (g, s) => {
  g.fillStyle = base;
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = Math.random() < 0.5 ? `rgba(0,0,0,${strength})` : `rgba(255,255,255,${strength})`;
    const r = 1 + Math.random() * 3;
    g.fillRect(Math.random() * s, Math.random() * s, r, r);
  }
}, true);

const gridTexture = (base, line) => canvasTexture(128, (g, sz) => {
  g.fillStyle = base; g.fillRect(0, 0, sz, sz);
  g.strokeStyle = line; g.lineWidth = 3; g.globalAlpha = 0.85;
  g.strokeRect(0, 0, sz, sz);
}, true);

const lavaTexture = (base) => canvasTexture(256, (g, sz) => {
  g.fillStyle = base; g.fillRect(0, 0, sz, sz);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(60,10,0,0.55)' : 'rgba(255,220,90,0.5)';
    g.beginPath(); g.ellipse(Math.random() * sz, Math.random() * sz, 6 + Math.random() * 24, 4 + Math.random() * 14, Math.random() * 3, 0, Math.PI * 2); g.fill();
  }
}, true);

const checkerTexture = () => {
  const t = canvasTexture(64, (g, s) => {
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
      g.fillStyle = (x + y) % 2 ? '#111' : '#fff';
      g.fillRect(x * s / 8, y * s / 8, s / 8, s / 8);
    }
  }, true);
  t.magFilter = THREE.NearestFilter;
  return t;
};

function labelSprite(text) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = '800 34px Rubik, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const w = Math.min(250, g.measureText(text).width + 30);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.beginPath();
  g.roundRect((256 - w) / 2, 8, w, 48, 22);
  g.fill();
  g.fillStyle = '#fff';
  g.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, fog: false }));
  sprite.scale.set(44, 11, 1);
  sprite.renderOrder = 10;
  return sprite;
}

// ------------------------------------------------------------------ init + resize

export function init(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, isTouch ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  camera = new THREE.PerspectiveCamera(70, 1, 2, 30000);
}

export function resize() {
  if (!renderer) return;
  const c = renderer.domElement;
  W = c.clientWidth || 1;
  H = c.clientHeight || 1;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  if (composer) composer.setSize(W, H);
}

export function toggleView() {
  view.mode = { chase: 'far', far: 'top', top: 'chase' }[view.mode];
  return view.mode;
}

// ------------------------------------------------------------------ track meshes

// Builds a ribbon along the track between two edges. edge(i) -> [sideOffset, heightAboveRoad].
// colorAt(i, s) -> hex or null (skip). clip removes pieces that fold into the road on tight corners.
const sectionOf = (tr, i) => (tr.special[i] >= 0 ? tr.sections[tr.special[i]] : null);
const isWarped = (tr, i) => { const sec = sectionOf(tr, i); return !!sec && sec.type !== 'gap'; };
const isGap = (tr, i) => { const sec = sectionOf(tr, i); return !!sec && sec.type === 'gap'; };

function strip(tr, edgeA, edgeB, colorAt, clip) {
  const { xs, ys, heights, cum, count } = tr;
  const pos = [], col = [], uv = [];
  const nx = new Float32Array(count), ny = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const a = (i - 1 + count) % count, b = (i + 1) % count;
    const tx = xs[b] - xs[a], ty = ys[b] - ys[a], l = Math.hypot(tx, ty) || 1;
    nx[i] = -ty / l; ny[i] = tx / l;
  }
  const vert = (i, [o, dh]) => {
    if (isWarped(tr, i)) { const f = tr.frame(cum[i], o); return [f.p[0] + f.up[0] * dh, f.p[1] + f.up[1] * dh, f.p[2] + f.up[2] * dh]; }
    return [xs[i] + nx[i] * o, heights[i] + dh, ys[i] + ny[i] * o];
  };
  const okVert = (i, o) => !clip || isWarped(tr, i) || tr.nearest(xs[i] + nx[i] * o, ys[i] + ny[i] * o, i, 60).d > Math.abs(o) - 4;
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const hex = colorAt(i, cum[i]);
    if (!hex) continue;
    const ea = edgeA(i), eb = edgeB(i), fa = edgeA(j), fb = edgeB(j);
    if (clip && !(okVert(i, ea[0]) && okVert(i, eb[0]) && okVert(j, fa[0]) && okVert(j, fb[0]))) continue;
    const p1 = vert(i, ea), p2 = vert(i, eb), p3 = vert(j, fa), p4 = vert(j, fb);
    pos.push(...p1, ...p2, ...p3, ...p2, ...p4, ...p3);
    const v0 = cum[i] / 64, v1 = (j === 0 ? tr.length : cum[j]) / 64;
    uv.push(0, v0, 1, v0, 0, v1, 1, v0, 1, v1, 0, v1);
    c.set(hex);
    for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function buildTrackMeshes(tr, th) {
  const half = tr.width / 2, outer = half + tr.runoff;
  const group = new THREE.Group();
  const flat = (o) => () => [o, 0];
  const mkOne = (geom, opts = {}) => {
    const Mat = opts.glow ? THREE.MeshBasicMaterial : THREE.MeshStandardMaterial;
    const mat = new Mat({
      vertexColors: true, side: THREE.DoubleSide, ...(opts.glow ? {} : { roughness: opts.rough ?? 0.85, metalness: 0 }),
      map: opts.map || null, polygonOffset: !!opts.offset, polygonOffsetFactor: -(opts.offset || 0), polygonOffsetUnits: -(opts.offset || 0) * 2,
    });
    if (opts.map) opts.map.repeat.set(opts.repeat || 1, opts.repeat || 1);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = !!opts.cast;
    group.add(mesh);
    return mesh;
  };
  // Builds a strip twice when the track has loops: sun-lit everywhere else, self-lit on the loops and corkscrews.
  const mk = (geom, opts = {}) => mkOne(geom, opts);
  const mkStrip = (edgeA, edgeB, colorAt, clip, opts = {}) => {
    const hasWarp = tr.sections.some((x) => x.type !== 'gap');
    const mesh = mkOne(strip(tr, edgeA, edgeB, hasWarp ? (i, s) => (isWarped(tr, i) ? null : colorAt(i, s)) : colorAt, clip), opts);
    if (hasWarp) {
      const shade = (i, s) => { if (!isWarped(tr, i)) return null; const c = colorAt(i, s); return c && shadeHex(c, -0.06); };
      mkOne(strip(tr, edgeA, edgeB, shade, clip), { ...opts, glow: true });
    }
    return mesh;
  };

  // The run-off is two side strips that stop just under the curbs instead of one sheet under the road:
  // on sloped curves overlapping sheets bend differently and the lower one pokes through the road.
  // Widths vary along season 2 tracks (narrow ridges, loops); H(i) = half road width, O(i) = to the barrier.
  const H = (i) => tr.half[i], O = (i) => tr.half[i] + tr.runoffAt[i];
  const solid = (i) => !isGap(tr, i); // nothing is drawn over a jump's gap
  const plain = (i) => solid(i) && !isWarped(tr, i);
  const runoffTex = speckleTexture('#ffffff', 0.07);
  const loopSide = shadeHex(th.track, 0.12);
  const runoffColor = (i) => (!solid(i) ? null : isWarped(tr, i) ? loopSide : th.runoff);
  mkStrip((i) => [-O(i), 0], (i) => [-H(i) + 1, 0], runoffColor, false, { map: runoffTex, repeat: 2 });
  mkStrip((i) => [H(i) - 1, 0], (i) => [O(i), 0], runoffColor, false, { map: runoffTex, repeat: 2 });
  const roadTex = speckleTexture('#ffffff', 0.09);
  const roadColor = (i, s) => (!solid(i) ? null : tr.kicker[i] ? (Math.floor(s / 24) % 2 ? '#ff3b3b' : '#ffffff') : th.track);
  mkStrip((i) => [-H(i), 0], (i) => [H(i), 0], roadColor, false, { map: roadTex, offset: 1, rough: th.ice ? 0.15 : 0.9 });
  const curb = (i, s) => (!solid(i) ? null : Math.floor(s / 30) % 2 ? th.curbA : th.curbB);
  const glow = !!th.night; // neon edges light up at night
  // curbs and line sit a hair above the road for the same reason
  mkStrip((i) => [H(i) - 2, 0.25], (i) => [H(i) + 14, 0.25], curb, true, { offset: 2, glow });
  mkStrip((i) => [-H(i) - 14, 0.25], (i) => [-H(i) + 2, 0.25], curb, true, { offset: 2, glow });
  mkStrip(() => [-3, 0.35], () => [3, 0.35], (i, s) => (solid(i) && !tr.kicker[i] && s % 100 < 46 ? th.line : null), false, { offset: 3, glow });

  mkStrip((i) => [-O(i) - 2, -3], (i) => [O(i) + 2, -3], (i) => (isWarped(tr, i) ? shadeHex(th.barrier, -0.35) : null), false, {});
  const wall = (i, s) => (!solid(i) ? null : Math.floor(s / 40) % 2 ? th.barrier : '#ffffff');
  [1, -1].forEach((side) => {
    mkStrip((i) => [side * (O(i) + 2), -10], (i) => [side * (O(i) + 2), WALL_H], wall, true, { cast: true, rough: 0.6 });
    mkStrip((i) => [side * (O(i) + 2), WALL_H], (i) => [side * (O(i) + 8), WALL_H], (i) => (!solid(i) ? null : glow ? th.barrier : '#ffffff'), true, { glow });
  });

  const raised = (i) => tr.heights[i] > 1 && plain(i);
  const supportsColor = th.pillar || shadeHex(th.runoff, -0.25);
  if (tr.map.supports === 'pillars') {
    // deck underside + columns
    mk(strip(tr, (i) => [-O(i) - 2, -10], (i) => [O(i) + 2, -10], (i) => (tr.heights[i] > 14 && plain(i) ? supportsColor : null)), {});
    const parts = [];
    for (let s = 0; s < tr.length; s += 170) {
      const p = tr.pointAt(s);
      if (p.h < 14 || tr.sectionAt(s)) continue;
      [-1, 1].forEach((side) => {
        const x = p.x - Math.sin(p.angle) * side * (outer - 12), y = p.y + Math.cos(p.angle) * side * (outer - 12);
        const near = tr.nearest(x, y);
        if (Math.abs(tr.heights[near.i] - p.h) > 20 && near.d < outer + 30) return; // would block the road below
        part(parts, GEO.box, supportsColor, x, (p.h - 10) / 2, y, 22, p.h - 10, 22, -p.angle);
      });
    }
    if (parts.length) {
      const m = new THREE.Mesh(merge(parts), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.8 }));
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
  } else {
    const bank = shadeHex(th.runoff, -0.1);
    [1, -1].forEach((side) => {
      mk(strip(tr, (i) => [side * (O(i) + 2), -10], (i) => [side * (O(i) + 2 + tr.heights[i] * 1.6), -tr.heights[i] - 1],
        (i) => (raised(i) || raised((i + 1) % tr.count) ? bank : null)), { map: runoffTex, repeat: 2 });
    });
  }

  if (th.water) {
    const sand = (o) => (i) => [o, 0.6 - tr.heights[i]];
    mk(strip(tr, sand(-outer - 560), sand(-outer), (i) => (plain(i) ? th.sand : null)), { map: runoffTex, repeat: 3 });
    mk(strip(tr, sand(outer), sand(outer + 560), (i) => (plain(i) ? th.sand : null)), { map: runoffTex, repeat: 3 });
  }
  buildFeatures(tr, th, group, mk, { H, O, runoffTex });

  // start line + gantry
  const start = tr.pointAt(0);
  const checker = checkerTexture();
  checker.repeat.set(1, Math.round(tr.width / 24) / 8);
  const line = new THREE.Mesh(new THREE.PlaneGeometry(24, tr.width), new THREE.MeshStandardMaterial({
    map: checker, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, roughness: 0.7,
  }));
  line.rotation.set(-Math.PI / 2, 0, -start.angle);
  line.position.set(start.x, start.h + 0.2, start.y);
  line.receiveShadow = true;
  group.add(line);
  const gantry = [];
  [-1, 1].forEach((side) => {
    const x = start.x - Math.sin(start.angle) * side * (half + 30), y = start.y + Math.cos(start.angle) * side * (half + 30);
    part(gantry, GEO.box, '#2b2b36', x, start.h + 45, y, 12, 90, 12, -start.angle);
  });
  const gm = new THREE.Mesh(merge(gantry), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
  gm.castShadow = true;
  group.add(gm);
  const beamTex = checkerTexture();
  beamTex.repeat.set(Math.round((tr.width + 72) / 16) / 8, 2 / 8);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(14, 16, tr.width + 72), new THREE.MeshStandardMaterial({ map: beamTex }));
  beam.position.set(start.x, start.h + 90, start.y);
  beam.rotation.y = -start.angle;
  beam.castShadow = true;
  group.add(beam);
  return group;
}

// Season 2 extras: surface patches, boost pads, jump gaps, tunnels, loop supports and waterfalls.
function buildFeatures(tr, th, group, mk, { H, O, runoffTex }) {
  const surfColor = { 1: '#3fa9f5', 2: '#e0b46a', 3: '#dff5ff' };
  [1, 2, 3].forEach((code) => {
    if (!tr.surf.some((v) => v === code)) return;
    const m = mk(strip(tr, (i) => [-H(i) - 6, 0.5], (i) => [H(i) + 6, 0.5], (i) => (tr.surf[i] === code && !isGap(tr, i) ? surfColor[code] : null)),
      { offset: 4, map: code === 2 ? runoffTex : null, rough: code === 2 ? 1 : 0.08 });
    if (code === 1) Object.assign(m.material, { transparent: true, opacity: 0.82, metalness: 0.2 });
    if (code === 3) Object.assign(m.material, { transparent: true, opacity: 0.85, metalness: 0.3 });
  });

  // boost pads: glowing chevrons
  if (tr.boosts.length) {
    const tex = canvasTexture(128, (g, sz) => {
      g.clearRect(0, 0, sz, sz);
      g.strokeStyle = '#ffe14a'; g.lineWidth = 14; g.lineCap = 'round'; g.lineJoin = 'round';
      for (let k = 0; k < 3; k++) { const x = 18 + k * 34; g.beginPath(); g.moveTo(x, 16); g.lineTo(x + 26, sz / 2); g.lineTo(x, sz - 16); g.stroke(); }
    });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 });
    for (const b of tr.boosts) {
      const p = tr.pointAt(b), i = tr.nearest(p.x, p.y).i;
      const pad = new THREE.Mesh(new THREE.PlaneGeometry(110, H(i) * 1.5), mat);
      pad.rotation.set(-Math.PI / 2, 0, -p.angle);
      pad.position.set(p.x, p.h + 0.8, p.y);
      group.add(pad);
    }
  }

  const solidParts = [];
  for (const sec of tr.sections) {
    if (sec.type === 'gap') {
      // what you'd fall into, and cliff faces on both sides of the gap
      mk(strip(tr, (i) => [-O(i) - 300, 0.4 - tr.heights[i]], (i) => [O(i) + 300, 0.4 - tr.heights[i]],
        (i) => (isGap(tr, i) ? th.gap || '#333' : null)), { rough: 0.9, glow: !!th.lava });
      [sec.s0, sec.s0 + sec.len].forEach((at) => {
        const p = tr.pointAt(at), i = tr.nearest(p.x, p.y).i, h = p.h;
        const bank = tr.map.supports !== 'pillars';
        const top = O(i) + 4, bottom = bank ? top + h * 1.6 : top, y0 = bank ? 0 : Math.max(0, h - 16);
        const nx = -Math.sin(p.angle), ny = Math.cos(p.angle);
        const v = [[-top, h], [top, h], [bottom, y0], [-bottom, y0]].map(([o, y]) => [p.x + nx * o, y, p.y + ny * o]);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([...v[0], ...v[1], ...v[2], ...v[0], ...v[2], ...v[3]], 3));
        g.computeVertexNormals();
        const face = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: shadeHex(bank ? th.runoff : (th.pillar || th.runoff), -0.2), side: THREE.DoubleSide, roughness: 0.9 }));
        face.receiveShadow = true;
        group.add(face);
      });
    } else {
      // an arch over the top of the loop / corkscrew with a hanger down to it (the inside stays clear for driving)
      const f = tr.frame(sec.mid, 0), base = tr.pointAt(sec.mid);
      const nx = -Math.sin(base.angle), ny = Math.cos(base.angle), col = th.pillar || shadeHex(th.barrier, -0.25);
      const top = f.p[1] + 60, reach = sec.type === 'loop' ? 330 : 300;
      const cx = f.p[0] - nx * ((f.p[0] - base.x) * nx + (f.p[2] - base.y) * ny), cz = f.p[2] - ny * ((f.p[0] - base.x) * nx + (f.p[2] - base.y) * ny);
      [-1, 1].forEach((sd) => {
        part(solidParts, GEO.box, col, cx + nx * sd * reach, top / 2, cz + ny * sd * reach, 26, top, 26, -base.angle);
        part(solidParts, GEO.box, shadeHex(col, -0.1), cx + nx * sd * reach, 5, cz + ny * sd * reach, 70, 10, 70, -base.angle);
      });
      part(solidParts, GEO.box, col, cx, top, cz, 26, 22, reach * 2 + 26, -base.angle);
      part(solidParts, GEO.box, col, f.p[0], (f.p[1] + top) / 2 + 4, f.p[2], 8, top - f.p[1] - 8, 8);
    }
  }

  // tunnels: rock shell over the road, dark inside with a strip of lights
  if (tr.tunnel.some((v) => v)) {
    const rock = th.tunnel || shadeHex(th.runoff, -0.2), inside = shadeHex(rock, -0.35), R = 150;
    const inT = (i) => tr.tunnel[i] && tr.tunnel[(i + 1) % tr.count];
    [1, -1].forEach((side) => {
      mk(strip(tr, (i) => [side * (O(i) + 4), -10], (i) => [side * (O(i) + 4), R], (i) => (inT(i) ? inside : null)), { cast: true });
      mk(strip(tr, (i) => [side * (O(i) + 4), R + 6], (i) => [side * (O(i) + 200), -tr.heights[i] - 2], (i) => (inT(i) ? rock : null)), { cast: true, map: runoffTex, repeat: 2 });
    });
    mk(strip(tr, (i) => [-O(i) - 4, R], (i) => [O(i) + 4, R], (i) => (inT(i) ? inside : null)), { cast: true });
    mk(strip(tr, (i) => [-O(i) - 4, R + 6], (i) => [O(i) + 4, R + 6], (i) => (inT(i) ? rock : null)), { cast: true, map: runoffTex, repeat: 2 });
    mk(strip(tr, () => [-12, R - 1], () => [12, R - 1], (i, s) => (inT(i) && s % 90 < 45 ? '#ffe9a0' : null)), { glow: true });
    // portals at each end
    for (let i = 0; i < tr.count; i++) {
      const j = (i + 1) % tr.count;
      if (tr.tunnel[i] === tr.tunnel[j]) continue;
      const k = tr.tunnel[j] ? j : i, p = tr.pointAt(tr.cum[k]), w = O(k) + 4;
      const nx = -Math.sin(p.angle), ny = Math.cos(p.angle);
      [-1, 1].forEach((sd) => part(solidParts, GEO.box, shadeHex(rock, -0.1), p.x + nx * sd * (w + 10), p.h + R / 2, p.y + ny * sd * (w + 10), 30, R + 10, 30, -p.angle));
      part(solidParts, GEO.box, shadeHex(rock, -0.1), p.x, p.h + R + 14, p.y, 30, 28, w * 2 + 50, -p.angle);
    }
  }

  // waterfalls: a curtain of water across the road in each water patch
  if (th.waterfall) {
    const tex = canvasTexture(128, (g, sz) => {
      g.fillStyle = 'rgba(120,200,255,0.55)'; g.fillRect(0, 0, sz, sz);
      for (let k = 0; k < 60; k++) { g.fillStyle = `rgba(255,255,255,${0.2 + Math.random() * 0.5})`; g.fillRect(Math.random() * sz, Math.random() * sz, 2 + Math.random() * 3, 20 + Math.random() * 50); }
    }, true);
    tr.waterfalls = [];
    let i0 = -1;
    for (let i = 0; i <= tr.count; i++) {
      const on = i < tr.count && tr.surf[i] === 1;
      if (on && i0 < 0) i0 = i;
      if (!on && i0 >= 0) {
        const mid = tr.cum[Math.floor((i0 + i) / 2)], p = tr.pointAt(mid), w = O(i0) + 30, hgt = 240;
        const curtain = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, hgt), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
        curtain.position.set(p.x, p.h + hgt / 2, p.y);
        curtain.rotation.y = -p.angle + Math.PI / 2;
        group.add(curtain);
        const nx = -Math.sin(p.angle), ny = Math.cos(p.angle);
        [-1, 1].forEach((sd) => part(solidParts, GEO.rock, '#6b6a60', p.x + nx * sd * (w + 30), p.h + hgt / 2, p.y + ny * sd * (w + 30), 90, hgt + 40, 90, p.angle));
        part(solidParts, GEO.box, '#6b6a60', p.x, p.h + hgt + 18, p.y, 70, 44, w * 2 + 120, -p.angle);
        part(solidParts, GEO.box, '#2f7d3a', p.x, p.h + hgt + 44, p.y, 80, 10, w * 2 + 130, -p.angle);
        tex.repeat.set(2, 1);
        i0 = -1;
      }
    }
    group.userData.waterTex = tex;
  }

  if (solidParts.length) {
    const m = new THREE.Mesh(merge(solidParts), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.8 }));
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  }
}

function shadeHex(hex, amt) {
  const c = color(hex);
  const hsl = {};
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l + amt)));
  return '#' + c.getHexString();
}

// ------------------------------------------------------------------ scenery

function buildDecor(tr, th) {
  const lit = [], glow = [];
  const outer = tr.width / 2 + tr.runoff;
  const pick = (r, arr) => arr[Math.floor(r * 997) % arr.length];
  for (const d of tr.decor) {
    const s = d.size, r = d.r, x = d.x, z = d.y, rot = r * 40;
    switch (th.decor) {
      case 'tree': {
        if (r < 0.15) {
          part(lit, GEO.ico, pick(r, ['#ff7eb6', '#ffd23f', '#ffffff', '#b28dff']), x, 8 * s, z, 26 * s, 18 * s, 26 * s, rot);
          break;
        }
        part(lit, GEO.cyl, '#7a4b2a', x, 16 * s, z, 9 * s, 32 * s, 9 * s);
        const g = pick(r, th.leaves || ['#3f9c37', '#2d8a3a', '#58b947', '#7ccf4c']);
        part(lit, GEO.ico, g, x, 52 * s, z, 62 * s, 54 * s, 62 * s, rot);
        part(lit, GEO.ico, shadeHex(g, 0.08), x + 6 * s, 80 * s, z - 4 * s, 40 * s, 36 * s, 40 * s, rot * 2);
        break;
      }
      case 'pine':
      case 'snowpine': {
        if (th.decor === 'snowpine' && r < 0.08) {
          part(lit, GEO.ball, '#ffffff', x, 15, z, 32, 30, 32);
          part(lit, GEO.ball, '#ffffff', x, 38, z, 22, 22, 22);
          part(lit, GEO.cone, '#ff8a1c', x + 12, 39, z, 4, 12, 4, 0, 0, -Math.PI / 2);
          part(lit, GEO.cyl, '#222', x, 52, z, 16, 10, 16);
          break;
        }
        part(lit, GEO.cyl, '#5b3a22', x, 10 * s, z, 8 * s, 20 * s, 8 * s);
        const g = pick(r, ['#1f5e27', '#17491f', '#2a7034']);
        const snowy = th.decor === 'snowpine';
        part(lit, GEO.cone, g, x, 45 * s, z, 66 * s, 58 * s, 66 * s, rot);
        part(lit, GEO.cone, snowy ? '#ffffff' : shadeHex(g, 0.05), x, 76 * s, z, 50 * s, 48 * s, 50 * s, rot + 1);
        part(lit, GEO.cone, snowy ? '#f4fbff' : shadeHex(g, 0.1), x, 104 * s, z, 32 * s, 38 * s, 32 * s, rot + 2);
        break;
      }
      case 'cactus': {
        if (r < 0.3) {
          part(lit, GEO.rock, pick(r, ['#b08a5a', '#c9a473', '#9a7448']), x, 10 * s, z, 55 * s, 34 * s, 46 * s, rot);
        } else if (r > 0.93 && d.d > outer + 300) {
          part(lit, GEO.box, '#c47a3e', x, 70 * s, z, 220 * s, 140 * s, 160 * s, rot);
          part(lit, GEO.box, '#d9955a', x, 142 * s, z, 222 * s, 6 * s, 162 * s, rot);
        } else {
          const g = pick(r, ['#3f8f45', '#4aa352', '#367d3c']);
          part(lit, GEO.cyl, g, x, 38 * s, z, 15 * s, 76 * s, 15 * s);
          part(lit, GEO.cyl, g, x + 16 * s, 38 * s, z, 30 * s, 9 * s, 9 * s, 0, 0, Math.PI / 2);
          part(lit, GEO.cyl, g, x + 28 * s, 52 * s, z, 9 * s, 28 * s, 9 * s);
          if (r > 0.6) {
            part(lit, GEO.cyl, g, x - 14 * s, 28 * s, z, 26 * s, 8 * s, 8 * s, 0, 0, Math.PI / 2);
            part(lit, GEO.cyl, g, x - 25 * s, 40 * s, z, 8 * s, 24 * s, 8 * s);
          }
          if (r > 0.8) part(lit, GEO.ico, '#ff5fa2', x, 79 * s, z, 10 * s, 8 * s, 10 * s);
        }
        break;
      }
      case 'building': {
        const w = 70 + r * 110, h = 120 + ((r * 7919) % 1) * 380, dd = 70 + ((r * 3571) % 1) * 90;
        if (d.d < outer + Math.max(w, dd) * 0.8) break;
        part(lit, GEO.box, pick(r, ['#1d1b45', '#22305a', '#2a1f4f', '#162a44']), x, h / 2, z, w, h, dd, rot);
        const neon = pick(r * 3, ['#ff2fd0', '#26f0ff', '#ffd32a', '#8a5cff', '#2fe08b']);
        part(glow, GEO.box, neon, x, h + 2, z, w + 4, 4, dd + 4, rot);
        for (let y = 30; y < h - 20; y += 34) {
          if (((y * 13 + r * 1000) | 0) % 3 === 0) continue;
          part(glow, GEO.box, (y / 34) % 2 > 1 ? neon : '#a8875a', x, y, z, w + 1.5, 4, dd + 1.5, rot);
        }
        break;
      }
      case 'candy': {
        const c = pick(r, ['#ff5fa2', '#7ae0ff', '#ffe066', '#9b7bff', '#5ef0a0', '#ff8f5e']);
        if (r < 0.45) {
          part(lit, GEO.cyl, '#ffffff', x, 40 * s, z, 6 * s, 80 * s, 6 * s);
          part(lit, GEO.cyl, c, x, 90 * s, z, 64 * s, 10 * s, 64 * s, rot, Math.PI / 2);
          part(lit, GEO.cyl, '#ffffff', x, 90 * s, z, 34 * s, 11 * s, 34 * s, rot, Math.PI / 2);
          part(lit, GEO.cyl, c, x, 90 * s, z, 16 * s, 12 * s, 16 * s, rot, Math.PI / 2);
        } else if (r < 0.8) {
          part(lit, GEO.ball, c, x, 12 * s, z, 60 * s, 52 * s, 60 * s);
          part(lit, GEO.ball, '#ffffff', x - 10 * s, 26 * s, z - 8 * s, 10 * s, 8 * s, 10 * s);
        } else {
          for (let k = 0; k < 6; k++) part(lit, GEO.cyl, k % 2 ? '#ffffff' : '#ff3b5c', x, (k * 16 + 8) * s, z, 14 * s, 16 * s, 14 * s);
          part(lit, GEO.ball, '#ff3b5c', x, 100 * s, z, 16 * s, 16 * s, 16 * s);
        }
        break;
      }
      case 'volcano': {
        if (r < 0.35) {
          part(glow, GEO.cyl, pick(r, ['#ff5a1f', '#ff8a1c', '#ffb020']), x, 1, z, 110 * s, 2, 80 * s, rot);
          part(lit, GEO.rock, '#2a1d20', x + 50 * s, 8, z, 30 * s, 18 * s, 26 * s, rot);
        } else if (r < 0.5) {
          part(glow, GEO.cone, pick(r, ['#ff3df2', '#ff7b3a', '#ffd23f']), x, 30 * s, z, 18 * s, 60 * s, 18 * s, rot, 0.2);
          part(glow, GEO.cone, pick(r * 2, ['#ff3df2', '#ff7b3a']), x + 14 * s, 18 * s, z + 6, 12 * s, 36 * s, 12 * s, rot, -0.3);
        } else {
          part(lit, GEO.rock, pick(r, ['#3b2b2f', '#4a3236', '#2e2226']), x, 22 * s, z, 80 * s, 60 * s, 70 * s, rot);
        }
        break;
      }
      case 'cloud': {
        if (r < 0.1) { // hot-air balloon
          const y = 260 + r * 3000, c = pick(r * 7, ['#ff7b9c', '#ffd23f', '#6bc4ff', '#9b7bff', '#5ef0a0']);
          part(lit, GEO.ball, c, x, y, z, 80, 96, 80);
          part(lit, GEO.cone, c, x, y - 52, z, 40, 34, 40, 0, Math.PI);
          part(lit, GEO.box, '#8a5a32', x, y - 86, z, 20, 16, 20);
        } else if (r < 0.3) { // little floating island
          const y = 80 + r * 500;
          part(lit, GEO.cone, '#9a7a5a', x, y - 40 * s, z, 110 * s, 90 * s, 110 * s, rot, Math.PI);
          part(lit, GEO.cyl, '#7ccf6c', x, y + 4, z, 112 * s, 10, 112 * s);
          part(lit, GEO.ico, '#ff9fd6', x + 20 * s, y + 30 * s, z, 40 * s, 40 * s, 40 * s, rot);
        } else { // cloud puffs
          const y = 4 + (r - 0.3) * 160;
          for (let k = 0; k < 4; k++) part(lit, GEO.ball, '#ffffff', x + (k - 1.5) * 40 * s, y + (k % 2) * 14 * s, z + ((k * 37) % 3 - 1) * 20 * s, 90 * s, 60 * s, 80 * s);
        }
        break;
      }
      case 'harbor': {
        const dock = d.d < outer + 520;
        if (dock) {
          if (r < 0.07) { // crane
            const c = pick(r * 5, ['#ffb000', '#e8473b', '#2f7fd6']);
            [[-30, -30], [30, -30], [-30, 30], [30, 30]].forEach(([a, b]) => part(lit, GEO.box, c, x + a, 110, z + b, 10, 220, 10));
            part(lit, GEO.box, c, x, 224, z, 80, 14, 80);
            part(lit, GEO.box, c, x + 90 * Math.cos(rot), 244, z + 90 * Math.sin(rot), 300, 12, 14, -rot);
            part(lit, GEO.box, '#333', x + 200 * Math.cos(rot), 190, z + 200 * Math.sin(rot), 3, 100, 3);
          } else if (r < 0.75) { // stacked containers
            const n = 1 + Math.floor(((r * 31) % 1) * 3);
            for (let k = 0; k < n; k++) {
              part(lit, GEO.box, pick(r * 13 + k, ['#d63c2f', '#2f7fd6', '#27ae60', '#f39c12', '#8e44ad', '#16a085', '#e8e8e8']),
                x, 14 + k * 28, z, 110, 27, 44, rot + (k % 2) * 0.05);
            }
          }
        } else if (d.d > outer + 640 && r < 0.25) { // boats out on the water
          const c = pick(r * 9, ['#ffffff', '#d63c2f', '#2a3a5a']);
          part(lit, GEO.box, c, x, 6, z, 180 * s, 18, 60 * s, rot);
          part(lit, GEO.box, '#ffffff', x - 20 * s * Math.cos(rot), 24, z - 20 * s * Math.sin(rot), 60 * s, 24, 44 * s, rot);
          part(lit, GEO.cyl, '#cccccc', x, 60, z, 3, 80, 3);
        }
        break;
      }
      case 'jungle': {
        if (r > 0.965 && d.d > outer + 500) { // temple
          for (let k = 0; k < 5; k++) part(lit, GEO.box, shadeHex('#9a9078', -k * 0.03), x, 22 + k * 44, z, 360 - k * 64, 44, 360 - k * 64, rot);
          part(lit, GEO.box, '#7a7060', x, 250, z, 60, 50, 60, rot);
          break;
        }
        if (r < 0.25) { part(lit, GEO.cone, pick(r, ['#2f8f3a', '#3fa84a', '#267a30']), x, 14 * s, z, 50 * s, 28 * s, 50 * s, rot); break; } // fern
        const hgt = (90 + r * 90) * s;
        part(lit, GEO.cyl, '#6b4a2a', x, hgt / 2, z, 12 * s, hgt, 12 * s);
        const g = pick(r, ['#1f6b2a', '#24823a', '#2f9a40', '#185a24']);
        part(lit, GEO.ico, g, x, hgt, z, 130 * s, 50 * s, 130 * s, rot);
        part(lit, GEO.ico, shadeHex(g, 0.06), x + 10 * s, hgt + 30 * s, z, 90 * s, 40 * s, 90 * s, rot * 2);
        if (r > 0.8) part(lit, GEO.box, '#3f8f3a', x + 30 * s, hgt * 0.6, z, 2, hgt * 0.8, 2); // vine
        break;
      }
      case 'palm': {
        if (d.d > outer + 520) break; // stay on the sand
        if (r < 0.18) {
          part(lit, GEO.cyl, '#eeeeee', x, 30, z, 3, 60, 3);
          part(lit, GEO.cone, pick(r, ['#ff6b6b', '#ffd23f', '#2fe0c0', '#ff9ff3']), x, 64, z, 90, 22, 90, rot);
          part(lit, GEO.box, '#ffffff', x + 30, 3, z + 10, 50, 4, 22, rot);
          break;
        }
        const lean = (r - 0.5) * 0.9;
        let px = x, py = 0;
        for (let k = 0; k < 6; k++) {
          part(lit, GEO.cyl, k % 2 ? '#a0723f' : '#8a5f33', px, py + 9 * s, z, (10 - k * 0.6) * s, 18 * s, (10 - k * 0.6) * s, 0, 0, -lean * (k / 6));
          px += Math.sin(lean * (k / 6)) * 18 * s;
          py += 17 * s;
        }
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2 + rot;
          part(lit, GEO.box, pick(k + r, ['#2fae4a', '#3cc35a', '#249a3f']), px + Math.cos(a) * 26 * s, py - 4 * s, z + Math.sin(a) * 26 * s, 58 * s, 2.5 * s, 15 * s, -a, 0, -0.35);
        }
        part(lit, GEO.ball, '#6b4a2a', px + 4, py - 6 * s, z, 8 * s, 8 * s, 8 * s);
        break;
      }
    }
  }
  const group = new THREE.Group();
  if (lit.length) {
    const m = new THREE.Mesh(merge(lit), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.75 }));
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  }
  if (glow.length) group.add(new THREE.Mesh(merge(glow), new THREE.MeshBasicMaterial({ vertexColors: true })));
  return group;
}

function buildBackdrop(tr, th) {
  const { minX, minY, maxX, maxY } = tr.bounds;
  const cx = (minX + maxX) / 2, cz = (minY + maxY) / 2;
  const radius = Math.max(maxX - minX, maxY - minY) / 2 + 3200;
  const lit = [], glow = [];
  const rand = (() => { let s = 99; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  if (th.night) {
    for (let i = 0; i < 70; i++) {
      const a = (i / 70) * Math.PI * 2 + rand() * 0.05, r = radius + rand() * 1200;
      const w = 200 + rand() * 300, h = 500 + rand() * 1700, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      part(lit, GEO.box, '#141233', x, h / 2, z, w, h, w, -a);
      const neon = ['#ff2fd0', '#26f0ff', '#8a5cff', '#ffd32a'][i % 4];
      part(glow, GEO.box, neon, x, h, z, w + 10, 10, w + 10, -a);
      for (let y = 80; y < h; y += 120) if (rand() < 0.4) part(glow, GEO.box, rand() < 0.5 ? neon : '#8a7050', x, y, z, w + 4, 10, w + 4, -a);
    }
  } else if (th.mountain) {
    const count = th.volcano ? 22 : 34;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rand() * 0.15, r = radius + rand() * 1500;
      const h = 900 + rand() * 1600, w = 1200 + rand() * 1400, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      part(lit, GEO.cone, shadeHex(th.mountain, (rand() - 0.5) * 0.12), x, h / 2, z, w, h, w * (0.8 + rand() * 0.4), rand() * 6);
      if (th.snowcaps) part(lit, GEO.cone, '#ffffff', x, h - h * 0.15, z, w * 0.3, h * 0.3, w * 0.3, rand() * 6);
    }
    if (th.volcano) {
      const x = cx + radius * 0.8, z = cz - radius * 0.5;
      part(lit, GEO.cone, '#3a1f1f', x, 1100, z, 3400, 2200, 3400, 0.4);
      part(glow, GEO.cyl, '#ff5a1f', x, 1750, z, 680, 30, 680); // lava crater where the cone is ~680 wide
    }
  }
  const group = new THREE.Group();
  if (lit.length) group.add(new THREE.Mesh(merge(lit), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 })));
  if (glow.length) group.add(new THREE.Mesh(merge(glow), new THREE.MeshBasicMaterial({ vertexColors: true })));
  return group;
}

function buildSky(th, tr) {
  const geo = new THREE.SphereGeometry(20000, 32, 16);
  const top = color(th.skyTop), hor = color(th.skyHorizon), bottom = color(th.skyHorizon).lerp(color('#000000'), 0.2);
  const col = [];
  const pos = geo.attributes.position;
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 20000;
    if (y > 0) c.copy(hor).lerp(top, Math.pow(y, 0.6));
    else c.copy(hor).lerp(bottom, Math.min(1, -y * 4));
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  const start = tr.pointAt(0);
  if (th.sunDisc) {
    // a big low sun straight ahead of the start line (striped on synthwave tracks)
    const tex = canvasTexture(256, (g, sz) => {
      const grad = g.createLinearGradient(0, 0, 0, sz);
      grad.addColorStop(0, '#fff4c2'); grad.addColorStop(0.55, th.sunDisc); grad.addColorStop(1, shadeHex(th.sunDisc, -0.15));
      g.fillStyle = grad; g.beginPath(); g.arc(sz / 2, sz / 2, sz / 2 - 2, 0, Math.PI * 2); g.fill();
      if (th.grid) { g.globalCompositeOperation = 'destination-out'; for (let k = 0; k < 7; k++) g.fillRect(0, sz * 0.55 + k * 17, sz, 4 + k * 1.5); }
    });
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(4200, 4200), new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, depthWrite: false }));
    const d = 17000, ax = Math.cos(start.angle), az = Math.sin(start.angle);
    disc.position.set(ax * d, 1500, az * d);
    disc.lookAt(0, 1500, 0);
    sky.add(disc);
  }
  if (th.aurora) {
    // northern lights: wavy see-through curtains
    const tex = canvasTexture(64, (g, sz) => {
      const grad = g.createLinearGradient(0, 0, 0, sz);
      grad.addColorStop(0, 'rgba(160,90,255,0)'); grad.addColorStop(0.35, 'rgba(140,110,255,0.55)');
      grad.addColorStop(0.7, 'rgba(60,255,170,0.85)'); grad.addColorStop(1, 'rgba(60,255,170,0)');
      g.fillStyle = grad; g.fillRect(0, 0, sz, sz);
    });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, fog: false, depthWrite: false, blending: THREE.AdditiveBlending });
    for (let k = 0; k < 5; k++) {
      const geo = new THREE.PlaneGeometry(14000, 3200, 60, 1);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin(pos.getX(i) / 1300 + k) * 900);
      const m = new THREE.Mesh(geo, mat);
      const a = k * 1.25 + 0.4;
      m.position.set(Math.cos(a) * 13000, 4200 + k * 300, Math.sin(a) * 13000);
      m.lookAt(0, 4200, 0);
      sky.add(m);
    }
  }
  if (th.rainbow) {
    const cols = ['#ff7b7b', '#ffb36b', '#ffe66b', '#7be08a', '#6bc4ff', '#b48bff'];
    cols.forEach((c, k) => {
      const arc = new THREE.Mesh(new THREE.TorusGeometry(7000 - k * 260, 130, 6, 60, Math.PI),
        new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.45, fog: false, depthWrite: false }));
      const ax = -Math.sin(start.angle + 0.8), az = Math.cos(start.angle + 0.8);
      arc.position.set(ax * 15000, -200, az * 15000);
      arc.lookAt(0, -200, 0);
      sky.add(arc);
    });
  }
  if (th.night || th.stars) {
    const stars = [];
    for (let i = 0; i < 600; i++) {
      const a = Math.random() * Math.PI * 2, e = Math.random() * 1.2 + 0.1;
      stars.push(Math.cos(a) * Math.cos(e) * 18000, Math.sin(e) * 18000, Math.sin(a) * Math.cos(e) * 18000);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(stars, 3));
    sky.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: '#ffffff', size: 2, sizeAttenuation: false, fog: false })));
  }
  return sky;
}

// ------------------------------------------------------------------ cars

// Car bodies are looks only: every body has the same size and handling, so times stay fair.
export const BODIES = [
  { id: 'racer', name: 'Racer' },
  { id: 'muscle', name: 'Muscle' },
  { id: 'buggy', name: 'Buggy' },
  { id: 'formula', name: 'Formula' },
  { id: 'truck', name: 'Pickup' },
];

// parts: [material, x, y, z, sx, sy, sz] (x forward, y up, z sideways); wheels: [x, z, radius]
const BODY_SHAPES = {
  racer: {
    parts: [['paint', 0, 9, 0, 44, 8, 23], ['paint', 18, 7, 0, 12, 5, 21], ['glass', -2, 16.5, 0, 20, 7, 18], ['paint', -4, 20.5, 0, 15, 1.6, 17],
      ['white', 2, 13.2, 0, 34, 0.5, 5], ['dark', -21, 19, 0, 5, 1.6, 24], ['dark', -20, 15, 7, 2, 7, 2], ['dark', -20, 15, -7, 2, 7, 2]],
    wheels: [[13, 11.5, 5], [13, -11.5, 5], [-13, 11.5, 5], [-13, -11.5, 5]], wheelWidth: 4.5,
    head: [22.2, 9, 7], tail: [-22.2, 10, 7.5], flame: [-34, 9],
  },
  muscle: {
    parts: [['paint', 0, 9.5, 0, 50, 9, 25], ['glass', -6, 16.8, 0, 18, 6, 20], ['paint', -7, 20.2, 0, 14, 1.4, 19], ['dark', 12, 14.6, 0, 9, 2.2, 8],
      ['white', 2, 14.1, 3.5, 46, 0.4, 3], ['white', 2, 14.1, -3.5, 46, 0.4, 3], ['paint', -23.5, 15, 0, 3, 2, 24]],
    wheels: [[15, 12.5, 5], [15, -12.5, 5], [-15, 12.5, 6.2], [-15, -12.5, 6.2]], wheelWidth: 6,
    head: [25.2, 9.5, 8], tail: [-25.2, 11, 8.5], flame: [-37, 9],
  },
  buggy: {
    parts: [['paint', 0, 11, 0, 32, 7, 17], ['paint', 15, 9, 0, 8, 5, 13], ['dark', -4, 15.5, 0, 9, 4, 10],
      ['dark', 6, 19.5, 8, 1.6, 14, 1.6], ['dark', 6, 19.5, -8, 1.6, 14, 1.6], ['dark', -10, 19.5, 8, 1.6, 14, 1.6], ['dark', -10, 19.5, -8, 1.6, 14, 1.6],
      ['dark', -2, 26.5, 8, 17.6, 1.6, 1.6], ['dark', -2, 26.5, -8, 17.6, 1.6, 1.6], ['dark', 6, 26.5, 0, 1.6, 1.6, 17.6], ['dark', -10, 26.5, 0, 1.6, 1.6, 17.6]],
    wheels: [[12, 13.5, 7], [12, -13.5, 7], [-12, 13.5, 7], [-12, -13.5, 7]], wheelWidth: 6,
    head: [19.2, 9.5, 4.5], tail: [-16.2, 11, 6], flame: [-27, 11],
  },
  formula: {
    parts: [['paint', 0, 7, 0, 40, 5, 10], ['paint', 24, 6, 0, 12, 3.5, 6], ['paint', -4, 7, 8, 18, 5, 6], ['paint', -4, 7, -8, 18, 5, 6],
      ['dark', 3, 10.2, 0, 10, 2, 6], ['white', 0, 12.5, 0, 5, 4.5, 5], ['dark', 31, 3.5, 0, 5, 1, 30],
      ['paint', -22, 18, 0, 6, 1.5, 26], ['dark', -21, 12.5, 6, 2, 10, 1.5], ['dark', -21, 12.5, -6, 2, 10, 1.5]],
    wheels: [[18, 13, 5.5], [18, -13, 5.5], [-14, 13, 6.5], [-14, -13, 6.5]], wheelWidth: 6,
    head: null, tail: [-25.2, 12, 0], flame: [-31, 8],
  },
  truck: {
    parts: [['paint', 0, 11, 0, 46, 8, 24], ['glass', 4.5, 20.5, 0, 18.4, 5, 22.4], ['paint', 4.5, 24.5, 0, 18, 3, 22], ['paint', 4.5, 16.5, 0, 18, 3, 22],
      ['paint', -14, 17, 11.3, 18, 4, 1.4], ['paint', -14, 17, -11.3, 18, 4, 1.4], ['paint', -22.3, 17, 0, 1.4, 4, 24], ['dark', 23.3, 9, 0, 1, 3, 22]],
    wheels: [[14, 12, 7], [14, -12, 7], [-14, 12, 7], [-14, -12, 7]], wheelWidth: 5,
    head: [23.2, 12.5, 8], tail: [-23.2, 13, 9], flame: [-34, 11],
  },
};

function buildCar(hex, body = 'racer', ghost = false) {
  const shape = BODY_SHAPES[body] || BODY_SHAPES.racer;
  const car = new THREE.Group();
  const tilt = new THREE.Group();
  car.add(tilt);
  const look = (m) => {
    if (ghost) Object.assign(m, { transparent: true, opacity: 0.38, depthWrite: false });
    return m;
  };
  const mats = {
    paint: look(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.3, metalness: 0.35 })),
    dark: look(new THREE.MeshStandardMaterial({ color: '#1a1a22', roughness: 0.6 })),
    glass: look(new THREE.MeshStandardMaterial({ color: '#16202e', roughness: 0.08, metalness: 0.8 })),
    white: look(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 })),
  };
  const add = (geo, mat, x, y, z, sx, sy, sz, parent = tilt) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = !ghost;
    parent.add(m);
    return m;
  };
  for (const [mat, ...dims] of shape.parts) add(GEO.box, mats[mat], ...dims);
  const headMat = look(new THREE.MeshBasicMaterial({ color: '#fff8d0' }));
  if (shape.head) {
    const [hx, hy, hz] = shape.head;
    add(GEO.box, headMat, hx, hy, hz, 1, 2.5, 5);
    add(GEO.box, headMat, hx, hy, -hz, 1, 2.5, 5);
  }
  const tailMat = look(new THREE.MeshBasicMaterial({ color: '#ff1e3c' }));
  const [tx, ty, tz] = shape.tail;
  add(GEO.box, tailMat, tx, ty, tz, 1, 2.5, 6);
  if (tz) add(GEO.box, tailMat, tx, ty, -tz, 1, 2.5, 6);

  const wheels = [];
  const rimMat = look(new THREE.MeshStandardMaterial({ color: '#c9ccd6', metalness: 0.7, roughness: 0.3 }));
  shape.wheels.forEach(([x, z, r], k) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, r, z);
    tilt.add(pivot);
    const w = new THREE.Mesh(new THREE.CylinderGeometry(r, r, shape.wheelWidth, 12), mats.dark);
    w.rotation.x = Math.PI / 2;
    w.castShadow = !ghost;
    pivot.add(w);
    const rim = new THREE.Mesh(GEO.cyl, rimMat);
    rim.scale.set(r * 1.2, shape.wheelWidth + 0.3, r * 1.2); // slightly wider than the tyre so it shows on both sides
    w.add(rim);
    wheels.push({ pivot, mesh: w, front: k < 2 });
  });

  const flame = new THREE.Mesh(new THREE.ConeGeometry(5, 22, 7), new THREE.MeshBasicMaterial({ color: '#ffb020', transparent: true, opacity: 0.9 }));
  flame.rotation.z = Math.PI / 2;
  flame.position.set(shape.flame[0], shape.flame[1], 0);
  flame.visible = false;
  tilt.add(flame);
  const shield = new THREE.Mesh(new THREE.SphereGeometry(34, 20, 14), new THREE.MeshBasicMaterial({ color: '#7ff3ff', transparent: true, opacity: 0.22, depthWrite: false }));
  shield.position.y = 10;
  shield.visible = false;
  car.add(shield);
  return { group: car, tilt, wheels, flame, shield, tailMat, spin: 0, label: null };
}

// ------------------------------------------------------------------ race scene

export function buildRace(race) {
  disposeRace();
  const th = race.map.theme, tr = race.track;
  scene = new THREE.Scene();
  world = { cars: new Map(), hazards: new Map(), bombs: [], fx: [], particles: [], skidIndex: 0 };
  scene.fog = new THREE.Fog(th.skyHorizon, 1800, th.night || th.dark ? 9000 : 12000);
  scene.background = color(th.skyHorizon);
  scene.add(buildSky(th, tr));

  scene.add(th.night ? new THREE.HemisphereLight('#8f86ff', '#2a2050', 2.2)
    : th.dark ? new THREE.HemisphereLight('#9fb8ff', '#30405a', 1.9)
      : new THREE.HemisphereLight(color(th.skyTop).lerp(color(th.skyHorizon), 0.5), th.ground, 1.2));
  sun = new THREE.DirectionalLight(th.sun || '#ffffff', th.sunIntensity ?? 2.2);
  sun.castShadow = true;
  const sm = isTouch ? 1024 : 2048;
  sun.shadow.mapSize.set(sm, sm);
  Object.assign(sun.shadow.camera, { left: -520, right: 520, top: 520, bottom: -520, near: 10, far: 2400 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);

  const groundTex = th.grid ? gridTexture(th.ground, th.grid) : th.lava ? lavaTexture(th.ground) : speckleTexture(th.ground, th.water ? 0.04 : th.clouds ? 0.03 : 0.06);
  groundTex.repeat.set(160, 160);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(50000, 50000), new THREE.MeshStandardMaterial({
    map: groundTex, roughness: th.water ? 0.25 : 0.95, metalness: th.water ? 0.1 : 0,
    ...(th.grid || th.lava ? { emissive: '#ffffff', emissiveMap: groundTex, emissiveIntensity: th.lava ? 0.75 : 0.55 } : {}),
  }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = th.water ? -0.5 : -0.2;
  ground.receiveShadow = true;
  scene.add(ground);

  scene.add(buildTrackMeshes(tr, th));
  scene.add(buildDecor(tr, th));
  scene.add(buildBackdrop(tr, th));

  // item boxes
  const qTex = canvasTexture(128, (g, s) => {
    const grad = g.createLinearGradient(0, 0, s, s);
    grad.addColorStop(0, '#9c9c9c'); grad.addColorStop(1, '#6e6e6e');
    g.fillStyle = grad; g.fillRect(0, 0, s, s);
    g.strokeStyle = '#ffffff'; g.lineWidth = 10; g.strokeRect(5, 5, s - 10, s - 10);
    g.font = '900 96px Rubik, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 12; g.strokeStyle = 'rgba(0,0,0,0.6)'; g.strokeText('?', s / 2, s / 2 + 6);
    g.fillStyle = '#ffffff'; g.fillText('?', s / 2, s / 2 + 6);
  });
  world.boxMat = new THREE.MeshStandardMaterial({ map: qTex, emissive: '#ff00aa', emissiveIntensity: 0.6, roughness: 0.3 });
  world.boxes = race.boxes.map((b) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(30, 30, 30), world.boxMat);
    m.position.set(b.x, b.h + 22, b.y);
    m.castShadow = true;
    scene.add(m);
    return m;
  });

  // pools
  const skidMat = new THREE.MeshBasicMaterial({
    color: th.ice ? '#ffffff' : '#111111', transparent: true, opacity: th.ice ? 0.55 : 0.4, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10,
  });
  const skidGeo = new THREE.PlaneGeometry(8, 5).rotateX(-Math.PI / 2);
  world.skids = new THREE.InstancedMesh(skidGeo, skidMat, MAX_SKIDS);
  world.skids.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  _m.makeScale(0, 0, 0);
  for (let i = 0; i < MAX_SKIDS; i++) world.skids.setMatrixAt(i, _m);
  world.skids.frustumCulled = false;
  scene.add(world.skids);

  world.particleMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#ffffff' }), MAX_PARTICLES);
  world.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < MAX_PARTICLES; i++) { world.particleMesh.setMatrixAt(i, _m); world.particleMesh.setColorAt(i, color('#ffffff')); }
  world.particleMesh.frustumCulled = false;
  scene.add(world.particleMesh);

  for (const c of race.cars.values()) addCar(c, race);

  // bloom for glowing maps on capable screens
  composer = null;
  if (th.glow && !isTouch) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(W, H), 0.5, 0.45, 0.82);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  }
  view.init = false;
  view.up.set(0, 1, 0);
  world.waterTex = null;
  scene.traverse((o) => { if (o.userData && o.userData.waterTex) world.waterTex = o.userData.waterTex; });
  resize();
}

function addCar(c, race) {
  const v = buildCar(c.color, c.body);
  if (c.id !== race.myId) {
    v.label = labelSprite(c.name);
    v.label.position.y = 42;
    v.group.add(v.label);
  }
  scene.add(v.group);
  world.cars.set(c.id, v);
}

export function removeCar(id) {
  const v = world && world.cars.get(id);
  if (!v) return;
  scene.remove(v.group);
  world.cars.delete(id);
}

// See-through ghost of your best time-trial run. It follows race.ghostPose ({ x, y, a, s, speed }).
export function setGhost(color, body) {
  if (!world) return;
  if (world.ghost) scene.remove(world.ghost.group);
  world.ghost = null;
  if (!color) return;
  world.ghost = buildCar(color, body, true);
  world.ghost.group.visible = false;
  scene.add(world.ghost.group);
}

// Spinning 3D car on its own small canvas (home and solo screens).
export function carPreview(canvas) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  r.setPixelRatio(Math.min(devicePixelRatio, 2));
  r.setSize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height, false);
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight('#ffffff', '#3a3550', 2.4));
  const key = new THREE.DirectionalLight('#ffffff', 2.2);
  key.position.set(60, 120, 90);
  sc.add(key);
  const cam = new THREE.PerspectiveCamera(28, (canvas.clientWidth || canvas.width) / (canvas.clientHeight || canvas.height), 1, 1000);
  cam.position.set(0, 34, 78);
  cam.lookAt(0, 11, 0);
  let car = null;
  const loop = (t) => {
    requestAnimationFrame(loop);
    if (!car || !canvas.offsetParent) return;
    car.group.rotation.y = t / 1800;
    r.render(sc, cam);
  };
  requestAnimationFrame(loop);
  return {
    set(color, body) {
      if (car) { sc.remove(car.group); disposeTree(car.group); }
      car = buildCar(color, body);
      sc.add(car.group);
    },
  };
}

function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry && !Object.values(GEO).includes(o.geometry)) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
}

export function disposeRace() {
  if (!scene) return;
  scene.traverse((o) => {
    if (o.geometry && !Object.values(GEO).includes(o.geometry)) o.geometry.dispose();
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
  });
  if (composer) composer.dispose();
  composer = null;
  scene = null;
  world = null;
}

// ------------------------------------------------------------------ effects API

const groundHeight = (race, x, y) => race.track.heights[race.track.nearest(x, y).i];

export function burst(race, x, y, hex, n = 16, speed = 200, size = 5, h) {
  if (!world) return;
  const base = h ?? groundHeight(race, x, y);
  const c = color(hex);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7);
    world.particles.push({
      x, y: base + 6, z: y, vx: Math.cos(a) * v, vy: 80 + Math.random() * speed * 0.8, vz: Math.sin(a) * v,
      life: 0.6 + Math.random() * 0.5, max: 1.1, size: size * (0.5 + Math.random()), color: c, grav: 600, spin: Math.random() * 6,
    });
  }
  trimParticles();
}

function puff(x, h, z, hex, vx, vz, size, life, rise = 30) {
  world.particles.push({ x, y: h, z, vx, vy: rise, vz, life, max: life, size, color: color(hex), grav: 0, grow: true, spin: 0 });
}

function trimParticles() {
  if (world.particles.length > MAX_PARTICLES) world.particles.splice(0, world.particles.length - MAX_PARTICLES);
}

export function explosion(race, x, y, radius) {
  if (!world) return;
  const h = groundHeight(race, x, y);
  burst(race, x, y, '#ff8a00', 34, 420, 9, h);
  burst(race, x, y, '#ffe14d', 22, 300, 7, h);
  burst(race, x, y, '#4a4a4a', 16, 200, 12, h);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.8, depthWrite: false }));
  ball.position.set(x, h + 10, y);
  scene.add(ball);
  world.fx.push({ obj: ball, life: 0.45, max: 0.45, update: (k) => { ball.scale.setScalar(radius * (1 - k * 0.7)); ball.material.opacity = k * 0.8; } });
}

export function zap(race, car) {
  if (!world) return;
  const h = carHeight(race, car);
  const pts = [];
  let y = h + 600;
  while (y > h + 10) { pts.push(new THREE.Vector3(car.x + (Math.random() - 0.5) * 40, y, car.y + (Math.random() - 0.5) * 40)); y -= 50; }
  pts.push(new THREE.Vector3(car.x, h + 10, car.y));
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#fffb8a', transparent: true }));
  scene.add(line);
  world.fx.push({ obj: line, life: 0.45, max: 0.45, update: (k) => { line.material.opacity = k; } });
  burst(race, car.x, car.y, '#fffb8a', 14, 220, 5, h);
}

export function addHazard(race, hid, x, y) {
  if (!world) return;
  const h = groundHeight(race, x, y);
  const g = new THREE.Group();
  const oil = new THREE.Mesh(new THREE.CircleGeometry(26, 14), new THREE.MeshStandardMaterial({
    color: '#0d0a16', roughness: 0.05, metalness: 0.6, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12,
  }));
  oil.rotation.x = -Math.PI / 2;
  oil.scale.set(1.1, 0.8, 1);
  g.add(oil);
  const blob = oil.clone();
  blob.scale.set(0.35, 0.35, 1);
  blob.position.set(22, 0, -10);
  g.add(blob);
  g.position.set(x, h + 0.6, y);
  scene.add(g);
  world.hazards.set(hid, g);
}

export function removeHazard(hid) {
  const g = world && world.hazards.get(hid);
  if (!g) return;
  scene.remove(g);
  world.hazards.delete(hid);
}

// ------------------------------------------------------------------ per-frame

function carHeight(race, c) {
  if (c.h != null) return c.h;
  const L = race.track.length;
  const s = c === race.myCar ? c.s : ((c.tp % L) + L) % L;
  return race.track.heightAt(s);
}

// Places a car model: on loops and corkscrews it follows the road's 3D frame, in the air it flies at z.
const _basis = new THREE.Matrix4(), _fw = new THREE.Vector3(), _up = new THREE.Vector3(), _sd = new THREE.Vector3();
function placeCar(v, tr, x, y, a, s, z) {
  const p = tr.pointAt(s);
  const o = (x - p.x) * -Math.sin(p.angle) + (y - p.y) * Math.cos(p.angle);
  const f = tr.frame(s, o);
  if (f.warped) {
    _fw.fromArray(f.fwd); _up.fromArray(f.up); _sd.fromArray(f.side);
    v.group.position.fromArray(f.p);
    v.group.quaternion.setFromRotationMatrix(_basis.makeBasis(_fw, _up, _sd));
    v.tilt.rotation.set(0, 0, 0);
    v.warped = true;
    return { h: f.p[1], up: f.up, warped: true };
  }
  const h = z != null ? z : p.h;
  v.group.position.set(x, h, y);
  v.group.rotation.set(0, -a, 0);
  v.warped = false;
  return { h, up: [0, 1, 0], warped: false };
}

function addSkid(x, h, z, a) {
  _e.set(0, -a, 0);
  _q.setFromEuler(_e);
  _m.compose(_p.set(x, h + 0.9, z), _q, _s.set(1, 1, 1));
  world.skids.setMatrixAt(world.skidIndex, _m);
  world.skidIndex = (world.skidIndex + 1) % MAX_SKIDS;
  world.skids.instanceMatrix.needsUpdate = true;
}

export function render(race, dt, now, keys) {
  if (!scene) return;
  const th = race.map.theme, tr = race.track;

  // cars
  for (const c of race.cars.values()) {
    const v = world.cars.get(c.id);
    if (!v) continue;
    const L = tr.length;
    const s = c === race.myCar ? c.s : ((c.tp % L) + L) % L;
    const placed = placeCar(v, tr, c.x, c.y, c.a, s, c.z);
    const h = placed.h;
    c.h = h;
    c.up = placed.up;
    const speed = Math.hypot(c.vx, c.vy);
    if (!placed.warped) {
      const trackAngle = tr.pointAt(s).angle;
      const slope = c.z != null ? Math.max(-0.5, Math.min(0.5, (c.vz || 0) / Math.max(200, speed))) : tr.slopeAt(s) * Math.cos(c.a - trackAngle);
      v.tilt.rotation.z += (Math.atan(slope) - v.tilt.rotation.z) * Math.min(1, dt * 10);
      const lean = Math.max(-0.12, Math.min(0.12, (c.vr || 0) * 0.0006));
      v.tilt.rotation.x += (lean - v.tilt.rotation.x) * Math.min(1, dt * 8);
    }
    const fwd = c.vx * Math.cos(c.a) + c.vy * Math.sin(c.a);
    v.spin += fwd * dt / 5;
    const steer = c === race.myCar ? ((keys.right ? 1 : 0) - (keys.left ? 1 : 0)) * 0.4 : 0;
    for (const w of v.wheels) {
      w.mesh.rotation.y = -v.spin;
      if (w.front) w.pivot.rotation.y += (-steer - w.pivot.rotation.y) * Math.min(1, dt * 12);
    }
    v.tailMat.color.set(c === race.myCar && keys.down && fwd > 10 ? '#ff6b6b' : '#d0102c');
    v.flame.visible = c.boost > 0;
    if (v.flame.visible) v.flame.scale.set(1, 0.8 + Math.random() * 0.6, 1);
    v.shield.visible = c.shield > 0;
    if (v.shield.visible) v.shield.material.opacity = 0.18 + 0.08 * Math.sin(now / 90);

    // skid marks, boost fire, dust
    const cos = Math.cos(c.a), sin = Math.sin(c.a);
    const grounded = c.z == null && !placed.warped;
    const near = grounded ? tr.nearest(c.x, c.y, c.hint ?? null, 30) : null;
    if (grounded && tr.surf[near.i] === 1 && speed > 90) {
      for (let k = 0; k < 3; k++) {
        puff(c.x - cos * 18 + (Math.random() - 0.5) * 30, h + 3, c.y - sin * 18 + (Math.random() - 0.5) * 30, Math.random() < 0.5 ? '#ffffff' : '#9fdcff',
          (Math.random() - 0.5) * 120, (Math.random() - 0.5) * 120, 7, 0.5, 60 + Math.random() * 90);
      }
    }
    if (grounded && (Math.abs(c.vr || 0) > 100 || (c.spin > 0 && speed > 60)) && Math.random() < 0.9) {
      [-10, 10].forEach((side) => addSkid(c.x - cos * 13 - sin * side, h, c.y - sin * 13 + cos * side, c.a));
    }
    if (c.boost > 0) {
      for (let k = 0; k < 2; k++) {
        puff(c.x - cos * 34, h + 9 + Math.random() * 4, c.y - sin * 34, Math.random() < 0.5 ? '#ffb020' : '#ff5e1a',
          -cos * 160 + (Math.random() - 0.5) * 60, -sin * 160 + (Math.random() - 0.5) * 60, 6, 0.3, 20);
      }
    }
    if (grounded && c.offroad && speed > 120 && Math.random() < 0.6) {
      puff(c.x - cos * 20, h + 4, c.y - sin * 20, th.ice ? '#ffffff' : shadeHex(th.runoff, -0.15),
        (Math.random() - 0.5) * 50, (Math.random() - 0.5) * 50, 8, 0.7, 25);
    }
  }
  if (world.ghost) {
    const g = race.ghostPose, v = world.ghost;
    v.group.visible = !!g;
    if (g) {
      placeCar(v, tr, g.x, g.y, g.a, g.s, g.z);
      v.spin += g.speed * dt / 5;
      for (const w of v.wheels) w.mesh.rotation.y = -v.spin;
    }
  }
  trimParticles();

  // item boxes, bombs
  world.boxMat.emissive.setHSL((now / 2500) % 1, 1, 0.5);
  world.boxes.forEach((m, i) => {
    const b = race.boxes[i];
    m.visible = b.on;
    if (!b.on) return;
    m.rotation.set(0.5, now / 700 + i, 0.3);
    m.position.y = b.h + 22 + Math.sin(now / 260 + i) * 4;
  });
  while (world.bombs.length < race.bombs.length) {
    const g = new THREE.Group();
    const ball = new THREE.Mesh(new THREE.SphereGeometry(12, 14, 10), new THREE.MeshStandardMaterial({ color: '#1b1b24', roughness: 0.4, metalness: 0.3 }));
    const fuse = new THREE.Mesh(new THREE.SphereGeometry(4, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffd32a' }));
    fuse.position.set(6, 11, 0);
    ball.castShadow = true;
    g.add(ball, fuse);
    g.userData.fuse = fuse;
    scene.add(g);
    world.bombs.push(g);
  }
  world.bombs.forEach((g, i) => {
    const b = race.bombs[i];
    g.visible = !!b;
    if (!b) return;
    if (b.h0 == null) {
      b.h0 = groundHeight(race, b.x, b.y);
      b.h1 = groundHeight(race, b.x + b.vx * b.flight, b.y + b.vy * b.flight);
    }
    const t = Math.min(1, (now - b.t0) / 1000 / b.flight);
    g.position.set(b.x + b.vx * b.flight * t, b.h0 + (b.h1 - b.h0) * t + 12 + Math.sin(Math.PI * t) * 110, b.y + b.vy * b.flight * t);
    g.rotation.z = -t * 8;
    g.userData.fuse.material.color.set(Math.floor(now / 80) % 2 ? '#ff4040' : '#ffd32a');
  });

  // particles
  const pm = world.particleMesh;
  const n = world.particles.length;
  world.particles = world.particles.filter((p) => (p.life -= dt) > 0);
  world.particles.forEach((p, i) => {
    p.vy -= p.grav * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    const drag = Math.exp(-3 * dt);
    p.vx *= drag; p.vz *= drag;
    const k = p.life / p.max;
    const size = p.grow ? p.size * (1.6 - k) : p.size * (0.3 + k * 0.7);
    _e.set(p.spin * k, p.spin * k * 1.3, 0);
    _q.setFromEuler(_e);
    _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(size, size, size));
    pm.setMatrixAt(i, _m);
    pm.setColorAt(i, p.color);
  });
  _m.makeScale(0, 0, 0);
  for (let i = world.particles.length; i < n; i++) pm.setMatrixAt(i, _m);
  pm.instanceMatrix.needsUpdate = true;
  if (pm.instanceColor) pm.instanceColor.needsUpdate = true;

  world.fx = world.fx.filter((f) => {
    f.life -= dt;
    if (f.life <= 0) { scene.remove(f.obj); f.obj.geometry.dispose(); f.obj.material.dispose(); return false; }
    f.update(f.life / f.max);
    return true;
  });

  if (world.waterTex) world.waterTex.offset.y = (now / 900) % 1;
  if (th.ash && Math.random() < 0.7) { // falling ash around the camera
    const tgt = race.myCar || race.leader();
    if (tgt) puff(tgt.x + (Math.random() - 0.5) * 900, (tgt.h || 0) + 200 + Math.random() * 150, tgt.y + (Math.random() - 0.5) * 900,
      Math.random() < 0.8 ? '#5a5050' : '#ff8a3a', (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, 3, 3, -60);
  }

  updateCamera(race, dt);
  if (composer) composer.render();
  else renderer.render(scene, camera);
}

function updateCamera(race, dt) {
  const target = (race.myCar && !race.spectator) ? race.myCar : race.leader();
  if (!target) return;
  const h = target.h ?? 0;
  const speed = Math.hypot(target.vx, target.vy);
  const velYaw = Math.atan2(target.vy, target.vx);
  const fwd = target.vx * Math.cos(target.a) + target.vy * Math.sin(target.a);
  let wantYaw = target.a;
  if (target.spin > 0) wantYaw = speed > 40 ? velYaw : view.yaw;
  else if (fwd < -20) wantYaw = target.a; // reversing: keep looking forward
  if (!view.init) { view.yaw = wantYaw; view.h = h; view.init = true; }
  view.yaw += Math.atan2(Math.sin(wantYaw - view.yaw), Math.cos(wantYaw - view.yaw)) * (1 - Math.exp(-6 * dt));
  view.h += (h - view.h) * (1 - Math.exp(-8 * dt));
  const shake = race.shake || 0;
  const jx = (Math.random() - 0.5) * shake, jy = (Math.random() - 0.5) * shake;

  if (view.mode === 'top') {
    camera.up.set(Math.cos(view.yaw), 0, Math.sin(view.yaw));
    camera.position.set(target.x, view.h + 900, target.y);
    camera.lookAt(target.x, view.h, target.y);
  } else {
    const far = view.mode === 'far';
    const dist = (far ? 150 : 92) + speed * 0.03, height = far ? 70 : 34;
    _camPos.set(target.x - Math.cos(view.yaw) * dist + jx, view.h + height + jy, target.y - Math.sin(view.yaw) * dist + jx);
    _camLook.set(target.x + Math.cos(view.yaw) * 60, view.h + (far ? 10 : 14), target.y + Math.sin(view.yaw) * 60);
    _camUp.set(0, 1, 0);
    // Near a loop or corkscrew, slide over to a camera that rides the road's own frame (and turns upside down with it).
    const tr = race.track, L = tr.length;
    const s = target === race.myCar ? target.s : ((target.tp % L) + L) % L;
    let k = 0;
    for (const sec of tr.sections) {
      if (sec.type === 'gap') continue;
      const into = tr.wrap(s - sec.s0), d = into <= sec.len ? 0 : Math.min(tr.wrap(sec.s0 - s), into - sec.len);
      k = Math.max(k, 1 - Math.min(1, d / 220));
    }
    if (k > 0) {
      const fb = tr.frame(s - dist * 0.7), fl = tr.frame(s + 45), f0 = tr.frame(s), lift = height * 1.6;
      const wp = new THREE.Vector3(fb.p[0] + fb.up[0] * lift, fb.p[1] + fb.up[1] * lift, fb.p[2] + fb.up[2] * lift);
      const wl = new THREE.Vector3(fl.p[0] + fl.up[0] * 12, fl.p[1] + fl.up[1] * 12, fl.p[2] + fl.up[2] * 12);
      const e = k * k * (3 - 2 * k);
      _camPos.lerp(wp, e); _camLook.lerp(wl, e); _camUp.lerp(_up.fromArray(f0.up), e).normalize();
    }
    if (view.up.dot(_camUp) < 0.2) view.up.copy(_camUp); // too far to ease (e.g. a respawn): snap
    else view.up.lerp(_camUp, 1 - Math.exp(-10 * dt)).normalize();
    camera.up.copy(view.up);
    camera.position.copy(_camPos);
    camera.lookAt(_camLook);
  }
  const wantFov = view.mode === 'top' ? 50 : 66 + 14 * Math.min(1, speed / 520) + (target.boost > 0 ? 8 : 0);
  view.fov += (wantFov - view.fov) * (1 - Math.exp(-4 * dt));
  camera.fov = view.fov;
  camera.updateProjectionMatrix();

  sun.position.set(target.x + 380, view.h + 900, target.y + 260);
  sun.target.position.set(target.x, view.h, target.y);
  sun.target.updateMatrixWorld();
}

export const debugInfo = () => ({ cars: world ? world.cars.size : 0, objects: scene ? scene.children.length : 0 });
