import {
  ACESFilmicToneMapping, BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, Euler,
  Group, InstancedBufferAttribute, InstancedBufferGeometry, Matrix3, Matrix4, Mesh, MeshBasicMaterial,
  PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, SphereGeometry, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  eyeFragment, eyeVertex, floorFragment, floorVertex, furFragment, furVertex, noseFragment, noseVertex,
} from './welcomeCatShaders';

const MODEL_URL = '/models/welcome-cat.glb';
const SHELLS = 30;
const NECK = new Vector3(0, 1.46, 0.02);
/* Kitten proportions; both match scripts/build-welcome-cat.js. */
const HEAD_SCALE = 1.46;
const HEAD_DROP = -0.305;
const SHOULDER = new Vector3(0.21, 1.0, 0.13);
const EYE = { x: 0.196, y: 1.785, z: 0.372, r: 0.162 }; // matches scripts/build-welcome-cat.js

const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
/* Frame-rate independent smoothing towards a target. */
const damp = (from, to, rate, dt) => lerp(from, to, 1 - Math.exp(-rate * dt));

/* Layer heights, 1 = tips. Outermost first, so the depth test skips hidden roots. */
const shellHeights = (count) => Float32Array.from({ length: count }, (_, i) => 1 - i / (count - 1));

function furGeometry(source, shells) {
  const geometry = new InstancedBufferGeometry();
  geometry.index = source.index;
  Object.entries(source.attributes).forEach(([name, attribute]) => geometry.setAttribute(name, attribute));
  geometry.setAttribute('aShell', new InstancedBufferAttribute(shellHeights(shells), 1));
  geometry.instanceCount = shells;
  return geometry;
}

/* All whiskers in one geometry: thin tubes that taper to a point. */
function whiskerGeometry() {
  const positions = [];
  const indices = [];
  const rings = 14;
  const sides = 5;
  const add = (points, radius) => {
    const curve = new CatmullRomCurve3(points);
    const { normals, binormals } = curve.computeFrenetFrames(rings);
    const start = positions.length / 3;
    for (let r = 0; r <= rings; r++) {
      const c = curve.getPointAt(r / rings);
      const w = radius * (1 - 0.88 * (r / rings));
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const cos = Math.cos(a) * w, sin = Math.sin(a) * w;
        positions.push(
          c.x + normals[r].x * cos + binormals[r].x * sin,
          c.y + normals[r].y * cos + binormals[r].y * sin,
          c.z + normals[r].z * cos + binormals[r].z * sin,
        );
        if (r < rings) {
          const i = start + r * sides + s, j = start + r * sides + ((s + 1) % sides);
          indices.push(i, j, i + sides, j, j + sides, i + sides);
        }
      }
    }
  };
  for (const side of [-1, 1]) {
    /* [root x, root y, root z, reach, rise, droop] */
    [
      [0.084, 1.664, 0.545, 0.44, 0.08, 0.04], [0.096, 1.650, 0.540, 0.49, 0.02, 0.05],
      [0.090, 1.636, 0.548, 0.47, -0.04, 0.06], [0.100, 1.622, 0.530, 0.42, -0.10, 0.06],
    ].forEach(([x, y, z, reach, rise, droop], i) => {
      const wobble = side * 0.012 * ((i * 7) % 3 - 1);
      const at = (t) => new Vector3(
        side * (x + reach * t),
        y + (rise + wobble) * t + 0.05 * Math.sin(t * Math.PI) - droop * t * t,
        z + 0.06 * t - 0.34 * t * t,
      );
      add([at(0), at(0.33), at(0.66), at(1)], 0.0032);
    });
    [[0.15, 1.985, 0.425, 0.06, 0.13], [0.185, 1.98, 0.415, 0.11, 0.11]].forEach(([x, y, z, out, up]) => {
      const at = (t) => new Vector3(side * (x + out * t * t), y + up * t, z + 0.07 * t - 0.06 * t * t);
      add([at(0), at(0.5), at(1)], 0.0022);
    });
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(indices);
  return geometry;
}

/* The greeting is drawn to a canvas and projected onto the belly fur. */
function createGreeting() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const texture = new CanvasTexture(canvas);
  texture.anisotropy = 4;
  let current = { text: '', lang: '' };
  const draw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let size = 250;
    const font = () => `600 ${size}px 'Cormorant Garamond', 'Noto Serif Devanagari', 'Noto Serif JP', serif`;
    ctx.font = font();
    size *= Math.min(1, 820 / Math.max(1, ctx.measureText(current.text).width));
    ctx.font = font();
    ctx.fillText(current.text, 512, 205);
    ctx.font = "700 72px 'Inter', sans-serif";
    ctx.letterSpacing = '12px';
    ctx.globalAlpha = 0.9;
    ctx.fillText(current.lang.toUpperCase(), 518, 415);
    ctx.globalAlpha = 1;
    ctx.letterSpacing = '0px';
    texture.needsUpdate = true;
  };
  return {
    texture,
    set(next) {
      current = next;
      draw();
    },
    redraw: draw,
  };
}

