// 3D engine: renderer, first-person touch camera, picking, tweens, room lifecycle.
// three.js is loaded only when a room is opened (progressive loading).
import * as THREE from './three-lib.js';
import { buildRoom } from './models.js';
import * as sound from './sound.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

// Start sharp everywhere (phones included): the frame-rate guard in adapt() steps the resolution
// down on a device that struggles. iOS Safari under-reports CPU cores, so they are not a good signal.
export function autoQuality() {
  const coarse = matchMedia('(pointer: coarse)').matches;
  return coarse && (navigator.hardwareConcurrency || 4) <= 2 ? 'med' : 'cinema';
}
// cinema = high + screen-space ambient occlusion (soft contact shadows in corners and under objects)
const DPR_CAP = { cinema: 2.5, high: 3, med: 2, low: 1.5 };

export class Engine {
  constructor(container, { quality = 'auto' } = {}) {
    this.el = container;
    this.quality = quality === 'auto' ? autoQuality() : quality;
    const q = this.quality;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP[q] || 2));
    this.slow = 0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = q !== 'low';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false; this.shadowTick = 0;
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'gl';
    this.canvas.setAttribute('aria-label', '3D room');
    container.prepend(this.canvas);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.05, 120);
    this.camera.rotation.order = 'YXZ';
    this.yaw = 0; this.pitch = 0; this.fov = 62;
    // Screen area hidden by the app's panels (px). The view is centred in what stays visible.
    this.inset = { top: 0, bottom: 0 }; this.insetT = { top: 0, bottom: 0 }; this.insetFn = null;
    this.scene = null; this.room = null;
    this.tweens = []; this.handlers = {};
    this.selected = null; this.highlight = null;
    this.ray = new THREE.Raycaster();
    this.timer = new THREE.Timer();
    this.running = false; this.frames = 0; this.fpsT = 0; this.fps = 60;
    this.resize = this.resize.bind(this);
    this.ro = new ResizeObserver(this.resize); this.ro.observe(container);
    this.bindInput();
    this.resize();
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
  }
  attach(container) {
    if (this.el === container) return;
    this.ro.disconnect(); this.el = container; container.prepend(this.canvas); this.ro.observe(container); this.resize();
  }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
  emit(ev, data) { for (const f of this.handlers[ev] || []) try { f(data); } catch (e) { console.error(e); } }

  resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    if (this.post) { this.post.composer.setPixelRatio(this.renderer.getPixelRatio()); this.post.composer.setSize(w, h); }
    this.vw = w; this.vh = h;
    // keep a comfortable horizontal field of view on narrow phones
    this.baseFov = w / h < 0.75 ? 70 : 60;
    this.fov = clamp(this.fov || this.baseFov, 16, 80);
    this.readInset(true);
    this.updateProj();
  }
  // The app tells the engine which strips of the screen its panels cover (top bar, bottom sheet).
  setInsetSource(fn) { this.insetFn = fn; this.readInset(); }
  readInset(snap = false) {
    const r = this.insetFn?.(); if (!r) return this.insetT;
    const h = this.vh || 1, top = clamp(r.top || 0, 0, h * 0.4), bottom = clamp(r.bottom || 0, 0, h * 0.7);
    this.insetT = { top, bottom };
    if (snap) this.inset = { top, bottom };
    return this.insetT;
  }
  // Visible height (px) once the panels are drawn.
  visibleH(ins = this.insetT) { const h = this.vh || 1; return Math.max(h * 0.25, h - ins.top - ins.bottom); }
  // Projection: same zoom (pixels per degree) as a plain camera with `fov` over the whole screen,
  // but its optical centre moved to the middle of the uncovered area (an off-axis frustum).
  updateProj() {
    const cam = this.camera, w = this.vw || 1, h = this.vh || 1;
    const sh = Math.round((this.inset.bottom - this.inset.top) / 2);   // > 0: centre moves up
    this._pk = this.fov.toFixed(3) + '|' + sh;
    const tanH = Math.tan((this.fov * Math.PI) / 360);
    if (Math.abs(sh) < 1) { cam.aspect = w / h; cam.fov = this.fov; cam.clearViewOffset(); return; }
    const H = h + 2 * Math.abs(sh);
    cam.aspect = w / H;
    cam.fov = (Math.atan(tanH * H / h) * 360) / Math.PI;
    cam.setViewOffset(w, H, 0, sh > 0 ? 2 * sh : 0, w, h);
  }
  stepInset(dt) {
    const a = this.inset, b = this.insetT;
    if (a.top === b.top && a.bottom === b.bottom) return;
    const k = 1 - Math.pow(0.0005, dt);          // ~250 ms ease toward the new layout
    for (const key of ['top', 'bottom']) { a[key] += (b[key] - a[key]) * k; if (Math.abs(b[key] - a[key]) < 0.5) a[key] = b[key]; }
    this.applyCam();
  }

  // Cinema quality: render → ambient occlusion (at half resolution, denoised) → tone mapping.
  // Loaded only when used, so the other quality levels never download it.
  async setupPost() {
    if (this.post || this.postFailed || this.quality !== 'cinema') return;
    try {
      const base = 'three/addons/postprocessing/';
      const [{ EffectComposer }, { RenderPass }, { GTAOPass }, { OutputPass }] = await Promise.all(
        ['EffectComposer', 'RenderPass', 'GTAOPass', 'OutputPass'].map(n => import(base + n + '.js')));
      const r = this.renderer, size = r.getDrawingBufferSize(new THREE.Vector2());
      const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
      const composer = new EffectComposer(r, target);
      const render = new RenderPass(this.scene || new THREE.Scene(), this.camera);
      const ao = new GTAOPass(this.scene || new THREE.Scene(), this.camera, size.x, size.y);
      const setAO = ao.setSize.bind(ao); ao.setSize = (w, h) => setAO(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
      ao.updateGtaoMaterial({ radius: 0.3, distanceExponent: 1.2, thickness: 1.5, scale: 1.1, samples: 12 });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
      ao.blendIntensity = 0.85;
      composer.addPass(render); composer.addPass(ao); composer.addPass(new OutputPass());
      this.post = { composer, render, ao };
      this.resize();
    } catch (e) { console.warn('cinema effects unavailable', e); this.postFailed = true; }
  }
  dropPost() {
    if (!this.post) return;
    this.post.composer.dispose(); this.post.ao.dispose?.(); this.post = null; this.postDropped = true; this.renderer.info.autoReset = true;
  }

  async load(roomId) {
    if (this.quality === 'cinema' && !this.postDropped) await this.setupPost();
    this.unload();
    const scene = new THREE.Scene();
    this.scene = scene;
    const t0 = performance.now();
    const room = buildRoom(roomId, { THREE, scene, engine: this, quality: this.quality === 'cinema' ? 'high' : this.quality, aniso: this.renderer.capabilities.getMaxAnisotropy() });
    this.room = room;
    if (this.quality !== 'low') {
      if (!this.envTex) this.envTex = this.pmrem.fromScene(room.envScene || new THREE.Scene(), 0.04).texture;
      scene.environment = this.envTex;
      scene.environmentIntensity = room.envIntensity ?? 0.35;
    }
    this.pickables = [];
    // a thing set inside another (soap in its dish on the vanity) is reached from each of them: list every mesh once
    const listed = new Set();
    for (const o of room.objects) o.g.traverse(m => { if (m.isMesh && !listed.has(m)) { listed.add(m); m.userData.oid = m.userData.oid || o.id; this.pickables.push(m); } });
    this.floorMeshes = room.floors || [];
    // floor space taken by furniture (where the camera must not stand); flat things and big surfaces don't count
    scene.updateMatrixWorld(true);
    this.footprints = [];
    for (const o of room.objects) {
      if (o.aim || o.labelAt || o.nofoot) continue;   // nofoot: decor named later, kept out so the stand spots stay as they were
      if (o.foot) { for (const [x0, z0, x1, z1] of o.foot) this.footprints.push(new THREE.Box3(new THREE.Vector3(x0 - 0.22, 0, z0 - 0.22), new THREE.Vector3(x1 + 0.22, 2, z1 + 0.22))); continue; }   // foot: the floor it really takes (a hedge around the yard is one object)
      const bx = new THREE.Box3().setFromObject(o.g);
      if (bx.isEmpty() || bx.max.y < 0.2 || bx.min.y > 1.9) continue;
      this.footprints.push(bx.expandByVector(new THREE.Vector3(0.22, 0, 0.22)));
    }
    // every object's box and meshes as built, to find quickly what sits right above a thing (coveredTop)
    this.objBoxes = []; this.meshesOf = {};
    for (const m of this.pickables) (this.meshesOf[m.userData.oid] ||= []).push(m);
    // things with few enough triangles to raycast often; heavy ones (grass, hedges, a fence) use their box
    this.lightOf = {};
    for (const id in this.meshesOf) {
      let n = 0;
      for (const m of this.meshesOf[id]) { const g = m.geometry, t = (g.index ? g.index.count : g.attributes.position.count) / 3; n += m.isInstancedMesh ? t * m.count : t; }
      this.lightOf[id] = n <= 6000;
    }
    for (const o of room.objects) { const bx = new THREE.Box3().setFromObject(o.g); if (!bx.isEmpty()) this.objBoxes.push([o, bx]); }
    this.buildMs = Math.round(performance.now() - t0);
    this.shadowDirty = 2;
    const s = room.start;
    this.camera.position.set(...s.pos);
    this.yaw = s.yaw || 0; this.pitch = s.pitch ?? -0.14; this.fov = this.baseFov;
    this.applyCam();
    this.start();
    return room;
  }
  unload() {
    clearTimeout(this.floorTap);
    this.tweens = [];
    this.selected = null; this.highlight = null;
    if (!this.scene) return;
    this.scene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) for (const m of [].concat(o.material)) { if (m.map && !m.map.userData.shared) m.map.dispose(); m.dispose(); }
    });
    this.room?.dispose?.();
    this.scene = null; this.room = null;
  }
  stats() {
    const i = this.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures, buildMs: this.buildMs, fps: Math.round(this.fps), quality: this.quality, objects: this.room?.objects.length || 0 };
  }

  // ---------- loop ----------
  start() { if (this.running) return; this.running = true; this.timer.update(); const loop = (ts) => { if (!this.running) return; this.raf = requestAnimationFrame(loop); this.timer.update(ts); this.frame(); }; this.raf = requestAnimationFrame(loop); }
  stop() { this.running = false; cancelAnimationFrame(this.raf); }
  frame() {
    const dt = Math.min(0.05, this.timer.getDelta()), t = this.timer.getElapsed();
    this.frames++; this.frameNo = (this.frameNo || 0) + 1; this.fpsT += dt;
    if (this.fpsT > 1) { this.fps = this.frames / this.fpsT; this.frames = 0; this.fpsT = 0; this.adapt(); }
    this.updateTweens(dt);
    this.stepInset(dt);
    this.inertia(dt);
    if (this.room) { for (const o of this.room.objects) o.tick && o.tick(dt, t, o); this.room.tick && this.room.tick(dt, t); }
    if (this.highlight) this.pulse(t);
    if (!this.scene) return;
    // shadows are re-rendered only while something moves (plus a slow refresh for ambient animation)
    if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = this.tweens.length > 0 || this.shadowDirty-- > 0 || (++this.shadowTick % 8 === 0);
    // with post-processing several passes render per frame: count them all in renderer.info
    if (this.post) { const inf = this.renderer.info; inf.autoReset = false; inf.reset(); this.post.render.scene = this.post.ao.scene = this.scene; this.post.composer.render(dt); }
    else this.renderer.render(this.scene, this.camera);
    this.emit('frame', t);
  }
  adapt() {
    // performance guard: after 2 slow seconds in a row, first drop the cinema effect,
    // then lower the resolution one step at a time (3 → 2 → 1.5 → 1)
    this.slow = this.fps < 40 ? this.slow + 1 : 0;
    const pr = this.renderer.getPixelRatio();
    if (this.slow >= 2 && this.post) { this.slow = 0; this.lowered = true; this.dropPost(); return; }
    if (this.slow >= 2 && pr > 1) {
      this.slow = 0; this.lowered = true;
      this.renderer.setPixelRatio(pr > 2 ? 2 : pr > 1.5 ? 1.5 : 1); this.resize();
    }
  }

  // ---------- tweens ----------
  tween(target, props, ms = 500, done) {
    const from = {}; for (const k in props) from[k] = target[k];
    this.tweens = this.tweens.filter(tw => !(tw.target === target && Object.keys(props).some(k => k in tw.props)));
    this.tweens.push({ target, props, from, t: 0, d: ms / 1000, done });
  }
  updateTweens(dt) {
    if (!this.tweens.length) return;
    const left = [], finished = [];
    for (const tw of this.tweens) {
      tw.t += dt; const k = ease(Math.min(1, tw.t / tw.d));
      for (const p in tw.props) tw.target[p] = tw.from[p] + (tw.props[p] - tw.from[p]) * k;
      if (tw.t >= tw.d) finished.push(tw); else left.push(tw);
    }
    if (this.tweens.some(tw => tw.target.isCameraProxy)) this.applyCam();
    this.tweens = left;
    // callbacks run last: the next step of a chained animation (a wiggle's swing back, a bob's way down)
    // starts a tween of its own, which used to be dropped when the list was replaced
    for (const tw of finished) tw.done && tw.done();
  }

  // ---------- camera ----------
  applyCam() {
    this.pitch = clamp(this.pitch, -1.35, 1.35);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    if (this._pk !== this.fov.toFixed(3) + '|' + Math.round((this.inset.bottom - this.inset.top) / 2)) this.updateProj();
  }
  get camProxy() {
    const e = this;
    return this._proxy ||= { isCameraProxy: true,
      get yaw() { return e.yaw; }, set yaw(v) { e.yaw = v; }, get pitch() { return e.pitch; }, set pitch(v) { e.pitch = v; },
      get fov() { return e.fov; }, set fov(v) { e.fov = v; },
      get x() { return e.camera.position.x; }, set x(v) { e.camera.position.x = v; },
      get y() { return e.camera.position.y; }, set y(v) { e.camera.position.y = v; },
      get z() { return e.camera.position.z; }, set z(v) { e.camera.position.z = v; } };
  }
  // `from`: where the camera will be standing when the turn ends (defaults to where it is now).
  lookAtPoint(p, ms = 700, fov, from = this.camera.position) {
    const c = from, dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z;
    let yaw = Math.atan2(-dx, -dz);
    while (yaw - this.yaw > Math.PI) yaw -= Math.PI * 2;
    while (yaw - this.yaw < -Math.PI) yaw += Math.PI * 2;
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    this.tween(this.camProxy, { yaw, pitch, fov: fov || this.fov }, ms);
  }
  walkTo(x, z, ms) {
    if (!this.room) return { x, z }; // a late timer after leaving the room
    const b = this.room.bounds;
    x = clamp(x, b.minX, b.maxX); z = clamp(z, b.minZ, b.maxZ);
    const c = this.camera.position, dist = Math.hypot(x - c.x, z - c.z);
    if (dist < 0.05) return { x: c.x, z: c.z };
    ms = ms || clamp(dist * 550, 350, 2200);
    const steps = Math.max(1, Math.round(dist / 0.7));
    for (let i = 0; i < steps; i++) setTimeout(() => sound.one('step'), (i * ms) / steps);
    this.tween(this.camProxy, { x, z, y: this.room.eye || 1.6 }, ms);
    return { x, z };
  }
  objCenter(id) {
    const o = this.obj(id); if (!o) return null;
    if (o.labelAt) return o.labelAt.clone();
    const box = shownBox(o.focus || o.g);
    if (box.isEmpty()) return o.g.getWorldPosition(new THREE.Vector3());
    return box.getCenter(new THREE.Vector3());
  }
  // Deferred a moment so the panel the caller is about to fill is measured at its new size.
  focusOn(id, opts) { queueMicrotask(() => this.room && this.focusNow(id, opts)); }
  // If the panels cover an object (e.g. one tapped near the bottom), turn just enough to show it.
  ensureVisible(id, ms = 500) {
    queueMicrotask(() => {
      if (!this.room || !this.obj(id)) return;
      const ins = this.readInset(), h = this.vh || 1;
      const p = this.project(id); if (!p) return;
      const b = this.screenBox(id);
      const lo = ins.top + 12, hi = h - ins.bottom - 12;
      const top = b ? b.y0 : p.y, bot = b ? b.y1 : p.y;
      if (p.visible && top >= lo && bot <= hi) return;
      if (b && b.y1 - b.y0 > hi - lo) { if (p.y >= lo && p.y <= hi) return; }   // larger than the view: its centre is enough
      this.lookAtPoint(this.objCenter(id), ms);
    });
  }
  focusNow(id, { walk = true, ms = 800 } = {}) {
    const o = this.obj(id); if (!o) return;
    this.readInset();
    // big surfaces (floor, walls, ceiling): just look at the part in front of you
    if (o.aim) { this.lookAtPoint(o.aim(this), ms); return; }
    const box = shownBox(o.focus || o.g);
    const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length();
    const c = this.camera.position;
    const dist = Math.hypot(center.x - c.x, center.z - c.z);
    // a thing seen only from afar (a roof, from under its eave, is just the eave) sets its own viewing distance
    const want = o.dist || clamp(size * 1.6 + 0.8, 1.2, 3.2);
    // also walk when something else stands between the eyes and the thing (the rim of the sink in front of the
    // soap, seen from the shower), but only to a spot from which it really shows
    let spot = null;
    if (walk && (dist > want + 0.8 || dist < (o.dist ? want * 0.7 : 0.5))) spot = this.standSpot(id, center, want, false, box);
    else if (walk && !this.inSight(id, c, box, undefined, o.mid)) spot = this.standSpot(id, center, want, true, box);
    if (spot) {
      const to = this.walkTo(spot.x, spot.z, ms);
      // turn while walking, aiming from where the walk ends
      const from = new THREE.Vector3(to.x, this.room.eye || 1.6, to.z);
      this.lookAtPoint(center, ms, this.fovFor(size, Math.max(0.6, Math.hypot(center.x - to.x, center.z - to.z))), from);
    } else this.lookAtPoint(center, ms, this.fovFor(size, Math.max(0.6, dist)));
  }
  // Where to stand to look at an object: facing it from the open part of the room, on free floor,
  // with nothing (an appliance, a cabinet door, a wall) between the eyes and the object.
  // Can the eyes at `from` see the thing? Its middle can sit inside furniture (a drawer's box runs deep into the
  // nightstand), so the middles of its six faces are tried too.
  // mid: only the middle counts (a hanging chair whose cable alone shows round a column is not in sight)
  inSight(id, from, box, vis = this.pickables.filter(m => isVisible(m)), mid = false) {
    const c = box.getCenter(new THREE.Vector3()), h = box.getSize(new THREE.Vector3()).multiplyScalar(0.42);
    const pts = mid ? [c] : [c, ...[[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(([x, y, z]) => new THREE.Vector3(c.x + x * h.x, c.y + y * h.y, c.z + z * h.z))];
    const dir = new THREE.Vector3();
    for (const p of pts) {
      dir.subVectors(p, from); const len = dir.length(); if (len < 1e-3) return true; dir.normalize();
      this.ray.set(from, dir); this.ray.far = len;
      const hit = this.ray.intersectObjects(vis, false).find(x => !isGlass(x.object));
      this.ray.far = Infinity;
      // the middle may sit a little inside what holds it; a face point must really be in view
      if (!hit || hit.object.userData.oid === id || hit.distance > len - (p === c ? 0.12 : 0.02)) return true;
    }
    return false;
  }
  standSpot(id, center, want, strict = false, box = null) {
    const b = this.room.bounds, c = this.camera.position, eye = this.room.eye || 1.6, UP = new THREE.Vector3(0, 1, 0);
    const here = new THREE.Vector3(c.x - center.x, 0, c.z - center.z);
    if (here.lengthSq() < 0.01) here.set(0, 0, 1);
    here.normalize();
    const toMid = new THREE.Vector3((b.minX + b.maxX) / 2 - center.x, 0, (b.minZ + b.maxZ) / 2 - center.z);
    let main = toMid.lengthSq() > 0.04 ? here.clone().add(toMid.normalize().multiplyScalar(1.5)).normalize() : here.clone();
    // a thing that only shows from one side (wipers lying on a windshield) says which side: stand there first
    const o = this.obj(id);
    if (o?.front) { const f = o.front.clone().applyQuaternion(o.g.getWorldQuaternion(new THREE.Quaternion())); f.y = 0; if (f.lengthSq() > 0.01) main = f.normalize(); }
    const dirs = [main];
    for (const a of [0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6]) dirs.push(main.clone().applyAxisAngle(UP, a));
    dirs.push(here);
    const vis = this.pickables.filter(m => isVisible(m));
    const ray = this.ray, from = new THREE.Vector3(), dir = new THREE.Vector3();
    const clear = () => {
      if (box) return this.inSight(id, from, box, vis, o?.mid);
      dir.subVectors(center, from); const len = dir.length(); dir.normalize();
      ray.set(from, dir); ray.far = len;
      const hit = ray.intersectObjects(vis, false).find(h => !isGlass(h.object));
      ray.far = Infinity;
      return !hit || hit.object.userData.oid === id || hit.distance > len - 0.12;
    };
    const free = (x, z) => !this.footprints?.some(f => x > f.min.x && x < f.max.x && z > f.min.z && z < f.max.z);
    let fallback = null;
    for (const d of dirs) for (const k of [1, 0.8, 1.25, 0.62]) {
      const x = clamp(center.x + d.x * want * k, b.minX, b.maxX), z = clamp(center.z + d.z * want * k, b.minZ, b.maxZ);
      if (Math.hypot(x - center.x, z - center.z) < 0.45) continue;
      from.set(x, eye, z);
      if (!clear()) continue;
      if (free(x, z)) return { x, z };
      fallback ||= { x, z };
    }
    if (strict) return fallback;
    return fallback || { x: clamp(center.x + main.x * want, b.minX, b.maxX), z: clamp(center.z + main.z * want, b.minZ, b.maxZ) };
  }
  // Zoom that frames an object of this size in the part of the screen the panels leave visible.
  fovFor(size, dist) {
    const f0 = clamp((Math.atan2(size * 0.9, dist) * 180) / Math.PI * 1.6, 34, this.baseFov);
    const ratio = (this.vh || 1) / this.visibleH();
    return clamp((Math.atan(Math.tan((f0 * Math.PI) / 360) * ratio) * 360) / Math.PI, 34, 80);
  }
  resetZoom() { this.tween(this.camProxy, { fov: this.baseFov }, 400); }

  // Door entry animation: camera starts outside, the door swings open, camera walks in.
  enter() {
    const r = this.room, s = r.start;
    if (!s.from) return Promise.resolve();
    this.camera.position.set(...s.from);
    this.yaw = s.yaw || 0; this.pitch = s.pitch ?? -0.14; this.applyCam();
    const door = r.entryDoor && this.obj(r.entryDoor);
    return new Promise(res => {
      setTimeout(() => { if (door) this.act(door.id, 'open', true, { silent: false }); }, 250);
      setTimeout(() => { this.walkTo(s.pos[0], s.pos[2], 1500); }, 900);
      setTimeout(res, 2500);
    });
  }

  // ---------- objects ----------
  obj(id) { return this.room?.objects.find(o => o.id === id); }
  act(id, key, val, opts = {}) {
    const o = this.obj(id); if (!o) return false;
    const a = o.acts?.[key]; if (!a) return false;
    // a mission's setup puts things back where they belong without the learner's rules (no "it's closed" message)
    if (a.needs && !opts.setup && !a.needs(o, this)) { this.emit('blocked', { id, key, reason: a.needsMsg }); return false; }
    // an action on the glowing object changes its real materials, not the glow's copies
    const lit = this.highlight === o;
    if (a.type === 'toggle') {
      const nv = val === undefined ? !o.st[key] : !!val;
      if (o.st[key] === nv && !opts.force) return true;
      o.st[key] = nv;
      if (lit) this.unglow(o);
      a.apply(nv, o, this, opts); this.shadowDirty = 3;
      if (lit) this.glow(o);
      if (!opts.quiet) this.emit('act', { id, key, val: nv });
    } else {
      if (lit) this.unglow(o);
      a.apply(true, o, this, opts);
      if (lit) this.glow(o);
      if (!opts.quiet) this.emit('act', { id, key, val: undefined });
    }
    return true;
  }
  setStates(map) {
    for (const [id, st] of Object.entries(map || {})) for (const [k, v] of Object.entries(st)) {
      const o = this.obj(id); if (!o?.acts?.[k]) continue;
      if (o.acts[k].type === 'toggle') this.act(id, k, v, { quiet: true, instant: true, force: true, setup: true });
      else if (o.acts[k].reset) o.acts[k].reset(o, this);
    }
  }
  snapshot() {
    return (this.room?.objects || []).map(o => ({ id: o.id, w: o.w, st: { ...o.st } }));
  }

  // ---------- highlight ----------
  select(id) {
    if (this.highlight) this.unglow(this.highlight);
    this.highlight = id ? this.obj(id) : null;
    this.selected = id;
    if (this.highlight) this.glow(this.highlight);
  }
  // The glow works on a copy of each material (other objects may share it). The copy is dropped when the
  // glow ends, so a light or screen that an action switched on its shared material shows the change.
  glow(o) {
    o._mats = [];
    o.g.traverse(m => { if (m.isMesh && m.userData.oid === o.id && m.material.emissive) { const src = m.material, c = src.clone(); m.material = c; o._mats.push([m, src, c]); } });
  }
  unglow(o) { for (const [m, src, c] of o._mats || []) { if (m.material === c) m.material = src; c.dispose(); } o._mats = []; }
  pulse(t) {
    const k = 0.25 + 0.2 * Math.sin(t * 5);
    for (const [, , c] of this.highlight._mats || []) { c.emissive.setRGB(1, 0.78, 0.35); c.emissiveIntensity = k; }
  }
  // Screen position (px) for an object's label, plus its on-screen box.
  // Labels sit just above the object's top edge as seen now, so they stay close at any distance.
  project(id) {
    const o = this.obj(id); if (!o) return null;
    const w = this.vw || this.el.clientWidth, h = this.vh || this.el.clientHeight;
    const camDir = this._v1 ||= new THREE.Vector3(); this.camera.getWorldDirection(camDir);
    const toScreen = p => { const v = p.clone().project(this.camera); return [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h, p.clone().sub(this.camera.position)]; };
    const shown = !o || isVisible(o.g);
    if (o.labelAt || o.labelY != null) {
      // fixed label point (big surfaces, things on the ceiling)
      const p = this.objCenter(id); if (o.labelY != null && !o.labelAt) p.y = o.labelY;
      const [x, y, toP] = toScreen(p);
      const vis = shown && toP.dot(camDir) > 0 && x > -40 && x < w + 40 && y > -20 && y < h + 20;
      return { x, y, visible: vis && !this.hiddenPoint(o, p), dist: toP.length(), box: null };
    }
    const b = this.screenBox(id);
    if (!b) return { x: 0, y: 0, visible: false, dist: 99, box: null };
    // the middle of the part on screen (a stove half past the edge is labelled where it shows)
    const cx = (Math.max(b.x0, 0) + Math.min(b.x1, w)) / 2;
    const y = Math.max(b.y0, 0) - 3;
    const onScreen = shown && b.x1 > 0 && b.x0 < w && b.y1 > 0 && b.y0 < h;
    const visible = onScreen && !this.behindFace(o) && !this.hiddenObject(o);
    return { x: cx, y, visible, dist: b.dist, box: b, lid: visible && this.coveredTop(o) };
  }
  // Things that are only seen from the front (packages on a store shelf, `facing`): seen from behind
  // their front plane (from the next aisle, through the shelving) or almost edge-on (from the end of
  // the aisle, where the end of the shelving hides them) they get no label.
  behindFace(o) {
    if (!o.facing) return false;
    const n = (this._v8 ||= new THREE.Vector3()).set(0, 0, 1).applyQuaternion(o.g.getWorldQuaternion(this._q8 ||= new THREE.Quaternion()));
    const c = o.g.getWorldPosition(this._v9 ||= new THREE.Vector3());
    return c.sub(this.camera.position).normalize().dot(n) > -0.2;
  }
  // Is this thing what is drawn at this point of the view (px, as project() gives), not something in front
  // of it? For labels placed on a thing. Light things are tested on their meshes, heavy ones on their box.
  // Cached on an 8 px grid for ~12 frames.
  onThing(id, x, y) {
    if (!this._onT || this.frameNo - this._onTF >= 12) { this._onT = new Map(); this._onTF = this.frameNo; }
    const k = id + ':' + Math.round(x / 8) + ':' + Math.round(y / 8);
    if (this._onT.has(k)) return this._onT.get(k);
    const w = this.vw || 1, h = this.vh || 1, cam = this.camera.position;
    this.ray.setFromCamera((this._v2d ||= new THREE.Vector2()).set((x / w) * 2 - 1, -(y / h) * 2 + 1), this.camera);
    const R = this.ray.ray, tmp = (this._v6 ||= new THREE.Vector3());
    let t0 = Infinity;
    if (this.lightOf?.[id]) { const hit = this.ray.intersectObjects((this.meshesOf[id] || []).filter(solid), false)[0]; if (hit) t0 = hit.distance; }
    else { const ob = this.obj(id), bx = ob && (this._b6 ||= new THREE.Box3()).setFromObject(ob.focus || ob.g); if (bx && R.intersectBox(bx, tmp)) t0 = tmp.distanceTo(cam); }
    let ok = t0 < Infinity;
    if (ok) for (const [oid, bx] of this.occluders()) {
      if (oid === id || !R.intersectBox(bx, tmp) || tmp.distanceTo(cam) > t0 - 0.03) continue;
      if (this.lightOf?.[oid] ? this.solidHit(oid, cam, R.direction, t0 - 0.03) : !bx.containsPoint(cam)) { ok = false; break; }
    }
    this._onT.set(k, ok);
    return ok;
  }
  // Is the object's top right under something else (a dishwasher or a drawer under the worktop)?
  // Then its label goes on its own front: above it, the label would sit on the thing covering it.
  // Short rays up from five points of its top, against the meshes of the things whose box reaches
  // just above it; covered when most of them hit. Rechecked every ~60 frames (doors and drawers move).
  coveredTop(o) {
    if (o._lidF != null && this.frameNo - o._lidF < 60) return o._lid;
    o._lidF = o._lidF == null ? this.frameNo - 5 * (o._stag ??= Math.floor(Math.random() * 12)) : this.frameNo;
    const bx = (this._b4 ||= new THREE.Box3()).setFromObject(o.g);
    if (bx.isEmpty()) return (o._lid = false);
    const top = bx.max.y, zone = (this._b5 ||= new THREE.Box3());
    zone.min.set(bx.min.x, top - 0.04, bx.min.z); zone.max.set(bx.max.x, top + 0.14, bx.max.z);
    const meshes = [];
    for (const [q, qb] of this.objBoxes || []) if (q !== o && !q.aim && !q.labelAt && this.lightOf[q.id] && qb.intersectsBox(zone)) meshes.push(...(this.meshesOf[q.id] || []));
    if (!meshes.length) return (o._lid = false);
    const rc = this._rcLid ||= new THREE.Raycaster(), up = this._up ||= new THREE.Vector3(0, 1, 0), pt = this._v4 ||= new THREE.Vector3();
    rc.near = 0; rc.far = 0.14;
    let n = 0;
    for (const [fx, fz] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      rc.set(pt.set(bx.min.x + (bx.max.x - bx.min.x) * fx, top - 0.04, bx.min.z + (bx.max.z - bx.min.z) * fz), up);
      if (rc.intersectObjects(meshes, false).some(i => isVisible(i.object))) n++;
    }
    return (o._lid = n >= 3);
  }
  // Label visibility: is a label's object (or fixed point) hidden behind something else — a curtain,
  // a door, an appliance? Tested against the other objects' boxes, which is cheap enough for every
  // label (no triangles). Flat things (rugs, grass), boxes around the camera and boxes that contain
  // the point itself (a tub around the duck in it) don't hide anything. Rechecked every ~12 frames.
  occluders() {
    if (this._occB && this.frameNo - this._occBF < 12) return this._occB;
    this._occBF = this.frameNo;
    const cam = this.camera.position;
    this._occB = [];
    for (const o of this.room.objects) {
      if (o.aim || o.labelAt || !isVisible(o.g)) continue;
      const bx = new THREE.Box3().setFromObject(o.g);
      if (bx.isEmpty() || bx.max.y - bx.min.y < 0.25 || bx.containsPoint(cam)) continue;
      this._occB.push([o.id, bx]);
    }
    return this._occB;
  }
  blockedAt(id, q) {
    const cam = this.camera.position, d = q.clone().sub(cam), len = d.length();
    const ray = (this._ray3 ||= new THREE.Ray()), tmp = (this._v3 ||= new THREE.Vector3());
    ray.set(cam, d.normalize());
    for (const [oid, bx] of this.occluders()) {
      if (oid === id) continue;
      const inside = bx.containsPoint(q);
      if (!inside && !(ray.intersectBox(bx, tmp) && tmp.distanceTo(cam) < len - 0.12)) continue;
      // a light thing hides the point only with its real, solid surfaces: the open top of a tub, the
      // opening of a door frame or the gaps of a rack don't, a closed fridge door does
      if (this.lightOf?.[oid]) { if (this.solidHit(oid, cam, ray.direction, len - 0.05)) return true; continue; }
      if (!inside) return true;  // heavy thing in the way: its box decides
    }
    return false;
  }
  solidHit(oid, from, dir, far) {
    const rc = (this._rcOcc ||= new THREE.Raycaster());
    rc.set(from, dir); rc.near = 0; rc.far = far;
    return rc.intersectObjects(this.meshesOf[oid] || [], false).some(i => solid(i.object));
  }
  // (the first check is shifted by a few frames per thing, so the rechecks don't all land on the same frame)
  hiddenPoint(o, p) {
    if (o._occF != null && this.frameNo - o._occF < 12) return o._occ;
    o._occF = o._occF == null ? this.frameNo - (o._stag ??= Math.floor(Math.random() * 12)) : this.frameNo;
    return (o._occ = this.blockedAt(o.id, p));
  }
  hiddenObject(o) {
    if (o._occF != null && this.frameNo - o._occF < 12) return o._occ;
    o._occF = o._occF == null ? this.frameNo - (o._stag ??= Math.floor(Math.random() * 12)) : this.frameNo;
    const bx = (this._b3 ||= new THREE.Box3()).setFromObject(o.focus || o.g);
    if (bx.isEmpty()) return (o._occ = false);
    const c = bx.getCenter(new THREE.Vector3()), top = new THREE.Vector3(c.x, bx.max.y - 0.01, c.z);
    return (o._occ = this.blockedAt(o.id, c) && this.blockedAt(o.id, top));
  }
  // The object as drawn on screen (px): the box around each of its parts' own (rotated) boxes,
  // which hugs tilted things far better than one world-aligned box. Corners behind the lens are left out.
  screenBox(id) {
    const o = this.obj(id); if (!o) return null;
    const cam = this.camera, w = this.vw || 1, h = this.vh || 1;
    const v = this._v2 ||= new THREE.Vector3(), mv = this._m4 ||= new THREE.Matrix4();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0, sx = 0, sy = 0, sz = 0, m = 0;
    (o.focus || o.g).traverseVisible(ch => {
      if (!ch.isMesh) return;
      let bb;
      if (ch.isInstancedMesh) { if (!ch.boundingBox) ch.computeBoundingBox(); bb = ch.boundingBox; }
      else { if (!ch.geometry.boundingBox) ch.geometry.computeBoundingBox(); bb = ch.geometry.boundingBox; }
      if (!bb || bb.isEmpty()) return;
      mv.multiplyMatrices(cam.matrixWorldInverse, ch.matrixWorld);
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(mv);
        sx += v.x; sy += v.y; sz += v.z; m++;
        if (v.z > -0.06) continue;
        v.applyMatrix4(cam.projectionMatrix);
        const px = (v.x * 0.5 + 0.5) * w, py = (-v.y * 0.5 + 0.5) * h;
        if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; n++;
      }
    });
    if (!n) return null;
    return { x0, y0, x1, y1, dist: Math.hypot(sx / m, sy / m, sz / m) };
  }

  // ---------- input ----------
  bindInput() {
    const c = this.canvas, pts = new Map();
    let downT = 0, moved = 0, lastTap = 0, lastTapXY = [0, 0], pinch0 = 0, fov0 = 0;
    this.vel = { y: 0, p: 0 };
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture?.(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]); this.dragging = true;
      if (pts.size === 1) { downT = performance.now(); moved = 0; this.vel.y = this.vel.p = 0; }
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); fov0 = this.fov; }
      this.emit('interact');
    });
    c.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId), dx = e.clientX - prev[0], dy = e.clientY - prev[1];
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 1) {
        moved += Math.abs(dx) + Math.abs(dy);
        const k = (this.fov / 60) * 0.0042;
        this.yaw += dx * k; this.pitch += dy * k;
        this.vel.y = dx * k * 60; this.vel.p = dy * k * 60;
        this.applyCam();
      } else if (pts.size === 2) {
        moved += 20;
        const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch0 > 0) { this.fov = clamp(fov0 * (pinch0 / d), 16, 80); this.applyCam(); }
      }
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size) return;
      this.dragging = false;
      const dt = performance.now() - downT;
      if (moved < 10 && dt < 450) {
        const now = performance.now();
        const dbl = now - lastTap < 320 && Math.hypot(e.clientX - lastTapXY[0], e.clientY - lastTapXY[1]) < 40;
        lastTap = now; lastTapXY = [e.clientX, e.clientY];
        this.tap(e.clientX, e.clientY, dbl);
      }
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', e => { e.preventDefault(); this.fov = clamp(this.fov + e.deltaY * 0.03, 16, 80); this.applyCam(); }, { passive: false });
    this.keys = e => {
      if (!this.scene || /input|textarea/i.test(document.activeElement?.tagName || '')) return;
      const k = e.key, s = 0.06;
      if (k === 'ArrowLeft') this.yaw += s; else if (k === 'ArrowRight') this.yaw -= s;
      else if (k === 'ArrowUp' && !e.shiftKey) this.pitch += s; else if (k === 'ArrowDown' && !e.shiftKey) this.pitch -= s;
      else if (k === 'w' || k === 'W' || (k === 'ArrowUp' && e.shiftKey)) this.step(0.35);
      else if (k === 's' || k === 'S' || (k === 'ArrowDown' && e.shiftKey)) this.step(-0.35);
      else return;
      e.preventDefault(); this.applyCam();
    };
    window.addEventListener('keydown', this.keys);
  }
  step(d) { const c = this.camera.position; this.walkTo(c.x - Math.sin(this.yaw) * d, c.z - Math.cos(this.yaw) * d, 250); }
  inertia(dt) {
    if (Math.abs(this.vel.y) + Math.abs(this.vel.p) < 0.002) return;
    if (this.dragging) return;
    this.yaw += this.vel.y * dt * 0.35; this.pitch += this.vel.p * dt * 0.35;
    const f = Math.pow(0.02, dt); this.vel.y *= f; this.vel.p *= f; this.applyCam();
  }
  pickAt(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    const v = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(v, this.camera);
    const vis = this.pickables.filter(m => isVisible(m));
    const hits = this.ray.intersectObjects([...vis, ...this.floorMeshes], false);
    let hit = hits[0];
    if (!hit) return { id: null };
    // see-through glass (a dessert case, a jewellery counter, a fridge door): a tap on it goes to what is
    // shown right behind it, so the things inside can be named without opening anything. Only for things
    // inside the glass's own case: a drinking glass on a table stays a glass.
    if (isGlass(hit.object)) {
      const holder = this.obj(hit.object.userData.oid);
      const box = holder && new THREE.Box3().setFromObject(holder.g);
      const inside = h => { const o = this.obj(h.object.userData.oid); return !!(o && box && box.containsPoint(new THREE.Box3().setFromObject(o.g).getCenter(new THREE.Vector3()))); };
      const behind = hits.find(h => h.distance > hit.distance && h.distance < hit.distance + 1.5 && !isGlass(h.object)
        && h.object.userData.oid && h.object.userData.oid !== hit.object.userData.oid && !this.floorMeshes.includes(h.object) && inside(h));
      if (behind) hit = behind;
    }
    return { id: hit.object.userData.oid || null, floor: this.floorMeshes.includes(hit.object), point: hit.point };
  }
  tap(cx, cy, dbl) {
    if (!this.scene) return;
    clearTimeout(this.floorTap);
    const p = this.pickAt(cx, cy);
    if (dbl && p.point && (p.floor || !p.id)) { this.walkTo(p.point.x, p.point.z); this.emit('walk', p.point); return; }
    // A single tap on the floor names the floor, but only once we know it was not the first half of a
    // double tap (double tap = walk there).
    if (p.floor) { this.floorTap = setTimeout(() => this.emit('pick', { id: p.id || null }), 330); return; }
    this.emit('pick', { id: p.id });
  }

  // ---------- pictures and the 3D viewer for reviews outside rooms ----------
  static async thumbs(roomId, ids, size = 256) {
    const canvas = document.createElement('canvas');
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setPixelRatio(2); r.setSize(size, size, false);
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping;
    const st = stageRoom(r, roomId);
    await Promise.race([st.room.ready, new Promise(res => setTimeout(res, 4000))]);
    const FOV = 30;
    const cam = new THREE.PerspectiveCamera(FOV, 1, 0.01, 100);
    const out = {};
    // to measure how much of a picture is drawn: scattered little things (fridge magnets, string lights) come out
    // as a few dots that nobody can name, so those get no picture either
    const probe = document.createElement('canvas'); probe.width = probe.height = 48;
    const pg = probe.getContext('2d', { willReadFrequently: true });
    for (const id of ids) {
      const o = st.room.objects.find(x => x.id === id); if (!o) continue;
      const f = isolate(st.scene, o);
      if (!f.ok) { out[id] = null; f.restore(); continue; }
      const D = fitDistance(f, f.back, FOV, 1, 0.88);
      cam.position.copy(f.c).addScaledVector(f.back, D);
      cam.up.copy(f.up); cam.lookAt(f.c);
      cam.near = Math.max(0.005, (D - f.diag) * 0.5); cam.far = D + f.diag + 8; cam.updateProjectionMatrix();
      shoot(r, st.scene, cam, f);
      let drawn = 1;
      try {
        pg.clearRect(0, 0, 48, 48); pg.drawImage(canvas, 0, 0, 48, 48);
        const px = pg.getImageData(0, 0, 48, 48).data; let n = 0;
        for (let i = 3; i < px.length; i += 4) if (px[i] > 160) n++;
        drawn = n / 2304;
      } catch { /* cannot measure: keep the picture */ }
      out[id] = drawn < 0.025 ? null : canvas.toDataURL('image/webp', 0.85);
      f.restore();
    }
    st.dispose(); r.dispose(); r.forceContextLoss?.();
    return out;
  }

  // One thing of a room, drawn live in `host`: one finger turns it, two fingers zoom and move it,
  // the wheel / zoom() get closer. Drawn again at the screen's own resolution after every move,
  // so zooming in never turns it blurry the way an enlarged picture does.
  static async viewer(host, roomId, objId) {
    const canvas = document.createElement('canvas'); canvas.className = 'viewer-gl';
    host.append(canvas);
    let r;
    try { r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); }
    catch (e) { canvas.remove(); throw e; }
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 3));
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping;
    const st = stageRoom(r, roomId);
    await Promise.race([st.room.ready, new Promise(res => setTimeout(res, 4000))]);
    const o = st.room.objects.find(x => x.id === objId);
    const f = o && isolate(st.scene, o);
    if (!f?.box || f.box.isEmpty()) { f?.restore(); st.dispose(); r.dispose(); r.forceContextLoss?.(); canvas.remove(); return null; }
    const FOV = 30, tanV = Math.tan((FOV * Math.PI) / 360), cam = new THREE.PerspectiveCamera(FOV, 1, 0.001, 200);
    const sph = new THREE.Spherical().setFromVector3(f.back);
    const home = { theta: sph.theta, phi: clamp(sph.phi, 0.12, Math.PI - 0.12) };
    let theta = home.theta, phi = home.phi, dist = 0, fitD = 0, aspect = 0, pending = false, alive = true;
    const target = f.c.clone(), dir = new THREE.Vector3(), tmp = new THREE.Vector3();
    // the camera stays outside the thing's box, however far in one zooms
    const minDist = () => {
      let t = Infinity;
      for (const k of ['x', 'y', 'z']) if (Math.abs(dir[k]) > 1e-6) t = Math.min(t, ((dir[k] > 0 ? f.box.max[k] : f.box.min[k]) - target[k]) / dir[k]);
      return Math.max(0, t === Infinity ? 0 : t) + f.diag * 0.03;
    };
    const draw = () => {
      pending = false; if (!alive) return;
      const w = canvas.clientWidth, hh = canvas.clientHeight; if (!w || !hh) return;
      r.setSize(w, hh, false);
      if (w / hh !== aspect) {
        const first = !aspect; aspect = w / hh;
        const k = fitD ? dist / fitD : 1;
        fitD = fitDistance(f, f.back, FOV, aspect, 0.8);
        dist = first ? fitD : fitD * k;
      }
      cam.aspect = aspect;
      dir.setFromSphericalCoords(1, phi, theta);
      dist = clamp(dist, minDist(), fitD * 3);
      cam.position.copy(target).addScaledVector(dir, dist); cam.up.set(0, 1, 0); cam.lookAt(target);
      cam.near = Math.max(0.001, dist * 0.02); cam.far = dist + f.diag * 6 + 1; cam.updateProjectionMatrix();
      shoot(r, st.scene, cam, f);
    };
    const ask = () => { if (!pending && alive) { pending = true; requestAnimationFrame(draw); } };
    const right = () => tmp.set(1, 0, 0).applyQuaternion(cam.quaternion);
    const upv = () => tmp.set(0, 1, 0).applyQuaternion(cam.quaternion);
    // move what is in view by dx, dy screen pixels, without letting the thing leave the screen
    const pan = (dx, dy) => {
      const perPx = (2 * dist * tanV) / Math.max(1, canvas.clientHeight);
      target.addScaledVector(right(), -dx * perPx).addScaledVector(upv(), dy * perPx);
      f.box.clampPoint(target, target); ask();
    };
    // zoom by k, keeping the spot under (sx, sy) (screen coordinates; the centre when left out) where it is
    const zoomAt = (k, sx, sy) => {
      const rc = canvas.getBoundingClientRect();
      const mx = sx == null ? 0 : sx - (rc.left + rc.width / 2), my = sy == null ? 0 : sy - (rc.top + rc.height / 2);
      const next = clamp(dist * k, minDist(), fitD * 3);
      const g = (2 * tanV * (dist - next)) / Math.max(1, rc.height);
      target.addScaledVector(right(), mx * g).addScaledVector(upv(), -my * g);
      f.box.clampPoint(target, target);
      dist = next; ask();
    };
    const zoomBy = k => zoomAt(k);
    const reset = () => { theta = home.theta; phi = home.phi; dist = fitD; target.copy(f.c); ask(); };
    const turn = (dx, dy) => { theta -= dx * 0.009; phi = clamp(phi - dy * 0.009, 0.12, Math.PI - 0.12); ask(); };
    // touch: one finger turns; two fingers zoom into the spot between them and move it; double tap goes back.
    // mouse: drag turns, shift-drag or right-drag moves, the wheel zooms into the pointer
    const pts = new Map(); let last = null, lastTap = 0, moved = 0, panMouse = false;
    const mid = () => { const [a, b] = [...pts.values()]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1])]; };
    canvas.style.touchAction = 'none';
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      canvas.setPointerCapture?.(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 1) { moved = 0; panMouse = e.pointerType === 'mouse' && (e.shiftKey || e.button === 2); }
      if (pts.size === 2) last = mid();
    });
    canvas.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      const [px, py] = pts.get(e.pointerId), dx = e.clientX - px, dy = e.clientY - py;
      pts.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
      if (pts.size === 1) { if (panMouse) pan(dx, dy); else turn(dx, dy); }
      else if (pts.size === 2 && last) {
        const m = mid();
        pan(m[0] - last[0], m[1] - last[1]);
        zoomAt(last[2] / Math.max(10, m[2]), m[0], m[1]);
        last = m;
      }
    });
    const up = e => {
      if (!pts.delete(e.pointerId)) return;
      if (pts.size === 0 && moved < 8) { const now = performance.now(); if (now - lastTap < 320) reset(); lastTap = now; }
      if (pts.size < 2) last = null;
      // the finger left on the glass carries on turning from where it is, and is no tap
      if (pts.size === 1) moved = 99;
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
    const ro = new ResizeObserver(ask); ro.observe(canvas);
    ask();
    return {
      zoom: zoomBy, reset,
      state: () => ({ dist, fitD, theta, phi, target: target.toArray(), w: canvas.width, h: canvas.height }),
      // share of the view the thing itself covers (read right after drawing, while the frame is still there)
      coverage() {
        draw(); const t = document.createElement('canvas'); t.width = t.height = 64; const g = t.getContext('2d');
        g.drawImage(canvas, 0, 0, 64, 64); const d = g.getImageData(0, 0, 64, 64).data; let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 160) n++;
        return n / 4096;
      },
      close() { if (!alive) return; alive = false; ro.disconnect(); f.restore(); st.dispose(); r.dispose(); r.forceContextLoss?.(); canvas.remove(); },
    };
  }

  destroy() { this.stop(); this.unload(); this.dropPost(); this.ro.disconnect(); window.removeEventListener('keydown', this.keys); this.renderer.dispose(); this.canvas.remove(); }
}

