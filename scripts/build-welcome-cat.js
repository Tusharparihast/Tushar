/**
 * Sculpts the welcome-screen cat and writes public/models/welcome-cat.glb.
 *
 *   npm run build:cat
 *
 * The cat is described as a signed distance field (soft-blended ellipsoids and
 * cones), so muscles, cheeks and ears flow into each other instead of looking
 * like stacked primitives. The field is meshed with surface nets and everything
 * the fur shader needs is baked per vertex:
 *
 *   _FLOW    direction the fur is combed in
 *   _FUR     fur length, ambient occlusion, key-light shadow, inner-ear mask
 *   _RIG     head weight, ear weight, tail position (0 base .. 1 tip)
 *
 * Only re-run this when the shape changes; the .glb is committed. When it does,
 * also re-capture public/models/welcome-cat.webp: it is the scene's very first
 * frame (transparent, 750x920, before any greeting) and is shown while the live
 * scene loads.
 */
import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../public/models/welcome-cat.glb');

/* Positions are stored as normalized int16 and multiplied by this on load. */
const POSITION_SCALE = 3;
/* Longest fur, in model units. Must match FUR_MAX in welcomeCatShaders.js. */
const FUR_MAX = 0.16;
/* Direction towards the key light. Must match KEY_DIR in welcomeCatShaders.js. */
const KEY_DIR = norm([-0.5, 0.72, 0.62]);
/* The head is sculpted at natural size, then enlarged around the neck and sunk
   into the shoulders for kitten proportions. Must match welcomeCatScene.js. */
const NECK = [0, 1.46, 0.02];
const HEAD_SCALE = 1.46;
const HEAD_DROP = -0.305;

/* ───────────────────────── maths ───────────────────────── */

function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a, b, k) => -smin(-a, -b, k);

function ellipsoid(x, y, z, cx, cy, cz, rx, ry, rz) {
  const px = x - cx, py = y - cy, pz = z - cz;
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}
const sphere = (x, y, z, cx, cy, cz, r) => Math.hypot(x - cx, y - cy, z - cz) - r;

/* Capsule whose radius changes from r1 (at a) to r2 (at b). */
function taper(x, y, z, a, b, r1, r2) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const px = x - a[0], py = y - a[1], pz = z - a[2];
  const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz));
  return Math.hypot(px - bx * t, py - by * t, pz - bz * t) - mix(r1, r2, t);
}

/* ───────────────────────── anatomy ─────────────────────────
   Y is up, the cat faces +Z, the floor is y = 0. Every part is mirrored in X. */

const EYE = { x: 0.196, y: 1.785, z: 0.372, r: 0.162 };
const NOSE = [0, 1.7, 0.578];

function earField(ax, y, z) {
  /* local ear space: tilted outwards and slightly forwards */
  const ox = ax - 0.285, oy = y - 2.035, oz = z - 0.09;
  const c = Math.cos(0.4), s = Math.sin(0.4);
  const u = ox * c - oy * s;
  const v = ox * s + oy * c;
  const w = oz + v * 0.06;
  const H = 0.31;
  const t = clamp(v / H);
  /* rounded triangle silhouette: straight inner edge, bowed outer edge */
  const half = (mix(0.165, 0.062, Math.pow(t, 1.15)) + 0.02 * Math.sin(t * Math.PI)) * Math.sqrt(clamp((1.02 - t) / 0.24));
  const shell = (ww, h2, d) => {
    const qx = u / h2, qz = ww / d;
    const r = Math.hypot(qx, qz);
    return Math.max((r - 1) * Math.min(h2, d) * 0.85, v - H, -v - 0.12);
  };
  const outer = shell(w, half, half * 0.5 + 0.012);
  const inner = shell(w - 0.062, half * 0.8, half * 0.52 + 0.004);
  return { outer: smax(outer, -Math.max(inner, 0.02 - v), 0.02), inner, t: v / H };
}

