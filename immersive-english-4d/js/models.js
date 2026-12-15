// Procedural 3D rooms. Every object is built from simple shapes (boxes, cylinders, spheres)
// with shared materials and small canvas textures: light to download, fast on phones,
// and easy to recognise. Each interactive object has an id, the word it teaches (w)
// and actions (open/close, turn on/off, take, one-shot actions).
import * as sound from './sound.js';

// ---------------------------------------------------------------- kit
function kit(env) {
  const { THREE, quality } = env;
  const low = quality === 'low', shadows = quality !== 'low' && !env.thumbs;
  const mats = new Map(), texs = new Map();
  const m = (color, o = {}) => {
    const key = color + JSON.stringify(o, (k, v) => (v && v.isTexture ? v.uuid : v));
    if (mats.has(key)) return mats.get(key);
    const p = { color: new THREE.Color(color) };
    if (o.map) p.map = o.map;
    if (o.e) { p.emissive = new THREE.Color(o.e); p.emissiveIntensity = o.ei ?? 1; }
    if (o.o != null) { p.transparent = true; p.opacity = o.o; p.depthWrite = o.o > 0.6; }
    if (o.side) p.side = THREE.DoubleSide;
    let mat;
    if (o.basic) { const bp = { ...p, toneMapped: o.tm ?? true, fog: false }; delete bp.emissive; delete bp.emissiveIntensity; mat = new THREE.MeshBasicMaterial(bp); }
    else if (low) mat = new THREE.MeshLambertMaterial(p);
    else mat = new THREE.MeshStandardMaterial({ ...p, roughness: o.r ?? 0.75, metalness: o.mt ?? 0 });
    mats.set(key, mat); return mat;
  };
  // Only objects bigger than ~18 cm cast shadows: small props add draw calls without visible benefit.
  const prep = (mesh, parent) => {
    let cast = shadows;
    if (cast) { mesh.geometry.computeBoundingSphere(); const sc = Math.max(mesh.scale.x, mesh.scale.y, mesh.scale.z); cast = mesh.geometry.boundingSphere.radius * sc > 0.09 && !(mesh.material.transparent); }
    mesh.castShadow = cast; mesh.receiveShadow = shadows; if (parent) parent.add(mesh); return mesh;
  };
  // Merge the direct mesh children of a static group that share a material into one mesh (fewer draw calls).
  const merge = (group, keep = []) => {
    if (!THREE.mergeGeometries) return group;
    const by = new Map();
    for (const c of [...group.children]) if (c.isMesh && !keep.includes(c) && !c.userData.keep && c.visible && c.geometry.index) { if (!by.has(c.material)) by.set(c.material, []); by.get(c.material).push(c); }
    for (const [mat, list] of by) {
      if (list.length < 2) continue;
      const geos = list.map(m => { m.updateMatrix(); const g = m.geometry.clone(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); g.morphAttributes = {}; g.clearGroups(); g.applyMatrix4(m.matrix); return g; });
      if (!geos.every(g => g.attributes.uv && g.attributes.normal)) { geos.forEach(g => g.dispose()); continue; }
      const merged = THREE.mergeGeometries(geos, false); geos.forEach(g => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = list.some(m => m.castShadow); mesh.receiveShadow = list.some(m => m.receiveShadow);
      group.add(mesh);
      for (const m of list) { group.remove(m); m.geometry.dispose(); }
    }
    return group;
  };
  const G = (p, x = 0, y = 0, z = 0, ry = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; if (p) p.add(g); return g; };
  const B = (p, w, h, d, mat, x = 0, y = 0, z = 0) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); me.position.set(x, y + h / 2, z); return prep(me, p); };
  const RB = (p, w, h, d, r, mat, x = 0, y = 0, z = 0) => {
    if (low) return B(p, w, h, d, mat, x, y, z);
    const me = new THREE.Mesh(new THREE.RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2)), mat); me.position.set(x, y + h / 2, z); return prep(me, p);
  };
  const C = (p, rt, rb, h, mat, x = 0, y = 0, z = 0, seg = 20, open = false) => { const me = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, low ? Math.min(seg, 12) : seg, 1, open), mat); me.position.set(x, y + h / 2, z); return prep(me, p); };
  const S = (p, r, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, seg = 16) => { const me = new THREE.Mesh(new THREE.SphereGeometry(r, low ? 10 : seg, low ? 8 : Math.round(seg * 0.75)), mat); me.position.set(x, y, z); me.scale.set(sx, sy, sz); return prep(me, p); };
  const T = (p, R, r, mat, x = 0, y = 0, z = 0, arc = Math.PI * 2, rx = 0, ry = 0) => { const me = new THREE.Mesh(new THREE.TorusGeometry(R, r, 8, 24, arc), mat); me.position.set(x, y, z); me.rotation.set(rx, ry, 0); return prep(me, p); };
  const P = (p, w, h, mat, x = 0, y = 0, z = 0, ry = 0, rx = 0) => { const me = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); me.position.set(x, y, z); me.rotation.set(rx, ry, 0); me.receiveShadow = shadows; if (p) p.add(me); return me; };
  const canvasTex = (key, w, h, draw, rep = [1, 1]) => {
    if (texs.has(key)) return texs.get(key);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); draw(g, w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); t.anisotropy = 4;
    texs.set(key, t); return t;
  };
  const rnd = mulberry(7);
  const tex = {
    wood: (c1 = '#b98a5c', c2 = '#a5774b', rep = [3, 3]) => canvasTex('wood' + c1 + rep, 256, 256, (g, w, h) => {
      for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? c1 : c2; g.fillRect(0, (i * h) / 4, w, h / 4); }
      g.globalAlpha = 0.12; g.strokeStyle = '#3b2412';
      for (let i = 0; i < 70; i++) { const y = rnd() * h; g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(w * 0.3, y + rnd() * 6 - 3, w * 0.6, y + rnd() * 6 - 3, w, y + rnd() * 4 - 2); g.stroke(); }
      g.globalAlpha = 0.35; g.fillStyle = '#2d1a0c'; for (let i = 0; i < 4; i++) { g.fillRect(0, (i * h) / 4, w, 1.5); g.fillRect(((i * 97) % 200) + 20, (i * h) / 4, 1.5, h / 4); }
    }, rep),
    tiles: (c1, c2 = '#ffffff', n = 4, rep = [4, 4]) => canvasTex('tiles' + c1 + c2 + n + rep, 256, 256, (g, w, h) => {
      g.fillStyle = c2; g.fillRect(0, 0, w, h);
      const s = w / n; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { g.fillStyle = c1; g.globalAlpha = 0.85 + rnd() * 0.15; g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4); }
    }, rep),
    noise: (c, rep = [2, 2], amt = 0.06) => canvasTex('noise' + c + rep, 128, 128, (g, w, h) => {
      g.fillStyle = c; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 1400; i++) { g.fillStyle = rnd() > 0.5 ? `rgba(0,0,0,${amt})` : `rgba(255,255,255,${amt})`; g.fillRect(rnd() * w, rnd() * h, 2, 2); }
    }, rep),
    grass: () => canvasTex('grass', 256, 256, (g, w, h) => {
      g.fillStyle = '#5f9a3c'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 4000; i++) { const v = 70 + rnd() * 90; g.strokeStyle = `rgb(${v * 0.55},${v + 40},${v * 0.35})`; g.globalAlpha = 0.5; const x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd() * 3 - 1.5, y - 4 - rnd() * 5); g.stroke(); }
    }, [10, 10]),
    rug: (c1, c2, c3) => canvasTex('rug' + c1 + c2, 256, 256, (g, w, h) => {
      g.fillStyle = c1; g.fillRect(0, 0, w, h); g.strokeStyle = c2; g.lineWidth = 10; g.strokeRect(14, 14, w - 28, h - 28);
      g.lineWidth = 4; g.strokeStyle = c3; g.strokeRect(32, 32, w - 64, h - 64);
      g.fillStyle = c2; for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) { g.save(); g.translate(56 + i * 36, 56 + j * 36); g.rotate(Math.PI / 4); g.fillRect(-6, -6, 12, 12); g.restore(); }
    }),
    stripes: (c1, c2, rep = [1, 1]) => canvasTex('str' + c1 + c2 + rep, 64, 64, (g, w, h) => { g.fillStyle = c1; g.fillRect(0, 0, w, h); g.fillStyle = c2; for (let i = 0; i < 4; i++) g.fillRect(i * 16, 0, 8, h); }, rep),
    sky: (top, bottom, kind) => canvasTex('sky' + top + bottom + kind, 256, 256, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, top); gr.addColorStop(1, bottom); g.fillStyle = gr; g.fillRect(0, 0, w, h);
      if (kind === 'trees' || kind === 'rain' || kind === 'dusk') {
        g.fillStyle = kind === 'trees' ? '#4f7f46' : kind === 'dusk' ? '#2c2a44' : '#33404c';
        for (let i = 0; i < 9; i++) { const x = i * 32 + rnd() * 10, r = 26 + rnd() * 18; g.beginPath(); g.arc(x, h * 0.78, r, 0, Math.PI * 2); g.fill(); }
        g.fillRect(0, h * 0.8, w, h * 0.2);
        if (kind === 'dusk') { g.fillStyle = '#ffd27a'; for (let i = 0; i < 6; i++) g.fillRect(20 + i * 40, h * 0.72, 6, 8); }
      }
      if (kind === 'city') { g.fillStyle = '#9fb4c8'; for (let i = 0; i < 10; i++) { const bw = 18 + rnd() * 16, bh = 40 + rnd() * 80; g.fillRect(i * 26, h - bh, bw, bh); } g.fillStyle = '#e8f1f8'; for (let i = 0; i < 60; i++) g.fillRect(rnd() * w, h - rnd() * 100, 3, 4); }
    }),
  };
  const dispose = () => { for (const t of texs.values()) t.dispose(); };
  return { THREE, m, G, B, RB, C, S, T, P, tex, canvasTex, low, shadows, rnd, dispose, merge };
}

function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- actions
// tw: animate (or set instantly when building thumbnails / restoring state)
function tw(eng, target, props, ms = 450, opts = {}, done) {
  if (!eng || opts.instant) { Object.assign(target, props); done && done(); return; }
  eng.tween(target, props, ms, done);
}
const snd = (eng, opts, name) => { if (eng && !opts.instant && !opts.silent) sound.one(name); };
const lp = (eng, name, v) => { if (eng) sound.loop(name, v); };

const A = {
  hinge: (pivot, axis, openVal, o = {}) => ({ type: 'toggle', labels: o.labels || ['Open', 'Close'], word: o.word,
    apply(v, ob, eng, opts) { snd(eng, opts, v ? (o.s || 'door') : (o.sc || 'doorClose')); tw(eng, pivot.rotation, { [axis]: v ? openVal : 0 }, o.ms || 650, opts); o.after && o.after(v, ob, eng, opts); } }),
  slide: (node, axis, delta, o = {}) => {
    const home = node.position[axis];
    return { type: 'toggle', labels: o.labels || ['Open', 'Close'],
      apply(v, ob, eng, opts) { snd(eng, opts, o.s || 'drawer'); tw(eng, node.position, { [axis]: home + (v ? delta : 0) }, o.ms || 450, opts); o.after && o.after(v, ob, eng, opts); } };
  },
  power: (fn, o = {}) => ({ type: 'toggle', labels: o.labels || ['Turn on', 'Turn off'],
    apply(v, ob, eng, opts) { snd(eng, opts, o.s || 'click'); if (o.loop) lp(eng, o.loop, v); fn(v, ob, eng, opts); } }),
  take: (node, to, o = {}) => {
    const home = node.position.clone(), homeRot = node.rotation.clone(), homeScale = node.scale.clone();
    return { type: 'toggle', labels: o.labels || ['Take', 'Put back'], needs: o.needs, needsMsg: o.needsMsg,
      apply(v, ob, eng, opts) {
        snd(eng, opts, o.s || 'whoosh');
        const p = v ? to : home;
        tw(eng, node.position, { x: p.x, y: p.y, z: p.z }, 600, opts);
        if (o.rot) tw(eng, node.rotation, v ? o.rot : { x: homeRot.x, y: homeRot.y, z: homeRot.z }, 600, opts);
        if (o.hide) { if (v) tw(eng, node.scale, { x: 0.001, y: 0.001, z: 0.001 }, 600, opts, () => { node.visible = false; }); else { node.visible = true; tw(eng, node.scale, { x: homeScale.x, y: homeScale.y, z: homeScale.z }, 400, opts); } }
        o.after && o.after(v, ob, eng, opts);
      } };
  },
  once: (label, fn, o = {}) => ({ type: 'once', labels: [label], full: o.full ?? true, needs: o.needs, needsMsg: o.needsMsg, reset: o.reset,
    apply(v, ob, eng, opts) { snd(eng, opts, o.s || 'click'); fn(ob, eng, opts); } }),
  flag: (fn) => ({ type: 'toggle', hidden: true, labels: ['', ''], apply(v, ob, eng, opts) { fn && fn(v, ob, eng, opts); } }),
};

// Wiggle / shake helper for one-shot actions
function wiggle(eng, node, axis = 'z', amp = 0.25, times = 4, ms = 110) {
  if (!eng) return;
  const base = node.rotation[axis]; let i = 0;
  const go = () => { if (i >= times) { eng.tween(node.rotation, { [axis]: base }, ms); return; } eng.tween(node.rotation, { [axis]: base + (i % 2 ? -amp : amp) }, ms, go); i++; };
  go();
}
function bob(eng, node, dy = 0.06, times = 3, ms = 150) {
  if (!eng) return;
  const base = node.position.y; let i = 0;
  const go = () => { if (i >= times * 2) { eng.tween(node.position, { y: base }, ms); return; } eng.tween(node.position, { y: base + (i % 2 ? 0 : dy) }, ms, go); i++; };
  go();
}

// ---------------------------------------------------------------- room builder
class Room {
  constructor(K, env, cfg) {
    this.K = K; this.env = env; this.scene = env.scene; this.objects = []; this.floors = []; this.ticks = [];
    this.root = K.G(this.scene); this.cfg = cfg; this.eye = 1.6;
  }
  add(id, w, g, acts = {}, extra = {}) {
    g.userData.isObj = true;
    const mark = n => { if (n !== g && n.userData.isObj) return; if (n.isMesh) n.userData.oid = id; for (const c of n.children) mark(c); };
    mark(g);
    const o = { id, w, g, acts, st: {}, ...extra };
    for (const [k, a] of Object.entries(acts)) if (a.type === 'toggle') o.st[k] = false;
    this.objects.push(o);
    return o;
  }
  tick(fn) { this.ticks.push(fn); }
  finish() {
    const r = this;
    return { objects: r.objects, floors: r.floors, start: r.start, bounds: r.bounds, entryDoor: r.entryDoor, eye: r.eye,
      envScene: r.envScene, envIntensity: r.envIntensity, ambient: r.ambient || [],
      tick: (dt, t) => { for (const f of r.ticks) f(dt, t); }, dispose: () => r.K.dispose() };
  }

  // Lights for a time of day. Returns {hemi, sun}
  lights(time, sunDir = [3, 5, 2]) {
    const { THREE } = this.K, s = this.scene;
    const P = {
      morning: { sky: '#fff3df', ground: '#b9a58c', hi: 1.6, sun: '#ffe1b0', si: 2.6, bg: '#cfe6ff', env: 0.4 },
      day: { sky: '#f3f8ff', ground: '#aaa08f', hi: 1.7, sun: '#ffffff', si: 2.4, bg: '#bfe0ff', env: 0.45 },
      evening: { sky: '#7d86ad', ground: '#3d332b', hi: 0.45, sun: '#9fb2ff', si: 0.35, bg: '#1b1f35', env: 0.12 },
      dim: { sky: '#9aa2ae', ground: '#4a4640', hi: 0.5, sun: '#dfe8ff', si: 0.6, bg: '#5d6670', env: 0.14 },
    }[time];
    const hemi = new THREE.HemisphereLight(P.sky, P.ground, P.hi); s.add(hemi);
    const sun = new THREE.DirectionalLight(P.sun, P.si); sun.position.set(...sunDir); s.add(sun); s.add(sun.target);
    if (this.K.shadows) {
      sun.castShadow = true; const q = this.env.quality === 'high' ? 2048 : 1024; sun.shadow.mapSize.set(q, q);
      const c = sun.shadow.camera; c.left = -6; c.right = 6; c.top = 6; c.bottom = -6; c.near = 0.5; c.far = 25; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
    }
    s.background = new THREE.Color(P.bg);
    this.envIntensity = P.env; this.time = time; this.hemi = hemi; this.sun = sun;
    this.envScene = new THREE.RoomEnvironment();
    return { hemi, sun };
  }

  // Room shell: floor, walls with door/window openings, ceiling, hallway outside the door.
  shell(c) {
    const K = this.K, { THREE } = K, { w, d, h } = c;
    this.W = w; this.D = d; this.H = h;
    const r = this.shellG = K.G(this.root);
    const floorMat = c.floor;
    const floor = K.P(r, w, d, floorMat, 0, 0, 0, 0, -Math.PI / 2); this.floors.push(floor);
    if (floorMat.map) floorMat.map.repeat.set(w / 1.4, d / 1.4);
    if (!c.noCeiling) { const ce = K.P(r, w, d, c.ceil || K.m('#f6f3ee'), 0, h, 0, 0, Math.PI / 2); ce.receiveShadow = false; }
    const wallMat = c.wall, t = 0.12;
    const walls = {
      back: { L: w, pos: (u, y, len, hh) => [u, y, -d / 2 - t / 2], rot: 0, ax: 'x' },
      front: { L: w, pos: (u, y) => [u, y, d / 2 + t / 2], rot: 0, ax: 'x' },
      left: { L: d, pos: (u, y) => [-w / 2 - t / 2, y, u], rot: Math.PI / 2, ax: 'z' },
      right: { L: d, pos: (u, y) => [w / 2 + t / 2, y, u], rot: Math.PI / 2, ax: 'z' },
    };
    const ops = { back: [], front: [], left: [], right: [] };
    if (c.door != null) ops.front.push({ a: c.door - 0.48, b: c.door + 0.48, lo: 0, hi: 2.12 });
    for (const win of c.windows || []) ops[win.side].push({ a: win.c - win.w / 2, b: win.c + win.w / 2, lo: win.y, hi: win.y + win.h });
    for (const op of c.openings || []) ops[op.side].push(op);
    for (const [side, wd] of Object.entries(walls)) {
      if (c.skip && c.skip.includes(side)) continue;
      const list = ops[side].sort((p, q) => p.a - q.a); let cur = -wd.L / 2;
      const seg = (a, b, lo, hi) => {
        if (b - a < 0.001 || hi - lo < 0.001) return;
        const len = b - a, mid = (a + b) / 2, [x, , z] = wd.pos(mid, 0);
        const box = wd.ax === 'x' ? K.B(r, len, hi - lo, t, wallMat, x, lo, z) : K.B(r, t, hi - lo, len, wallMat, x, lo, z);
        box.castShadow = false;
      };
      for (const op of list) { seg(cur, op.a, 0, h); seg(op.a, op.b, 0, op.lo); seg(op.a, op.b, op.hi, h); cur = op.b; }
      seg(cur, wd.L / 2, 0, h);
      // baseboard
      if (!c.noBase) {
        const bm = K.m(c.base || '#f2efe8', { r: 0.5 });
        let cur2 = -wd.L / 2; const pieces = [];
        for (const op of list.filter(o => o.lo < 0.1)) { pieces.push([cur2, op.a]); cur2 = op.b; } pieces.push([cur2, wd.L / 2]);
        for (const [a, b] of pieces) if (b - a > 0.01) {
          const mid = (a + b) / 2, len = b - a, [x, , z] = wd.pos(mid, 0);
          const inset = 0.075;
          if (side === 'back') K.B(r, len, 0.09, 0.03, bm, x, 0, z + inset);
          if (side === 'front') K.B(r, len, 0.09, 0.03, bm, x, 0, z - inset);
          if (side === 'left') K.B(r, 0.03, 0.09, len, bm, x + inset, 0, z);
          if (side === 'right') K.B(r, 0.03, 0.09, len, bm, x - inset, 0, z);
        }
      }
    }
    for (const win of c.windows || []) this.window(win);
    if (c.door != null) this.door(c.door, c.doorColor);
    K.merge(r);
    this.bounds = { minX: -w / 2 + 0.35, maxX: w / 2 - 0.35, minZ: -d / 2 + 0.35, maxZ: d / 2 - 0.35 };
    this.start = { pos: [c.door ?? 0, 1.6, d / 2 - 0.95], from: c.door != null ? [c.door, 1.6, d / 2 + 1.3] : null, yaw: c.yaw || 0 };
  }
  door(x, color = '#f4f1ea') {
    const K = this.K, d = this.D, r = this.root, sg = this.shellG;
    const frameM = K.m('#ece7dd', { r: 0.5 });
    K.B(sg, 0.07, 2.16, 0.16, frameM, x - 0.485, 0, d / 2); K.B(sg, 0.07, 2.16, 0.16, frameM, x + 0.485, 0, d / 2); K.B(sg, 1.04, 0.07, 0.16, frameM, x, 2.12, d / 2);
    // hallway outside
    const hall = K.G(r, x, 0, d / 2 + 1.4);
    // the hallway is lit "by itself" (unlit materials) so it needs no extra light
    const hm = K.m('#cfc6b8', { basic: true }), hf = K.m('#9a7e62', { basic: true, map: K.tex.wood('#8c7158', '#7d6249') });
    K.P(hall, 2.2, 2.6, hf, 0, 0.001, 0, 0, -Math.PI / 2);
    K.B(hall, 0.1, 2.6, 2.6, hm, -1.1, 0, 0); K.B(hall, 0.1, 2.6, 2.6, hm, 1.1, 0, 0); K.B(hall, 2.3, 0.1, 2.6, K.m('#e8e1d6', { basic: true }), 0, 2.55, 0); K.B(hall, 2.3, 2.6, 0.1, K.m('#bfb5a6', { basic: true }), 0, 0, 1.3);
    K.merge(hall);
    const pivot = K.G(r, x - 0.45, 0, d / 2);
    const leaf = K.G(pivot, 0.45, 0, 0);
    const dm = K.m(color, { r: 0.45 });
    K.B(leaf, 0.9, 2.08, 0.045, dm, 0, 0, 0);
    for (const [yy, hh] of [[0.25, 0.75], [1.15, 0.75]]) K.B(leaf, 0.62, hh, 0.012, K.m(color, { r: 0.35 }), 0, yy, -0.028);
    const knobM = K.m('#c9a96a', { r: 0.25, mt: 0.9 });
    K.S(leaf, 0.035, knobM, 0.36, 1.0, -0.05); K.S(leaf, 0.035, knobM, 0.36, 1.0, 0.05);
    const id = this.cfg.p + '_door';
    this.add(id, 'door', pivot, { open: A.hinge(pivot, 'y', 1.6) }, { say: 'the door' });
    this.entryDoor = id;
  }
  window(c) {
    const K = this.K, r = this.root, { W, D } = this;
    const g = K.G(r);
    const along = c.side === 'back' || c.side === 'front';
    const wallPos = { back: [c.c, 0, -D / 2], front: [c.c, 0, D / 2], left: [-W / 2, 0, c.c], right: [W / 2, 0, c.c] }[c.side];
    g.position.set(...wallPos);
    g.rotation.y = { back: 0, front: Math.PI, left: Math.PI / 2, right: -Math.PI / 2 }[c.side];
    const fm = K.m('#f7f5f0', { r: 0.4 });
    const ww = c.w, hh = c.h, y = c.y;
    K.B(g, ww + 0.1, 0.06, 0.18, fm, 0, y - 0.06, 0.03); K.B(g, ww + 0.1, 0.06, 0.14, fm, 0, y + hh, 0);
    K.B(g, 0.06, hh, 0.14, fm, -ww / 2 - 0.02, y, 0); K.B(g, 0.06, hh, 0.14, fm, ww / 2 + 0.02, y, 0); K.B(g, 0.04, hh, 0.08, fm, 0, y, 0);
    const glass = K.P(g, ww, hh, K.m('#cfe8ff', { o: 0.12, r: 0.05 }), 0, y + hh / 2, -0.02); glass.castShadow = false;
    const view = { rain: ['#5d6b7a', '#9aa8b4', 'rain'], day: ['#8fc6ff', '#e3f1ff', 'trees'], dusk: ['#2a2d55', '#c4728a', 'dusk'], city: ['#9cc8f2', '#e8f3ff', 'city'], garden: ['#8fc6ff', '#dff0ff', 'trees'] }[c.view || 'day'];
    const bd = K.P(g, ww * 4, hh * 3, K.m('#ffffff', { basic: true, map: K.tex.sky(view[0], view[1], view[2]) }), 0, y + hh / 2, -2.2);
    bd.receiveShadow = false;
    if (c.view === 'rain') {
      const { THREE } = K; const n = 220, pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { pos[i * 3] = (K.rnd() - 0.5) * ww * 2.5; pos[i * 3 + 1] = y + K.rnd() * hh * 1.6; pos[i * 3 + 2] = -0.4 - K.rnd() * 1.5; }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#cfe2ff', size: 0.025, transparent: true, opacity: 0.7 })); g.add(pts);
      this.tick(dt => { const a = geo.attributes.position.array; for (let i = 0; i < n; i++) { a[i * 3 + 1] -= dt * 5; if (a[i * 3 + 1] < y - 0.2) a[i * 3 + 1] = y + hh * 1.5; } geo.attributes.position.needsUpdate = true; });
    }
    K.merge(g, [glass]);
    if (!c.noObj) this.add(c.id || this.cfg.p + '_window' + (c.n || ''), 'window', g, {}, { say: 'the window', focus: glass });
    return g;
  }
  // Ceiling light + wall switch
  ceilingLight(x, z, o = {}) {
    const K = this.K, { THREE } = K, r = this.root, h = this.H;
    const g = K.G(r, x, h, z);
    const shade = o.tube ? K.B(g, 1.2, 0.06, 0.14, K.m('#f4f4f4', { e: '#ffffff', ei: 0 }), 0, -0.08, 0)
      : K.S(g, 0.22, K.m('#fffaf0', { e: '#ffe9c4', ei: 0, r: 0.3 }), 0, -0.05, 0, 1, 0.45, 1);
    if (!o.tube) K.C(g, 0.08, 0.08, 0.03, K.m('#e8e4dc'), 0, -0.03, 0);
    const light = new THREE.PointLight(o.color || '#ffe2b8', 0, o.dist || 9, 1.6);
    light.position.set(0, -0.3, 0); g.add(light);
    if (this.K.shadows && o.shadow) { light.castShadow = true; light.shadow.mapSize.set(512, 512); light.shadow.bias = -0.002; }
    const id = this.cfg.p + '_light';
    const I = o.i || 14;
    const ob = this.add(id, 'ceiling-light', g, { on: A.power((v, ob, eng, opts) => {
      if (o.tube && v && eng && !opts.instant) { let k = 0; const fl = () => { k++; light.intensity = k % 2 ? I : 0; shade.material.emissiveIntensity = k % 2 ? 1 : 0; if (k < 5) setTimeout(fl, 70 + Math.random() * 90); else { light.intensity = I; shade.material.emissiveIntensity = 1.2; } }; fl(); }
      else { light.intensity = v ? I : 0; shade.material.emissiveIntensity = v ? 1.2 : 0; }
      if (this.hemi) this.hemi.intensity = this.hemiBase * (v ? 1.25 : 1);
      const sw = this.objects.find(x => x.id === this.cfg.p + '_switch'); if (sw) { sw.st.on = v; sw.flip && sw.flip(v); }
    }) }, { say: 'the light', labelY: h - 0.35 });
    this.hemiBase = this.hemi ? this.hemi.intensity : 1;
    return ob;
  }
  lightSwitch(x, y, z, ry = 0) {
    const K = this.K, r = this.root;
    const g = K.G(r, x, y, z, ry);
    K.B(g, 0.08, 0.12, 0.012, K.m('#f7f5f0', { r: 0.4 }), 0, 0, 0);
    const rock = K.B(g, 0.025, 0.05, 0.012, K.m('#e6e2da', { r: 0.4 }), 0, 0.035, 0.01);
    const id = this.cfg.p + '_switch', target = this.cfg.p + '_light';
    const ob = this.add(id, 'light-switch', g, { on: { type: 'toggle', labels: ['Turn on the light', 'Turn off the light'], full: true,
      apply(v, ob, eng, opts) { if (eng) eng.act(target, 'on', v, { ...opts }); else ob.flip(v); } } }, { say: 'the light switch' });
    ob.flip = v => { rock.rotation.x = v ? -0.35 : 0.35; };
    ob.flip(false);
    return ob;
  }
}