function isGlass(m) {
  const mt = m.material; if (!mt || Array.isArray(mt)) return false;
  return (mt.transparent && mt.opacity < 0.4) || (mt.transmission || 0) > 0.5;
}
function isVisible(m) { let p = m; while (p) { if (!p.visible) return false; p = p.parent; } return true; }
// The box of the parts of a thing that show: hidden parts (a hose's spray while it is off) are left out.
// A target that is hidden on purpose (an aiming box) keeps its own box.
function shownBox(t, box = new THREE.Box3()) {
  box.makeEmpty();
  if (isVisible(t)) { t.updateWorldMatrix(true, true); t.traverseVisible(n => { if (n.isMesh) box.expandByObject(n); }); }
  if (box.isEmpty()) box.setFromObject(t);
  return box;
}

// A room built off screen for pictures of single things: lit like the room, see-through background,
// things that can be taken put back in place, world matrices ready (nothing has been rendered yet).
function stageRoom(r, roomId) {
  const scene = new THREE.Scene();
  const room = buildRoom(roomId, { THREE, scene, engine: null, quality: 'med', thumbs: true, aniso: r.capabilities.getMaxAnisotropy() });
  const pm = new THREE.PMREMGenerator(r);
  scene.environment = pm.fromScene(room.envScene || new THREE.Scene(), 0.04).texture; scene.environmentIntensity = 0.8;
  scene.background = null;
  for (const o of room.objects) if (o.acts?.take && o.st.take) o.acts.take.apply(false, o, null, { instant: true });
  scene.updateMatrixWorld(true);
  const dispose = () => {
    scene.traverse(n => { if (n.geometry) n.geometry.dispose(); if (n.material) [].concat(n.material).forEach(m => m.dispose()); });
    pm.dispose();
  };
  return { scene, room, dispose };
}
// Hide everything but this thing (restore() puts the room back) and work out how to look at it.
// What it belongs to (the car around a hood, the stove under a burner, the bed under a pillow) stays as a faint
// gray ghost on layer 1, so a part is not shown as a loose slab nobody can place. ok is false when it would make
// no picture: a lawn, the sky or a whole wall.
const GHOST = 1;
let ghostMat = null;
function isolate(scene, o) {
  const subj = o.whole || o.g;
  let ctx = o.ctx || null;
  if (!ctx) { let p = subj.parent; while (p && p !== scene && !p.userData.isObj) p = p.parent; if (p && p !== scene) ctx = p; }
  const vis = new Map(), mats = new Map(), masks = new Map();
  scene.traverse(n => { if (n !== scene && !n.isLight) vis.set(n, n.visible); });
  scene.traverse(n => { if (n !== scene && !n.isLight) n.visible = false; });
  const showPath = g => { let p = g; while (p && p !== scene) { p.visible = true; p = p.parent; } };
  // the thing (even one hidden until something opens, like the engine under the hood), its ancestors
  // (not their other meshes) and its own parts as they normally are
  if (ctx) {
    showPath(ctx);
    ghostMat ||= new THREE.MeshBasicMaterial({ color: '#7d8794', opacity: 0.32, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
    const inSubj = new Set(); subj.traverse(n => inSubj.add(n));
    ctx.traverse(n => {
      if (inSubj.has(n)) return;
      n.visible = vis.get(n) ?? true;
      if (n.isMesh) { mats.set(n, n.material); masks.set(n, n.layers.mask); n.material = ghostMat; n.layers.set(GHOST); }
    });
  }
  showPath(subj);
  subj.traverse(n => { n.visible = vis.get(n) ?? true; });
  subj.visible = true;
  const restore = () => {
    for (const [n, v] of vis) n.visible = v;
    for (const [n, m] of mats) n.material = m;
    for (const [n, k] of masks) n.layers.mask = k;
  };
  const box = new THREE.Box3();
  subj.traverse(n => { if (n.isMesh && n.visible && isVisible(n)) box.expandByObject(n); });
  if (box.isEmpty()) box.setFromObject(subj);
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  const back = (o.front || new THREE.Vector3(0.45, 0.35, 1)).clone().normalize().applyQuaternion(o.g.getWorldQuaternion(new THREE.Quaternion()));
  const up0 = Math.abs(back.y) > 0.95 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(up0, back).normalize(), up = new THREE.Vector3().crossVectors(back, right).normalize();
  return { ok: !box.isEmpty() && Math.max(s.x, s.y, s.z) <= 7, restore, box, c, s, diag: s.length(), back, right, up, ghosts: mats.size > 0 };
}
// Draw the ghost first and the thing over it, so the ghost never hides any of the thing.
function shoot(r, scene, cam, f) {
  if (!f.ghosts) { cam.layers.set(0); r.render(scene, cam); return; }
  r.autoClear = false; r.clear();
  cam.layers.set(GHOST); r.render(scene, cam);
  r.clearDepth();
  cam.layers.set(0); r.render(scene, cam);
  r.autoClear = true;
}
// The closest camera distance (along dir from the centre) at which every corner of the box fits the frame.
function fitDistance(f, dir, fov, aspect, fill) {
  const d = dir.clone().normalize();
  const up0 = Math.abs(d.y) > 0.95 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(up0, d).normalize(), up = new THREE.Vector3().crossVectors(d, right).normalize();
  const tv = Math.tan((fov * Math.PI) / 360) * fill, th = tv * aspect, v = new THREE.Vector3();
  let D = 0;
  for (let k = 0; k < 8; k++) {
    v.set(k & 1 ? f.box.max.x : f.box.min.x, k & 2 ? f.box.max.y : f.box.min.y, k & 4 ? f.box.max.z : f.box.min.z).sub(f.c);
    D = Math.max(D, v.dot(d) + Math.max(Math.abs(v.dot(right)) / th, Math.abs(v.dot(up)) / tv));
  }
  return D;
}
// a visible, not see-through surface (glass, steam and invisible hit areas don't hide what is behind them)
function solid(m) { const mt = m.material; return isVisible(m) && !(mt && !Array.isArray(mt) && mt.transparent && mt.opacity < 0.9); }
export { THREE };