function headField(x, y, z) {
  const ax = Math.abs(x);
  let d = ellipsoid(ax, y, z, 0, 1.822, 0.1, 0.448, 0.4, 0.395);
  d = smin(d, ellipsoid(ax, y, z, 0.182, 1.7, 0.2, 0.232, 0.205, 0.23), 0.14);
  d = smin(d, ellipsoid(ax, y, z, 0.165, 1.96, 0.34, 0.13, 0.08, 0.1), 0.14);
  /* eye bulge */
  d = smin(d, sphere(ax, y, z, EYE.x, EYE.y, EYE.z, EYE.r - 0.016), 0.05);
  /* bridge, muzzle, whisker pads, chin */
  d = smin(d, taper(ax, y, z, [0, 1.88, 0.4], [0, 1.712, 0.522], 0.08, 0.042), 0.08);
  d = smin(d, ellipsoid(ax, y, z, 0, 1.648, 0.42, 0.14, 0.1, 0.12), 0.09);
  d = smin(d, ellipsoid(ax, y, z, 0.056, 1.64, 0.508, 0.07, 0.056, 0.064), 0.03);
  d = smin(d, ellipsoid(ax, y, z, 0, 1.568, 0.462, 0.058, 0.042, 0.06), 0.05);
  d = smin(d, earField(ax, y, z).outer, 0.05);
  return d;
}

function torsoField(x, y, z) {
  const ax = Math.abs(x);
  let d = ellipsoid(ax, y, z, 0, 0.42, -0.1, 0.46, 0.41, 0.46);
  d = smin(d, ellipsoid(ax, y, z, 0, 0.4, 0.12, 0.35, 0.36, 0.33), 0.12);
  d = smin(d, taper(ax, y, z, [0, 0.52, 0.02], [0, 1.0, 0.05], 0.38, 0.29), 0.22);
  d = smin(d, taper(ax, y, z, [0, 1.0, 0.02], [0, 1.52, 0.02], 0.27, 0.25), 0.14);
  /* thighs, hind feet, toes */
  d = smin(d, ellipsoid(ax, y, z, 0.36, 0.33, 0.13, 0.205, 0.3, 0.33), 0.1);
  d = smin(d, taper(ax, y, z, [0.35, 0.11, 0.22], [0.335, 0.1, 0.53], 0.112, 0.11), 0.1);
  for (const [tx, tz] of [[0.244, 0.606], [0.304, 0.65], [0.37, 0.648], [0.43, 0.6]]) {
    d = smin(d, ellipsoid(ax, y, z, tx, 0.084, tz, 0.042, 0.066, 0.062), 0.03);
  }
  return Math.max(d, 0.012 - y);
}

const bodyField = (x, y, z) => {
  const t = torsoField(x, y, z);
  return y < 1.05 ? t : smin(t, headField(x, y, z), 0.09);
};

/* One front leg folded into the namaste; side = +1 / -1. */
const SHOULDER = [0.21, 1.0, 0.13];
const ELBOW = [0.335, 0.745, 0.36];
const WRIST = [0.09, 0.93, 0.61];
function armField(side) {
  return (x, y, z) => {
    const ax = x * side;
    let d = taper(ax, y, z, SHOULDER, ELBOW, 0.14, 0.104);
    d = smin(d, taper(ax, y, z, ELBOW, WRIST, 0.104, 0.08), 0.06);
    d = smin(d, ellipsoid(ax, y, z, 0.08, 1.012, 0.64, 0.078, 0.098, 0.09), 0.05);
    for (let i = 0; i < 4; i++) {
      const s = i - 1.25;
      const lift = [0, 0.022, 0.018, -0.012][i];
      d = smin(d, ellipsoid(ax, y, z, 0.073 + s * 0.031, 1.085 + lift, 0.675 - s * 0.045, 0.031, 0.048, 0.033), 0.022);
    }
    /* palms meet at the centre line */
    return smax(d, 0.004 - ax, 0.02);
  };
}