// small reusable pieces -------------------------------------------------------
function lampPoint(K, g, x, y, z, color = '#ffd9a0', dist = 4.5) {
  const l = new K.THREE.PointLight(color, 0, dist, 1.8); l.position.set(x, y, z); g.add(l); return l;
}
function bottle(K, p, x, y, z, color, h = 0.22, r = 0.045, cap = '#ffffff') {
  const g = K.G(p, x, y, z);
  K.C(g, r, r, h * 0.78, K.m(color, { r: 0.35 }), 0, 0, 0);
  K.C(g, r * 0.55, r, h * 0.12, K.m(color, { r: 0.35 }), 0, h * 0.78, 0);
  K.C(g, r * 0.5, r * 0.5, h * 0.1, K.m(cap, { r: 0.4 }), 0, h * 0.9, 0);
  return g;
}
function books(K, p, x, y, z, n, len = 0.6, ry = 0) {
  const g = K.G(p, x, y, z, ry); const cols = ['#b5432f', '#2f6db5', '#e0b13c', '#3d8b5a', '#6b4aa0', '#d86f3a', '#2b2b2b'];
  let cx = -len / 2;
  for (let i = 0; i < n; i++) { const bw = 0.03 + K.rnd() * 0.03, bh = 0.2 + K.rnd() * 0.08; K.B(g, bw, bh, 0.18, K.m(cols[i % cols.length], { r: 0.6 }), cx + bw / 2, 0, 0); cx += bw + 0.004; if (cx > len / 2) break; }
  return K.merge(g);
}
function plant(K, p, x, y, z, s = 1, potColor = '#c86b45') {
  const g = K.G(p, x, y, z);
  K.C(g, 0.14 * s, 0.1 * s, 0.24 * s, K.m(potColor, { r: 0.7 }), 0, 0, 0);
  K.C(g, 0.13 * s, 0.13 * s, 0.02 * s, K.m('#4a3424'), 0, 0.22 * s, 0);
  const lm = K.m('#3f8a3a', { r: 0.6 }), lm2 = K.m('#56a447', { r: 0.6 });
  for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; const leaf = K.S(g, 0.11 * s, i % 2 ? lm : lm2, Math.cos(a) * 0.09 * s, 0.38 * s + (i % 3) * 0.07 * s, Math.sin(a) * 0.09 * s, 0.5, 1.4, 0.25); leaf.rotation.set(Math.sin(a) * 0.5, -a, Math.cos(a) * 0.5); }
  return K.merge(g);
}
function chairMesh(K, p, x, z, ry, wood = '#8a5a36') {
  const g = K.G(p, x, 0, z, ry), wm = K.m(wood, { r: 0.6 });
  K.B(g, 0.44, 0.05, 0.42, wm, 0, 0.45, 0);
  for (const [a, b] of [[-0.19, -0.18], [0.19, -0.18], [-0.19, 0.18], [0.19, 0.18]]) K.B(g, 0.04, 0.45, 0.04, wm, a, 0, b);
  K.B(g, 0.04, 0.5, 0.04, wm, -0.19, 0.5, -0.19); K.B(g, 0.04, 0.5, 0.04, wm, 0.19, 0.5, -0.19);
  K.B(g, 0.42, 0.16, 0.03, wm, 0, 0.8, -0.19);
  K.merge(g);
  return g;
}
function screenTex(K, key, w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const t = new K.THREE.CanvasTexture(c); t.colorSpace = K.THREE.SRGBColorSpace;
  const g = c.getContext('2d');
  return { tex: t, draw: (...a) => { draw(g, w, h, ...a); t.needsUpdate = true; } };
}
function cabinetBox(K, p, x, y, z, w, h, d, color, o = {}) {
  const g = K.G(p, x, y, z, o.ry || 0);
  const cm = K.m(color, { r: 0.55 });
  K.B(g, w, h, 0.02, cm, 0, 0, -d / 2 + 0.01); K.B(g, 0.02, h, d, cm, -w / 2 + 0.01, 0, 0); K.B(g, 0.02, h, d, cm, w / 2 - 0.01, 0, 0);
  K.B(g, w, 0.02, d, cm, 0, 0, 0); K.B(g, w, 0.02, d, cm, 0, h - 0.02, 0);
  if (o.shelves) for (let i = 1; i < o.shelves; i++) K.B(g, w - 0.04, 0.015, d - 0.04, cm, 0, (h * i) / o.shelves, 0);
  return K.merge(g);
}
function doorLeaf(K, parent, w, h, color, hingeX, z, side = 1, handle = '#c0c4c8') {
  const pivot = K.G(parent, hingeX, 0, z);
  const leaf = K.B(pivot, w, h, 0.02, K.m(color, { r: 0.5 }), side * w / 2, 0, 0.01);
  K.B(pivot, 0.015, Math.min(0.14, h * 0.4), 0.02, K.m(handle, { r: 0.3, mt: 0.8 }), side * (w - 0.05), h * 0.45, 0.035);
  return { pivot, leaf };
}

// ================================================================ BEDROOM
function bedroom(K, R) {
  const { THREE } = K;
  R.lights('evening', [-4, 3, -1]);
  R.shell({ w: 5, d: 5, h: 2.7, yaw: -0.3, door: -1.4, floor: K.m('#b8895c', { map: K.tex.wood('#b48558', '#a37449'), r: 0.6 }),
    wall: K.m('#d9d1ec', { map: K.tex.noise('#d9d1ec', [3, 2], 0.025), r: 0.9 }),
    windows: [{ side: 'left', c: -0.95, y: 0.9, w: 1.2, h: 1.3, view: 'rain', id: 'b_window' }] });
  R.ambient = ['rain'];
  const r = R.root;
  // bed
  const bed = K.G(r, 0, 0, -2.5);
  const frameM = K.m('#6d4a33', { r: 0.6 });
  const frame = K.G(bed); K.RB(frame, 1.72, 0.32, 2.12, 0.03, frameM, 0, 0.05, 1.06);
  for (const [a, b] of [[-0.8, 0.1], [0.8, 0.1], [-0.8, 2.08], [0.8, 2.08]]) K.B(frame, 0.08, 0.08, 0.08, frameM, a, 0, b);
  K.merge(frame);
  R.add('b_bed', 'bed', frame, {}, { say: 'the bed' });
  const hb = K.G(bed); K.RB(hb, 1.82, 1.15, 0.09, 0.03, K.m('#7a5a8c', { r: 0.9 }), 0, 0.1, 0.05);
  R.add('b_headboard', 'headboard', hb);
  const mat = K.G(bed); K.RB(mat, 1.62, 0.22, 2.0, 0.06, K.m('#f3f1ea', { r: 0.9 }), 0, 0.37, 1.07);
  R.add('b_mattress', 'mattress', mat);
  const sheetsG = K.G(bed); const sheetM = K.m('#bcd6f0', { r: 0.95 }).clone(); const sheet = K.B(sheetsG, 1.64, 0.02, 2.02, sheetM, 0, 0.59, 1.07);
  const sheetCols = ['#bcd6f0', '#f2c6c2', '#cfe8c8', '#f3e1b5'];
  R.add('b_sheets', 'sheets', sheetsG, { change: A.once('Change the sheets', (o, eng) => { o.ci = ((o.ci || 0) + 1) % sheetCols.length; sheetM.color.set(sheetCols[o.ci]); if (eng) { bob(eng, sheetsG, 0.08, 2); } }, { s: 'whoosh' }) });
  const pil = K.G(bed); const pm = K.m('#ffffff', { r: 0.95 });
  const p1 = K.RB(pil, 0.62, 0.15, 0.4, 0.07, pm, -0.4, 0.6, 0.32), p2 = K.RB(pil, 0.62, 0.15, 0.4, 0.07, pm, 0.4, 0.6, 0.32);
  R.add('b_pillow', 'pillow', pil);
  const com = K.G(bed, 0, 0, 0); const comM = K.m('#8f74c9', { r: 0.95 });
  const comBody = K.RB(com, 1.7, 0.09, 1.45, 0.04, comM, 0, 0.6, 1.33);
  const comLip = K.B(com, 1.72, 0.3, 0.06, comM, 0, 0.33, 2.07);
  const blanket = K.G(bed); K.RB(blanket, 1.66, 0.09, 0.34, 0.04, K.m('#e5b55a', { r: 1 }), 0, 0.69, 1.82); R.add('b_blanket', 'blanket', blanket);
  // "make the bed": messy = comforter twisted and pulled aside
  const messy = { x: 0.32, y: 0, z: 0.25, ry: 0.28 };
  R.add('b_comforter', 'comforter', com, { make: { type: 'toggle', labels: ['Make the bed', 'Mess up the bed'], full: true,
    apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); tw(eng, com.position, { x: v ? 0 : messy.x, z: v ? 0 : messy.z }, 600, opts); tw(eng, com.rotation, { y: v ? 0 : messy.ry }, 600, opts); tw(eng, p1.rotation, { z: v ? 0 : 0.3 }, 500, opts); } } }, { say: 'the comforter' });
  com.position.set(messy.x, 0, messy.z); com.rotation.y = messy.ry; p1.rotation.z = 0.3;
  // nightstand with drawer, lamp and alarm clock
  const ns = K.G(r, 1.25, 0, -2.25);
  const nsM = K.m('#8a6244', { r: 0.6 });
  K.B(ns, 0.5, 0.55, 0.42, nsM, 0, 0, 0);
  R.add('b_nightstand', 'nightstand', ns, {}, { say: 'the nightstand' });
  const dr = K.G(ns, 0, 0.32, 0.215); K.B(dr, 0.44, 0.17, 0.02, K.m('#9b7152', { r: 0.5 }), 0, 0, 0); K.B(dr, 0.42, 0.13, 0.38, nsM, 0, 0.02, -0.19); K.S(dr, 0.018, K.m('#d8c08a', { mt: 0.8, r: 0.3 }), 0, 0.085, 0.02);
  R.add('b_drawer', 'drawer', dr, { open: A.slide(dr, 'z', 0.28) });
  const lamp = K.G(ns, -0.08, 0.55, 0.02);
  K.C(lamp, 0.07, 0.09, 0.04, K.m('#d9c7a8', { r: 0.4 }), 0, 0, 0); K.C(lamp, 0.012, 0.012, 0.28, K.m('#b89a6a', { mt: 0.8, r: 0.3 }), 0, 0.04, 0);
  const shadeM = K.m('#fff3dc', { e: '#ffcf87', ei: 0, r: 0.9, side: true }); K.C(lamp, 0.09, 0.15, 0.18, shadeM, 0, 0.27, 0, 20, true);
  const lampL = lampPoint(K, lamp, 0, 0.32, 0, '#ffc98a', 5);
  R.add('b_lamp', 'lamp', lamp, { on: A.power(v => { lampL.intensity = v ? 3.2 : 0; shadeM.emissiveIntensity = v ? 0.9 : 0; }) }, { say: 'the bedside lamp' });
  const clk = K.G(ns, 0.14, 0.55, 0.04, -0.3);
  K.RB(clk, 0.16, 0.09, 0.07, 0.015, K.m('#2c2c34', { r: 0.4 }), 0, 0, 0);
  const disp = screenTex(K, 'clock', 128, 64, (g, w, h, txt, on) => { g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, w, h); g.fillStyle = on ? '#ff4d4d' : '#ff7a5c'; g.font = 'bold 40px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, w / 2, h / 2 + 2); });
  const dispMesh = K.P(clk, 0.13, 0.06, K.m('#ffffff', { basic: true, map: disp.tex, tm: false }), 0, 0.045, 0.0355);
  let ringing = false, alarmTime = '';
  const showTime = () => { const d = new Date(); disp.draw(alarmTime && !ringing ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, ringing); };
  showTime();
  let ringT = 0;
  R.add('b_clock', 'alarm-clock', clk, {
    alarm: { type: 'toggle', labels: ['Let it ring', 'Turn off the alarm'], full: true, apply(v, o, eng, opts) { ringing = v; showTime(); } },
    set: A.once('Set the alarm', (o, eng) => { alarmTime = '07:00'; disp.draw('07:00', false); setTimeout(showTime, 1800); if (eng) bob(eng, clk, 0.02, 2); }, { s: 'beep' }),
    snooze: A.once('Hit snooze', (o, eng) => { if (eng) eng.act('b_clock', 'alarm', false); }, { s: 'click', needs: o => o.st.alarm, needsMsg: 'not-ringing' }),
  }, { say: 'the alarm clock' });
  R.tick((dt, t) => { if (ringing) { ringT += dt; clk.rotation.z = Math.sin(t * 40) * 0.06; if (ringT > 0.9) { ringT = 0; sound.one('alarm'); } } else clk.rotation.z = 0; if (Math.floor(t) % 20 === 0 && !ringing && t % 1 < dt) showTime(); });
  // slippers
  const sl = K.G(r, 0.95, 0, -0.95, 0.2); const slM = K.m('#d98ca0', { r: 1 });
  for (const sx of [-0.07, 0.07]) { K.RB(sl, 0.1, 0.05, 0.26, 0.025, slM, sx, 0, 0); K.RB(sl, 0.1, 0.05, 0.12, 0.025, K.m('#f4d9e0', { r: 1 }), sx, 0.03, -0.06); }
  K.merge(sl);
  R.add('b_slippers', 'slippers', sl, { take: A.take(sl, new THREE.Vector3(0.55, 0, 0.6), { labels: ['Put on your slippers', 'Take off your slippers'], full: true, hide: true }) }, { say: 'your slippers' });
  // rug
  const rug = K.G(r, 0, 0.004, 0.15); K.B(rug, 2, 0.012, 1.3, K.m('#ffffff', { map: K.tex.rug('#c9b6e4', '#6d55a8', '#f4e6c8'), r: 1 }), 0, 0, 0);
  R.add('b_rug', 'rug', rug);
  // dresser (left wall) with 3 drawers; pajamas in the top one; mirror above
  const ds = K.G(r, -2.25, 0, 1.0, Math.PI / 2); const dsM = K.m('#ece6dc', { r: 0.5 });
  K.B(ds, 1.2, 0.86, 0.48, dsM, 0, 0, 0); R.add('b_dresser', 'dresser', ds, {}, { say: 'the dresser' });
  const drawers = [];
  for (let i = 0; i < 3; i++) {
    const dg = K.G(ds, 0, 0.08 + i * 0.26, 0.245);
    K.B(dg, 1.12, 0.23, 0.02, K.m('#f6f2ea', { r: 0.45 }), 0, 0, 0); K.B(dg, 1.08, 0.2, 0.42, dsM, 0, 0.01, -0.21);
    K.B(dg, 0.2, 0.025, 0.03, K.m('#b9a27a', { mt: 0.8, r: 0.3 }), 0, 0.11, 0.02);
    drawers.push(dg);
  }
  const pj = K.G(drawers[2], 0, 0.04, -0.2); K.RB(pj, 0.38, 0.08, 0.28, 0.03, K.m('#7fb3e0', { map: K.tex.stripes('#7fb3e0', '#f2f6ff'), r: 1 }), -0.15, 0, 0);
  R.add('b_drawer0', 'drawer', drawers[0], { open: A.slide(drawers[0], 'z', 0.3) });
  R.add('b_drawer1', 'drawer', drawers[1], { open: A.slide(drawers[1], 'z', 0.3) });
  R.add('b_drawer2', 'drawer', drawers[2], { open: A.slide(drawers[2], 'z', 0.32) }, { say: 'the top drawer' });
  R.add('b_pajamas', 'pajamas', pj, { take: A.take(pj, new THREE.Vector3(-0.15, 0.95, 0.6), { labels: ['Take out your pajamas', 'Put them back'], full: true, hide: true, needs: () => R.objects.find(o => o.id === 'b_drawer2').st.open, needsMsg: 'closed' }) }, { say: 'your pajamas' });
  const mir = K.G(r, -2.47, 1.05, 1.0, Math.PI / 2);
  K.B(mir, 0.82, 1.02, 0.03, K.m('#c9b08a', { r: 0.4, mt: 0.5 }), 0, 0, 0);
  K.P(mir, 0.74, 0.94, K.m('#dfe9f2', { r: 0.02, mt: 1 }), 0, 0.51, 0.017);
  R.add('b_mirror', 'mirror', mir);
  // closet (right wall), two doors, hangers inside
  const cl = K.G(r, 2.18, 0, 0.55, -Math.PI / 2);
  const clM = K.m('#f1ece4', { r: 0.5 });
  K.B(cl, 1.5, 2.3, 0.02, clM, 0, 0, -0.29); K.B(cl, 0.03, 2.3, 0.6, clM, -0.75, 0, 0); K.B(cl, 0.03, 2.3, 0.6, clM, 0.75, 0, 0); K.B(cl, 1.5, 0.03, 0.6, clM, 0, 2.27, 0); K.B(cl, 1.5, 0.03, 0.6, clM, 0, 0, 0);
  K.C(cl, 0.012, 0.012, 1.44, K.m('#b8bcc2', { mt: 0.9, r: 0.3 }), 0, 1.82, 0).rotation.z = Math.PI / 2;
  cl.children[cl.children.length - 1].position.set(0, 1.82, 0);
  const shirtCols = ['#e07a5f', '#3d5a80', '#f2cc8f', '#81b29a', '#ffffff'];
  const hangers = K.G(cl);
  for (let i = 0; i < 5; i++) {
    const hx = -0.55 + i * 0.27; const hg = K.G(hangers, hx, 1.82, 0);
    T(K, hg, 0.025, 0.005, K.m('#c9a76b', { r: 0.4 }), 0, 0.02, 0, Math.PI * 1.4, 0, Math.PI / 2);
    K.B(hg, 0.012, 0.012, 0.4, K.m('#c9a76b'), 0, -0.07, 0);
    K.RB(hg, 0.07, 0.62, 0.42, 0.03, K.m(shirtCols[i], { r: 0.95 }), 0, -0.72, 0);
  }
  R.add('b_hanger', 'hanger', hangers);
  const dl = doorLeaf(K, cl, 0.74, 2.24, '#f7f3ec', -0.74, 0.3, 1, '#b9a27a');
  const dr2 = doorLeaf(K, cl, 0.74, 2.24, '#f7f3ec', 0.74, 0.3, -1, '#b9a27a');
  dl.leaf.position.y = 0.02 + 1.12; dr2.leaf.position.y = 0.02 + 1.12;
  const clDoors = K.G(cl); clDoors.add(dl.pivot); clDoors.add(dr2.pivot);
  K.merge(cl);
  R.add('b_closet', 'closet', cl, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, v ? 'door' : 'doorClose'); tw(eng, dl.pivot.rotation, { y: v ? -1.7 : 0 }, 650, opts); tw(eng, dr2.pivot.rotation, { y: v ? 1.7 : 0 }, 650, opts); } } }, { say: 'the closet' });
  // curtains over the window (left wall)
  const cur = K.G(r, -2.4, 0, -0.95, Math.PI / 2); const curM = K.m('#5e4b8b', { r: 1, side: true });
  const cL = K.G(cur, -0.62, 0, 0), cR = K.G(cur, 0.62, 0, 0);
  for (const [cg, dir] of [[cL, 1], [cR, -1]]) for (let i = 0; i < 4; i++) K.B(cg, 0.16, 1.9, 0.04 + (i % 2) * 0.02, curM, dir * (i * 0.15 + 0.08), 0.55, (i % 2) * 0.02);
  K.merge(cL); K.merge(cR);
  K.C(cur, 0.015, 0.015, 1.9, K.m('#b9a27a', { mt: 0.8 }), 0, 2.45, 0).rotation.z = Math.PI / 2; cur.children[cur.children.length - 1].position.set(0, 2.47, 0);
  R.add('b_curtains', 'curtains', cur, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); tw(eng, cL.scale, { x: v ? 1 : 1.55 }, 700, opts); tw(eng, cR.scale, { x: v ? 1 : 1.55 }, 700, opts); } } }, { say: 'the curtains' });
  R.objects.find(o => o.id === 'b_curtains').st.open = true;
  // ceiling fan with light kit
  const fan = K.G(r, 0, 2.7, 0.2);
  K.C(fan, 0.02, 0.02, 0.3, K.m('#c8c3ba', { mt: 0.6, r: 0.4 }), 0, -0.3, 0);
  K.C(fan, 0.13, 0.13, 0.12, K.m('#d8d3ca', { mt: 0.4, r: 0.4 }), 0, -0.42, 0);
  const blades = K.G(fan, 0, -0.38, 0); const bm = K.m('#a77a52', { r: 0.6 });
  for (let i = 0; i < 5; i++) { const bg = K.G(blades, 0, 0, 0, (i / 5) * Math.PI * 2); K.B(bg, 0.14, 0.012, 0.56, bm, 0, 0, 0.42); }
  R.add('b_fan', 'ceiling-fan', fan, { on: A.power(() => {}, { loop: 'fan' }) }, { say: 'the ceiling fan', labelY: 2.15 });
  R.tick((dt) => { const o = R.objects.find(x => x.id === 'b_fan'); o.spd = (o.spd || 0) + ((o.st.on ? 7 : 0) - (o.spd || 0)) * Math.min(1, dt * 1.2); blades.rotation.y += o.spd * dt; });
  R.cfg.p = 'b';
  R.ceilingLight(0, 0.2, { i: 10 });
  R.lightSwitch(-0.78, 1.15, 2.44);
  // switch the light on at start (evening)
  R.startStates = { b_light: { on: true }, b_lamp: { on: true } };
}
function T(K, p, R_, r, mat, x, y, z, arc, rx, ry) { return K.T(p, R_, r, mat, x, y, z, arc, rx, ry); }