/**
 * Builds the cat inside `container` and resolves once its first frame is on
 * screen. Rejects when WebGL or the model is unavailable, so callers can keep
 * showing the still image instead.
 */
export async function createWelcomeCat(container, { signal, reducedMotion = false } = {}) {
  const gltfPromise = new GLTFLoader().loadAsync(MODEL_URL);
  gltfPromise.catch(() => {}); // reported by the await below

  const renderer = new WebGLRenderer({
    // no MSAA: the canvas is supersampled instead (see pixelRatio)
    alpha: true, antialias: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true,
  });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  renderer.setClearColor(new Color(0, 0, 0), 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(22, 220 / 270, 1, 20);
  camera.position.set(0.06, 1.95, 7.6);
  camera.lookAt(0.06, 1.2, 0);

  const disposables = [renderer];
  const track = (item) => {
    disposables.push(item);
    return item;
  };
  let frame = 0;
  let observer;
  const pointer = { x: 0, y: 0 };
  const onPointer = (event) => {
    pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (event.clientY / window.innerHeight) * 2 - 1;
  };

  const dispose = () => {
    cancelAnimationFrame(frame);
    observer?.disconnect();
    window.removeEventListener('pointermove', onPointer);
    disposables.forEach((item) => item.dispose());
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };

  try {
    /* Without a GPU the still image beats a slideshow. Browsers do not always
       report the caveat above, so check the renderer's name as well. */
    const gl = renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    if (info && /swiftshader|llvmpipe|basic render/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) {
      throw new Error('WebGL is running without a GPU.');
    }

    const gltf = await gltfPromise;
    signal?.throwIfAborted();

    const greeting = createGreeting();
    track(greeting.texture);

    /* Shared by reference between every material. */
    const shared = {
      uTime: { value: 0 },
      uBreath: { value: 0 },
      uTail: { value: 0 },
      uEars: { value: new Vector2() },
      uHead: { value: new Matrix3() },
      uGlow: { value: 1 },
      uGreeting: { value: greeting.texture },
      uGreetingOpacity: { value: 1 },
    };
    const furMaterial = (density, hasGreeting = false) => track(new ShaderMaterial({
      vertexShader: furVertex,
      fragmentShader: furFragment,
      uniforms: { ...shared, uDensity: { value: density }, uHasGreeting: { value: hasGreeting ? 1 : 0 } },
    }));
    /* strands per unit; the head is enlarged later, so it needs finer ones */
    const plainFur = furMaterial(118);
    const headFur = furMaterial(150);
    const bellyFur = furMaterial(118, true);

    const cat = new Group();
    const headGroup = new Group();
    headGroup.matrixAutoUpdate = false;
    cat.add(headGroup);
    scene.add(cat);

    const geometryOf = (name) => {
      const mesh = gltf.scene.getObjectByName(name);
      if (!mesh) throw new Error(`welcome-cat.glb has no "${name}" mesh`);
      return track(mesh.geometry);
    };
    const furParts = [];
    const furMesh = (name, material = plainFur) => {
      const mesh = new Mesh(track(furGeometry(geometryOf(name), SHELLS)), material);
      mesh.frustumCulled = false;
      furParts.push(mesh.geometry);
      return mesh;
    };

    cat.add(furMesh('torso', bellyFur), furMesh('head', headFur), furMesh('tail'));

    /* Each arm hangs from its own shoulder pivot so the namaste can open. */
    const arms = [['armLeft', -1], ['armRight', 1]].map(([name, side]) => {
      const pivot = new Group();
      pivot.position.set(SHOULDER.x * side, SHOULDER.y, SHOULDER.z);
      const mesh = furMesh(name);
      mesh.position.copy(pivot.position).negate();
      pivot.add(mesh);
      cat.add(pivot);
      return { pivot, side };
    });

    headGroup.add(new Mesh(geometryOf('nose'), track(new ShaderMaterial({
      vertexShader: noseVertex, fragmentShader: noseFragment, uniforms: { uGlow: shared.uGlow },
    }))));

    const eyeGeometry = track(new SphereGeometry(EYE.r, 48, 32));
    const uOpen = { value: 1 };
    const uGaze = { value: new Vector2() };
    for (const side of [-1, 1]) {
      const eye = new Mesh(eyeGeometry, track(new ShaderMaterial({
        vertexShader: eyeVertex,
        fragmentShader: eyeFragment,
        uniforms: { uSide: { value: side }, uOpen, uGaze, uGlow: shared.uGlow },
      })));
      eye.position.set(EYE.x * side, EYE.y, EYE.z);
      eye.rotation.y = side * 0.2;
      headGroup.add(eye);
    }

    headGroup.add(new Mesh(
      track(whiskerGeometry()),
      track(new MeshBasicMaterial({ color: 0xd9d4ea, transparent: true, opacity: 0.85 })),
    ));

    const floor = new Mesh(track(new PlaneGeometry(3.4, 3.4)), track(new ShaderMaterial({
      vertexShader: floorVertex, fragmentShader: floorFragment, transparent: true, depthWrite: false,
    })));
    floor.rotation.x = -Math.PI / 2;
    floor.renderOrder = -1;
    cat.add(floor);

    /* ── animation state ── */
    const look = { x: 0, y: 0 };
    let greetingTarget = 1;
    let retract = 0;
    let retracting = false;
    const headTurn = new Matrix4();
    const headScale = new Vector3(HEAD_SCALE, HEAD_SCALE, HEAD_SCALE);
    const euler = new Euler();

    const animate = (time, dt) => {
      const t = reducedMotion ? 0 : time;
      shared.uTime.value = t;
      shared.uBreath.value = 0.018 * Math.sin(t * 1.96);
      shared.uTail.value = 0.1 * Math.sin(t * 2.4) + 0.05 * Math.sin(t * 1.3);
      shared.uGlow.value = (1 + 0.18 * Math.sin(t * 2.2)) * (1 - retract);

      /* right ear flicks now and then */
      const flick = (t % 3.1) - 1.6;
      const twitch = flick > 0 && flick < 0.36 ? Math.sin((flick / 0.36) * Math.PI * 2) * 0.16 : 0;
      shared.uEars.value.set(0.02 * Math.sin(t * 1.1), twitch);

      /* slow turn to show the volume, plus a small bow with the namaste */
      const bow = ease(0.5 - 0.5 * Math.cos(t * 1.96));
      cat.rotation.y = -0.2 + 0.36 * ease(0.5 - 0.5 * Math.cos(t * 0.72));
      cat.rotation.x = 0.03 * bow;

      look.x = damp(look.x, reducedMotion ? 0 : pointer.x, 5, dt);
      look.y = damp(look.y, reducedMotion ? 0 : pointer.y, 5, dt);
      euler.set(0.03 + 0.1 * bow + look.y * 0.14, -cat.rotation.y * 0.45 + look.x * 0.32, 0.03 * Math.sin(t * 0.9), 'YXZ');
      headTurn.makeRotationFromEuler(euler);
      headTurn.scale(headScale);
      shared.uHead.value.setFromMatrix4(headTurn);
      headGroup.matrix.makeTranslation(NECK.x, NECK.y + HEAD_DROP, NECK.z)
        .multiply(headTurn)
        .multiply(new Matrix4().makeTranslation(-NECK.x, -NECK.y, -NECK.z));
      uGaze.value.set(look.x * 0.14, -look.y * 0.1 + 0.05 * bow);

      const blink = (t + 1.4) % 2.9;
      uOpen.value = blink < 0.2 && t > 0 ? Math.abs(blink / 0.1 - 1) : 1;

      if (retracting) retract = Math.min(1, retract + dt / 0.3);
      const open = ease(retract);
      const press = 0.012 * Math.sin(t * 1.96);
      arms.forEach(({ pivot, side }) => {
        pivot.rotation.set(open * 0.85 - press, side * open * 0.5, side * open * 0.25);
        pivot.position.y = SHOULDER.y + press * 0.4;
      });

      const greetingOpacity = shared.uGreetingOpacity;
      greetingOpacity.value += Math.sign(greetingTarget - greetingOpacity.value)
        * Math.min(Math.abs(greetingTarget - greetingOpacity.value), dt / 0.2);
    };

    /* Always supersample: strands are thinner than a CSS pixel. */
    let pixelRatio = 2;
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = container;
      if (!w || !h) return;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    observer = new ResizeObserver(resize);
    observer.observe(container);
    window.addEventListener('pointermove', onPointer, { passive: true });

    animate(0, 0);
    await renderer.compileAsync(scene, camera);
    signal?.throwIfAborted();
    renderer.render(scene, camera);
    container.append(renderer.domElement);

    /* Projected text needs the web fonts that the splash screen pulls in. */
    document.fonts?.ready.then(() => greeting.redraw());

    let start = null;
    let last = null;
    let slow = 0;
    const loop = (now) => {
      frame = requestAnimationFrame(loop);
      start ??= now;
      const dt = Math.min(0.05, (now - (last ?? now)) / 1000);
      /* Struggling GPU: halve the fur layers once, then drop the supersampling. */
      if (last !== null && now - start > 250) slow = now - last > 30 ? slow + 1 : Math.max(0, slow - 1);
      last = now;
      if (slow > 8 && pixelRatio > 1) {
        slow = 0;
        const shells = furParts[0].instanceCount;
        if (shells === SHELLS) {
          furParts.forEach((geometry) => {
            const half = SHELLS / 2;
            geometry.attributes.aShell.array.set(shellHeights(half));
            geometry.attributes.aShell.needsUpdate = true;
            geometry.instanceCount = half;
          });
        } else {
          pixelRatio = 1;
          resize();
        }
      }
      animate((now - start) / 1000, dt);
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(loop);

    return {
      setGreeting: (next) => greeting.set(next),
      setGreetingVisible: (visible) => { greetingTarget = visible ? 1 : 0; },
      openPaws: () => { retracting = true; },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