function noseField(x, y, z) {
  const ax = Math.abs(x);
  /* rounded, slightly heart-shaped wedge with two nostrils */
  let d = ellipsoid(ax, y, z, 0.018, NOSE[1] + 0.008, NOSE[2] - 0.022, 0.03, 0.021, 0.03);
  d = smin(d, ellipsoid(ax, y, z, 0, NOSE[1] - 0.01, NOSE[2] - 0.018, 0.016, 0.022, 0.026), 0.022);
  const nostril = ellipsoid(ax, y, z, 0.027, NOSE[1] - 0.003, NOSE[2] + 0.006, 0.008, 0.005, 0.014);
  return smax(d, -nostril, 0.008);
}

/* Tail centre line: leaves behind the right hip and curls up beside the cat. */
const TAIL = [
  [0.12, 0.2, -0.42], [0.5, 0.13, -0.46], [0.82, 0.24, -0.36], [0.985, 0.52, -0.26],
  [0.99, 0.84, -0.2], [0.85, 1.08, -0.17], [0.68, 1.1, -0.15],
];
function tailPoint(t) {
  const n = TAIL.length - 1;
  const f = clamp(t) * n;
  const i = Math.min(Math.floor(f), n - 1);
  const u = f - i;
  const p = (k) => TAIL[clamp(k, 0, n)];
  return [0, 1, 2].map((a) => {
    const [p0, p1, p2, p3] = [p(i - 1)[a], p(i)[a], p(i + 1)[a], p(i + 2)[a]];
    return 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u ** 3);
  });
}
const tailRadius = (t) => mix(0.095, 0.074, t) * Math.sqrt(clamp((1 - t) / 0.06));
const TAIL_SAMPLES = Array.from({ length: 25 }, (_, i) => [...tailPoint(i / 24), mix(0.13, 0.1, i / 24)]);
function tailField(x, y, z) {
  if (x < 0.1) return 0.3;
  let d = 1e9;
  for (const [a, b, c, r] of TAIL_SAMPLES) d = Math.min(d, Math.hypot(x - a, y - b, z - c) - r);
  return d;
}

const armLeft = armField(-1);
const armRight = armField(1);
/* Everything that can block light. Parts that are clearly out of reach return
   the distance to their bounding sphere instead of being evaluated in full. */
const near = (field, cx, cy, cz, r) => (x, y, z) => {
  const d = Math.hypot(x - cx, y - cy, z - cz) - r;
  return d > 0.12 ? d : field(x, y, z);
};
const posedHead = (x, y, z) => HEAD_SCALE * headField(
  (x - NECK[0]) / HEAD_SCALE + NECK[0],
  (y - HEAD_DROP - NECK[1]) / HEAD_SCALE + NECK[1],
  (z - NECK[2]) / HEAD_SCALE + NECK[2],
);
/* Where a vertex ends up once the head has been enlarged. */
const posed = (p, w) => p.map((c, i) => mix(c, (c - NECK[i]) * HEAD_SCALE + NECK[i] + (i === 1 ? HEAD_DROP : 0), w));
const blockers = [
  near((x, y, z) => (y > 1.36 ? 0.3 : torsoField(x, y, z)), 0, 0.7, 0.05, 1.0),
  near(posedHead, 0, 1.78, 0.15, 0.95),
  near(armLeft, -0.22, 0.88, 0.36, 0.5),
  near(armRight, 0.22, 0.88, 0.36, 0.5),
  near(tailField, 0.6, 0.62, -0.3, 0.75),
];
const sceneField = (x, y, z) => {
  let d = y;
  for (const field of blockers) d = Math.min(d, field(x, y, z));
  return d;
};

/* ───────────────────────── fur growth ───────────────────────── */