// ================================================================ KITCHEN
function kitchen(K, R) {
  const { THREE } = K;
  R.lights('morning', [-1, 5, -6]);
  R.shell({ w: 5.2, d: 5, h: 2.7, yaw: 0.1, door: 0.5, floor: K.m('#ffffff', { map: K.tex.tiles('#d7d2c8', '#bfb7aa', 2, [4, 4]), r: 0.5 }),
    wall: K.m('#f3ebdd', { map: K.tex.noise('#f3ebdd', [3, 2], 0.02), r: 0.9 }),
    windows: [{ side: 'back', c: -0.75, y: 1.15, w: 1.1, h: 1.0, view: 'day', id: 'k_window' }] });
  R.ambient = ['fridge'];
  const r = R.root;
  const cabM = K.m('#3f6e73', { r: 0.55 }), topM = K.m('#e9e5de', { map: K.tex.noise('#e9e5de', [2, 1], 0.05), r: 0.3 }), steel = K.m('#c9ced3', { mt: 0.85, r: 0.28 }), darkSteel = K.m('#2f3338', { mt: 0.6, r: 0.35 });
  // backsplash tiles
  K.B(r, 4.35, 0.6, 0.01, K.m('#ffffff', { map: K.tex.tiles('#ffffff', '#c9d3d6', 6, [8, 1]), r: 0.25 }), 0.425, 0.92, -2.495);
  // ----- fridge (back-left)
  const fr = K.G(r, -2.16, 0, -2.13);
  const frM = K.m('#e8ecef', { mt: 0.3, r: 0.3 });
  K.B(fr, 0.86, 1.86, 0.02, frM, 0, 0, -0.36); K.B(fr, 0.02, 1.86, 0.74, frM, -0.42, 0, 0); K.B(fr, 0.02, 1.86, 0.74, frM, 0.42, 0, 0); K.B(fr, 0.86, 0.02, 0.74, frM, 0, 1.84, 0); K.B(fr, 0.86, 0.06, 0.74, frM, 0, 0, 0);
  const inner = K.m('#f7fbff', { r: 0.4, e: '#eaf4ff', ei: 0 });
  K.B(fr, 0.8, 1.76, 0.01, inner, 0, 0.06, -0.34);
  for (const yy of [0.55, 0.95, 1.35]) K.B(fr, 0.8, 0.012, 0.6, K.m('#e3f1ff', { o: 0.5, r: 0.1 }), 0, yy, -0.02);
  // food inside
  const milk = K.G(fr, -0.2, 0.96, 0.0);
  K.B(milk, 0.1, 0.2, 0.1, K.m('#ffffff', { r: 0.6 }), 0, 0, 0); K.B(milk, 0.101, 0.07, 0.101, K.m('#3b7dd8', { r: 0.6 }), 0, 0.09, 0);
  const roof = K.B(milk, 0.08, 0.05, 0.1, K.m('#ffffff'), 0, 0.2, 0); roof.rotation.z = Math.PI / 4; roof.scale.set(0.7, 0.7, 1);
  const eggs = K.G(fr, 0.15, 0.56, 0.02);
  K.B(eggs, 0.3, 0.05, 0.12, K.m('#c9b48f', { r: 0.95 }), 0, 0, 0);
  for (let i = 0; i < 6; i++) K.S(eggs, 0.025, K.m('#f3e6cf', { r: 0.6 }), -0.11 + (i % 3) * 0.11 * 1, 0.07, (i < 3 ? -0.03 : 0.03), 1, 1.25, 1);
  K.B(fr, 0.16, 0.12, 0.14, K.m('#e05a47', { r: 0.4 }), 0.18, 1.36, -0.05); K.C(fr, 0.06, 0.06, 0.18, K.m('#3e9a4a', { r: 0.4 }), -0.22, 0.56, -0.08);
  K.merge(fr); K.merge(eggs);
  const frDoor = K.G(fr, 0.42, 0, 0.37);
  K.RB(frDoor, 0.86, 1.8, 0.06, 0.02, frM, -0.43, 0.06, 0.03);
  K.B(frDoor, 0.03, 0.7, 0.04, steel, -0.8, 0.8, 0.08);
  for (const yy of [0.4, 0.9, 1.4]) K.B(frDoor, 0.7, 0.1, 0.08, K.m('#dfeefb', { o: 0.7 }), -0.43, yy, -0.04);
  const fridge = R.add('k_fridge', 'refrigerator', fr, { open: A.hinge(frDoor, 'y', 1.75, { s: 'door', sc: 'doorClose', after: (v) => { inner.emissiveIntensity = v ? 0.55 : 0; } }) }, { say: 'the fridge', focus: frDoor });
  const inFridge = () => fridge.st.open;
  R.add('k_milk', 'milk', milk, { take: A.take(milk, new THREE.Vector3(0.5, 0.92, 0.55), { labels: ['Take out the milk', 'Put the milk back'], full: true, needs: inFridge, needsMsg: 'closed' }) }, { say: 'the milk' });
  R.add('k_eggs', 'eggs', eggs, { take: A.take(eggs, new THREE.Vector3(0.9, 0.92, 0.5), { labels: ['Take out the eggs', 'Put the eggs back'], full: true, needs: inFridge, needsMsg: 'closed' }) }, { say: 'the eggs' });
  // ----- back counter run: sink cabinet, dishwasher, stove/oven, cabinet
  const run = K.G(r, 0, 0, -2.19);
  const counterTop = K.G(r);
  K.B(counterTop, 4.36, 0.04, 0.64, topM, 0.43, 0.9, -2.18);
  K.B(counterTop, 0.64, 0.04, 2.3, topM, 2.28, 0.9, -0.73);
  K.merge(counterTop);
  // lower cabinets
  const lower = (x, w) => { K.B(run, w - 0.02, 0.84, 0.58, cabM, x, 0.06, 0); K.B(run, 0.12, 0.012, 0.02, steel, x, 0.78, 0.3); };
  K.B(run, 4.36, 0.06, 0.55, K.m('#2a2a2a'), 0.43, 0, -0.02);
  lower(-1.45, 0.6); lower(-0.75, 0.8);
  lower(2.3, 0.62);
  // sink
  const sinkG = K.G(r, -0.75, 0.9, -2.18);
  const basin = K.B(sinkG, 0.62, 0.02, 0.42, steel, 0, 0.02, 0.0);
  K.B(sinkG, 0.6, 0.2, 0.02, steel, 0, -0.17, -0.2); K.B(sinkG, 0.6, 0.2, 0.02, steel, 0, -0.17, 0.2); K.B(sinkG, 0.02, 0.2, 0.4, steel, -0.3, -0.17, 0); K.B(sinkG, 0.02, 0.2, 0.4, steel, 0.3, -0.17, 0); K.B(sinkG, 0.6, 0.02, 0.4, K.m('#9aa1a7', { mt: 0.8, r: 0.3 }), 0, -0.18, 0);
  basin.visible = false; K.merge(sinkG);
  const sinkHit = K.B(sinkG, 0.6, 0.005, 0.4, K.m('#a7aeb4', { mt: 0.8, r: 0.25, o: 0.0 }), 0, 0.0, 0);
  R.add('k_sink', 'sink', sinkG, {}, { say: 'the sink' });
  const fau = K.G(r, -0.75, 0.94, -2.43);
  K.C(fau, 0.03, 0.035, 0.05, steel, 0, 0, 0); K.C(fau, 0.016, 0.016, 0.34, steel, 0, 0.04, 0);
  K.T(fau, 0.09, 0.016, steel, 0, 0.38, 0.09, Math.PI, 0, Math.PI / 2);
  K.C(fau, 0.016, 0.02, 0.07, steel, 0, 0.27, 0.18);
  K.B(fau, 0.016, 0.016, 0.1, steel, 0.06, 0.1, 0.03).rotation.x = 0.5;
  const streamMat = K.m('#bfe3ff', { o: 0.55, r: 0.05, e: '#9fd2ff', ei: 0.3 });
  const stream = K.C(fau, 0.012, 0.018, 0.42, streamMat, 0, -0.16, 0.18); stream.visible = false; stream.castShadow = false;
  K.merge(fau, [stream]);
  R.add('k_faucet', 'faucet', fau, { on: A.power(v => { stream.visible = v; }, { loop: 'water' }) }, { say: 'the faucet' });
  R.tick((dt, t) => { if (stream.visible) stream.scale.x = stream.scale.z = 1 + Math.sin(t * 30) * 0.15; });
  // dishwasher (right of sink)
  const dw = K.G(r, 0.05, 0.06, -2.17);
  K.B(dw, 0.6, 0.84, 0.02, darkSteel, 0, 0, -0.28); K.B(dw, 0.02, 0.84, 0.58, darkSteel, -0.29, 0, 0); K.B(dw, 0.02, 0.84, 0.58, darkSteel, 0.29, 0, 0);
  const rack = K.G(dw, 0, 0.12, 0);
  K.merge(dw); for (let i = 0; i < 5; i++) K.B(rack, 0.52, 0.01, 0.01, steel, 0, 0, -0.2 + i * 0.1); K.merge(rack);
  const dwPlates = K.G(rack, 0, 0.02, 0); for (let i = 0; i < 4; i++) K.C(dwPlates, 0.11, 0.11, 0.012, K.m('#fbfbfb'), -0.15 + i * 0.1, 0.1, 0).rotation.z = Math.PI / 2;
  K.merge(dwPlates); dwPlates.visible = false;
  const dwDoor = K.G(dw, 0, 0, 0.29);
  K.B(dwDoor, 0.6, 0.84, 0.03, steel, 0, 0, 0.015).position.y = 0.42; dwDoor.children[0].position.set(0, 0.42, 0.015);
  K.B(dwDoor, 0.45, 0.025, 0.03, darkSteel, 0, 0.76, 0.04);
  const dwLed = K.B(dwDoor, 0.04, 0.01, 0.005, K.m('#222', { e: '#33ff88', ei: 0 }), 0.22, 0.8, 0.033);
  const dwDoorWrap = dwDoor;
  R.add('k_dishwasher', 'dishwasher', dw, {
    open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, v ? 'drawer' : 'doorClose'); tw(eng, dwDoorWrap.rotation, { x: v ? 1.45 : 0 }, 600, opts); tw(eng, rack.position, { z: v ? 0.32 : 0 }, 600, opts); } },
    on: A.power((v) => { dwLed.material.emissiveIntensity = v ? 2 : 0; }, { loop: 'washer' }),
  }, { say: 'the dishwasher', focus: dwDoor });
  // stove + oven
  const st = K.G(r, 1.18, 0, -2.17);
  K.B(st, 0.76, 0.9, 0.6, K.m('#e7e9eb', { mt: 0.35, r: 0.35 }), 0, 0, 0);
  K.B(st, 0.76, 0.02, 0.6, K.m('#1c1d20', { r: 0.15, mt: 0.2 }), 0, 0.9, 0);
  K.B(st, 0.76, 0.14, 0.05, K.m('#e7e9eb', { mt: 0.35, r: 0.35 }), 0, 0.92, -0.28);
  const burners = [], burnerMats = [];
  for (const [bx, bz] of [[-0.18, 0.12], [0.18, 0.12], [-0.18, -0.15], [0.18, -0.15]]) {
    const bmat = K.m('#2c2c2c', { r: 0.6 }).clone(); burnerMats.push(bmat);
    const b = K.T(st, 0.075, 0.012, bmat, bx, 0.925, bz, Math.PI * 2, Math.PI / 2); burners.push(b);
    K.T(st, 0.04, 0.008, bmat, bx, 0.925, bz, Math.PI * 2, Math.PI / 2);
  }
  const knobs = K.G(st); for (let i = 0; i < 4; i++) K.C(knobs, 0.025, 0.025, 0.03, K.m('#1f1f22', { r: 0.4 }), -0.27 + i * 0.18, 0.98, -0.235).rotation.x = Math.PI / 2;
  K.merge(knobs);
  const glow = v => burnerMats[0].emissive && (burnerMats[0].emissive.set(v ? '#ff3b10' : '#000000'), burnerMats[0].emissiveIntensity = v ? 1.4 : 0);
  const glow3 = v => burnerMats[3].emissive && (burnerMats[3].emissive.set(v ? '#ff3b10' : '#000000'), burnerMats[3].emissiveIntensity = v ? 1.2 : 0);
  const glow2 = v => burnerMats[2].emissive && (burnerMats[2].emissive.set(v ? '#ff3b10' : '#000000'), burnerMats[2].emissiveIntensity = v ? 1.2 : 0);
  const burnerGroup = K.G(st); burners.forEach(b => burnerGroup.attach(b));
  R.add('k_burner', 'burner', burnerGroup, {}, { say: 'the burner' });
  R.add('k_stove', 'stove', st, { on: A.power(v => { glow(v); }) }, { say: 'the stove' });
  const ovDoor = K.G(st, 0, 0.08, 0.3);
  K.B(ovDoor, 0.7, 0.6, 0.03, K.m('#e7e9eb', { mt: 0.35, r: 0.35 }), 0, 0, 0.015);
  const ovWin = K.m('#16181b', { r: 0.1, mt: 0.3, e: '#ff8a2a', ei: 0 }); K.B(ovDoor, 0.5, 0.3, 0.005, ovWin, 0, 0.17, 0.032);
  K.B(ovDoor, 0.55, 0.025, 0.03, steel, 0, 0.55, 0.05);
  K.merge(st);
  R.add('k_oven', 'oven', ovDoor, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, v ? 'drawer' : 'doorClose'); tw(eng, ovDoor.rotation, { x: v ? 1.4 : 0 }, 600, opts); } },
    on: A.power(v => { ovWin.emissiveIntensity = v ? 0.9 : 0; }, { labels: ['Preheat the oven', 'Turn off the oven'], full: true }) }, { say: 'the oven' });
  // pan, pot, kettle on the stove
  const pan = K.G(st, -0.18, 0.935, 0.12);
  K.C(pan, 0.12, 0.1, 0.04, K.m('#2d2f33', { r: 0.4, mt: 0.5 }), 0, 0, 0);
  K.B(pan, 0.22, 0.02, 0.03, K.m('#1d1d1f', { r: 0.5 }), 0.22, 0.03, 0);
  R.add('k_pan', 'frying-pan', pan, {}, { say: 'the frying pan' });
  const pot = K.G(st, 0.18, 0.935, -0.15);
  K.C(pot, 0.11, 0.1, 0.16, K.m('#b7bdc3', { mt: 0.85, r: 0.25 }), 0, 0, 0);
  K.C(pot, 0.115, 0.115, 0.015, K.m('#9aa0a6', { mt: 0.9, r: 0.25 }), 0, 0.16, 0); K.S(pot, 0.02, K.m('#1d1d1f'), 0, 0.19, 0);
  const steamM = K.m('#ffffff', { o: 0.35, r: 1 });
  const steam = K.G(pot, 0, 0.2, 0); for (let i = 0; i < 6; i++) K.S(steam, 0.03, steamM, 0, i * 0.06, 0); steam.visible = false;
  R.add('k_pot', 'pot', pot, { on: A.power(v => { steam.visible = v; glow3(v); }, { labels: ['Let it simmer', 'Turn it off'], full: true }) }, { say: 'the pot' });
  const ket = K.G(st, -0.18, 0.935, -0.15);
  K.S(ket, 0.1, K.m('#d6473a', { r: 0.3 }), 0, 0.09, 0, 1, 0.9, 1); K.C(ket, 0.06, 0.09, 0.04, K.m('#d6473a', { r: 0.3 }), 0, 0, 0);
  K.T(ket, 0.06, 0.01, K.m('#1d1d1f'), 0, 0.2, 0, Math.PI, 0, Math.PI / 2);
  K.C(ket, 0.012, 0.022, 0.11, K.m('#d6473a', { r: 0.3 }), 0.1, 0.06, 0).rotation.z = -0.9;
  const ksteam = K.G(ket, 0.16, 0.13, 0); for (let i = 0; i < 5; i++) K.S(ksteam, 0.025, steamM, i * 0.04, i * 0.05, 0); ksteam.visible = false;
  R.add('k_kettle', 'kettle', ket, { on: A.power(v => { ksteam.visible = v; glow2(v); }, { labels: ['Put the kettle on', 'Take the kettle off'], full: true, loop: 'kettle' }) }, { say: 'the kettle' });
  R.tick((dt, t) => { for (const sg of [steam, ksteam]) if (sg.visible) sg.children.forEach((s, i) => { const k = ((t * 0.6 + i / sg.children.length) % 1); s.position.y = k * 0.35; s.scale.setScalar(0.6 + k * 1.4); s.material.opacity = 0.35 * (1 - k); }); });
  lower(1.95 - 0.08, 0.68);
  // upper cabinets with doors; bowls inside cabinet1, glasses inside cabinet2
  const up = (id, x) => {
    const g = cabinetBox(K, r, x, 1.5, -2.33, 0.7, 0.75, 0.34, '#4a7c80', { shelves: 2 });
    const d = doorLeaf(K, g, 0.68, 0.73, '#4a7c80', -0.34, 0.17, 1, '#dfe3e6'); d.leaf.position.y = 0.37;
    const ob = R.add(id, 'cabinet', g, { open: A.hinge(d.pivot, 'y', -1.9) }, { say: 'the cabinet', focus: d.leaf });
    return { g, ob };
  };
  const cab1 = up('k_cabinet1', 0.55), cab2 = up('k_cabinet2', 1.27); up('k_cabinet3', 1.99);
  const glassM = K.m('#dff4ff', { o: 0.35, r: 0.05 });
  for (let i = 0; i < 4; i++) K.C(cab2.g, 0.035, 0.03, 0.12, glassM, -0.2 + i * 0.13, 0.4, 0);
  const plateStack = K.G(cab2.g, 0, 0.02, 0); for (let i = 0; i < 5; i++) K.C(plateStack, 0.12, 0.1, 0.012, K.m('#fbfbfb', { r: 0.3 }), 0, i * 0.015, 0);
  // bowls on the counter by the sink -> put away into cabinet1
  const bowls = K.G(r, -0.15, 0.92, -2.05);
  for (let i = 0; i < 3; i++) K.C(bowls, 0.09, 0.055, 0.06, K.m('#f3c969', { r: 0.4 }), 0, i * 0.035, 0, 20, false);
  const cabWorld = new THREE.Vector3(0.55, 1.54, -2.33);
  R.add('k_bowl', 'bowl', bowls, { take: A.take(bowls, cabWorld, { labels: ['Put the bowls away', 'Take the bowls out'], full: true, needs: () => cab1.ob.st.open, needsMsg: 'closed' }) }, { say: 'the bowls' });
  // right counter: microwave, toaster, cutting board, bread, knife, spatula crock
  lower(2.3, 0.62);
  const rc = K.G(r, 2.3, 0, -0.73); K.B(rc, 0.58, 0.84, 2.28, cabM, 0, 0.06, 0); K.B(rc, 0.58, 0.06, 2.25, K.m('#2a2a2a'), -0.02, 0, 0);
  for (let i = 0; i < 3; i++) K.B(rc, 0.02, 0.012, 0.12, steel, -0.3, 0.78, -0.75 + i * 0.75);
  R.add('k_counter', 'counter', counterTop, { wipe: A.once('Wipe down the counter', (o, eng) => { if (eng) { const cloth = K.B(r, 0.2, 0.02, 0.14, K.m('#5aa0d8', { r: 1 }), 2.2, 0.92, -1.6); let k = 0; const go = () => { if (k > 5) { cloth.removeFromParent(); return; } eng.tween(cloth.position, { z: k % 2 ? -1.6 : -0.6 }, 260, go); k++; }; go(); } }, { s: 'sweep' }) }, { say: 'the counter' });
  const mw = K.G(r, 2.32, 0.92, -1.45, -Math.PI / 2);
  K.B(mw, 0.52, 0.3, 0.38, K.m('#2b2e33', { mt: 0.4, r: 0.35 }), 0, 0, 0);
  K.B(mw, 0.13, 0.26, 0.005, K.m('#111318'), 0.18, 0.02, 0.192);
  for (let i = 0; i < 6; i++) K.B(mw, 0.02, 0.012, 0.004, K.m('#cfd6dd'), 0.15 + (i % 3) * 0.03, 0.18 - Math.floor(i / 3) * 0.04, 0.196);
  const mwGlow = K.m('#3a3320', { e: '#ffe7a8', ei: 0 }); K.B(mw, 0.3, 0.24, 0.005, mwGlow, -0.06, 0.03, -0.17);
  const plateIn = K.C(mw, 0.12, 0.12, 0.01, K.m('#e9f2f2', { o: 0.7 }), -0.06, 0.03, 0);
  const mwDoor = K.G(mw, -0.26, 0, 0.19);
  K.B(mwDoor, 0.38, 0.28, 0.02, K.m('#1a1c20', { r: 0.15, mt: 0.3 }), 0.19, 0.01, 0.0);
  K.B(mwDoor, 0.02, 0.2, 0.03, steel, 0.34, 0.05, 0.02);
  let mwT = 0;
  const micro = R.add('k_microwave', 'microwave', mw, {
    open: A.hinge(mwDoor, 'y', -1.6, { s: 'click', sc: 'click' }),
    on: A.power((v, o, eng, opts) => { mwGlow.emissiveIntensity = v ? 0.9 : 0; mwT = v ? 6 : 0; }, { loop: 'microwave' }),
  }, { say: 'the microwave' });
  R.tick(dt => { if (micro.st.on) { plateIn.rotation.y += dt * 1.5; mwT -= dt; if (mwT <= 0 && R.engine) { R.engine.act('k_microwave', 'on', false); sound.one('ding'); } } });
  const ts = K.G(r, 2.35, 0.92, -0.55, -Math.PI / 2);
  K.RB(ts, 0.28, 0.2, 0.17, 0.04, K.m('#e8e3d8', { mt: 0.5, r: 0.3 }), 0, 0, 0);
  K.B(ts, 0.2, 0.012, 0.03, K.m('#1d1d1f'), 0, 0.2, -0.035); K.B(ts, 0.2, 0.012, 0.03, K.m('#1d1d1f'), 0, 0.2, 0.035);
  const lever = K.B(ts, 0.03, 0.02, 0.04, K.m('#1d1d1f'), 0.15, 0.15, 0);
  const toast = K.G(ts, 0, 0.12, 0); const toastM = K.m('#d9a35c', { r: 0.9 });
  K.B(toast, 0.13, 0.12, 0.018, toastM, 0, 0, -0.035); K.B(toast, 0.13, 0.12, 0.018, toastM, 0, 0, 0.035); toast.visible = false;
  R.add('k_toaster', 'toaster', ts, { toast: A.once('Make toast', (o, eng) => {
    toast.visible = true; toast.position.y = 0.04; lever.position.y = 0.06;
    if (eng) setTimeout(() => { sound.one('pop'); toastM.color.set('#b0783a'); eng.tween(toast.position, { y: 0.17 }, 180); eng.tween(lever.position, { y: 0.15 }, 180); }, 2600);
    else { toast.position.y = 0.17; lever.position.y = 0.15; }
  }, { s: 'click' }) }, { say: 'the toaster' });
  const bd = K.G(r, 2.32, 0.92, 0.05, -Math.PI / 2);
  K.RB(bd, 0.42, 0.025, 0.28, 0.01, K.m('#c79a62', { r: 0.6 }), 0, 0, 0);
  R.add('k_board', 'cutting-board', bd, {}, { say: 'the cutting board' });
  const bread = K.G(bd, -0.06, 0.025, 0);
  K.RB(bread, 0.2, 0.1, 0.12, 0.04, K.m('#cf9450', { r: 0.9 }), 0, 0, 0);
  for (let i = 0; i < 2; i++) K.B(bread, 0.015, 0.1, 0.11, K.m('#f1dfbd', { r: 1 }), 0.12 + i * 0.022, 0, 0);
  R.add('k_bread', 'bread', bread, {}, { say: 'the bread' });
  const knife = K.G(bd, 0.12, 0.03, 0.07, 0.2);
  K.B(knife, 0.16, 0.004, 0.028, steel, 0.04, 0, 0); K.B(knife, 0.09, 0.016, 0.022, K.m('#2a2a2a'), -0.09, 0, 0);
  R.add('k_knife', 'knife', knife, {}, { say: 'the knife' });
  const crock = K.G(r, 1.75, 0.92, -2.3);
  K.C(crock, 0.06, 0.055, 0.14, K.m('#e8e2d4', { r: 0.4 }), 0, 0, 0);
  const spat = K.G(crock, 0.01, 0.1, 0, 0); K.C(spat, 0.008, 0.008, 0.22, K.m('#3a3a3a'), 0, 0, 0); K.B(spat, 0.07, 0.09, 0.006, K.m('#3a3a3a', { r: 0.5 }), 0, 0.22, 0); spat.rotation.z = 0.15;
  K.C(crock, 0.008, 0.008, 0.25, K.m('#b07a45'), -0.025, 0.1, 0.01).rotation.z = -0.2;
  R.add('k_spatula', 'spatula', spat, {}, { say: 'the spatula' });
  // table, chairs, plates, mug, glass, spoon, fork
  const tb = K.G(r, -1.35, 0, 0.75);
  const tw_ = K.m('#c49a6c', { map: K.tex.wood('#c49a6c', '#b88d60', [1, 1]), r: 0.55 });
  K.RB(tb, 1.3, 0.05, 0.85, 0.02, tw_, 0, 0.73, 0);
  for (const [a, b] of [[-0.58, -0.35], [0.58, -0.35], [-0.58, 0.35], [0.58, 0.35]]) K.B(tb, 0.06, 0.73, 0.06, K.m('#8d6640', { r: 0.6 }), a, 0, b);
  K.merge(tb);
  R.add('k_table', 'table', tb, {}, { say: 'the table' });
  const ch1 = chairMesh(K, r, -1.35, 0.05, 0), ch2 = chairMesh(K, r, -1.35, 1.45, Math.PI);
  const chairs = K.G(r); chairs.attach(ch1); chairs.attach(ch2);
  R.add('k_chair', 'chair', chairs, {}, { say: 'the chair' });
  const plates = K.G(tb, -0.25, 0.78, 0);
  for (const [px, pz] of [[0, -0.22], [0.5, 0.22]]) { K.C(plates, 0.13, 0.1, 0.018, K.m('#fbfbfb', { r: 0.25 }), px, 0, pz); K.C(plates, 0.09, 0.09, 0.004, K.m('#e9eef2', { r: 0.25 }), px, 0.018, pz); }
  K.merge(plates);
  R.add('k_plate', 'plate', plates, { take: A.take(plates, new THREE.Vector3(1.6, -0.35, -2.55), { labels: ['Load the plates into the dishwasher', 'Put the plates on the table'], full: true, hide: true, needs: () => R.objects.find(o => o.id === 'k_dishwasher').st.open, needsMsg: 'closed', after: v => { dwPlates.visible = v; } }) }, { say: 'the plates' });
  const mug = K.G(tb, 0.35, 0.755, -0.2);
  K.C(mug, 0.045, 0.04, 0.1, K.m('#e1584a', { r: 0.35 }), 0, 0, 0); K.T(mug, 0.03, 0.008, K.m('#e1584a', { r: 0.35 }), 0.05, 0.05, 0, Math.PI * 2, 0, 0);
  K.C(mug, 0.04, 0.04, 0.005, K.m('#4a2c1a', { r: 0.2 }), 0, 0.085, 0);
  R.add('k_mug', 'mug', mug, {}, { say: 'the mug' });
  const gl = K.G(tb, -0.05, 0.755, -0.05);
  K.C(gl, 0.035, 0.03, 0.12, glassM, 0, 0, 0); K.C(gl, 0.032, 0.029, 0.08, K.m('#fff7ea', { o: 0.85 }), 0, 0.005, 0);
  R.add('k_glass', 'glass', gl, {}, { say: 'the glass' });
  const spoon = K.G(tb, -0.07, 0.757, -0.22, 0.1);
  K.B(spoon, 0.012, 0.004, 0.13, steel, 0, 0, 0.03); K.S(spoon, 0.022, steel, 0, 0.004, -0.06, 1, 0.3, 1.4);
  R.add('k_spoon', 'spoon', spoon, {}, { say: 'the spoon' });
  const fork = K.G(tb, -0.43, 0.757, -0.22, -0.1);
  K.B(fork, 0.012, 0.004, 0.12, steel, 0, 0, 0.03); for (let i = 0; i < 4; i++) K.B(fork, 0.004, 0.004, 0.05, steel, -0.012 + i * 0.008, 0, -0.055); K.B(fork, 0.03, 0.004, 0.015, steel, 0, 0, -0.03); K.merge(fork);
  R.add('k_fork', 'fork', fork, {}, { say: 'the fork' });
  // trash can near the door
  const tc = K.G(r, 1.55, 0, 2.05);
  K.C(tc, 0.17, 0.15, 0.55, K.m('#c7ccd1', { mt: 0.85, r: 0.3 }), 0, 0, 0);
  const lid = K.G(tc, 0, 0.56, -0.17); K.C(lid, 0.175, 0.175, 0.03, K.m('#b5bbc1', { mt: 0.85, r: 0.3 }), 0, 0, 0.17);
  R.add('k_trash', 'trash-can', tc, { open: A.hinge(lid, 'x', -1.2, { s: 'click', sc: 'doorClose' }) }, { say: 'the trash can' });
  plant(K, r, -2.35, 0, 2.0, 1.4);
  K.merge(run); K.merge(rc);
  R.cfg.p = 'k';
  R.ceilingLight(0, 0, { i: 12 });
  R.lightSwitch(1.15, 1.15, 2.44);
}

