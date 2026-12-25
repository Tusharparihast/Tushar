/* GLSL for the welcome-screen cat. See scripts/build-welcome-cat.js for the
   per-vertex data (_flow, _fur, _rig) these shaders read. */

/* Poses a rest-space point: breathing, tail sway, ear twitch, head turn. */
const RIG = /* glsl */ `
  uniform float uBreath;
  uniform float uTail;
  uniform vec2 uEars;
  uniform mat3 uHead;
  const vec3 NECK = vec3(0.0, 1.46, 0.02);
  const vec3 HEAD_DROP = vec3(0.0, -0.305, 0.0);
  const vec3 TAIL_ROOT = vec3(0.3, 0.16, -0.45);

  mat3 turnZ(float a) {
    float c = cos(a), s = sin(a);
    return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0);
  }

  /* d and n are directions carried along with the point. */
  void pose(inout vec3 p, inout vec3 d, inout vec3 n, vec3 rest, vec3 rig) {
    if (rig.z > 0.0) {
      mat3 m = turnZ(uTail * rig.z * (0.35 + rig.z));
      p = m * (p - TAIL_ROOT) + TAIL_ROOT;
      d = m * d;
      n = m * n;
      return;
    }
    if (rig.y > 0.0) {
      float s = sign(rest.x);
      mat3 m = turnZ((s > 0.0 ? uEars.y : uEars.x) * rig.y);
      vec3 base = vec3(s * 0.27, 2.05, 0.09);
      p = m * (p - base) + base;
      d = m * d;
      n = m * n;
    }
    float chest = exp(-pow((rest.y - 0.74) / 0.34, 2.0)) * (1.0 - rig.x);
    p.xz *= 1.0 + uBreath * chest;
    p = mix(p, uHead * (p - NECK) + NECK + HEAD_DROP, rig.x);
    d = mix(d, uHead * d, rig.x);
    n = mix(n, uHead * n, rig.x);
  }
`;

/* Studio lighting: warm key, cool sky, two violet rims, glow from the paws. */
const LIGHTS = /* glsl */ `
  uniform float uGlow;
  const vec3 KEY_DIR = vec3(-0.4659, 0.6709, 0.5777);
  const vec3 KEY_COL = vec3(1.0, 0.955, 0.9);
  const vec3 GLOW_POS = vec3(0.0, 1.0, 0.96);
  const vec3 GLOW_COL = vec3(0.46, 0.16, 1.0);

  float wrap(float x, float w) { return clamp((x + w) / (1.0 + w), 0.0, 1.0); }

  float strandSpec(vec3 T, vec3 H, float power) {
    float c = dot(T, H);
    return pow(max(1.0 - c * c, 0.0), power * 0.5);
  }
`;