function bodyFur(p, n) {
  const [x, y, z] = p;
  const ax = Math.abs(x);
  const headW = smooth(1.36, 1.56, y + z * 0.12);
  const ear = earField(ax, y, z);
  const earW = smooth(0.12, 0.34, ear.t) * (ear.outer < 0.03 ? 1 : 0);
  const innerEar = earW > 0 || ear.t > 0.02
    ? smooth(0.012, -0.022, ear.inner) * smooth(0.0, 0.22, ear.t) * smooth(1.0, 0.72, ear.t) * smooth(0.0, 0.45, n[2])
    : 0;

  /* torso: long bib on the chest, medium flank, short feet */
  const chest = smooth(0.1, 0.4, z) * smooth(0.55, 0.95, y);
  let torso = mix(0.085, 0.125, chest);
  torso = mix(torso, 0.05, smooth(0.35, 0.0, Math.hypot(x, (y - 0.52) * 1.2)) * smooth(0.1, 0.3, z));
  torso = mix(torso, 0.024, smooth(0.27, 0.14, y) * smooth(0.34, 0.54, z));

  /* face: velvet on the muzzle, growing towards the cheeks and crown */
  const fromNose = Math.hypot(x, y - NOSE[1], z - NOSE[2]);
  let face = mix(0.01, 0.042, smooth(0.1, 0.5, fromNose));
  face = mix(face, 0.066, smooth(0.24, 0.42, ax) * smooth(1.86, 1.68, y));
  const eyeD = Math.hypot(ax - EYE.x, y - EYE.y, z - EYE.z) - EYE.r;
  face = Math.min(face, mix(0.004, 0.06, smooth(0.0, 0.16, eyeD)));
  face = mix(face, 0.017, earW);
  face = mix(face, 0.007, innerEar);
  /* tuft sweeping out of the inner corner of the ear */
  if (ear.t > -0.1) face = mix(face, 0.08, smooth(0.12, 0.0, Math.abs(ear.t - 0.07)) * smooth(0.33, 0.24, ax) * smooth(0.2, 0.6, n[2]));

  /* the little tuft on the crown */
  const crown = smooth(0.075, 0.02, Math.hypot(x, z - 0.16)) * smooth(2.1, 2.18, y);
  face = mix(face, 0.15, crown);

  /* combing */
  const down = [x * 0.25, -1, -0.25 + 0.2 * chest];
  const away = [x * 1.25, (y - NOSE[1]) * 1.0, (z - NOSE[2]) * 1.0 - 0.12];
  const cheekDrop = smooth(1.78, 1.55, y);
  away[1] -= 0.35 * cheekDrop;
  const up = [Math.sign(x) * 0.3, 1, innerEar * 0.35];
  const a = norm(away), dn = norm(down), e = norm(up);
  let flow = [0, 1, 2].map((i) => mix(dn[i], mix(a[i], e[i], Math.max(earW, innerEar)), headW));
  if (crown > 0) flow = flow.map((f, i) => mix(f, [x * 9, 0.4, 0.35][i], crown));
  if (eyeD < 0.07 && headW > 0.5) {
    const k = smooth(0.07, 0.0, eyeD);
    const o = norm([x - Math.sign(x) * EYE.x, y - EYE.y, 0]);
    flow = flow.map((f, i) => mix(f, o[i], k));
  }
  return { length: mix(torso, face, headW), flow, inner: innerEar, rig: [headW, smooth(0.05, 0.3, ear.t) * (earW > 0 ? 1 : 0), 0] };
}

const armFur = (side) => (p) => {
  const [x, y, z] = p;
  const paw = smooth(0.86, 0.98, y) * smooth(0.44, 0.55, z);
  const elbow = smooth(0.25, 0.4, z);
  const toWrist = norm([(WRIST[0] - ELBOW[0]) * side, WRIST[1] - ELBOW[1], WRIST[2] - ELBOW[2]]);
  const flow = [0, 1, 2].map((i) => mix(mix([0.1 * side, -1, 0.1][i], toWrist[i], elbow), [0, 1, 0.1][i], paw));
  return { length: mix(mix(0.075, 0.05, elbow), 0.02, paw), flow, inner: 0, rig: [0, 0, 0], x };
};