// ================================================================ BATHROOM
function bathroom(K, R) {
  const { THREE } = K;
  R.lights('morning', [3, 5, -4]);
  R.shell({ w: 4, d: 4.4, h: 2.6, yaw: -0.55, door: -0.9, floor: K.m('#ffffff', { map: K.tex.tiles('#9fb8c4', '#e8eef0', 3, [5, 5]), r: 0.35 }),
    wall: K.m('#ffffff', { map: K.tex.tiles('#eef4f6', '#cbd9df', 6, [6, 4]), r: 0.3 }),
    windows: [{ side: 'back', c: 1.0, y: 1.75, w: 0.7, h: 0.55, view: 'day', id: 'ba_window' }] });
  R.ambient = ['drip'];
  const r = R.root, white = K.m('#fbfbfb', { r: 0.18 }), chrome = K.m('#d9dee3', { mt: 1, r: 0.15 });
  // bathtub along the back wall (left)
  const tub = K.G(r, -1.05, 0, -1.8);
  K.RB(tub, 1.75, 0.55, 0.78, 0.06, white, 0, 0, 0);
  K.B(tub, 1.55, 0.02, 0.58, K.m('#e7f0f3', { r: 0.15 }), 0, 0.36, 0);
  const water = K.B(tub, 1.5, 0.01, 0.55, K.m('#9fd4ee', { o: 0.55, r: 0.05 }), 0, 0.38, 0); water.visible = false; water.castShadow = false;
  const drain = K.G(tub, 0.6, 0.385, 0); K.C(drain, 0.03, 0.03, 0.006, chrome, 0, 0, 0);
  K.merge(tub, [water]);
  R.add('ba_drain', 'drain', drain, {}, { say: 'the drain' });
  R.add('ba_tub', 'bathtub', tub, { fill: { type: 'toggle', labels: ['Fill the bathtub', 'Drain the bathtub'], full: true, apply(v, o, eng, opts) { water.visible = true; snd(eng, opts, 'pour'); if (eng && !opts.instant) { sound.loop('water', v); setTimeout(() => sound.loop('water', false), 1800); } tw(eng, water.position, { y: v ? 0.52 : 0.38 }, 1800, opts, () => { if (!v) water.visible = false; }); } } }, { say: 'the bathtub' });
  // bottles on the tub edge
  const sh = bottle(K, r, -1.75, 0.55, -2.1, '#3a8fd1', 0.24, 0.04); R.add('ba_shampoo', 'shampoo', sh, {}, { say: 'the shampoo' });
  const co = bottle(K, r, -1.62, 0.55, -2.1, '#f0a2c0', 0.22, 0.038); R.add('ba_conditioner', 'conditioner', co, {}, { say: 'the conditioner' });
  // shower over the tub
  const shw = K.G(r, -1.75, 0, -2.18);
  K.C(shw, 0.012, 0.012, 1.3, chrome, 0, 0.75, 0);
  const head = K.G(shw, 0, 1.98, 0.08); K.C(head, 0.07, 0.04, 0.04, chrome, 0, 0, 0).rotation.x = -0.9; K.B(shw, 0.02, 0.02, 0.12, chrome, 0, 2.0, 0.04);
  K.C(shw, 0.03, 0.03, 0.06, chrome, 0, 1.1, 0.03).rotation.x = Math.PI / 2;
  const drops = K.G(shw, 0.15, 0, 0.35); const dropM = K.m('#cfeeff', { o: 0.6, r: 0.05 });
  for (let i = 0; i < 26; i++) { const dd = K.C(drops, 0.004, 0.004, 0.12, dropM, (K.rnd() - 0.5) * 0.25, K.rnd() * 1.4 + 0.5, (K.rnd() - 0.5) * 0.25); dd.castShadow = false; }
  drops.visible = false;
  R.add('ba_shower', 'shower', shw, { on: A.power(v => { drops.visible = v; }, { loop: 'shower' }) }, { say: 'the shower', focus: head });
  R.tick(dt => { if (drops.visible) for (const dd of drops.children) { dd.position.y -= dt * 4; if (dd.position.y < 0.45) dd.position.y = 1.9; } });
  // shower curtain on a rod
  K.C(r, 0.012, 0.012, 1.8, chrome, -1.05, 2.1, -1.38).rotation.z = Math.PI / 2;
  r.children[r.children.length - 1].position.set(-1.05, 2.1, -1.38);
  const curt = K.G(r, -1.05, 0, -1.38);
  const ctM = K.m('#ffffff', { map: K.tex.stripes('#f7fbfc', '#9ad0e4', [6, 1]), r: 0.8, side: true });
  const pleats = K.G(curt, -0.85, 0, 0);
  for (let i = 0; i < 10; i++) K.B(pleats, 0.18, 1.55, 0.015, ctM, i * 0.17 + 0.09, 0.55, (i % 2) * 0.03);
  K.merge(pleats);
  R.add('ba_curtain', 'shower-curtain', curt, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); tw(eng, pleats.scale, { x: v ? 0.22 : 1 }, 650, opts); } } }, { say: 'the shower curtain' });
  // bath mat
  const mat = K.G(r, -1.05, 0.004, -1.05); K.RB(mat, 0.85, 0.015, 0.5, 0.01, K.m('#6fb7cf', { r: 1 }), 0, 0, 0);
  R.add('ba_mat', 'bath-mat', mat);
  // toilet (back right)
  const to = K.G(r, 0.95, 0, -1.85);
  K.C(to, 0.17, 0.14, 0.38, white, 0, 0, 0.1);
  K.S(to, 0.21, white, 0, 0.36, 0.14, 1, 0.35, 1.25);
  K.RB(to, 0.42, 0.38, 0.18, 0.04, white, 0, 0.42, -0.12);
  const handle = K.B(to, 0.06, 0.015, 0.02, chrome, -0.16, 0.72, -0.02);
  const seat = K.T(to, 0.16, 0.025, white, 0, 0.44, 0.16, Math.PI * 2, Math.PI / 2); seat.scale.set(1, 1.2, 1);
  const lidG = K.G(to, 0, 0.46, -0.03); const lidM = K.S(lidG, 0.2, white, 0, 0, 0.19, 1, 0.08, 1.15);
  const bowlWater = K.C(to, 0.12, 0.12, 0.005, K.m('#bfe6f5', { o: 0.7 }), 0, 0.38, 0.16);
  K.merge(to, [handle, bowlWater]);
  R.add('ba_toilet', 'toilet', to, {
    open: A.hinge(lidG, 'x', -1.45, { s: 'click', sc: 'click', labels: ['Lift the lid', 'Put the lid down'] }),
    flush: A.once('Flush the toilet', (o, eng) => { if (eng) { wiggle(eng, handle, 'z', 0.4, 2, 120); let k = 0; const sp = () => { bowlWater.rotation.y += 0.6; if (k++ < 30) requestAnimationFrame(sp); }; sp(); } }, { s: 'flush' }),
  }, { say: 'the toilet' });
  R.objects.find(o => o.id === 'ba_toilet').acts.open.labels = ['Lift the lid', 'Put the lid down'];
  const tp = K.G(r, 1.97, 0.62, -1.55, -Math.PI / 2);
  K.B(tp, 0.16, 0.01, 0.06, chrome, 0, 0.06, 0); const roll = K.C(tp, 0.055, 0.055, 0.1, K.m('#ffffff', { r: 1 }), 0, 0, 0.06); roll.rotation.z = Math.PI / 2; roll.position.set(0, 0.04, 0.06);
  const sheet = K.B(tp, 0.1, 0.12, 0.003, K.m('#ffffff', { r: 1 }), 0, -0.1, 0.112);
  R.add('ba_tp', 'toilet-paper', tp, { pull: A.once('Pull some toilet paper', (o, eng) => { if (eng) { eng.tween(roll.rotation, { x: roll.rotation.x + 6 }, 600); eng.tween(sheet.scale, { y: 2.2 }, 600, () => eng.tween(sheet.scale, { y: 1 }, 300)); } }, { s: 'whoosh' }) }, { say: 'the toilet paper' });
  // vanity with sink, faucet, medicine cabinet (right wall)
  const va = K.G(r, 1.72, 0, 0.35, -Math.PI / 2);
  K.B(va, 1.0, 0.8, 0.5, K.m('#5c7f96', { r: 0.5 }), 0, 0, 0);
  K.B(va, 1.04, 0.05, 0.54, K.m('#f1f1ef', { r: 0.2 }), 0, 0.8, 0);
  const basin = K.S(va, 0.2, white, 0, 0.82, 0.03, 1, 0.3, 0.8);
  K.C(va, 0.15, 0.15, 0.005, K.m('#d7e7ee', { r: 0.1 }), 0, 0.855, 0.03);
  const vsink = K.G(va); vsink.attach(basin);
  R.add('ba_sink', 'sink', vsink, {}, { say: 'the sink' });
  const vf = K.G(va, 0, 0.85, -0.2);
  K.C(vf, 0.02, 0.025, 0.2, chrome, 0, 0, 0); K.B(vf, 0.03, 0.025, 0.12, chrome, 0, 0.18, 0.05);
  const vstream = K.C(vf, 0.008, 0.012, 0.16, K.m('#bfe3ff', { o: 0.55, e: '#9fd2ff', ei: 0.3 }), 0, 0.02, 0.1); vstream.visible = false;
  R.add('ba_faucet', 'faucet', vf, { on: A.power(v => { vstream.visible = v; }, { loop: 'water' }) }, { say: 'the faucet' });
  const mc = K.G(r, 1.93, 1.25, 0.35, -Math.PI / 2);
  K.B(mc, 0.62, 0.72, 0.14, K.m('#f2f2f0', { r: 0.35 }), 0, 0, 0);
  for (let i = 1; i < 3; i++) K.B(mc, 0.56, 0.01, 0.11, K.m('#e2e2e0'), 0, i * 0.24, 0);
  const flossG = K.G(mc, -0.14, 0.25, 0.0); K.RB(flossG, 0.06, 0.03, 0.06, 0.01, K.m('#4fc1c1', { r: 0.3 }), 0, 0, 0);
  const razor = K.G(mc, 0.12, 0.25, 0); K.B(razor, 0.02, 0.12, 0.02, K.m('#2e7bd6', { r: 0.4 }), 0, 0, 0); K.B(razor, 0.05, 0.02, 0.02, K.m('#e6eaee', { mt: 0.7 }), 0, 0.12, 0);
  K.B(mc, 0.1, 0.06, 0.05, K.m('#e0b04f'), 0.12, 0.49, 0);
  const mcDoor = K.G(mc, -0.31, 0, 0.075);
  K.B(mcDoor, 0.62, 0.72, 0.02, K.m('#e9eef2', { r: 0.4 }), 0.31, 0, 0.01);
  K.P(mcDoor, 0.56, 0.66, K.m('#dfe9f2', { r: 0.02, mt: 1 }), 0.31, 0.36, 0.021);
  R.add('ba_cabinet', 'medicine-cabinet', mc, { open: A.hinge(mcDoor, 'y', -1.6, { s: 'click', sc: 'click' }) }, { say: 'the medicine cabinet', focus: mcDoor });
  R.add('ba_mirror', 'mirror', mcDoor, {}, { say: 'the mirror' });
  const mcOpen = () => R.objects.find(o => o.id === 'ba_cabinet').st.open;
  R.add('ba_floss', 'dental-floss', flossG, { take: A.take(flossG, new THREE.Vector3(-0.1, -0.4, 0.4), { labels: ['Take the dental floss', 'Put it back'], full: true, needs: mcOpen, needsMsg: 'closed' }) }, { say: 'the dental floss' });
  R.add('ba_razor', 'razor', razor, {}, { say: 'the razor' });
  // things on the vanity top
  const cup = K.G(va, -0.38, 0.85, -0.12); K.C(cup, 0.04, 0.035, 0.1, K.m('#cde8f0', { o: 0.75, r: 0.1 }), 0, 0, 0);
  const tbG = K.G(cup, 0.0, 0.05, 0, 0); tbG.rotation.z = 0.25;
  K.C(tbG, 0.008, 0.008, 0.18, K.m('#e85d75', { r: 0.4 }), 0, 0, 0); K.B(tbG, 0.014, 0.03, 0.012, K.m('#ffffff', { r: 1 }), 0, 0.17, 0.008);
  R.add('ba_toothbrush', 'toothbrush', tbG, { brush: A.once('Brush your teeth', (o, eng) => { if (eng) wiggle(eng, tbG, 'x', 0.5, 8, 90); }, { s: 'sweep' }) }, { say: 'the toothbrush' });
  const tpaste = K.G(va, -0.28, 0.85, -0.05, 0.4);
  K.C(tpaste, 0.022, 0.03, 0.16, K.m('#ffffff', { r: 0.4 }), 0, 0, 0).rotation.z = Math.PI / 2; tpaste.children[0].position.set(0, 0.025, 0);
  K.C(tpaste, 0.014, 0.014, 0.025, K.m('#2c6fd1'), -0.09, 0.025, 0).rotation.z = Math.PI / 2;
  K.B(tpaste, 0.04, 0.05, 0.062, K.m('#2c6fd1', { r: 0.4 }), 0.075, 0.0, 0);
  R.add('ba_toothpaste', 'toothpaste', tpaste, {}, { say: 'the toothpaste' });
  const soap = K.G(va, 0.32, 0.85, -0.05); K.RB(soap, 0.1, 0.035, 0.065, 0.015, K.m('#f6b6c8', { r: 0.3 }), 0, 0, 0);
  R.add('ba_soap', 'soap', soap, {}, { say: 'the soap' });
  const comb = K.G(va, 0.2, 0.855, 0.12, 0.3);
  K.B(comb, 0.16, 0.008, 0.03, K.m('#1d1d1f', { r: 0.4 }), 0, 0, 0); for (let i = 0; i < 14; i++) K.B(comb, 0.004, 0.006, 0.03, K.m('#1d1d1f'), -0.07 + i * 0.011, 0, -0.03); K.merge(comb);
  R.add('ba_comb', 'comb', comb, { comb: A.once('Comb your hair', (o, eng) => { if (eng) wiggle(eng, comb, 'y', 0.6, 6, 110); }, { s: 'sweep' }) }, { say: 'the comb' });
  const hb = K.G(va, 0.42, 0.855, 0.14, -0.4);
  K.B(hb, 0.14, 0.03, 0.03, K.m('#7b5bd6', { r: 0.4 }), -0.06, 0, 0); K.RB(hb, 0.1, 0.04, 0.07, 0.02, K.m('#7b5bd6', { r: 0.4 }), 0.06, 0, 0);
  R.add('ba_hairbrush', 'hairbrush', hb, {}, { say: 'the hairbrush' });
  const hd = K.G(r, 1.5, 0.86, 0.92, 0.5);
  K.C(hd, 0.045, 0.05, 0.16, K.m('#f2f2f2', { r: 0.3 }), 0, 0.04, 0).rotation.z = Math.PI / 2; hd.children[0].position.set(0, 0.08, 0);
  K.C(hd, 0.02, 0.025, 0.12, K.m('#f2f2f2', { r: 0.3 }), 0.03, 0, 0);
  K.C(hd, 0.035, 0.035, 0.02, K.m('#333'), -0.09, 0.08, 0).rotation.z = Math.PI / 2;
  R.add('ba_hairdryer', 'hair-dryer', hd, { on: A.power((v, o, eng) => { if (v && eng) wiggle(eng, hd, 'x', 0.05, 6, 60); }, { loop: 'hairdryer' }) }, { say: 'the hair dryer' });
  // towel rack + towel (left wall)
  const rack = K.G(r, -1.94, 1.25, 0.45, Math.PI / 2);
  K.C(rack, 0.012, 0.012, 0.7, chrome, 0, 0, 0.05).rotation.z = Math.PI / 2; rack.children[0].position.set(0, 0, 0.06);
  K.B(rack, 0.03, 0.05, 0.08, chrome, -0.36, -0.02, 0.02); K.B(rack, 0.03, 0.05, 0.08, chrome, 0.36, -0.02, 0.02);
  R.add('ba_rack', 'towel-rack', rack, {}, { say: 'the towel rack' });
  const towel = K.G(rack, 0, 0, 0.06);
  K.B(towel, 0.5, 0.55, 0.03, K.m('#f2a65a', { r: 1 }), 0, -0.5, 0.02); K.B(towel, 0.5, 0.06, 0.05, K.m('#f2a65a', { r: 1 }), 0, -0.02, 0);
  R.add('ba_towel', 'towel', towel, { take: A.take(towel, new THREE.Vector3(0, -0.2, 1.0), { labels: ['Dry yourself with the towel', 'Hang it back up'], full: true, rot: { x: 0.4, y: 0, z: 0 } }) }, { say: 'the towel' });
  // scale
  const sc = K.G(r, 1.1, 0, 1.2, -0.3);
  K.RB(sc, 0.3, 0.04, 0.3, 0.03, K.m('#e9ecef', { r: 0.2 }), 0, 0, 0);
  const scr = screenTex(K, 'scale', 64, 32, (g, w, h, txt) => { g.fillStyle = '#111'; g.fillRect(0, 0, w, h); g.fillStyle = '#7dfc9a'; g.font = 'bold 22px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, w / 2, h / 2); });
  scr.draw('0.0'); K.P(sc, 0.1, 0.05, K.m('#fff', { basic: true, map: scr.tex, tm: false }), 0, 0.042, 0.06, 0, -Math.PI / 2);
  R.add('ba_scale', 'scale', sc, { weigh: A.once('Step on the scale', (o, eng) => { let k = 0; const go = () => { scr.draw((Math.min(130, k * 9)).toFixed(0) + ' lb'); if (k++ < 15) setTimeout(go, 60); }; go(); }, { s: 'beep' }) }, { say: 'the scale' });
  R.cfg.p = 'ba';
  R.ceilingLight(0, 0, { i: 12 });
  R.lightSwitch(-0.25, 1.15, 2.14);
  R.startStates = { ba_light: { on: true } };
}

// ================================================================ LIVING ROOM
function living(K, R) {
  const { THREE } = K;
  R.lights('evening', [5, 3, 1]);
  R.shell({ w: 5.4, d: 5.2, h: 2.7, yaw: 0.55, door: 1.5, floor: K.m('#a67a52', { map: K.tex.wood('#a77b52', '#946a43'), r: 0.6 }),
    wall: K.m('#e6dccd', { map: K.tex.noise('#e6dccd', [3, 2], 0.025), r: 0.9 }),
    windows: [{ side: 'right', c: 1.1, y: 0.85, w: 1.3, h: 1.4, view: 'dusk', id: 'l_window' }] });
  R.ambient = ['clock'];
  const r = R.root;
  // carpet
  const cp = K.G(r, -0.6, 0.004, 0.2); K.B(cp, 2.8, 0.012, 2.2, K.m('#ffffff', { map: K.tex.rug('#b9573f', '#f0d9a8', '#3e5c76'), r: 1 }), 0, 0, 0);
  R.add('l_carpet', 'carpet', cp);
  // couch facing the TV wall (right)
  const cm = K.m('#3f5f7a', { r: 0.95 });
  const couch = K.G(r, -2.15, 0, 0.2, Math.PI / 2);
  K.RB(couch, 2.1, 0.42, 0.88, 0.06, cm, 0, 0.08, 0);
  K.RB(couch, 2.1, 0.5, 0.22, 0.08, cm, 0, 0.45, -0.33);
  K.RB(couch, 0.2, 0.62, 0.88, 0.08, cm, -1.0, 0.08, 0); K.RB(couch, 0.2, 0.62, 0.88, 0.08, cm, 1.0, 0.08, 0);
  for (const sx of [-0.45, 0.45]) K.RB(couch, 0.86, 0.14, 0.62, 0.06, K.m('#4a6d8a', { r: 0.95 }), sx, 0.48, 0.08);
  for (const [a, b] of [[-0.95, 0.38], [0.95, 0.38], [-0.95, -0.38], [0.95, -0.38]]) K.C(couch, 0.025, 0.02, 0.08, K.m('#2a2a2a'), a, 0, b);
  K.merge(couch);
  R.add('l_couch', 'couch', couch, { sit: A.once('Sit on the couch', (o, eng) => { if (eng) { eng.tween(eng.camProxy, { x: -1.85, z: 0.2, y: 1.1 }, 1000); eng.lookAtPoint(new THREE.Vector3(2.5, 1.0, 0.2), 1000); } }, { s: 'whoosh' }) }, { say: 'the couch' });
  const cush = K.G(couch);
  K.RB(cush, 0.42, 0.4, 0.13, 0.06, K.m('#e2a84b', { r: 1 }), -0.65, 0.58, -0.18).rotation.x = -0.25;
  K.RB(cush, 0.42, 0.4, 0.13, 0.06, K.m('#c9614a', { r: 1 }), 0.65, 0.58, -0.18).rotation.x = -0.25;
  R.add('l_cushion', 'cushion', cush, {}, { say: 'the cushions' });
  // coffee table with remote, book
  const ct = K.G(r, -0.75, 0, 0.2);
  K.RB(ct, 0.7, 0.05, 1.2, 0.02, K.m('#5b3a26', { map: K.tex.wood('#6a4530', '#5c3a26', [1, 1]), r: 0.45 }), 0, 0.4, 0);
  for (const [a, b] of [[-0.3, -0.55], [0.3, -0.55], [-0.3, 0.55], [0.3, 0.55]]) K.B(ct, 0.05, 0.4, 0.05, K.m('#3d271a'), a, 0, b);
  K.merge(ct);
  R.add('l_table', 'coffee-table', ct, {}, { say: 'the coffee table' });
  const rem = K.G(ct, 0.1, 0.45, -0.25, 0.4);
  K.RB(rem, 0.05, 0.02, 0.17, 0.01, K.m('#1f2023', { r: 0.4 }), 0, 0, 0); K.C(rem, 0.008, 0.008, 0.004, K.m('#d33'), 0, 0.02, -0.06);
  for (let i = 0; i < 6; i++) K.C(rem, 0.006, 0.006, 0.004, K.m('#8a8f96'), -0.012 + (i % 2) * 0.024, 0.02, -0.02 + Math.floor(i / 2) * 0.025);
  R.add('l_remote', 'remote-control', rem, { take: A.take(rem, new THREE.Vector3(-0.05, 0.9, 0.55), { labels: ['Pick up the remote', 'Put the remote down'], full: true, rot: { x: -0.6, y: 0, z: 0 } }) }, { say: 'the remote' });
  const book = K.G(ct, -0.12, 0.45, 0.25, 0.3);
  K.B(book, 0.17, 0.035, 0.24, K.m('#2f6db5', { r: 0.6 }), 0, 0, 0); K.B(book, 0.16, 0.03, 0.23, K.m('#f5f0e4', { r: 0.9 }), 0.006, 0.002, 0);
  R.add('l_book', 'book', book, { take: A.take(book, new THREE.Vector3(0.1, 0.95, 0.7), { labels: ['Pick up the book', 'Put the book down'], full: true, rot: { x: -1.0, y: 0, z: 0 } }) }, { say: 'the book' });
  // TV on a stand (right wall) + speaker
  const tvs = K.G(r, 2.35, 0, 0.0, -Math.PI / 2);
  K.B(tvs, 1.6, 0.45, 0.42, K.m('#2d2f33', { r: 0.4 }), 0, 0, 0);
  const tv = K.G(tvs, 0, 0.45, -0.02);
  K.B(tv, 0.35, 0.02, 0.18, K.m('#1b1b1d'), 0, 0, 0); K.B(tv, 0.05, 0.12, 0.04, K.m('#1b1b1d'), 0, 0.02, 0);
  K.RB(tv, 1.36, 0.8, 0.05, 0.01, K.m('#111214', { r: 0.25, mt: 0.3 }), 0, 0.12, 0);
  const tvScr = screenTex(K, 'tv', 256, 150, (g, w, h, ch, vol, on) => {
    if (!on) { g.fillStyle = '#060708'; g.fillRect(0, 0, w, h); return; }
    const pal = [['#2d7dd2', '#97cc04', '#f45d01'], ['#ff595e', '#ffca3a', '#8ac926'], ['#1982c4', '#6a4c93', '#f8f9fa'], ['#264653', '#2a9d8f', '#e9c46a']][ch % 4];
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, pal[0]); gr.addColorStop(1, pal[1]); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = pal[2]; g.beginPath(); g.arc(w * 0.68, h * 0.42, 26, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, h - 26, w, 26); g.fillStyle = '#fff'; g.font = 'bold 15px sans-serif'; g.fillText('CH ' + (ch + 2), 10, h - 9);
    g.fillRect(w - 110, h - 16, vol * 9, 6);
  });
  const tvMat = K.m('#ffffff', { basic: true, map: tvScr.tex, tm: false });
  const screen = K.P(tv, 1.3, 0.74, tvMat, 0, 0.52, 0.026);
  K.merge(tv, [screen]);
  let ch = 0, vol = 6;
  const tvo = R.add('l_tv', 'tv', tv, {
    on: A.power((v) => { tvScr.draw(ch, vol, v); }, { loop: 'tv' }),
    channel: A.once('Change the channel', (o, eng) => { ch++; tvScr.draw(ch, vol, true); }, { s: 'click', needs: o => o.st.on, needsMsg: 'off' }),
    down: A.once('Turn down the volume', () => { vol = Math.max(0, vol - 3); tvScr.draw(ch, vol, true); sound.setSound(true); }, { s: 'click', needs: o => o.st.on, needsMsg: 'off' }),
    up: A.once('Turn up the volume', () => { vol = Math.min(10, vol + 3); tvScr.draw(ch, vol, true); }, { s: 'click', needs: o => o.st.on, needsMsg: 'off' }),
  }, { say: 'the TV', focus: screen });
  tvScr.draw(0, vol, false);
  R.tick((dt, t) => { if (tvo.st.on) { if (Math.floor(t * 2) % 6 === 0 && (t * 2) % 1 < dt * 2) tvScr.draw(ch, vol, true); } });
  const spk = K.G(tvs, 0.68, 0.45, 0.02);
  K.RB(spk, 0.14, 0.32, 0.14, 0.03, K.m('#2a2c30', { r: 0.6 }), 0, 0, 0);
  const spkLed = K.C(spk, 0.012, 0.012, 0.004, K.m('#111', { e: '#44aaff', ei: 0 }), 0, 0.27, 0.07); spkLed.rotation.x = Math.PI / 2;
  K.C(spk, 0.045, 0.045, 0.006, K.m('#111'), 0, 0.12, 0.07).rotation.x = Math.PI / 2;
  R.add('l_speaker', 'speaker', spk, {
    on: A.power(v => { spkLed.material.emissiveIntensity = v ? 2 : 0; }, { loop: 'music' }),
    up: A.once('Turn up the volume', (o, eng) => { if (eng) bob(eng, spk, 0.02, 2); }, { s: 'click', needs: o => o.st.on, needsMsg: 'off' }),
    down: A.once('Turn down the volume', (o, eng) => { if (eng) bob(eng, spk, 0.01, 1); }, { s: 'click', needs: o => o.st.on, needsMsg: 'off' }),
  }, { say: 'the speaker' });
  // blinds on the window (right wall)
  const bl = K.G(r, 2.62, 0, 1.1, -Math.PI / 2);
  const slats = K.G(bl, 0, 2.25, 0); const slM = K.m('#f3efe6', { r: 0.6 });
  for (let i = 0; i < 18; i++) { const s = K.B(slats, 1.36, 0.008, 0.05, slM, 0, -i * 0.078, 0); s.rotation.x = 0.4; }
  K.merge(slats);
  K.B(bl, 1.4, 0.05, 0.07, slM, 0, 2.26, 0);
  slats.scale.y = 0.12;
  R.add('l_blinds', 'blinds', bl, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); tw(eng, slats.scale, { y: v ? 0.12 : 1 }, 800, opts); } } }, { say: 'the blinds' });
  R.objects.find(o => o.id === 'l_blinds').st.open = true;
  // fireplace + mantel (back wall)
  const fp = K.G(r, -0.5, 0, -2.45);
  const brick = K.m('#a9573f', { map: K.tex.tiles('#a9573f', '#d9c8b4', 6, [3, 2]), r: 0.9 });
  K.B(fp, 1.5, 1.1, 0.3, brick, 0, 0, 0.1);
  K.B(fp, 0.8, 0.6, 0.12, K.m('#141210', { r: 0.9 }), 0, 0.12, 0.21);
  const logs = K.G(fp, 0, 0.14, 0.18); for (let i = 0; i < 3; i++) K.C(logs, 0.04, 0.04, 0.55, K.m('#5a3a22'), 0, i * 0.03, (i - 1) * 0.05).rotation.z = Math.PI / 2 + (i - 1) * 0.15;
  K.merge(logs);
  const fire = K.G(fp, 0, 0.18, 0.2); const flameM = K.m('#ffb347', { e: '#ff7a1a', ei: 2.2, o: 0.85 }); const flameM2 = K.m('#ffe28a', { e: '#ffd24a', ei: 2.5, o: 0.8 });
  for (let i = 0; i < 6; i++) { const f = new THREE.Mesh(new THREE.ConeGeometry(0.06 + (i % 2) * 0.03, 0.25 + (i % 3) * 0.06, 8), i % 2 ? flameM : flameM2); f.position.set(-0.2 + i * 0.08, 0.12, (i % 2) * 0.04); fire.add(f); }
  fire.visible = false;
  const fireL = new THREE.PointLight('#ff8a3a', 0, 6, 1.6); fireL.position.set(0, 0.4, 0.7); fp.add(fireL);
  R.add('l_fireplace', 'fireplace', fp, { on: A.power(v => { fire.visible = v; fireL.intensity = v ? 5 : 0; }, { labels: ['Light the fireplace', 'Put out the fire'], full: true, loop: 'fire', s: 'whoosh' }) }, { say: 'the fireplace' });
  R.tick((dt, t) => { if (fire.visible) { fire.children.forEach((f, i) => { f.scale.y = 0.8 + Math.sin(t * 9 + i * 1.7) * 0.25; f.position.x = -0.2 + i * 0.08 + Math.sin(t * 5 + i) * 0.01; }); fireL.intensity = 4.4 + Math.sin(t * 13) * 0.6 + Math.sin(t * 7.3) * 0.5; } });
  const mantel = K.G(fp, 0, 1.1, 0.12); K.B(mantel, 1.75, 0.07, 0.36, K.m('#efe7da', { r: 0.4 }), 0, 0, 0);
  for (const [px, c] of [[-0.6, '#d9a441'], [0.55, '#6b9ac4']]) { K.B(mantel, 0.16, 0.22, 0.02, K.m('#2c2a28'), px, 0.07, -0.05); K.B(mantel, 0.12, 0.17, 0.005, K.m(c), px, 0.095, -0.037); }
  R.add('l_mantel', 'mantel', mantel, {}, { say: 'the mantel' });
  const vase = K.G(mantel, 0.05, 0.07, 0);
  K.C(vase, 0.05, 0.07, 0.22, K.m('#2b7a78', { r: 0.2 }), 0, 0, 0, 20); K.C(vase, 0.035, 0.05, 0.04, K.m('#2b7a78', { r: 0.2 }), 0, 0.22, 0);
  for (let i = 0; i < 5; i++) { const a = i * 1.25; K.C(vase, 0.004, 0.004, 0.25, K.m('#3f7a35'), Math.cos(a) * 0.02, 0.24, Math.sin(a) * 0.02); K.S(vase, 0.035, K.m(['#ff6f91', '#ffc75f', '#f9f871', '#ff9671', '#d65db1'][i], { r: 0.8 }), Math.cos(a) * 0.04, 0.5, Math.sin(a) * 0.04); }
  K.merge(vase); K.merge(mantel);
  R.add('l_vase', 'vase', vase, {}, { say: 'the vase' });
  // bookshelf (back wall right of fireplace)
  const bs = cabinetBox(K, r, 1.35, 0, -2.3, 1.1, 2.0, 0.38, '#7a5236', { shelves: 5 });
  for (let i = 0; i < 5; i++) books(K, bs, 0, i * 0.4 + 0.02, 0.02, 14, 0.95);
  R.add('l_bookshelf', 'bookshelf', bs, {}, { say: 'the bookshelf' });
  // wall clock (back wall, left)
  const clk = K.G(r, -1.85, 1.95, -2.47);
  K.C(clk, 0.22, 0.22, 0.05, K.m('#2b2b2b', { r: 0.4 }), 0, 0, 0).rotation.x = Math.PI / 2; clk.children[0].position.set(0, 0, 0.025);
  K.C(clk, 0.2, 0.2, 0.01, K.m('#fbf8f2', { r: 0.6 }), 0, 0, 0).rotation.x = Math.PI / 2; clk.children[1].position.set(0, 0, 0.052);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; K.B(clk, 0.01, 0.03, 0.005, K.m('#222'), Math.sin(a) * 0.17, Math.cos(a) * 0.17 - 0.015, 0.058); }
  const hh = K.G(clk, 0, 0, 0.062), mh = K.G(clk, 0, 0, 0.066), sh = K.G(clk, 0, 0, 0.07);
  K.B(hh, 0.016, 0.1, 0.004, K.m('#111'), 0, 0, 0); K.B(mh, 0.01, 0.15, 0.004, K.m('#111'), 0, 0, 0); K.B(sh, 0.004, 0.16, 0.004, K.m('#c33'), 0, 0, 0);
  K.merge(clk);
  R.add('l_clock', 'clock', clk, {}, { say: 'the clock' });
  R.tick(() => { const d = new Date(); const s = d.getSeconds() + d.getMilliseconds() / 1000, m = d.getMinutes() + s / 60, h = (d.getHours() % 12) + m / 60; sh.rotation.z = -(s / 60) * Math.PI * 2; mh.rotation.z = -(m / 60) * Math.PI * 2; hh.rotation.z = -(h / 12) * Math.PI * 2; });
  // picture above the couch (left wall)
  const pic = K.G(r, -2.66, 1.65, 0.2, Math.PI / 2);
  K.B(pic, 1.0, 0.7, 0.04, K.m('#d4b06a', { r: 0.4, mt: 0.4 }), 0, 0, 0);
  const art = K.canvasTex('art', 256, 180, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#f7c59f'); gr.addColorStop(1, '#2a9d8f'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#e76f51'; g.beginPath(); g.arc(180, 60, 28, 0, 7); g.fill(); g.fillStyle = '#264653'; g.beginPath(); g.moveTo(0, h); g.lineTo(90, 70); g.lineTo(170, h); g.fill(); g.fillStyle = '#3d6b5e'; g.beginPath(); g.moveTo(90, h); g.lineTo(190, 95); g.lineTo(w, h); g.fill(); });
  K.P(pic, 0.9, 0.6, K.m('#ffffff', { map: art, r: 0.8 }), 0, 0.35, 0.021);
  R.add('l_picture', 'picture', pic, {}, { say: 'the picture' });
  // armchair (front-left corner, angled) + floor lamp + end table
  const ac = K.G(r, -1.55, 0, 1.75, Math.PI * 0.8); const acM = K.m('#b5653f', { r: 0.95 });
  K.RB(ac, 0.85, 0.42, 0.8, 0.06, acM, 0, 0.08, 0); K.RB(ac, 0.85, 0.5, 0.2, 0.08, acM, 0, 0.45, -0.3);
  K.RB(ac, 0.16, 0.55, 0.8, 0.07, acM, -0.42, 0.08, 0); K.RB(ac, 0.16, 0.55, 0.8, 0.07, acM, 0.42, 0.08, 0);
  K.merge(ac);
  R.add('l_armchair', 'armchair', ac, { sit: A.once('Sit in the armchair', (o, eng) => { if (eng) { eng.tween(eng.camProxy, { x: -1.5, z: 1.6, y: 1.1 }, 1000); eng.lookAtPoint(new THREE.Vector3(-0.5, 0.8, -2.2), 1000); } }, { s: 'whoosh' }) }, { say: 'the armchair' });
  const fl = K.G(r, -2.4, 0, -1.2);
  K.C(fl, 0.15, 0.17, 0.03, K.m('#2b2b2b', { mt: 0.6, r: 0.4 }), 0, 0, 0); K.C(fl, 0.012, 0.012, 1.5, K.m('#2b2b2b', { mt: 0.6 }), 0, 0.03, 0);
  const flShade = K.m('#f5ead4', { e: '#ffcf87', ei: 0, side: true, r: 0.9 }); K.C(fl, 0.14, 0.22, 0.28, flShade, 0, 1.45, 0, 20, true);
  const flL = lampPoint(K, fl, 0, 1.5, 0, '#ffc98a', 5);
  R.add('l_lamp', 'floor-lamp', fl, { on: A.power(v => { flL.intensity = v ? 3.5 : 0; flShade.emissiveIntensity = v ? 0.9 : 0; }) }, { say: 'the floor lamp' });
  const et = K.G(r, -2.25, 0, 1.55); K.C(et, 0.25, 0.25, 0.03, K.m('#6a4530', { r: 0.45 }), 0, 0.55, 0); K.C(et, 0.03, 0.04, 0.55, K.m('#3d271a'), 0, 0, 0); K.C(et, 0.15, 0.17, 0.02, K.m('#3d271a'), 0, 0, 0);
  K.C(et, 0.035, 0.03, 0.1, K.m('#dff4ff', { o: 0.4, r: 0.05 }), 0.08, 0.58, 0.02);
  K.merge(et);
  R.add('l_endtable', 'end-table', et, {}, { say: 'the end table' });
  plant(K, r, 2.3, 0, -2.2, 2.0, '#e8e2d4');
  R.add('l_plant', 'plant', r.children[r.children.length - 1], {}, { say: 'the plant' });
  R.cfg.p = 'l';
  R.ceilingLight(-0.5, 0.2, { i: 13 });
  R.lightSwitch(0.85, 1.15, 2.54);
  R.startStates = { l_light: { on: true } };
}

