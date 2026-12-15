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
    this.camera.aspect = w / h;
    // keep a comfortable horizontal field of view on narrow phones
    this.baseFov = w / h < 0.75 ? 70 : 60;
    this.camera.fov = this.fov = clamp(this.fov || this.baseFov, 28, 80);
    this.camera.updateProjectionMatrix();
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
    for (const o of room.objects) o.g.traverse(m => { if (m.isMesh) { m.userData.oid = m.userData.oid || o.id; this.pickables.push(m); } });
    this.floorMeshes = room.floors || [];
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
    this.frames++; this.fpsT += dt;
    if (this.fpsT > 1) { this.fps = this.frames / this.fpsT; this.frames = 0; this.fpsT = 0; this.adapt(); }
    this.updateTweens(dt);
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
    const left = [];
    for (const tw of this.tweens) {
      tw.t += dt; const k = ease(Math.min(1, tw.t / tw.d));
      for (const p in tw.props) tw.target[p] = tw.from[p] + (tw.props[p] - tw.from[p]) * k;
      if (tw.target.isCameraProxy) this.applyCam();
      if (tw.t >= tw.d) tw.done && tw.done(); else left.push(tw);
    }
    this.tweens = left;
  }

  // ---------- camera ----------
  applyCam() {
    this.pitch = clamp(this.pitch, -1.35, 1.35);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) { this.camera.fov = this.fov; this.camera.updateProjectionMatrix(); }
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
  lookAtPoint(p, ms = 700, fov) {
    const c = this.camera.position, dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z;
    let yaw = Math.atan2(-dx, -dz);
    while (yaw - this.yaw > Math.PI) yaw -= Math.PI * 2;
    while (yaw - this.yaw < -Math.PI) yaw += Math.PI * 2;
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    this.tween(this.camProxy, { yaw, pitch, fov: fov || this.fov }, ms);
  }
  walkTo(x, z, ms) {
    const b = this.room.bounds;
    x = clamp(x, b.minX, b.maxX); z = clamp(z, b.minZ, b.maxZ);
    const c = this.camera.position, dist = Math.hypot(x - c.x, z - c.z);
    if (dist < 0.05) return;
    ms = ms || clamp(dist * 550, 350, 2200);
    const steps = Math.max(1, Math.round(dist / 0.7));
    for (let i = 0; i < steps; i++) setTimeout(() => sound.one('step'), (i * ms) / steps);
    this.tween(this.camProxy, { x, z, y: this.room.eye || 1.6 }, ms);
  }
  objCenter(id) {
    const o = this.obj(id); if (!o) return null;
    if (o.labelAt) return o.labelAt.clone();
    const box = new THREE.Box3().setFromObject(o.focus || o.g);
    if (box.isEmpty()) return o.g.getWorldPosition(new THREE.Vector3());
    return box.getCenter(new THREE.Vector3());
  }
  focusOn(id, { walk = true, ms = 800 } = {}) {
    const o = this.obj(id); if (!o) return;
    // big surfaces (floor, walls, ceiling): just look at the part in front of you
    if (o.aim) { this.lookAtPoint(o.aim(this), ms); return; }
    const box = new THREE.Box3().setFromObject(o.focus || o.g);
    const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length();
    const c = this.camera.position;
    const dist = Math.hypot(center.x - c.x, center.z - c.z);
    const want = clamp(size * 1.6 + 0.8, 1.2, 3.2);
    if (walk && (dist > want + 0.8 || dist < 0.5)) {
      const dir = new THREE.Vector3(c.x - center.x, 0, c.z - center.z);
      if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
      dir.normalize().multiplyScalar(want);
      this.walkTo(center.x + dir.x, center.z + dir.z, ms);
      setTimeout(() => this.lookAtPoint(center, 500, this.fovFor(size, want)), ms * 0.6);
    } else this.lookAtPoint(center, ms, this.fovFor(size, Math.max(0.6, dist)));
  }
  fovFor(size, dist) { return clamp((Math.atan2(size * 0.9, dist) * 180) / Math.PI * 1.6, 34, this.baseFov); }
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
    if (a.needs && !a.needs(o, this)) { this.emit('blocked', { id, key, reason: a.needsMsg }); return false; }
    if (a.type === 'toggle') {
      const nv = val === undefined ? !o.st[key] : !!val;
      if (o.st[key] === nv && !opts.force) return true;
      o.st[key] = nv;
      a.apply(nv, o, this, opts); this.shadowDirty = 3;
      if (!opts.quiet) this.emit('act', { id, key, val: nv });
    } else {
      a.apply(true, o, this, opts);
      if (!opts.quiet) this.emit('act', { id, key, val: undefined });
    }
    return true;
  }
  setStates(map) {
    for (const [id, st] of Object.entries(map || {})) for (const [k, v] of Object.entries(st)) {
      const o = this.obj(id); if (!o?.acts?.[k]) continue;
      if (o.acts[k].type === 'toggle') this.act(id, k, v, { quiet: true, instant: true, force: true });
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
    if (this.highlight) {
      this.highlight._mats = [];
      this.highlight.g.traverse(m => { if (m.isMesh && m.userData.oid === id && m.material.emissive) { if (!m.userData.ownMat) { m.material = m.material.clone(); m.userData.ownMat = true; } this.highlight._mats.push([m.material, m.material.emissive.clone(), m.material.emissiveIntensity]); } });
    }
  }
  unglow(o) { for (const [m, c, i] of o._mats || []) { m.emissive.copy(c); m.emissiveIntensity = i; } o._mats = []; }
  pulse(t) {
    const k = 0.25 + 0.2 * Math.sin(t * 5);
    for (const [m] of this.highlight._mats || []) { m.emissive.setRGB(1, 0.78, 0.35); m.emissiveIntensity = k; }
  }
  project(id) {
    const p = this.objCenter(id); if (!p) return null;
    const o = this.obj(id);
    if (o?.labelAt) { /* fixed label point */ } else if (o?.labelY != null) p.y = o.labelY; else { const box = new THREE.Box3().setFromObject(o.focus || o.g); p.y = box.max.y + 0.08; }
    const v = p.clone().project(this.camera);
    const w = this.el.clientWidth, h = this.el.clientHeight;
    const camDir = new THREE.Vector3(); this.camera.getWorldDirection(camDir);
    const toP = p.clone().sub(this.camera.position);
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, visible: (!o || isVisible(o.g)) && toP.dot(camDir) > 0 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1, dist: toP.length() };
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
        if (pinch0 > 0) { this.fov = clamp(fov0 * (pinch0 / d), 28, 80); this.applyCam(); }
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
    c.addEventListener('wheel', e => { e.preventDefault(); this.fov = clamp(this.fov + e.deltaY * 0.03, 28, 80); this.applyCam(); }, { passive: false });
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
    const hit = this.ray.intersectObjects([...vis, ...this.floorMeshes], false)[0];
    if (!hit) return { id: null };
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

  // ---------- thumbnails for review outside rooms ----------
  static async thumbs(roomId, ids, size = 256) {
    const canvas = document.createElement('canvas');
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setPixelRatio(2); r.setSize(size, size, false);
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = new THREE.Scene();
    const room = buildRoom(roomId, { THREE, scene, engine: null, quality: 'med', thumbs: true, aniso: r.capabilities.getMaxAnisotropy() });
    const pm = new THREE.PMREMGenerator(r); scene.environment = pm.fromScene(room.envScene || new THREE.Scene(), 0.04).texture; scene.environmentIntensity = 0.8;
    scene.background = null;
    const cam = new THREE.PerspectiveCamera(35, 1, 0.01, 50);
    const out = {};
    const tops = room.objects.map(o => o.g);
    for (const o of room.objects) if (o.acts?.take && o.st.take) o.acts.take.apply(false, o, null, { instant: true });
    for (const id of ids) {
      const o = room.objects.find(x => x.id === id); if (!o) continue;
      const vis = new Map();
      scene.traverse(n => { if (n !== scene && !n.isLight) vis.set(n, n.visible); });
      scene.traverse(n => { if (n !== scene && !n.isLight) n.visible = false; });
      // show the object, its ancestors and its own meshes (not nested objects with other ids)
      let p = o.g; while (p && p !== scene) { p.visible = true; p = p.parent; }
      o.g.traverse(n => { n.visible = vis.get(n) ?? true; });
      const box = new THREE.Box3();
      o.g.traverse(n => { if (n.isMesh && n.visible && isVisible(n)) box.expandByObject(n); });
      if (box.isEmpty()) box.setFromObject(o.g);
      const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
      const rad = Math.max(s.x, s.y, s.z) * 0.85 + 0.02;
      const front = o.front || new THREE.Vector3(0.45, 0.35, 1);
      const dir = front.clone().normalize();
      const worldDir = dir.applyQuaternion(o.g.getWorldQuaternion(new THREE.Quaternion()));
      cam.position.copy(c).add(worldDir.multiplyScalar(rad / Math.tan((35 * Math.PI) / 360)));
      cam.lookAt(c);
      r.render(scene, cam);
      out[id] = canvas.toDataURL('image/webp', 0.85);
      for (const [n, v] of vis) n.visible = v;
    }
    scene.traverse(n => { if (n.geometry) n.geometry.dispose(); if (n.material) [].concat(n.material).forEach(m => m.dispose()); });
    pm.dispose(); r.dispose(); r.forceContextLoss?.();
    return out;
  }
  destroy() { this.stop(); this.unload(); this.dropPost(); this.ro.disconnect(); window.removeEventListener('keydown', this.keys); this.renderer.dispose(); this.canvas.remove(); }
}

function isVisible(m) { let p = m; while (p) { if (!p.visible) return false; p = p.parent; } return true; }
export { THREE };