/* ───────────────────────── meshing ───────────────────────── */

/* Naive surface nets, then a few Newton steps to sit exactly on the surface. */
function surfaceNets(field, min, max, cell) {
  const n = [0, 1, 2].map((a) => Math.ceil((max[a] - min[a]) / cell) + 1);
  const [nx, ny, nz] = n;
  const at = (i, j, k) => i + nx * (j + ny * k);
  const grid = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    grid[at(i, j, k)] = field(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
  }
  const ids = new Int32Array(grid.length).fill(-1);
  const verts = [];
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1]);
  const edges = [];
  for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) edges.push([a, a | bit]);

  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v = corners.map(([a, b, c]) => grid[at(i + a, j + b, k + c)]);
    let inside = 0;
    for (const s of v) if (s < 0) inside++;
    if (inside === 0 || inside === 8) continue;
    const p = [0, 0, 0];
    let m = 0;
    for (const [a, b] of edges) {
      if (v[a] < 0 === v[b] < 0) continue;
      const t = v[a] / (v[a] - v[b]);
      for (let q = 0; q < 3; q++) p[q] += mix(corners[a][q], corners[b][q], t);
      m++;
    }
    ids[at(i, j, k)] = verts.length;
    verts.push([min[0] + (i + p[0] / m) * cell, min[1] + (j + p[1] / m) * cell, min[2] + (k + p[2] / m) * cell]);
  }

  const index = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = grid[at(i, j, k)] < 0;
    if (s !== grid[at(i + 1, j, k)] < 0) quad(ids[at(i, j - 1, k - 1)], ids[at(i, j, k - 1)], ids[at(i, j, k)], ids[at(i, j - 1, k)], !s);
    if (s !== grid[at(i, j + 1, k)] < 0) quad(ids[at(i - 1, j, k - 1)], ids[at(i - 1, j, k)], ids[at(i, j, k)], ids[at(i, j, k - 1)], !s);
    if (s !== grid[at(i, j, k + 1)] < 0) quad(ids[at(i - 1, j - 1, k)], ids[at(i, j - 1, k)], ids[at(i, j, k)], ids[at(i - 1, j, k)], !s);
  }

  const eps = cell * 0.35;
  const normals = verts.map((p) => {
    for (let step = 0; step < 4; step++) {
      const g = gradient(field, p, eps);
      const l = Math.hypot(...g) || 1;
      const d = clamp(field(...p) / l, -cell * 0.5, cell * 0.5);
      for (let q = 0; q < 3; q++) p[q] -= (d * g[q]) / l;
    }
    return norm(gradient(field, p, eps));
  });
  return { verts, normals, index };
}

function gradient(f, [x, y, z], e) {
  return [
    (f(x + e, y, z) - f(x - e, y, z)) / (2 * e),
    (f(x, y + e, z) - f(x, y - e, z)) / (2 * e),
    (f(x, y, z + e) - f(x, y, z - e)) / (2 * e),
  ];
}

/* Drops triangles that another part hides and re-packs the vertices. */
function prune({ verts, normals, index }, keep) {
  const flags = verts.map(keep);
  const map = new Map();
  const out = { verts: [], normals: [], index: [] };
  for (let i = 0; i < index.length; i += 3) {
    const tri = [index[i], index[i + 1], index[i + 2]];
    if (!tri.some((v) => flags[v])) continue;
    for (const v of tri) {
      if (!map.has(v)) {
        map.set(v, out.verts.length);
        out.verts.push(verts[v]);
        out.normals.push(normals[v]);
      }
      out.index.push(map.get(v));
    }
  }
  return out;
}