// ================================================================ HOME OFFICE
function office(K, R) {
  const { THREE } = K;
  R.lights('day', [6, 4, 1]);
  R.shell({ w: 4.6, d: 4.4, h: 2.7, yaw: -0.37, door: -1.2, floor: K.m('#c9a37c', { map: K.tex.wood('#c9a37c', '#bb9570'), r: 0.6 }),
    wall: K.m('#d6e2dd', { map: K.tex.noise('#d6e2dd', [3, 2], 0.02), r: 0.9 }),
    windows: [{ side: 'right', c: -0.6, y: 0.95, w: 1.3, h: 1.25, view: 'city', id: 'o_window' }] });
  R.ambient = ['clock', 'city'];
  const r = R.root;
  const steel = K.m('#c9ced3', { mt: 0.85, r: 0.3 }), black = K.m('#1e1f22', { r: 0.4 });
  // desk on the back wall
  const desk = K.G(r, 0, 0, -1.85);
  const dtop = K.m('#e8dcc8', { map: K.tex.wood('#e5d6bd', '#dccbae', [1, 1]), r: 0.5 });
  K.RB(desk, 1.7, 0.04, 0.75, 0.01, dtop, 0, 0.74, 0);
  K.B(desk, 0.04, 0.74, 0.7, K.m('#ece7df'), -0.82, 0, 0); K.B(desk, 0.45, 0.74, 0.7, K.m('#ece7df'), 0.6, 0, 0); K.merge(desk);
  const dDraw = K.G(desk, 0.6, 0.5, 0.36); K.B(dDraw, 0.42, 0.2, 0.02, K.m('#f4f0e8'), 0, 0, 0); K.B(dDraw, 0.08, 0.02, 0.02, steel, 0, 0.14, 0.015); K.B(dDraw, 0.4, 0.16, 0.6, K.m('#ece7df'), 0, 0.02, -0.3);
  const eraser = K.G(dDraw, -0.08, 0.04, -0.15); K.RB(eraser, 0.06, 0.02, 0.03, 0.006, K.m('#f39ab1', { r: 0.8 }), 0, 0, 0);
  R.add('o_desk', 'desk', desk, { open: A.slide(dDraw, 'z', 0.3) }, { say: 'the desk' });
  R.objects.find(o => o.id === 'o_desk').acts.open.labels = ['Open the desk drawer', 'Close the desk drawer'];
  R.objects.find(o => o.id === 'o_desk').acts.open.full = true;
  R.add('o_eraser', 'eraser', eraser, {}, { say: 'the eraser' });
  // monitor + computer tower
  const mon = K.G(desk, -0.15, 0.78, -0.15);
  K.B(mon, 0.24, 0.015, 0.16, black, 0, 0, 0); K.B(mon, 0.04, 0.22, 0.03, black, 0, 0.01, -0.03);
  K.RB(mon, 0.78, 0.46, 0.035, 0.01, black, 0, 0.18, 0);
  const scr = screenTex(K, 'monitor', 320, 190, (g, w, h, mode, pct) => {
    if (mode === 'off') { g.fillStyle = '#070809'; g.fillRect(0, 0, w, h); return; }
    if (mode === 'login') { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#355c7d'); gr.addColorStop(1, '#6c5b7b'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.beginPath(); g.arc(w / 2, 70, 24, 0, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,.9)'; g.fillRect(w / 2 - 70, 110, 140, 20); g.fillStyle = '#333'; g.font = '13px sans-serif'; g.fillText('Password  ••••••', w / 2 - 62, 124); g.fillStyle = '#fff'; g.font = 'bold 14px sans-serif'; g.textAlign = 'center'; g.fillText('Log in', w / 2, 155); g.textAlign = 'left'; return; }
    g.fillStyle = '#e9eef4'; g.fillRect(0, 0, w, h); g.fillStyle = '#2b6cb0'; g.fillRect(0, 0, w, 18); g.fillStyle = '#fff'; g.font = 'bold 11px sans-serif'; g.fillText(mode === 'backup' ? 'Backup' : 'Report.docx', 8, 13);
    g.fillStyle = '#fff'; g.fillRect(40, 28, w - 80, h - 40); g.fillStyle = '#8a96a3'; for (let i = 0; i < 9; i++) g.fillRect(56, 42 + i * 13, (w - 112) * (0.6 + ((i * 37) % 40) / 100), 5);
    if (mode === 'backup') { g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(60, h / 2 - 22, w - 120, 44); g.fillStyle = '#2b6cb0'; g.fillRect(70, h / 2, (w - 140) * pct, 10); g.fillStyle = '#222'; g.font = '12px sans-serif'; g.fillText('Backing up files… ' + Math.round(pct * 100) + '%', 70, h / 2 - 6); }
  });
  scr.draw('off');
  const mScreen = K.P(mon, 0.74, 0.42, K.m('#ffffff', { basic: true, map: scr.tex, tm: false }), 0, 0.41, 0.019);
  K.merge(mon, [mScreen]);
  R.add('o_monitor', 'monitor', mon, {}, { say: 'the monitor', focus: mScreen });
  const tower = K.G(r, -0.55, 0, -1.9);
  K.RB(tower, 0.2, 0.45, 0.45, 0.01, K.m('#2a2c30', { r: 0.4 }), 0, 0, 0);
  const pwr = K.C(tower, 0.015, 0.015, 0.004, K.m('#111', { e: '#3fa9ff', ei: 0 }), 0, 0.38, 0.226); pwr.rotation.x = Math.PI / 2;
  let logged = false;
  const comp = R.add('o_computer', 'computer', tower, {
    on: A.power(v => { pwr.material.emissiveIntensity = v ? 2 : 0; logged = false; scr.draw(v ? 'login' : 'off'); }),
    login: A.once('Log in', (o, eng) => { logged = true; scr.draw('desk'); }, { s: 'key', needs: o => o.st.on, needsMsg: 'off' }),
    backup: A.once('Back up your files', (o, eng) => { let p = 0; const go = () => { p += 0.1; scr.draw('backup', Math.min(1, p)); if (p < 1) setTimeout(go, 120); else setTimeout(() => scr.draw('desk'), 500); }; go(); }, { s: 'click', needs: o => o.st.on, needsMsg: 'off' }),
  }, { say: 'the computer' });
  const kb = K.G(desk, -0.15, 0.76, 0.15);
  K.RB(kb, 0.46, 0.02, 0.15, 0.006, K.m('#e7e9ec', { r: 0.4 }), 0, 0, 0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 13; j++) K.B(kb, 0.026, 0.008, 0.026, K.m('#fbfbfb', { r: 0.4 }), -0.198 + j * 0.033, 0.02, -0.05 + i * 0.033);
  K.merge(kb);
  R.add('o_keyboard', 'keyboard', kb, { type: A.once('Type on the keyboard', (o, eng) => {}, { s: 'key' }) }, { say: 'the keyboard' });
  const mouse = K.G(desk, 0.22, 0.76, 0.18); K.S(mouse, 0.035, K.m('#f2f3f5', { r: 0.35 }), 0, 0.015, 0, 0.9, 0.5, 1.4);
  R.add('o_mouse', 'mouse', mouse, { click: A.once('Click the mouse', () => {}, { s: 'click' }) }, { say: 'the mouse' });
  // laptop (left side of desk)
  const lap = K.G(desk, -0.62, 0.76, 0.05, 0.35);
  K.RB(lap, 0.34, 0.015, 0.23, 0.008, K.m('#b9bec5', { mt: 0.7, r: 0.3 }), 0, 0, 0);
  const lid = K.G(lap, 0, 0.015, -0.115);
  K.RB(lid, 0.34, 0.23, 0.01, 0.008, K.m('#b9bec5', { mt: 0.7, r: 0.3 }), 0, 0, 0);
  const lapScr = K.P(lid, 0.31, 0.2, K.m('#2d3748', { e: '#4a6fa5', ei: 0.6 }), 0, 0.115, 0.006);
  lid.rotation.x = -1.3;
  R.add('o_laptop', 'laptop', lap, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'click'); tw(eng, lid.rotation, { x: v ? -1.3 : 0.0 }, 600, opts); lapScr.material.emissiveIntensity = v ? 0.6 : 0; } } }, { say: 'the laptop' });
  R.objects.find(o => o.id === 'o_laptop').st.open = true;
  lid.rotation.x = 0; // closed until opened by state
  R.startStates = { o_laptop: { open: true } };
  // desk lamp
  const dl = K.G(desk, 0.72, 0.76, -0.2);
  K.C(dl, 0.08, 0.09, 0.02, black, 0, 0, 0);
  const arm = K.G(dl, 0, 0.02, 0); K.C(arm, 0.01, 0.01, 0.38, black, 0, 0, 0); arm.rotation.z = 0.35;
  const headG = K.G(dl, -0.13, 0.38, 0.0); const lampHeadM = K.m('#1e1f22', { r: 0.4 });
  K.C(headG, 0.04, 0.09, 0.12, lampHeadM, 0, -0.06, 0, 16, false).rotation.z = 0.5;
  const bulb = K.S(headG, 0.03, K.m('#fff6e0', { e: '#fff1c4', ei: 0 }), -0.03, -0.07, 0);
  const dlL = new THREE.SpotLight('#fff1d0', 0, 3, 0.9, 0.5, 1.5); dlL.position.set(-0.13, 0.33, 0); dlL.target.position.set(-0.4, 0, 0.1); dl.add(dlL); dl.add(dlL.target);
  R.add('o_lamp', 'desk-lamp', dl, { on: A.power(v => { dlL.intensity = v ? 6 : 0; bulb.material.emissiveIntensity = v ? 2 : 0; }) }, { say: 'the desk lamp' });
  // small things on the desk
  const pcup = K.G(desk, 0.42, 0.76, -0.22); K.C(pcup, 0.04, 0.04, 0.1, K.m('#e0a43b', { r: 0.5 }), 0, 0, 0);
  const pen = K.G(pcup, 0.01, 0.04, 0, 0); K.C(pen, 0.006, 0.006, 0.15, K.m('#1f4ea8', { r: 0.3 }), 0, 0, 0); pen.rotation.z = 0.15;
  const pencil = K.G(pcup, -0.015, 0.04, 0.01); K.C(pencil, 0.006, 0.006, 0.16, K.m('#f2c230', { r: 0.6 }), 0, 0, 0); K.C(pencil, 0.0, 0.006, 0.02, K.m('#e8c9a0'), 0, 0.16, 0); pencil.rotation.z = -0.18;
  R.add('o_pen', 'pen', pen, {}, { say: 'the pen' }); R.add('o_pencil', 'pencil', pencil, {}, { say: 'the pencil' });
  const nb = K.G(desk, 0.25, 0.76, -0.12, -0.2); K.B(nb, 0.17, 0.015, 0.23, K.m('#c0392b', { r: 0.6 }), 0, 0, 0); for (let i = 0; i < 8; i++) K.T(nb, 0.008, 0.002, steel, -0.085, 0.008, -0.1 + i * 0.028, Math.PI * 2, 0, Math.PI / 2);
  K.merge(nb);
  R.add('o_notebook', 'notebook', nb, {}, { say: 'the notebook' });
  const phone = K.G(desk, 0.4, 0.76, 0.12, 0.3); K.RB(phone, 0.075, 0.01, 0.15, 0.01, K.m('#111216', { r: 0.2 }), 0, 0, 0);
  const phScr = K.P(phone, 0.065, 0.135, K.m('#0d0f14', { e: '#5fa8ff', ei: 0 }), 0, 0.0105, 0, 0, -Math.PI / 2);
  R.add('o_phone', 'phone', phone, { ring: A.once('Answer the phone', (o, eng) => { phScr.material.emissiveIntensity = 0.8; if (eng) { wiggle(eng, phone, 'y', 0.08, 6, 60); setTimeout(() => (phScr.material.emissiveIntensity = 0), 2500); } }, { s: 'ring' }) }, { say: 'the phone' });
  const sci = K.G(desk, 0.05, 0.76, -0.3, 0.6);
  K.T(sci, 0.022, 0.006, K.m('#e2483d', { r: 0.4 }), -0.05, 0.006, 0.02, Math.PI * 2, Math.PI / 2); K.T(sci, 0.022, 0.006, K.m('#e2483d', { r: 0.4 }), -0.05, 0.006, -0.025, Math.PI * 2, Math.PI / 2);
  K.B(sci, 0.12, 0.004, 0.012, steel, 0.03, 0.003, 0.005).rotation.y = 0.12; K.B(sci, 0.12, 0.004, 0.012, steel, 0.03, 0.006, -0.005).rotation.y = -0.12;
  K.merge(sci);
  R.add('o_scissors', 'scissors', sci, {}, { say: 'the scissors' });
  const stp = K.G(desk, -0.45, 0.76, -0.28, 0.2);
  K.RB(stp, 0.05, 0.03, 0.16, 0.01, K.m('#2c2e33', { r: 0.4 }), 0, 0, 0);
  const stTop = K.G(stp, 0, 0.03, 0.07); K.RB(stTop, 0.05, 0.03, 0.16, 0.01, K.m('#d23b3b', { r: 0.35 }), 0, 0, -0.07);
  R.add('o_stapler', 'stapler', stp, { staple: A.once('Staple the pages', (o, eng) => { if (eng) { eng.tween(stTop.rotation, { x: 0.12 }, 90, () => eng.tween(stTop.rotation, { x: 0 }, 150)); } }, { s: 'staple' }) }, { say: 'the stapler' });
  const hp = K.G(desk, -0.4, 0.76, 0.22, -0.4);
  K.T(hp, 0.08, 0.012, K.m('#2f3542', { r: 0.4 }), 0, 0.02, 0, Math.PI, 0, 0).rotation.set(-Math.PI / 2, 0, 0);
  K.C(hp, 0.035, 0.035, 0.025, K.m('#2f3542', { r: 0.4 }), -0.08, 0.0, 0); K.C(hp, 0.035, 0.035, 0.025, K.m('#2f3542', { r: 0.4 }), 0.08, 0.0, 0);
  R.add('o_headphones', 'headphones', hp, { take: A.take(hp, new THREE.Vector3(-0.4, 1.4, 0.9), { labels: ['Put on your headphones', 'Take off your headphones'], full: true, hide: true }) }, { say: 'your headphones' });
  // sticky notes on the monitor
  const sn = K.G(mon, 0.42, 0.5, 0.02);
  const stM = [K.m('#ffe066', { r: 0.9 }), K.m('#ff9ecd', { r: 0.9 }), K.m('#8ce99a', { r: 0.9 })];
  for (let i = 0; i < 3; i++) K.B(sn, 0.07, 0.07, 0.003, stM[i], 0, -i * 0.085, 0).rotation.z = (i - 1) * 0.08;
  const newNote = K.B(sn, 0.07, 0.07, 0.003, stM[0], 0.0, -0.26, 0); newNote.visible = false;
  R.add('o_sticky', 'sticky-notes', sn, { write: A.once('Write a sticky note', (o, eng) => { newNote.visible = true; if (eng) { newNote.scale.setScalar(0.01); eng.tween(newNote.scale, { x: 1, y: 1, z: 1 }, 400); } }, { s: 'sweep' }) }, { say: 'the sticky notes' });
  // power strip + charger under the desk
  const ps = K.G(r, 0.2, 0.0, -2.1); K.RB(ps, 0.36, 0.04, 0.07, 0.01, K.m('#f4f4f4', { r: 0.4 }), 0, 0, 0);
  const psLed = K.B(ps, 0.015, 0.005, 0.015, K.m('#222', { e: '#ff3b30', ei: 1.5 }), 0.16, 0.04, 0);
  for (let i = 0; i < 4; i++) K.B(ps, 0.04, 0.005, 0.03, K.m('#d8d8d8'), -0.12 + i * 0.07, 0.04, 0);
  K.merge(ps, [psLed]);
  R.add('o_strip', 'power-strip', ps, {}, { say: 'the power strip' });
  const chg = K.G(r, 0.55, 0.0, -1.7); K.RB(chg, 0.06, 0.03, 0.05, 0.008, K.m('#fafafa', { r: 0.4 }), 0, 0, 0);
  const cord = K.G(chg); for (let i = 0; i < 6; i++) K.C(cord, 0.005, 0.005, 0.08, K.m('#fafafa'), -0.05 - i * 0.05, 0.005, Math.sin(i) * 0.03).rotation.z = Math.PI / 2;
  K.merge(cord);
  R.add('o_charger', 'charger', chg, { plug: A.take(chg, new THREE.Vector3(0.36, 0.04, -2.1), { labels: ['Plug in the charger', 'Unplug the charger'], full: true, s: 'click' }) }, { say: 'the charger' });
  // wastebasket
  const wb = K.G(r, 0.95, 0, -1.6); K.C(wb, 0.15, 0.12, 0.32, K.m('#4a4f57', { r: 0.6 }), 0, 0, 0, 20, true); K.C(wb, 0.12, 0.12, 0.005, K.m('#4a4f57'), 0, 0.002, 0);
  for (let i = 0; i < 3; i++) K.S(wb, 0.04, K.m('#f3f3f3', { r: 1 }), (i - 1) * 0.04, 0.3, (i % 2) * 0.03);
  K.merge(wb);
  R.add('o_bin', 'wastebasket', wb, {}, { say: 'the wastebasket' });
  // office chair
  const oc = K.G(r, -0.1, 0, -0.95);
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; K.B(oc, 0.04, 0.03, 0.3, black, Math.sin(a) * 0.15, 0.05, Math.cos(a) * 0.15).rotation.y = a; K.S(oc, 0.025, black, Math.sin(a) * 0.29, 0.025, Math.cos(a) * 0.29); }
  K.C(oc, 0.03, 0.03, 0.38, steel, 0, 0.06, 0); K.merge(oc);
  const seat = K.G(oc, 0, 0.44, 0);
  K.RB(seat, 0.5, 0.08, 0.48, 0.04, K.m('#3a4a5c', { r: 0.9 }), 0, 0, 0); K.RB(seat, 0.48, 0.55, 0.07, 0.04, K.m('#3a4a5c', { r: 0.9 }), 0, 0.1, 0.24);
  R.add('o_chair', 'chair', oc, { spin: A.once('Spin the chair', (o, eng) => { if (eng) eng.tween(seat.rotation, { y: seat.rotation.y + Math.PI * 2 }, 900); }, { s: 'whoosh' }) }, { say: 'the chair' });
  // filing cabinet + printer (right of desk)
  const fc = K.G(r, 1.75, 0, -1.95);
  K.B(fc, 0.5, 1.0, 0.55, K.m('#8a96a3', { mt: 0.5, r: 0.4 }), 0, 0, 0);
  const fcd = [];
  for (let i = 0; i < 3; i++) { const g = K.G(fc, 0, 0.06 + i * 0.32, 0.28); K.B(g, 0.46, 0.28, 0.02, K.m('#9aa6b2', { mt: 0.5, r: 0.35 }), 0, 0, 0); K.B(g, 0.12, 0.02, 0.025, steel, 0, 0.2, 0.02); K.B(g, 0.1, 0.05, 0.005, K.m('#fff'), 0, 0.1, 0.012); K.B(g, 0.42, 0.24, 0.48, K.m('#8a96a3'), 0, 0.02, -0.25); for (let k = 0; k < 6; k++) K.B(g, 0.38, 0.2, 0.005, K.m(['#f6e7b4', '#cde4f6', '#f6d1cd'][k % 3]), 0, 0.03, -0.1 - k * 0.06); K.merge(g); fcd.push(g); }
  K.merge(fc);
  R.add('o_filing', 'filing-cabinet', fc, { open: A.slide(fcd[1], 'z', 0.38) }, { say: 'the filing cabinet' });
  const pr = K.G(fc, 0, 1.0, 0);
  K.RB(pr, 0.46, 0.2, 0.38, 0.02, K.m('#eef0f2', { r: 0.4 }), 0, 0, 0); K.B(pr, 0.3, 0.02, 0.12, K.m('#d9dde1'), 0, 0.2, -0.08);
  const paper = K.B(pr, 0.21, 0.004, 0.28, K.m('#ffffff', { r: 0.9 }), 0, 0.09, 0.05); paper.visible = false;
  const outTray = K.B(pr, 0.3, 0.01, 0.12, K.m('#d9dde1'), 0, 0.08, 0.22);
  R.add('o_printer', 'printer', pr, { print: A.once('Print out the report', (o, eng) => { paper.visible = true; paper.position.z = -0.05; if (eng) eng.tween(paper.position, { z: 0.25 }, 1200); else paper.position.z = 0.25; }, { s: 'print' }) }, { say: 'the printer' });
  // whiteboard (left wall) and calendar (right wall)
  const wbd = K.G(r, -2.28, 1.0, 0.2, Math.PI / 2);
  K.B(wbd, 1.4, 0.9, 0.03, K.m('#c7ccd1', { mt: 0.6, r: 0.3 }), 0, 0, 0);
  const wbt = K.canvasTex('wb', 256, 160, (g, w, h) => { g.fillStyle = '#fbfcfd'; g.fillRect(0, 0, w, h); g.strokeStyle = '#2b6cb0'; g.lineWidth = 3; g.font = 'bold 20px sans-serif'; g.fillStyle = '#2b6cb0'; g.fillText('To-do list', 16, 30); g.fillStyle = '#c0392b'; g.font = '16px sans-serif'; ['Report: Friday', 'Call the bank', 'Back up files'].forEach((s, i) => g.fillText('• ' + s, 20, 62 + i * 26)); g.strokeRect(180, 100, 50, 40); });
  K.P(wbd, 1.32, 0.82, K.m('#ffffff', { map: wbt, r: 0.15 }), 0, 0.45, 0.016);
  R.add('o_whiteboard', 'whiteboard', wbd, {}, { say: 'the whiteboard' });
  const cal = K.G(r, 2.27, 1.55, 1.1, -Math.PI / 2);
  const calt = K.canvasTex('cal', 160, 200, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#e4572e'; g.fillRect(0, 0, w, 40); g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif'; g.fillText('DECEMBER', 22, 28); g.fillStyle = '#333'; g.font = '12px sans-serif'; for (let i = 0; i < 31; i++) g.fillText(String(i + 1), 10 + (i % 7) * 21, 62 + Math.floor(i / 7) * 26); g.strokeStyle = '#e4572e'; g.lineWidth = 2; g.beginPath(); g.arc(10 + 4 * 21 + 6, 62 + 2 * 26 - 4, 10, 0, 7); g.stroke(); });
  K.B(cal, 0.42, 0.55, 0.01, K.m('#ffffff', { map: calt, r: 0.9 }), 0, 0, 0);
  R.add('o_calendar', 'calendar', cal, {}, { say: 'the calendar' });
  plant(K, r, 1.9, 0, 1.6, 1.6, '#f2f2f2');
  R.cfg.p = 'o';
  R.ceilingLight(0, 0, { i: 12 });
  R.lightSwitch(-0.55, 1.15, 2.14);
}