export const furVertex = /* glsl */ `
  attribute vec3 _flow;
  attribute vec4 _fur;
  attribute vec4 _rig;
  attribute float aShell;
  uniform float uTime;
  varying vec3 vRest;
  varying vec3 vShellRest;
  varying vec3 vWorld;
  varying vec3 vNormal2;
  varying vec3 vStrand;
  varying vec4 vFur;
  varying float vShell;
  varying float vFront;
  ${RIG}

  const float SCALE = 3.0;    /* POSITION_SCALE in the build script */
  const float FUR_MAX = 0.16;

  void main() {
    vec3 rest = position * SCALE;
    vec3 N = normalize(normal);
    float h = aShell;
    float len = _fur.x * FUR_MAX;

    /* locks of fur wander a little instead of lying perfectly parallel */
    vec3 side = cross(N, _flow);
    float lock = sin(rest.x * 23.0 + rest.y * 17.0) * sin(rest.y * 29.0 - rest.z * 19.0)
               + 0.5 * sin(rest.x * 61.0 - rest.z * 47.0 + rest.y * 41.0);
    float breeze = sin(uTime * 1.7 + rest.y * 3.0 + rest.x * 2.0) * 0.05;
    vec3 comb = normalize(_flow + side * (lock * 0.24 + breeze));

    /* fur stands up on the body but lies along the tail */
    float lift = _rig.z > 0.0 ? 0.46 : 0.62, lay = 0.95;
    vec3 p = rest + len * (N * h * lift + comb * h * h * lay);
    vec3 T = normalize(N * lift + comb * (2.0 * h * lay + 0.25));

    vRest = rest;
    vShellRest = p;
    vFront = N.z;
    pose(p, T, N, rest, _rig.xyz);

    vec4 world = modelMatrix * vec4(p, 1.0);
    vWorld = world.xyz;
    vNormal2 = mat3(modelMatrix) * N;
    vStrand = mat3(modelMatrix) * T;
    vFur = _fur;
    vShell = h;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const furFragment = /* glsl */ `
  uniform sampler2D uGreeting;
  uniform float uGreetingOpacity;
  uniform float uHasGreeting;
  uniform float uDensity;
  varying vec3 vRest;
  varying vec3 vShellRest;
  varying vec3 vWorld;
  varying vec3 vNormal2;
  varying vec3 vStrand;
  varying vec4 vFur;
  varying float vShell;
  varying float vFront;
  ${LIGHTS}

  const mat3 LATTICE = mat3(0.7071, 0.4082, 0.5774, -0.7071, 0.4082, 0.5774, 0.0, -0.8165, 0.5774);

  vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
  }

  void main() {
    float h = vShell;
    /* strand lattice, turned off-axis and warped so no rows line up */
    vec3 q = LATTICE * vRest * uDensity;
    q += 1.9 * sin(q.yzx * 0.17) + 0.9 * sin(q.zxy * 0.41 + 1.7) + 400.0;
    vec3 rnd = hash33(floor(q));
    float d = length(fract(q) - 0.5 - (rnd - 0.5) * 0.6);
    float tip = mix(0.5, 1.0, rnd.x * rnd.x * 0.5 + rnd.y * 0.5);
    if (h > 0.0 && (h > tip || d > mix(0.66, 0.2, h / tip))) discard;

    vec3 N = normalize(vNormal2);
    vec3 T = normalize(vStrand);
    vec3 V = normalize(cameraPosition - vWorld);
    float ao = vFur.y, shadow = vFur.z, inner = vFur.w;

    /* near-black coat with a trace of brown in some hairs */
    vec3 coat = mix(vec3(0.0085, 0.0078, 0.0105), vec3(0.02, 0.0145, 0.014), rnd.z * rnd.z);
    coat = mix(coat, vec3(0.17, 0.066, 0.075), inner * inner * (1.0 - 0.5 * h));

    /* rosy cheeks */
    vec2 cheek = (vec2(abs(vRest.x), vRest.y) - vec2(0.315, 1.66)) / vec2(0.085, 0.052);
    float blush = exp(-dot(cheek, cheek)) * step(1.5, vRest.y) * smoothstep(0.1, 0.25, vRest.z);
    coat = mix(coat, vec3(0.19, 0.036, 0.048), blush * 0.6);

    /* mouth: a soft crease under the nose that splits around the chin */
    float ax = abs(vRest.x);
    float curl = 1.604 + 15.0 * pow(ax - 0.048, 2.0);
    float mouth = smoothstep(0.013, 0.003, abs(vRest.y - curl)) * step(ax, 0.108);
    mouth = max(mouth, smoothstep(0.009, 0.002, ax) * step(1.632, vRest.y) * step(vRest.y, 1.685));
    mouth *= step(0.44, vRest.z);

    float depth = mix(0.16, 1.0, smoothstep(0.0, 0.75, h + 0.3 * smoothstep(0.25, 0.08, vFur.x)));
    float occ = ao * depth * (1.0 - 0.85 * mouth);

    vec3 col = vec3(0.0);

    /* key */
    float lit = mix(0.12, 1.0, shadow);
    float dif = wrap(dot(N, KEY_DIR), 0.35);
    vec3 H = normalize(KEY_DIR + V);
    vec3 T1 = normalize(T + N * (0.10 + 0.22 * (rnd.x - 0.5)));
    vec3 T2 = normalize(T - N * (0.16 + 0.22 * (rnd.y - 0.5)));
    float face = smoothstep(-0.15, 0.45, dot(N, KEY_DIR));
    col += KEY_COL * lit * occ * (coat * dif * 3.0
         + face * (vec3(0.085, 0.086, 0.098) * strandSpec(T1, H, 80.0)
                 + vec3(0.030, 0.025, 0.027) * strandSpec(T2, H, 16.0)));

    /* sky and floor bounce */
    float up = N.y * 0.5 + 0.5;
    col += coat * occ * mix(vec3(0.55, 0.42, 0.75), vec3(1.15, 1.2, 1.45), up) * 1.1;
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col += occ * fres * mix(vec3(0.022, 0.016, 0.04), vec3(0.065, 0.066, 0.095), up);

    /* violet rims from behind */
    vec3 rimA = normalize(vec3(0.85, 0.35, -0.55)), rimB = normalize(vec3(-0.9, 0.2, -0.6));
    float back = smoothstep(0.75, 0.1, dot(N, V));
    col += occ * back * wrap(dot(N, rimA), 0.25) * strandSpec(T, normalize(rimA + V), 8.0) * vec3(0.24, 0.13, 0.46);
    col += occ * back * wrap(dot(N, rimB), 0.25) * strandSpec(T, normalize(rimB + V), 8.0) * vec3(0.15, 0.13, 0.36);

    /* glow between the paws */
    vec3 G = GLOW_POS - vWorld;
    float gd = dot(G, G);
    G = normalize(G);
    float gl = uGlow * wrap(dot(N, G), 0.2) / (1.0 + 16.0 * gd);
    col += GLOW_COL * gl * occ * (coat * 12.0 + 0.10 * strandSpec(T, normalize(G + V), 10.0));

    /* greeting: light cast onto the belly fur */
    if (uHasGreeting > 0.5 && vFront > 0.05 && vRest.z > 0.0) {
      vec2 uv = (vShellRest.xy - vec2(0.0, 0.49)) / vec2(0.8, 0.4) + 0.5;
      if (all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) {
        float ink = texture2D(uGreeting, uv).a * uGreetingOpacity;
        col += ink * mix(0.35, 1.0, h / tip) * vec3(0.86, 0.8, 1.0) * mix(0.75, 1.0, rnd.y);
      }
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/* Eyes are plain spheres: lids, iris, pupil and reflections are all drawn here. */
export const eyeVertex = /* glsl */ `
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormal2;
  varying vec3 vViewLocal;
  void main() {
    vLocal = normalize(position);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal2 = normalize(mat3(modelMatrix) * normal);
    vViewLocal = normalize((inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const eyeFragment = /* glsl */ `
  uniform float uSide;
  uniform float uOpen;
  uniform vec2 uGaze;
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormal2;
  varying vec3 vViewLocal;
  ${LIGHTS}

  float hash(float n) { return fract(sin(n) * 43758.5453); }
  float noise(float x) {
    float i = floor(x), f = fract(x);
    return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f));
  }
  /* soft-edged rectangle seen in the cornea */
  float window(vec3 R, vec3 dir, vec2 size, float soft) {
    vec3 rx = normalize(cross(vec3(0.0, 1.0, 0.0), dir));
    vec3 ry = cross(dir, rx);
    vec2 p = abs(vec2(dot(R, rx), dot(R, ry))) - size;
    float e = length(max(p, 0.0)) + min(max(p.x, p.y), 0.0);
    return smoothstep(soft, -soft, e) * step(0.0, dot(R, dir));
  }

  void main() {
    vec3 N = normalize(vNormal2);
    vec3 V = normalize(cameraPosition - vWorld);

    /* almond opening, outer corner raised, inner corner dipping to the nose */
    vec2 e = vec2(vLocal.x * uSide, vLocal.y);
    float ca = cos(0.1), sa = sin(0.1);
    e = vec2(e.x * ca + e.y * sa, e.y * ca - e.x * sa);
    e.y += 0.16 * pow(max(-e.x - 0.25, 0.0), 1.5);
    float t = clamp(1.0 - pow(abs(e.x) / 0.86, 2.0), 0.0, 1.0);
    float upper = mix(-0.34, 0.69, uOpen) * pow(t, 0.5);
    float lower = mix(-0.36, -0.66, uOpen) * pow(t, 0.56);
    float gap = min(upper - e.y, e.y - lower);
    float aa = fwidth(gap) + 1e-4;
    float opened = smoothstep(-aa, aa, gap) * step(0.001, t) * step(0.0, vLocal.z);

    /* iris sits behind the cornea, so it shifts slightly with the view */
    vec2 iris = vLocal.xy - vViewLocal.xy * 0.14 - uGaze;
    float r = length(iris);
    float ang = atan(iris.y, iris.x);
    float fibre = noise(ang * 22.0 + 40.0) * 0.6 + noise(ang * 57.0 + r * 9.0 + 90.0) * 0.4;
    vec3 gold = mix(vec3(0.95, 0.4, 0.03), vec3(0.84, 0.42, 0.035), smoothstep(0.4, 0.74, r));
    gold = mix(gold, vec3(0.34, 0.22, 0.03), smoothstep(0.7, 0.88, r));
    gold *= mix(0.62, 1.22, fibre);
    gold *= mix(1.0, 0.12, smoothstep(0.78, 0.93, r));
    /* light pools on the side opposite the key */
    gold *= 0.72 + 0.75 * smoothstep(-0.5, 0.6, dot(normalize(vec3(iris, 0.45)), normalize(vec3(0.45, -0.65, 0.5))));
    float pupil = length((iris - vec2(0.0, 0.03)) / vec2(0.54, 0.61));
    float pw = fwidth(pupil);
    gold *= smoothstep(1.0 - pw, 1.06 + pw, pupil);
    gold += vec3(0.004, 0.003, 0.006);

    /* shade from the upper lid, dark rim all around */
    gold *= mix(0.3, 1.0, smoothstep(0.0, 0.26, upper - e.y));
    gold *= smoothstep(0.0, 0.05, gap);

    vec3 R = reflect(-V, N);
    float fres = 0.04 + 0.6 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
    vec3 wet = vec3(1.0, 0.98, 0.95) * 1.7 * window(R, normalize(vec3(-0.42, 0.62, 0.68)), vec2(0.17, 0.16), 0.13);
    wet += vec3(0.5, 0.36, 1.0) * 0.32 * window(R, normalize(vec3(0.5, -0.5, 0.75)), vec2(0.26, 0.1), 0.12);
    wet += vec3(1.0, 0.97, 1.0) * 0.7 * window(R, normalize(vec3(0.38, -0.12, 0.9)), vec2(0.03), 0.085);
    wet += vec3(0.62, 0.6, 0.8) * fres * 0.4;
    vec3 eye = gold * 0.92 + wet * smoothstep(0.0, 0.04, gap);

    /* lid skin, with a wet glint along the lower edge */
    float soft = wrap(dot(N, KEY_DIR), 0.3);
    float down = noise(vLocal.x * 90.0 + noise(vLocal.y * 14.0) * 3.0) * noise(vLocal.x * 41.0 + vLocal.y * 30.0 + 9.0);
    vec3 lid = vec3(0.009, 0.0082, 0.011) * (0.3 + 1.3 * soft);
    lid += vec3(0.034, 0.033, 0.039) * soft * down * smoothstep(0.02, 0.2, abs(gap));
    lid += vec3(0.07, 0.06, 0.09) * smoothstep(0.05, 0.0, abs(e.y - lower + 0.03)) * t * uOpen;

    gl_FragColor = vec4(mix(lid, eye, opened), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/* Damp, slightly pebbled nose leather. */
export const noseVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal2;
  varying vec3 vRest;
  void main() {
    vRest = position * 3.0;
    vec4 world = modelMatrix * vec4(vRest, 1.0);
    vWorld = world.xyz;
    vNormal2 = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const noseFragment = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal2;
  varying vec3 vRest;
  ${LIGHTS}
  void main() {
    vec3 bump = sin(vRest * 900.0) * cos(vRest.yzx * 760.0);
    vec3 N = normalize(vNormal2 + bump * 0.05);
    vec3 V = normalize(cameraPosition - vWorld);
    vec3 skin = vec3(0.30, 0.105, 0.125);
    float nostril = smoothstep(0.012, 0.005, length((vec2(abs(vRest.x), vRest.y) - vec2(0.028, 1.697)) * vec2(1.0, 1.5)));
    float under = smoothstep(1.666, 1.692, vRest.y);
    skin *= mix(0.45, 1.0, under) * (1.0 - 0.93 * nostril);
    vec3 col = skin * (KEY_COL * wrap(dot(N, KEY_DIR), 0.3) * 1.35 + vec3(0.3, 0.27, 0.4));
    vec3 H = normalize(KEY_DIR + V);
    col += (1.0 - nostril) * (0.28 * pow(max(dot(N, H), 0.0), 55.0) + 0.05 * pow(max(dot(N, H), 0.0), 9.0));
    col += (1.0 - nostril) * vec3(0.10, 0.09, 0.14) * pow(1.0 - max(dot(N, V), 0.0), 3.0);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/* Contact shadow on the floor. */
export const floorVertex = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const floorFragment = /* glsl */ `
  varying vec2 vPos;
  float blob(vec2 c, vec2 r) { vec2 d = (vPos - c) / r; return exp(-dot(d, d)); }
  void main() {
    /* plane is rotated flat: +y here points away from the camera */
    float a = 0.42 * blob(vec2(0.02, 0.0), vec2(0.62, 0.5));
    a += 0.30 * blob(vec2(-0.35, -0.42), vec2(0.17, 0.24)) + 0.30 * blob(vec2(0.35, -0.42), vec2(0.17, 0.24));
    a += 0.20 * blob(vec2(0.62, 0.42), vec2(0.36, 0.16));
    a += 0.10 * blob(vec2(0.1, -0.1), vec2(0.8, 0.7));
    a *= smoothstep(1.12, 0.6, abs(vPos.x - 0.06)) * smoothstep(1.4, 0.8, abs(vPos.y));
    gl_FragColor = vec4(vec3(0.075, 0.045, 0.14), min(a, 0.72));
    #include <colorspace_fragment>
  }
`;