function buildTail(rings = 46, segs = 16) {
  const verts = [], normals = [], index = [], ts = [];
  let side = [0, 0, 1];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const p = tailPoint(t);
    const q = tailPoint(t + 0.004), o = tailPoint(t - 0.004);
    const dir = norm([q[0] - o[0], q[1] - o[1], q[2] - o[2]]);
    const k = dot(side, dir);
    side = norm(side.map((s, i) => s - dir[i] * k));
    const up = [dir[1] * side[2] - dir[2] * side[1], dir[2] * side[0] - dir[0] * side[2], dir[0] * side[1] - dir[1] * side[0]];
    const tip = smooth(0.94, 1, t);
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const n = [0, 1, 2].map((i) => side[i] * Math.cos(a) + up[i] * Math.sin(a));
      verts.push(p.map((c, i) => c + n[i] * tailRadius(t)));
      normals.push(norm(n.map((c, i) => c * (1 - tip * 0.95) + dir[i] * tip)));
      ts.push({ t, dir });
      if (r < rings) {
        const s1 = (s + 1) % segs, A = r * segs;
        index.push(A + s, A + segs + s1, A + segs + s, A + s, A + s1, A + segs + s1);
      }
    }
  }
  return { verts, normals, index, ts };
}

/* ───────────────────────── light baking ───────────────────────── */

const RAYS = Array.from({ length: 40 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 40;
  const r = Math.sqrt(1 - y * y), a = i * 2.39996;
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});

function march(p, d, start, end, soft) {
  let vis = 1;
  for (let t = start, i = 0; i < 22 && t < end; i++) {
    const h = sceneField(p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t);
    vis = Math.min(vis, (soft * h) / t);
    if (vis <= 0.005) return 0;
    t += clamp(h, 0.02, 0.16);
  }
  return clamp(vis);
}

function bakeLight(p, n, fur) {
  const o = p.map((c, i) => c + n[i] * (0.012 + fur * 0.55));
  let open = 0, total = 0;
  for (const r of RAYS) {
    const w = dot(r, n);
    if (w <= 0.05) continue;
    total += w;
    open += w * march(o, r, 0.03, 0.75, 9);
  }
  return { ao: total ? open / total : 1, key: march(o, KEY_DIR, 0.04, 1.6, 7) };
}

function bake(mesh, furAt) {
  const flow = [], fur = [], rig = [];
  mesh.verts.forEach((p, i) => {
    const n = mesh.normals[i];
    const f = furAt(p, n, i);
    const k = dot(f.flow, n);
    flow.push(norm(f.flow.map((c, a) => c - n[a] * k)));
    const { ao, key } = bakeLight(posed(p, f.rig[0]), n, f.length);
    fur.push([f.length / FUR_MAX, ao, key, f.inner]);
    rig.push([...f.rig, 0]);
  });
  return { ...mesh, flow, fur, rig };
}

/* ───────────────────────── GLB ───────────────────────── */