// ================================================================ LAUNDRY
function laundry(K, R) {
  const { THREE } = K;
  R.lights('day', [-5, 4, 2]);
  R.shell({ w: 4.2, d: 4, h: 2.6, yaw: 0.42, door: 1.2, floor: K.m('#ffffff', { map: K.tex.tiles('#c9d3dc', '#aeb9c4', 2, [4, 4]), r: 0.45 }),
    wall: K.m('#dbe8f2', { map: K.tex.noise('#dbe8f2', [3, 2], 0.02), r: 0.9 }),
    windows: [{ side: 'left', c: 0.2, y: 1.2, w: 1.0, h: 0.9, view: 'day', id: 'la_window' }] });
  const r = R.root, white = K.m('#f6f7f8', { r: 0.3 }), chrome = K.m('#cfd5da', { mt: 0.9, r: 0.2 });
  const machine = (id, w, x, label) => {
    const g = K.G(r, x, 0, -1.67);
    K.RB(g, 0.66, 0.86, 0.62, 0.03, white, 0, 0, 0);
    K.B(g, 0.64, 0.12, 0.02, K.m('#e7eaee', { r: 0.3 }), 0, 0.72, 0.31);
    const knob = K.C(g, 0.035, 0.035, 0.03, chrome, 0.2, 0.78, 0.33); knob.rotation.x = Math.PI / 2;
    const led = K.B(g, 0.06, 0.02, 0.005, K.m('#222', { e: '#22dd77', ei: 0 }), -0.15, 0.77, 0.322);
    const drum = K.G(g, 0, 0.38, 0.2); K.C(drum, 0.2, 0.2, 0.14, K.m('#9aa3ab', { mt: 0.9, r: 0.35 }), 0, -0.07, 0, 24, true).rotation.x = Math.PI / 2;
    drum.children[0].position.set(0, 0, 0);
    const clothesIn = K.G(drum); for (let i = 0; i < 4; i++) K.S(clothesIn, 0.07, K.m(['#e07a5f', '#3d5a80', '#f2cc8f', '#81b29a'][i], { r: 1 }), Math.cos(i * 1.6) * 0.08, Math.sin(i * 1.6) * 0.08, -0.02);
    clothesIn.visible = false;
    const door = K.G(g, -0.22, 0.38, 0.32);
    K.T(door, 0.21, 0.035, chrome, 0.22, 0, 0.02, Math.PI * 2, 0, 0);
    K.C(door, 0.19, 0.19, 0.02, K.m('#bcd7e6', { o: 0.45, r: 0.05 }), 0.22, -0.01, 0.02).rotation.x = Math.PI / 2;
    door.children[1].position.set(0.22, 0, 0.02);
    K.merge(g, [led]);
    return { g, door, drum, led, clothesIn };
  };
  const wa = machine('la_washer', 'washing-machine', -0.4);
  const dr = machine('la_dryer', 'dryer', 0.35);
  let spinW = 0, spinD = 0;
  const washer = R.add('la_washer', 'washing-machine', wa.g, {
    open: A.hinge(wa.door, 'y', -1.7, { s: 'click', sc: 'doorClose' }),
    on: A.power(v => { wa.led.material.emissiveIntensity = v ? 2 : 0; }, { loop: 'washer', labels: ['Start the washing machine', 'Stop the washing machine'], full: true }),
    spin: A.once('Start the spin cycle', (o, eng) => { spinW = 3; if (eng) { sound.loop('spin', true); setTimeout(() => sound.loop('spin', false), 3000); } }, { needs: o => o.st.on, needsMsg: 'off' }),
  }, { say: 'the washing machine' });
  R.add('la_dryer', 'dryer', dr.g, {
    open: A.hinge(dr.door, 'y', -1.7, { s: 'click', sc: 'doorClose' }),
    on: A.power(v => { dr.led.material.emissiveIntensity = v ? 2 : 0; dr.clothesIn.visible = v; }, { loop: 'dryer' }),
  }, { say: 'the dryer' });
  R.tick((dt, t) => {
    if (washer.st.on) { wa.drum.rotation.z += dt * (spinW > 0 ? 18 : 3); wa.g.position.x = -0.4 + Math.sin(t * 40) * 0.002 * (spinW > 0 ? 3 : 1); spinW -= dt; }
    const d = R.objects.find(o => o.id === 'la_dryer'); if (d.st.on) dr.drum.rotation.z += dt * 4;
  });
  // lint trap on the dryer top
  const lint = K.G(dr.g, 0.12, 0.86, 0.15); K.B(lint, 0.24, 0.012, 0.06, K.m('#b9c0c7', { mt: 0.6 }), 0, 0, 0);
  const fluff = K.B(lint, 0.2, 0.012, 0.04, K.m('#cfd8e3', { r: 1 }), 0, 0.01, 0);
  R.add('la_lint', 'lint', lint, { clean: A.once('Clean the lint trap', (o, eng) => { if (eng) eng.tween(fluff.scale, { x: 0.01, y: 0.01 }, 500); else fluff.visible = false; }, { s: 'whoosh', reset: () => { fluff.scale.set(1, 1, 1); fluff.visible = true; } }) }, { say: 'the lint trap' });
  // towels stacked on the dryer
  const tow = K.G(dr.g, -0.12, 0.86, -0.05);
  const towelPieces = []; for (let i = 0; i < 3; i++) towelPieces.push(K.RB(tow, 0.32, 0.05, 0.24, 0.02, K.m(['#8ecae6', '#ffb703', '#ffffff'][i], { r: 1 }), 0, i * 0.052, 0));
  const messyRot = [0.5, -0.4, 0.8];
  towelPieces.forEach((p, i) => { p.rotation.y = messyRot[i]; p.position.x = (i - 1) * 0.06; });
  R.add('la_towels', 'towel', tow, { fold: { type: 'toggle', labels: ['Fold the towels', 'Unfold the towels'], full: true, apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); towelPieces.forEach((p, i) => { tw(eng, p.rotation, { y: v ? 0 : messyRot[i] }, 500, opts); tw(eng, p.position, { x: v ? 0 : (i - 1) * 0.06 }, 500, opts); }); } } }, { say: 'the towels' });
  // shelf above with detergent, softener, bleach
  const sh = K.G(r, -0.05, 1.45, -1.87); K.B(sh, 1.6, 0.03, 0.26, K.m('#f3efe8', { r: 0.5 }), 0, 0, 0);
  const det = K.G(sh, -0.5, 0.03, 0); K.RB(det, 0.2, 0.28, 0.12, 0.03, K.m('#ff6b35', { r: 0.35 }), 0, 0, 0); K.C(det, 0.04, 0.04, 0.04, K.m('#1e6fd9'), 0.05, 0.28, 0);
  K.B(det, 0.12, 0.1, 0.005, K.m('#ffffff'), 0, 0.1, 0.062);
  R.add('la_detergent', 'detergent', det, { pour: A.once('Add the detergent', (o, eng) => { if (eng) { const home = det.position.clone(); eng.tween(det.position, { x: -0.35, y: -0.4, z: 0.25 }, 500, () => { eng.tween(det.rotation, { z: -1.2 }, 300, () => { sound.one('pour'); setTimeout(() => { eng.tween(det.rotation, { z: 0 }, 300); eng.tween(det.position, { x: home.x, y: home.y, z: home.z }, 500); }, 700); }); }); } }, { s: 'whoosh' }) }, { say: 'the detergent' });
  const sof = bottle(K, sh, -0.15, 0.03, 0, '#8e6ccf', 0.3, 0.06); R.add('la_softener', 'fabric-softener', sof, {}, { say: 'the fabric softener' });
  const ble = bottle(K, sh, 0.15, 0.03, 0, '#f4f4f4', 0.3, 0.055, '#2e86de'); K.B(ble, 0.08, 0.08, 0.005, K.m('#2e86de'), 0, 0.1, 0.056); R.add('la_bleach', 'bleach', ble, {}, { say: 'the bleach' });
  // laundry basket with clothes (in front of the washer)
  const bk = K.G(r, -0.55, 0, -0.85);
  const basketM = K.m('#d7b98a', { r: 0.9 });
  K.C(bk, 0.3, 0.25, 0.36, basketM, 0, 0, 0, 20, true); K.C(bk, 0.25, 0.25, 0.01, basketM, 0, 0.005, 0); K.T(bk, 0.3, 0.015, basketM, 0, 0.36, 0, Math.PI * 2, Math.PI / 2);
  const pile = K.G(bk, 0, 0.28, 0);
  const pieceCols = ['#ffffff', '#e63946', '#f1faee', '#457b9d', '#ffffff', '#2a9d8f'];
  const pieces = pieceCols.map((c, i) => K.S(pile, 0.11, K.m(c, { r: 1 }), Math.cos(i) * 0.12, (i % 2) * 0.05, Math.sin(i) * 0.12, 1, 0.55, 1));
  const sortedPos = pieces.map((p, i) => new THREE.Vector3(pieceCols[i] === '#ffffff' || pieceCols[i] === '#f1faee' ? -0.13 : 0.13, (i % 3) * 0.06, (i % 2 ? 0.07 : -0.07)));
  const homePos = pieces.map(p => p.position.clone());
  K.merge(bk);
  R.add('la_basket', 'laundry-basket', bk, { sort: { type: 'toggle', labels: ['Sort the laundry', 'Mix it up'], full: true, apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); pieces.forEach((p, i) => tw(eng, p.position, (v ? sortedPos : homePos)[i], 600, opts)); } } }, { say: 'the laundry basket' });
  R.add('la_clothes', 'clothes', pile, { take: A.take(pile, new THREE.Vector3(0.15, 0.25, -0.75), { labels: ['Load the washing machine', 'Take the clothes out'], full: true, hide: true, needs: () => washer.st.open, needsMsg: 'closed', after: v => { wa.clothesIn.visible = v; } }) }, { say: 'the clothes' });
  // hamper with lid (front-left)
  const hm = K.G(r, -1.7, 0, 1.3);
  K.RB(hm, 0.45, 0.6, 0.38, 0.04, K.m('#5e8c6a', { map: K.tex.stripes('#5e8c6a', '#6f9e7b', [3, 3]), r: 1 }), 0, 0, 0);
  const hlid = K.G(hm, 0, 0.6, -0.19); K.RB(hlid, 0.47, 0.04, 0.4, 0.02, K.m('#4f7a5b', { r: 0.8 }), 0, 0, 0.19);
  K.S(hm, 0.1, K.m('#c1121f', { r: 1 }), 0.05, 0.55, 0.02, 1, 0.5, 1);
  K.merge(hm);
  R.add('la_hamper', 'hamper', hm, { open: A.hinge(hlid, 'x', -1.3, { s: 'click', sc: 'click' }) }, { say: 'the hamper' });
  // ironing board + iron (right side)
  const ib = K.G(r, 1.3, 0, 0.2, -Math.PI / 2);
  K.RB(ib, 1.25, 0.03, 0.36, 0.08, K.m('#a8d8ea', { map: K.tex.stripes('#a8d8ea', '#cbe8f2', [8, 2]), r: 1 }), 0, 0.85, 0);
  const legM = K.m('#9aa3ab', { mt: 0.8, r: 0.3 });
  K.B(ib, 0.03, 0.95, 0.03, legM, -0.25, 0, 0).rotation.z = 0.45; K.B(ib, 0.03, 0.95, 0.03, legM, 0.25, 0, 0).rotation.z = -0.45;
  K.merge(ib);
  R.add('la_board', 'ironing-board', ib, {}, { say: 'the ironing board' });
  const iron = K.G(ib, 0.42, 0.88, 0, 0);
  K.RB(iron, 0.24, 0.06, 0.12, 0.03, K.m('#4d96ff', { r: 0.3 }), 0, 0, 0); K.B(iron, 0.24, 0.015, 0.12, chrome, 0, 0, 0);
  K.T(iron, 0.07, 0.015, K.m('#2d3436'), -0.02, 0.1, 0, Math.PI, 0, 0);
  const ironLed = K.S(iron, 0.01, K.m('#333', { e: '#ff3b30', ei: 0 }), 0.06, 0.065, 0.05);
  const ironSteam = K.G(iron, 0, 0, 0); for (let i = 0; i < 4; i++) K.S(ironSteam, 0.025, K.m('#ffffff', { o: 0.3 }), -0.05 + i * 0.04, 0.02, 0.08); ironSteam.visible = false;
  const ironObj = R.add('la_iron', 'iron', iron, { on: A.power(v => { ironLed.material.emissiveIntensity = v ? 2 : 0; ironSteam.visible = v; }) }, { say: 'the iron' });
  R.tick((dt, t) => { if (ironSteam.visible) ironSteam.children.forEach((s, i) => { const k = (t * 0.8 + i / 4) % 1; s.position.y = 0.02 + k * 0.15; s.material.opacity = 0.3 * (1 - k); }); });
  const shirt = K.G(ib, -0.15, 0.88, 0);
  const shirtM = K.m('#f1f1f1', { r: 1 });
  const body = K.RB(shirt, 0.5, 0.02, 0.32, 0.01, shirtM, 0, 0.0, 0);
  const wrinkles = K.G(shirt); for (let i = 0; i < 5; i++) K.C(wrinkles, 0.008, 0.008, 0.25, K.m('#d6d6d6', { r: 1 }), -0.2 + i * 0.1, 0.02, 0).rotation.set(Math.PI / 2, 0, 0.4 * (i % 2 ? 1 : -1));
  const stain = K.C(shirt, 0.035, 0.035, 0.004, K.m('#8b5a2b', { r: 1 }), 0.12, 0.02, 0.05);
  R.add('la_shirt', 'shirt', shirt, {
    wrinkled: A.flag(v => { wrinkles.visible = v; }),
    iron: A.once('Iron the shirt', (o, eng) => {
      if (eng) { const hp = iron.position.clone(); eng.tween(iron.position, { x: -0.3 }, 400, () => eng.tween(iron.position, { x: 0.0 }, 400, () => eng.tween(iron.position, { x: hp.x }, 400))); setTimeout(() => eng.act('la_shirt', 'wrinkled', false, { quiet: true }), 600); }
      else wrinkles.visible = false;
    }, { s: 'whoosh', needs: () => ironObj.st.on, needsMsg: 'off' }),
  }, { say: 'the shirt' });
  R.add('la_stain', 'stain', K.G(shirt).add(stain) && shirt.children[shirt.children.length - 1], {}, { say: 'the stain' });
  // clothesline across the room with clothespins, jeans to hang; drying rack with socks
  const cl = K.G(r, 0, 2.05, 1.0);
  K.C(cl, 0.005, 0.005, 4.1, K.m('#f1f1f1'), 0, 0, 0).rotation.z = Math.PI / 2; cl.children[0].position.set(0, 0, 0);
  const pins = K.G(cl); const pinM = K.m('#c89f6b', { r: 0.7 });
  const hanging = [['#e76f51', -1.3], ['#2a9d8f', -0.85], ['#e9c46a', 0.6]];
  for (const [c, x] of hanging) { K.RB(cl, 0.38, 0.5, 0.02, 0.02, K.m(c, { r: 1 }), x, -0.52, 0); K.B(pins, 0.015, 0.06, 0.02, pinM, x - 0.12, -0.04, 0); K.B(pins, 0.015, 0.06, 0.02, pinM, x + 0.12, -0.04, 0); }
  K.merge(pins);
  R.add('la_line', 'clothesline', cl, {}, { say: 'the clothesline', labelY: 2.15 });
  R.add('la_pin', 'clothespin', pins, {}, { say: 'the clothespins', labelY: 2.15 });
  R.tick((dt, t) => { cl.children.forEach((c, i) => { if (i > 0 && c.isMesh && c.geometry.parameters?.height === 0.5) c.rotation.x = Math.sin(t * 1.3 + i) * 0.06; }); });
  const jeans = K.G(r, 1.55, 0, 1.55, -0.5);
  const jm = K.m('#3a5a8c', { r: 1 });
  K.RB(jeans, 0.36, 0.06, 0.5, 0.02, jm, 0, 0.0, 0); K.RB(jeans, 0.34, 0.05, 0.3, 0.02, jm, 0, 0.06, -0.05);
  R.add('la_jeans', 'jeans', jeans, { take: A.take(jeans, new THREE.Vector3(0.2, 1.3, 1.0), { labels: ['Hang the jeans on the clothesline', 'Take the jeans down'], full: true, rot: { x: Math.PI / 2, y: 0, z: 0 } }) }, { say: 'the jeans' });
  const rk = K.G(r, 1.35, 0, -0.95, -0.3); const rkM = K.m('#e8e8e8', { mt: 0.6, r: 0.3 });
  K.B(rk, 0.03, 1.0, 0.03, rkM, -0.4, 0, 0).rotation.x = 0.25; K.B(rk, 0.03, 1.0, 0.03, rkM, 0.4, 0, 0).rotation.x = 0.25;
  K.B(rk, 0.03, 1.0, 0.03, rkM, -0.4, 0, 0.3).rotation.x = -0.25; K.B(rk, 0.03, 1.0, 0.03, rkM, 0.4, 0, 0.3).rotation.x = -0.25;
  for (let i = 0; i < 4; i++) K.C(rk, 0.008, 0.008, 0.8, rkM, 0, 0.6 + i * 0.1, 0.15 + (i % 2 ? 0.08 : -0.08)).rotation.z = Math.PI / 2;
  K.merge(rk);
  R.add('la_rack', 'drying-rack', rk, {}, { say: 'the drying rack' });
  const socks = K.G(rk, -0.15, 0.85, 0.15); for (let i = 0; i < 3; i++) { const sg = K.G(socks, i * 0.15, 0, 0); K.B(sg, 0.06, 0.16, 0.01, K.m(['#ffd166', '#ef476f', '#06d6a0'][i], { r: 1 }), 0, -0.16, 0); K.B(sg, 0.06, 0.01, 0.09, K.m(['#ffd166', '#ef476f', '#06d6a0'][i], { r: 1 }), 0, -0.17, 0.04); K.merge(sg); }
  R.add('la_socks', 'socks', socks, {}, { say: 'the socks' });
  R.cfg.p = 'la';
  R.ceilingLight(0, 0.3, { i: 12, tube: true });
  R.lightSwitch(0.55, 1.15, 1.94);
  R.startStates = { la_light: { on: true } };
}

// ================================================================ GARAGE
function garage(K, R) {
  const { THREE } = K;
  R.lights('dim', [0, 4, -8]);
  R.shell({ w: 6, d: 6.5, h: 3, yaw: 0.54, door: 1.9, floor: K.m('#9d9a94', { map: K.tex.noise('#9d9a94', [4, 4], 0.08), r: 0.85 }),
    wall: K.m('#cfcac2', { map: K.tex.noise('#cfcac2', [3, 2], 0.05), r: 0.95 }), base: '#b9b4ab',
    openings: [{ side: 'back', a: -1.6, b: 1.6, lo: 0, hi: 2.4 }] });
  R.ambient = ['hum'];
  const r = R.root, steel = K.m('#b8bec4', { mt: 0.85, r: 0.3 }), black = K.m('#1c1d20', { r: 0.6 });
  // driveway outside the garage door
  const drv = K.P(r, 8, 6, K.m('#8a8782', { r: 0.9 }), 0, 0.001, -6.3, 0, -Math.PI / 2); R.floors.push(drv);
  const outside = K.P(r, 16, 6, K.m('#ffffff', { basic: true, map: K.tex.sky('#8fc6ff', '#e3f1ff', 'trees') }), 0, 2.5, -9.2);
  const gdoor = K.G(r, 0, 0, -3.25);
  const panels = K.G(gdoor);
  for (let i = 0; i < 5; i++) { const p = K.B(panels, 3.2, 0.48, 0.05, K.m('#eae6de', { r: 0.6 }), 0, i * 0.48, 0); for (let k = 0; k < 4; k++) K.B(panels, 0.7, 0.3, 0.01, K.m('#ddd8cf', { r: 0.6 }), -1.2 + k * 0.8, i * 0.48 + 0.09, 0.03); }
  K.merge(panels);
  const hemi0 = R.hemi.intensity, sun0 = R.sun.intensity;
  R.add('g_door', 'garage-door', gdoor, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); if (eng && !opts.instant) { sound.loop('drill', true); setTimeout(() => sound.loop('drill', false), 1600); } tw(eng, panels.position, { y: v ? 2.25 : 0 }, 1800, opts); tw(eng, panels.scale, { y: v ? 0.08 : 1 }, 1800, opts); tw(eng, R.hemi, { intensity: v ? hemi0 * 2.4 : hemi0 }, 1800, opts); tw(eng, R.sun, { intensity: v ? sun0 * 3 : sun0 }, 1800, opts); } } }, { say: 'the garage door' });
  // car facing the camera
  const car = K.G(r, -1.1, 0, -0.6, 0);
  const paint = K.m('#c0392b', { r: 0.25, mt: 0.6 });
  K.RB(car, 1.75, 0.55, 4.0, 0.18, paint, 0, 0.3, 0);
  K.RB(car, 1.5, 0.5, 2.0, 0.2, paint, 0, 0.78, -0.15);
  const glassM = K.m('#20303d', { r: 0.05, mt: 0.6 });
  K.B(car, 1.4, 0.38, 0.02, glassM, 0, 0.85, 0.86).rotation.x = -0.45; K.B(car, 1.4, 0.38, 0.02, glassM, 0, 0.85, -1.16).rotation.x = 0.45;
  K.B(car, 0.02, 0.32, 1.7, glassM, -0.76, 0.86, -0.15); K.B(car, 0.02, 0.32, 1.7, glassM, 0.76, 0.86, -0.15);
  K.B(car, 1.6, 0.12, 0.05, K.m('#2b2b2b', { r: 0.5 }), 0, 0.35, 2.0); K.B(car, 0.5, 0.12, 0.02, K.m('#ddd', { mt: 0.8 }), 0, 0.42, 2.03);
  K.merge(car);
  R.add('g_car', 'car', car, { honk: A.once('Honk the horn', () => {}, { s: 'honk' }) }, { say: 'the car' });
  const hlM = K.m('#ffffff', { e: '#fff6d8', ei: 0, r: 0.1 });
  const hl = K.G(car); K.B(hl, 0.32, 0.12, 0.03, hlM, -0.6, 0.55, 2.0); K.B(hl, 0.32, 0.12, 0.03, hlM, 0.6, 0.55, 2.0);
  const beamL = new THREE.SpotLight('#fff6d8', 0, 8, 0.45, 0.5, 1.2); beamL.position.set(0, 0.55, 2.05); beamL.target.position.set(0, 0.2, 6); car.add(beamL); car.add(beamL.target);
  K.merge(hl);
  R.add('g_headlights', 'headlights', hl, { on: A.power(v => { hlM.emissiveIntensity = v ? 3 : 0; beamL.intensity = v ? 30 : 0; }) }, { say: 'the headlights' });
  const tires = K.G(car);
  for (const [x, z] of [[-0.85, 1.25], [0.85, 1.25], [-0.85, -1.3], [0.85, -1.3]]) { const t = K.C(tires, 0.33, 0.33, 0.24, K.m('#1b1b1b', { r: 0.9 }), x, 0.33, z, 20); t.rotation.z = Math.PI / 2; t.position.set(x, 0.33, z); const hub = K.C(tires, 0.16, 0.16, 0.25, steel, x, 0.33, z); hub.rotation.z = Math.PI / 2; hub.position.set(x, 0.33, z); }
  K.merge(tires);
  R.add('g_tire', 'tire', tires, {}, { say: 'the tires' });
  // workbench (right wall) with pegboard
  const wb = K.G(r, 2.65, 0, -0.4, -Math.PI / 2);
  K.B(wb, 2.0, 0.06, 0.65, K.m('#a57b52', { map: K.tex.wood('#a57b52', '#946a43', [1, 1]), r: 0.7 }), 0, 0.88, 0);
  for (const [a, b] of [[-0.95, -0.28], [0.95, -0.28], [-0.95, 0.28], [0.95, 0.28]]) K.B(wb, 0.06, 0.88, 0.06, K.m('#5a5f66', { mt: 0.5 }), a, 0, b);
  K.B(wb, 1.9, 0.03, 0.55, K.m('#8b6a48'), 0, 0.2, 0); K.merge(wb);
  R.add('g_bench', 'workbench', wb, {}, { say: 'the workbench' });
  const peg = K.G(wb, 0, 1.15, -0.31);
  K.B(peg, 1.9, 1.0, 0.02, K.m('#c8a77d', { r: 0.9 }), 0, 0, 0);
  const tools = K.G(peg);
  // hammer
  const ham = K.G(tools, -0.7, 0.55, 0.03); K.B(ham, 0.03, 0.3, 0.03, K.m('#a0522d', { r: 0.6 }), 0, -0.15, 0); K.B(ham, 0.14, 0.05, 0.05, K.m('#4a4e54', { mt: 0.8, r: 0.3 }), 0.02, 0.13, 0);
  R.add('g_hammer', 'hammer', ham, { hit: A.once('Hammer the nail', (o, eng) => { if (eng) wiggle(eng, ham, 'z', 0.5, 4, 90); }, { s: 'staple' }) }, { say: 'the hammer' });
  const sd = K.G(tools, -0.45, 0.55, 0.03); K.C(sd, 0.022, 0.022, 0.12, K.m('#f39c12', { r: 0.4 }), 0, -0.12, 0); K.C(sd, 0.006, 0.006, 0.18, steel, 0, -0.3, 0);
  R.add('g_screwdriver', 'screwdriver', sd, {}, { say: 'the screwdriver' });
  const pl = K.G(tools, 0.3, 0.55, 0.03); for (let i = 0; i < 4; i++) K.B(pl, 0.02, 0.22, 0.015, K.m(['#2980b9', '#c0392b', '#27ae60', '#8e44ad'][i], { r: 0.5 }), i * 0.08, -0.15, 0); K.merge(pl);
  R.add('g_tools', 'tools', tools, {}, { say: 'the tools' });
  // toolbox on bench with wrench inside
  const tb = K.G(wb, -0.45, 0.91, 0.05);
  const tbM = K.m('#d63031', { r: 0.4, mt: 0.3 });
  K.B(tb, 0.5, 0.2, 0.25, tbM, 0, 0, 0);
  const tbLid = K.G(tb, 0, 0.2, -0.125); K.B(tbLid, 0.5, 0.06, 0.25, tbM, 0, 0, 0.125); K.B(tbLid, 0.2, 0.03, 0.03, K.m('#2d3436'), 0, 0.06, 0.125);
  const wr = K.G(tb, 0.05, 0.2, 0, 0); K.B(wr, 0.26, 0.012, 0.03, steel, 0, 0, 0); K.T(wr, 0.025, 0.008, steel, 0.14, 0.006, 0, Math.PI * 1.5, Math.PI / 2);
  const tbo = R.add('g_toolbox', 'toolbox', tb, { open: A.hinge(tbLid, 'x', -1.4, { s: 'click', sc: 'click' }) }, { say: 'the toolbox' });
  R.add('g_wrench', 'wrench', wr, { take: A.take(wr, new THREE.Vector3(0.2, 0.45, 0.45), { labels: ['Take the wrench', 'Put the wrench back'], full: true, rot: { x: 0, y: 0.6, z: 0.6 }, needs: () => tbo.st.open, needsMsg: 'closed' }) }, { say: 'the wrench' });
  // drill, flashlight, nails, screws on the bench
  const dri = K.G(wb, 0.25, 0.91, 0.05, 0.4);
  K.RB(dri, 0.22, 0.09, 0.07, 0.03, K.m('#f1c40f', { r: 0.4 }), 0, 0.14, 0); K.RB(dri, 0.06, 0.16, 0.06, 0.02, K.m('#2d3436', { r: 0.5 }), -0.05, 0, 0);
  const bit = K.C(dri, 0.006, 0.006, 0.1, steel, 0.16, 0.18, 0); bit.rotation.z = Math.PI / 2; bit.position.set(0.16, 0.185, 0);
  R.add('g_drill', 'drill', dri, { on: A.power(() => {}, { loop: 'drill' }) }, { say: 'the drill' });
  R.tick(dt => { const d = R.objects.find(o => o.id === 'g_drill'); if (d.st.on) bit.rotation.x += dt * 40; });
  const fla = K.G(wb, 0.6, 0.91, 0.15, -0.3);
  K.C(fla, 0.025, 0.025, 0.2, K.m('#2c3e50', { r: 0.4 }), 0, 0.025, 0).rotation.z = Math.PI / 2; fla.children[0].position.set(0, 0.03, 0);
  K.C(fla, 0.035, 0.025, 0.05, K.m('#95a5a6', { mt: 0.8 }), 0.12, 0.03, 0).rotation.z = Math.PI / 2; fla.children[1].position.set(0.12, 0.03, 0);
  const flaLens = K.C(fla, 0.03, 0.03, 0.005, K.m('#fff', { e: '#fff6c8', ei: 0 }), 0.145, 0.03, 0); flaLens.rotation.z = Math.PI / 2; flaLens.position.set(0.147, 0.03, 0);
  const flaL = new THREE.SpotLight('#fff6c8', 0, 6, 0.4, 0.5, 1.5); flaL.position.set(0.15, 0.03, 0); flaL.target.position.set(2, -0.4, 0); fla.add(flaL); fla.add(flaL.target);
  R.add('g_flashlight', 'flashlight', fla, { on: A.power(v => { flaL.intensity = v ? 12 : 0; flaLens.material.emissiveIntensity = v ? 3 : 0; }) }, { say: 'the flashlight' });
  const jar = (id, w, x, c) => { const g = K.G(wb, x, 0.91, -0.18); K.C(g, 0.05, 0.05, 0.1, K.m('#e8f4ff', { o: 0.45, r: 0.05 }), 0, 0, 0); K.C(g, 0.052, 0.052, 0.02, K.m(c), 0, 0.1, 0); for (let i = 0; i < 8; i++) K.C(g, 0.003, 0.003, 0.05, steel, (K.rnd() - 0.5) * 0.06, 0.01, (K.rnd() - 0.5) * 0.06).rotation.z = K.rnd(); K.merge(g); R.add(id, w, g, {}, { say: 'the ' + w + 's' }); };
  jar('g_nail', 'nail', 0.75, '#c0392b'); jar('g_screw', 'screw', 0.88, '#2980b9');
  const cord = K.G(peg, 0.75, 0.3, 0.05); for (let i = 0; i < 4; i++) K.T(cord, 0.12 - i * 0.004, 0.012, K.m('#f39c12', { r: 0.5 }), 0, -0.1, i * 0.012, Math.PI * 2, 0, 0);
  K.merge(cord);
  R.add('g_cord', 'extension-cord', cord, {}, { say: 'the extension cord' });
  // shelves (left wall) with boxes and paint cans
  const sh = K.G(r, -2.7, 0, 1.6, Math.PI / 2);
  const shM = K.m('#5f6b78', { mt: 0.6, r: 0.4 });
  for (const x of [-0.75, 0.75]) for (const z of [-0.2, 0.2]) K.B(sh, 0.04, 2.0, 0.04, shM, x, 0, z);
  for (let i = 0; i < 4; i++) K.B(sh, 1.55, 0.03, 0.45, shM, 0, 0.3 + i * 0.5, 0);
  R.add('g_shelf', 'shelf', sh, {}, { say: 'the shelf' });
  const boxM = K.m('#c69c6d', { r: 0.95 });
  K.B(sh, 0.45, 0.3, 0.35, boxM, -0.45, 1.33, 0); K.B(sh, 0.35, 0.25, 0.35, boxM, 0.4, 0.83, 0);
  const cans = K.G(sh, 0.2, 1.83, 0); for (let i = 0; i < 3; i++) { K.C(cans, 0.08, 0.08, 0.16, K.m(['#3498db', '#e74c3c', '#f1c40f'][i], { mt: 0.5, r: 0.4 }), -0.4 + i * 0.2, 0, 0); K.C(cans, 0.081, 0.081, 0.01, steel, -0.4 + i * 0.2, 0.16, 0); }
  K.merge(sh); K.merge(cans);
  R.add('g_paint', 'paint', cans, {}, { say: 'the paint cans' });
  const box = K.G(r, -1.6, 0, 2.3); K.B(box, 0.45, 0.32, 0.38, boxM, 0, 0, 0); K.B(box, 0.46, 0.02, 0.06, K.m('#d9b98c'), 0, 0.32, 0);
  R.add('g_box', 'box', box, { take: A.take(box, new THREE.Vector3(-2.7, 1.83, 2.05), { labels: ['Put the box on the shelf', 'Take the box down'], full: true }) }, { say: 'the box' });
  // ladder leaning on the left wall
  const lad = K.G(r, -2.8, 0, -1.6, Math.PI / 2); const ladM = K.m('#bdc3c7', { mt: 0.8, r: 0.3 });
  const ladInner = K.G(lad); ladInner.rotation.x = -0.2;
  K.B(ladInner, 0.05, 2.4, 0.03, ladM, -0.22, 0, 0); K.B(ladInner, 0.05, 2.4, 0.03, ladM, 0.22, 0, 0); for (let i = 0; i < 7; i++) K.B(ladInner, 0.44, 0.03, 0.04, ladM, 0, 0.25 + i * 0.32, 0);
  K.merge(ladInner);
  R.add('g_ladder', 'ladder', lad, {}, { say: 'the ladder' });
  // bike + helmet + pump (front right)
  const bike = K.G(r, 1.8, 0, 1.9, Math.PI / 2.3);
  const wheel = (x) => { const w = K.G(bike, x, 0.34, 0); K.T(w, 0.32, 0.025, K.m('#1b1b1b', { r: 0.9 }), 0, 0, 0, Math.PI * 2, 0, 0); for (let i = 0; i < 8; i++) K.B(w, 0.004, 0.6, 0.004, steel, 0, -0.3, 0).rotation.z = (i / 8) * Math.PI; return w; };
  const w1 = wheel(-0.52), w2 = wheel(0.52);
  w1.children.forEach((c, i) => { if (i > 0) c.position.set(0, 0, 0); }); w2.children.forEach((c, i) => { if (i > 0) c.position.set(0, 0, 0); });
  const fM = K.m('#16a085', { r: 0.35, mt: 0.4 });
  const bar = (x1, y1, x2, y2) => { const len = Math.hypot(x2 - x1, y2 - y1); const b = K.C(bike, 0.018, 0.018, len, fM, 0, 0, 0); b.position.set((x1 + x2) / 2, (y1 + y2) / 2, 0); b.rotation.z = Math.atan2(y2 - y1, x2 - x1) - Math.PI / 2; };
  bar(-0.52, 0.34, -0.05, 0.36); bar(-0.05, 0.36, 0.38, 0.72); bar(-0.05, 0.36, -0.15, 0.75); bar(-0.15, 0.75, 0.38, 0.72); bar(0.38, 0.72, 0.52, 0.34); bar(-0.52, 0.34, -0.15, 0.75);
  K.RB(bike, 0.2, 0.04, 0.08, 0.02, black, -0.18, 0.78, 0); K.C(bike, 0.012, 0.012, 0.4, black, 0.4, 0.88, 0).rotation.x = Math.PI / 2; bike.children[bike.children.length - 1].position.set(0.4, 0.88, 0);
  K.merge(w1); K.merge(w2); K.merge(bike);
  R.add('g_bike', 'bike', bike, { spin: A.once('Spin the wheel', (o, eng) => { if (eng) eng.tween(w1.rotation, { z: w1.rotation.z - 12 }, 1500); }, { s: 'whoosh' }) }, { say: 'the bike' });
  const pump = K.G(r, 2.35, 0, 1.35);
  K.B(pump, 0.22, 0.02, 0.08, black, 0, 0, 0); K.C(pump, 0.03, 0.03, 0.6, K.m('#2c82c9', { r: 0.4 }), 0, 0.02, 0);
  const handle = K.G(pump, 0, 0.62, 0); K.C(handle, 0.008, 0.008, 0.25, steel, 0, 0, 0); K.B(handle, 0.22, 0.03, 0.03, black, 0, 0.25, 0);
  K.merge(pump);
  R.add('g_pump', 'pump-up', pump, { pump: A.once('Pump up the tire', (o, eng) => { if (eng) { let k = 0; const go = () => { if (k++ > 5) return; eng.tween(handle.position, { y: 0.4 }, 160, () => eng.tween(handle.position, { y: 0.62 }, 160, go)); }; go(); } }, { s: 'pump' }) }, { say: 'the bike pump' });
  const helm = K.G(r, 2.95, 1.6, 1.9, -Math.PI / 2);
  K.S(helm, 0.15, K.m('#e84393', { r: 0.3 }), 0, 0, 0.12, 1, 0.75, 1.2); K.C(helm, 0.01, 0.01, 0.05, steel, 0, 0, 0).rotation.x = Math.PI / 2;
  R.add('g_helmet', 'helmet', helm, { take: A.take(helm, new THREE.Vector3(1.9, 1.75, 2.4), { labels: ['Put on your helmet', 'Hang up your helmet'], full: true, hide: true }) }, { say: 'your helmet' });
  // broom
  const br = K.G(r, 2.75, 0, 2.6); const brI = K.G(br); brI.rotation.z = 0.18;
  K.C(brI, 0.012, 0.012, 1.3, K.m('#c0392b', { r: 0.5 }), 0, 0.12, 0); K.B(brI, 0.3, 0.12, 0.06, K.m('#e1b12c', { r: 1 }), 0, 0, 0);
  K.merge(brI);
  R.add('g_broom', 'broom', br, { sweep: A.once('Sweep the floor', (o, eng) => { if (eng) wiggle(eng, brI, 'x', 0.35, 6, 150); }, { s: 'sweep' }) }, { say: 'the broom' });
  R.cfg.p = 'g';
  R.ceilingLight(0, 0.5, { i: 22, tube: true, dist: 14, color: '#f4f8ff' });
  R.lightSwitch(1.2, 1.15, 3.19);
  R.start.pos = [1.9, 1.6, 2.2];
  R.eye = 1.6;
}