function writeGlb(parts) {
  const buffers = [], views = [], accessors = [], meshes = [], nodes = [];
  let offset = 0;
  const add = (typed, extra, target, stride) => {
    const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    const pad = (4 - (bytes.length % 4)) % 4;
    buffers.push(bytes, Buffer.alloc(pad));
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target, ...(stride && { byteStride: stride }) });
    offset += bytes.length + pad;
    accessors.push({ bufferView: views.length - 1, ...extra });
    return accessors.length - 1;
  };
  const i8 = (rows) => Int8Array.from(rows.flatMap((r) => [...r.slice(0, 3).map((c) => Math.round(clamp(c, -1, 1) * 127)), 0]));
  const u8 = (rows) => Uint8Array.from(rows.flatMap((r) => r.map((c) => Math.round(clamp(c) * 255))));
  const ARRAY = 34962, ELEMENT = 34963, BYTE = 5120, UBYTE = 5121, SHORT = 5122, USHORT = 5123;

  for (const [name, m] of Object.entries(parts)) {
    const count = m.verts.length;
    if (count > 65535) throw new Error(`${name}: ${count} vertices do not fit 16-bit indices`);
    const pos = Int16Array.from(m.verts.flatMap((v) => [...v.map((c) => Math.round((c / POSITION_SCALE) * 32767)), 0]));
    const lo = [0, 1, 2].map((a) => Math.min(...m.verts.map((v) => Math.round((v[a] / POSITION_SCALE) * 32767))));
    const hi = [0, 1, 2].map((a) => Math.max(...m.verts.map((v) => Math.round((v[a] / POSITION_SCALE) * 32767))));
    const attributes = {
      POSITION: add(pos, { componentType: SHORT, normalized: true, count, type: 'VEC3', min: lo, max: hi }, ARRAY, 8),
      NORMAL: add(i8(m.normals), { componentType: BYTE, normalized: true, count, type: 'VEC3' }, ARRAY, 4),
    };
    if (m.fur) {
      attributes._FLOW = add(i8(m.flow), { componentType: BYTE, normalized: true, count, type: 'VEC3' }, ARRAY, 4);
      attributes._FUR = add(u8(m.fur), { componentType: UBYTE, normalized: true, count, type: 'VEC4' }, ARRAY);
      attributes._RIG = add(u8(m.rig), { componentType: UBYTE, normalized: true, count, type: 'VEC4' }, ARRAY);
    }
    const indices = add(Uint16Array.from(m.index), { componentType: USHORT, count: m.index.length, type: 'SCALAR' }, ELEMENT);
    meshes.push({ name, primitives: [{ attributes, indices }] });
    nodes.push({ name, mesh: meshes.length - 1, scale: [POSITION_SCALE, POSITION_SCALE, POSITION_SCALE] });
  }

  const json = {
    asset: { version: '2.0', generator: 'scripts/build-welcome-cat.js' },
    extensionsUsed: ['KHR_mesh_quantization'],
    extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes, meshes, accessors, bufferViews: views, buffers: [{ byteLength: offset }],
  };
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(buffers);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + bin.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(bin.length, 0);
  binHead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, binHead, bin]);
}

/* ───────────────────────── build ───────────────────────── */

const arm = (side) => {
  const x = side > 0 ? [-0.03, 0.56] : [-0.56, 0.03];
  const mesh = surfaceNets(side > 0 ? armRight : armLeft, [x[0], 0.58, -0.08], [x[1], 1.24, 0.8], 0.0235);
  return bake(prune(mesh, (p) => bodyField(...p) > -0.03), armFur(side));
};

const PARTS = {
  torso: () => bake(prune(surfaceNets(bodyField, [-0.84, -0.06, -0.78], [0.84, 1.56, 0.9], 0.036), (p) => p[1] < 1.47), bodyFur),
  head: () => bake(prune(surfaceNets(bodyField, [-0.68, 1.36, -0.42], [0.68, 2.5, 0.75], 0.0225), (p) => p[1] > 1.43), bodyFur),
  armLeft: () => arm(-1),
  armRight: () => arm(1),
  tail: () => {
    const tail = buildTail();
    return bake(tail, (p, n, i) => {
      const { t, dir } = tail.ts[i];
      return { length: mix(0.07, 0.085, smooth(0, 0.6, t)), flow: dir, inner: 0, rig: [0, 0, t] };
    });
  },
  nose: () => surfaceNets(noseField, [-0.08, 1.64, 0.5], [0.08, 1.75, 0.63], 0.0065),
};

/* Each part is independent, so every one gets its own thread. */
if (!isMainThread) {
  parentPort.postMessage(PARTS[workerData]());
} else {
  const names = Object.keys(PARTS);
  const built = await Promise.all(names.map((name) => new Promise((done, fail) => {
    new Worker(new URL(import.meta.url), { workerData: name }).once('message', done).once('error', fail);
  })));
  const glb = writeGlb(Object.fromEntries(names.map((name, i) => [name, built[i]])));
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, glb);
  names.forEach((name, i) => {
    console.log(`${name.padEnd(9)} ${String(built[i].verts.length).padStart(6)} vertices ${String(built[i].index.length / 3).padStart(6)} triangles`);
  });
  console.log(`wrote ${OUT} (${(glb.length / 1024).toFixed(0)} KB)`);
}