// ================================================================ BACKYARD / GARDEN
function garden(K, R) {
  const { THREE } = K;
  R.lights('day', [5, 8, 3]);
  R.cfg.p = 'ga';
  const r = R.root;
  R.W = 14; R.D = 12; R.H = 6;
  R.scene.fog = new THREE.Fog('#cfe6ff', 14, 32);
  // sky dome
  const sky = new THREE.Mesh(new THREE.SphereGeometry(40, 24, 12), K.m('#ffffff', { basic: true, side: true, map: K.tex.sky('#5aa9f0', '#e6f3ff', 'none') })); sky.material.fog = false; r.add(sky);
  // ground
  const grassM = K.m('#ffffff', { map: K.tex.grass(), r: 1 });
  const ground = K.P(r, 40, 40, grassM, 0, 0, 0, 0, -Math.PI / 2); R.floors.push(ground);
  const lawn = K.G(r); lawn.add(ground);
  R.add('ga_grass', 'grass', lawn, {}, { say: 'the grass', labelY: 0.4 });
  R.objects[R.objects.length - 1].focusPoint = true;
  // house wall behind (with back door) + patio
  const house = K.G(r, 0, 0, 5.2);
  K.B(house, 14, 3.2, 0.3, K.m('#e9dfcf', { r: 0.9 }), 0, 0, 0.15);
  K.B(house, 14.4, 0.25, 0.9, K.m('#7a4b3a', { r: 0.8 }), 0, 3.2, 0.1);
  K.B(house, 1.1, 2.2, 0.05, K.m('#3d6b5e', { r: 0.5 }), 0, 0, -0.02);
  K.B(house, 1.6, 1.1, 0.05, K.m('#bcdff5', { o: 0.7, r: 0.05 }), -3.5, 1.2, -0.02); K.B(house, 1.6, 1.1, 0.05, K.m('#bcdff5', { o: 0.7, r: 0.05 }), 3.5, 1.2, -0.02);
  K.merge(house);
  const patio = K.P(r, 5, 2.4, K.m('#ffffff', { map: K.tex.tiles('#c2b8a3', '#a1977f', 4, [4, 2]), r: 0.8 }), 0, 0.006, 3.9, 0, -Math.PI / 2); R.floors.push(patio);
  // fence around with gate
  const fenceG = K.G(r); const fM = K.m('#f7f4ee', { r: 0.6 });
  const fenceRun = (x1, z1, x2, z2, skip) => { const len = Math.hypot(x2 - x1, z2 - z1), n = Math.floor(len / 0.18); const ang = Math.atan2(x2 - x1, z2 - z1);
    for (let i = 0; i < n; i++) { const t = i / n, x = x1 + (x2 - x1) * t, z = z1 + (z2 - z1) * t; if (skip && skip(x, z)) continue; const p = K.B(fenceG, 0.1, 1.1, 0.03, fM, x, 0, z); p.rotation.y = ang + Math.PI / 2; }
    const rail = (y) => { const b = K.B(fenceG, 0.04, 0.06, len, fM, (x1 + x2) / 2, y, (z1 + z2) / 2); b.rotation.y = ang; }; rail(0.3); rail(0.85); };
  fenceRun(-6.5, -6, 6.5, -6, (x) => Math.abs(x) < 0.6);
  fenceRun(-6.5, -6, -6.5, 5, null); fenceRun(6.5, -6, 6.5, 5, null);
  K.merge(fenceG);
  R.add('ga_fence', 'fence', fenceG, {}, { say: 'the fence' });
  const gate = K.G(r, -0.55, 0, -6); const gateLeaf = K.G(gate);
  for (let i = 0; i < 6; i++) K.B(gateLeaf, 0.1, 1.15, 0.03, fM, 0.1 + i * 0.18, 0, 0);
  K.B(gateLeaf, 1.1, 0.06, 0.04, fM, 0.55, 0.3, 0); K.B(gateLeaf, 1.1, 0.06, 0.04, fM, 0.55, 0.85, 0);
  K.merge(gateLeaf);
  R.add('ga_gate', 'gate', gate, { open: A.hinge(gateLeaf, 'y', 1.5, { s: 'door', sc: 'doorClose' }) }, { say: 'the gate' });
  // tree with leaves, birdhouse, swing hanging from a branch
  const tree = K.G(r, -3.6, 0, -2.6);
  K.C(tree, 0.22, 0.32, 2.4, K.m('#6b4a2f', { r: 0.95 }), 0, 0, 0);
  const branch = K.C(tree, 0.08, 0.12, 1.8, K.m('#6b4a2f', { r: 0.95 }), 0.6, 2.0, 0); branch.rotation.z = -1.1; branch.position.set(0.9, 2.3, 0);
  const crown = K.G(tree, 0, 0, 0); const lM = [K.m('#4f8f3a', { r: 0.9 }), K.m('#5fa346', { r: 0.9 }), K.m('#3f7a30', { r: 0.9 })];
  for (let i = 0; i < 9; i++) { const a = i * 0.8; K.S(crown, 0.9 + (i % 3) * 0.2, lM[i % 3], Math.cos(a) * 0.9, 3.0 + (i % 3) * 0.45, Math.sin(a) * 0.9); }
  K.merge(tree); K.merge(crown);
  R.add('ga_tree', 'tree', tree, {}, { say: 'the tree' });
  R.tick((dt, t) => { crown.rotation.z = Math.sin(t * 0.8) * 0.015; crown.rotation.x = Math.sin(t * 0.6) * 0.01; });
  const bh = K.G(tree, 0.05, 1.7, 0.3);
  K.B(bh, 0.25, 0.25, 0.22, K.m('#d35400', { r: 0.7 }), 0, 0, 0); const roof = K.B(bh, 0.32, 0.03, 0.28, K.m('#2c3e50'), -0.07, 0.27, 0); roof.rotation.z = 0.5; const roof2 = K.B(bh, 0.32, 0.03, 0.28, K.m('#2c3e50'), 0.07, 0.27, 0); roof2.rotation.z = -0.5;
  K.C(bh, 0.04, 0.04, 0.01, K.m('#111'), 0, 0.13, 0.112).rotation.x = Math.PI / 2;
  K.merge(bh);
  R.add('ga_birdhouse', 'birdhouse', bh, {}, { say: 'the birdhouse' });
  const sw = K.G(r, -2.0, 2.95, -2.6); const ropeM = K.m('#c8a26a');
  const swing = K.G(sw);
  K.C(swing, 0.01, 0.01, 2.4, ropeM, -0.25, -2.45, 0); K.C(swing, 0.01, 0.01, 2.4, ropeM, 0.25, -2.45, 0);
  K.RB(swing, 0.6, 0.04, 0.25, 0.01, K.m('#a0522d', { r: 0.6 }), 0, -2.5, 0);
  K.merge(swing);
  let swingAmp = 0;
  R.add('ga_swing', 'swing', sw, { swing: A.once('Push the swing', () => { swingAmp = 0.5; }, { s: 'swing' }) }, { say: 'the swing', labelY: 1.0 });
  R.tick((dt, t) => { swingAmp *= Math.pow(0.82, dt); swing.rotation.x = Math.sin(t * 2.2) * swingAmp; });
  // falling leaves + a leaf pile
  const leafM = K.m('#d98e2b', { r: 1, side: true });
  const leaves = K.G(r); for (let i = 0; i < 12; i++) { const l = K.P(leaves, 0.08, 0.05, leafM, -3.6 + (K.rnd() - 0.5) * 3, K.rnd() * 3, -2.6 + (K.rnd() - 0.5) * 3, K.rnd() * 3); l.castShadow = false; }
  R.tick((dt, t) => { leaves.children.forEach((l, i) => { l.position.y -= dt * 0.35; l.rotation.x += dt * 2; l.position.x += Math.sin(t * 2 + i) * dt * 0.2; if (l.position.y < 0.02) l.position.y = 3 + K.rnd(); }); });
  const pileG = K.G(r, -2.2, 0, -0.9); const pileLeaves = []; for (let i = 0; i < 18; i++) { const l = K.P(pileG, 0.12, 0.07, leafM, (K.rnd() - 0.5) * 1.2, 0.02 + K.rnd() * 0.02, (K.rnd() - 0.5) * 1.2, K.rnd() * 3, -Math.PI / 2); pileLeaves.push([l, l.position.clone()]); }
  R.add('ga_leaf', 'leaf', pileG, {}, { say: 'the leaves', labelY: 0.3 });
  // rake leaning on the fence
  const rake = K.G(r, -5.2, 0, -5.8); const rk = K.G(rake); rk.rotation.x = 0.2;
  K.C(rk, 0.015, 0.015, 1.5, K.m('#b5651d'), 0, 0.15, 0); K.B(rk, 0.45, 0.04, 0.03, K.m('#4a4e54', { mt: 0.7 }), 0, 0.1, 0); for (let i = 0; i < 9; i++) K.B(rk, 0.01, 0.12, 0.01, K.m('#4a4e54', { mt: 0.7 }), -0.2 + i * 0.05, 0, 0);
  R.add('ga_rake', 'rake', rake, { rake: A.once('Rake the leaves', (o, eng) => { pileLeaves.forEach(([l, p], i) => tw(eng, l.position, { x: p.x * 0.25, z: p.z * 0.25, y: 0.02 + (i % 5) * 0.03 }, 900, {})); if (eng) wiggle(eng, rk, 'x', 0.3, 4, 160); }, { s: 'sweep' }) }, { say: 'the rake' });
  // flower bed with flowers + weeds (right)
  const bed = K.G(r, 3.6, 0, 0.0);
  K.B(bed, 1.4, 0.15, 3.4, K.m('#5b3a26', { r: 1 }), 0, 0, 0);
  const flowers = K.G(bed); const petal = ['#ff6b6b', '#feca57', '#ff9ff3', '#ffffff', '#a29bfe'];
  const heads = [];
  for (let i = 0; i < 16; i++) { const fx = (i % 4) * 0.32 - 0.48, fz = Math.floor(i / 4) * 0.8 - 1.2; K.C(flowers, 0.01, 0.01, 0.45, K.m('#3f7a30'), fx, 0.15, fz); const h = K.G(flowers, fx, 0.62, fz); for (let k = 0; k < 5; k++) K.S(h, 0.04, K.m(petal[i % petal.length], { r: 0.8 }), Math.cos(k * 1.256) * 0.045, 0, Math.sin(k * 1.256) * 0.045, 1, 0.4, 1); K.S(h, 0.03, K.m('#f9ca24'), 0, 0.01, 0); K.merge(h); heads.push(h); }
  K.merge(flowers);
  R.add('ga_flower', 'flower', flowers, {}, { say: 'the flowers' });
  R.tick((dt, t) => heads.forEach((h, i) => { h.rotation.z = Math.sin(t * 1.5 + i) * 0.08; }));
  const weeds = K.G(bed); const wM = K.m('#7a8f2a', { r: 1 });
  for (let i = 0; i < 7; i++) { const wx = (K.rnd() - 0.5) * 1.1, wz = (K.rnd() - 0.5) * 3; for (let k = 0; k < 4; k++) { const b = K.B(weeds, 0.02, 0.18 + K.rnd() * 0.1, 0.01, wM, wx + k * 0.02, 0.15, wz); b.rotation.z = (k - 1.5) * 0.3; } }
  K.merge(weeds);
  R.add('ga_weeds', 'weeds', weeds, {
    pulled: A.flag((v) => { weeds.visible = !v; }),
    pull: A.once('Pull the weeds', (o, eng) => { if (eng) { eng.tween(weeds.position, { y: 0.6 }, 400, () => eng.act('ga_weeds', 'pulled', true, { quiet: true })); } else weeds.visible = false; }, { s: 'whoosh', reset: () => { weeds.position.y = 0; } }),
  }, { say: 'the weeds' });
  R.objects.find(o => o.id === 'ga_weeds').acts.pulled.apply = (v) => { weeds.visible = !v; if (!v) weeds.position.y = 0; };
  // bushes along the back fence
  const bushes = K.G(r); for (let i = 0; i < 5; i++) { const bx = 1.5 + i * 0.95; K.S(bushes, 0.55, lM[i % 3], bx, 0.4, -5.4, 1, 0.75, 0.8); K.S(bushes, 0.4, lM[(i + 1) % 3], bx + 0.35, 0.35, -5.3, 1, 0.8, 0.8); }
  K.merge(bushes);
  R.add('ga_bush', 'bush', bushes, {}, { say: 'the bushes' });
  // vegetable patch: soil, shovel, seeds, wheelbarrow
  const soil = K.G(r, -0.8, 0, -3.2); K.RB(soil, 2.2, 0.12, 1.2, 0.05, K.m('#5a3d2b', { r: 1 }), 0, 0, 0);
  const sprouts = K.G(soil); for (let i = 0; i < 10; i++) { const s = K.S(sprouts, 0.05, K.m('#6ab04c'), -0.9 + i * 0.2, 0.15, (i % 2 ? 0.25 : -0.25), 1, 1.4, 0.6); } K.merge(sprouts); sprouts.scale.setScalar(0.01); sprouts.visible = false;
  R.add('ga_soil', 'soil', soil, {}, { say: 'the soil' });
  const shovel = K.G(r, 0.5, 0.1, -3.4, 0.4); K.C(shovel, 0.015, 0.015, 1.0, K.m('#b5651d'), 0, 0.15, 0); K.B(shovel, 0.2, 0.26, 0.02, K.m('#7f8c8d', { mt: 0.8, r: 0.35 }), 0, -0.08, 0); shovel.rotation.z = 0.15;
  K.merge(shovel);
  R.add('ga_shovel', 'shovel', shovel, { dig: A.once('Dig a hole', (o, eng) => { if (eng) bob(eng, shovel, 0.12, 2, 160); }, { s: 'sweep' }) }, { say: 'the shovel' });
  const seeds = K.G(r, -1.9, 0.12, -2.55, 0.3); K.B(seeds, 0.1, 0.14, 0.01, K.m('#f6e58d', { r: 0.8 }), 0, 0, 0); K.S(seeds, 0.03, K.m('#f0932b'), 0, 0.08, 0.007, 1, 1, 0.2);
  K.merge(seeds);
  R.add('ga_seeds', 'seeds', seeds, { plant: A.once('Plant the seeds', (o, eng) => { sprouts.visible = true; tw(eng, sprouts.scale, { x: 1, y: 1, z: 1 }, 1500, {}); }, { s: 'sweep', reset: () => { sprouts.visible = false; sprouts.scale.setScalar(0.01); } }) }, { say: 'the seeds' });
  const wb = K.G(r, 1.3, 0, -1.8, -0.6);
  const wbM = K.m('#27ae60', { r: 0.4, mt: 0.3 });
  K.B(wb, 0.6, 0.06, 0.8, wbM, 0, 0.35, 0); K.B(wb, 0.6, 0.3, 0.04, wbM, 0, 0.38, 0.4).rotation.x = 0.4; K.B(wb, 0.6, 0.3, 0.04, wbM, 0, 0.38, -0.38); K.B(wb, 0.04, 0.3, 0.8, wbM, -0.3, 0.38, 0); K.B(wb, 0.04, 0.3, 0.8, wbM, 0.3, 0.38, 0);
  const wbW = K.C(wb, 0.16, 0.16, 0.06, K.m('#1b1b1b'), 0, 0.16, 0.55); wbW.rotation.z = Math.PI / 2; wbW.position.set(0, 0.16, 0.55);
  K.C(wb, 0.015, 0.015, 0.9, K.m('#b5651d'), -0.25, 0.4, -0.7).rotation.x = Math.PI / 2 - 0.2; K.C(wb, 0.015, 0.015, 0.9, K.m('#b5651d'), 0.25, 0.4, -0.7).rotation.x = Math.PI / 2 - 0.2;
  wb.children.slice(-2).forEach((c, i) => c.position.set(i ? 0.25 : -0.25, 0.42, -0.75));
  const load = K.RB(wb, 0.5, 0.01, 0.7, 0.04, K.m('#5a3d2b', { r: 1 }), 0, 0.4, 0); load.visible = false;
  K.merge(wb, [load]);
  R.add('ga_wheelbarrow', 'wheelbarrow', wb, { load: A.once('Put the soil in the wheelbarrow', (o, eng) => { load.visible = true; tw(eng, load.scale, { y: 18 }, 800, {}); }, { s: 'pour', reset: () => { load.visible = false; load.scale.y = 1; } }) }, { say: 'the wheelbarrow' });
  // watering can, flowerpots, hose reel, mower, sprinkler, bench
  const can = K.G(r, 2.6, 0, 1.9, -0.6);
  K.C(can, 0.14, 0.16, 0.28, K.m('#2e86de', { r: 0.4, mt: 0.3 }), 0, 0, 0); K.C(can, 0.015, 0.03, 0.4, K.m('#2e86de', { r: 0.4, mt: 0.3 }), 0.2, 0.12, 0).rotation.z = -0.9;
  can.children[1].position.set(0.25, 0.22, 0); K.T(can, 0.12, 0.015, K.m('#2e86de'), -0.02, 0.3, 0, Math.PI, 0, 0);
  K.merge(can);
  const canDrops = K.G(r, 3.3, 0.6, 1.4); for (let i = 0; i < 10; i++) K.S(canDrops, 0.012, K.m('#9fd4ee', { o: 0.8 }), (K.rnd() - 0.5) * 0.2, -K.rnd() * 0.5, (K.rnd() - 0.5) * 0.2); canDrops.visible = false;
  R.add('ga_can', 'watering-can', can, { water: A.once('Water the plants', (o, eng) => {
    if (!eng) return; const hp = can.position.clone();
    eng.tween(can.position, { x: 3.1, y: 0.5, z: 1.2 }, 600, () => { eng.tween(can.rotation, { z: -0.7 }, 300, () => { canDrops.visible = true; sound.one('pour'); setTimeout(() => { canDrops.visible = false; eng.tween(can.rotation, { z: 0 }, 300); eng.tween(can.position, { x: hp.x, y: hp.y, z: hp.z }, 600); }, 1400); }); });
  }, { s: 'whoosh' }) }, { say: 'the watering can' });
  R.tick(dt => { if (canDrops.visible) canDrops.children.forEach(d => { d.position.y -= dt * 2; if (d.position.y < -0.55) d.position.y = 0; }); });
  const pots = K.G(r); for (const [x, s] of [[-2.2, 1.2], [-1.4, 0.9], [2.2, 1.0]]) plant(K, pots, x, 0, 4.5, s, '#c0643b');
  R.add('ga_pot', 'flowerpot', pots, {}, { say: 'the flowerpots' });
  const hr = K.G(r, 1.4, 0, 4.75);
  K.C(hr, 0.25, 0.25, 0.12, K.m('#2d3436'), 0, 0.35, 0).rotation.x = Math.PI / 2; hr.children[0].position.set(0, 0.35, 0);
  for (let i = 0; i < 6; i++) K.T(hr, 0.2, 0.02, K.m('#27ae60', { r: 0.5 }), 0, 0.35, -0.04 + i * 0.016, Math.PI * 2, 0, 0);
  K.B(hr, 0.05, 0.4, 0.05, K.m('#2d3436'), -0.25, 0, 0); K.B(hr, 0.05, 0.4, 0.05, K.m('#2d3436'), 0.25, 0, 0);
  K.merge(hr);
  const spray = K.G(hr, 0.3, 0.3, -0.6); for (let i = 0; i < 18; i++) K.S(spray, 0.012, K.m('#bde4f7', { o: 0.75 }), 0, 0, -i * 0.08); spray.visible = false;
  R.add('ga_hose', 'hose', hr, { on: A.power(v => { spray.visible = v; }, { loop: 'water' }) }, { say: 'the hose' });
  R.tick((dt, t) => { if (spray.visible) spray.children.forEach((d, i) => { const k = ((t * 2 + i / 18) % 1); d.position.set(Math.sin(t * 3) * 0.1, 0.25 * Math.sin(k * Math.PI) * 2 - k * 0.6, -k * 2.0); }); });
  const mower = K.G(r, -1.6, 0, 3.1, 0.3);
  K.RB(mower, 0.55, 0.22, 0.6, 0.05, K.m('#e74c3c', { r: 0.35, mt: 0.3 }), 0, 0.12, 0);
  for (const [x, z] of [[-0.27, 0.22], [0.27, 0.22], [-0.27, -0.22], [0.27, -0.22]]) { const w = K.C(mower, 0.08, 0.08, 0.05, K.m('#1b1b1b'), x, 0.08, z); w.rotation.z = Math.PI / 2; w.position.set(x, 0.08, z); }
  K.C(mower, 0.08, 0.08, 0.1, K.m('#2d3436'), 0, 0.34, -0.05);
  const mh = K.G(mower, 0, 0.3, 0.3); const hb1 = K.C(mh, 0.012, 0.012, 0.85, K.m('#2d3436'), -0.2, 0, 0); hb1.rotation.x = -0.6; const hb2 = K.C(mh, 0.012, 0.012, 0.85, K.m('#2d3436'), 0.2, 0, 0); hb2.rotation.x = -0.6;
  K.merge(mh); K.merge(mower);
  let mowT = 0;
  const mo = R.add('ga_mower', 'lawn-mower', mower, { on: A.power(() => {}, { loop: 'mower', labels: ['Start the lawn mower', 'Turn off the lawn mower'], full: true }) }, { say: 'the lawn mower' });
  R.tick((dt, t) => { if (mo.st.on) { mowT += dt; mower.position.x = -1.6 + Math.sin(mowT * 0.6) * 0.9; mower.position.y = Math.sin(t * 50) * 0.003; } });
  const spr = K.G(r, 0.6, 0, 0.4);
  K.C(spr, 0.08, 0.1, 0.05, K.m('#f1c40f', { r: 0.4 }), 0, 0, 0); const head = K.G(spr, 0, 0.1, 0); K.C(head, 0.015, 0.015, 0.1, K.m('#7f8c8d', { mt: 0.7 }), 0, -0.05, 0); K.B(head, 0.3, 0.02, 0.02, K.m('#7f8c8d', { mt: 0.7 }), 0, 0.04, 0);
  K.merge(spr); K.merge(head);
  const jets = K.G(head); for (let i = 0; i < 24; i++) K.S(jets, 0.014, K.m('#bde4f7', { o: 0.7 }), 0, 0, 0); jets.visible = false;
  R.add('ga_sprinkler', 'sprinkler', spr, { on: A.power(v => { jets.visible = v; }, { loop: 'sprinkler' }) }, { say: 'the sprinkler' });
  R.tick((dt, t) => { const o = R.objects.find(x => x.id === 'ga_sprinkler'); if (!o.st.on) return; head.rotation.y += dt * 2.5; jets.children.forEach((d, i) => { const side = i % 2 ? 1 : -1, k = ((t * 1.2 + (i >> 1) / 12) % 1); d.position.set(side * (0.15 + k * 1.6), 0.05 + Math.sin(k * Math.PI) * 0.7, 0); }); });
  const bench = K.G(r, -4.6, 0, 0.6, Math.PI / 2);
  const bwM = K.m('#a0693c', { r: 0.6 }), biM = K.m('#2d3436', { mt: 0.6, r: 0.4 });
  for (let i = 0; i < 4; i++) K.B(bench, 1.5, 0.03, 0.09, bwM, 0, 0.45, -0.15 + i * 0.1);
  for (let i = 0; i < 2; i++) K.B(bench, 1.5, 0.09, 0.03, bwM, 0, 0.6 + i * 0.13, -0.22);
  for (const x of [-0.65, 0.65]) { K.B(bench, 0.05, 0.45, 0.4, biM, x, 0, 0); K.B(bench, 0.05, 0.4, 0.05, biM, x, 0.45, -0.22); }
  K.merge(bench);
  R.add('ga_bench', 'bench', bench, { sit: A.once('Sit on the bench', (o, eng) => { if (eng) { eng.tween(eng.camProxy, { x: -4.5, z: 0.6, y: 1.1 }, 1100); eng.lookAtPoint(new THREE.Vector3(2, 1, 0.6), 1100); } }, { s: 'whoosh' }) }, { say: 'the bench' });
  // birds and a butterfly
  const birdM = K.m('#3b5b92', { r: 0.6 }), birdB = K.m('#e67e22', { r: 0.6 });
  const birds = K.G(r); const birdList = [];
  for (let i = 0; i < 3; i++) {
    const b = K.G(birds); K.S(b, 0.06, birdM, 0, 0, 0, 1.3, 1, 1); K.S(b, 0.04, birdB, 0.05, 0.03, 0, 1, 1, 1); K.S(b, 0.035, birdM, 0.08, 0.07, 0); K.C(b, 0.0, 0.012, 0.03, K.m('#f1c40f'), 0.12, 0.06, 0).rotation.z = -Math.PI / 2;
    const wingL = K.B(b, 0.08, 0.01, 0.1, birdM, -0.01, 0.03, 0.06), wingR = K.B(b, 0.08, 0.01, 0.1, birdM, -0.01, 0.03, -0.06);
    K.merge(b, [wingL, wingR]);
    birdList.push({ b, wingL, wingR, ph: i * 2.1, perch: [[-3.0, 1.15, -5.98], [3.5, 1.15, -5.98], [-3.4, 3.9, -2.4]][i] });
  }
  R.add('ga_bird', 'bird', birds, { chirp: A.once('Listen to the birds', () => {}, { s: 'success' }) }, { say: 'the birds' });
  R.tick((dt, t) => birdList.forEach((B, i) => {
    const cyc = (t + B.ph * 3) % 16; const [px, py, pz] = B.perch;
    if (cyc < 11) { B.b.position.set(px + Math.sin(t * 0.7 + i) * 0.05, py + Math.abs(Math.sin(t * 6 + i)) * 0.02, pz); B.wingL.rotation.x = B.wingR.rotation.x = 0; B.b.rotation.y = Math.sin(t * 0.5 + i) * 0.6; }
    else { const k = (cyc - 11) / 5, a = k * Math.PI * 2; B.b.position.set(px + Math.sin(a) * 2.5, py + 1.2 * Math.sin(k * Math.PI), pz + 2 - Math.cos(a) * 2); B.wingL.rotation.x = Math.sin(t * 30) * 0.9; B.wingR.rotation.x = -Math.sin(t * 30) * 0.9; B.b.rotation.y = -a; }
  }));
  const bf = K.G(r); const bfW = K.m('#ff7f50', { r: 0.6, side: true });
  const wl = K.P(bf, 0.08, 0.06, bfW, -0.04, 0, 0, 0, -Math.PI / 2), wr2 = K.P(bf, 0.08, 0.06, bfW, 0.04, 0, 0, 0, -Math.PI / 2);
  K.C(bf, 0.006, 0.006, 0.06, K.m('#222'), 0, -0.03, 0).rotation.x = Math.PI / 2;
  R.add('ga_butterfly', 'butterfly', bf, {}, { say: 'the butterfly' });
  R.tick((dt, t) => { bf.position.set(3.4 + Math.sin(t * 0.5) * 0.8, 0.9 + Math.sin(t * 1.7) * 0.25, Math.sin(t * 0.33) * 1.4); bf.rotation.y = t * 0.5; wl.rotation.z = Math.sin(t * 18) * 0.9; wr2.rotation.z = -Math.sin(t * 18) * 0.9; });
  R.bounds = { minX: -6, maxX: 6, minZ: -5.5, maxZ: 4.6 };
  R.start = { pos: [0, 1.6, 3.6], from: [0, 1.6, 5.8], yaw: 0 };
  // back door of the house: the entry
  const bdp = K.G(r, -0.55, 0, 5.05); const bdl = K.G(bdp, 0.55, 0, 0); K.B(bdl, 1.08, 2.18, 0.05, K.m('#3d6b5e', { r: 0.5 }), 0, 0, 0); K.S(bdl, 0.035, K.m('#c9a96a', { mt: 0.9, r: 0.25 }), 0.42, 1.0, -0.04);
  R.add('ga_door', 'door', bdp, { open: A.hinge(bdp, 'y', 1.6) }, { say: 'the back door' });
  R.entryDoor = 'ga_door';
  R.ambient = ['birds', 'wind'];
}

const BUILDERS = { bedroom, kitchen, bathroom, living, office, laundry, garage, garden };
export const ROOM_IDS = Object.keys(BUILDERS);

export function buildRoom(id, env) {
  const K = kit(env);
  const prefix = { bedroom: 'b', kitchen: 'k', bathroom: 'ba', living: 'l', office: 'o', laundry: 'la', garage: 'g', garden: 'ga' }[id];
  const R = new Room(K, env, { p: prefix, id });
  R.engine = env.engine;
  BUILDERS[id](K, R);
  const out = R.finish();
  out.startStates = R.startStates || {};
  // apply initial states without sounds
  for (const [oid, st] of Object.entries(out.startStates)) {
    const o = out.objects.find(x => x.id === oid); if (!o) continue;
    for (const [k, v] of Object.entries(st)) if (o.acts[k]) { o.st[k] = v; o.acts[k].apply(v, o, null, { instant: true }); }
  }
  // garden "front" for thumbnails etc.
  for (const o of out.objects) o.front = o.front || new env.THREE.Vector3(0.35, 0.35, 1);
  return out;
}
