// Procedural 3D rooms. Every object is built from simple shapes (boxes, cylinders, spheres)
// with shared materials and small canvas textures: light to download, fast on phones,
// and easy to recognise. Each interactive object has an id, the word it teaches (w)
// and actions (open/close, turn on/off, take, one-shot actions).
import * as sound from './sound.js';

// ---------------------------------------------------------------- kit
function kit(env) {
  const { THREE, quality } = env;
  const low = quality === 'low', shadows = quality !== 'low' && !env.thumbs;
  const mats = new Map(), texs = new Map(), vcOK = new WeakSet();
  const m = (color, o = {}) => {
    const key = color + JSON.stringify(o, (k, v) => (v && v.isTexture ? v.uuid : v));
    if (mats.has(key)) return mats.get(key);
    const p = { color: new THREE.Color(color) };
    if (o.map) p.map = o.map;
    if (o.e) { p.emissive = new THREE.Color(o.e); p.emissiveIntensity = o.ei ?? 1; }
    if (o.o != null) { p.transparent = true; p.opacity = o.o; p.depthWrite = o.o > 0.6; }
    if (o.side) p.side = THREE.DoubleSide;
    if (o.vc) p.vertexColors = true;
    let mat;
    if (o.basic) { const bp = { ...p, toneMapped: o.tm ?? true, fog: false }; delete bp.emissive; delete bp.emissiveIntensity; mat = new THREE.MeshBasicMaterial(bp); }
    else if (low) mat = new THREE.MeshLambertMaterial(p);
    else mat = new THREE.MeshStandardMaterial({ ...p, roughness: o.r ?? 0.75, metalness: o.mt ?? 0 });
    // o.rm: roughness and metalness come from a per-vertex attribute, so parts with different finishes share one mesh
    if (o.rm && mat.isMeshStandardMaterial) {
      mat.onBeforeCompile = sh => {
        sh.vertexShader = 'attribute vec2 rm;\nvarying vec2 vRM;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vRM = rm;');
        sh.fragmentShader = 'varying vec2 vRM;\n' + sh.fragmentShader.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;');
      };
      mat.customProgramCacheKey = () => 'rm';
    }
    mats.set(key, mat);
    // plain opaque colours can be baked into vertex colours when a static group is merged
    if (!o.map && !o.e && o.o == null && !o.side && !o.basic && !o.vc) vcOK.add(mat);
    return mat;
  };
  // Only objects bigger than ~18 cm cast shadows: small props add draw calls without visible benefit.
  const prep = (mesh, parent) => {
    let cast = shadows;
    if (cast) { mesh.geometry.computeBoundingSphere(); const sc = Math.max(mesh.scale.x, mesh.scale.y, mesh.scale.z); cast = mesh.geometry.boundingSphere.radius * sc > 0.09 && !(mesh.material.transparent); }
    mesh.castShadow = cast; mesh.receiveShadow = shadows; if (parent) parent.add(mesh); return mesh;
  };
  // Merge the direct mesh children of a static group that share a material into one mesh (fewer draw calls).
  // opt.vc: then also bake plain colours into vertex colours, so a many-coloured static object is a single draw call.
  const merge = (group, keep = [], opt = {}) => {
    if (!THREE.mergeGeometries) return group;
    const by = new Map();
    for (const c of [...group.children]) if (c.isMesh && !keep.includes(c) && !c.userData.keep && c.visible) { if (!by.has(c.material)) by.set(c.material, []); by.get(c.material).push(c); }
    for (const [mat, list] of by) {
      if (list.length < 2) continue;
      const geos = list.map(m => { m.updateMatrix(); const g = m.geometry.clone(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); g.morphAttributes = {}; g.clearGroups(); g.applyMatrix4(m.matrix); return g; });
      if (!geos.every(g => g.attributes.uv && g.attributes.normal)) { geos.forEach(g => g.dispose()); continue; }
      const merged = THREE.mergeGeometries(sameIndexing(geos), false); geos.forEach(g => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = list.some(m => m.castShadow); mesh.receiveShadow = list.some(m => m.receiveShadow);
      group.add(mesh);
      for (const m of list) { group.remove(m); m.geometry.dispose(); }
    }
    if (opt.vc) mergeVC(group, keep, opt.rm);
    return group;
  };
  // mergeGeometries needs all-indexed or all-non-indexed input; rounded boxes are non-indexed
  const sameIndexing = geos => geos.every(g => g.index) ? geos : geos.map(g => (g.index ? g.toNonIndexed() : g));
  const mergeVC = (group, keep, rm) => {
    const by = new Map();
    for (const c of [...group.children]) if (c.isMesh && !keep.includes(c) && !c.userData.keep && c.visible && vcOK.has(c.material)) {
      const mm = c.material, k = mm.type + (rm ? '' : '|' + (mm.roughness ?? '') + '|' + (mm.metalness ?? ''));
      if (!by.has(k)) by.set(k, []); by.get(k).push(c);
    }
    for (const list of by.values()) {
      if (list.length < 2) continue;
      const geos = list.map(me => {
        me.updateMatrix(); const g = me.geometry.clone();
        for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
        g.morphAttributes = {}; g.clearGroups(); g.applyMatrix4(me.matrix);
        const n = g.attributes.position.count, col = new Float32Array(n * 3), cc = me.material.color;
        for (let i = 0; i < n; i++) { col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b; }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        if (rm) { const a = new Float32Array(n * 2); for (let i = 0; i < n; i++) { a[i * 2] = me.material.roughness ?? 0.75; a[i * 2 + 1] = me.material.metalness ?? 0; } g.setAttribute('rm', new THREE.BufferAttribute(a, 2)); }
        return g;
      });
      if (!geos.every(g => g.attributes.uv && g.attributes.normal)) { geos.forEach(g => g.dispose()); continue; }
      const merged = THREE.mergeGeometries(sameIndexing(geos), false); geos.forEach(g => g.dispose());
      if (!merged) continue;
      const m0 = list[0].material;
      const mesh = new THREE.Mesh(merged, rm ? m('#ffffff', { vc: true, rm: true }) : m('#ffffff', { vc: true, r: m0.roughness ?? 0.75, mt: m0.metalness ?? 0 }));
      mesh.castShadow = list.some(q => q.castShadow); mesh.receiveShadow = list.some(q => q.receiveShadow);
      group.add(mesh);
      for (const q of list) { group.remove(q); q.geometry.dispose(); }
    }
  };
  const G = (p, x = 0, y = 0, z = 0, ry = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; if (p) p.add(g); return g; };
  const box = (w, h, d) => {
    if (low || !THREE.RoundedBoxGeometry) return new THREE.BoxGeometry(w, h, d);
    const mn = Math.min(w, h, d), mx = Math.max(w, h, d);
    const r = Math.min(0.014, mn * 0.3, mx * 0.06);
    if (r < 0.0012) return new THREE.BoxGeometry(w, h, d);
    return new THREE.RoundedBoxGeometry(w, h, d, mx > 0.4 ? 2 : 1, r);
  };
  const B = (p, w, h, d, mat, x = 0, y = 0, z = 0) => { const me = new THREE.Mesh(box(w, h, d), mat); me.position.set(x, y + h / 2, z); return prep(me, p); };
  // sharp box, for pieces that must meet without a seam (wall segments)
  const Bs = (p, w, h, d, mat, x = 0, y = 0, z = 0) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); me.position.set(x, y + h / 2, z); return prep(me, p); };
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
    const sc = low ? 1 : 2;
    const c = document.createElement('canvas'); c.width = w * sc; c.height = h * sc;
    const g = c.getContext('2d'); g.scale(sc, sc); draw(g, w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); t.anisotropy = env.aniso || 8;
    texs.set(key, t); return t;
  };
  // photographs used as textures (all CC0, in assets/tex). The picture is loaded once per page and shared by every
  // build; until it has arrived the texture is a single pixel of its average colour, so nothing shows up black.
  const pending = [];
  const photo = (url, rep = [1, 1], avg = '#888888') => {
    const key = 'photo:' + url + rep;
    if (texs.has(key)) return texs.get(key);
    const px = document.createElement('canvas'); px.width = px.height = 1;
    const pg = px.getContext('2d'); pg.fillStyle = avg; pg.fillRect(0, 0, 1, 1);
    const t = new THREE.Texture(px); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); t.anisotropy = env.aniso || 8;
    // a texture that has been on the GPU keeps its size: it is freed first, so the photograph is uploaded at its own size
    const e = photoImg(url), use = () => { if (e.img.naturalWidth) { t.dispose(); t.image = e.img; t.needsUpdate = true; } };
    if (e.img.complete) use(); else pending.push(e.ready.then(use));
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
  return { THREE, m, G, B, Bs, RB, C, S, T, P, tex, canvasTex, photo, pending, low, shadows, rnd, dispose, merge };
}

const photoImgs = new Map();
function photoImg(url) {
  let e = photoImgs.get(url);
  if (!e) { const img = new Image(); e = { img, ready: new Promise(res => { img.onload = img.onerror = () => res(); }) }; img.src = url; photoImgs.set(url, e); }
  return e;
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
  hinge: (pivot, axis, openVal, o = {}) => ({ type: 'toggle', labels: o.labels || ['Open', 'Close'], full: o.full ?? !!o.labels, word: o.word, needs: o.needs, needsMsg: o.needsMsg || 'locked',
    apply(v, ob, eng, opts) { snd(eng, opts, v ? (o.s || 'door') : (o.sc || 'doorClose')); tw(eng, pivot.rotation, { [axis]: v ? openVal : 0 }, o.ms || 650, opts); o.after && o.after(v, ob, eng, opts); } }),
  slide: (node, axis, delta, o = {}) => {
    const home = node.position[axis];
    return { type: 'toggle', labels: o.labels || ['Open', 'Close'], full: o.full ?? !!o.labels,
      apply(v, ob, eng, opts) { snd(eng, opts, o.s || 'drawer'); tw(eng, node.position, { [axis]: home + (v ? delta : 0) }, o.ms || 450, opts); o.after && o.after(v, ob, eng, opts); } };
  },
  power: (fn, o = {}) => ({ type: 'toggle', labels: o.labels || ['Turn on', 'Turn off'], full: o.full ?? !!o.labels, needs: o.needs, needsMsg: o.needsMsg,
    apply(v, ob, eng, opts) { snd(eng, opts, o.s || 'click'); if (o.loop) lp(eng, o.loop, v); fn(v, ob, eng, opts); } }),
  take: (node, to, o = {}) => {
    const home = node.position.clone(), homeRot = node.rotation.clone(), homeScale = node.scale.clone();
    return { type: 'toggle', labels: o.labels || ['Take', 'Put back'], full: o.full ?? !!o.labels, needs: o.needs, needsMsg: o.needsMsg,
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
function wiggle(eng, node, axis = 'z', amp = 0.25, times = 4, ms = 110, done) {
  if (!eng) { done && done(); return; }
  const base = node.rotation[axis]; let i = 0;
  const go = () => { if (i >= times) { eng.tween(node.rotation, { [axis]: base }, ms, done); return; } eng.tween(node.rotation, { [axis]: base + (i % 2 ? -amp : amp) }, ms, go); i++; };
  go();
}
// Back and forth along an axis (sawing with a knife)
function saw(eng, node, axis = 'x', d = 0.04, times = 3, ms = 120) {
  if (!eng) return;
  const base = node.position[axis]; let i = 0;
  const go = () => { if (i >= times * 2) { eng.tween(node.position, { [axis]: base }, ms); return; } eng.tween(node.position, { [axis]: base + (i % 2 ? -d : d) }, ms, go); i++; };
  go();
}
// Carry a utensil over another thing, work there for a moment, and put it back where it was
function visit(eng, node, target, work, dy = 0.12) {
  if (!eng) return;
  const home = { x: node.position.x, y: node.position.y, z: node.position.z };
  const p = node.parent.worldToLocal(target.getWorldPosition(node.position.clone()));
  eng.tween(node.position, { x: p.x, y: p.y + dy, z: p.z }, 450, () => work(() => eng.tween(node.position, home, 450)));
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
    this.labelDist = 7;   // names show on things closer than this (metres); open-air places see farther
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
    return { objects: r.objects, floors: r.floors, start: r.start, bounds: r.bounds, entryDoor: r.entryDoor, eye: r.eye, labelDist: r.labelDist,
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
      const c = sun.shadow.camera; c.left = -6; c.right = 6; c.top = 6; c.bottom = -6; c.near = 0.5; c.far = 25; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02; sun.shadow.radius = 3;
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
        const box = wd.ax === 'x' ? K.Bs(r, len, hi - lo, t, wallMat, x, lo, z) : K.Bs(r, t, hi - lo, len, wallMat, x, lo, z);
        box.castShadow = false;
        // texture in wall coordinates (1 unit = wall height), so tiles keep their size and line up
        // across the pieces around doors and windows instead of stretching with each piece
        const uv = box.geometry.attributes.uv, hh = hi - lo, along = wd.ax === 'x' ? [4, 5] : [0, 1];
        for (let i = 0; i < uv.count; i++) {
          const f = Math.floor(i / 4), u = uv.getX(i), v = uv.getY(i);
          if (!along.includes(f)) { uv.setXY(i, u * t / h, v * hh / h); continue; }
          const fwd = (wd.ax === 'x' && f === 4);
          uv.setXY(i, (fwd ? a + u * len : u * len - b) / h, (lo + v * hh) / h);
        }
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
    // the room itself is vocabulary too: floor, walls, ceiling, baseboard, door frame
    const { THREE: T3 } = K, p = this.cfg.p;
    const wrap = (id, word, mats, extra) => {
      const list = r.children.filter(m => m.isMesh && mats.includes(m.material)); if (!list.length) return null;
      const g = K.G(r); for (const m of list) g.add(m);
      return this.add(id, word, g, {}, extra);
    };
    wrap(p + '_floor', 'floor', [floorMat], { say: 'the floor', aim: this.aimFloor(), labelAt: new T3.Vector3(w * 0.18, 0.03, d * 0.22) });
    wrap(p + '_wall', 'wall', [wallMat], { say: 'the wall', aim: this.aimWall(), labelAt: new T3.Vector3(-w * 0.28, h * 0.78, -d / 2 + 0.03) });
    if (!c.noCeiling) wrap(p + '_ceiling', 'ceiling', [c.ceil || K.m('#f6f3ee')], { say: 'the ceiling', aim: this.aimFloor(h), labelAt: new T3.Vector3(w * 0.28, h - 0.04, -d * 0.18) });
    if (!c.noBase) wrap(p + '_baseboard', 'baseboard', [K.m(c.base || '#f2efe8', { r: 0.5 })], { say: 'the baseboard', aim: this.aimWall(0.06), labelAt: new T3.Vector3(w * 0.32, 0.16, -d / 2 + 0.06) });
    if (c.door != null) wrap(p + '_frame', 'door-frame', [K.m('#ece7dd', { r: 0.5 })], { say: 'the door frame' });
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
    const knob = K.G(leaf, 0.36, 1.0, 0);
    for (const s of [-1, 1]) {
      K.S(knob, 0.035, knobM, 0, 0, s * 0.058);
      const neck = K.C(knob, 0.012, 0.012, 0.03, knobM); neck.rotation.x = Math.PI / 2; neck.position.set(0, 0, s * 0.036);
      const rose = K.C(knob, 0.03, 0.03, 0.008, knobM); rose.rotation.x = Math.PI / 2; rose.position.set(0, 0, s * 0.026);
    }
    K.merge(knob);
    const id = this.cfg.p + '_door', kid = this.cfg.p + '_knob';
    let locked = false;
    this.add(kid, 'doorknob', knob, {
      turn: A.once('Turn the doorknob', (o, eng) => { if (eng) { wiggle(eng, knob, 'z', 0.5, 2, 120); setTimeout(() => eng.act(id, 'open', true), 260); } }, { s: 'click', needs: () => !locked, needsMsg: 'locked' }),
      lock: { type: 'toggle', labels: ['Lock the door', 'Unlock the door'], full: true, needs: () => !this.objects.find(x => x.id === id).st.open, needsMsg: 'open-door',
        apply(v, o, eng, opts) { locked = v; snd(eng, opts, 'click'); if (eng && !opts.instant) wiggle(eng, knob, 'z', 0.3, 1, 90); } },
    }, { say: 'the doorknob' });
    this.add(id, 'door', pivot, { open: A.hinge(pivot, 'y', 1.6, { needs: () => !locked }) }, { say: 'the door' });
    this.entryDoor = id; this.doorLeaf = leaf;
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
    const sill = K.G(g); K.B(sill, ww + 0.22, 0.045, 0.24, K.m('#f3f0ea', { r: 0.35 }), 0, y - 0.07, 0.05);
    K.B(g, ww + 0.1, 0.06, 0.14, fm, 0, y + hh, 0);
    K.B(g, 0.06, hh, 0.14, fm, -ww / 2 - 0.02, y, 0); K.B(g, 0.06, hh, 0.14, fm, ww / 2 + 0.02, y, 0); K.B(g, 0.04, hh, 0.08, fm, 0, y, 0);
    const glass = K.P(g, ww, hh, K.m('#cfe8ff', { o: 0.12, r: 0.05 }), 0, y + hh / 2, -0.02); glass.castShadow = false;
    const view = { rain: ['#5d6b7a', '#9aa8b4', 'rain'], day: ['#8fc6ff', '#e3f1ff', 'trees'], dusk: ['#2a2d55', '#c4728a', 'dusk'], city: ['#9cc8f2', '#e8f3ff', 'city'], garden: ['#8fc6ff', '#dff0ff', 'trees'] }[c.view || 'day'];
    const bd = K.P(g, ww * 4, hh * 3, K.m('#ffffff', { basic: true, map: c.map || K.tex.sky(view[0], view[1], view[2]) }), 0, y + hh / 2, -2.2);
    bd.receiveShadow = false;
    if (c.view === 'rain') {
      const { THREE } = K; const n = 220, pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { pos[i * 3] = (K.rnd() - 0.5) * ww * 2.5; pos[i * 3 + 1] = y + K.rnd() * hh * 1.6; pos[i * 3 + 2] = -0.4 - K.rnd() * 1.5; }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#cfe2ff', size: 0.025, transparent: true, opacity: 0.7 })); g.add(pts);
      this.tick(dt => { const a = geo.attributes.position.array; for (let i = 0; i < n; i++) { a[i * 3 + 1] -= dt * 5; if (a[i * 3 + 1] < y - 0.2) a[i * 3 + 1] = y + hh * 1.5; } geo.attributes.position.needsUpdate = true; });
    }
    K.merge(g, [glass]);
    if (!c.noObj) {
      this.add(c.id || this.cfg.p + '_window' + (c.n || ''), 'window', g, {}, { say: 'the window', focus: glass });
      this.add(this.cfg.p + '_sill' + (c.n || ''), 'windowsill', sill, {}, { say: 'the windowsill' });
    }
    this.windowSill = { g: sill, y: y - 0.025 };
    return g;
  }
  // Where to look when a big surface is named: the floor or ceiling in front of you, the wall you face.
  aimFloor(y = 0) { const V = this.K.THREE.Vector3; return eng => { const c = eng.camera.position; return new V(c.x - Math.sin(eng.yaw) * 1.7, y, c.z - Math.cos(eng.yaw) * 1.7); }; }
  aimWall(y = 1.45) {
    const V = this.K.THREE.Vector3;
    return eng => {
      const { W, D } = this, c = eng.camera.position, fx = -Math.sin(eng.yaw), fz = -Math.cos(eng.yaw);
      const tx = Math.abs(fx) > 1e-3 ? ((fx > 0 ? W / 2 : -W / 2) - c.x) / fx : 1e9, tz = Math.abs(fz) > 1e-3 ? ((fz > 0 ? D / 2 : -D / 2) - c.z) / fz : 1e9;
      const t = Math.max(0.3, Math.min(tx, tz)); return new V(c.x + fx * t, y, c.z + fz * t);
    };
  }
  // Wall outlet (two US sockets). ry: 0 = on the back wall facing the room.
  outlet(x, y, z, ry = 0, o = {}) {
    const K = this.K, g = K.G(this.root, x, y, z, ry);
    K.RB(g, 0.075, 0.12, 0.01, 0.006, K.m('#f6f4ef', { r: 0.4 }), 0, 0, 0);
    const slot = K.m('#3a3a3a');
    for (const yy of [0.028, 0.072]) { K.B(g, 0.006, 0.014, 0.004, slot, -0.008, yy, 0.006); K.B(g, 0.006, 0.014, 0.004, slot, 0.008, yy, 0.006); K.B(g, 0.007, 0.007, 0.004, slot, 0, yy - 0.014, 0.006); }
    K.merge(g);
    return this.add(o.id || this.cfg.p + '_outlet', 'outlet', g, o.acts || {}, { say: 'the outlet' });
  }
  // Ceiling light + wall switch
  ceilingLight(x, z, o = {}) {
    const K = this.K, { THREE } = K, r = this.root, h = this.H;
    const g = K.G(r, x, h, z);
    const shade = o.tube ? K.B(g, 1.2, 0.06, 0.14, K.m('#f4f4f4', { e: '#ffffff', ei: 0 }), 0, -0.08, 0)
      : K.S(g, 0.22, K.m('#fffaf0', { e: '#ffe9c4', ei: 0, r: 0.3 }), 0, -0.05, 0, 1, 0.45, 1);
    shade.castShadow = false;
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
function books(K, p, x, y, z, n, len = 0.6, ry = 0, cols = ['#b5432f', '#2f6db5', '#e0b13c', '#3d8b5a', '#6b4aa0', '#d86f3a', '#2b2b2b']) {
  const g = K.G(p, x, y, z, ry);
  let cx = -len / 2;
  for (let i = 0; i < n; i++) { const bw = 0.03 + K.rnd() * 0.03, bh = 0.2 + K.rnd() * 0.08; K.B(g, bw, bh, 0.18, K.m(cols[i % cols.length], { r: 0.6 }), cx + bw / 2, 0, 0); cx += bw + 0.004; if (cx > len / 2) break; }
  return K.merge(g, [], { vc: true });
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

// ---------------------------------------------------------------- soft LED light
// Light painted onto walls, floors and ceilings as additive cards (brightness textures) and bright LED strips:
// the warm glow of the modern rooms without extra lights or a bloom pass. One kit per room build.
function glowKit(K) {
  const { THREE } = K;
  // soft light, stored as brightness (added on top of what is behind: walls, floor)
  const glowTexs = {};
  const glowTex = (kind, f) => {
    if (glowTexs[kind]) return glowTexs[kind];
    const n = 128, c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d'), img = g.createImageData(n, n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const a = Math.max(0, Math.min(1, f((x + 0.5) / n, (y + 0.5) / n))), i = (y * n + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(a * 255); img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return (glowTexs[kind] = new THREE.CanvasTexture(c));
  };
  // brightest along the top edge, fading down; soft at the sides
  const down = (k, side = 0.1) => (u, v) => { const e = Math.max(Math.abs(u - 0.5) - (0.5 - side), 0) / side; return Math.exp(-v * k) * Math.exp(-4 * e * e); };
  const glow = (p, w, h, tex, color, k, x, y, z, rx = 0, ry = 0) => {
    const base = new THREE.Color(color).multiplyScalar(k);
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: base.clone(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const me = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    me.position.set(x, y, z); me.rotation.set(rx, ry, 0); me.raycast = () => {}; me.renderOrder = 2; p.add(me);
    // with the cinema effect the light is added before the tone curve; drawn straight to the screen (other qualities,
    // or when the app drops the effect to keep 40 fps) it is added after it and looks twice as strong, so halve it there
    me.onBeforeRender = rr => { mat.color.copy(base).multiplyScalar(rr.getRenderTarget() ? 1 : 0.5); };
    return me;
  };
  const led = (p, w, h, d, x, y, z) => { const me = K.B(p, w, h, d, K.m('#ffd7a0', { basic: true, tm: false }), x, y, z); me.castShadow = false; me.material.color.setRGB(2.2, 1.55, 0.95); return me; };
  return { glowTex, down, glow, led };
}

// ================================================================ BEDROOM
// A modern bedroom laid out after a reference picture: the bed in the middle of a greige wall between two
// nightstands with gold lamps, oak slat panels washed by LED light, three framed abstract prints, a floating shelf
// with a trailing plant, a glossy grey four-door closet in an oak frame with gold pulls beside the bed, a grey
// dresser under a backlit mirror (a real reflection on high quality), a black ring pendant, a shag rug and a
// tufted bench. Every object, word and action of the earlier bedroom is still here.
function bedroom(K, R) {
  const { THREE } = K, PI = Math.PI, rnd = K.rnd;
  const H = 2.7, BZ = -2.5, BX = -0.4, RW = 3.3;   // ceiling, back wall, middle of the bed, right wall
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const byId = id => R.objects.find(o => o.id === id);
  const isOpen = id => () => byId(id).st.open;
  const { glowTex, down, glow, led } = glowKit(K);
  // nested meshes moved up into one group, keeping where they are, so the group can be merged into a few meshes
  const flatten = (g, skip = []) => {
    g.updateMatrixWorld(true); const ms = [];
    g.traverse(o => { if (o.isMesh && o.parent !== g && !skip.includes(o.parent)) ms.push(o); });
    for (const me of ms) g.attach(me);
    for (const c of [...g.children]) if (!c.isMesh && !c.isLight && !skip.includes(c) && !c.children.length) g.remove(c);
    return g;
  };
  R.lights('evening', [-4, 3, -1]);
  R.shell({ w: 6.6, d: 5, h: H, yaw: -0.4, door: -1.3, ceil: K.m('#ffffff', { map: K.tex.noise('#ddd3c6', [3, 2], 0.01), r: 0.95 }),
    floor: K.m('#ffffff', { map: K.photo('assets/tex/woodfloor.jpg', [1, 1], '#9e7147'), r: 0.45 }),
    wall: K.m('#ffffff', { map: K.tex.noise('#ebe4da', [3, 2], 0.012), r: 0.9 }),
    base: '#e9e2d8',
    windows: [{ side: 'left', c: -0.6, y: 0.9, w: 1.2, h: 1.3, view: 'rain', id: 'b_window', map: K.canvasTex('b-view', 1024, 832, (g, w, h) => {
      const rr = (() => { let a = 99; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; })();
      const HZ = h * 0.56;   // the horizon, a little below eye level through the window
      let gr = g.createLinearGradient(0, 0, 0, HZ);
      gr.addColorStop(0, '#1a2140'); gr.addColorStop(0.45, '#3b4673'); gr.addColorStop(0.78, '#a7728a'); gr.addColorStop(0.92, '#e9a27a'); gr.addColorStop(1, '#f6c98e');
      g.fillStyle = gr; g.fillRect(0, 0, w, HZ);
      // a soft glow where the sun went down
      gr = g.createRadialGradient(w * 0.58, HZ, 4, w * 0.58, HZ, w * 0.38); gr.addColorStop(0, 'rgba(255,214,150,0.85)'); gr.addColorStop(1, 'rgba(255,170,120,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, HZ);
      // rain clouds, darker above, lit pink from below near the horizon
      for (let i = 0; i < 70; i++) {
        const cy = rr() * HZ * 0.7, cx = rr() * w, rw = 60 + rr() * 160, t = cy / (HZ * 0.7);
        g.fillStyle = `rgba(${Math.round(40 + t * 120)},${Math.round(44 + t * 70)},${Math.round(80 + t * 50)},${0.18 + rr() * 0.2})`;
        g.beginPath(); g.ellipse(cx, cy, rw, rw * 0.28, 0, 0, Math.PI * 2); g.fill();
      }
      // three ranges of hills, far to near
      const ridge = (base, amp, col, seed) => {
        g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
        for (let x = 0; x <= w; x += 8) g.lineTo(x, base - amp * (0.55 + 0.45 * Math.sin(x / w * 6.3 + seed) * Math.sin(x / w * 2.1 + seed * 2) + 0.12 * Math.sin(x / 23 + seed)));
        g.lineTo(w, h); g.closePath(); g.fill();
      };
      ridge(HZ, 120, '#6a6488', 1.2); ridge(HZ + 6, 80, '#4a4a6c', 3.1); ridge(HZ + 14, 46, '#2f3250', 5.0);
      // the lake: the sky's glow mirrored, broken by ripples
      gr = g.createLinearGradient(0, HZ + 14, 0, h * 0.82); gr.addColorStop(0, '#d79a7c'); gr.addColorStop(0.35, '#6c5a78'); gr.addColorStop(1, '#232842');
      g.fillStyle = gr; g.fillRect(0, HZ + 14, w, h * 0.82 - HZ - 14);
      for (let i = 0; i < 260; i++) { const y = HZ + 16 + rr() * (h * 0.82 - HZ - 16), x = rr() * w; g.fillStyle = `rgba(255,${200 + Math.round(rr() * 40)},170,${0.08 + rr() * 0.22})`; g.fillRect(x, y, 10 + rr() * 50, 1.5); }
      // lights of houses along the far shore, and their streaks on the water
      for (let i = 0; i < 46; i++) {
        const x = rr() * w, y = HZ + 10 + rr() * 6;
        g.fillStyle = rr() > 0.3 ? '#ffd98a' : '#fff3d0'; g.fillRect(x, y, 2.5, 2.5);
        g.fillStyle = 'rgba(255,210,140,0.35)'; g.fillRect(x, y + 6, 2, 10 + rr() * 26);
      }
      // the near shore: dark meadow and pine trees
      g.fillStyle = '#141a2b'; g.beginPath(); g.moveTo(0, h);
      for (let x = 0; x <= w; x += 16) g.lineTo(x, h * 0.82 + 14 * Math.sin(x / 70) + 6 * Math.sin(x / 19)); g.lineTo(w, h); g.fill();
      const pine = (x, base, ht) => { g.fillStyle = '#0f1422'; g.beginPath(); g.moveTo(x, base - ht); for (let k = 0; k <= 6; k++) { const yy = base - ht + (k / 6) * ht, ww2 = ht * 0.06 + (k / 6) * ht * 0.22; g.lineTo(x + ww2, yy); g.lineTo(x + ww2 * 0.55, yy); } g.lineTo(x - ht * 0.15, base); for (let k = 6; k >= 0; k--) { const yy = base - ht + (k / 6) * ht, ww2 = ht * 0.06 + (k / 6) * ht * 0.22; g.lineTo(x - ww2 * 0.55, yy); g.lineTo(x - ww2, yy); } g.closePath(); g.fill(); };
      for (const [x, ht] of [[40, 250], [110, 190], [170, 300], [235, 160], [860, 220], [920, 320], [990, 240], [300, 110], [760, 130]]) pine(x, h * 0.86, ht);
      // a little house with a lit window by the water
      g.fillStyle = '#161b2c'; g.fillRect(560, h * 0.8 - 34, 66, 34); g.beginPath(); g.moveTo(552, h * 0.8 - 34); g.lineTo(593, h * 0.8 - 62); g.lineTo(634, h * 0.8 - 34); g.fill();
      g.fillStyle = '#ffcf7a'; g.fillRect(574, h * 0.8 - 24, 12, 10); g.fillRect(600, h * 0.8 - 24, 12, 10);
    }) }] });
  R.ambient = ['rain'];
  let mirrorDirty = () => {};   // the mirrored closet catches the room again when a light changes
  // a warm evening light, as in the picture (the default evening light is a cold blue)
  R.hemi.color.set('#ffe0bf'); R.hemi.groundColor.set('#6e5038'); R.hemi.intensity = 0.5; R.sun.color.set('#ffd2a8'); R.sun.intensity = 0.25;
  const r = R.root;

  // ---------------------------------------------------------------- materials and fabric textures
  const oak = rep => K.m('#f3e2cf', { map: K.photo('assets/tex/oak.jpg', rep, '#917962'), r: 0.5 });
  const oakS = oak([1, 1]), oakTall = oak([1, 2]), oakLong = oak([2, 1]);
  const goldM = K.m('#d4ae6a', { mt: 0.9, r: 0.22 });
  const greyFront = K.m('#7f7c78', { r: 0.4 });
  const glossGrey = K.m('#8e8a86', { r: 0.06, mt: 0.3 });
  const plinthM = K.m('#2b2723', { r: 0.7 });
  const blackM = K.m('#1d1c1b', { r: 0.4, mt: 0.3 });
  const velvet = (c, key) => K.m('#ffffff', { map: K.canvasTex(key, 128, 128, (g, w, h) => {
    g.fillStyle = c; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1600; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.04)'; g.fillRect(rnd() * w, rnd() * h, 1.5, 1.5); }
  }, [2, 2]), r: 0.95 });
  const uphol = velvet('#9e8b76', 'b-uphol'), benchM = velvet('#c9b8a3', 'b-bench');
  // quilted comforter: puffy diamonds stitched in a 45° grid (the period divides the texture, so it tiles)
  const quiltTex = K.canvasTex('b-quilt', 256, 256, (g, w, h) => {
    g.fillStyle = '#b39d84'; g.fillRect(0, 0, w, h);
    const P = w / 4;
    for (let i = -1; i <= 4; i++) for (let j = -1; j <= 4; j++) for (const [ox, oy] of [[0, 0], [P / 2, P / 2]]) {
      const cx = i * P + ox, cy = j * P + oy;
      const gr = g.createRadialGradient(cx - P * 0.08, cy - P * 0.1, 2, cx, cy, P * 0.5);
      gr.addColorStop(0, '#d6c4ad'); gr.addColorStop(0.75, '#bca78d'); gr.addColorStop(1, '#977f66');
      g.fillStyle = gr; g.beginPath(); g.moveTo(cx, cy - P / 2); g.lineTo(cx + P / 2, cy); g.lineTo(cx, cy + P / 2); g.lineTo(cx - P / 2, cy); g.closePath(); g.fill();
    }
    g.strokeStyle = 'rgba(120,104,86,0.55)'; g.lineWidth = 1;
    for (let k = -w; k <= 2 * w; k += P / 2) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + h, h); g.stroke(); g.beginPath(); g.moveTo(k, 0); g.lineTo(k - h, h); g.stroke(); }
  }, [3, 2.4]);
  const quiltM = K.m('#ffffff', { map: quiltTex, r: 0.95 });
  // navy cable knit (throw on the bed and on the bench)
  const knitTex = K.canvasTex('b-knit', 128, 128, (g, w, h) => {
    g.fillStyle = '#1f2a48'; g.fillRect(0, 0, w, h);
    g.lineWidth = 2.2; g.lineCap = 'round';
    for (let c = 0; c < 8; c++) for (let rr = 0; rr < 16; rr++) {
      const x = c * 16 + 8, y = rr * 8;
      g.strokeStyle = (c % 3 === 1) ? 'rgba(150,165,205,0.55)' : 'rgba(110,125,170,0.4)';
      g.beginPath(); g.moveTo(x - 6, y); g.lineTo(x, y + 6); g.lineTo(x + 6, y); g.stroke();
    }
    g.fillStyle = 'rgba(0,0,0,0.25)'; for (let c = 0; c < 8; c++) g.fillRect(c * 16, 0, 1.5, h);
  }, [4, 2]);
  const knitM = K.m('#ffffff', { map: knitTex, r: 1 });
  const navyVel = velvet('#26314f', 'b-navy');
  const whiteLinen = K.m('#f6f3ee', { r: 0.95 });
  const checkTex = K.canvasTex('b-check', 64, 64, (g, w, h) => {
    g.fillStyle = '#efe7da'; g.fillRect(0, 0, w, h); g.fillStyle = '#2a2622';
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if ((i + j) % 2 === 0) { g.fillRect(i * 8 + 1, j * 8 + 1, 5, 5); g.fillRect(i * 8 + 5, j * 8 + 4, 2, 2); }
  }, [2, 1.4]);
  const checkM = K.m('#ffffff', { map: checkTex, r: 0.95 });
  const shagTex = K.canvasTex('b-shag', 256, 256, (g, w, h) => {
    g.fillStyle = '#e9dfcf'; g.fillRect(0, 0, w, h);
    g.lineCap = 'round';
    for (let i = 0; i < 5200; i++) {
      const x = rnd() * w, y = rnd() * h, a = rnd() * PI * 2, l = 2 + rnd() * 5;
      g.strokeStyle = rnd() > 0.55 ? 'rgba(255,252,244,0.55)' : 'rgba(150,128,100,0.22)'; g.lineWidth = 1 + rnd() * 1.4;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  }, [3, 2.4]);

  // ---------------------------------------------------------------- the wall behind the bed: greige, oak slats, LED
  const accent = K.P(r, 2 * RW, H, K.m('#ffffff', { map: K.tex.noise('#968775', [4, 2], 0.02), r: 0.92 }), 0, H / 2, BZ + 0.0015);
  byId('b_wall').g.add(accent);   // still the wall: tapping it names the wall
  const slats = K.G(r), slatBack = K.m('#3b332b', { r: 0.8 });
  for (const sx of [-1, 1]) {
    const x0 = sx < 0 ? -2.07 : 1.56, ex = sx < 0 ? -1.82 : 1.31;
    K.B(slats, 0.46, H, 0.012, slatBack, x0, 0, BZ + 0.008);
    for (let i = 0; i < 7; i++) K.B(slats, 0.04, H - 0.002, 0.028, oakTall, x0 - 0.195 + i * 0.065, 0, BZ + 0.026);
    led(slats, 0.008, H - 0.1, 0.006, ex, 0.05, BZ + 0.006);
    glow(r, 0.36, H, glowTex('slat', (u, v) => Math.exp(-Math.abs(u - 0.5) * 9) * Math.min(1, v * 5, (1 - v) * 5)), '#ffb35c', 1.1, ex, H / 2, BZ + 0.004);
  }
  K.merge(slats);
  R.add('b_slats', 'wood-slat-wall', slats, {}, { say: 'the wood slat wall', nofoot: true });
  { const x0 = -RW + 0.02, x1 = 1.79, w = x1 - x0, cx = (x0 + x1) / 2;   // from the left wall to the closet
    led(r, w, 0.012, 0.008, cx, 1.535, BZ + 0.05);
    K.B(r, w, 0.018, 0.05, K.m('#d9c8b0', { r: 0.6 }), cx, 1.545, BZ + 0.025);
    glow(r, w, 0.9, glowTex('b-hline', (u, v) => Math.exp(-Math.abs(v - 0.5) * 9) * Math.min(1, u * 12, (1 - u) * 12)), '#ffae55', 1.3, cx, 1.54, BZ + 0.0045); }

  // ---------------------------------------------------------------- bed: upholstered frame, channel-tufted headboard
  const bed = K.G(r, BX, 0, BZ);
  const frame = K.G(bed);
  K.B(frame, 1.7, 0.07, 1.9, plinthM, 0, 0, 1.14);
  K.RB(frame, 1.84, 0.3, 2.02, 0.05, uphol, 0, 0.06, 1.14);
  K.merge(frame);
  R.add('b_bed', 'bed', frame, {}, { say: 'the bed', whole: bed });
  const hb = K.G(bed);
  K.RB(hb, 2.14, 1.3, 0.07, 0.03, uphol, 0, 0.22, 0.04);
  for (let i = 0; i < 9; i++) K.RB(hb, 0.225, 1.22, 0.09, 0.04, uphol, -0.9 + i * 0.225, 0.26, 0.11);
  K.merge(hb);
  R.add('b_headboard', 'headboard', hb, {}, { ctx: bed, front: new THREE.Vector3(0.45, 1.15, 1) });
  // the LED strip behind the headboard lights the wall around it
  const halo = (W, Hh, w, h, fall) => (u, v) => { const dx = Math.max(Math.abs(u - 0.5) * W - w / 2, 0), dy = Math.max(Math.abs(v - 0.5) * Hh - h / 2, 0); return Math.exp(-Math.hypot(dx, dy) / fall); };
  glow(r, 2.84, 1.9, glowTex('b-hb', halo(2.84, 1.9, 2.14, 1.3, 0.16)), '#ffae55', 1.7, BX, 0.87, BZ + 0.004);
  const mat = K.G(bed); K.RB(mat, 1.66, 0.22, 1.94, 0.06, K.m('#f4f1ea', { r: 0.9 }), 0, 0.36, 1.15);
  R.add('b_mattress', 'mattress', mat, {}, { ctx: bed });
  const sheetsG = K.G(bed); const sheetM = K.m('#f2eee6', { r: 0.95 }).clone(); K.RB(sheetsG, 1.68, 0.025, 1.96, 0.01, sheetM, 0, 0.575, 1.15);
  const sheetCols = ['#f2eee6', '#c8d4e2', '#dccbbb', '#bcc6b2'];
  R.add('b_sheets', 'sheets', sheetsG, { change: A.once('Change the sheets', (o, eng) => { o.ci = ((o.ci || 0) + 1) % sheetCols.length; sheetM.color.set(sheetCols[o.ci]); if (eng) { bob(eng, sheetsG, 0.08, 2); } }, { s: 'whoosh' }) }, { ctx: bed });
  // pillows: two white ones against the headboard, two navy velvet ones in front, a checked one in the middle
  const pil = K.G(bed);
  const pillow = (w, h, d, m, x, y, z, tilt) => { const p = K.G(pil, x, y, z); p.rotation.x = tilt; K.RB(p, w, h, d, Math.min(w, h, d) * 0.45, m, 0, 0, 0); return p; };
  const p1 = pillow(0.8, 0.6, 0.17, whiteLinen, -0.42, 0.6, 0.24, -0.28), p2 = pillow(0.8, 0.6, 0.17, whiteLinen, 0.42, 0.6, 0.24, -0.28);
  pillow(0.72, 0.5, 0.15, whiteLinen, -0.4, 0.6, 0.38, -0.34); pillow(0.72, 0.5, 0.15, whiteLinen, 0.4, 0.6, 0.38, -0.34);
  pillow(0.6, 0.46, 0.14, navyVel, -0.34, 0.6, 0.52, -0.4); pillow(0.6, 0.46, 0.14, navyVel, 0.34, 0.6, 0.52, -0.4);
  pillow(0.52, 0.34, 0.11, checkM, 0.0, 0.6, 0.64, -0.46);
  flatten(pil, [p1]); K.merge(pil);
  R.add('b_pillow', 'pillow', pil, {}, { ctx: bed });
  // the comforter hangs from the foot of the bed: made, it covers the bed; messy, it is pushed down to the foot
  const FOOT = 2.17;
  const com = K.G(bed, 0, 0, FOOT);
  K.RB(com, 1.9, 0.07, 1.55, 0.03, quiltM, 0, 0.6, -0.775);
  K.B(com, 1.9, 0.2, 0.045, quiltM, 0, 0.47, 0);   // short drapes: the mattress shows under the comforter
  const drapes = [];
  for (const sx of [-1, 1]) { const dg = K.G(com, sx * 0.955, 0.665, -0.775); K.B(dg, 0.04, 0.2, 1.55, quiltM, 0, -0.2, 0); drapes.push(dg); }
  K.merge(com);
  // the navy knit throw lies across the comforter and falls over the left side
  const blanket = K.G(com);
  K.B(blanket, 1.94, 0.028, 0.72, knitM, 0, 0.67, -0.46);
  const throwHang = K.G(blanket, -0.985, 0.698, -0.46);
  K.B(throwHang, 0.03, 0.4, 0.72, knitM, 0, -0.4, 0);
  for (let i = 0; i < 20; i++) K.B(throwHang, 0.012, 0.07, 0.01, K.m('#1a2340', { r: 1 }), 0, -0.47, -0.345 + i * 0.036);
  K.merge(throwHang, [], { vc: true }); K.merge(blanket);
  R.add('b_blanket', 'blanket', blanket, {}, { ctx: bed });
  const MESSY = 0.5;
  R.add('b_comforter', 'comforter', com, { make: { type: 'toggle', labels: ['Make the bed', 'Mess up the bed'], full: true,
    apply(v, o, eng, opts) {
      snd(eng, opts, 'whoosh');
      tw(eng, com.scale, { z: v ? 1 : MESSY }, 600, opts); tw(eng, com.rotation, { y: v ? 0 : 0.06 }, 600, opts);
      tw(eng, p1.rotation, { z: v ? 0 : 0.3 }, 500, opts);
    } } }, { say: 'the comforter', ctx: bed });
  byId('b_comforter').st.make = true;   // made, as in the picture (the morning mission starts with it messy)

  // ---------------------------------------------------------------- nightstand: oak case, grey drawer, open shelf
  const NSX = 1.0, NSL = -1.8;
  const ns = K.G(r, NSX, 0, -2.25), nsR = K.G(ns);
  K.B(nsR, 0.4, 0.05, 0.36, plinthM, 0, 0, -0.01);
  K.B(nsR, 0.52, 0.03, 0.42, oakS, 0, 0.53, 0); K.B(nsR, 0.52, 0.025, 0.42, oakS, 0, 0.05, 0);
  for (const sx of [-0.245, 0.245]) K.B(nsR, 0.03, 0.455, 0.42, oakS, sx, 0.075, 0);
  K.B(nsR, 0.46, 0.455, 0.015, oakS, 0, 0.075, -0.2); K.B(nsR, 0.46, 0.015, 0.4, oakS, 0, 0.345, 0);
  K.B(nsR, 0.455, 0.125, 0.02, greyFront, 0, 0.082, 0.2); K.B(nsR, 0.22, 0.012, 0.016, goldM, 0, 0.17, 0.217);
  K.RB(nsR, 0.24, 0.035, 0.17, 0.006, K.m('#3d4a66', { r: 0.7 }), -0.06, 0.362, 0.0); K.RB(nsR, 0.21, 0.03, 0.15, 0.006, K.m('#c9b49a', { r: 0.7 }), -0.05, 0.397, 0.01);
  K.merge(nsR);
  const nsL = nsR.clone(); nsL.position.x = NSL - NSX; ns.add(nsL);
  K.B(nsL, 0.455, 0.125, 0.02, greyFront, 0, 0.215, 0.2); K.B(nsL, 0.22, 0.012, 0.016, goldM, 0, 0.303, 0.217);
  { // a small leafy plant in a grey pot at the front corner
    const bush = K.G(nsL, 0.15, 0.56, 0.08); K.C(bush, 0.06, 0.05, 0.1, K.m('#a9a6a2', { r: 0.5 }), 0, 0, 0);
    const bl = K.m('#4f8a3c', { r: 0.6 }), bl2 = K.m('#6aa84a', { r: 0.6 });
    for (let i = 0; i < 26; i++) { const a = i * 2.4, rr = 0.02 + (i % 5) * 0.016; const lf = K.S(bush, 0.03, i % 2 ? bl : bl2, Math.cos(a) * rr, 0.12 + (i % 4) * 0.03, Math.sin(a) * rr, 1, 0.3, 0.7, 8); lf.rotation.set(rnd() - 0.5, a, rnd() * 0.6 - 0.3); }
    K.merge(bush, [], { vc: true }); }
  R.add('b_nightstand', 'nightstand', ns, {}, { say: 'the nightstand', focus: nsR, whole: nsR });
  for (const x of [NSX, NSL]) glow(r, 0.8, 0.72, glowTex('b-nsfloor', halo(0.8, 0.72, 0.4, 0.34, 0.07)), '#ffae55', 1.0, x, 0.002, -2.26, -PI / 2);
  const dr = K.G(ns, 0, 0.215, 0.2);
  K.B(dr, 0.455, 0.125, 0.02, greyFront, 0, 0, 0); K.B(dr, 0.22, 0.012, 0.016, goldM, 0, 0.088, 0.017);
  // open-top tray, so the diary inside shows when the drawer slides out
  const trM = K.m('#cdbba3', { r: 0.7 });
  K.B(dr, 0.41, 0.01, 0.36, trM, 0, 0.012, -0.19); for (const sx of [-0.2, 0.2]) K.B(dr, 0.01, 0.1, 0.36, trM, sx, 0.012, -0.19); K.B(dr, 0.41, 0.1, 0.01, trM, 0, 0.012, -0.365);
  K.merge(dr, [], { vc: true, rm: true });
  R.add('b_drawer', 'drawer', dr, { open: A.slide(dr, 'z', 0.28) });
  // the bedside lamp: polished gold column, white drum shade
  const lamp = K.G(ns, -0.08, 0.56, -0.04), lampR = K.G(lamp);
  K.C(lampR, 0.085, 0.09, 0.022, goldM, 0, 0, 0); K.C(lampR, 0.058, 0.058, 0.34, goldM, 0, 0.022, 0, 28); K.C(lampR, 0.01, 0.01, 0.06, goldM, 0, 0.36, 0);
  const shadeM = K.m('#fbf6ec', { e: '#ffcf87', ei: 0, r: 0.9, side: true }); K.C(lampR, 0.165, 0.18, 0.25, shadeM, 0, 0.35, 0, 36, true);
  K.merge(lampR);
  const lampTwin = lampR.clone(); lampTwin.position.x = NSL - NSX + 0.1; lamp.add(lampTwin);
  const lampL = lampPoint(K, lampR, 0, 0.45, 0, '#ffc98a', 5), lampL2 = lampPoint(K, lampTwin, 0, 0.45, 0, '#ffc98a', 5);
  R.add('b_lamp', 'lamp', lamp, { on: A.power(v => { lampL.intensity = v ? 3.2 : 0; lampL2.intensity = v ? 2.6 : 0; shadeM.emissiveIntensity = v ? 0.9 : 0; mirrorDirty(); }) }, { say: 'the bedside lamp', focus: lampR, whole: lampR });
  // alarm clock
  const clk = K.G(ns, 0.14, 0.56, 0.06, -0.3);
  K.RB(clk, 0.16, 0.09, 0.07, 0.015, K.m('#2c2a28', { r: 0.4 }), 0, 0, 0);
  const disp = screenTex(K, 'clock', 128, 64, (g, w, h, txt, on) => { g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, w, h); g.fillStyle = on ? '#ff4d4d' : '#ffb27a'; g.font = 'bold 40px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, w / 2, h / 2 + 2); });
  K.P(clk, 0.13, 0.06, K.m('#ffffff', { basic: true, map: disp.tex, tm: false }), 0, 0.045, 0.0355);
  let ringing = false;
  const showTime = () => { const d = new Date(); disp.draw(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, ringing); };
  showTime();
  let ringT = 0;
  R.add('b_clock', 'alarm-clock', clk, {
    alarm: { type: 'toggle', labels: ['Let it ring', 'Turn off the alarm'], full: true, apply(v, o, eng, opts) { ringing = v; showTime(); } },
    set: A.once('Set the alarm', (o, eng) => { disp.draw('07:00', false); setTimeout(showTime, 1800); if (eng) bob(eng, clk, 0.02, 2); }, { s: 'beep' }),
    snooze: A.once('Hit snooze', (o, eng) => { if (eng) eng.act('b_clock', 'alarm', false); }, { s: 'click', needs: o => o.st.alarm, needsMsg: 'not-ringing' }),
  }, { say: 'the alarm clock' });
  R.tick((dt, t) => { if (ringing) { ringT += dt; clk.rotation.z = Math.sin(t * 40) * 0.06; if (ringT > 0.9) { ringT = 0; sound.one('alarm'); } } else clk.rotation.z = 0; if (Math.floor(t) % 20 === 0 && !ringing && t % 1 < dt) showTime(); });
  // glasses and watch on the nightstand; the diary in its drawer
  const gls = K.G(ns, -0.12, 0.563, 0.16, 0.25); const glsM = K.m('#2a2a2e', { r: 0.35 });
  for (const s of [-1, 1]) K.T(gls, 0.024, 0.004, glsM, s * 0.031, 0.004, 0, PI * 2, PI / 2, 0);
  K.B(gls, 0.016, 0.004, 0.004, glsM, 0, 0.004, 0); K.B(gls, 0.004, 0.004, 0.1, glsM, -0.056, 0.004, -0.05); K.B(gls, 0.004, 0.004, 0.1, glsM, 0.056, 0.004, -0.05);
  K.merge(gls);
  R.add('b_glasses', 'glasses', gls, { take: A.take(gls, V3(-0.11, 1.05, 0.9), { labels: ['Put on your glasses', 'Take off your glasses'], full: true, hide: true }) }, { say: 'the glasses' });
  const wat = K.G(ns, 0.13, 0.563, 0.16, -0.4);
  K.B(wat, 0.022, 0.005, 0.13, K.m('#6b4a33', { r: 0.7 }), 0, 0, 0); K.C(wat, 0.021, 0.021, 0.01, goldM, 0, 0.004, 0); K.C(wat, 0.017, 0.017, 0.002, K.m('#f7f7f2', { r: 0.3 }), 0, 0.014, 0);
  R.add('b_watch', 'watch', wat, { take: A.take(wat, V3(0.12, 1.0, 0.9), { labels: ['Put on your watch', 'Take off your watch'], full: true, hide: true }) }, { say: 'the watch' });
  const dia = K.G(dr, 0.02, 0.022, -0.15, 0.15);
  K.RB(dia, 0.14, 0.03, 0.19, 0.01, K.m('#b5432f', { r: 0.6 }), 0, 0, 0); K.B(dia, 0.02, 0.032, 0.192, K.m('#e7c45a', { mt: 0.6 }), 0.05, 0, 0);
  R.add('b_diary', 'diary', dia, { take: A.take(dia, V3(0.02, 0.55, 0.35), { labels: ['Take out your diary', 'Put your diary back'], full: true, hide: true, needs: isOpen('b_drawer'), needsMsg: 'closed' }) }, { say: 'the diary' });

  // ---------------------------------------------------------------- on the bed: teddy bear and sleep mask
  const ted = K.G(bed, -0.62, 0.59, 0.5, 0.25); const tedM = K.m('#b07a4a', { r: 1 }), tedL = K.m('#e3c29b', { r: 1 }), eyeM = K.m('#1d1d1f', { r: 0.3 });
  K.S(ted, 0.085, tedM, 0, 0.1, 0, 1, 1.15, 0.85); K.S(ted, 0.07, tedM, 0, 0.25, 0.01);
  K.S(ted, 0.026, tedM, -0.05, 0.31, 0); K.S(ted, 0.026, tedM, 0.05, 0.31, 0);
  K.S(ted, 0.03, tedL, 0, 0.23, 0.06, 1, 0.8, 0.8); K.S(ted, 0.05, tedL, 0, 0.1, 0.055, 1, 1.1, 0.4);
  K.S(ted, 0.008, eyeM, -0.025, 0.27, 0.06); K.S(ted, 0.008, eyeM, 0.025, 0.27, 0.06); K.S(ted, 0.01, eyeM, 0, 0.245, 0.085);
  for (const s of [-1, 1]) { K.S(ted, 0.035, tedM, s * 0.09, 0.13, 0.02, 0.8, 1.4, 0.8); K.S(ted, 0.04, tedM, s * 0.05, 0.02, 0.07, 0.9, 0.8, 1.3); }
  K.merge(ted, [], { vc: true });
  R.add('b_teddy', 'teddy-bear', ted, { hug: A.once('Hug the teddy bear', (o, eng) => bob(eng, ted, 0.07, 2), { s: 'pop' }) }, { say: 'the teddy bear' });
  const mask = K.G(bed, 0.7, 0.602, 0.55, -0.2);
  K.RB(mask, 0.2, 0.022, 0.08, 0.01, K.m('#2f3a63', { r: 0.9 }), 0, 0, 0); K.B(mask, 0.3, 0.006, 0.012, K.m('#1f2747'), 0, 0.004, -0.03);
  K.merge(mask);
  R.add('b_mask', 'sleep-mask', mask, { take: A.take(mask, V3(0.6, 1.1, 1.3), { labels: ['Put on your sleep mask', 'Take off your sleep mask'], full: true, hide: true }) }, { say: 'the sleep mask' });

  // ---------------------------------------------------------------- floor: shag rug, slippers, tufted bench, toy car
  const rug = K.G(r, BX, 0.003, -0.55); K.RB(rug, 3.3, 0.03, 2.7, 0.012, K.m('#ffffff', { map: shagTex, r: 1 }), 0, 0, 0);
  R.add('b_rug', 'rug', rug);
  const sl = K.G(r, 0.82, 0.034, -1.05, -0.55); const slM = K.m('#d9b9a8', { r: 1 });
  for (const sx of [-0.07, 0.07]) { K.RB(sl, 0.1, 0.05, 0.26, 0.025, slM, sx, 0, 0); K.RB(sl, 0.1, 0.05, 0.12, 0.025, K.m('#f1e4da', { r: 1 }), sx, 0.03, -0.06); }
  K.merge(sl);
  R.add('b_slippers', 'slippers', sl, { take: A.take(sl, V3(0.75, 0, -0.3), { labels: ['Put on your slippers', 'Take off your slippers'], full: true, hide: true }) }, { say: 'your slippers' });
  // the bench at the foot of the bed (furniture only), a navy throw over one end
  const bench = K.G(r, BX, 0, -0.04);
  for (const [lx, lz] of [[-0.62, -0.17], [0.62, -0.17], [-0.62, 0.17], [0.62, 0.17]]) K.B(bench, 0.045, 0.09, 0.045, oakS, lx, 0.03, lz);
  K.RB(bench, 1.36, 0.27, 0.44, 0.04, benchM, 0, 0.11, 0);
  const tuftM = K.m('#ffffff', { map: K.canvasTex('b-tuft', 512, 166, (g, w, h) => {
    g.fillStyle = '#c3b19b'; g.fillRect(0, 0, w, h);
    const P = w / 7, Q = h / 2;
    for (let i = -1; i <= 8; i++) for (let j = -1; j <= 3; j++) for (const [ox, oy] of [[0, 0], [P / 2, Q / 2]]) {
      const cx = i * P + ox, cy = j * Q + oy, gr = g.createRadialGradient(cx - 6, cy - 8, 3, cx, cy, P * 0.62);
      gr.addColorStop(0, '#ddcdb8'); gr.addColorStop(0.7, '#c6b49d'); gr.addColorStop(1, '#a8957d');
      g.fillStyle = gr; g.beginPath(); g.moveTo(cx, cy - Q / 2); g.lineTo(cx + P / 2, cy); g.lineTo(cx, cy + Q / 2); g.lineTo(cx - P / 2, cy); g.closePath(); g.fill();
    }
    g.fillStyle = '#7d6b57'; for (let i = 0; i <= 7; i++) for (let j = 0; j <= 2; j++) { g.beginPath(); g.arc(i * P + (j % 2 ? P / 2 : 0), j * Q / 2 * 2 - (j % 2 ? Q / 2 : 0), 4, 0, PI * 2); g.fill(); }
  }), r: 0.95 });
  K.RB(bench, 1.36, 0.09, 0.44, 0.04, tuftM, 0, 0.35, 0);
  K.B(bench, 0.44, 0.02, 0.47, knitM, 0.42, 0.425, 0); K.B(bench, 0.44, 0.26, 0.02, knitM, 0.42, 0.17, 0.235);
  K.merge(bench);
  R.add('b_bench', 'bench', bench, {}, { say: 'the bench', nofoot: true });
  const car = K.G(r, 0.2, 0.033, 0.5, 0.4); const carM = K.m('#e0463a', { r: 0.35 }), tyreM = K.m('#222', { r: 0.8 });
  K.RB(car, 0.2, 0.055, 0.09, 0.02, carM, 0, 0.018, 0); K.RB(car, 0.1, 0.045, 0.08, 0.015, carM, -0.015, 0.07, 0);
  K.B(car, 0.08, 0.03, 0.082, K.m('#bfe3ff', { r: 0.1 }), -0.015, 0.078, 0);
  for (const [wx, wz] of [[-0.06, -0.047], [0.06, -0.047], [-0.06, 0.047], [0.06, 0.047]]) { const w = K.C(car, 0.024, 0.024, 0.016, tyreM, 0, 0, 0); w.rotation.x = PI / 2; w.position.set(wx, 0.024, wz); }
  K.merge(car, [], { vc: true });
  const carHome = car.position.clone();
  R.add('b_toycar', 'toy-car', car, { push: A.once('Push the toy car', (o, eng) => { if (!eng) return; const dx = Math.cos(0.4) * 0.7, dz = -Math.sin(0.4) * 0.7; eng.tween(car.position, { x: carHome.x + dx, z: carHome.z + dz }, 700, () => eng.tween(car.position, { x: carHome.x, z: carHome.z }, 900)); }, { s: 'whoosh' }) }, { say: 'the toy car' });

  // ---------------------------------------------------------------- left of the bed: toy chest, floating shelf
  const tc = K.G(r, -3.06, 0, 1.45, PI / 2); const tcFront = K.m('#8b8782', { r: 0.45 });
  K.B(tc, 0.8, 0.04, 0.44, oakS, 0, 0.04, 0); K.B(tc, 0.8, 0.42, 0.03, oakS, 0, 0, -0.205); K.B(tc, 0.8, 0.42, 0.03, tcFront, 0, 0, 0.205); K.B(tc, 0.03, 0.42, 0.44, oakS, -0.385, 0, 0); K.B(tc, 0.03, 0.42, 0.44, oakS, 0.385, 0, 0);
  K.B(tc, 0.26, 0.012, 0.014, goldM, 0, 0.3, 0.226);
  const toyCols = ['#e0463a', '#3d8b5a', '#2f6db5', '#f2c14e', '#6b4aa0'];
  for (let i = 0; i < 5; i++) K.B(tc, 0.1, 0.1, 0.1, K.m(toyCols[i], { r: 0.5 }), -0.27 + i * 0.13, 0.26 + (i % 2) * 0.04, -0.05 + (i % 3) * 0.05).rotation.y = i * 0.5;
  K.S(tc, 0.08, K.m('#ff8fa3', { r: 0.4 }), 0.18, 0.36, 0.06);
  K.merge(tc, [], { vc: true });
  const tcLid = K.G(tc, 0, 0.42, -0.22); K.RB(tcLid, 0.82, 0.045, 0.46, 0.012, oakS, 0, 0, 0.225);
  R.add('b_toychest', 'toy-chest', tc, { open: A.hinge(tcLid, 'x', -1.35, { s: 'door', sc: 'doorClose', ms: 700 }) }, { say: 'the toy chest', focus: tcLid });
  const sh = K.G(r, -2.6, 1.75, -2.4); K.B(sh, 1.0, 0.04, 0.2, oakLong, 0, 0, 0);
  led(sh, 0.94, 0.005, 0.01, 0, -0.004, -0.06);
  K.merge(sh);
  R.add('b_shelf', 'shelf', sh, {}, { say: 'the shelf' });
  glow(r, 1.2, 0.6, glowTex('b-shelf', down(4.5, 0.12)), '#ffae55', 1.0, -2.6, 1.75 - 0.3, BZ + 0.005);
  // shelf decor: a few books, a brass ball, a trailing plant
  const deco = K.G(sh, 0, 0.04, 0);
  books(K, deco, 0.36, 0, -0.01, 7, 0.2, 0, ['#f1ede6', '#2b2b2b', '#cfc6b8', '#ffffff', '#8c857c', '#e6dccd', '#3a3633']);
  for (let i = 0; i < 4; i++) K.T(deco, 0.05, 0.004, goldM, 0.0, 0.052, 0, PI * 2, i < 2 ? PI / 2 : 0, i * PI / 4 + (i < 2 ? 0 : PI / 8));
  const pot = K.G(deco, -0.4, 0, 0); K.C(pot, 0.055, 0.045, 0.09, K.m('#e9e4dc', { r: 0.5 }), 0, 0, 0);
  const leafM = K.m('#4f8a3c', { r: 0.6 }), leafM2 = K.m('#6aa84a', { r: 0.6 });
  for (let i = 0; i < 22; i++) { const a = i * 2.4, rr = 0.02 + (i % 4) * 0.022; const lf = K.S(pot, 0.03, i % 2 ? leafM : leafM2, Math.cos(a) * rr, 0.1 + (i % 3) * 0.025, Math.sin(a) * rr * 0.8, 1, 0.25, 0.8, 9); lf.rotation.set(rnd() - 0.5, a, rnd() - 0.5); }
  for (const [vx, vz, n] of [[-0.1, 0.1, 15], [-0.05, 0.12, 21], [0.0, 0.125, 13], [0.05, 0.12, 18], [0.09, 0.1, 11], [-0.13, 0.06, 9], [0.12, 0.07, 7]]) for (let k = 0; k < n; k++) {
    const lf = K.S(pot, 0.03, k % 2 ? leafM : leafM2, vx + Math.sin(k * 1.3 + vx * 40) * 0.035, 0.05 - k * 0.04, vz + 0.015 * Math.sin(k * 2.1), 1, 0.25, 0.8, 9);
    lf.rotation.set(1.1 + rnd() * 0.5, k * 1.1, rnd() - 0.5);
  }
  K.merge(pot, [], { vc: true }); K.merge(deco, [], { vc: true, rm: true });
  const pig = K.G(sh, -0.17, 0.04, 0.02, 0.35); const pigM = K.m('#f4a6b8', { r: 0.45 });
  K.S(pig, 0.075, pigM, 0, 0.08, 0, 1.3, 1, 1); const sn = K.C(pig, 0.025, 0.025, 0.025, pigM, 0, 0, 0); sn.rotation.z = PI / 2; sn.position.set(0.1, 0.08, 0);
  for (const [lx, lz] of [[-0.05, -0.035], [0.05, -0.035], [-0.05, 0.035], [0.05, 0.035]]) K.C(pig, 0.014, 0.014, 0.03, pigM, lx, 0, lz);
  K.S(pig, 0.02, pigM, 0.05, 0.15, -0.035, 1, 1.2, 0.5); K.S(pig, 0.02, pigM, 0.05, 0.15, 0.035, 1, 1.2, 0.5);
  K.B(pig, 0.035, 0.004, 0.008, K.m('#3a3a3a'), 0, 0.155, 0);
  K.merge(pig, [], { vc: true });
  R.add('b_piggy', 'piggy-bank', pig, { coin: A.once('Put a coin in the piggy bank', (o, eng) => { if (!eng) return; const c = K.C(pig, 0.016, 0.016, 0.004, K.m('#e7c45a', { mt: 0.9, r: 0.3 }), 0, 0.32, 0); c.rotation.x = PI / 2; eng.tween(c.position, { y: 0.15 }, 380, () => { c.removeFromParent(); bob(eng, pig, 0.02, 1); }); }, { s: 'coin' }) }, { say: 'the piggy bank' });
  const sb = K.G(sh, 0.14, 0.04, 0.0, -0.2);
  K.B(sb, 0.22, 0.025, 0.16, K.m('#fbf6ea', { r: 0.9 }), 0, 0, 0);
  const sbCov = K.G(sb, -0.11, 0.025, 0); K.B(sbCov, 0.225, 0.006, 0.165, K.m('#2f9e8f', { r: 0.6 }), 0.1125, 0, 0); K.S(sbCov, 0.03, K.m('#f2c14e', { r: 0.5 }), 0.12, 0.006, 0, 1, 0.15, 1);
  R.add('b_storybook', 'storybook', sb, { open: A.hinge(sbCov, 'z', 3.0, { labels: ['Open the storybook', 'Close the storybook'], s: 'whoosh', sc: 'whoosh' }) }, { say: 'the storybook' });
  // outlet with a night-light plugged in, left of the bed
  R.outlet(-RW + 0.01, 0.24, -1.9, PI / 2, { id: 'b_outlet' });
  const nl = K.G(r, -RW + 0.025, 0.33, -1.9, PI / 2);
  K.RB(nl, 0.06, 0.07, 0.025, 0.01, K.m('#f7f4ee', { r: 0.4 }), 0, -0.035, 0);
  const nlM = K.m('#fff1c4', { e: '#ffd77a', ei: 0, r: 0.3 }); K.S(nl, 0.03, nlM, 0, 0.0, 0.016, 1, 1, 0.55);
  R.add('b_nightlight', 'night-light', nl, { on: A.power(v => { nlM.emissiveIntensity = v ? 1.6 : 0; }) }, { say: 'the night-light' });

  // ---------------------------------------------------------------- the poster over the bed: an abstract print in three frames
  const disc = (g, x, y, rr, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, rr, 0, PI * 2); g.fill(); };
  const arts = [
    (g, w, h) => { disc(g, w * 0.62, h * 0.3, 46, '#bdb2a3'); disc(g, w * 0.28, h * 0.78, 58, '#1f1e1c'); disc(g, w * 0.92, h * 0.86, 34, '#8f8a84'); },
    (g, w, h) => { disc(g, w * 0.2, h * 0.18, 52, '#cfc4b4'); g.fillStyle = '#2a2826'; g.beginPath(); g.moveTo(0, h * 0.62); g.quadraticCurveTo(w * 0.6, h * 0.38, w, h * 0.7); g.lineTo(w, h); g.lineTo(0, h); g.fill(); disc(g, w * 0.72, h * 0.5, 22, '#9b958d'); },
    (g, w, h) => { disc(g, w * 0.85, h * 0.25, 50, '#26231f'); g.fillStyle = '#b6ab9c'; g.beginPath(); g.moveTo(0, h); g.quadraticCurveTo(w * 0.15, h * 0.35, w * 0.75, h * 0.55); g.lineTo(w * 0.5, h); g.fill(); disc(g, w * 0.3, h * 0.3, 18, '#5e5953'); },
  ];
  const po = K.G(r, BX, 1.66, BZ + 0.005), matM = K.m('#f7f3ec', { r: 0.8 });
  arts.forEach((draw, i) => {
    const x = (i - 1) * 0.64;
    K.B(po, 0.56, 0.8, 0.025, blackM, x, 0, 0.0125);
    K.P(po, 0.53, 0.77, matM, x, 0.4, 0.0255);
    K.P(po, 0.45, 0.68, K.m('#ffffff', { map: K.canvasTex('b-print' + i, 112, 168, (g, w, h) => { g.fillStyle = '#e8dccb'; g.fillRect(0, 0, w, h); draw(g, w, h); }), r: 0.8 }), x, 0.4, 0.026);
  });
  K.merge(po);
  R.add('b_poster', 'poster', po, {}, { say: 'the poster' });

  // ---------------------------------------------------------------- dresser (left wall): grey drawers in an oak frame, backlit mirror
  const DSZ = -0.75;
  const ds = K.G(r, RW - 0.25, 0, DSZ, -PI / 2);
  K.B(ds, 1.14, 0.06, 0.42, plinthM, 0, 0, -0.02);
  K.B(ds, 1.24, 0.035, 0.5, oakLong, 0, 0.825, 0); K.B(ds, 1.24, 0.03, 0.5, oakLong, 0, 0.06, 0);
  for (const sx of [-0.605, 0.605]) K.B(ds, 0.03, 0.735, 0.5, oakS, sx, 0.09, 0);
  K.B(ds, 1.18, 0.735, 0.015, oakS, 0, 0.09, -0.24);
  K.merge(ds);
  R.add('b_dresser', 'dresser', ds, {}, { say: 'the dresser' });
  glow(r, 0.85, 1.6, glowTex('b-dsfloor', halo(0.85, 1.6, 0.45, 1.16, 0.08)), '#ffae55', 1.0, RW - 0.26, 0.002, DSZ, -PI / 2);
  const drawers = [];
  K.B(ds, 1.17, 0.172, 0.02, greyFront, 0, 0.095, 0.24); K.B(ds, 0.34, 0.013, 0.016, goldM, 0, 0.235, 0.258);
  for (let i = 1; i < 4; i++) {
    const dg = K.G(ds, 0, 0.095 + i * 0.1825, 0.24);
    K.B(dg, 1.17, 0.172, 0.02, greyFront, 0, 0, 0);
    // an open-top tray behind the front (bottom, sides, back), so what is inside shows when it slides out
    K.B(dg, 1.06, 0.012, 0.4, trM, 0, 0.012, -0.21);
    for (const sx of [-0.524, 0.524]) K.B(dg, 0.012, 0.125, 0.4, trM, sx, 0.012, -0.21);
    K.B(dg, 1.06, 0.125, 0.012, trM, 0, 0.012, -0.404);
    K.B(dg, 0.34, 0.013, 0.016, goldM, 0, 0.14, 0.018);
    K.merge(dg, [], { vc: true, rm: true });
    drawers.push(dg);
  }
  // folded pajamas (trousers with the shirt on top) lying in the top drawer
  const pj = K.G(drawers[2], -0.15, 0.024, -0.19); const pjM = K.m('#7fb3e0', { map: K.tex.stripes('#7fb3e0', '#f2f6ff'), r: 1 });
  K.RB(pj, 0.36, 0.045, 0.27, 0.018, pjM, 0, 0, 0); K.RB(pj, 0.32, 0.045, 0.23, 0.018, pjM, 0.01, 0.043, 0.01);
  K.merge(pj);
  R.add('b_drawer0', 'drawer', drawers[0], { open: A.slide(drawers[0], 'z', 0.3) });
  R.add('b_drawer1', 'drawer', drawers[1], { open: A.slide(drawers[1], 'z', 0.3) });
  R.add('b_drawer2', 'drawer', drawers[2], { open: A.slide(drawers[2], 'z', 0.32) }, { say: 'the top drawer' });
  R.add('b_pajamas', 'pajamas', pj, { take: A.take(pj, V3(-0.15, 0.95, 0.6), { labels: ['Take out your pajamas', 'Put them back'], full: true, hide: true, needs: isOpen('b_drawer2'), needsMsg: 'closed' }) }, { say: 'your pajamas' });
  // the mirror: frameless, an LED strip behind it lights the wall around it
  const MW = 1.16, MH = 0.86;
  const mir = K.G(r, RW - 0.015, 1.12, DSZ, -PI / 2);
  K.B(mir, MW - 0.06, MH - 0.06, 0.02, K.m('#2a2826', { r: 0.6 }), 0, 0.03, -0.004);
  const hiQ = !K.low && R.env.quality === 'high' && !R.env.thumbs && THREE.Reflector;
  let mirror;
  if (hiQ) {
    // a real reflection (one more render of the room per frame): only on high quality
    mirror = new THREE.Reflector(new THREE.PlaneGeometry(MW, MH), { textureWidth: 900, textureHeight: 668, color: 0xb9bcbc, clipBias: 0.003 });
    const orig = mirror.onBeforeRender.bind(mirror);
    mirror.onBeforeRender = (rr, s, c) => { if (s.overrideMaterial) return; orig(rr, s, c); };   // not again for the ambient-occlusion pass
    const kd = K.dispose; K.dispose = () => { kd(); mirror.dispose(); };
  } else {
    // no live reflection (lower qualities, review pictures): a painted mirror, warm grey glass with two soft streaks
    const mirTex = K.canvasTex('b-mirror', 200, 148, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#d8d4cd'); gr.addColorStop(1, '#a8a39b'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(255,255,255,0.3)'; for (const [x0, ww] of [[0.14, 0.16], [0.4, 0.06]]) { g.beginPath(); g.moveTo(w * x0, h); g.lineTo(w * (x0 + ww), h); g.lineTo(w * (x0 + ww + 0.32), 0); g.lineTo(w * (x0 + 0.32), 0); g.closePath(); g.fill(); }
    });
    mirror = new THREE.Mesh(new THREE.PlaneGeometry(MW, MH), K.m('#ffffff', { map: mirTex, r: 0.15 }));
  }
  mirror.position.set(0, MH / 2, 0.018); mir.add(mirror); mirror.userData.keep = true;
  K.merge(mir);
  glow(r, MW + 0.7, MH + 0.7, glowTex('b-mirhalo', halo(MW + 0.7, MH + 0.7, MW - 0.06, MH - 0.06, 0.09)), '#ffb867', 1.1, RW - 0.003, 1.12 + MH / 2, DSZ, 0, -PI / 2);
  R.add('b_mirror', 'mirror', mir, {}, { focus: mirror });
  // dresser top: picture frame, jewelry box, perfume, water bottle, baby monitor (dresser local: x along the top, +z = front)
  const photoT = K.canvasTex('photo-family', 128, 160, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#9fd2ff'); gr.addColorStop(1, '#eaf6ff'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#6fb36a'; g.fillRect(0, h * 0.72, w, h * 0.28); g.fillStyle = '#ffd34d'; g.beginPath(); g.arc(w * 0.8, h * 0.18, 12, 0, PI * 2); g.fill();
    const fig = (x, s, c) => { g.fillStyle = '#f0c8a0'; g.beginPath(); g.arc(x, h * 0.72 - 52 * s, 9 * s, 0, PI * 2); g.fill(); g.fillStyle = c; g.fillRect(x - 9 * s, h * 0.72 - 42 * s, 18 * s, 32 * s); g.fillStyle = '#34495e'; g.fillRect(x - 7 * s, h * 0.72 - 10 * s, 5 * s, 10 * s); g.fillRect(x + 2 * s, h * 0.72 - 10 * s, 5 * s, 10 * s); };
    fig(w * 0.24, 1.15, '#e07a5f'); fig(w * 0.46, 1.1, '#3d5a80'); fig(w * 0.66, 0.75, '#81b29a'); fig(w * 0.82, 0.62, '#f2cc8f');
  });
  const pf = K.G(ds, 0.42, 0.86, -0.1, 0.2);
  K.RB(pf, 0.17, 0.21, 0.02, 0.005, goldM, 0, 0, 0); K.P(pf, 0.14, 0.18, K.m('#ffffff', { map: photoT, r: 0.6 }), 0, 0.105, 0.011);
  pf.rotation.x = -0.12;
  R.add('b_photo', 'picture-frame', pf, {}, { say: 'the picture frame' });
  const jb = K.G(ds, 0.16, 0.86, -0.02); const jbM = K.m('#2f3550', { r: 0.6 });
  K.B(jb, 0.16, 0.012, 0.11, jbM, 0, 0, 0); K.B(jb, 0.16, 0.065, 0.01, jbM, 0, 0, -0.05); K.B(jb, 0.16, 0.065, 0.01, jbM, 0, 0, 0.05); K.B(jb, 0.01, 0.065, 0.11, jbM, -0.075, 0, 0); K.B(jb, 0.01, 0.065, 0.11, jbM, 0.075, 0, 0);
  K.B(jb, 0.14, 0.02, 0.09, K.m('#e9dcc9', { r: 0.9 }), 0, 0.012, 0);
  K.T(jb, 0.025, 0.004, K.m('#e7c45a', { mt: 0.9, r: 0.25 }), -0.03, 0.04, 0, PI * 2, PI / 2.4, 0); K.S(jb, 0.01, K.m('#7fd1e8', { r: 0.1, mt: 0.3 }), 0.035, 0.04, 0.01);
  K.merge(jb, [], { vc: true });
  const jbLid = K.G(jb, 0, 0.065, -0.055); K.B(jbLid, 0.165, 0.025, 0.115, jbM, 0, 0, 0.0575); K.B(jbLid, 0.03, 0.006, 0.03, goldM, 0, 0.025, 0.0575);
  R.add('b_jewelry', 'jewelry-box', jb, { open: A.hinge(jbLid, 'x', -1.3, { s: 'chime', sc: 'click' }) }, { say: 'the jewelry box', focus: jbLid });
  { const tray = K.G(ds, -0.02, 0.86, 0.0); K.RB(tray, 0.3, 0.012, 0.15, 0.004, K.m('#3a2f26', { r: 0.4 }), 0, 0, 0);
    K.C(tray, 0.028, 0.03, 0.08, K.m('#2c2622', { o: 0.85, r: 0.1 }), 0.07, 0.012, 0);
    for (let i = 0; i < 6; i++) { const st = K.C(tray, 0.002, 0.002, 0.22, K.m('#2a211b'), 0.07, 0.09, 0); st.rotation.set(Math.sin(i) * 0.25, 0, Math.cos(i * 1.7) * 0.25); }
    K.merge(tray, [], { vc: true }); }
  const pfm = K.G(ds, -0.08, 0.872, 0.02); const glassAmber = K.m('#d9a066', { o: 0.75, r: 0.08 });
  K.RB(pfm, 0.06, 0.08, 0.04, 0.012, glassAmber, 0, 0, 0); K.C(pfm, 0.008, 0.008, 0.015, goldM, 0, 0.08, 0); K.S(pfm, 0.016, goldM, 0, 0.105, 0);
  R.add('b_perfume', 'perfume', pfm, { spray: A.once('Spray some perfume', (o, eng) => { if (eng) wiggle(eng, pfm, 'z', 0.12, 2, 80); }, { s: 'spray' }) }, { say: 'the perfume' });
  const wb = bottle(K, ds, -0.28, 0.86, 0.04, '#9fb7c4', 0.22, 0.034, '#1d1d1f');
  R.add('b_waterbottle', 'water-bottle', wb, { drink: A.once('Take a sip of water', (o, eng) => { if (eng) { eng.tween(wb.rotation, { z: 0.5 }, 250, () => eng.tween(wb.rotation, { z: 0 }, 300)); } }, { s: 'pour' }) }, { say: 'the water bottle' });
  const bmon = K.G(ds, -0.47, 0.86, -0.02, -0.3);
  K.RB(bmon, 0.075, 0.12, 0.035, 0.012, K.m('#f4f4f1', { r: 0.4 }), 0, 0, 0); K.C(bmon, 0.005, 0.005, 0.06, K.m('#c9ced3', { mt: 0.6 }), 0.025, 0.12, 0);
  const bmScr = K.m('#18261f', { e: '#7cf0a8', ei: 0, r: 0.2 }); K.B(bmon, 0.055, 0.045, 0.004, bmScr, 0, 0.055, 0.018);
  R.add('b_monitor', 'baby-monitor', bmon, { on: A.power(v => { bmScr.emissiveIntensity = v ? 0.9 : 0; }, { s: 'beep' }) }, { say: 'the baby monitor' });

  // ---------------------------------------------------------------- closet (right wall): four glossy grey doors, oak frame, gold pulls
  const CW = 1.5, CH = 2.58, CD = 0.6;
  const cl = K.G(r, RW - CW / 2, 0, BZ + 0.3, 0);
  K.B(cl, CW, 0.08, CD - 0.04, plinthM, 0, 0, -0.01);
  K.B(cl, CW, CH, 0.02, K.m('#8c7e6e', { r: 0.8 }), 0, 0, -0.29);
  for (const sx of [-1, 1]) K.B(cl, 0.04, CH, CD, oakTall, sx * (CW / 2 - 0.02), 0, 0);
  K.B(cl, CW, 0.05, CD, oakLong, 0, CH - 0.05, 0); K.B(cl, CW - 0.08, 0.025, CD - 0.04, oakLong, 0, 0.08, 0);
  K.B(cl, CW - 0.08, 0.025, CD - 0.06, oakLong, 0, 2.06, -0.01);
  const rod = K.C(cl, 0.012, 0.012, CW - 0.1, goldM, 0, 0, 0); rod.rotation.z = PI / 2; rod.position.set(0, 1.86, 0);
  const shirtCols = ['#e9e4da', '#3d4a66', '#c9b49a', '#8c9a8a', '#f4f1ea', '#6d6a66'];
  const hangers = K.G(cl);
  for (let i = 0; i < 6; i++) {
    const hg = K.G(hangers, -0.58 + i * 0.232, 1.86, 0);
    T(K, hg, 0.025, 0.005, K.m('#b48e62', { r: 0.5 }), 0, 0.02, 0, PI * 1.4, 0, PI / 2);
    K.B(hg, 0.012, 0.012, 0.4, K.m('#b48e62', { r: 0.5 }), 0, -0.07, 0);
    K.RB(hg, 0.07, 0.66, 0.42, 0.03, K.m(shirtCols[i], { r: 0.95 }), 0, -0.76, 0);
  }
  flatten(hangers); K.merge(hangers, [], { vc: true });
  R.add('b_hanger', 'hanger', hangers);
  // two pairs of doors: the outer ones hinge at the sides, the inner ones in the middle; the pulls meet in each pair
  const DWc = (CW - 0.08) / 4 - 0.004, DH = CH - 0.14, DZ = CD / 2 + 0.002;
  const doorsG = K.G(cl), leaves = [];
  // Smoked-mirror doors. On medium quality and up, the room is caught in a cube map from in front of the closet and
  // drawn on the doors box-projected, so the reflection lines up with the walls and furniture; it is caught again when
  // a light is switched. On low quality and in the small pictures the doors are plain glossy grey.
  let doorM = glossGrey;
  if (!K.low && !R.env.thumbs && R.engine?.renderer && THREE.CubeCamera) {
    const rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
    const cubeCam = new THREE.CubeCamera(0.05, 30, rt);
    const U = { uCube: { value: new THREE.Vector3(RW - CW / 2, 1.4, BZ + 0.3 + CD / 2 + 1.1) }, uBoxMin: { value: new THREE.Vector3(-RW, 0, BZ) }, uBoxMax: { value: new THREE.Vector3(RW, H, 2.5) } };
    cubeCam.position.copy(U.uCube.value);
    doorM = new THREE.MeshBasicMaterial({ color: '#54504c', envMap: rt.texture, combine: THREE.MixOperation, reflectivity: 0.52 });
    doorM.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'varying vec3 vWP;\nvarying vec3 vWN;\n' + sh.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n  vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
      sh.fragmentShader = 'uniform vec3 uCube;\nuniform vec3 uBoxMin;\nuniform vec3 uBoxMax;\nvarying vec3 vWP;\nvarying vec3 vWN;\n' + sh.fragmentShader.replace('#include <envmap_fragment>', [
        'vec3 rv = reflect(normalize(vWP - cameraPosition), normalize(vWN));',
        'vec3 tb = mix((uBoxMin - vWP) / rv, (uBoxMax - vWP) / rv, step(0.0, rv));',
        'vec3 hitP = vWP + rv * min(min(tb.x, tb.y), tb.z);',
        'vec4 envColor = textureCube(envMap, hitP - uCube);',
        'outgoingLight = mix(outgoingLight, envColor.rgb, reflectivity);'].join('\n'));
    };
    doorM.customProgramCacheKey = () => 'b-mirror-door';
    doorM.addEventListener('dispose', () => rt.dispose());
    let need = 2, wait = 30;   // once the photo textures have come in, then once more
    mirrorDirty = () => { need = Math.max(need, 1); wait = Math.min(wait, 3); };
    R.tick(() => {
      if (!need || --wait > 0) return;
      const eng = R.engine; if (!eng?.renderer || !eng.scene) return;
      doorsG.visible = false; cubeCam.update(eng.renderer, eng.scene); doorsG.visible = true;
      need--; wait = 120;
    });
  }
  for (const [hx, side] of [[-CW / 2 + 0.04, 1], [-0.004, -1], [0.004, 1], [CW / 2 - 0.04, -1]]) {
    const pv = K.G(doorsG, hx, 0.09, DZ);
    K.B(pv, DWc, DH, 0.022, doorM, side * DWc / 2, 0, 0.011);
    const px = side * (DWc - 0.04);
    K.B(pv, 0.014, 0.72, 0.016, goldM, px, DH * 0.38, 0.046);
    for (const py of [0.03, 0.69]) K.B(pv, 0.01, 0.012, 0.026, goldM, px, DH * 0.38 + py - 0.006, 0.033);
    K.merge(pv);
    leaves.push([pv, side]);
  }
  K.merge(cl);
  R.add('b_closet', 'closet', cl, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) {
    snd(eng, opts, v ? 'door' : 'doorClose');
    leaves.forEach(([pv, side], i) => tw(eng, pv.rotation, { y: v ? -side * (i === 0 || i === 3 ? 1.7 : 1.42) : 0 }, 650, opts));
  } } }, { say: 'the closet', focus: doorsG });

  // ---------------------------------------------------------------- curtains over the window (left wall): grey velvet drapes
  const cur = K.G(r, -RW + 0.1, 0, -0.6, PI / 2); const curM = K.m('#8d8882', { r: 1, side: true }), curM2 = K.m('#9a958f', { r: 1, side: true });
  const cL = K.G(cur, -0.86, 0, 0), cR = K.G(cur, 0.86, 0, 0);
  for (const [cg, dir] of [[cL, 1], [cR, -1]]) for (let i = 0; i < 6; i++) K.B(cg, 0.1, 1.92, 0.035 + (i % 2) * 0.02, i % 2 ? curM2 : curM, dir * (i * 0.092 + 0.03), 0.53, (i % 2) * 0.02);
  K.merge(cL); K.merge(cR);
  const crod = K.C(cur, 0.013, 0.013, 1.9, blackM, 0, 0, 0); crod.rotation.z = PI / 2; crod.position.set(0, 2.47, 0);
  R.add('b_curtains', 'curtains', cur, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); tw(eng, cL.scale, { x: v ? 0.5 : 1.6 }, 700, opts); tw(eng, cR.scale, { x: v ? 0.5 : 1.6 }, 700, opts); } } }, { say: 'the curtains' });
  byId('b_curtains').st.open = true; cL.scale.x = cR.scale.x = 0.5;

  // ---------------------------------------------------------------- a tall palm in a polished pot (back right corner)
  const palm = K.G(r, RW - 0.3, 0, 0.3);
  K.C(palm, 0.17, 0.13, 0.44, K.m('#dfe2e5', { mt: 0.85, r: 0.3 }), 0, 0, 0, 28);
  K.C(palm, 0.155, 0.155, 0.02, K.m('#3b2a1e', { r: 1 }), 0, 0.41, 0);
  const stemM = K.m('#6b5a3a', { r: 0.8 }), frondM = K.m('#3f7a34', { r: 0.6 }), frondM2 = K.m('#58923f', { r: 0.6 });
  for (const [sx, sz, sh2, nf] of [[0.02, 0.0, 0.95, 6], [-0.06, 0.04, 0.7, 5], [0.06, -0.05, 0.55, 5], [-0.02, -0.06, 0.4, 4]]) {
    K.C(palm, 0.01, 0.014, sh2, stemM, sx, 0.42, sz);
    for (let f = 0; f < nf; f++) {
      const a = f * (PI * 2 / nf) + sh2 * 4, fr = K.G(palm, sx, 0.42 + sh2, sz, a), L = 0.55 + (f % 3) * 0.1;
      for (let k = 0; k < 11; k++) {
        const t = (k + 1) / 11, dx = t * L * 0.75, dy = t * L * 0.75 - t * t * L * 0.95, len = 0.05 + Math.sin(t * PI) * 0.09;
        for (const s of [-1, 1]) { const lf = K.S(fr, 1, k % 2 ? frondM : frondM2, dx, dy, s * len * 0.45, len * 0.5, 0.004, len * 0.11, 4); lf.rotation.set(0, s * 1.15, -0.9 + t * 1.3); }
      }
    }
  }
  flatten(palm); K.merge(palm, [], { vc: true });
  R.add('b_palm', 'plant', palm, {}, { say: 'the plant', nofoot: true });

  // ---------------------------------------------------------------- by the door: hooks with a hoodie and a cap; backpack and sneakers
  const hk = K.G(r, 0.9, 1.62, 2.47, PI);
  K.RB(hk, 0.72, 0.09, 0.02, 0.008, oakLong, 0, 0, 0);
  for (const s of [-0.24, 0, 0.24]) { const pg = K.C(hk, 0.009, 0.009, 0.06, blackM, 0, 0, 0); pg.rotation.x = PI / 2 - 0.4; pg.position.set(s, 0.04, 0.035); }
  K.merge(hk);
  R.add('b_hook', 'hook', hk, {}, { say: 'the hooks' });
  const hood = K.G(hk, -0.24, 0.02, 0.05); const hoodM = K.m('#c96f55', { r: 1 });
  K.RB(hood, 0.36, 0.5, 0.08, 0.04, hoodM, 0, -0.58, 0); K.RB(hood, 0.24, 0.2, 0.05, 0.05, K.m('#b8624a', { r: 1 }), 0, -0.16, -0.035); K.B(hood, 0.008, 0.16, 0.008, K.m('#f4f4f1'), -0.04, -0.3, 0.045); K.B(hood, 0.008, 0.16, 0.008, K.m('#f4f4f1'), 0.04, -0.3, 0.045);
  for (const s of [-1, 1]) { const sl2 = K.RB(hood, 0.09, 0.42, 0.07, 0.03, hoodM, s * 0.2, -0.56, 0); sl2.rotation.z = s * 0.12; }
  K.B(hood, 0.18, 0.1, 0.01, K.m('#b25843', { r: 1 }), 0, -0.48, 0.042);
  K.merge(hood);
  R.add('b_hoodie', 'hoodie', hood, { take: A.take(hood, V3(-0.24, -0.3, 0.9), { labels: ['Put on your hoodie', 'Hang up your hoodie'], full: true, hide: true }) }, { say: 'the hoodie' });
  const cap = K.G(hk, 0.24, -0.02, 0.07); const capM = K.m('#2f4f7f', { r: 0.7 });
  K.S(cap, 0.085, capM, 0, -0.05, 0, 1, 0.65, 1); K.B(cap, 0.13, 0.008, 0.09, capM, 0, -0.06, 0.09); K.S(cap, 0.012, K.m('#f2c14e'), 0, 0.005, 0);
  K.merge(cap);
  R.add('b_cap', 'cap', cap, { take: A.take(cap, V3(0.24, 0.3, 0.9), { labels: ['Put on your cap', 'Hang up your cap'], full: true, hide: true }) }, { say: 'the cap' });
  const bp = K.G(r, 1.6, 0, 2.22, PI + 0.25); const bpM = K.m('#4f6b5a', { r: 0.8 });
  K.RB(bp, 0.32, 0.42, 0.16, 0.06, bpM, 0, 0, 0); K.RB(bp, 0.24, 0.16, 0.06, 0.03, K.m('#41594b', { r: 0.8 }), 0, 0.06, 0.09);
  K.T(bp, 0.05, 0.012, K.m('#41594b'), 0, 0.42, 0, PI, 0, PI / 2);
  const bpFlap = K.G(bp, 0, 0.42, -0.08); K.RB(bpFlap, 0.3, 0.03, 0.17, 0.012, K.m('#4a6454', { r: 0.8 }), 0, 0, 0.08);
  R.add('b_backpack', 'backpack', bp, { open: A.hinge(bpFlap, 'x', -1.1, { labels: ['Unzip the backpack', 'Zip up the backpack'], s: 'zip', sc: 'zip' }) }, { say: 'the backpack' });
  const snk = K.G(r, 0.45, 0, 2.15, 0.15); const snkM = K.m('#f4f4f1', { r: 0.8 }), soleM = K.m('#c9c2b6', { r: 0.8 });
  for (const sx of [-0.07, 0.07]) { K.RB(snk, 0.1, 0.03, 0.27, 0.015, soleM, sx, 0, 0); K.RB(snk, 0.095, 0.07, 0.24, 0.03, snkM, sx, 0.025, 0.0); K.RB(snk, 0.08, 0.05, 0.08, 0.02, snkM, sx, 0.07, 0.07); }
  K.merge(snk);
  R.add('b_sneakers', 'sneakers', snk, {
    tie: A.once('Tie your shoelaces', (o, eng) => { if (eng) wiggle(eng, snk, 'y', 0.08, 2, 90); }, { s: 'zip' }),
    take: A.take(snk, V3(0.15, 0, 1.2), { labels: ['Put on your sneakers', 'Take off your sneakers'], full: true, hide: true }),
  }, { say: 'the sneakers' });

  // ---------------------------------------------------------------- mini-split air conditioner, high on the right wall
  const ac = K.G(r, RW - 0.08, 2.12, 1.0, -PI / 2);
  K.RB(ac, 0.86, 0.27, 0.18, 0.05, K.m('#f7f7f4', { r: 0.4 }), 0, 0, 0);
  const acLed = K.m('#1d1d1f', { e: '#5cc8ff', ei: 0 }); K.B(ac, 0.04, 0.012, 0.005, acLed, 0.32, 0.18, 0.092);
  const flap = K.G(ac, 0, 0.03, 0.08); K.B(flap, 0.74, 0.012, 0.07, K.m('#e9e9e4', { r: 0.4 }), 0, 0, -0.03);
  R.add('b_ac', 'air-conditioner', ac, { on: A.power((v, o, eng, opts) => { acLed.emissiveIntensity = v ? 1.4 : 0; tw(eng, flap.rotation, { x: v ? 0.7 : 0 }, 700, opts); }, { loop: 'aircon', s: 'beep' }) }, { say: 'the air conditioner', labelY: 1.8 });

  // ---------------------------------------------------------------- ceiling: lit cove, recessed spots, ring pendant (the light), ceiling fan
  const cove = K.G(r), coveM = K.m('#f2eee8', { r: 0.9 });
  for (const [w, d, x, z] of [[6.6, 0.26, 0, -2.37], [6.6, 0.26, 0, 2.37], [0.26, 4.48, -3.17, 0], [0.26, 4.48, 3.17, 0]]) K.B(cove, w, 0.08, d, coveM, x, H - 0.08, z);
  for (const [w, d, x, z] of [[6.1, 0.012, 0, -2.235], [6.1, 0.012, 0, 2.235], [0.012, 4.47, -3.035, 0], [0.012, 4.47, 3.035, 0]]) led(cove, w, 0.008, d, x, H - 0.084, z);
  K.merge(cove);
  const spots = K.G(r);
  const lensM = K.m('#fff4e0', { basic: true, tm: false });
  for (const [x, z] of [[-2.3, -1.5], [1.0, -1.45], [2.5, -1.2], [-2.4, 1.1], [2.3, 1.5], [-0.9, 1.9]]) {
    const rg = K.C(spots, 0.055, 0.055, 0.006, K.m('#d9d6d0', { r: 0.4 }), x, H - 0.006, z, 24); rg.castShadow = false;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.038, 24), lensM); lens.rotation.x = PI / 2; lens.position.set(x, H - 0.008, z); spots.add(lens);
  }
  K.merge(spots);
  const ring = K.G(r, BX, H, -1.3);
  const RY = -0.62, RR = 0.56;
  for (let i = 0; i < 3; i++) { const a = (i / 3) * PI * 2 + 0.5; K.C(ring, 0.0025, 0.0025, -RY, blackM, Math.cos(a) * RR, RY, Math.sin(a) * RR); K.C(ring, 0.018, 0.018, 0.008, blackM, Math.cos(a) * RR, -0.008, Math.sin(a) * RR); }
  const ringBody = new THREE.Mesh(new THREE.TorusGeometry(RR, 0.042, 14, 96), blackM); ringBody.rotation.x = PI / 2; ringBody.position.y = RY; ringBody.castShadow = false; ring.add(ringBody);
  const ringLedM = K.m('#fff0d8', { basic: true, tm: false }).clone();
  const ringLed = new THREE.Mesh(new THREE.TorusGeometry(RR, 0.024, 8, 96), ringLedM); ringLed.rotation.x = PI / 2; ringLed.position.y = RY - 0.03; ringLed.castShadow = false; ring.add(ringLed);
  K.merge(ring);
  const ringGlow = glow(r, 2.0, 2.0, glowTex('b-ringceil2', (u, v) => { const d = Math.hypot(u - 0.5, v - 0.5) * 2.0; return 0.45 * Math.exp(-Math.abs(d - 0.56) / 0.14); }), '#ffc58a', 0.55, BX, H - 0.003, -1.3, PI / 2);
  const main = new THREE.PointLight('#ffcf9a', 0, 10, 1.5); main.position.set(BX, H - 0.65, -0.9); r.add(main);
  const hemi = R.hemi, hemiBase = hemi.intensity;
  R.add('b_light', 'ceiling-light', ring, { on: A.power(v => {
    main.intensity = v ? 12 : 0; ringGlow.visible = v; hemi.intensity = hemiBase * (v ? 1.25 : 1);
    if (v) { ringLedM.color.setRGB(2.4, 2.0, 1.55); lensM.color.setRGB(2.6, 2.3, 1.9); } else { ringLedM.color.set('#3a3836'); lensM.color.set('#55524d'); }
    const sw = byId('b_switch'); if (sw) { sw.st.on = v; sw.flip && sw.flip(v); }
    mirrorDirty();
  }) }, { say: 'the light', labelY: H - 0.35 });
  // the ceiling fan: black motor, three oak blades
  const fan = K.G(r, 0.4, H, 1.05);
  K.C(fan, 0.05, 0.05, 0.02, blackM, 0, -0.02, 0); K.C(fan, 0.015, 0.015, 0.22, blackM, 0, -0.24, 0);
  K.C(fan, 0.11, 0.13, 0.1, blackM, 0, -0.34, 0, 28);
  K.merge(fan);
  const blades = K.G(fan, 0, -0.3, 0);
  for (let i = 0; i < 3; i++) { const bg = K.G(blades, 0, 0, 0, (i / 3) * PI * 2); K.B(bg, 0.03, 0.012, 0.14, blackM, 0, -0.006, 0.17); const bl = K.RB(bg, 0.15, 0.012, 0.52, 0.006, oakS, 0, 0, 0.47); bl.rotation.z = 0.08; }
  flatten(blades); K.merge(blades);
  R.add('b_fan', 'ceiling-fan', fan, { on: A.power(() => {}, { loop: 'fan' }) }, { say: 'the ceiling fan', labelY: 2.15 });
  R.tick((dt) => { const o = byId('b_fan'); o.spd = (o.spd || 0) + ((o.st.on ? 7 : 0) - (o.spd || 0)) * Math.min(1, dt * 1.2); blades.rotation.y += o.spd * dt; });

  R.cfg.p = 'b';
  R.lightSwitch(-0.68, 1.15, 2.44);
  // the evening starts with the light and the bedside lamp on
  R.startStates = { b_light: { on: true }, b_lamp: { on: true } };
}
function T(K, p, R_, r, mat, x, y, z, arc, rx, ry) { return K.T(p, R_, r, mat, x, y, z, arc, rx, ry); }

// ================================================================ KITCHEN
// A modern L-shaped kitchen: oak base cabinets with black channel pulls and a white marble worktop, white upper
// cabinets with two lit glass display cabinets, a tall oak wall that holds a black side-by-side fridge, a built-in
// oven and a built-in microwave, a gas cooktop with cast-iron grates, and the sink under a window with blinds.
// Wood and marble are photographs (CC0: oak veneer from Poly Haven, white and grey marble from ambientCG).
function kitchen(K, R) {
  const { THREE } = K, PI = Math.PI, V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  R.lights('morning', [6, 5, -1]);
  R.shell({ w: 5.2, d: 5, h: 2.7, yaw: 0.1, door: 0.5,
    floor: K.m('#ffffff', { map: K.photo('assets/tex/floor.jpg', [1, 1], '#acacb5'), r: 0.22 }),
    wall: K.m('#efede8', { map: K.tex.noise('#efede8', [3, 2], 0.015), r: 0.9 }),
    windows: [{ side: 'right', c: -0.95, y: 1.05, w: 1.4, h: 1.25, view: 'day', id: 'k_window' }] });
  R.ambient = ['fridge'];
  const r = R.root;
  // ---------------------------------------------------------------- materials
  const oak = rep => K.m('#f3e2cf', { map: K.photo('assets/tex/oak.jpg', rep, '#917962'), r: 0.5 });
  const oakTall = oak([1, 1.6]), oakRun = oak([5, 1]), oakRight = oak([2, 1]), oakSmall = oak([1, 1]), oakTable = oak([1.6, 1]);
  const marble = rep => K.m('#ffffff', { map: K.photo('assets/tex/marble.jpg', rep, '#e4e8eb'), r: 0.2 });
  const topBack = marble([4, 0.7]), topRight = marble([0.7, 2.5]), topBit = marble([0.3, 0.6]);
  const whiteM = K.m('#f2f1ee', { r: 0.45 }), blackM = K.m('#1e1f22', { r: 0.4, mt: 0.4 }), plinthM = K.m('#2a2a2c', { r: 0.6 });
  const seamM = K.m('#3b3129', { r: 0.8 }), applM = K.m('#2e3034', { mt: 0.55, r: 0.32 }), glassBlk = K.m('#121417', { r: 0.06, mt: 0.6 });
  const steel = K.m('#c9ced3', { mt: 0.85, r: 0.25 }), darkSteel = K.m('#2f3338', { mt: 0.6, r: 0.35 }), cavM = K.m('#1a1b1e', { r: 0.5 });
  const glassM = K.m('#dff4ff', { o: 0.35, r: 0.05 }), ledM = K.m('#fff0d8', { basic: true, tm: false });
  const BZ = -2.5, RX = 2.6, TOP = 0.9, CT = 0.94, FZ = BZ + 0.62, RF = RX - 0.62;   // back wall, right wall, worktop, fronts
  const led = (p, w, h, d, x, y, z) => { const me = K.B(p, w, h, d, ledM, x, y, z); me.castShadow = false; return me; };

  // ---------------------------------------------------------------- tall oak wall: fridge niche + oven tower
  const tall = K.G(r);
  const FX = -2.13, FW = 0.88, TX = -1.35, TW = 0.6;
  K.B(tall, 0.03, 2.5, 0.62, oakSmall, -2.585, 0, BZ + 0.31); K.B(tall, 0.04, 2.5, 0.62, oakSmall, -1.67, 0, BZ + 0.31);
  K.B(tall, 0.94, 0.62, 0.62, oakTall, FX, 1.88, BZ + 0.31);                         // cupboard above the fridge
  K.B(tall, 0.006, 0.6, 0.004, seamM, FX, 1.89, FZ + 0.002);
  K.B(tall, TW, 0.1, 0.56, plinthM, TX, 0, BZ + 0.28);
  K.B(tall, TW, 0.68, 0.62, oakTall, TX, 0.1, BZ + 0.31);                            // two drawers under the oven
  K.B(tall, TW, 0.04, 0.62, oakTall, TX, 1.38, BZ + 0.31);
  K.B(tall, TW, 0.66, 0.62, oakTall, TX, 1.84, BZ + 0.31);
  K.B(tall, 0.02, 1.06, 0.62, oakSmall, TX - TW / 2 + 0.01, 0.78, BZ + 0.31); K.B(tall, 0.02, 1.06, 0.62, oakSmall, TX + TW / 2 - 0.01, 0.78, BZ + 0.31);
  K.B(tall, TW - 0.01, 0.006, 0.004, seamM, TX, 0.44, FZ + 0.002); K.B(tall, TW - 0.01, 0.006, 0.004, seamM, TX, 2.17, FZ + 0.002);
  for (const y of [0.4, 0.74]) K.B(tall, TW - 0.1, 0.02, 0.012, blackM, TX, y, FZ + 0.006);
  K.merge(tall);

  // ----- fridge: a black side-by-side, freezer on the left, fridge on the right
  const fr = K.G(r, FX, 0, BZ);
  const frBody = K.m('#2b2d31', { mt: 0.4, r: 0.35 });
  K.B(fr, FW, 1.86, 0.02, frBody, 0, 0, 0.03); K.B(fr, 0.02, 1.86, 0.6, frBody, -FW / 2 + 0.01, 0, 0.32); K.B(fr, 0.02, 1.86, 0.6, frBody, FW / 2 - 0.01, 0, 0.32);
  K.B(fr, FW, 0.02, 0.6, frBody, 0, 1.84, 0.32); K.B(fr, FW, 0.08, 0.6, frBody, 0, 0, 0.32);
  const inner = K.m('#f7fbff', { r: 0.4, e: '#eaf4ff', ei: 0 });
  K.B(fr, FW - 0.06, 1.74, 0.01, inner, 0, 0.08, 0.05);
  K.B(fr, 0.01, 1.74, 0.54, inner, -FW / 2 + 0.025, 0.08, 0.32); K.B(fr, 0.01, 1.74, 0.54, inner, FW / 2 - 0.025, 0.08, 0.32);
  K.B(fr, 0.03, 1.74, 0.55, inner, -0.05, 0.08, 0.33);                               // the wall between freezer and fridge
  K.B(fr, 0.04, 1.78, 0.02, frBody, 0, 0.06, 0.61);                                    // closes the gap between the two doors
  const shelfM = K.m('#e3f1ff', { o: 0.5, r: 0.1 });
  for (const yy of [0.55, 0.95, 1.35]) K.B(fr, 0.44, 0.012, 0.5, shelfM, 0.19, yy, 0.31);
  for (const yy of [0.5, 0.9, 1.3]) K.B(fr, 0.34, 0.012, 0.5, shelfM, -0.245, yy, 0.31);
  K.B(fr, 0.26, 0.12, 0.3, K.m('#cfe6f5', { r: 0.6 }), -0.245, 0.512, 0.3); K.B(fr, 0.2, 0.08, 0.22, K.m('#e05a47', { r: 0.5 }), -0.25, 0.912, 0.32);
  K.B(fr, 0.16, 0.12, 0.14, K.m('#e05a47', { r: 0.4 }), 0.3, 1.362, 0.28); K.C(fr, 0.05, 0.05, 0.16, K.m('#3e9a4a', { r: 0.4 }), 0.33, 0.962, 0.24);
  // food inside
  const milk = K.G(fr, 0.09, 0.962, 0.3);
  K.B(milk, 0.1, 0.2, 0.1, K.m('#ffffff', { r: 0.6 }), 0, 0, 0); K.B(milk, 0.101, 0.07, 0.101, K.m('#3b7dd8', { r: 0.6 }), 0, 0.09, 0);
  const roof = K.B(milk, 0.08, 0.05, 0.1, K.m('#ffffff'), 0, 0.2, 0); roof.rotation.z = PI / 4; roof.scale.set(0.7, 0.7, 1);
  const eggs = K.G(fr, 0.22, 0.562, 0.32);
  K.B(eggs, 0.3, 0.05, 0.12, K.m('#c9b48f', { r: 0.95 }), 0, 0, 0);
  for (let i = 0; i < 6; i++) K.S(eggs, 0.025, K.m('#f3e6cf', { r: 0.6 }), -0.11 + (i % 3) * 0.11, 0.07, (i < 3 ? -0.03 : 0.03), 1, 1.25, 1);
  K.merge(fr, [], { vc: true }); K.merge(eggs, [], { vc: true });
  // two doors; the freezer door has the water dispenser and a small screen
  const doors = K.G(fr), DW = FW / 2 - 0.005;
  const dL = K.G(doors, -FW / 2, 0.02, 0.62), dR = K.G(doors, FW / 2, 0.02, 0.62);
  K.RB(dL, DW, 1.82, 0.05, 0.012, applM, DW / 2, 0, 0.025); K.RB(dR, DW, 1.82, 0.05, 0.012, applM, -DW / 2, 0, 0.025);
  K.B(dL, 0.022, 0.95, 0.03, blackM, DW - 0.035, 0.5, 0.065); K.B(dR, 0.022, 0.95, 0.03, blackM, -DW + 0.035, 0.5, 0.065);
  K.B(dL, 0.2, 0.3, 0.012, glassBlk, DW / 2, 0.92, 0.052); K.B(dL, 0.06, 0.05, 0.03, darkSteel, DW / 2, 1.14, 0.06);
  K.B(dL, 0.14, 0.08, 0.006, K.m('#1b2a3a', { e: '#4f8fd6', ei: 0.12, r: 0.1 }), DW / 2, 1.3, 0.053);
  const binM = K.m('#dfeefb', { o: 0.7 });
  for (const yy of [0.4, 0.9, 1.4]) { K.B(dL, DW - 0.08, 0.1, 0.07, binM, DW / 2, yy, -0.035); K.B(dR, DW - 0.08, 0.1, 0.07, binM, -DW / 2, yy, -0.035); }
  K.merge(dL); K.merge(dR);
  const fridge = R.add('k_fridge', 'refrigerator', fr, { open: { type: 'toggle', labels: ['Open', 'Close'],
    apply(v, o, eng, opts) {
      snd(eng, opts, v ? 'door' : 'doorClose');
      tw(eng, dL.rotation, { y: v ? -1.42 : 0 }, 650, opts); tw(eng, dR.rotation, { y: v ? 1.75 : 0 }, 650, opts);
      inner.emissiveIntensity = v ? 0.55 : 0;
    } } }, { say: 'the fridge', focus: doors });
  const inFridge = () => fridge.st.open;
  // taken out, the milk and the eggs go onto the table (their targets are in the fridge's own coordinates)
  R.add('k_milk', 'milk', milk, { take: A.take(milk, V3(-1.5 - FX, 0.77, 0.75 - BZ), { labels: ['Take out the milk', 'Put the milk back'], full: true, needs: inFridge, needsMsg: 'closed' }) }, { say: 'the milk' });
  R.add('k_eggs', 'eggs', eggs, { take: A.take(eggs, V3(-1.35 - FX, 0.77, 1.22 - BZ), { labels: ['Take out the eggs', 'Put the eggs back'], full: true, needs: inFridge, needsMsg: 'closed' }) }, { say: 'the eggs' });
  // a child's drawing and some magnets on the fridge door
  const drawT = K.canvasTex('kid-drawing', 128, 160, (g, w, h) => {
    g.fillStyle = '#fffdf5'; g.fillRect(0, 0, w, h); g.lineWidth = 5; g.lineCap = 'round';
    const arc = (c, rr) => { g.strokeStyle = c; g.beginPath(); g.arc(w / 2, h * 0.62, rr, PI, 0); g.stroke(); };
    ['#e74c3c', '#f39c12', '#f1c40f', '#2ecc71', '#3498db'].forEach((c, i) => arc(c, 52 - i * 7));
    g.fillStyle = '#e67e22'; g.fillRect(w * 0.3, h * 0.62, w * 0.4, h * 0.25); g.fillStyle = '#c0392b'; g.beginPath(); g.moveTo(w * 0.24, h * 0.63); g.lineTo(w / 2, h * 0.47); g.lineTo(w * 0.76, h * 0.63); g.fill();
    g.fillStyle = '#f1c40f'; g.beginPath(); g.arc(w * 0.16, h * 0.14, 13, 0, PI * 2); g.fill();
    g.fillStyle = '#2c3e50'; g.font = 'bold 18px sans-serif'; g.textAlign = 'center'; g.fillText('MY HOUSE', w / 2, h * 0.97);
  });
  const dwg = K.G(dR, -DW / 2 + 0.03, 1.1, 0.052); dwg.rotation.z = 0.05;
  K.P(dwg, 0.24, 0.3, K.m('#ffffff', { map: drawT, r: 0.9 }), 0, 0.15, 0);
  R.add('k_drawing', 'drawing', dwg, {}, { say: 'the drawing' });
  const mg = K.G(dR, -DW / 2 + 0.03, 1.42, 0.058);
  const magM = [K.m('#e0463a', { r: 0.4 }), K.m('#3b7dd8', { r: 0.4 }), K.m('#f2c14e', { r: 0.4 })];
  for (const [mx, my, mi] of [[0.04, 0, 0], [-0.1, 0.13, 1], [0.08, -0.62, 2], [-0.12, -0.5, 0]]) { const c = K.C(mg, 0.019, 0.019, 0.012, magM[mi], 0, 0, 0); c.rotation.x = PI / 2; c.position.set(mx, my, 0); }
  K.merge(mg, [], { vc: true });
  // pictured against the door alone: the whole fridge behind them would fill the picture and pass the dots off as one
  R.add('k_magnet', 'magnet', mg, {}, { say: 'the magnets', ctx: dR });

  // ----- built-in oven (door hinged at the bottom) and microwave above it
  const ov = K.G(r, TX, 0.78, FZ);
  const ovLight = K.m('#2a2622', { e: '#ff9a3c', ei: 0, r: 0.6 });
  K.B(ov, 0.56, 0.58, 0.01, ovLight, 0, 0.01, -0.5);
  K.B(ov, 0.01, 0.58, 0.5, cavM, -0.275, 0.01, -0.25); K.B(ov, 0.01, 0.58, 0.5, cavM, 0.275, 0.01, -0.25);
  K.B(ov, 0.56, 0.01, 0.5, cavM, 0, 0, -0.25); K.B(ov, 0.56, 0.01, 0.5, cavM, 0, 0.58, -0.25);
  for (let i = 0; i < 6; i++) K.B(ov, 0.006, 0.006, 0.46, steel, -0.22 + i * 0.088, 0.24, -0.26);
  K.B(ov, 0.5, 0.008, 0.008, steel, 0, 0.24, -0.03); K.B(ov, 0.5, 0.008, 0.008, steel, 0, 0.24, -0.49);
  K.merge(ov);
  const ovDoor = K.G(ov, 0, 0, 0);
  K.B(ovDoor, 0.58, 0.59, 0.03, glassBlk, 0, 0, 0.015);
  const ovWin = K.m('#16181b', { r: 0.1, mt: 0.3, e: '#ff8a2a', ei: 0 }); K.B(ovDoor, 0.42, 0.26, 0.004, ovWin, 0, 0.14, 0.032);
  K.B(ovDoor, 0.5, 0.022, 0.022, steel, 0, 0.5, 0.06); K.B(ovDoor, 0.02, 0.02, 0.035, steel, -0.22, 0.5, 0.04); K.B(ovDoor, 0.02, 0.02, 0.035, steel, 0.22, 0.5, 0.04);
  K.merge(ovDoor);
  R.add('k_oven', 'oven', ov, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, v ? 'drawer' : 'doorClose'); tw(eng, ovDoor.rotation, { x: v ? 1.4 : 0 }, 600, opts); } },
    on: A.power(v => { ovWin.emissiveIntensity = v ? 0.9 : 0; ovLight.emissiveIntensity = v ? 0.45 : 0; }, { labels: ['Preheat the oven', 'Turn off the oven'], full: true }) }, { say: 'the oven', focus: ovDoor });
  // the dish towel hangs on the oven door handle
  const dtw = K.G(ovDoor, 0.14, 0.51, 0.075); const dtM = K.m('#ffffff', { map: K.tex.stripes('#ffffff', '#3b7dd8', [2, 1]), r: 1 });
  K.B(dtw, 0.16, 0.26, 0.008, dtM, 0, -0.26, 0.0); K.B(dtw, 0.16, 0.012, 0.045, dtM, 0, -0.004, -0.016);
  R.add('k_dishtowel', 'dish-towel', dtw, { dry: A.once('Dry your hands', (o, eng) => { if (eng) wiggle(eng, dtw, 'x', 0.2, 2, 100); }, { s: 'whoosh' }) }, { say: 'the dish towel' });
  const mw = K.G(r, TX, 1.42, FZ);
  const mwGlow = K.m('#3a3320', { e: '#ffe7a8', ei: 0 });
  K.B(mw, 0.4, 0.38, 0.01, mwGlow, -0.08, 0.01, -0.36);
  K.B(mw, 0.01, 0.38, 0.36, cavM, -0.285, 0.01, -0.18); K.B(mw, 0.01, 0.38, 0.36, cavM, 0.125, 0.01, -0.18);
  K.B(mw, 0.42, 0.01, 0.36, cavM, -0.08, 0, -0.18); K.B(mw, 0.42, 0.01, 0.36, cavM, -0.08, 0.39, -0.18);
  K.B(mw, 0.16, 0.4, 0.02, glassBlk, 0.21, 0, -0.01);
  K.B(mw, 0.1, 0.035, 0.004, K.m('#0b1a12', { e: '#39ff9a', ei: 0.6 }), 0.21, 0.31, 0.001);
  for (let i = 0; i < 9; i++) K.B(mw, 0.025, 0.015, 0.004, K.m('#cfd6dd'), 0.18 + (i % 3) * 0.03, 0.24 - Math.floor(i / 3) * 0.03, 0.001);
  const plateIn = K.C(mw, 0.12, 0.12, 0.01, K.m('#e9f2f2', { o: 0.7 }), -0.08, 0.02, -0.18);
  const mwDoor = K.G(mw, -0.29, 0, 0);
  K.B(mwDoor, 0.42, 0.4, 0.02, K.m('#1a1c20', { r: 0.15, mt: 0.3 }), 0.21, 0, 0.01);
  K.B(mwDoor, 0.28, 0.22, 0.004, K.m('#0b0c0e', { r: 0.05 }), 0.19, 0.09, 0.022);
  K.B(mwDoor, 0.015, 0.3, 0.025, steel, 0.39, 0.05, 0.03);
  K.merge(mw, [plateIn], { vc: true }); K.merge(mwDoor);
  let mwT = 0;
  const micro = R.add('k_microwave', 'microwave', mw, {
    open: A.hinge(mwDoor, 'y', -1.6, { s: 'click', sc: 'click' }),
    on: A.power((v, o, eng, opts) => { mwGlow.emissiveIntensity = v ? 0.9 : 0; mwT = v ? 6 : 0; }, { loop: 'microwave' }),
  }, { say: 'the microwave' });
  R.tick(dt => { if (micro.st.on) { plateIn.rotation.y += dt * 1.5; mwT -= dt; if (mwT <= 0 && R.engine) { R.engine.act('k_microwave', 'on', false); sound.one('ding'); } } });

  // ---------------------------------------------------------------- base cabinets (back run + right run)
  const base = K.G(r);
  K.B(base, 3.6, 0.1, 0.56, plinthM, 0.775, 0, BZ + 0.28);
  K.B(base, 3.65, 0.8, 0.62, oakRun, 0.775, 0.1, BZ + 0.31);
  K.B(base, 0.56, 0.1, 2.2, plinthM, RX - 0.28, 0, -0.765);
  K.B(base, 0.62, 0.62, 1.12, oakRight, RX - 0.31, 0.1, -1.32); K.B(base, 0.02, 0.18, 1.12, oakRight, RF + 0.01, 0.72, -1.32);   // the sink cabinet is lower: the basin sits in it
  K.B(base, 0.62, 0.8, 0.5, oakSmall, RX - 0.31, 0.1, 0.1);
  for (const y of [0.36, 0.62]) { K.B(base, 2.97, 0.022, 0.012, blackM, 0.475, y, FZ + 0.005); for (const pz of [-1.6, -1.04]) K.B(base, 0.012, 0.022, 0.5, blackM, RF - 0.005, y, pz); K.B(base, 0.012, 0.022, 0.46, blackM, RF - 0.005, y, 0.1); }
  for (let i = 0; i < 5; i++) K.B(base, 0.004, 0.78, 0.012, seamM, -0.45 + i * 0.6, 0.11, FZ + 0.006);
  K.B(base, 0.012, 0.6, 0.004, seamM, RF - 0.006, 0.11, -1.32);
  K.merge(base);
  R.add('k_drawers', 'drawer', base, {}, { say: 'the drawers', nofoot: true });   // the base run is all drawers (three rows of pulls)
  // the worktop: one piece on the back run; on the right run it is open where the sink basin sits
  const counterTop = K.G(r);
  K.B(counterTop, 3.66, 0.04, 0.64, topBack, 0.78, TOP, BZ + 0.32);
  K.B(counterTop, 0.64, 0.04, 0.48, topRight, RX - 0.32, TOP, -1.62);
  K.B(counterTop, 0.64, 0.04, 1.07, topRight, RX - 0.32, TOP, -0.185);
  K.B(counterTop, 0.06, 0.04, 0.66, topBit, RF + 0.01, TOP, -1.05); K.B(counterTop, 0.22, 0.04, 0.66, topBit, RX - 0.11, TOP, -1.05);
  K.merge(counterTop);
  R.add('k_counter', 'counter', counterTop, { wipe: A.once('Wipe down the counter', (o, eng) => { if (eng) { const cloth = K.B(r, 0.14, 0.02, 0.2, K.m('#5aa0d8', { r: 1 }), 2.08, CT, -0.45); let k = 0; const go = () => { if (k > 5) { cloth.removeFromParent(); return; } eng.tween(cloth.position, { z: k % 2 ? -0.45 : 0.22 }, 260, go); k++; }; go(); } }, { s: 'sweep' }) }, { say: 'the counter' });
  // large grey tiles between the worktop and the upper cabinets
  const UY = 1.55, UH = 0.9, UD = 0.36;
  const splash = K.m('#ffffff', { map: K.tex.tiles('#e2e0db', '#cbc8c2', 2, [3, 1]), r: 0.3 }), splashR = K.m('#ffffff', { map: K.tex.tiles('#e2e0db', '#cbc8c2', 2, [1, 1]), r: 0.3 });
  const bsp = K.G(r);
  K.B(bsp, 3.65, UY - CT, 0.012, splash, 0.775, CT, BZ + 0.006);
  K.B(bsp, 0.012, UY - CT, 0.73, splashR, RX - 0.006, CT, -2.135);
  R.add('k_backsplash', 'backsplash', bsp, {}, { say: 'the backsplash', nofoot: true });

  // ---------------------------------------------------------------- upper cabinets
  // white fronts without handles; the three that open have a black pull, two of them are lit glass cabinets
  const up = K.G(r);
  const fixedUp = (x0, x1) => K.B(up, x1 - x0 - 0.004, UH, UD, whiteM, (x0 + x1) / 2, UY, BZ + UD / 2);
  fixedUp(-1.05, -0.75); fixedUp(0.33, 0.93); fixedUp(0.93, 1.55); fixedUp(2.05, RX);
  K.B(up, UD, UH, 0.39, whiteM, RX - UD / 2, UY, -1.945);                                 // corner column on the right wall
  K.B(up, 0.006, UH - 0.03, 0.004, K.m('#c9c7c2'), 0.93, UY + 0.015, BZ + UD + 0.002);
  const khood = K.G(r); K.B(khood, 0.62, 0.06, 0.42, applM, 0.63, UY - 0.06, BZ + 0.21);   // slim range hood
  led(khood, 0.5, 0.004, 0.02, 0.63, UY - 0.064, BZ + 0.38); K.merge(khood);
  R.add('k_hood', 'range-hood', khood, {}, { say: 'the range hood', nofoot: true });
  led(up, 3.55, 0.008, 0.025, 0.8, UY - 0.01, BZ + UD - 0.04);                           // LED strip under the cabinets
  K.merge(up);
  const cabinet = (id, x0, x1, glass) => {
    const w = x1 - x0, g = K.G(r, (x0 + x1) / 2, UY, BZ);
    const inM = glass ? blackM : whiteM;
    K.B(g, w, UH, 0.02, glass ? K.m('#2b2723', { r: 0.6 }) : whiteM, 0, 0, 0.01);
    K.B(g, 0.02, UH, UD, inM, -w / 2 + 0.01, 0, UD / 2); K.B(g, 0.02, UH, UD, inM, w / 2 - 0.01, 0, UD / 2);
    K.B(g, w, 0.02, UD, inM, 0, 0, UD / 2); K.B(g, w, 0.02, UD, inM, 0, UH - 0.02, UD / 2);
    for (const y of [0.3, 0.6]) { K.B(g, w - 0.04, 0.015, UD - 0.04, inM, 0, y, UD / 2); if (glass) led(g, w - 0.06, 0.006, 0.015, 0, y - 0.008, 0.06); }
    if (glass) led(g, w - 0.06, 0.006, 0.015, 0, UH - 0.03, 0.06);
    const pivot = K.G(g, -w / 2, 0, UD);
    let leaf;
    if (glass) {
      leaf = K.B(pivot, w - 0.004, UH, 0.008, K.m('#cfd8de', { o: 0.18, r: 0.05 }), w / 2, 0, 0.012);
      K.B(pivot, w - 0.004, 0.025, 0.02, blackM, w / 2, 0, 0.01); K.B(pivot, w - 0.004, 0.025, 0.02, blackM, w / 2, UH - 0.025, 0.01);
      K.B(pivot, 0.025, UH, 0.02, blackM, 0.0125, 0, 0.01); K.B(pivot, 0.025, UH, 0.02, blackM, w - 0.0165, 0, 0.01);
    } else leaf = K.B(pivot, w - 0.004, UH, 0.02, whiteM, w / 2, 0, 0.01);
    K.B(pivot, 0.012, 0.2, 0.014, blackM, w - 0.03, 0.03, 0.027);                         // pull at the bottom corner
    const ob = R.add(id, 'cabinet', g, { open: A.hinge(pivot, 'y', -1.9) }, { say: 'the cabinet', focus: leaf });
    return { g, ob };
  };
  const cab3 = cabinet('k_cabinet3', -0.75, -0.3, true), cab1 = cabinet('k_cabinet1', -0.3, 0.33, false), cab2 = cabinet('k_cabinet2', 1.55, 2.05, true);
  const cupM = K.m('#f4f2ee', { r: 0.35 }), plateM = K.m('#fbfbfb', { r: 0.25 });
  // display cabinet 1: cups, jars of pasta and a plate; display cabinet 2: glasses, a stack of plates and a bowl
  for (let i = 0; i < 3; i++) { K.C(cab3.g, 0.04, 0.035, 0.08, cupM, -0.12 + i * 0.12, 0.315, 0.18, 14); K.C(cab3.g, 0.035, 0.035, 0.13, K.m('#c98a3c', { o: 0.8, r: 0.1 }), -0.12 + i * 0.12, 0.02, 0.18, 14); }
  K.C(cab3.g, 0.11, 0.1, 0.015, plateM, 0, 0.615, 0.18, 20);
  for (let i = 0; i < 4; i++) K.C(cab2.g, 0.035, 0.03, 0.12, glassM, -0.18 + i * 0.12, 0.315, 0.18, 14);
  const plateStack = K.G(cab2.g, 0, 0.02, 0.18); for (let i = 0; i < 5; i++) K.C(plateStack, 0.12, 0.1, 0.012, plateM, 0, i * 0.015, 0, 20);
  K.merge(plateStack);
  K.C(cab2.g, 0.1, 0.06, 0.06, cupM, 0, 0.615, 0.18, 18);
  K.C(cab1.g, 0.05, 0.05, 0.2, K.m('#d9b36b', { r: 0.5 }), 0.18, 0.615, 0.16, 14); K.B(cab1.g, 0.18, 0.24, 0.06, K.m('#c8463a', { r: 0.6 }), -0.12, 0.615, 0.16);
  for (const c of [cab1, cab2, cab3]) K.merge(c.g);
  // bowls on the worktop -> put away in the white cabinet
  const bowls = K.G(r, -0.02, CT, -2.08);
  for (let i = 0; i < 3; i++) K.C(bowls, 0.09, 0.055, 0.06, K.m('#f3c969', { r: 0.4 }), 0, i * 0.035, 0, 20, false);
  R.add('k_bowl', 'bowl', bowls, { take: A.take(bowls, V3(0.015, UY + 0.03, BZ + 0.18), { labels: ['Put the bowls away', 'Take the bowls out'], full: true, needs: () => cab1.ob.st.open, needsMsg: 'closed' }) }, { say: 'the bowls' });

  // ---------------------------------------------------------------- sink under the window, tall black faucet
  const sinkG = K.G(r, 2.2, CT, -1.05);
  const basinM = K.m('#2b2c2e', { r: 0.35, mt: 0.2 });
  K.B(sinkG, 0.36, 0.2, 0.01, basinM, 0, -0.2, -0.325); K.B(sinkG, 0.36, 0.2, 0.01, basinM, 0, -0.2, 0.325);
  K.B(sinkG, 0.01, 0.2, 0.66, basinM, -0.175, -0.2, 0); K.B(sinkG, 0.01, 0.2, 0.66, basinM, 0.175, -0.2, 0);
  K.B(sinkG, 0.36, 0.01, 0.66, basinM, 0, -0.2, 0); K.C(sinkG, 0.032, 0.032, 0.004, steel, 0, -0.19, 0.12, 18);
  K.merge(sinkG);
  K.B(sinkG, 0.34, 0.005, 0.64, K.m('#a7aeb4', { mt: 0.8, r: 0.25, o: 0.0 }), 0, -0.004, 0);   // invisible: a tap on the opening
  R.add('k_sink', 'sink', sinkG, { wash: A.once('Wash your hands', () => {}, { s: 'whoosh', needs: () => R.objects.find(o => o.id === 'k_faucet').st.on, needsMsg: 'no-water' }) }, { say: 'the sink' });
  const fau = K.G(r, 2.4, CT, -1.05);
  K.C(fau, 0.026, 0.03, 0.04, blackM, 0, 0, 0, 16); K.C(fau, 0.016, 0.016, 0.36, blackM, 0, 0.03, 0, 14);
  K.B(fau, 0.22, 0.028, 0.028, blackM, -0.1, 0.37, 0); K.C(fau, 0.014, 0.014, 0.05, blackM, -0.2, 0.33, 0, 12);
  K.B(fau, 0.012, 0.012, 0.09, blackM, 0, 0.26, 0.05).rotation.x = -0.5;
  const streamMat = K.m('#bfe3ff', { o: 0.55, r: 0.05, e: '#9fd2ff', ei: 0.3 });
  const stream = K.C(fau, 0.012, 0.018, 0.53, streamMat, -0.2, -0.2, 0); stream.visible = false; stream.castShadow = false;
  K.merge(fau, [stream]);
  R.add('k_faucet', 'faucet', fau, { on: A.power(v => { stream.visible = v; }, { loop: 'water' }) }, { say: 'the faucet' });
  R.tick((dt, t) => { if (stream.visible) stream.scale.x = stream.scale.z = 1 + Math.sin(t * 30) * 0.15; });
  // horizontal blinds in the window
  const blinds = K.G(r, RX - 0.1, 0, -0.95);   // half raised, clear of the herbs on the sill
  for (let i = 0; i < 15; i++) K.B(blinds, 0.03, 0.006, 1.36, K.m('#d8d6d1', { r: 0.5 }), 0, 1.55 + i * 0.046, 0).rotation.z = 0.5;
  K.B(blinds, 0.05, 0.04, 1.4, K.m('#e9e7e2', { r: 0.5 }), 0, 2.24, 0);
  K.merge(blinds);
  // integrated dishwasher in the right run, its front facing the room
  const dw = K.G(r, RX - 0.31, 0.1, -0.45, -PI / 2);
  K.B(dw, 0.6, 0.8, 0.02, darkSteel, 0, 0, -0.28); K.B(dw, 0.02, 0.8, 0.58, darkSteel, -0.29, 0, 0); K.B(dw, 0.02, 0.8, 0.58, darkSteel, 0.29, 0, 0);
  K.B(dw, 0.6, 0.02, 0.58, darkSteel, 0, 0, 0);
  const rack = K.G(dw, 0, 0.12, 0);
  K.merge(dw); for (let i = 0; i < 5; i++) K.B(rack, 0.52, 0.01, 0.01, steel, 0, 0, -0.2 + i * 0.1); K.merge(rack);
  const dwPlates = K.G(rack, 0, 0.02, 0); for (let i = 0; i < 4; i++) K.C(dwPlates, 0.11, 0.11, 0.012, K.m('#fbfbfb'), -0.15 + i * 0.1, 0.1, 0).rotation.z = PI / 2;
  K.merge(dwPlates); dwPlates.visible = false;
  const dwDoor = K.G(dw, 0, 0, 0.29);
  K.B(dwDoor, 0.6, 0.8, 0.03, K.m('#1c1d20', { r: 0.3, mt: 0.4 }), 0, 0, 0.015);
  K.B(dwDoor, 0.5, 0.022, 0.012, blackM, 0, 0.62, 0.034);
  const dwLed = K.B(dwDoor, 0.04, 0.01, 0.005, K.m('#222', { e: '#33ff88', ei: 0 }), 0.22, 0.74, 0.033);
  R.add('k_dishwasher', 'dishwasher', dw, {
    open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, v ? 'drawer' : 'doorClose'); tw(eng, dwDoor.rotation, { x: v ? 1.45 : 0 }, 600, opts); tw(eng, rack.position, { z: v ? 0.32 : 0 }, 600, opts); } },
    on: A.power((v) => { dwLed.material.emissiveIntensity = v ? 2 : 0; }, { loop: 'washer' }),
  }, { say: 'the dishwasher', focus: dwDoor });

  // ---------------------------------------------------------------- gas cooktop with cast-iron grates
  const st = K.G(r, 0.63, CT, BZ + 0.31);
  K.B(st, 0.76, 0.01, 0.56, glassBlk, 0, 0, 0);
  const BP = [[-0.18, 0.1], [0.18, 0.1], [-0.18, -0.13], [0.18, -0.13]];
  const burnerGroup = K.G(st), capM = K.m('#151517', { r: 0.6 }), ringM = K.m('#3a3b3e', { mt: 0.6, r: 0.4 });
  for (const [bx, bz] of BP) { K.C(burnerGroup, 0.07, 0.075, 0.012, ringM, bx, 0.01, bz, 24); K.C(burnerGroup, 0.045, 0.05, 0.022, capM, bx, 0.01, bz, 20); }
  K.merge(burnerGroup);
  const flameM = K.m('#5b86ff', { e: '#3a6bff', ei: 1.6, o: 0.8 });
  const flames = BP.map(([bx, bz]) => { const f = K.T(st, 0.056, 0.009, flameM, bx, 0.03, bz, PI * 2, PI / 2); f.visible = false; f.castShadow = false; return f; });
  const grates = K.G(st), grateM = K.m('#18191b', { r: 0.7 });
  for (const sx of [-0.18, 0.18]) {
    for (const dx of [-0.13, 0.13]) K.B(grates, 0.014, 0.012, 0.42, grateM, sx + dx, 0.028, -0.015);
    for (const dz of [-0.215, 0.185]) K.B(grates, 0.27, 0.012, 0.014, grateM, sx, 0.028, dz);
    for (const bz of [0.1, -0.13]) { K.B(grates, 0.26, 0.012, 0.012, grateM, sx, 0.028, bz); K.B(grates, 0.012, 0.012, 0.16, grateM, sx, 0.028, bz); }
  }
  for (let i = 0; i < 4; i++) K.C(grates, 0.02, 0.022, 0.022, blackM, -0.27 + i * 0.18, 0.01, 0.245, 16);
  K.merge(grates);
  // the stove's flame is under the frying pan; "Turn up the heat" makes it bigger
  let heat = 1;
  const stoveOn = () => R.objects.find(o => o.id === 'k_stove').st.on;
  R.add('k_burner', 'burner', burnerGroup, { heat: A.power(v => { heat = v ? 1.45 : 1; flames[0].scale.x = flames[0].scale.y = heat; }, { labels: ['Turn up the heat', 'Turn down the heat'], s: 'tick', needs: stoveOn, needsMsg: 'stove-off' }) }, { say: 'the burner' });
  R.add('k_stove', 'stove', st, { on: A.power(v => { flames[0].visible = v; }) }, { say: 'the stove' });
  R.tick((dt, t) => { for (let i = 0; i < 4; i++) if (flames[i].visible) flames[i].scale.z = (1 + Math.sin(t * 23 + i * 2) * 0.25) * (i === 0 ? heat : 1); });
  // frying pan, pot and kettle on the grates
  const pan = K.G(st, -0.18, 0.04, 0.1);
  K.C(pan, 0.12, 0.1, 0.04, K.m('#2d2f33', { r: 0.4, mt: 0.5 }), 0, 0, 0);
  K.B(pan, 0.16, 0.02, 0.03, K.m('#1d1d1f', { r: 0.5 }), -0.2, 0.03, 0.03);
  // a fried egg appears in the pan (the stove must be on)
  const egg = K.G(pan, 0, 0.04, 0);
  K.C(egg, 0.075, 0.08, 0.006, K.m('#fbfaf4', { r: 0.55 }), 0, 0, 0, 22); K.S(egg, 0.027, K.m('#f4ae22', { r: 0.3 }), 0.012, 0.006, 0.008, 1, 0.55, 1);
  egg.visible = false;
  R.add('k_pan', 'frying-pan', pan, { fry: A.once('Fry an egg', (o, eng, opts) => {
    egg.visible = true; egg.rotation.set(0, 0, 0);
    if (eng && !opts?.instant) { egg.scale.setScalar(0.2); eng.tween(egg.scale, { x: 1, y: 1, z: 1 }, 600); }
  }, { s: 'pop', needs: stoveOn, needsMsg: 'stove-off' }) }, { say: 'the frying pan' });
  const pot = K.G(st, 0.18, 0.04, -0.13);
  K.C(pot, 0.11, 0.1, 0.16, K.m('#b7bdc3', { mt: 0.85, r: 0.25 }), 0, 0, 0);
  K.C(pot, 0.115, 0.115, 0.015, K.m('#9aa0a6', { mt: 0.9, r: 0.25 }), 0, 0.16, 0); K.S(pot, 0.02, K.m('#1d1d1f'), 0, 0.19, 0);
  const steamM = K.m('#ffffff', { o: 0.35, r: 1 });
  const steam = K.G(pot, 0, 0.2, 0); for (let i = 0; i < 6; i++) K.S(steam, 0.03, steamM, 0, i * 0.06, 0); steam.visible = false;
  R.add('k_pot', 'pot', pot, { on: A.power(v => { steam.visible = v; flames[3].visible = v; }, { labels: ['Let the soup simmer', 'Turn off the burner'], full: true }) }, { say: 'the pot' });
  const ket = K.G(st, -0.18, 0.04, -0.13, PI);   // spout to the left, away from the pot
  K.S(ket, 0.1, K.m('#d6473a', { r: 0.3 }), 0, 0.09, 0, 1, 0.9, 1); K.C(ket, 0.06, 0.09, 0.04, K.m('#d6473a', { r: 0.3 }), 0, 0, 0);
  K.T(ket, 0.06, 0.01, K.m('#1d1d1f'), 0, 0.2, 0, PI, 0, PI / 2);
  K.C(ket, 0.012, 0.022, 0.11, K.m('#d6473a', { r: 0.3 }), 0.1, 0.06, 0).rotation.z = -0.9;
  const ksteam = K.G(ket, 0.16, 0.13, 0); for (let i = 0; i < 5; i++) K.S(ksteam, 0.025, steamM, i * 0.04, i * 0.05, 0); ksteam.visible = false;
  R.add('k_kettle', 'kettle', ket, { on: A.power(v => { ksteam.visible = v; flames[2].visible = v; }, { labels: ['Boil water in the kettle', 'Take the kettle off the stove'], full: true, loop: 'kettle' }) }, { say: 'the kettle' });
  R.tick((dt, t) => { for (const sg of [steam, ksteam]) if (sg.visible) sg.children.forEach((s, i) => { const k = ((t * 0.6 + i / sg.children.length) % 1); s.position.y = k * 0.35; s.scale.setScalar(0.6 + k * 1.4); s.material.opacity = 0.35 * (1 - k); }); });

  // ---------------------------------------------------------------- on the back worktop
  // a phone on the worktop, plugged into the outlet (shown when plugged in)
  const phone = K.G(r, 1.6, CT, BZ + 0.13);
  K.RB(phone, 0.072, 0.009, 0.148, 0.012, K.m('#1f2023', { r: 0.35, mt: 0.3 }), 0, 0, 0); K.B(phone, 0.064, 0.002, 0.136, K.m('#2c3e57', { r: 0.15, e: '#4a6a99', ei: 0.25 }), 0, 0.009, 0);
  const cordM = K.m('#f2f2f0', { r: 0.6 });
  K.B(phone, 0.006, 0.006, 0.05, cordM, 0.02, 0, -0.095); K.B(phone, 0.006, 0.2, 0.006, cordM, 0.02, 0, -0.112); K.B(phone, 0.018, 0.026, 0.014, cordM, 0.02, 0.2, -0.106);
  K.merge(phone); phone.visible = false;
  R.outlet(1.62, 1.12, BZ + 0.018, 0, { id: 'k_outlet', acts: { plug: A.power(v => { phone.visible = v; }, { labels: ['Plug in your phone', 'Unplug your phone'] }) } });
  // coffee maker (fills the pot when on)
  const cm = K.G(r, -0.85, CT, BZ + 0.18); const cmM = K.m('#26282c', { r: 0.4, mt: 0.2 });
  K.B(cm, 0.24, 0.04, 0.22, cmM, 0, 0, 0); K.B(cm, 0.24, 0.36, 0.08, cmM, 0, 0, -0.07); K.B(cm, 0.24, 0.07, 0.22, cmM, 0, 0.29, 0);
  const cmLed = K.m('#111', { e: '#ff5a3c', ei: 0 }); K.B(cm, 0.025, 0.012, 0.005, cmLed, 0.08, 0.31, 0.11);
  K.C(cm, 0.062, 0.058, 0.14, K.m('#dff4ff', { o: 0.35, r: 0.05 }), 0, 0.04, 0.035); K.B(cm, 0.06, 0.02, 0.02, cmM, 0.0, 0.15, 0.1);
  const cfLvl = K.G(cm, 0, 0.045, 0.035); K.C(cfLvl, 0.054, 0.052, 0.11, K.m('#4a2c1a', { r: 0.2 }), 0, 0, 0); cfLvl.scale.y = 0.08;
  K.merge(cm, [], { vc: true });
  R.add('k_coffee', 'coffee-maker', cm, { on: A.power((v, o, eng, opts) => { cmLed.emissiveIntensity = v ? 1.6 : 0; if (v) tw(eng, cfLvl.scale, { y: 1 }, 6000, opts); }, { loop: 'coffee', labels: ['Make coffee', 'Turn off the coffee maker'], full: true }) }, { say: 'the coffee maker' });
  // toaster
  const ts = K.G(r, -0.42, CT, BZ + 0.24);
  K.RB(ts, 0.28, 0.2, 0.17, 0.04, K.m('#d9dbdd', { mt: 0.6, r: 0.28 }), 0, 0, 0);
  K.B(ts, 0.2, 0.012, 0.03, K.m('#1d1d1f'), 0, 0.2, -0.035); K.B(ts, 0.2, 0.012, 0.03, K.m('#1d1d1f'), 0, 0.2, 0.035);
  const lever = K.B(ts, 0.03, 0.02, 0.04, K.m('#1d1d1f'), 0.15, 0.15, 0);
  const toast = K.G(ts, 0, 0.12, 0); const toastM = K.m('#d9a35c', { r: 0.9 });
  K.B(toast, 0.13, 0.12, 0.018, toastM, 0, 0, -0.035); K.B(toast, 0.13, 0.12, 0.018, toastM, 0, 0, 0.035); toast.visible = false;
  K.merge(ts, [lever], { vc: true });
  R.add('k_toaster', 'toaster', ts, { toast: A.once('Make toast', (o, eng) => {
    toast.visible = true; toast.position.y = 0.04; lever.position.y = 0.06;
    if (eng) setTimeout(() => { sound.one('pop'); toastM.color.set('#b0783a'); eng.tween(toast.position, { y: 0.17 }, 180); eng.tween(lever.position, { y: 0.15 }, 180); }, 2600);
    else { toast.position.y = 0.17; lever.position.y = 0.15; }
  }, { s: 'click' }) }, { say: 'the toaster' });
  // oven mitt beside the cooktop
  const om = K.G(r, 1.2, CT, -2.0, 0.5); const omM = K.m('#d9534f', { map: K.tex.stripes('#d9534f', '#c84a46'), r: 1 });
  K.RB(om, 0.12, 0.03, 0.24, 0.015, omM, 0, 0, 0); K.RB(om, 0.05, 0.03, 0.09, 0.015, omM, 0.075, 0, -0.04); K.B(om, 0.13, 0.032, 0.03, K.m('#f4f4f1', { r: 1 }), 0, 0, 0.11);
  K.merge(om);
  R.add('k_ovenmitt', 'oven-mitt', om, { take: A.take(om, V3(1.6, 1.25, -1.2), { labels: ['Put on the oven mitt', 'Take off the oven mitt'], full: true, hide: true }) }, { say: 'the oven mitt' });
  // utensil crock: spatula, wooden spoon, whisk
  const crock = K.G(r, 1.42, CT, -2.32);
  K.C(crock, 0.06, 0.055, 0.14, K.m('#e8e2d4', { r: 0.4 }), 0, 0, 0);
  const spat = K.G(crock, 0.01, 0.1, 0, 0); K.C(spat, 0.008, 0.008, 0.22, K.m('#3a3a3a'), 0, 0, 0); K.B(spat, 0.07, 0.09, 0.006, K.m('#3a3a3a', { r: 0.5 }), 0, 0.22, 0); spat.rotation.z = 0.15;
  const wsp = K.G(crock, -0.025, 0.1, 0.01); wsp.rotation.z = -0.2; K.C(wsp, 0.008, 0.008, 0.25, K.m('#b07a45'), 0, 0, 0); K.S(wsp, 0.022, K.m('#b07a45'), 0, 0.27, 0, 1, 1.3, 0.45);
  // the spatula flips the fried egg; the wooden spoon stirs the soup in the pot
  R.add('k_spatula', 'spatula', spat, { flip: A.once('Flip the egg', (o, eng) => visit(eng, spat, pan, back => {
    eng.tween(egg.position, { y: 0.12 }, 220, () => { eng.tween(egg.rotation, { y: egg.rotation.y + PI }, 1); eng.tween(egg.position, { y: 0.04 }, 220); });
    wiggle(eng, spat, 'x', 0.3, 2, 110, back);
  }, 0.05), { s: 'whoosh', needs: () => egg.visible, needsMsg: 'no-egg' }) }, { say: 'the spatula' });
  R.add('k_woodspoon', 'wooden-spoon', wsp, { stir: A.once('Stir the soup', (o, eng) => visit(eng, wsp, pot, back => wiggle(eng, wsp, 'z', 0.3, 6, 120, back), 0.08), { s: 'sweep' }) }, { say: 'the wooden spoon' });
  const whisk = K.G(crock, 0.005, 0.1, -0.03); whisk.rotation.x = 0.22; K.C(whisk, 0.01, 0.01, 0.13, K.m('#3a3a3a'), 0, 0, 0);
  for (let i = 0; i < 4; i++) { const lo = K.T(whisk, 0.032, 0.0025, steel, 0, 0.2, 0, PI * 2, 0, (i * PI) / 4); lo.scale.y = 1.5; }
  K.merge(whisk);
  R.add('k_whisk', 'whisk', whisk, { whisk: A.once('Whisk the eggs', (o, eng) => { if (eng) wiggle(eng, whisk, 'z', 0.18, 4, 70); }, { s: 'sweep' }) }, { say: 'the whisk' });
  // cutting board with bread and a knife
  const bd = K.G(r, 1.88, CT, -2.2);
  K.RB(bd, 0.42, 0.025, 0.28, 0.01, K.m('#c79a62', { r: 0.6 }), 0, 0, 0);
  R.add('k_board', 'cutting-board', bd, {}, { say: 'the cutting board' });
  const bread = K.G(bd, -0.06, 0.025, 0);
  K.RB(bread, 0.2, 0.1, 0.12, 0.04, K.m('#cf9450', { r: 0.9 }), 0, 0, 0);
  for (let i = 0; i < 2; i++) K.B(bread, 0.015, 0.1, 0.11, K.m('#f1dfbd', { r: 1 }), 0.12 + i * 0.022, 0, 0);
  R.add('k_bread', 'bread', bread, {}, { say: 'the bread' });
  const knife = K.G(bd, 0.12, 0.03, 0.07, 0.2);
  K.B(knife, 0.16, 0.004, 0.028, steel, 0.04, 0, 0); K.B(knife, 0.09, 0.016, 0.022, K.m('#2a2a2a'), -0.09, 0, 0);
  R.add('k_knife', 'knife', knife, { slice: A.once('Slice the bread', (o, eng) => saw(eng, knife, 'x', 0.035, 3, 110), { s: 'sweep' }) }, { say: 'the knife' });
  // blender in the corner
  const bl = K.G(r, 2.33, CT, -2.27);
  K.RB(bl, 0.16, 0.12, 0.16, 0.03, K.m('#d9dde1', { mt: 0.4, r: 0.3 }), 0, 0, 0);
  K.B(bl, 0.05, 0.03, 0.005, K.m('#3a3a3a'), 0, 0.05, 0.082);
  K.C(bl, 0.065, 0.05, 0.22, K.m('#e8f6ff', { o: 0.3, r: 0.05 }), 0, 0.12, 0);
  const smoothie = K.C(bl, 0.055, 0.046, 0.1, K.m('#f28fb0', { r: 0.6 }), 0, 0.125, 0);
  K.C(bl, 0.068, 0.068, 0.03, K.m('#2a2a2a'), 0, 0.34, 0);
  K.merge(bl, [smoothie], { vc: true });
  const blend = R.add('k_blender', 'blender', bl, { on: A.power(() => {}, { loop: 'blender' }) }, { say: 'the blender' });
  R.tick((dt, t) => { if (blend.st.on) { smoothie.rotation.y += dt * 25; smoothie.scale.y = 1 + Math.sin(t * 40) * 0.08; } else smoothie.scale.y = 1; });

  // ---------------------------------------------------------------- on the right worktop, around the sink
  const rk = K.G(r, 2.24, CT, -1.63, PI / 2);
  K.B(rk, 0.42, 0.02, 0.32, K.m('#d7dde2', { r: 0.4 }), 0, 0, 0);
  const wireM = K.m('#e9edf0', { mt: 0.6, r: 0.3 });
  for (let i = 0; i < 7; i++) K.B(rk, 0.008, 0.12, 0.3, wireM, -0.18 + i * 0.06, 0.02, 0);
  K.B(rk, 0.42, 0.008, 0.008, wireM, 0, 0.14, 0.15); K.B(rk, 0.42, 0.008, 0.008, wireM, 0, 0.14, -0.15);
  for (let i = 0; i < 3; i++) { const pl = K.C(rk, 0.1, 0.1, 0.012, plateM, 0, 0, 0); pl.rotation.z = PI / 2; pl.position.set(-0.12 + i * 0.06, 0.12, -0.02); }
  K.C(rk, 0.035, 0.03, 0.1, K.m('#e1584a', { r: 0.35 }), 0.14, 0.02, 0.06); K.C(rk, 0.035, 0.03, 0.1, K.m('#3b7dd8', { r: 0.35 }), 0.14, 0.02, -0.06);
  K.merge(rk, [], { vc: true });
  R.add('k_dishrack', 'dish-rack', rk, {}, { say: 'the dish rack' });
  const ds = bottle(K, r, 2.36, CT, -0.62, '#4cc36b', 0.2, 0.03, '#ffffff');
  R.add('k_dishsoap', 'dish-soap', ds, { squirt: A.once('Squirt some dish soap', (o, eng) => { if (eng) bob(eng, ds, 0.03, 1); }, { s: 'pump' }) }, { say: 'the dish soap' });
  const sp = K.G(r, 2.12, CT, -0.6, 0.3);
  K.RB(sp, 0.1, 0.03, 0.065, 0.01, K.m('#f5d547', { r: 1 }), 0, 0, 0); K.B(sp, 0.1, 0.012, 0.065, K.m('#3d8b5a', { r: 1 }), 0, 0.03, 0);
  R.add('k_sponge', 'sponge', sp, { scrub: A.once('Scrub the sink', (o, eng) => { if (eng) { const hz = sp.position.z; eng.tween(sp.position, { z: hz - 0.25 }, 250, () => eng.tween(sp.position, { z: hz }, 300)); } }, { s: 'sweep' }) }, { say: 'the sponge' });
  const pt = K.G(r, 2.33, CT, -0.36);
  K.C(pt, 0.07, 0.07, 0.012, K.m('#8a8f96', { mt: 0.7, r: 0.3 }), 0, 0, 0); K.C(pt, 0.01, 0.01, 0.3, K.m('#8a8f96', { mt: 0.7, r: 0.3 }), 0, 0, 0);
  const roll = K.C(pt, 0.058, 0.058, 0.26, K.m('#fbfbf8', { r: 1 }), 0, 0.02, 0);
  R.add('k_papertowels', 'paper-towels', pt, { tear: A.once('Tear off a paper towel', (o, eng) => { if (eng) wiggle(eng, roll, 'y', 0.6, 2, 90); }, { s: 'whoosh' }) }, { say: 'the paper towels' });
  const lb = K.G(r, 2.3, CT, -0.06, -PI / 2);
  K.RB(lb, 0.2, 0.1, 0.13, 0.02, K.m('#f2c14e', { r: 0.5 }), 0, 0, 0); K.RB(lb, 0.08, 0.03, 0.06, 0.01, K.m('#f3e0b5', { r: 0.9 }), -0.03, 0.08, 0); K.RB(lb, 0.05, 0.03, 0.05, 0.01, K.m('#d6473a', { r: 0.6 }), 0.05, 0.08, 0);
  const lbLid = K.G(lb, 0, 0.1, -0.065); K.RB(lbLid, 0.205, 0.03, 0.135, 0.015, K.m('#e0463a', { r: 0.5 }), 0, 0, 0.0675); K.T(lbLid, 0.03, 0.006, K.m('#2a2a2a'), 0, 0.045, 0.0675, PI, 0, 0);
  K.merge(lb, [], { vc: true });
  R.add('k_lunchbox', 'lunchbox', lb, { open: A.hinge(lbLid, 'x', -1.5, { s: 'click', sc: 'click' }) }, { say: 'the lunchbox', focus: lbLid });
  const cj = K.G(r, 2.3, CT, 0.22);
  K.C(cj, 0.07, 0.07, 0.15, K.m('#dff4ff', { o: 0.35, r: 0.05 }), 0, 0, 0);
  for (let i = 0; i < 5; i++) K.C(cj, 0.035, 0.035, 0.012, K.m('#b98142', { r: 0.9 }), (i % 2 ? 0.015 : -0.015), 0.01 + i * 0.022, (i % 3 - 1) * 0.012).rotation.x = 0.4 * (i % 2 ? 1 : -1);
  const cjLid = K.G(cj, 0, 0.15, 0); K.C(cjLid, 0.074, 0.074, 0.02, K.m('#c99a62', { r: 0.6 }), 0, 0, 0); K.S(cjLid, 0.02, K.m('#c99a62', { r: 0.6 }), 0, 0.03, 0);
  K.merge(cj, [], { vc: true });
  R.add('k_cookiejar', 'cookie-jar', cj, { cookie: A.once('Take a cookie', (o, eng) => bob(eng, cjLid, 0.07, 1), { s: 'pop' }) }, { say: 'the cookie jar' });
  // herbs on the windowsill
  const hb = K.G(R.windowSill.g, -0.36, R.windowSill.y, 0.06);
  K.C(hb, 0.055, 0.045, 0.09, K.m('#c86b45', { r: 0.7 }), 0, 0, 0);
  for (let i = 0; i < 7; i++) { const a = (i / 7) * PI * 2; K.S(hb, 0.035, K.m(i % 2 ? '#3f8a3a' : '#56a447', { r: 0.6 }), Math.cos(a) * 0.035, 0.12 + (i % 3) * 0.025, Math.sin(a) * 0.035, 1, 0.7, 1); }
  K.merge(hb);
  R.add('k_herbs', 'herbs', hb, { water: A.once('Water the herbs', (o, eng) => bob(eng, hb, 0.02, 1), { s: 'pour' }) }, { say: 'the herbs' });

  // ---------------------------------------------------------------- family table: oak top on black legs
  const tb = K.G(r, -0.9, 0, 1.0);
  K.RB(tb, 1.5, 0.05, 0.85, 0.02, oakTable, 0, 0.72, 0);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.B(tb, 0.04, 0.72, 0.04, blackM, sx * 0.68, 0, sz * 0.36);
  K.merge(tb);
  R.add('k_table', 'table', tb, {}, { say: 'the table' });
  const TT = 0.77;   // the table top
  const chairM = K.m('#d9d0c3', { r: 0.95 });
  const chair = (x, z, ry) => {
    const g = K.G(r, x, 0, z, ry);
    K.RB(g, 0.44, 0.06, 0.42, 0.03, chairM, 0, 0.44, 0); K.RB(g, 0.44, 0.42, 0.05, 0.03, chairM, 0, 0.5, -0.2);
    for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.B(g, 0.025, 0.44, 0.025, blackM, lx * 0.19, 0, lz * 0.18);
    return K.merge(g);
  };
  const chairs = K.G(r); for (const c of [chair(-1.3, 0.38, 0), chair(-0.5, 0.38, 0), chair(-0.9, 1.62, PI)]) chairs.attach(c);
  R.add('k_chair', 'chair', chairs, { sit: A.once('Sit down at the table', (o, eng) => bob(eng, chairs, -0.015, 1, 160), { s: 'step' }) }, { say: 'the chair' });
  const plates = K.G(tb, 0, TT, 0);
  for (const [px, pz] of [[-0.2, -0.22], [0.35, 0.2]]) { K.C(plates, 0.13, 0.1, 0.018, plateM, px, 0, pz); K.C(plates, 0.09, 0.09, 0.004, K.m('#e9eef2', { r: 0.25 }), px, 0.018, pz); }
  K.merge(plates);
  // loaded, the plates fly into the dishwasher (target in the table's coordinates)
  R.add('k_plate', 'plate', plates, { take: A.take(plates, V3(RX - 0.31 - 0.1 + 0.9, 0.4, -0.45 - 1.0), { labels: ['Load the plates into the dishwasher', 'Put the plates on the table'], full: true, hide: true, needs: () => R.objects.find(o => o.id === 'k_dishwasher').st.open, needsMsg: 'closed', after: v => { dwPlates.visible = v; } }) }, { say: 'the plates', front: V3(0.45, 1.3, 1) });   // pictured from above: from the side two plates are two lines
  const mug = K.G(tb, 0.12, TT, -0.25);
  K.C(mug, 0.045, 0.04, 0.1, K.m('#e1584a', { r: 0.35 }), 0, 0, 0); K.T(mug, 0.03, 0.008, K.m('#e1584a', { r: 0.35 }), 0.05, 0.05, 0, PI * 2, 0, 0);
  K.C(mug, 0.04, 0.04, 0.005, K.m('#4a2c1a', { r: 0.2 }), 0, 0.085, 0);
  R.add('k_mug', 'mug', mug, { sip: A.once('Sip your coffee', (o, eng) => { bob(eng, mug, 0.1, 1, 300); wiggle(eng, mug, 'x', 0.35, 1, 300); }, { s: 'whoosh' }) }, { say: 'the mug' });
  const gl = K.G(tb, -0.45, TT, -0.02);
  K.C(gl, 0.035, 0.03, 0.12, glassM, 0, 0, 0);
  const milkFill = K.C(gl, 0.032, 0.029, 0.08, K.m('#fff7ea', { o: 0.85 }), 0, 0.005, 0);
  // drunk, the glass is empty; pouring needs the milk out of the fridge
  const fillTo = (k, eng, opts, done) => { tw(eng, milkFill.position, { y: 0.005 + 0.04 * k }, 700, opts); tw(eng, milkFill.scale, { y: k }, 700, opts, done); };
  R.add('k_glass', 'glass', gl, { drink: A.power((v, ob, eng, opts) => {
    if (v) fillTo(0.02, eng, opts, () => { milkFill.visible = false; });
    else { milkFill.visible = true; fillTo(1, eng, opts); }
  }, { labels: ['Drink your milk', 'Pour a glass of milk'], s: 'whoosh', needs: o => !o.st.drink || R.objects.find(x => x.id === 'k_milk').st.take, needsMsg: 'no-milk' }) }, { say: 'the glass' });
  const spoon = K.G(tb, -0.02, TT + 0.002, -0.22, 0.1);
  K.B(spoon, 0.012, 0.004, 0.13, steel, 0, 0, 0.03); K.S(spoon, 0.022, steel, 0, 0.004, -0.06, 1, 0.3, 1.4);
  R.add('k_spoon', 'spoon', spoon, { stir: A.once('Stir your coffee', (o, eng) => visit(eng, spoon, mug, back => wiggle(eng, spoon, 'y', 0.6, 4, 110, back), 0.1), { s: 'tick' }) }, { say: 'the spoon' });
  const fork = K.G(tb, -0.38, TT + 0.002, -0.22, -0.1);
  K.B(fork, 0.012, 0.004, 0.12, steel, 0, 0, 0.03); for (let i = 0; i < 4; i++) K.B(fork, 0.004, 0.004, 0.05, steel, -0.012 + i * 0.008, 0, -0.055); K.B(fork, 0.03, 0.004, 0.015, steel, 0, 0, -0.03); K.merge(fork);
  R.add('k_fork', 'fork', fork, {}, { say: 'the fork' });
  // fruit bowl, salt, pepper and a napkin on the table
  const fb = K.G(tb, -0.12, TT, 0.22);
  K.C(fb, 0.15, 0.08, 0.07, K.m('#6d9bc3', { r: 0.4 }), 0, 0, 0);
  K.merge(fb);
  R.add('k_fruitbowl', 'fruit-bowl', fb, {}, { say: 'the fruit bowl' });
  const ap = K.G(fb, -0.05, 0.1, 0.02); K.S(ap, 0.042, K.m('#c8302b', { r: 0.4 }), 0, 0, 0, 1, 0.92, 1); K.C(ap, 0.004, 0.004, 0.025, K.m('#4a3424'), 0, 0.03, 0); K.S(ap, 0.012, K.m('#3f8a3a'), 0.012, 0.05, 0, 1.4, 0.4, 0.8);
  R.add('k_apple', 'apple', ap, { take: A.take(ap, V3(-0.05, 0.45, 0.6), { labels: ['Take an apple', 'Put the apple back'], full: true, hide: true }) }, { say: 'the apple' });
  const orn = K.G(fb, 0.06, 0.1, 0.04); K.S(orn, 0.045, K.m('#f39c12', { r: 0.7 }), 0, 0, 0); K.S(orn, 0.008, K.m('#3f8a3a'), 0, 0.044, 0);
  R.add('k_orange', 'orange', orn, { take: A.take(orn, V3(0.06, 0.45, 0.6), { labels: ['Take an orange', 'Put the orange back'], full: true, hide: true }) }, { say: 'the orange' });
  const ban = K.G(fb, 0.0, 0.13, -0.05); const banM = K.m('#f3d34a', { r: 0.6 });
  K.T(ban, 0.085, 0.02, banM, 0, 0, 0, PI * 0.62, PI / 2, 0); K.T(ban, 0.085, 0.02, banM, 0, 0.03, 0.01, PI * 0.6, PI / 2.2, 0.15);
  K.merge(ban);
  R.add('k_banana', 'banana', ban, { peel: A.once('Peel the banana', (o, eng) => bob(eng, ban, 0.05, 1), { s: 'whoosh' }) }, { say: 'the banana' });
  const shaker = (id, word, x, body, say, label) => {
    const g = K.G(tb, x, TT, 0.3);
    K.C(g, 0.022, 0.024, 0.075, K.m(body, { r: 0.3 }), 0, 0, 0); K.S(g, 0.023, K.m('#c9ced3', { mt: 0.85, r: 0.25 }), 0, 0.075, 0, 1, 0.7, 1);
    R.add(id, word, g, { shake: A.once(label, (o, eng) => { if (eng) wiggle(eng, g, 'z', 0.5, 4, 70); }, { s: 'tick' }) }, { say });
  };
  shaker('k_salt', 'salt', 0.08, '#f7f7f4', 'the salt', 'Add some salt'); shaker('k_pepper', 'pepper', 0.16, '#2b2b2b', 'the pepper', 'Add some pepper');
  const nap = K.G(tb, 0.52, TT + 0.001, -0.31, 0.3); K.B(nap, 0.12, 0.008, 0.12, K.m('#f2c6c2', { r: 1 }), 0, 0, 0); K.B(nap, 0.12, 0.004, 0.06, K.m('#f2c6c2', { r: 1 }), 0, 0.008, -0.03);   // clear of the high chair tray
  R.add('k_napkin', 'napkin', nap, { fold: A.once('Fold the napkin', (o, eng) => { if (eng) eng.tween(nap.scale, { x: 0.5 }, 300, () => setTimeout(() => eng.tween(nap.scale, { x: 1 }, 300), 500)); }, { s: 'whoosh' }) }, { say: 'the napkin' });
  // high chair at the end of the table
  const hc = K.G(r, 0.1, 0, 1.0, -PI / 2); const hcM = K.m('#e8d2b0', { r: 0.6 }), hcW = K.m('#f7f7f4', { r: 0.4 });
  for (const [lx, lz] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) { const lg = K.B(hc, 0.035, 0.66, 0.035, hcM, lx, 0, lz); lg.rotation.set(lz * 0.25, 0, -lx * 0.25); }
  K.B(hc, 0.36, 0.04, 0.34, hcM, 0, 0.62, 0); K.B(hc, 0.36, 0.44, 0.04, hcM, 0, 0.64, -0.17);
  K.B(hc, 0.03, 0.14, 0.3, hcM, -0.17, 0.66, 0); K.B(hc, 0.03, 0.14, 0.3, hcM, 0.17, 0.66, 0); K.B(hc, 0.32, 0.03, 0.03, hcM, 0, 0.25, 0.2);
  K.merge(hc);
  const tray = K.G(hc, 0, 0.8, 0.24); K.RB(tray, 0.48, 0.03, 0.24, 0.02, hcW, 0, 0, 0); K.B(tray, 0.48, 0.035, 0.02, hcW, 0, 0.02, 0.11);
  R.add('k_highchair', 'high-chair', hc, { tray: A.slide(tray, 'z', 0.18, { labels: ['Pull out the tray', 'Push in the tray'] }) }, { say: 'the high chair' });

  // ---------------------------------------------------------------- by the door, the room's lights
  const tc = K.G(r, 1.55, 0, 2.05);
  K.C(tc, 0.17, 0.15, 0.55, K.m('#c7ccd1', { mt: 0.85, r: 0.3 }), 0, 0, 0);
  K.C(tc, 0.172, 0.172, 0.03, blackM, 0, 0, 0); K.B(tc, 0.08, 0.02, 0.05, blackM, 0, 0, 0.18);
  const lid = K.G(tc, 0, 0.56, -0.17); K.C(lid, 0.175, 0.175, 0.03, K.m('#b5bbc1', { mt: 0.85, r: 0.3 }), 0, 0, 0.17);
  R.add('k_trash', 'trash-can', tc, { open: A.hinge(lid, 'x', -1.2, { s: 'click', sc: 'doorClose' }),
    out: A.once('Take out the trash', (o, eng) => bob(eng, tc, 0.05, 1, 200), { s: 'whoosh' }) }, { say: 'the trash can' });
  R.add('k_plant', 'plant', plant(K, r, -2.35, 0, 2.0, 1.4), {}, { say: 'the plant', nofoot: true });
  // a linear pendant over the table and a lit cove around the ceiling
  const pd = K.G(r, -0.9, 2.05, 1.0); K.B(pd, 1.1, 0.04, 0.06, blackM, 0, 0, 0);
  for (const s of [-1, 1]) K.B(pd, 0.005, 0.61, 0.005, blackM, s * 0.45, 0.04, 0);
  led(pd, 1.04, 0.006, 0.04, 0, -0.004, 0); K.merge(pd);
  R.add('k_pendant', 'pendant-light', pd, {}, { say: 'the pendant light', nofoot: true });
  const cove = K.G(r), coveM = K.m('#f4f2ee', { r: 0.9 });
  for (const [w, d, x, z] of [[5.2, 0.3, 0, -2.35], [5.2, 0.3, 0, 2.35], [0.3, 4.4, -2.45, 0], [0.3, 4.4, 2.45, 0]]) K.B(cove, w, 0.1, d, coveM, x, 2.6, z);
  for (const [w, d, x, z] of [[4.6, 0.015, 0, -2.2], [4.6, 0.015, 0, 2.2], [0.015, 4.4, -2.3, 0], [0.015, 4.4, 2.3, 0]]) led(cove, w, 0.008, d, x, 2.595, z);
  K.merge(cove);
  R.cfg.p = 'k';
  R.ceilingLight(0, 0, { i: 12 });
  R.lightSwitch(1.15, 1.15, 2.44);
}

// ================================================================ BATHROOM
// A modern bathroom: large-format terrazzo panels, marble-look porcelain floor, handmade square tiles in the
// walk-in shower, a floating wood vanity with a vessel sink, a backlit mirror cabinet that really reflects the
// room (on high quality), a wall-hung toilet, black fixtures and a freestanding tub. The warm LED washes are
// cheap additive light cards instead of a bloom pass.
function bathroom(K, R) {
  const { THREE } = K, rnd = K.rnd, PI = Math.PI;
  const W = 4, D = 4.4, H = 2.6, BZ = -D / 2, LX = -W / 2, RX = W / 2;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const byId = id => R.objects.find(o => o.id === id);

  // ---------------------------------------------------------------- textures (drawn once, in canvas)
  const blobs = (g, w, h, n, rMin, rMax, c1, c2, aMin, aMax) => {
    for (let i = 0; i < n; i++) {
      const x = rnd() * w, y = rnd() * h, r = rMin + rnd() * (rMax - rMin), c = rnd() > 0.5 ? c1 : c2;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${c},${aMin + rnd() * (aMax - aMin)})`); gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  };
  // terrazzo / speckled concrete: 1 texture = 2.6 m (the wall height), vertical panels 0.65 m wide
  const terrTex = K.canvasTex('m-terrazzo', 1024, 1024, (g, w, h) => {
    g.fillStyle = '#aba79f'; g.fillRect(0, 0, w, h);
    blobs(g, w, h, 240, 40, 170, '236,232,224', '72,68,62', 0.04, 0.08);
    for (let i = 0; i < 26000; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(40,38,35,0.13)' : 'rgba(255,255,255,0.13)'; g.fillRect(rnd() * w, rnd() * h, 0.7, 0.7); }
    const dark = ['#2c2a27', '#45423e', '#5c5852', '#76716a'];
    for (let i = 0; i < 7000; i++) {
      const s = 0.25 + Math.pow(rnd(), 4) * 1.3; g.fillStyle = dark[(rnd() * 4) | 0]; g.globalAlpha = 0.55 + rnd() * 0.4;
      g.beginPath(); g.ellipse(rnd() * w, rnd() * h, s, s * (0.55 + rnd() * 0.45), rnd() * PI, 0, PI * 2); g.fill();
    }
    g.fillStyle = '#d8d4cb'; g.globalAlpha = 0.45; for (let i = 0; i < 1200; i++) { g.beginPath(); g.arc(rnd() * w, rnd() * h, 0.25 + rnd() * 0.6, 0, PI * 2); g.fill(); }
    g.globalAlpha = 1;
    for (let k = 0; k < 4; k++) { const x = (k * w) / 4; g.fillStyle = 'rgba(66,63,58,0.9)'; g.fillRect(x, 0, 1.2, h); g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(x + 1.2, 0, 0.9, h); }
  });
  // grey marble-look porcelain: 1 texture = 2.4 m, tiles 1.2 x 0.6 m
  const marbleTex = K.canvasTex('m-marble', 1024, 1024, (g, w, h) => {
    g.fillStyle = '#8e8c88'; g.fillRect(0, 0, w, h);
    blobs(g, w, h, 220, 50, 200, '214,212,207', '70,68,64', 0.05, 0.1);
    for (let i = 0; i < 22; i++) {
      let x = rnd() * w, y = rnd() * h, a = rnd() * PI * 2; const pts = [[x, y]];
      for (let k = 0; k < 70; k++) { a += (rnd() - 0.5) * 0.22; x += Math.cos(a) * 9; y += Math.sin(a) * 9; pts.push([x, y]); }
      const light = rnd() > 0.35, f = 0.6 + rnd() * 0.8;
      for (const [lw, al] of [[9, 0.03], [2.2, 0.06], [0.7, 0.12]]) {
        g.lineWidth = lw * f; g.strokeStyle = light ? `rgba(242,240,236,${al})` : `rgba(78,76,72,${al})`;
        g.beginPath(); pts.forEach(([px, py], j) => (j ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke();
      }
    }
    for (let i = 0; i < 2; i++) for (let j = 0; j < 4; j++) { g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)'; g.fillRect((i * w) / 2, (j * h) / 4, w / 2, h / 4); }
    g.fillStyle = '#8b8883'; for (let i = 0; i < 2; i++) g.fillRect((i * w) / 2, 0, 1, h); for (let j = 0; j < 4; j++) g.fillRect(0, (j * h) / 4, w, 1);
  });
  // handmade square tiles (10 cm) for the shower: 1 texture = 0.6 m, mapped in metres
  const tileTex = K.canvasTex('m-zellige', 512, 512, (g, w, h) => {
    g.fillStyle = '#e7e2d9'; g.fillRect(0, 0, w, h);
    const n = 6, s = w / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = i * s + 1.5, y = j * s + 1.5, ts = s - 3, k = (rnd() - 0.5) * 24;
      const gr = g.createRadialGradient(x + ts * (0.25 + rnd() * 0.5), y + ts * (0.25 + rnd() * 0.5), 2, x + ts / 2, y + ts / 2, ts * 0.85);
      gr.addColorStop(0, `rgb(${216 + k},${206 + k},${192 + k})`); gr.addColorStop(1, `rgb(${188 + k},${175 + k},${158 + k})`);
      g.fillStyle = gr; g.fillRect(x, y, ts, ts);
      g.strokeStyle = 'rgba(90,78,64,0.2)'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, ts - 1, ts - 1);
    }
  }, [1 / 0.6, 1 / 0.6]);
  // wood veneer, straight grain (sine waves with whole periods so the texture tiles)
  const woodTex = (key, base, dark, light, vertical) => K.canvasTex(key, 512, 512, (g, w, h) => {
    if (vertical) { g.translate(w, 0); g.rotate(PI / 2); }
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const y = rnd() * h, amp = rnd() * 0.9, ph = rnd() * 6, n = 1 + (i % 2);
      g.strokeStyle = rnd() > 0.45 ? dark : light; g.globalAlpha = 0.04 + rnd() * 0.16; g.lineWidth = 0.3 + rnd() * 1.4;
      g.beginPath(); for (let x = 0; x <= w; x += 16) { const yy = y + Math.sin((x / w) * PI * 2 * n + ph) * amp; x ? g.lineTo(x, yy) : g.moveTo(x, yy); } g.stroke();
    }
    g.globalAlpha = 1;
  });
  const linenTex = K.canvasTex('m-linen', 128, 256, (g, w, h) => {
    g.fillStyle = '#e8e2d7'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(120,108,92,0.07)' : 'rgba(255,255,255,0.1)'; g.fillRect(rnd() * w, 0, 0.6 + rnd() * 1.6, h); }
    for (let i = 0; i < 900; i++) { g.fillStyle = 'rgba(110,98,84,0.06)'; g.fillRect(rnd() * w, rnd() * h, 3, 0.6); }
  }, [2, 1]);
  const { glowTex, down, glow, led } = glowKit(K);

  const wallM = K.m('#ffffff', { map: terrTex, r: 0.82 });
  const floorM = K.m('#ffffff', { map: marbleTex, r: 0.26 });
  const ceilM = K.m('#eeebe5', { r: 0.9 });
  const tileM = K.m('#ffffff', { map: tileTex, r: 0.2 });
  const woodM = K.m('#ffffff', { map: woodTex('m-wood-v', '#5d5249', '#3a312a', '#7d6e61'), r: 0.55 });
  const oakM = K.m('#ffffff', { map: woodTex('m-wood-oak', '#b38f69', '#87653f', '#cfae86'), r: 0.6 });
  const black = K.m('#1c1c1e', { r: 0.38, mt: 0.6 }), blackMatte = K.m('#202022', { r: 0.6, mt: 0.2 });
  const white = K.m('#f7f7f5', { r: 0.12 }), ceramic = K.m('#f4f4f2', { r: 0.2 });
  const stoneM = K.m('#d6d0c6', { r: 0.45 }), stoneDark = K.m('#8d877e', { r: 0.55 });
  const towelM = K.m('#ffffff', { map: K.tex.noise('#cbbca7', [3, 6], 0.07), r: 1 });

  // ---------------------------------------------------------------- lights and room shell
  const { hemi, sun } = R.lights('day', [-7, 4.6, -1.6]);
  hemi.intensity = 0.42; sun.intensity = 3.4; sun.color.set('#fff1dc');
  R.envIntensity = 0.26;
  R.ambient = ['drip'];
  const WIN = { z0: -1.95, z1: -0.55, lo: 0.78, hi: 2.36 };
  const NICHE = { x0: -1.78, x1: -1.42, lo: 0.98, hi: 1.52 };
  R.shell({ w: W, d: D, h: H, yaw: 0, door: 1.2, floor: floorM, wall: wallM, ceil: ceilM, base: '#55524d',
    openings: [{ side: 'left', a: WIN.z0, b: WIN.z1, lo: WIN.lo, hi: WIN.hi }, { side: 'back', a: NICHE.x0, b: NICHE.x1, lo: NICHE.lo, hi: NICHE.hi }] });
  floorM.map.repeat.set(W / 2.4, D / 2.4);
  // walls and ceiling block the sun, so daylight only comes in through the window
  R.shellG.traverse(m => { if (m.isMesh && (m.material === wallM || m.material === ceilM)) m.castShadow = true; });
  // wood door with a black knob, dark frame
  const doorM = K.m('#ffffff', { map: woodTex('m-wood-d', '#8a6b52', '#5e4532', '#a5866a', true), r: 0.55 });
  R.doorLeaf.traverse(m => {
    if (!m.isMesh) return;
    if (m.material.metalness > 0.5) { m.material = black; return; }
    m.geometry.computeBoundingBox(); const bb = m.geometry.boundingBox;
    if (bb.max.z - bb.min.z < 0.02) m.visible = false; else m.material = doorM;   // flat modern leaf: no raised panels
  });
  K.m('#ece7dd', { r: 0.5 }).color.set('#3b3632');
  R.start = { pos: [0.4, 1.6, 1.75], from: [1.2, 1.6, D / 2 + 1.3], yaw: 0.12 };
  // the shell's default label spots fall behind the shower tiles and the bin here: free wall and baseboard instead
  byId('ba_wall').labelAt.set(1.55, 2.15, BZ + 0.03); byId('ba_baseboard').labelAt.set(0.85, 0.16, BZ + 0.06);
  const r = R.root;
  // the shower is tiled; the tiles stand a little off the wall so they also cover the baseboard
  const TB = BZ + 0.032, TL = LX + 0.032;

  // ---------------------------------------------------------------- window with blinds (left wall, inside the shower)
  const win = K.G(r, LX, 0, 0);
  const wc = (WIN.z0 + WIN.z1) / 2, ww = WIN.z1 - WIN.z0, wh = WIN.hi - WIN.lo;
  K.B(win, 0.05, 0.035, ww, black, -0.06, WIN.hi - 0.035, wc); K.B(win, 0.05, 0.035, ww, black, -0.06, WIN.lo, wc);
  K.B(win, 0.05, wh, 0.035, black, -0.06, WIN.lo, WIN.z0 + 0.0175); K.B(win, 0.05, wh, 0.035, black, -0.06, WIN.lo, WIN.z1 - 0.0175); K.B(win, 0.04, wh, 0.025, black, -0.06, WIN.lo, wc);
  const glass = K.P(win, ww, wh, K.m('#d7e8f2', { o: 0.1, r: 0.05 }), -0.07, WIN.lo + wh / 2, wc, PI / 2); glass.castShadow = false;
  const viewTex = K.canvasTex('m-view', 512, 320, (g, w, h) => {
    const sk = g.createLinearGradient(0, 0, 0, h); sk.addColorStop(0, '#cfe0ea'); sk.addColorStop(1, '#eef3f2'); g.fillStyle = sk; g.fillRect(0, 0, w, h);
    g.fillStyle = '#d9d2c6'; g.fillRect(w * 0.08, h * 0.08, w * 0.5, h * 0.92); g.fillStyle = '#cfc7ba'; g.fillRect(w * 0.6, h * 0.22, w * 0.36, h * 0.78);
    g.fillStyle = '#9aa3a6'; for (let i = 0; i < 6; i++) for (let j = 0; j < 9; j++) g.fillRect(w * 0.11 + i * w * 0.078, h * 0.12 + j * h * 0.095, w * 0.05, h * 0.06);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 7; j++) g.fillRect(w * 0.63 + i * w * 0.083, h * 0.27 + j * h * 0.1, w * 0.05, h * 0.06);
    for (let k = 0; k < 90; k++) { const x = rnd() * w, y = h * (0.55 + rnd() * 0.5), rr = 8 + rnd() * 26; g.fillStyle = `rgba(${95 + rnd() * 30},${118 + rnd() * 30},${88 + rnd() * 20},0.22)`; g.beginPath(); g.arc(x, y, rr, 0, PI * 2); g.fill(); }
  });
  const view = K.P(win, ww * 3.2, wh * 2.4, K.m('#ffffff', { basic: true, map: viewTex }), -2.6, WIN.lo + wh / 2 + 0.2, wc, PI / 2); view.receiveShadow = false;
  K.merge(win, [glass]);
  R.add('ba_window', 'window', win, {}, { say: 'the window', focus: glass });
  const sill = K.G(r); K.B(sill, 0.15, 0.03, ww + 0.05, stoneM, LX + 0.015, WIN.lo - 0.03, wc);
  R.add('ba_sill', 'windowsill', sill, {}, { say: 'the windowsill' });
  // venetian blinds: they roll up from the top when opened
  const bl = K.G(r, TL + 0.045, WIN.hi - 0.03, wc), slatM = K.m('#dcd8d0', { r: 0.6 });
  K.B(bl, 0.06, 0.04, ww - 0.04, slatM, 0, -0.04, 0);
  const slats = K.G(bl, 0, -0.045, 0), drop = wh - 0.08;
  for (let y = -0.03; y > -drop + 0.02; y -= 0.042) { const s = K.B(slats, 0.05, 0.004, ww - 0.06, slatM, 0, y, 0); s.rotation.z = 0.55; }
  K.B(slats, 0.05, 0.02, ww - 0.04, slatM, 0, -drop, 0);
  for (const cz of [-0.4, 0.4]) { const cd = K.C(slats, 0.0015, 0.0015, drop, K.m('#c9c4ba'), 0, -drop, cz * ww * 0.8, 4); cd.castShadow = false; }
  K.merge(slats); K.merge(bl);
  R.add('ba_blinds', 'blinds', bl, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); tw(eng, slats.scale, { y: v ? 0.12 : 1 }, 800, opts); } } }, { say: 'the blinds' });

  // ---------------------------------------------------------------- walk-in shower: tiles, glass, rain head, niche, caddy, curtain
  const gx = -0.85, gz0 = TB, gz1 = -0.45, gh = 2.02;
  const rect = (x0, y0, x1, y1, holes = []) => {
    const s = new THREE.Shape(); s.moveTo(x0, y0); s.lineTo(x1, y0); s.lineTo(x1, y1); s.lineTo(x0, y1); s.closePath();
    for (const [a, b, c, d] of holes) { const p = new THREE.Path(); p.moveTo(a, b); p.lineTo(a, d); p.lineTo(c, d); p.lineTo(c, b); p.closePath(); s.holes.push(p); }
    return new THREE.ShapeGeometry(s);
  };
  // the shower's review picture shows the whole tiled corner (glass, rain head, niche), not just thin black profiles
  const corner = K.G(r);
  const tiles = K.G(corner);
  const tBack = new THREE.Mesh(rect(TL, 0, gx + 0.012, H, [[NICHE.x0, NICHE.lo, NICHE.x1, NICHE.hi]]), tileM); tBack.position.z = TB;
  const tLeft = new THREE.Mesh(rect(-gz1, 0, -TB, H, [[-WIN.z1, WIN.lo, -WIN.z0, WIN.hi]]), tileM); tLeft.position.x = TL; tLeft.rotation.y = PI / 2;   // u = -z
  for (const m of [tBack, tLeft]) { m.receiveShadow = K.shadows; tiles.add(m); }
  // the tile edges around the window (the sill covers the bottom one) and two black edge trims
  K.Bs(tiles, 0.032, 0.012, ww, tileM, LX + 0.016, WIN.hi, wc);
  K.Bs(tiles, 0.032, wh, 0.012, tileM, LX + 0.016, WIN.lo, WIN.z0 - 0.006); K.Bs(tiles, 0.032, wh, 0.012, tileM, LX + 0.016, WIN.lo, WIN.z1 + 0.006);
  K.B(tiles, 0.012, H, 0.036, black, gx + 0.012, 0, BZ + 0.018); K.B(tiles, 0.036, H, 0.012, black, LX + 0.018, 0, gz1);
  K.merge(tiles);
  R.add('ba_tiles', 'tile', tiles, {}, { say: 'the tiles' });
  // glass panel with black profiles (the glass itself lets taps through to what is behind it)
  const sh = K.G(corner);
  // the glass shower door: the glass lets taps through to what is behind it, so it is tapped on its handle or its wall profile
  const shd = K.G(corner);
  const glassM = K.m('#e3eeec', { o: 0.13, r: 0.03 });
  const pane = K.B(shd, 0.01, gh, gz1 - gz0, glassM, gx, 0.02, (gz0 + gz1) / 2);
  const edgeM = K.m('#a9c4bf', { o: 0.55, r: 0.1 });
  const e1 = K.B(shd, 0.012, gh, 0.012, edgeM, gx, 0.02, gz1), e2 = K.B(shd, 0.012, 0.012, gz1 - gz0, edgeM, gx, 0.02, (gz0 + gz1) / 2);
  for (const m of [pane, e1, e2]) { m.castShadow = false; m.raycast = () => {}; }
  K.B(sh, 0.03, 0.035, gz1 - gz0 + 0.02, black, gx, gh + 0.02, (gz0 + gz1) / 2);       // top rail
  K.B(shd, 0.035, gh + 0.05, 0.025, black, gx, 0, gz0 + 0.0125);                       // wall profile
  const dh = K.G(shd, gx, 0, gz1 - 0.14);                                                // long pull handle, both sides of the glass
  for (const sx of [1, -1]) { K.B(dh, 0.016, 0.42, 0.016, black, sx * 0.05, 0.86, 0); K.B(dh, 0.045, 0.014, 0.014, black, sx * 0.025, 0.93, 0); K.B(dh, 0.045, 0.014, 0.014, black, sx * 0.025, 1.21, 0); }
  K.merge(dh);
  K.merge(shd, [pane, e1, e2]);
  K.B(sh, gx - TL, 0.02, 0.02, black, (gx + TL) / 2, gh + 0.01, gz1 - 0.06);           // stabiliser bar to the side wall
  // round mixer valve on the tiles
  const valve = K.G(sh, -1.08, 1.08, TB);
  const vd = K.C(valve, 0.065, 0.065, 0.012, black, 0, 0, 0, 32); vd.rotation.x = PI / 2; vd.position.z = 0.006;
  const vk = K.C(valve, 0.022, 0.026, 0.045, black, 0, 0, 0, 20); vk.rotation.x = PI / 2; vk.position.z = 0.035;
  K.B(valve, 0.012, 0.05, 0.012, black, 0, 0, 0.055);
  K.merge(valve);
  K.merge(sh);
  // rain shower head on an arm from the back wall
  const head = K.G(sh, -1.4, 0, 0);
  K.B(head, 0.02, 0.02, 0.36, black, 0, 2.3, TB + 0.18); K.B(head, 0.02, 0.06, 0.02, black, 0, 2.25, TB + 0.35);
  K.RB(head, 0.28, 0.012, 0.28, 0.006, black, 0, 2.24, TB + 0.35);
  K.merge(head);
  const drops = K.G(sh, -1.4, 0, TB + 0.35); const dropM = K.m('#dff3ff', { o: 0.5, r: 0.05 });
  for (let i = 0; i < 40; i++) { const dd = K.C(drops, 0.0025, 0.0025, 0.1, dropM, (rnd() - 0.5) * 0.24, rnd() * 2.0 + 0.1, (rnd() - 0.5) * 0.24, 4); dd.castShadow = false; }
  drops.visible = false;
  // linear drain along the back of the shower floor
  const drain = K.G(sh, (TL + gx) / 2, 0, TB + 0.08);
  K.B(drain, gx - TL - 0.16, 0.006, 0.07, black, 0, 0, 0); K.B(drain, gx - TL - 0.2, 0.0065, 0.024, K.m('#0c0c0d', { r: 0.7 }), 0, 0, 0);
  K.merge(drain);
  R.add('ba_drain', 'drain', drain, {}, { say: 'the drain', front: V3(0.1, 1, 0.5) });
  R.add('ba_showerhead', 'showerhead', head, {}, { say: 'the showerhead' });
  R.add('ba_shower', 'shower', sh, { on: A.power(v => { drops.visible = v; }, { loop: 'shower' }) }, { say: 'the shower', focus: valve, whole: corner });
  R.add('ba_showerdoor', 'shower-door', shd, {}, { say: 'the shower door', focus: dh });
  R.tick(dt => { if (drops.visible) for (const dd of drops.children) { dd.position.y -= dt * 4.5; if (dd.position.y < 0.02) dd.position.y = 2.15; } });
  // recessed niche with a warm LED strip: shampoo above, conditioner below
  const ni = K.G(corner), nw = NICHE.x1 - NICHE.x0, nh = NICHE.hi - NICHE.lo, nx = (NICHE.x0 + NICHE.x1) / 2, nd = 0.11, nde = nd + TB - BZ;
  const nicheM = K.m('#e2dbcf', { r: 0.5 });
  K.Bs(ni, nw, nh, 0.01, nicheM, nx, NICHE.lo, BZ - nd);
  K.Bs(ni, nw, 0.01, nde, nicheM, nx, NICHE.lo - 0.005, (BZ - nd + TB) / 2); K.Bs(ni, nw, 0.01, nde, nicheM, nx, NICHE.hi - 0.005, (BZ - nd + TB) / 2);
  K.Bs(ni, 0.01, nh, nde, nicheM, NICHE.x0, NICHE.lo, (BZ - nd + TB) / 2); K.Bs(ni, 0.01, nh, nde, nicheM, NICHE.x1, NICHE.lo, (BZ - nd + TB) / 2);
  K.Bs(ni, nw, 0.012, nd, nicheM, nx, NICHE.lo + nh * 0.5, BZ - nd / 2);
  K.merge(ni);
  led(ni, nw - 0.02, 0.006, 0.01, nx, NICHE.hi - 0.016, BZ - 0.02);
  glow(r, nw - 0.01, nh - 0.01, glowTex('niche', down(2.6, 0.08)), '#ffb766', 0.75, nx, NICHE.lo + nh / 2, BZ - nd + 0.006);
  const sp = bottle(K, ni, nx - 0.05, NICHE.lo + nh * 0.5 + 0.012, BZ - 0.055, '#2b2b2d', 0.2, 0.032, '#1c1c1e'); K.merge(sp, [], { vc: true, rm: true }); R.add('ba_shampoo', 'shampoo', sp, {}, { say: 'the shampoo' });
  const cn = bottle(K, ni, nx + 0.06, NICHE.lo + 0.005, BZ - 0.055, '#e9e4da', 0.19, 0.03, '#1c1c1e'); K.merge(cn, [], { vc: true, rm: true }); R.add('ba_conditioner', 'conditioner', cn, {}, { say: 'the conditioner' });
  R.add('ba_niche', 'shower-niche', ni, {}, { say: 'the shower niche' });
  // black wire shower caddy on the tiles: body wash inside, loofah hanging from it
  const cad = K.G(corner, -1.13, 1.42, TB);
  K.B(cad, 0.28, 0.01, 0.11, black, 0, 0, 0.055); K.B(cad, 0.28, 0.05, 0.008, black, 0, 0, 0.106);
  K.B(cad, 0.008, 0.05, 0.11, black, -0.136, 0, 0.055); K.B(cad, 0.008, 0.05, 0.11, black, 0.136, 0, 0.055);
  K.B(cad, 0.03, 0.06, 0.008, black, -0.1, 0.02, 0.004); K.B(cad, 0.03, 0.06, 0.008, black, 0.1, 0.02, 0.004);
  K.merge(cad);
  R.add('ba_caddy', 'shower-caddy', cad, {}, { say: 'the shower caddy' });
  const bw = bottle(K, cad, -0.06, 0.01, 0.055, '#8a5a32', 0.2, 0.032, '#1c1c1e'); K.merge(bw, [], { vc: true, rm: true }); R.add('ba_bodywash', 'body-wash', bw, {}, { say: 'the body wash' });
  const lf = K.G(cad, 0.1, -0.005, 0.1);
  K.C(lf, 0.002, 0.002, 0.07, K.m('#3a3a3a'), 0, -0.07, 0);
  const puffM = K.m('#d8c9b2', { r: 1 }); for (let i = 0; i < 6; i++) K.S(lf, 0.042, puffM, Math.cos(i) * 0.024, -0.12 + Math.sin(i * 2) * 0.02, Math.sin(i) * 0.024, 1, 0.8, 1, 10);
  K.merge(lf);
  R.add('ba_loofah', 'loofah', lf, { scrub: A.once('Scrub with the loofah', (o, eng) => { if (eng) wiggle(eng, lf, 'z', 0.4, 6, 90); }, { s: 'sweep' }) }, { say: 'the loofah' });
  // linen shower curtain on a ceiling track across the shower opening; it gathers at the wall when open
  const CZ = gz1 + 0.03, CW = gx - TL - 0.05;
  const curt = K.G(r, TL + 0.02, 0, CZ);
  K.B(curt, gx - TL + 0.02, 0.025, 0.035, black, (gx - TL) / 2 - 0.02, H - 0.025, 0);
  const ctM = K.m('#ffffff', { map: linenTex, r: 1, side: true });
  const pleats = K.G(curt), np = 10, pw = CW / np;
  for (let i = 0; i < np; i++) { const pl = K.B(pleats, pw * 1.05, H - 0.1, 0.01, ctM, i * pw + pw / 2, 0.04, 0); pl.rotation.y = i % 2 ? 0.3 : -0.3; }
  K.merge(pleats);
  R.add('ba_curtain', 'shower-curtain', curt, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); tw(eng, pleats.scale, { x: v ? 0.16 : 1 }, 650, opts); } } }, { say: 'the shower curtain', focus: pleats });

  // ---------------------------------------------------------------- floating vanity (back wall), vessel sink, wall faucet
  const VX = 0.45, VW = 1.5, VD = 0.5, VY = 0.42, VH = 0.42, TOP = VY + VH + 0.045;
  const va = K.G(r, VX, 0, BZ + VD / 2);
  const carcM = K.m('#3b332d', { r: 0.7 }), grooveM = K.m('#231e1a', { r: 0.8 }), drawerIn = K.m('#d8cfc2', { r: 0.7 });
  K.B(va, VW, VH, VD - 0.02, carcM, 0, VY, -0.01);
  for (const cx of [-0.375, 0.375]) K.Bs(va, 0.744, 0.2, 0.02, woodM, cx, VY + 0.002, VD / 2 - 0.01);
  K.Bs(va, VW + 0.02, 0.045, VD + 0.02, woodM, 0, VY + VH, 0);
  K.merge(va);
  // two top drawers (push to open): spare toilet paper in one, a cleaner in the other
  const drawers = [];
  for (const cx of [-0.375, 0.375]) {
    const dg = K.G(va, cx, VY + 0.207, 0);
    K.Bs(dg, 0.744, 0.2, 0.02, woodM, 0, 0, VD / 2 - 0.01); K.Bs(dg, 0.744, 0.006, 0.021, grooveM, 0, 0.196, VD / 2 - 0.01);
    K.B(dg, 0.68, 0.012, 0.42, drawerIn, 0, 0.03, 0.02); K.B(dg, 0.012, 0.14, 0.42, drawerIn, -0.34, 0.03, 0.02); K.B(dg, 0.012, 0.14, 0.42, drawerIn, 0.34, 0.03, 0.02); K.B(dg, 0.68, 0.14, 0.012, drawerIn, 0, 0.03, -0.19);
    if (cx < 0) for (let i = 0; i < 3; i++) { const rl = K.C(dg, 0.055, 0.055, 0.1, K.m('#ffffff', { r: 1 }), -0.2 + i * 0.13, 0.042, 0.05); rl.castShadow = false; }
    else K.merge(bottle(K, dg, 0.1, 0.012, 0.02, '#e8c547', 0.16, 0.04, '#1c1c1e'), [], { vc: true, rm: true });
    K.merge(dg); drawers.push(dg);
  }
  // under-vanity LED: strip, wash on the wall below and on the floor
  led(r, VW - 0.06, 0.008, 0.012, VX, VY - 0.008, BZ + 0.06);
  glow(r, VW + 0.1, VY, glowTex('under', down(3.2, 0.06)), '#ffb35c', 1.15, VX, VY / 2, BZ + 0.004);
  glow(r, VW + 0.2, 0.9, glowTex('floor', down(3.6, 0.12)), '#ffb35c', 0.75, VX, 0.003, BZ + 0.45, -PI / 2);
  const underL = new THREE.PointLight('#ffbf7a', 0.8, 1.4, 2); underL.position.set(VX, 0.3, BZ + 0.25); r.add(underL);
  // vessel sink: a real open basin built from slabs
  const sk = K.G(va, -0.15, TOP, 0.02);
  const sw = 0.52, sd = 0.36, shh = 0.13, t = 0.016;
  K.RB(sk, sw, t, sd, 0.008, ceramic, 0, 0, 0);
  K.RB(sk, sw, shh, t, 0.007, ceramic, 0, 0, sd / 2 - t / 2); K.RB(sk, sw, shh, t, 0.007, ceramic, 0, 0, -sd / 2 + t / 2);
  K.RB(sk, t, shh, sd, 0.007, ceramic, sw / 2 - t / 2, 0, 0); K.RB(sk, t, shh, sd, 0.007, ceramic, -sw / 2 + t / 2, 0, 0);
  K.C(sk, 0.022, 0.022, 0.004, black, 0.12, t, -0.02, 24);
  K.merge(sk);
  R.add('ba_sink', 'sink', sk, {}, { say: 'the sink' });
  R.add('ba_vanity', 'vanity', va, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'drawer'); for (const dg of drawers) tw(eng, dg.position, { z: v ? 0.32 : 0 }, 500, opts); } } }, { say: 'the vanity' });
  const fau = K.G(r, VX - 0.15, 1.13, BZ);
  K.B(fau, 0.028, 0.016, 0.2, black, 0, -0.008, 0.1);
  const rose = K.C(fau, 0.03, 0.03, 0.012, black, 0, 0, 0, 24); rose.rotation.x = PI / 2; rose.position.set(0, 0, 0.006);
  const lev = K.G(fau, 0.13, 0, 0); const lr = K.C(lev, 0.028, 0.028, 0.012, black, 0, 0, 0, 24); lr.rotation.x = PI / 2; lr.position.z = 0.006; K.B(lev, 0.012, 0.012, 0.08, black, 0, -0.006, 0.05);
  K.merge(lev); K.merge(fau);
  const stream = K.C(fau, 0.005, 0.007, 0.22, K.m('#cfe9ff', { o: 0.55, e: '#a9d6ff', ei: 0.3 }), 0, -0.228, 0.185, 10); stream.visible = false; stream.castShadow = false;
  R.add('ba_faucet', 'faucet', fau, { on: A.power(v => { stream.visible = v; }, { loop: 'water' }) }, { say: 'the faucet' });

  // ---------------------------------------------------------------- backlit medicine cabinet: the mirror door lifts up
  const MW = 1.2, MH = 0.66, MD = 0.14, MB = 1.3;
  const mc = K.G(r, VX, MB, BZ);
  const bodyM = K.m('#2a2826', { r: 0.6 }), inM = K.m('#ebe7e0', { r: 0.5 }), shelfM = K.m('#dfe9e6', { o: 0.4, r: 0.05 });
  K.B(mc, MW - 0.03, MH - 0.03, 0.01, inM, 0, 0.015, 0.008);
  K.B(mc, 0.018, MH, MD, bodyM, -MW / 2 + 0.009, 0, MD / 2); K.B(mc, 0.018, MH, MD, bodyM, MW / 2 - 0.009, 0, MD / 2);
  K.B(mc, MW, 0.018, MD, bodyM, 0, 0, MD / 2); K.B(mc, MW, 0.018, MD, bodyM, 0, MH - 0.018, MD / 2);
  for (const y of [0.22, 0.44]) K.B(mc, MW - 0.04, 0.008, MD - 0.03, shelfM, 0, y, MD / 2 - 0.01);
  K.merge(mc);
  // bottom: nail clippers, tweezers · middle: dental floss, razor · top: Band-Aids, medicine
  const S0 = 0.018, S1 = 0.228, S2 = 0.448, IZ = 0.07;
  const clip = K.G(mc, -0.28, S0, IZ, 0.3); K.B(clip, 0.09, 0.012, 0.024, K.m('#adb5bd', { mt: 0.9, r: 0.25 }), 0, 0, 0); K.B(clip, 0.05, 0.006, 0.014, K.m('#868e96', { mt: 0.9, r: 0.25 }), 0.005, 0.012, 0); K.merge(clip, [], { vc: true, rm: true });
  const twz = K.G(mc, 0.18, S0, IZ, -0.2); K.B(twz, 0.11, 0.008, 0.012, K.m('#c9a227', { mt: 0.7, r: 0.3 }), 0, 0, -0.008).rotation.y = 0.08; K.B(twz, 0.11, 0.008, 0.012, K.m('#c9a227', { mt: 0.7, r: 0.3 }), 0, 0, 0.008).rotation.y = -0.08; K.merge(twz);
  const flossG = K.G(mc, -0.3, S1, IZ); K.RB(flossG, 0.06, 0.03, 0.06, 0.01, K.m('#ffffff', { r: 0.3 }), 0, 0, 0); K.C(flossG, 0.012, 0.012, 0.004, K.m('#6cc5b8'), 0, 0.03, 0); K.merge(flossG, [], { vc: true, rm: true });
  const razor = K.G(mc, 0.26, S1, IZ); K.B(razor, 0.02, 0.12, 0.02, K.m('#2a2a2c', { r: 0.4 }), 0, 0, 0); K.B(razor, 0.05, 0.02, 0.02, K.m('#d9dde1', { mt: 0.7 }), 0, 0.12, 0); K.merge(razor, [], { vc: true, rm: true });
  const bandaids = K.G(mc, -0.22, S2, IZ); K.B(bandaids, 0.12, 0.07, 0.05, K.m('#f08c00', { r: 0.6 }), 0, 0, 0); K.B(bandaids, 0.06, 0.03, 0.002, K.m('#ffffff'), 0, 0.02, 0.026); K.merge(bandaids, [], { vc: true, rm: true });
  const med = K.G(mc, 0.28, S2, IZ); K.C(med, 0.03, 0.03, 0.09, K.m('#e8590c', { o: 0.85, r: 0.2 }), 0, 0, 0); K.C(med, 0.032, 0.032, 0.025, K.m('#ffffff', { r: 0.4 }), 0, 0.09, 0); K.merge(med, [], { vc: true, rm: true });
  // the door: hinged along its top edge, a mirror with an LED frame on the front
  const mcDoor = K.G(mc, 0, MH, MD + 0.002);
  K.B(mcDoor, MW, MH, 0.018, bodyM, 0, -MH, 0.009);
  const hiQ = !K.low && R.env.quality === 'high' && !R.env.thumbs && THREE.Reflector;
  let mirror;
  if (hiQ) {
    // a real reflection (one more render of the room per frame): only on high quality
    mirror = new THREE.Reflector(new THREE.PlaneGeometry(MW - 0.004, MH - 0.004), { textureWidth: 1024, textureHeight: 564, color: 0xb9bcbc, clipBias: 0.003 });
    const orig = mirror.onBeforeRender.bind(mirror);
    mirror.onBeforeRender = (rr, s, c) => { if (s.overrideMaterial) return; orig(rr, s, c); };   // not again for the ambient-occlusion pass
    const kd = K.dispose; K.dispose = () => { kd(); mirror.dispose(); };
  } else {
    // no live reflection here (lower qualities, review pictures): a painted mirror, pale glass with two soft streaks
    const mirTex = K.canvasTex('m-mirror', 256, 144, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#dfe3e3'); gr.addColorStop(1, '#a9afb0'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(255,255,255,0.35)'; for (const [x0, ww] of [[0.18, 0.16], [0.42, 0.06]]) { g.beginPath(); g.moveTo(w * x0, h); g.lineTo(w * (x0 + ww), h); g.lineTo(w * (x0 + ww + 0.3), 0); g.lineTo(w * (x0 + 0.3), 0); g.closePath(); g.fill(); }
    });
    mirror = new THREE.Mesh(new THREE.PlaneGeometry(MW - 0.004, MH - 0.004), K.m('#ffffff', { map: mirTex, r: 0.15 }));
  }
  mirror.position.set(0, -MH / 2, 0.0185); mcDoor.add(mirror); mirror.userData.keep = true;
  const fr = 0.05, lw = 0.007, ledM = K.m('#ffd7a0', { basic: true, tm: false });
  for (const [w2, h2, x2, y2] of [[MW - 2 * fr, lw, 0, MH / 2 - fr], [MW - 2 * fr, lw, 0, -MH / 2 + fr], [lw, MH - 2 * fr, MW / 2 - fr, 0], [lw, MH - 2 * fr, -MW / 2 + fr, 0]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w2, h2), ledM); m.position.set(x2, -MH / 2 + y2, 0.0195); m.raycast = () => {}; mcDoor.add(m);
  }
  K.merge(mcDoor);   // the four LED lines become one mesh (the mirror is kept)
  const haloW = MW + 0.7, haloH = MH + 0.6;
  glow(r, haloW, haloH, glowTex('halo', (u, v) => { const dx = Math.max(Math.abs(u - 0.5) * haloW - MW / 2, 0), dy = Math.max(Math.abs(v - 0.5) * haloH - MH / 2, 0); return Math.exp(-Math.hypot(dx, dy) / 0.085); }), '#ffb867', 1.0, VX, MB + MH / 2, BZ + 0.004);
  const mirL = new THREE.PointLight('#ffd2a1', 1.4, 2.6, 2); mirL.position.set(VX, 1.55, BZ + 0.35); r.add(mirL);
  R.add('ba_cabinet', 'medicine-cabinet', mc, { open: A.hinge(mcDoor, 'x', -1.45, { s: 'click', sc: 'click', after: v => { const m = byId('ba_mirror'); if (m) m.st.open = v; } }) }, { say: 'the medicine cabinet', focus: mcDoor });
  // the mirror is the cabinet's door and covers all of its front: tapping it is how the cabinet gets opened
  R.add('ba_mirror', 'mirror', mcDoor, { open: { type: 'toggle', labels: ['Open the medicine cabinet', 'Close the medicine cabinet'], full: true,
    apply(v, o, eng, opts) { if (eng) eng.act('ba_cabinet', 'open', v, opts); } } }, { say: 'the mirror', focus: mirror });
  const mcOpen = () => byId('ba_cabinet').st.open;
  R.add('ba_floss', 'dental-floss', flossG, { take: A.take(flossG, V3(-0.2, 0.02, 0.55), { labels: ['Take the dental floss', 'Put it back'], full: true, needs: mcOpen, needsMsg: 'closed' }) }, { say: 'the dental floss' });
  R.add('ba_razor', 'razor', razor, {}, { say: 'the razor' });
  R.add('ba_clippers', 'nail-clippers', clip, { take: A.take(clip, V3(-0.05, -0.05, 0.6), { labels: ['Take the nail clippers', 'Put them back'], full: true, needs: mcOpen, needsMsg: 'closed' }) }, { say: 'the nail clippers' });
  R.add('ba_tweezers', 'tweezers', twz, {}, { say: 'the tweezers' });
  R.add('ba_bandaids', 'band-aid', bandaids, { take: A.take(bandaids, V3(0.1, 0.05, 0.55), { labels: ['Take out a Band-Aid', 'Put the box back'], full: true, needs: mcOpen, needsMsg: 'closed' }) }, { say: 'the Band-Aids' });
  R.add('ba_medicine', 'medicine', med, { take: A.take(med, V3(0.25, 0.0, 0.55), { labels: ['Take your medicine', 'Put the medicine back'], full: true, needs: mcOpen, needsMsg: 'closed' }) }, { say: 'the medicine' });

  // ---------------------------------------------------------------- on the counter
  // left of the sink: toothbrush in a stone cup, toothpaste, mouthwash
  const cup = K.G(va, -0.6, TOP, -0.11); K.C(cup, 0.036, 0.032, 0.095, stoneM, 0, 0, 0, 20);
  const tbG = K.G(cup, 0, 0.05, 0); tbG.rotation.z = 0.25;
  K.C(tbG, 0.008, 0.008, 0.18, K.m('#2a2a2c', { r: 0.4 }), 0, 0, 0); K.B(tbG, 0.014, 0.03, 0.012, K.m('#ffffff', { r: 1 }), 0, 0.17, 0.008); K.merge(tbG, [], { vc: true, rm: true });
  R.add('ba_toothbrush', 'toothbrush', tbG, { brush: A.once('Brush your teeth', (o, eng) => { if (eng) wiggle(eng, tbG, 'x', 0.5, 8, 90); }, { s: 'sweep' }) }, { say: 'the toothbrush' });
  const tpaste = K.G(va, -0.58, TOP, 0.12, 0.25);
  const tube = K.C(tpaste, 0.022, 0.03, 0.15, K.m('#f2efe9', { r: 0.4 }), 0, 0, 0); tube.rotation.z = PI / 2; tube.position.set(0, 0.026, 0);
  K.B(tpaste, 0.03, 0.008, 0.058, K.m('#f2efe9', { r: 0.4 }), 0.09, 0.022, 0);
  const tcap = K.C(tpaste, 0.013, 0.013, 0.025, black, 0, 0, 0); tcap.rotation.z = PI / 2; tcap.position.set(-0.087, 0.026, 0);
  K.merge(tpaste, [], { vc: true, rm: true }); R.add('ba_toothpaste', 'toothpaste', tpaste, {}, { say: 'the toothpaste' });
  const mw = bottle(K, va, -0.705, TOP, -0.15, '#4f9c91', 0.2, 0.032, '#1c1c1e'); K.merge(mw, [], { vc: true, rm: true }); R.add('ba_mouthwash', 'mouthwash', mw, {}, { say: 'the mouthwash' });
  // right of the sink: soap dish, tray with soap pump and lotion, cotton swabs, deodorant, comb, hairbrush, hair dryer
  const dish = K.G(va, 0.22, TOP, -0.13); K.S(dish, 0.07, blackMatte, 0, 0.006, 0, 1, 0.12, 0.72);
  R.add('ba_soapdish', 'soap-dish', dish, {}, { say: 'the soap dish' });
  const soap = K.G(dish, 0, 0.012, 0); K.RB(soap, 0.09, 0.032, 0.06, 0.014, K.m('#e9dcc8', { r: 0.4 }), 0, 0, 0);
  R.add('ba_soap', 'soap', soap, {}, { say: 'the soap' });
  const tray = K.G(r, VX + 0.5, TOP, BZ + 0.11);
  K.RB(tray, 0.26, 0.012, 0.12, 0.006, black, 0, 0, 0);
  K.merge(tray);
  const disp = K.G(tray, -0.06, 0.012, 0);
  K.C(disp, 0.03, 0.03, 0.12, K.m('#7a4a22', { o: 0.88, r: 0.15 }), 0, 0, 0, 20);
  const pump = K.G(disp, 0, 0.12, 0); K.C(pump, 0.007, 0.007, 0.035, black, 0, 0, 0, 8); K.B(pump, 0.016, 0.01, 0.045, black, 0, 0.035, 0.012); K.merge(pump);
  R.add('ba_dispenser', 'soap-dispenser', disp, { pump: A.once('Pump some hand soap', (o, eng) => { if (eng) eng.tween(pump.position, { y: 0.1 }, 100, () => eng.tween(pump.position, { y: 0.12 }, 160)); }, { s: 'click' }) }, { say: 'the soap dispenser' });
  const lot = bottle(K, tray, 0.05, 0.012, 0, '#f1eee8', 0.14, 0.026, '#1c1c1e'); K.merge(lot, [], { vc: true, rm: true }); R.add('ba_lotion', 'lotion', lot, {}, { say: 'the lotion' });
  const swabs = K.G(va, 0.71, TOP, -0.15); K.C(swabs, 0.033, 0.033, 0.08, K.m('#e3eeec', { o: 0.4, r: 0.05 }), 0, 0, 0);
  for (let i = 0; i < 7; i++) { const a = i * 0.9; const st = K.C(swabs, 0.003, 0.003, 0.09, K.m('#ffffff'), Math.cos(a) * 0.015, 0.02, Math.sin(a) * 0.015); st.rotation.z = Math.cos(a) * 0.15; K.S(swabs, 0.007, K.m('#ffffff', { r: 1 }), Math.cos(a) * 0.022, 0.115, Math.sin(a) * 0.015, 1, 1.5, 1, 6); }
  K.merge(swabs);
  R.add('ba_swabs', 'cotton-swabs', swabs, {}, { say: 'the cotton swabs' });
  const deo = K.G(va, 0.2, TOP, 0.1); K.RB(deo, 0.05, 0.13, 0.035, 0.015, K.m('#3d4a5c', { r: 0.35 }), 0, 0, 0); K.RB(deo, 0.05, 0.035, 0.035, 0.015, K.m('#d9d6d0', { r: 0.4 }), 0, 0.13, 0);
  K.merge(deo, [], { vc: true, rm: true }); R.add('ba_deodorant', 'deodorant', deo, {}, { say: 'the deodorant' });
  const comb = K.G(va, 0.33, TOP + 0.005, 0.16, 0.3);
  K.B(comb, 0.16, 0.008, 0.03, K.m('#1d1d1f', { r: 0.4 }), 0, 0, 0); for (let i = 0; i < 14; i++) K.B(comb, 0.004, 0.006, 0.03, K.m('#1d1d1f'), -0.07 + i * 0.011, 0, -0.03); K.merge(comb);
  R.add('ba_comb', 'comb', comb, { comb: A.once('Comb your hair', (o, eng) => { if (eng) wiggle(eng, comb, 'y', 0.6, 6, 110); }, { s: 'sweep' }) }, { say: 'the comb' });
  const hb = K.G(va, 0.46, TOP + 0.005, 0.12, -0.35);
  K.B(hb, 0.13, 0.026, 0.028, oakM, -0.065, 0, 0); K.RB(hb, 0.1, 0.03, 0.07, 0.02, oakM, 0.06, 0, 0); K.RB(hb, 0.086, 0.012, 0.058, 0.01, blackMatte, 0.06, 0.03, 0);
  K.merge(hb, [], { vc: true, rm: true }); R.add('ba_hairbrush', 'hairbrush', hb, {}, { say: 'the hairbrush' });
  const hd = K.G(va, 0.65, TOP, 0.05, -0.55), hdM = K.m('#2a2a2c', { r: 0.5 });
  const hbody = K.C(hd, 0.046, 0.05, 0.16, hdM, 0, 0, 0); hbody.rotation.z = PI / 2; hbody.position.set(0, 0.05, 0);
  const hnoz = K.C(hd, 0.03, 0.04, 0.05, hdM, 0, 0, 0); hnoz.rotation.z = PI / 2; hnoz.position.set(-0.1, 0.05, 0);
  const hgr = K.C(hd, 0.042, 0.042, 0.006, K.m('#4a4a4d', { r: 0.6 }), 0, 0, 0); hgr.rotation.z = PI / 2; hgr.position.set(0.083, 0.05, 0);
  const hh = K.C(hd, 0.02, 0.024, 0.12, hdM, 0, 0, 0); hh.rotation.x = PI / 2; hh.position.set(0.03, 0.025, 0.07);
  K.merge(hd, [], { vc: true, rm: true }); R.add('ba_hairdryer', 'hair-dryer', hd, { on: A.power((v, o, eng) => { if (v && eng) wiggle(eng, hd, 'x', 0.05, 6, 60); }, { loop: 'hairdryer' }) }, { say: 'the hair dryer' });
  // square bin, hand towel on a ring, outlet (back wall, right of the vanity)
  const bin = K.G(r, VX + 0.95, 0, BZ + 0.5); // forward, level with the vanity front, so the floating vanity does not hide it
  K.RB(bin, 0.22, 0.36, 0.19, 0.012, blackMatte, 0, 0, 0);
  const binLid = K.G(bin, 0, 0.36, -0.095); K.RB(binLid, 0.22, 0.015, 0.19, 0.006, blackMatte, 0, 0, 0.095);
  K.B(bin, 0.08, 0.012, 0.03, blackMatte, 0, 0.0, 0.1);
  R.add('ba_trash', 'trash-can', bin, { open: A.hinge(binLid, 'x', -1.1, { s: 'click', sc: 'click' }) }, { say: 'the trash can' });
  const ring = K.G(r, 1.62, 1.12, BZ);
  K.C(ring, 0.022, 0.022, 0.02, black, 0, 0.0, 0.01, 20).rotation.x = PI / 2; ring.children[0].position.set(0, 0.0, 0.01);
  K.B(ring, 0.012, 0.012, 0.05, black, 0, -0.006, 0.035);
  K.T(ring, 0.085, 0.006, black, 0, -0.085, 0.06, PI * 2, 0, 0);
  K.merge(ring);
  const ht = K.G(ring, 0, -0.17, 0.06); const htM = K.m('#ffffff', { map: K.tex.noise('#857668', [2, 3], 0.08), r: 1 });
  K.RB(ht, 0.26, 0.34, 0.026, 0.01, htM, 0, -0.32, 0); K.C(ht, 0.02, 0.02, 0.26, htM, 0, 0, 0).rotation.z = PI / 2; ht.children[1].position.set(0, 0.0, 0);
  K.merge(ht);
  R.add('ba_handtowel', 'hand-towel', ht, { dry: A.once('Dry your hands', (o, eng) => { if (eng) wiggle(eng, ht, 'z', 0.18, 4, 110); }, { s: 'whoosh' }) }, { say: 'the hand towel' });
  const outlet = R.outlet(1.36, 1.0, BZ + 0.006, 0);
  outlet.g.traverse(m => { if (m.isMesh) m.material = m.material.color.getHex() === 0x3a3a3a ? K.m('#8a8a8c', { r: 0.6 }) : blackMatte; });

  // ---------------------------------------------------------------- right wall: wall-hung toilet, shelf, paper, brush, plunger
  const TZ = -1.0, LD = 0.2, LH = 1.05, LW = 0.72;
  const to = K.G(r, RX, 0, TZ, -PI / 2);
  // a built-in stone ledge hides the cistern (the tank): it also makes the toilet easy to recognise in its picture
  K.RB(to, LW, LH, LD, 0.01, stoneM, 0, 0, LD / 2);
  const tb = K.G(to, 0, 0, LD);   // the bowl hangs on the front of the ledge
  // bowl: a lathe profile (outside, rim, then down into the bowl), stretched front to back
  const bowlP = [[0, 0.24], [0.1, 0.24], [0.135, 0.27], [0.165, 0.36], [0.183, 0.47], [0.186, 0.53], [0.18, 0.552], [0.15, 0.556], [0.128, 0.548], [0.1, 0.47], [0.055, 0.41], [0, 0.4]].map(([x, y]) => new THREE.Vector2(x, y));
  const bowlM = K.m('#f7f7f5', { r: 0.12, side: true });
  const bowl = new THREE.Mesh(new THREE.LatheGeometry(bowlP, K.low ? 20 : 48), bowlM); bowl.scale.set(1, 1, 1.45); bowl.position.z = 0.28;
  bowl.castShadow = bowl.receiveShadow = K.shadows; tb.add(bowl);
  const swirl = K.canvasTex('m-swirl', 64, 64, (g, w, h) => { g.fillStyle = '#bfe3f2'; g.fillRect(0, 0, w, h); g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 2; for (let k = 0; k < 3; k++) { g.beginPath(); for (let a = 0; a < 9; a += 0.2) { const rr = a * 3.2; g.lineTo(w / 2 + Math.cos(a + k * 2.1) * rr, h / 2 + Math.sin(a + k * 2.1) * rr); } g.stroke(); } });
  const bowlWater = K.C(tb, 0.07, 0.07, 0.004, K.m('#ffffff', { map: swirl, o: 0.85, r: 0.05 }), 0, 0.43, 0.28, 24); bowlWater.scale.z = 1.4; bowlWater.castShadow = false;
  const ellipse = (rx, rz) => { const s = new THREE.Shape(); s.absellipse(0, 0, rx, rz, 0, PI * 2, false); return s; };
  const seatShape = ellipse(0.182, 0.262); const hole = new THREE.Path(); hole.absellipse(0, 0.012, 0.122, 0.17, 0, PI * 2, true); seatShape.holes.push(hole);
  const seatG = K.G(tb, 0, 0.556, 0.03);
  const seat = new THREE.Mesh(new THREE.ExtrudeGeometry(seatShape, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: K.low ? 20 : 40 }), K.m('#f2f2f0', { r: 0.25 }));
  seat.rotation.x = -PI / 2; seat.position.set(0, 0.004, 0.25); seat.castShadow = K.shadows; seatG.add(seat);
  const lidG = K.G(tb, 0, 0.58, 0.026);
  const lid = new THREE.Mesh(new THREE.ExtrudeGeometry(ellipse(0.184, 0.264), { depth: 0.014, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.005, bevelSegments: 2, curveSegments: K.low ? 20 : 40 }), white);
  lid.rotation.x = -PI / 2; lid.position.set(0, 0.005, 0.254); lid.castShadow = K.shadows; lidG.add(lid);
  // flush plate on the ledge: two buttons
  const plate = K.G(tb, 0, 0.8, 0.006);
  K.RB(plate, 0.24, 0.16, 0.012, 0.008, black, 0, 0, 0);
  const btn = K.G(plate, 0, 0, 0); K.RB(btn, 0.105, 0.13, 0.006, 0.004, K.m('#2c2c2e', { r: 0.3, mt: 0.6 }), -0.056, 0.015, 0.009); K.RB(btn, 0.105, 0.13, 0.006, 0.004, K.m('#2c2c2e', { r: 0.3, mt: 0.6 }), 0.056, 0.015, 0.009); K.merge(btn);
  K.merge(plate, [btn]);
  const flushNow = eng => { if (eng) { eng.tween(btn.position, { z: -0.004 }, 90, () => eng.tween(btn.position, { z: 0 }, 160)); let k = 0; const sp = () => { bowlWater.rotation.y += 0.6; if (k++ < 30) requestAnimationFrame(sp); }; sp(); } };
  const toilet = R.add('ba_toilet', 'toilet', to, {
    open: A.hinge(lidG, 'x', -1.45, { s: 'click', sc: 'click', labels: ['Lift the lid', 'Put the lid down'], after: (v, ob, eng, opts) => { const st = byId('ba_seat'); if (!v && st?.st.open) { st.st.open = false; st.acts.open.apply(false, st, eng, opts); } } }),
    flush: A.once('Flush the toilet', (o, eng) => flushNow(eng), { s: 'flush' }),
  }, { say: 'the toilet', front: V3(0.75, 0.5, 1) });   // picture from three-quarters: bowl, ledge and flush plate together
  toilet.acts.open.labels = ['Lift the lid', 'Put the lid down'];
  R.add('ba_flush', 'flush-button', plate, { push: A.once('Push the flush button', (o, eng) => flushNow(eng), { s: 'flush' }) }, { say: 'the flush button' });
  R.add('ba_seat', 'toilet-seat', seatG, { open: A.hinge(seatG, 'x', -1.42, { s: 'click', sc: 'click', labels: ['Lift the toilet seat', 'Put the seat down'], needs: () => toilet.st.open, needsMsg: 'closed' }) }, { say: 'the toilet seat' });
  // floating oak shelf above the toilet: tissues and a plant
  const shelf = K.G(r, RX, 1.38, TZ, -PI / 2);
  K.Bs(shelf, 0.64, 0.035, 0.2, oakM, 0, 0, 0.1);
  R.add('ba_shelf', 'shelf', shelf, {}, { say: 'the shelf' });
  const tis = K.G(shelf, -0.16, 0.035, 0.1);
  K.RB(tis, 0.13, 0.11, 0.13, 0.01, stoneM, 0, 0, 0); K.C(tis, 0.025, 0.025, 0.002, stoneDark, 0, 0.11, 0, 20); K.merge(tis, [], { vc: true, rm: true });
  const tissue = K.G(tis, 0, 0.11, 0); for (let i = 0; i < 3; i++) K.S(tissue, 0.03, K.m('#ffffff', { r: 1 }), (i - 1) * 0.018, 0.018, 0, 1, 0.9, 0.35, 8);
  K.merge(tissue);
  R.add('ba_tissues', 'tissues', tis, { grab: A.once('Grab a tissue', (o, eng) => { if (eng) eng.tween(tissue.position, { y: 0.18 }, 200, () => eng.tween(tissue.position, { y: 0.11 }, 300)); }, { s: 'whoosh' }) }, { say: 'the tissues' });
  // shower cap: a puffy dotted cap with an elastic ruffle
  const dotTex = K.canvasTex('m-capdots', 64, 64, (g, w, h) => { g.fillStyle = '#e9a7b8'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff6f8'; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.beginPath(); g.arc(i * 16 + 8 + (j % 2) * 8, j * 16 + 8, 3.2, 0, PI * 2); g.fill(); } }, [3, 2]);
  const cap = K.G(shelf, -0.01, 0.035, 0.125), capM = K.m('#ffffff', { map: dotTex, r: 0.55 });
  K.S(cap, 0.075, capM, 0, 0.012, 0, 1, 0.45, 1, 24);
  K.T(cap, 0.073, 0.009, K.m('#f3c5d1', { r: 0.6 }), 0, 0.012, 0, PI * 2, PI / 2, 0);
  K.merge(cap);
  R.add('ba_cap', 'shower-cap', cap, { take: A.take(cap, V3(0, 0.3, 0.7), { labels: ['Put on your shower cap', 'Take off your shower cap'], full: true, hide: true }) }, { say: 'the shower cap' });
  const pl = plant(K, shelf, 0.17, 0.035, 0.1, 0.62, '#bdb6aa');   // small potted plant in a stone pot
  R.add('ba_plant', 'plant', pl, {}, { say: 'the plant' });
  // toilet paper on a black arm (pull it and the sheet comes down)
  const tp = K.G(r, RX, 0.72, TZ - 0.46, -PI / 2);
  K.B(tp, 0.05, 0.05, 0.01, black, 0, -0.019, 0.005); K.B(tp, 0.012, 0.012, 0.15, black, 0, 0, 0.075); K.B(tp, 0.012, 0.04, 0.012, black, 0, 0, 0.15);
  const roll = K.C(tp, 0.055, 0.055, 0.1, K.m('#ffffff', { r: 0.95 }), 0, 0, 0, 24); roll.rotation.x = PI / 2; roll.position.set(0, 0.006, 0.085);
  const sheet = K.Bs(tp, 0.098, 0.12, 0.003, K.m('#ffffff', { r: 1 }), 0, 0, 0); sheet.geometry.translate(0, -0.06, 0); sheet.position.set(0.0565, 0.006, 0.085); sheet.rotation.y = PI / 2;   // hangs from the roll, grows downwards
  K.merge(tp, [roll, sheet]);
  R.add('ba_tp', 'toilet-paper', tp, { pull: A.once('Pull some toilet paper', (o, eng) => { if (eng) { eng.tween(roll.rotation, { y: roll.rotation.y + 6 }, 600); eng.tween(sheet.scale, { y: 2.2 }, 600, () => eng.tween(sheet.scale, { y: 1 }, 300)); } }, { s: 'whoosh' }) }, { say: 'the toilet paper' });
  const brush = K.G(r, RX - 0.15, 0, TZ + 0.52);
  K.C(brush, 0.055, 0.055, 0.3, blackMatte, 0, 0, 0, 20); K.C(brush, 0.008, 0.008, 0.16, black, 0, 0.3, 0, 8);
  K.merge(brush);
  R.add('ba_brush', 'toilet-brush', brush, {}, { say: 'the toilet brush' });
  const plg = K.G(r, RX - 0.16, 0, BZ + 0.27);
  K.S(plg, 0.085, K.m('#2b2b2d', { r: 0.55 }), 0, 0.035, 0, 1, 0.6, 1); K.C(plg, 0.016, 0.016, 0.62, oakM, 0, 0.05, 0);
  K.merge(plg);
  R.add('ba_plunger', 'plunger', plg, { plunge: A.once('Unclog the toilet with the plunger', (o, eng) => { if (eng) bob(eng, plg, 0.08, 3, 140); }, { s: 'pump' }) }, { say: 'the plunger' });
  // kid's potty (soft sage) between the toilet and the towels
  const pot = K.G(r, RX - 0.5, 0, -0.2, -PI / 2);
  const potM = K.m('#a8b49e', { r: 0.4 });
  K.RB(pot, 0.3, 0.18, 0.34, 0.07, potM, 0, 0, 0); K.T(pot, 0.1, 0.025, K.m('#f4f2ee', { r: 0.3 }), 0, 0.185, 0.01, PI * 2, PI / 2);
  K.RB(pot, 0.28, 0.14, 0.05, 0.02, potM, 0, 0.16, -0.15);
  K.merge(pot);
  R.add('ba_potty', 'potty', pot, {}, { say: 'the potty' });
  // towel rack with two bath towels (right wall, nearer the door)
  const RKZ = 0.45;
  const rk = K.G(r, RX, 1.8, RKZ, -PI / 2);
  K.B(rk, 0.66, 0.012, 0.22, black, 0, 0.1, 0.11);
  for (const x of [-0.31, 0.31]) K.B(rk, 0.012, 0.12, 0.22, black, x, 0, 0.11);
  const bar = K.C(rk, 0.008, 0.008, 0.62, black, 0, 0, 0, 10); bar.rotation.z = PI / 2; bar.position.set(0, 0.0, 0.2);
  K.merge(rk);
  const back = K.G(rk, 0.15, 0, 0.2);
  K.RB(back, 0.27, 0.62, 0.022, 0.01, towelM, 0, -0.6, 0.022); K.RB(back, 0.27, 0.5, 0.022, 0.01, towelM, 0, -0.48, -0.022);
  const fold = K.C(back, 0.026, 0.026, 0.27, towelM, 0, 0, 0, 12); fold.rotation.z = PI / 2; fold.position.set(0, 0.008, 0);
  K.merge(back);
  R.add('ba_rack', 'towel-rack', rk, {}, { say: 'the towel rack' });
  const towel = K.G(rk, -0.15, 0, 0.2);
  K.RB(towel, 0.27, 0.62, 0.022, 0.01, towelM, 0, -0.6, 0.022); K.RB(towel, 0.27, 0.5, 0.022, 0.01, towelM, 0, -0.48, -0.022);
  const fold2 = K.C(towel, 0.026, 0.026, 0.27, towelM, 0, 0, 0, 12); fold2.rotation.z = PI / 2; fold2.position.set(0, 0.008, 0);
  K.merge(towel);
  R.add('ba_towel', 'towel', towel, { take: A.take(towel, V3(0.1, -0.25, 1.0), { labels: ['Dry yourself with the towel', 'Hang it back up'], full: true, rot: { x: 0.4, y: 0, z: 0 } }) }, { say: 'the towel' });
  // scale: dark glass with a white read-out
  const sc = K.G(r, RX - 0.5, 0, 1.05, -PI / 2);
  K.RB(sc, 0.3, 0.025, 0.3, 0.02, K.m('#1f2022', { r: 0.12, mt: 0.3 }), 0, 0, 0);
  const scr = screenTex(K, 'scale', 64, 32, (g, w, h, txt) => { g.fillStyle = '#111'; g.fillRect(0, 0, w, h); g.fillStyle = '#f2f2f2'; g.font = 'bold 22px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, w / 2, h / 2); });
  scr.draw('0.0'); K.P(sc, 0.1, 0.05, K.m('#fff', { basic: true, map: scr.tex, tm: false }), 0, 0.0265, 0.08, 0, -PI / 2);
  R.add('ba_scale', 'scale', sc, { weigh: A.once('Step on the scale', () => { let k = 0; const go = () => { scr.draw((Math.min(130, k * 9)).toFixed(0) + ' lb'); if (k++ < 15) setTimeout(go, 60); }; go(); }, { s: 'beep' }) }, { say: 'the scale' });
  R.lightSwitch(RX - 0.006, 1.15, 1.85, -PI / 2);
  byId('ba_switch').g.traverse(m => { if (m.isMesh) m.material = m.material.color.getHex() === 0xe6e2da ? K.m('#3a3a3c', { r: 0.4 }) : blackMatte; });

  // ---------------------------------------------------------------- freestanding tub (front left) with a floor faucet and a rubber duck
  const TUB = [-1.3, 1.0];
  const tub = K.G(r, TUB[0], 0, TUB[1]);
  const prof = [[0, 0.03], [0.28, 0.03], [0.34, 0.08], [0.39, 0.3], [0.41, 0.55], [0.405, 0.575], [0.38, 0.58], [0.355, 0.56], [0.34, 0.33], [0.3, 0.14], [0.0, 0.12]].map(([x, y]) => new THREE.Vector2(x, y));
  const tubM = K.m('#f8f8f6', { r: 0.14, side: true });
  const shell = new THREE.Mesh(new THREE.LatheGeometry(prof, K.low ? 24 : 64), tubM); shell.scale.set(0.98, 1, 2.0); shell.castShadow = shell.receiveShadow = K.shadows; tub.add(shell);
  K.C(tub, 0.26, 0.26, 0.03, blackMatte, 0, 0, 0, 32).scale.set(0.98, 1, 2.0);
  const EMPTY = { y: 0.15, x: 0.82, z: 1.68 }, FULL = { y: 0.46, x: 0.95, z: 1.95 };
  const water = K.S(tub, 0.355, K.m('#a8d8ea', { o: 0.5, r: 0.05 }), 0, EMPTY.y, 0, EMPTY.x, 0.02, EMPTY.z, 32); water.visible = false; water.castShadow = false;
  const duck = K.G(r, TUB[0] + 0.06, 0.133, TUB[1] + 0.35, -0.6); const duckM = K.m('#ffd43b', { r: 0.35 });
  K.S(duck, 0.055, duckM, 0, 0.04, 0, 1.25, 0.8, 1); K.S(duck, 0.035, duckM, 0.045, 0.1, 0); K.S(duck, 0.018, K.m('#ff8c1a', { r: 0.4 }), 0.08, 0.095, 0, 1.3, 0.6, 1);
  K.S(duck, 0.006, K.m('#111'), 0.065, 0.11, 0.022); K.S(duck, 0.006, K.m('#111'), 0.065, 0.11, -0.022);
  K.merge(duck, [], { vc: true, rm: true });
  R.add('ba_duck', 'rubber-duck', duck, { squeeze: A.once('Squeeze the rubber duck', (o, eng) => { if (eng) { eng.tween(duck.scale, { y: 0.75 }, 90, () => eng.tween(duck.scale, { y: 1 }, 160)); } }, { s: 'squeak' }) }, { say: 'the rubber duck' });
  const fil = K.G(r, TUB[0] + 0.52, 0, TUB[1] + 0.5);
  K.C(fil, 0.018, 0.018, 1.0, black, 0, 0, 0, 12); K.C(fil, 0.04, 0.04, 0.01, black, 0, 0, 0, 20);
  const arc = K.T(fil, 0.12, 0.012, black, -0.12, 1.0, 0, PI, 0, 0); arc.castShadow = false;
  K.B(fil, 0.03, 0.04, 0.03, black, -0.03, 0.82, 0.0);
  K.merge(fil);
  const fStream = K.C(fil, 0.007, 0.01, 0.82, K.m('#cfe9ff', { o: 0.55, e: '#a9d6ff', ei: 0.3 }), -0.24, 0.16, 0, 10); fStream.visible = false; fStream.castShadow = false;
  R.add('ba_tubfaucet', 'faucet', fil, {}, { say: 'the faucet' });
  const hz = K.G(r, TUB[0] + 0.52, 0, TUB[1] + 0.5), hoseM = K.m('#3a3a3c', { r: 0.35, mt: 0.6 });
  K.B(hz, 0.035, 0.03, 0.04, black, 0.03, 0.72, 0);                                     // cradle on the column
  const hs = K.G(hz, 0.06, 0.62, 0);
  K.C(hs, 0.012, 0.015, 0.17, black, 0, 0, 0, 14); K.C(hs, 0.034, 0.026, 0.034, black, 0, 0.17, 0, 24);
  K.C(hs, 0.028, 0.028, 0.002, K.m('#4a4a4c', { r: 0.5 }), 0, 0.204, 0, 24);
  K.merge(hs);
  const hosePath = new THREE.CatmullRomCurve3([V3(0.06, 0.62, 0), V3(0.075, 0.48, 0.02), V3(0.1, 0.3, 0.05), V3(0.07, 0.2, 0.07), V3(0.03, 0.26, 0.04), V3(0.016, 0.42, 0)]);
  const hose = new THREE.Mesh(new THREE.TubeGeometry(hosePath, 48, 0.0075, K.low ? 6 : 10, false), hoseM); hose.castShadow = K.shadows; hz.add(hose);
  R.add('ba_hose', 'shower-hose', hz, { rinse: A.once('Rinse with the hand shower', (o, eng) => { if (eng) wiggle(eng, hs, 'z', 0.25, 4, 110); }, { s: 'splash' }) }, { say: 'the shower hose' });
  // rubber stopper with a pull ring in the drain at the bottom of the tub
  const so = K.G(r, TUB[0], 0.122, TUB[1] - 0.3);
  K.C(so, 0.032, 0.032, 0.004, K.m('#b9b9bb', { r: 0.25, mt: 0.8 }), 0, 0, 0, 24);
  const plug = K.G(so, 0, 0.002, 0);
  K.C(plug, 0.025, 0.021, 0.022, K.m('#2a2a2c', { r: 0.8 }), 0, 0, 0, 20);
  K.T(plug, 0.011, 0.003, black, 0, 0.034, 0, PI * 2, 0, 0);
  K.merge(plug);
  const stopper = R.add('ba_stopper', 'bathtub-stopper', so, { pull: { type: 'toggle', labels: ['Pull out the stopper', 'Put the stopper in'], full: true, apply(v, o, eng, opts) {
    snd(eng, opts, 'pop');
    tw(eng, plug.position, { y: v ? 0.06 : 0.002, x: v ? 0.03 : 0 }, 450, opts); tw(eng, plug.rotation, { z: v ? 1.1 : 0 }, 450, opts);
    const tb = byId('ba_tub'); if (v && tb?.st.fill && !opts.instant) { tb.st.fill = false; tb.acts.fill.apply(false, tb, eng, opts); }   // pulled out: the water goes down the drain
  } } }, { say: 'the bathtub stopper' });
  R.add('ba_tub', 'bathtub', tub, { fill: { type: 'toggle', labels: ['Fill the bathtub', 'Drain the bathtub'], full: true, apply(v, o, eng, opts) {
    if (stopper.st.pull !== !v) { stopper.st.pull = !v; stopper.acts.pull.apply(!v, stopper, eng, { ...opts, silent: true }); }   // filling puts the stopper in; draining pulls it out
    water.visible = true; snd(eng, opts, 'pour');
    if (eng && !opts.instant) { sound.loop('water', v); if (v) fStream.visible = true; setTimeout(() => { sound.loop('water', false); fStream.visible = false; }, 1800); }
    const L = v ? FULL : EMPTY;
    tw(eng, water.position, { y: L.y }, 1800, opts, () => { if (!v) water.visible = false; });
    tw(eng, water.scale, { x: L.x, z: L.z }, 1800, opts);
    tw(eng, duck.position, { y: v ? 0.462 : 0.133 }, 1800, opts);
  } } }, { say: 'the bathtub' });
  R.tick((dt, tt) => { if (byId('ba_tub').st.fill) duck.rotation.z = Math.sin(tt * 1.6) * 0.06; });

  // ---------------------------------------------------------------- floor: bath mat with slippers, kids' step stool under the vanity
  const mat = K.G(r, VX, 0.003, -1.2);
  K.RB(mat, 0.95, 0.014, 0.52, 0.01, K.m('#ffffff', { map: K.tex.noise('#7d7a75', [3, 2], 0.07), r: 1 }), 0, 0, 0);
  R.add('ba_mat', 'bath-mat', mat, {}, { say: 'the bath mat' });
  const slip = K.G(mat, 0, 0.014, 0.02), slipM = K.m('#a9a6a0', { r: 0.9 });
  for (const [x, ry] of [[-0.07, 0.12], [0.07, -0.05]]) {
    const s = K.G(slip, x, 0, 0, ry);
    K.RB(s, 0.1, 0.022, 0.26, 0.04, slipM, 0, 0, 0); K.RB(s, 0.11, 0.04, 0.09, 0.03, slipM, 0, 0.015, -0.05); K.merge(s);
  }
  K.merge(slip);
  R.add('ba_slippers', 'slippers', slip, {}, { say: 'the slippers' });
  const stool = K.G(r, VX - 0.47, 0, BZ + 0.47);
  K.RB(stool, 0.42, 0.035, 0.26, 0.012, oakM, 0, 0.24, 0); K.B(stool, 0.035, 0.24, 0.24, oakM, -0.18, 0, 0); K.B(stool, 0.035, 0.24, 0.24, oakM, 0.18, 0, 0);
  K.merge(stool);
  R.add('ba_stool', 'step-stool', stool, {}, { say: 'the step stool' });

  // ---------------------------------------------------------------- bathrobe on a hook on the back of the door (moves with the door)
  const robe = K.G(R.doorLeaf, -0.05, 0, -0.03);
  const robeM = K.m('#ffffff', { map: K.tex.noise('#ebe5db', [2, 4], 0.06), r: 1 });
  K.RB(robe, 0.46, 0.95, 0.08, 0.04, robeM, 0, 0.88, -0.04); K.RB(robe, 0.3, 0.06, 0.1, 0.02, K.m('#cfc4b4', { r: 1 }), 0, 1.1, -0.06);
  K.merge(robe);
  const hk = K.G(R.doorLeaf, -0.05, 0, -0.03);
  K.RB(hk, 0.045, 0.09, 0.014, 0.006, black, 0, 1.8, 0.012); K.B(hk, 0.016, 0.016, 0.06, black, 0, 1.845, -0.02); K.B(hk, 0.016, 0.04, 0.016, black, 0, 1.845, -0.05);
  K.merge(hk);
  R.add('ba_hook', 'towel-hook', hk, {}, { say: 'the towel hook' });
  R.add('ba_robe', 'bathrobe', robe, { take: A.take(robe, V3(-0.05, 0.3, -0.7), { labels: ['Put on your bathrobe', 'Hang up your bathrobe'], full: true, hide: true }) }, { say: 'the bathrobe' });

  // ---------------------------------------------------------------- ceiling: recessed downlights (the ceiling light), exhaust fan, warm cove over the vanity
  const dl = K.G(r);
  const lensM = K.m('#fff4e0', { basic: true, tm: false });
  for (const [x, z] of [[-1.4, -1.35], [VX, -1.45], [VX, 0.25], [-1.3, 0.95], [1.4, -1.0], [1.35, 1.0]]) {
    const rg = K.C(dl, 0.06, 0.06, 0.006, K.m('#d9d6d0', { r: 0.4 }), x, H - 0.006, z, 24); rg.castShadow = false;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.042, 24), lensM); lens.rotation.x = PI / 2; lens.position.set(x, H - 0.008, z); dl.add(lens);
  }
  K.merge(dl);
  const cove = glow(r, VW + 0.6, 0.75, glowTex('cove', down(2.4, 0.18)), '#ffc58a', 0.55, VX, H - 0.375, BZ + 0.004);
  const main = new THREE.PointLight('#ffd9ad', 0, 7, 1.6); main.position.set(0.2, H - 0.35, -0.3); r.add(main);
  R.add('ba_light', 'ceiling-light', dl, { on: A.power(v => {
    main.intensity = v ? 2.4 : 0; cove.visible = v; hemi.intensity = v ? 0.42 : 0.3;
    if (v) lensM.color.setRGB(2.6, 2.3, 1.9); else lensM.color.set('#55524d');
    const sw = byId('ba_switch'); if (sw) { sw.st.on = v; sw.flip && sw.flip(v); }
  }) }, { say: 'the light', labelY: H - 0.35 });
  const xf = K.G(r, 1.3, H, -0.3);
  K.B(xf, 0.3, 0.012, 0.3, K.m('#e9e6e0', { r: 0.45 }), 0, -0.012, 0);
  for (let i = 0; i < 6; i++) K.B(xf, 0.24, 0.01, 0.012, K.m('#c9c5be', { r: 0.45 }), 0, -0.022, -0.1 + i * 0.04);
  K.merge(xf);
  const xfBlades = K.G(xf, 0, -0.006, 0); for (let i = 0; i < 4; i++) { const bl = K.B(xfBlades, 0.04, 0.004, 0.1, K.m('#6c6a66'), 0, 0, 0); bl.position.set(Math.sin((i * PI) / 2) * 0.055, 0, Math.cos((i * PI) / 2) * 0.055); bl.rotation.y = (i * PI) / 2; } K.merge(xfBlades);
  R.add('ba_fan', 'exhaust-fan', xf, { on: A.power(() => {}, { loop: 'fan' }) }, { say: 'the exhaust fan', labelY: 2.3 });
  R.tick(dt => { if (byId('ba_fan').st.on) xfBlades.rotation.y += dt * 18; });

  // the curtain starts pulled back; review pictures show it closed, so it is a curtain and not a thin strip
  R.startStates = { ba_light: { on: true }, ba_blinds: { open: true }, ...(R.env.thumbs ? {} : { ba_curtain: { open: true } }) };
}

// ================================================================ LIVING ROOM
// A living room laid out after a reference picture: a brown leather sofa along the right wall, a turquoise patchwork
// leather rug with two leather ottomans (the square one is the coffee table), a glossy black TV wall with a white
// floating console, a glass staircase behind it, a walnut slat column with the switches, a clear bubble chair hung
// in front of a stacked-stone wall, white porcelain floor tiles and a lit ceiling cove, with the kitchen and dining
// table open at the back behind zebra blinds. What the picture does not show (the fireplace in the stone wall, the
// bookshelf, the coat rack, the armchair, the pets) is in the part of the room behind the camera, in the same style.
// Every object, word and action of the earlier living room is still here.
function living(K, R) {
  const { THREE } = K, PI = Math.PI, rnd = K.rnd;
  const H = 2.8, W = 6.4, D = 8.6, LX = -W / 2, RX = W / 2, BZ = -D / 2, FZ = D / 2;
  const TZ = -1.5;                 // front face of the black TV wall
  const SX = 2.62, SZ = 1.8;      // middle of the sofa, its back to the right wall
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const byId = id => R.objects.find(o => o.id === id);
  const { glowTex, down, glow, led } = glowKit(K);
  // nested meshes moved up into one group, keeping where they are, so the group can be merged into a few meshes
  const flatten = (g, skip = []) => {
    g.updateMatrixWorld(true); const ms = [];
    g.traverse(o => { if (o.isMesh && o.parent !== g && !skip.includes(o.parent)) ms.push(o); });
    for (const me of ms) g.attach(me);
    for (const c of [...g.children]) if (!c.isMesh && !c.isLight && !skip.includes(c) && !c.children.length) g.remove(c);
    return g;
  };

  // ---------------------------------------------------------------- textures
  // white polished porcelain, one 1.4 m tile per texture, faint grey veins, thin grout on two edges
  const floorTex = K.canvasTex('l-porcelain', 512, 512, (g, w, h) => {
    g.fillStyle = '#efeeeb'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(0,0,0,0.018)' : 'rgba(255,255,255,0.05)'; g.fillRect(rnd() * w, rnd() * h, 2, 2); }
    for (let i = 0; i < 14; i++) {
      g.strokeStyle = `rgba(150,146,140,${0.05 + rnd() * 0.07})`; g.lineWidth = 0.5 + rnd() * 1.1; g.beginPath();
      let x = 20 + rnd() * (w - 40), y = 20 + rnd() * (h - 40); g.moveTo(x, y);
      for (let k = 0; k < 6; k++) { x = Math.max(6, Math.min(w - 6, x + (rnd() - 0.3) * 60)); y = Math.max(6, Math.min(h - 6, y + (rnd() - 0.5) * 36)); g.lineTo(x, y); }
      g.stroke();
    }
    g.fillStyle = '#d3d0ca'; g.fillRect(0, 0, w, 1.5); g.fillRect(0, 0, 1.5, h);
  });
  // leather: mottled, a few creases, fine grain
  const leatherDraw = (g, w, h, base, seams) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 80; i++) {
      const x = rnd() * w, y = rnd() * h, rr = 10 + rnd() * 36, dk = rnd() > 0.45;
      for (const [ox, oy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
        const gr = g.createRadialGradient(x + ox, y + oy, 1, x + ox, y + oy, rr);
        gr.addColorStop(0, dk ? 'rgba(25,10,3,0.17)' : 'rgba(255,215,170,0.10)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x + ox - rr, y + oy - rr, rr * 2, rr * 2);
      }
    }
    for (let i = 0; i < 30; i++) {
      const x = 10 + rnd() * (w - 20), y = 10 + rnd() * (h - 20);
      g.strokeStyle = 'rgba(20,8,2,0.2)'; g.lineWidth = 0.7; g.beginPath(); g.moveTo(x, y);
      g.quadraticCurveTo(x + (rnd() - 0.5) * 20, y + (rnd() - 0.5) * 20, x + (rnd() - 0.5) * 30, y + (rnd() - 0.5) * 30); g.stroke();
    }
    for (let i = 0; i < 2400; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.04)'; g.fillRect(rnd() * w, rnd() * h, 1, 1); }
    if (seams) {   // stitched panels (the ottomans)
      for (let k = 0; k <= seams; k++) {
        const p = (k / seams) * w;
        g.fillStyle = 'rgba(15,6,2,0.55)'; g.fillRect(p - 1.2, 0, 2.4, h); g.fillRect(0, p - 1.2, w, 2.4);
        g.fillStyle = 'rgba(230,200,160,0.35)';
        for (let s = 3; s < w; s += 7) { g.fillRect(p + 3, s, 1, 3); g.fillRect(p - 4, s, 1, 3); g.fillRect(s, p + 3, 3, 1); g.fillRect(s, p - 4, 3, 1); }
      }
    }
  };
  const leatherTex = K.canvasTex('l-leather', 256, 256, (g, w, h) => leatherDraw(g, w, h, '#74421f'), [1, 1]);
  const leather = K.m('#ffffff', { map: leatherTex, r: 0.42 });
  const ottoTex = K.canvasTex('l-otto', 256, 256, (g, w, h) => leatherDraw(g, w, h, '#4d2a16', 2), [1, 1]);
  const ottoM = K.m('#ffffff', { map: ottoTex, r: 0.45 });
  // a modern low-pile rug: charcoal, soft abstract shapes in greys and muted teal, bound edge
  const rugTex = K.canvasTex('l-rug3', 512, 452, (g, w, h) => {
    g.fillStyle = '#4b4d4f'; g.fillRect(0, 0, w, h);
    const blob = (cx, cy, rx, ry, rot, col) => { g.save(); g.translate(cx, cy); g.rotate(rot); g.fillStyle = col; g.beginPath(); for (let i = 0; i <= 40; i++) { const a = i / 40 * Math.PI * 2, k = 1 + 0.18 * Math.sin(a * 3 + rx) + 0.1 * Math.cos(a * 5 + ry); const x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.fill(); g.restore(); };
    blob(120, 110, 150, 90, 0.4, '#5d6062'); blob(390, 330, 170, 100, -0.3, '#5d6062');
    blob(330, 120, 110, 60, 0.9, '#3b6f73'); blob(150, 340, 120, 70, -0.6, '#6f7476');
    blob(260, 240, 70, 40, 0.2, '#2f5e63'); blob(440, 90, 60, 45, 0.5, '#7c8183');
    g.strokeStyle = 'rgba(220,220,215,0.35)'; g.lineWidth = 2;
    for (let i = 0; i < 5; i++) { g.beginPath(); for (let x = -10; x <= w + 10; x += 8) { const y = 70 + i * 80 + 22 * Math.sin(x / 70 + i); x < 0 ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke(); }
    for (let i = 0; i < 14000; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.05)'; g.fillRect(rnd() * w, rnd() * h, 1.2, 1.2); }
    g.strokeStyle = '#2b2c2d'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8);
  });
  // walnut planks laid horizontally (the column)
  const slatTex = K.canvasTex('l-slat', 128, 512, (g, w, h) => {
    const n = 26, s = h / n;
    for (let i = 0; i < n; i++) {
      const c = 66 + rnd() * 26; g.fillStyle = `rgb(${Math.round(c)},${Math.round(c * 0.6)},${Math.round(c * 0.36)})`; g.fillRect(0, i * s, w, s);
      for (let k = 0; k < 18; k++) { g.fillStyle = `rgba(${rnd() > 0.5 ? '30,14,4' : '190,130,80'},${0.08 + rnd() * 0.1})`; g.fillRect(rnd() * w, i * s + rnd() * s, 20 + rnd() * 70, 0.8); }
      g.fillStyle = '#140b06'; g.fillRect(0, i * s, w, 1.6);
    }
  });
  // stacked ledgestone: thin rows of grey-beige stones, dark joints (rows of 16 px so it tiles)
  const stoneTex = K.canvasTex('l-stone', 512, 512, (g, w, h) => {
    g.fillStyle = '#3a3734'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) {
      let x = -rnd() * 60;
      while (x < w) {
        const rw = 36 + rnd() * 110, c = 120 + rnd() * 70, t = rnd() * 10, dy = rnd() * 2;
        for (const ox of [0, -w]) { g.fillStyle = `rgb(${Math.round(c + t)},${Math.round(c + t * 0.5)},${Math.round(c - 4)})`; g.fillRect(x + ox + 1.5, y + 1 + dy, rw - 3, 13 - dy); g.fillStyle = 'rgba(255,255,255,0.09)'; g.fillRect(x + ox + 1.5, y + 1 + dy, rw - 3, 2); }
        x += rw;
      }
    }
  }, [3, 2]);
  const houndTex = K.canvasTex('l-hound', 64, 64, (g, w, h) => {
    g.fillStyle = '#f1efe9'; g.fillRect(0, 0, w, h); g.fillStyle = '#1f1f1f';
    const P = ['11110001', '11110010', '11110100', '11111000', '00001111', '00010111', '00100111', '01000111'];
    const c = w / 16;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (P[y % 8][x % 8] === '1') g.fillRect(x * c, y * c, c, c);
  }, [3, 3]);
  // black and white zigzag knit (the throw)
  const zigTex = K.canvasTex('l-zig', 128, 128, (g, w, h) => {
    g.fillStyle = '#f3f1ec'; g.fillRect(0, 0, w, h); g.strokeStyle = '#1d1d1d'; g.lineWidth = 6;
    for (let y = -16; y < h + 16; y += 16) { g.beginPath(); for (let x = 0; x <= w; x += 16) g.lineTo(x, y + ((x / 16) % 2 ? 8 : 0)); g.stroke(); }
    for (let i = 0; i < 900; i++) { g.fillStyle = 'rgba(0,0,0,0.05)'; g.fillRect(rnd() * w, rnd() * h, 1, 1); }
  }, [2, 2]);

  // ---------------------------------------------------------------- shell, light
  R.lights('evening', [-4, 3, 2]);
  R.shell({ w: W, d: D, h: H, yaw: -0.32, door: -0.9,
    floor: K.m('#ffffff', { map: floorTex, r: 0.12 }),
    wall: K.m('#ffffff', { map: K.tex.noise('#f0eeea', [3, 2], 0.01), r: 0.9 }),
    ceil: K.m('#ffffff', { map: K.tex.noise('#f5f4f1', [3, 2], 0.008), r: 0.95 }),
    base: '#ecebe7',
    windows: [{ side: 'back', c: 0.05, y: 0.32, w: 1.7, h: 2.05, view: 'dusk', id: 'l_window' }] });
  R.ambient = ['clock'];
  R.hemi.color.set('#ffe6c8'); R.hemi.groundColor.set('#6e5a48'); R.hemi.intensity = 0.55; R.sun.color.set('#ffd8b0'); R.sun.intensity = 0.3;
  const r = R.root;
  const blackM = K.m('#1a1a1c', { r: 0.4, mt: 0.3 });
  const blackGloss = K.m('#0c0c0e', { r: 0.07, mt: 0.25 });
  const whiteGloss = K.m('#f6f6f3', { r: 0.16 });
  const steelM = K.m('#c9ccd0', { mt: 0.9, r: 0.25 });
  const walnut = K.m('#8a5a3a', { map: K.photo('assets/tex/oak.jpg', [1, 1], '#917962'), r: 0.5 });
  const glassM = K.m('#dfeef2', { o: 0.16, r: 0.04 });
  const stoneStep = K.m('#c8c5bf', { map: K.tex.noise('#c8c5bf', [2, 1], 0.04), r: 0.45 });

  // ---------------------------------------------------------------- rug, ottomans (one is the coffee table)
  const cp = K.G(r, -0.15, 0.002, 1.05);
  K.B(cp, 3.4, 0.014, 3.0, K.m('#ffffff', { map: rugTex, r: 1 }), 0, 0, 0);
  R.add('l_carpet', 'carpet', cp, {}, { say: 'the carpet' });
  // big ottoman in front, with the knit throw over one corner
  const ot = K.G(r, 0.6, 0, 2.0, 0.08);
  K.RB(ot, 1.05, 0.38, 0.78, 0.07, ottoM, 0, 0.05, 0);
  for (const [a, b] of [[-0.46, -0.32], [0.46, -0.32], [-0.46, 0.32], [0.46, 0.32]]) K.C(ot, 0.025, 0.02, 0.05, K.m('#2a1a10'), a, 0, b);
  K.merge(ot);
  R.add('l_ottoman', 'ottoman', ot, {}, { say: 'the ottoman' });
  const thr = K.G(ot, 0.16, 0.43, 0.05, -0.5); const thrM = K.m('#ffffff', { map: zigTex, r: 1 });
  K.RB(thr, 0.62, 0.035, 0.5, 0.015, thrM, 0, 0, 0);
  const fold = K.RB(thr, 0.62, 0.36, 0.03, 0.012, thrM, 0, -0.33, 0.25); fold.rotation.x = 0.12;
  K.RB(thr, 0.5, 0.05, 0.16, 0.02, thrM, 0.04, 0.03, -0.12);
  K.merge(thr);
  R.add('l_throw', 'throw-blanket', thr, { take: A.take(thr, V3(0.1, 0.95, 0.65), { labels: ['Grab the throw blanket', 'Fold it back up'], full: true, hide: true }) }, { say: 'the throw blanket' });
  // the square one, nearer the sofa: leather all round, a walnut top to put things on
  const ct = K.G(r, 1.15, 0, 0.6);
  K.RB(ct, 0.86, 0.36, 0.86, 0.06, ottoM, 0, 0.04, 0);
  K.RB(ct, 0.84, 0.035, 0.84, 0.012, walnut, 0, 0.4, 0);
  for (const [a, b] of [[-0.38, -0.38], [0.38, -0.38], [-0.38, 0.38], [0.38, 0.38]]) K.C(ct, 0.025, 0.02, 0.04, K.m('#2a1a10'), a, 0, b);
  K.merge(ct);
  R.add('l_table', 'coffee-table', ct, {}, { say: 'the coffee table' });
  const CT = 0.435;   // top of the coffee table
  const rem = K.G(ct, 0.22, CT, -0.22, 0.4);
  K.RB(rem, 0.05, 0.02, 0.17, 0.01, K.m('#1f2023', { r: 0.4 }), 0, 0, 0); K.C(rem, 0.008, 0.008, 0.004, K.m('#d33'), 0, 0.02, -0.06);
  for (let i = 0; i < 6; i++) K.C(rem, 0.006, 0.006, 0.004, K.m('#8a8f96'), -0.012 + (i % 2) * 0.024, 0.02, -0.02 + Math.floor(i / 2) * 0.025);
  K.merge(rem, [], { vc: true });
  R.add('l_remote', 'remote-control', rem, { take: A.take(rem, V3(0.55, 0.62, 0.15), { labels: ['Pick up the remote', 'Put the remote down'], full: true, rot: { x: -0.6, y: 0, z: 0 } }) }, { say: 'the remote' });
  const book = K.G(ct, -0.2, CT, 0.2, 0.3);
  K.B(book, 0.17, 0.035, 0.24, K.m('#2f6db5', { r: 0.6 }), 0, 0, 0); K.B(book, 0.16, 0.03, 0.23, K.m('#f5f0e4', { r: 0.9 }), 0.006, 0.002, 0);
  R.add('l_book', 'book', book, { take: A.take(book, V3(0.3, 0.95, 0.3), { labels: ['Pick up the book', 'Put the book down'], full: true, rot: { x: -1.0, y: 0, z: 0 } }) }, { say: 'the book' });
  const mag = K.G(ct, -0.18, CT, -0.2, -0.25);
  const magT = K.canvasTex('magazine', 96, 128, (g, w, h) => { g.fillStyle = '#e94f37'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'bold 22px sans-serif'; g.fillText('HOME', 8, 26); g.fillStyle = '#f6d6ad'; g.beginPath(); g.arc(w * 0.55, h * 0.62, 26, 0, Math.PI * 2); g.fill(); g.fillStyle = '#393e41'; g.fillRect(8, h - 22, w - 16, 5); g.fillRect(8, h - 12, w - 36, 5); });
  K.B(mag, 0.2, 0.008, 0.27, K.m('#f5f0e4', { r: 0.8 }), 0, 0, 0); K.P(mag, 0.2, 0.27, K.m('#ffffff', { map: magT, r: 0.5 }), 0, 0.0085, 0, 0, -Math.PI / 2);
  R.add('l_magazine', 'magazine', mag, { take: A.take(mag, V3(-0.1, 0.95, 0.4), { labels: ['Pick up the magazine', 'Put the magazine down'], full: true, rot: { x: -1.0, y: 0, z: 0 } }) }, { say: 'the magazine' });
  const pop = K.G(ct, 0.05, CT, 0.02);
  K.C(pop, 0.1, 0.07, 0.08, K.m('#e0463a', { map: K.tex.stripes('#e0463a', '#ffffff'), r: 0.6 }), 0, 0, 0);
  for (let i = 0; i < 14; i++) { const a = i * 2.4, rr = 0.025 + (i % 4) * 0.018; K.S(pop, 0.02, K.m('#fff4d6', { r: 1 }), Math.cos(a) * rr, 0.08 + (i % 3) * 0.012, Math.sin(a) * rr); }
  K.merge(pop);
  R.add('l_popcorn', 'popcorn', pop, { eat: A.once('Eat some popcorn', (o, eng) => bob(eng, pop, 0.03, 1), { s: 'pop' }) }, { say: 'the popcorn' });
  const cst = K.G(ct, 0.3, CT, 0.08);
  K.C(cst, 0.045, 0.045, 0.006, K.m('#c99a62', { r: 0.95 }), 0, 0, 0); K.C(cst, 0.032, 0.028, 0.1, K.m('#dff4ff', { o: 0.4, r: 0.05 }), 0, 0.006, 0); K.C(cst, 0.029, 0.026, 0.06, K.m('#f2a541', { o: 0.85 }), 0, 0.009, 0);
  R.add('l_coaster', 'coaster', cst, {}, { say: 'the coaster' });
  const bgT = K.canvasTex('boardgame', 128, 128, (g, w, h) => {
    g.fillStyle = '#f6efe0'; g.fillRect(0, 0, w, h); const cols = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f'];
    for (let i = 0; i < 28; i++) { const x = 14 + (i < 7 ? i * 16 : i < 14 ? 100 : i < 21 ? 100 - (i - 14) * 16 : 14), y = 14 + (i < 7 ? 0 : i < 14 ? (i - 7) * 16 : i < 21 ? 100 : 100 - (i - 21) * 16); g.fillStyle = cols[i % 4]; g.fillRect(x - 6, y - 6, 13, 13); }
    g.fillStyle = '#2c3e50'; g.font = 'bold 16px sans-serif'; g.textAlign = 'center'; g.fillText('START', w / 2, h / 2 + 5);
  });
  const bg = K.G(ct, 0.17, CT, 0.24, 0.1);
  K.B(bg, 0.3, 0.012, 0.3, K.m('#ffffff', { map: bgT, r: 0.7 }), 0, 0, 0);
  K.C(bg, 0.012, 0.015, 0.03, K.m('#e74c3c'), -0.05, 0.012, 0.02); K.C(bg, 0.012, 0.015, 0.03, K.m('#3498db'), 0.06, 0.012, -0.04); K.RB(bg, 0.025, 0.025, 0.025, 0.005, K.m('#fbfbfb'), 0.0, 0.012, 0.08);
  const bgLid = K.G(bg, -0.15, 0.012, 0); K.B(bgLid, 0.3, 0.03, 0.3, K.m('#2f6db5', { r: 0.5 }), 0.15, 0, 0);
  K.merge(bg, [], { vc: true });
  R.add('l_boardgame', 'board-game', bg, { open: A.hinge(bgLid, 'z', 2.9, { labels: ['Open the board game', 'Put the lid back on'], s: 'whoosh', sc: 'drawer' }) }, { say: 'the board game', focus: bgLid });

  // ---------------------------------------------------------------- the brown leather sofa (local +x = toward the front of the room, +z = its front)
  const SL = 2.9, SD = 1.06;
  const couch = K.G(r, SX, 0, SZ, -PI / 2);
  K.B(couch, SL - 0.16, 0.07, SD - 0.16, K.m('#24170f', { r: 0.7 }), 0, 0, 0.02);
  K.RB(couch, SL - 0.36, 0.27, SD - 0.06, 0.05, leather, 0, 0.07, 0.02);
  K.RB(couch, SL - 0.36, 0.56, 0.28, 0.1, leather, 0, 0.3, -SD / 2 + 0.15);
  const seatW = (SL - 0.42) / 3;
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * seatW;
    K.RB(couch, seatW - 0.012, 0.17, 0.8, 0.075, leather, x, 0.33, 0.1);
    const bk = K.RB(couch, seatW - 0.02, 0.5, 0.26, 0.12, leather, x, 0.46, -SD / 2 + 0.36); bk.rotation.x = -0.13;
  }
  for (const s of [-1, 1]) {
    K.RB(couch, 0.26, 0.5, SD, 0.1, leather, s * (SL / 2 - 0.13), 0.07, 0);
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, SD, 24), leather); roll.rotation.x = PI / 2; roll.position.set(s * (SL / 2 - 0.14), 0.6, 0); roll.scale.set(1, 1, 0.82); roll.castShadow = true; couch.add(roll);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 12, 0, PI * 2, 0, PI / 2), leather); cap.rotation.x = PI / 2; cap.position.set(s * (SL / 2 - 0.14), 0.6, SD / 2); cap.scale.set(1, 0.35, 0.82); couch.add(cap);
  }
  for (const [a, b] of [[-SL / 2 + 0.12, 0.38], [SL / 2 - 0.12, 0.38], [-SL / 2 + 0.12, -0.38], [SL / 2 - 0.12, -0.38]]) K.C(couch, 0.025, 0.02, 0.07, K.m('#1d140d'), a, 0, b);
  K.merge(couch);
  R.add('l_couch', 'couch', couch, { sit: A.once('Sit on the couch', (o, eng) => { if (eng) { eng.tween(eng.camProxy, { x: 2.35, z: SZ + 0.1, y: 1.1 }, 1000); eng.lookAtPoint(V3(-1.6, 1.05, TZ), 1000); } }, { s: 'whoosh' }) }, { say: 'the couch' });
  // throw pillows: houndstooth, linen, houndstooth
  const cush = K.G(couch);
  const houndM = K.m('#ffffff', { map: houndTex, r: 1 }), linenM = K.m('#ffffff', { map: K.tex.noise('#c4b294', [2, 2], 0.06), r: 1 });
  for (const [x, m, ry] of [[1.02, houndM, -0.25], [0.62, linenM, 0.1], [-0.95, houndM, 0.2], [-0.55, linenM, -0.1]]) {
    const p = K.RB(cush, 0.44, 0.42, 0.15, 0.07, m, x, 0.5, -0.06); p.rotation.set(-0.28, ry, 0);
  }
  R.add('l_cushion', 'cushion', cush, {}, { say: 'the throw pillows' });
  // a grey cat asleep on the middle seat
  const cat = K.G(couch, -0.25, 0.5, 0.18, 0.5); const catM = K.m('#8a8f96', { r: 1 }), catL = K.m('#d9dcdf', { r: 1 });
  K.S(cat, 0.12, catM, 0, 0.065, 0, 1.35, 0.6, 1); K.S(cat, 0.07, catM, 0.15, 0.09, 0.05); K.S(cat, 0.035, catL, 0.2, 0.075, 0.08, 1, 0.8, 0.8);
  for (const s of [-1, 1]) { const ear = K.B(cat, 0.035, 0.035, 0.012, catM, 0.15 + s * 0.03, 0.14, 0.04); ear.rotation.set(0, -0.5, Math.PI / 4); }
  K.T(cat, 0.12, 0.022, catM, -0.02, 0.03, 0.02, Math.PI * 1.1, Math.PI / 2, 0);
  K.merge(cat, [], { vc: true });
  R.add('l_cat', 'cat', cat, { pet: A.once('Pet the cat', (o, eng) => bob(eng, cat, 0.03, 2), { s: 'meow' }) }, { say: 'the cat' });
  // small black side table at the far end of the sofa
  const et = K.G(r, 2.55, 0, -0.05);
  K.B(et, 0.46, 0.025, 0.46, blackM, 0, 0.52, 0); K.B(et, 0.42, 0.02, 0.42, blackM, 0, 0.16, 0);
  for (const [a, b] of [[-0.21, -0.21], [0.21, -0.21], [-0.21, 0.21], [0.21, 0.21]]) K.B(et, 0.022, 0.52, 0.022, blackM, a, 0, b);
  K.C(et, 0.035, 0.03, 0.1, K.m('#dff4ff', { o: 0.4, r: 0.05 }), 0.1, 0.545, 0.05);
  K.B(et, 0.16, 0.04, 0.22, K.m('#c7b79c', { r: 0.8 }), -0.08, 0.545, -0.04);
  K.merge(et);
  R.add('l_endtable', 'end-table', et, {}, { say: 'the end table' });
  // tall black tripod floor lamp behind it, white drum shade
  const fl = K.G(r, 2.85, 0, -0.72);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * PI * 2 + 0.3, leg = K.C(fl, 0.012, 0.014, 1.42, blackM, 0, 0, 0); leg.position.set(Math.cos(a) * 0.17, 0.7, Math.sin(a) * 0.17); leg.rotation.set(Math.sin(a) * 0.14, 0, -Math.cos(a) * 0.14); }
  K.C(fl, 0.03, 0.03, 0.06, blackM, 0, 1.38, 0);
  const flShade = K.m('#f6f1e6', { e: '#ffd8a0', ei: 0, side: true, r: 0.9 }); K.C(fl, 0.2, 0.22, 0.3, flShade, 0, 1.42, 0, 28, true);
  const flL = lampPoint(K, fl, 0, 1.5, 0, '#ffc98a', 5);
  const flGlow = glow(r, 1.6, 1.4, glowTex('l-lampwall', (u, v) => Math.exp(-((u - 0.5) ** 2) * 9 - ((v - 0.45) ** 2) * 10) * 0.7), '#ffc58a', 0.5, RX - 0.01, 1.55, -0.72, 0, -PI / 2);
  flGlow.visible = false;
  R.add('l_lamp', 'floor-lamp', fl, { on: A.power(v => { flL.intensity = v ? 3.5 : 0; flShade.emissiveIntensity = v ? 0.9 : 0; flGlow.visible = v; }) }, { say: 'the floor lamp' });

  // ---------------------------------------------------------------- black TV wall, floating white console, TV
  const tvw = K.G(r);
  const TWX = -0.1;   // right end of the TV wall
  const TWH = 2.36;
  K.B(tvw, TWX - LX, TWH, 0.3, blackGloss, (LX + TWX) / 2, 0, TZ - 0.15);
  const band = K.B(tvw, TWX - LX, H - TWH, 0.02, K.m('#f3ede2', { basic: true, tm: false }), (LX + TWX) / 2, TWH, TZ - 0.15); band.material.color.setRGB(1.05, 0.98, 0.88);
  K.B(tvw, TWX - LX, 0.012, 0.024, K.m('#9a9a9a', { mt: 0.8, r: 0.3 }), (LX + TWX) / 2, TWH + 0.25, TZ - 0.135);
  for (let i = 1; i < 6; i++) K.B(tvw, 0.012, H - TWH, 0.024, K.m('#9a9a9a', { mt: 0.8, r: 0.3 }), LX + i * (TWX - LX) / 6, TWH, TZ - 0.135);
  K.B(tvw, 0.78, 1.7, 0.012, K.m('#151517', { r: 0.05, mt: 0.3 }), LX + 0.55, 0.62, TZ + 0.006);   // black glass cabinet doors, left
  K.B(tvw, 0.006, 1.7, 0.014, K.m('#2a2a2d', { r: 0.2 }), LX + 0.55, 0.62, TZ + 0.012);
  K.B(tvw, 0.5, 2.1, 0.012, K.m('#18191c', { r: 0.04, mt: 0.35 }), TWX - 0.3, 0.45, TZ + 0.006);  // dark glass, right
  K.merge(tvw);
  R.outlet(TWX - 0.75, 0.28, TZ + 0.002, 0, { id: 'l_outlet' });
  const tvs = K.G(r, -1.65, 0.16, TZ + 0.215);
  K.RB(tvs, 2.3, 0.3, 0.42, 0.01, whiteGloss, 0, 0, 0);
  const nicheM = K.m('#121212', { r: 0.7 });
  for (const nx of [-0.62, 0.62]) K.P(tvs, 0.62, 0.17, nicheM, nx, 0.155, 0.2115);
  K.B(tvs, 0.12, 0.006, 0.006, steelM, 0, 0.2, 0.213);
  const tvsGlow = glow(r, 2.6, 0.5, glowTex('l-under', (u, v) => Math.exp(-v * 4) * 0.8), '#ffe2c0', 0.25, -1.65, 0.004, TZ + 0.35, -PI / 2);
  K.merge(tvs);
  R.add('l_tvstand', 'tv-stand', tvs, {}, { say: 'the TV stand' });
  const tv = K.G(r, -1.65, 0.7, TZ + 0.01);
  K.RB(tv, 1.46, 0.84, 0.045, 0.008, K.m('#111214', { r: 0.25, mt: 0.3 }), 0, 0, 0.025);
  const tvScr = screenTex(K, 'tv', 256, 150, (g, w, h, ch, vol, on) => {
    if (!on) { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#24272c'); gr.addColorStop(0.45, '#121417'); gr.addColorStop(1, '#0b0c0e'); g.fillStyle = gr; g.fillRect(0, 0, w, h); return; }
    const pal = [['#3a1f6e', '#c2187a', '#ffe14d'], ['#2d7dd2', '#97cc04', '#f45d01'], ['#1982c4', '#6a4c93', '#f8f9fa'], ['#264653', '#2a9d8f', '#e9c46a']][ch % 4];
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, pal[0]); gr.addColorStop(1, pal[1]); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = pal[2]; g.beginPath(); g.arc(w * 0.68, h * 0.42, 26, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(24, h * 0.3, 90, 6); g.fillRect(24, h * 0.42, 70, 6);
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, h - 26, w, 26); g.fillStyle = '#fff'; g.font = 'bold 15px sans-serif'; g.fillText('CH ' + (ch + 2), 10, h - 9);
    g.fillRect(w - 110, h - 16, vol * 9, 6);
  });
  const tvMat = K.m('#ffffff', { basic: true, map: tvScr.tex, tm: false });
  const screen = K.P(tv, 1.42, 0.8, tvMat, 0, 0.42, 0.049);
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
  // on the console: speaker (right), router (left), game controller
  const spk = K.G(tvs, 0.95, 0.3, 0.02);
  K.RB(spk, 0.13, 0.3, 0.14, 0.03, K.m('#2a2c30', { r: 0.6 }), 0, 0, 0);
  const spkLed = K.C(spk, 0.012, 0.012, 0.004, K.m('#111', { e: '#44aaff', ei: 0 }), 0, 0.26, 0.07); spkLed.rotation.x = Math.PI / 2;
  K.C(spk, 0.045, 0.045, 0.006, K.m('#111'), 0, 0.11, 0.07).rotation.x = Math.PI / 2;
  R.add('l_speaker', 'speaker', spk, {
    on: A.power(v => { spkLed.material.emissiveIntensity = v ? 2 : 0; }, { loop: 'music' }),
    up: A.once('Turn up the volume', (o, eng) => { if (eng) bob(eng, spk, 0.02, 2); }, { s: 'click', needs: o => o.st.on, needsMsg: 'off' }),
    down: A.once('Turn down the volume', (o, eng) => { if (eng) bob(eng, spk, 0.01, 1); }, { s: 'click', needs: o => o.st.on, needsMsg: 'off' }),
  }, { say: 'the speaker' });
  const rt = K.G(tvs, -0.95, 0.3, -0.04);
  K.RB(rt, 0.2, 0.04, 0.13, 0.012, K.m('#f4f4f1', { r: 0.4 }), 0, 0, 0);
  for (const s of [-1, 1]) { const an = K.C(rt, 0.006, 0.006, 0.16, K.m('#2a2a2a'), 0, 0, 0); an.position.set(s * 0.08, 0.1, -0.055); an.rotation.z = s * 0.2; }
  const rLed = K.m('#111', { e: '#38d27a', ei: 1.6 }); for (let i = 0; i < 4; i++) K.B(rt, 0.012, 0.006, 0.004, rLed, -0.045 + i * 0.03, 0.02, 0.066);
  K.merge(rt, [], { vc: true });
  let rOff = 0;
  R.add('l_router', 'router', rt, { restart: A.once('Restart the router', () => { rOff = 2.5; }, { s: 'beep' }) }, { say: 'the router' });
  R.tick((dt, t) => { if (rOff > 0) { rOff -= dt; rLed.emissiveIntensity = rOff > 1.2 ? 0 : (Math.sin(t * 20) > 0 ? 1.6 : 0); } else rLed.emissiveIntensity = Math.sin(t * 6) > -0.7 ? 1.6 : 0.4; });
  const gc = K.G(tvs, -0.5, 0.3, 0.08, 0.4); const gcM = K.m('#2b2d31', { r: 0.45 });
  K.RB(gc, 0.13, 0.03, 0.065, 0.015, gcM, 0, 0, 0); K.S(gc, 0.032, gcM, -0.055, 0.015, 0.02, 1, 0.6, 1.2); K.S(gc, 0.032, gcM, 0.055, 0.015, 0.02, 1, 0.6, 1.2);
  for (const [bx, bc] of [[0.035, '#e74c3c'], [0.05, '#2ecc71'], [0.045, '#3498db']]) K.C(gc, 0.006, 0.006, 0.006, K.m(bc), bx, 0.03, -0.005 + (bc === '#2ecc71' ? -0.012 : 0));
  K.C(gc, 0.009, 0.009, 0.008, K.m('#555'), -0.03, 0.03, 0);
  K.merge(gc, [], { vc: true });
  R.add('l_controller', 'controller', gc, { take: A.take(gc, V3(-0.5, 0.75, 0.6), { labels: ['Pick up the controller', 'Put the controller down'], full: true, rot: { x: -0.7, y: 0, z: 0 } }) }, { say: 'the controller' });

  // ---------------------------------------------------------------- glass staircase behind the TV wall
  const st = K.G(r);
  const STZ = TZ - 0.32 - 0.5, RISE = 0.18, RUN = 0.27;
  for (let i = 0; i < 15; i++) K.B(st, RUN + 0.03, 0.055, 1.0, stoneStep, 0.76 - i * RUN, (i + 1) * RISE - 0.055, STZ);
  const slope = Math.atan2(RISE, RUN);
  const railG = K.G(r);
  const gl = K.B(railG, 1.25, 0.95, 0.012, glassM, 0.38, 0, TZ - 0.33); gl.rotation.z = -slope; gl.position.y = 0.42 + 0.02;
  gl.castShadow = false;
  K.B(st, 0.03, 0.9, 1.0, stoneStep, 0.91, 0, STZ);
  K.merge(st);
  R.add('l_stairs', 'stairs', st, {}, { say: 'the stairs', nofoot: true });
  R.add('l_railing', 'railing', railG, {}, { say: 'the railing', nofoot: true });
  // zebra blinds on the back window (rolled up = open)
  const zebraTex = K.canvasTex('l-zebra', 64, 256, (g, w, h) => { for (let y = 0; y < h; y += 32) { g.fillStyle = '#f3f1ec'; g.fillRect(0, y, w, 18); g.fillStyle = 'rgba(240,238,232,0.55)'; g.fillRect(0, y + 18, w, 14); } }, [1, 4]);
  const bl = K.G(r, 0.05, 0, BZ + 0.09);
  const zebM = K.m('#ffffff', { map: zebraTex, r: 0.9, o: 0.96 });
  const shade = K.G(bl, 0, 2.38, 0); const zb = new THREE.Mesh(new THREE.BoxGeometry(1.78, 2.02, 0.006), zebM); zb.position.y = -1.01; zb.castShadow = true; shade.add(zb);
  K.B(bl, 1.86, 0.09, 0.09, K.m('#f3f1ec', { r: 0.5 }), 0, 2.36, 0.01);
  R.add('l_blinds', 'blinds', bl, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); tw(eng, shade.scale, { y: v ? 0.1 : 1 }, 800, opts); } } }, { say: 'the blinds' });
  shade.scale.y = 1;   // down, as in the picture

  // ---------------------------------------------------------------- open kitchen and dining at the back
  const kit = K.G(r);
  const KX0 = 1.05;   // the kitchen runs from here to the right wall
  K.B(kit, RX - KX0, 0.1, 0.58, K.m('#2a2a2a'), (KX0 + RX) / 2, 0, BZ + 0.3);
  K.B(kit, RX - KX0, 0.8, 0.6, K.m('#e9e8e4', { r: 0.35 }), (KX0 + RX) / 2, 0.1, BZ + 0.3);
  K.B(kit, RX - KX0 + 0.02, 0.04, 0.64, K.m('#d7d4ce', { r: 0.25 }), (KX0 + RX) / 2, 0.9, BZ + 0.32);
  for (let i = 0; i < 4; i++) K.B(kit, 0.5, 0.005, 0.005, steelM, KX0 + 0.3 + i * 0.52, 0.8, BZ + 0.602);
  K.B(kit, RX - KX0, 0.7, 0.36, K.m('#f2f1ed', { r: 0.3 }), (KX0 + RX) / 2 + 0.55, 1.75, BZ + 0.18);
  K.B(kit, 0.62, 2.45, 0.62, K.m('#e9e8e4', { r: 0.35 }), RX - 0.31, 0, BZ + 0.95);
  K.B(kit, 0.56, 0.5, 0.01, K.m('#111', { r: 0.2, mt: 0.4 }), RX - 0.31, 1.0, BZ + 0.64 + 0.62 - 0.31);
  led(kit, RX - KX0 - 0.7, 0.006, 0.01, (KX0 + RX) / 2 + 0.2, 1.395, BZ + 0.34);
  K.merge(kit);
  // round wall clock on the kitchen wall
  const clk = K.G(r, 1.62, 1.72, BZ + 0.02);
  K.C(clk, 0.2, 0.2, 0.04, K.m('#f7f7f5', { r: 0.4 }), 0, 0, 0).rotation.x = Math.PI / 2; clk.children[0].position.set(0, 0, 0.02);
  K.T(clk, 0.2, 0.012, K.m('#8b8f94', { mt: 0.8, r: 0.3 }), 0, 0, 0.04);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; K.B(clk, 0.008, 0.026, 0.005, K.m('#222'), Math.sin(a) * 0.16, Math.cos(a) * 0.16 - 0.013, 0.042); }
  const hh = K.G(clk, 0, 0, 0.046), mh = K.G(clk, 0, 0, 0.05), sh = K.G(clk, 0, 0, 0.054);
  K.B(hh, 0.014, 0.09, 0.004, K.m('#111'), 0, 0, 0); K.B(mh, 0.009, 0.14, 0.004, K.m('#111'), 0, 0, 0); K.B(sh, 0.004, 0.15, 0.004, K.m('#c33'), 0, 0, 0);
  K.merge(clk, [], { vc: true });
  R.add('l_clock', 'clock', clk, {}, { say: 'the clock' });
  R.tick(() => { const d = new Date(); const s = d.getSeconds() + d.getMilliseconds() / 1000, m = d.getMinutes() + s / 60, hr = (d.getHours() % 12) + m / 60; sh.rotation.z = -(s / 60) * Math.PI * 2; mh.rotation.z = -(m / 60) * Math.PI * 2; hh.rotation.z = -(hr / 12) * Math.PI * 2; });
  // glass dining table, white tulip chairs, the plant in the middle; black bar stools at the counter
  const DX = 1.4, DZ = -2.5;
  const dn = K.G(r, DX, 0, DZ);
  K.B(dn, 1.9, 0.02, 0.95, K.m('#cfe3e6', { o: 0.35, r: 0.04 }), 0, 0.74, 0);
  for (const [a, b] of [[-0.8, -0.35], [0.8, -0.35], [-0.8, 0.35], [0.8, 0.35]]) K.B(dn, 0.03, 0.74, 0.03, steelM, a, 0, b);
  const tulipM = K.m('#f7f7f5', { r: 0.25 }), dch = K.G(r, DX, 0, DZ);
  for (const [cx, cz, ry] of [[-0.55, 0.68, PI], [0.55, 0.68, PI], [-0.55, -0.68, 0], [0.55, -0.68, 0], [-1.2, 0, PI / 2], [1.2, 0, -PI / 2]]) {
    const c = K.G(dch, cx, 0, cz, ry);
    K.C(c, 0.2, 0.22, 0.012, tulipM, 0, 0, 0); K.C(c, 0.025, 0.04, 0.42, tulipM, 0, 0, 0);
    const cup = new THREE.Mesh(new THREE.SphereGeometry(0.26, 24, 12, 0, PI * 2, PI * 0.45, PI * 0.42), tulipM); cup.position.set(0, 0.62, 0.02); cup.rotation.x = 0.62; cup.scale.set(1, 1.15, 0.95); c.add(cup);
    K.C(c, 0.22, 0.22, 0.05, K.m('#efe9de', { r: 0.9 }), 0, 0.43, 0);
    flatten(c);
  }
  flatten(dn); K.merge(dn); flatten(dch); K.merge(dch);
  const pl = plant(K, dn, 0, 0.76, 0, 0.75, '#f4f4f2');
  R.add('l_plant', 'plant', pl, {}, { say: 'the plant' });
  R.add('l_dtable', 'table', dn, {}, { say: 'the table', nofoot: true });
  R.add('l_dchairs', 'chair', dch, {}, { say: 'the chairs', nofoot: true });
  const lst = K.G(r);
  for (const sx of [2.3, 2.85]) {
    const s = K.G(lst, sx, 0, BZ + 1.02);
    K.C(s, 0.17, 0.2, 0.02, blackM, 0, 0, 0); K.C(s, 0.02, 0.02, 0.62, steelM, 0, 0, 0);
    K.C(s, 0.2, 0.18, 0.08, K.m('#1f1f21', { r: 0.5 }), 0, 0.62, 0); K.B(s, 0.34, 0.24, 0.05, K.m('#1f1f21', { r: 0.5 }), 0, 0.7, -0.17);
    K.merge(s);
  }
  R.add('l_stools', 'bar-stool', lst, {}, { say: 'the bar stools', nofoot: true });
  // white door at the back of the right wall (to the rest of the house)
  K.B(r, 0.04, 2.1, 0.86, K.m('#f4f2ee', { r: 0.4 }), RX - 0.02, 0, -2.75);
  K.B(r, 0.05, 2.16, 0.98, K.m('#ece9e3', { r: 0.4 }), RX - 0.015, 0, -2.75);
  K.C(r, 0.012, 0.012, 0.12, steelM, RX - 0.07, 1.0, -3.05).rotation.x = PI / 2;
  // white mini-split air conditioner high on the right wall
  const acu = K.G(r, RX - 0.1, 2.3, -0.15, -PI / 2);
  K.RB(acu, 0.86, 0.27, 0.19, 0.05, K.m('#f7f7f4', { r: 0.4 }), 0, 0, 0); K.B(acu, 0.74, 0.012, 0.06, K.m('#e6e6e1', { r: 0.4 }), 0, 0.03, 0.07);
  K.merge(acu);
  R.add('l_ac', 'air-conditioner', acu, {}, { say: 'the air conditioner', nofoot: true });

  // ---------------------------------------------------------------- walnut slat column (light switch, thermostat), lantern with the candle, bubble chair
  const colX = -2.0, colZ = 2.62;
  const colm = K.G(r, colX, 0, colZ);
  K.B(colm, 0.46, H, 0.4, K.m('#ffffff', { map: slatTex, r: 0.55 }), 0, 0, 0);
  K.merge(colm);
  R.add('l_slats', 'wood-slat-wall', colm, {}, { say: 'the wood slat wall' });
  R.lightSwitch(colX + 0.236, 1.15, colZ - 0.07, PI / 2);
  let temp = 70;
  const thT = screenTex(K, 'thermo', 96, 64, (g, w, h, t) => { g.fillStyle = '#0f2733'; g.fillRect(0, 0, w, h); g.fillStyle = '#7fe0ff'; g.font = 'bold 34px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t + '°', w / 2, h / 2 - 4); g.font = '11px sans-serif'; g.fillText('HEAT', w / 2, h - 9); });
  const th = K.G(r, colX + 0.232, 1.09, colZ + 0.1, PI / 2);
  K.RB(th, 0.11, 0.11, 0.022, 0.02, K.m('#f7f7f4', { r: 0.4 }), 0, 0, 0); K.P(th, 0.08, 0.055, K.m('#ffffff', { basic: true, map: thT.tex, tm: false }), 0, 0.06, 0.0115);
  thT.draw(temp);
  R.add('l_thermostat', 'thermostat', th, {
    up: A.once('Turn up the heat', () => { temp = Math.min(78, temp + 2); thT.draw(temp); }, { s: 'beep' }),
    down: A.once('Turn down the heat', () => { temp = Math.max(62, temp - 2); thT.draw(temp); }, { s: 'click' }),
  }, { say: 'the thermostat' });
  // a stainless lantern on the floor by the column, the candle inside
  const lan = K.G(r, -2.55, 0, 3.02, 0.4), lanF = K.G(lan);   // lanF: the steel frame (the lantern); the glass and the candle are the candle
  K.B(lanF, 0.24, 0.025, 0.24, steelM, 0, 0, 0); K.B(lanF, 0.26, 0.03, 0.26, steelM, 0, 0.42, 0);
  for (const [a, b] of [[-0.11, -0.11], [0.11, -0.11], [-0.11, 0.11], [0.11, 0.11]]) K.B(lanF, 0.018, 0.42, 0.018, steelM, a, 0, b);
  K.C(lanF, 0.09, 0.13, 0.08, steelM, 0, 0.45, 0); K.T(lanF, 0.06, 0.008, steelM, 0, 0.6, 0, PI, 0, 0);
  const wax = K.C(lan, 0.045, 0.045, 0.15, K.m('#f7eed8', { r: 0.7 }), 0, 0.025, 0);
  const lanGlass = K.G(lan); for (const [w, d, x, z] of [[0.22, 0.004, 0, 0.11], [0.22, 0.004, 0, -0.11], [0.004, 0.22, 0.11, 0], [0.004, 0.22, -0.11, 0]]) K.B(lanGlass, w, 0.4, d, glassM, x, 0.025, z);
  lanGlass.children.forEach(m => { m.castShadow = false; });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.05, 8), K.m('#ffd27a', { e: '#ffb347', ei: 2.4 })); flame.position.set(0, 0.2, 0); flame.visible = false; lan.add(flame);
  const lanL = lampPoint(K, lan, 0, 0.3, 0, '#ffb066', 2.2);
  K.merge(lan, [wax, lanGlass, flame]); K.merge(lanF);
  R.add('l_lantern', 'lantern', lanF, {}, { say: 'the lantern', nofoot: true });
  R.add('l_candle', 'candle', lan, { on: A.power(v => { flame.visible = v; lanL.intensity = v ? 0.8 : 0; }, { labels: ['Light the candle', 'Blow out the candle'], full: true, s: 'whoosh' }) }, { say: 'the candle', focus: wax });
  R.tick((dt, t) => { if (flame.visible) flame.scale.set(1 + Math.sin(t * 17) * 0.1, 1 + Math.sin(t * 11) * 0.18, 1); });
  // clear bubble chair hung from the ceiling, a grey sheepskin inside (decoration)
  const bcc = K.G(r, -2.6, 0, 1.55);
  const BR = 0.55, BY = 0.98, bdir = V3(0.72, 0.2, 0.66).normalize();
  const bub = new THREE.Mesh(new THREE.SphereGeometry(BR, 40, 26, 0, PI * 2, 0, PI * 0.72), K.m('#eaf3f6', { o: 0.2, r: 0.04, side: true }));
  bub.quaternion.setFromUnitVectors(V3(0, -1, 0), bdir); bub.position.y = BY; bub.castShadow = false; bcc.add(bub);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(BR * Math.sin(PI * 0.72), 0.02, 8, 48), K.m('#dfe9ec', { o: 0.55, r: 0.05 }));
  rim.quaternion.setFromUnitVectors(V3(0, 0, 1), bdir); rim.position.copy(bdir).multiplyScalar(-BR * Math.cos(PI * 0.72)).add(V3(0, BY, 0)); rim.castShadow = false; bcc.add(rim);
  const sheep = K.m('#ffffff', { map: K.tex.noise('#b9b6b1', [3, 3], 0.05), r: 1 });
  K.S(bcc, 0.4, sheep, -0.05, BY - 0.33, -0.04, 1, 0.3, 1); K.S(bcc, 0.36, sheep, -0.22, BY - 0.02, -0.2, 1, 0.78, 0.42);
  K.C(bcc, 0.006, 0.006, H - BY - BR, steelM, 0, BY + BR, 0); K.C(bcc, 0.05, 0.05, 0.02, steelM, 0, H - 0.02, 0); K.C(bcc, 0.04, 0.05, 0.03, steelM, 0, BY + BR - 0.02, 0);
  K.merge(bcc, [bub, rim]);
  R.add('l_hangchair', 'hanging-chair', bcc, {}, { say: 'the hanging chair', nofoot: true, mid: true });

  // ---------------------------------------------------------------- stacked-stone wall: linear fireplace, walnut mantel, firewood niche, warm wall light
  const stoneZ0 = TZ, stoneZ1 = 2.2;
  K.P(r, stoneZ1 - stoneZ0, H, K.m('#ffffff', { map: stoneTex, r: 0.85 }), LX + 0.003, H / 2, (stoneZ0 + stoneZ1) / 2, PI / 2);
  const FPZ = 0.15;
  const fp = K.G(r, LX, 0, FPZ, PI / 2);   // local +z = into the room
  K.B(fp, 1.3, 0.5, 0.02, K.m('#0b0b0b', { r: 0.9 }), 0, 0.33, 0.01);
  K.B(fp, 1.46, 0.07, 0.22, blackM, 0, 0.83, 0.11); K.B(fp, 1.46, 0.07, 0.22, blackM, 0, 0.26, 0.11);
  for (const s of [-1, 1]) K.B(fp, 0.08, 0.64, 0.22, blackM, s * 0.69, 0.26, 0.11);
  K.B(fp, 1.3, 0.025, 0.18, K.m('#2c2c2c', { r: 0.8 }), 0, 0.33, 0.11);
  for (const [lx, lr] of [[-0.25, 0.1], [0.2, -0.12]]) { const lg = K.C(fp, 0.04, 0.045, 0.5, K.m('#4a3a2c', { r: 0.95 }), 0, 0, 0); lg.rotation.z = PI / 2; lg.rotation.y = lr; lg.position.set(lx, 0.395, 0.1); }
  const fpGlass = K.P(fp, 1.3, 0.5, K.m('#cfe3ea', { o: 0.1, r: 0.03 }), 0, 0.58, 0.215); fpGlass.castShadow = false;
  const fire = K.G(fp, 0, 0.36, 0.1); const flameM = K.m('#ffb347', { e: '#ff7a1a', ei: 2.2, o: 0.85 }); const flameM2 = K.m('#ffe28a', { e: '#ffd24a', ei: 2.5, o: 0.8 });
  for (let i = 0; i < 10; i++) { const f = new THREE.Mesh(new THREE.ConeGeometry(0.045 + (i % 2) * 0.025, 0.2 + (i % 3) * 0.06, 8), i % 2 ? flameM : flameM2); f.position.set(-0.54 + i * 0.12, 0.1, (i % 2) * 0.03 - 0.015); fire.add(f); }
  fire.visible = false;
  const fireL = new THREE.PointLight('#ff8a3a', 0, 6, 1.6); fireL.position.set(0, 0.55, 0.7); fp.add(fireL);
  const fireGlow = glow(fp, 1.9, 1.2, glowTex('l-fireglow', (u, v) => Math.exp(-((u - 0.5) ** 2) * 8 - ((v - 0.62) ** 2) * 9) * 0.8), '#ff9a4a', 0.6, 0, 0.75, 0.004);
  fireGlow.visible = false;
  K.merge(fp, [fpGlass, fire]);
  R.add('l_fireplace', 'fireplace', fp, { on: A.power(v => { fire.visible = v; fireL.intensity = v ? 5 : 0; fireGlow.visible = v; }, { labels: ['Light the fireplace', 'Put out the fire'], full: true, loop: 'fire', s: 'whoosh' }) }, { say: 'the fireplace' });
  R.tick((dt, t) => { if (fire.visible) { fire.children.forEach((f, i) => { f.scale.y = 0.8 + Math.sin(t * 9 + i * 1.7) * 0.25; f.position.x = -0.54 + i * 0.12 + Math.sin(t * 5 + i) * 0.01; }); fireL.intensity = 4.4 + Math.sin(t * 13) * 0.6 + Math.sin(t * 7.3) * 0.5; } });
  const mantel = K.G(fp, 0, 1.18, 0.13); K.B(mantel, 1.9, 0.09, 0.26, walnut, 0, 0, 0);
  for (const [px, c] of [[-0.62, '#d9a441'], [0.6, '#6b9ac4']]) { const fr = K.B(mantel, 0.16, 0.22, 0.02, K.m('#2c2a28'), px, 0.09, -0.06); fr.rotation.x = -0.08; K.B(mantel, 0.12, 0.17, 0.005, K.m(c), px, 0.115, -0.047); }
  R.add('l_mantel', 'mantel', mantel, {}, { say: 'the mantel' });
  const vase = K.G(mantel, 0.1, 0.09, 0);
  K.C(vase, 0.05, 0.07, 0.22, K.m('#f1efea', { r: 0.25 }), 0, 0, 0, 20); K.C(vase, 0.035, 0.05, 0.04, K.m('#f1efea', { r: 0.25 }), 0, 0.22, 0);
  for (let i = 0; i < 5; i++) { const a = i * 1.25; K.C(vase, 0.004, 0.004, 0.25, K.m('#3f7a35'), Math.cos(a) * 0.02, 0.24, Math.sin(a) * 0.02); K.S(vase, 0.035, K.m(['#ff6f91', '#ffc75f', '#f9f871', '#ff9671', '#d65db1'][i], { r: 0.8 }), Math.cos(a) * 0.04, 0.5, Math.sin(a) * 0.04); }
  K.merge(vase, [], { vc: true }); K.merge(mantel, [], { vc: true });
  R.add('l_vase', 'vase', vase, {}, { say: 'the vase' });
  // warm wall light above the mantel, washing the stone
  const scn = K.G(r, LX + 0.04, 2.0, FPZ, PI / 2); K.C(scn, 0.07, 0.07, 0.05, K.m('#8a6a44', { mt: 0.8, r: 0.3 }), 0, 0, 0).rotation.x = PI / 2; K.merge(scn);
  R.add('l_sconce', 'wall-sconce', scn, {}, { say: 'the wall sconce', nofoot: true });
  glow(r, 1.5, 1.9, glowTex('l-sconce', (u, v) => { const d = Math.hypot((u - 0.5) * 1.3, (v - 0.35) * 1.0); return Math.exp(-d * d * 9) * 0.85; }), '#ffb066', 0.75, LX + 0.006, 1.7, FPZ, 0, PI / 2);
  // firewood stacked in a niche in the stone, between the fireplace and the TV wall
  const fw = K.G(r, LX, 0, -1.02, PI / 2);
  K.B(fw, 0.46, 0.92, 0.04, K.m('#1c1a18', { r: 0.9 }), 0, 0.12, 0.02);
  for (const [w, h, x, y] of [[0.5, 0.04, 0, 0.08], [0.5, 0.04, 0, 1.04], [0.04, 1.0, -0.23, 0.08], [0.04, 1.0, 0.23, 0.08]]) K.B(fw, w, h, 0.3, blackM, x, y, 0.15);
  for (let row = 0; row < 7; row++) for (let c = 0; c < 3; c++) { const lg = K.C(fw, 0.055, 0.055, 0.26, K.m(['#6b4a2e', '#5a3a22', '#7a5636'][(row + c) % 3], { r: 0.95 }), 0, 0, 0); lg.rotation.x = PI / 2; lg.position.set(-0.13 + c * 0.13 + (row % 2) * 0.03, 0.18 + row * 0.12, 0.16); }
  K.merge(fw);
  R.add('l_firewood', 'firewood', fw, { log: A.once('Put a log on the fire', (o, eng) => { if (eng) { bob(eng, fw, 0.03, 1); setTimeout(() => eng.act('l_fireplace', 'on', true), 350); } }, { s: 'drawer' }) }, { say: 'the firewood' });

  // ---------------------------------------------------------------- right wall: the picture over the sofa
  const pic = K.G(r, RX - 0.025, 1.72, SZ, -PI / 2);
  K.B(pic, 1.1, 0.76, 0.035, K.m('#1c1c1c', { r: 0.4 }), 0, 0, 0);
  const art = K.canvasTex('art', 256, 180, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#f7c59f'); gr.addColorStop(1, '#2a9d8f'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#e76f51'; g.beginPath(); g.arc(180, 60, 28, 0, 7); g.fill(); g.fillStyle = '#264653'; g.beginPath(); g.moveTo(0, h); g.lineTo(90, 70); g.lineTo(170, h); g.fill(); g.fillStyle = '#3d6b5e'; g.beginPath(); g.moveTo(90, h); g.lineTo(190, 95); g.lineTo(w, h); g.fill(); });
  K.P(pic, 1.0, 0.66, K.m('#ffffff', { map: art, r: 0.8 }), 0, 0.38, 0.0185);
  R.add('l_picture', 'picture', pic, {}, { say: 'the picture' });

  // ---------------------------------------------------------------- the front of the room (behind the picture's camera): armchair, bookshelf, coat rack, guitar, dog
  const ac = K.G(r, 2.68, 0, 3.86, -2.3);
  K.B(ac, 0.8, 0.07, 0.74, K.m('#24170f', { r: 0.7 }), 0, 0, 0);
  K.RB(ac, 0.62, 0.3, 0.8, 0.05, leather, 0, 0.07, 0.02); K.RB(ac, 0.6, 0.16, 0.62, 0.07, leather, 0, 0.36, 0.1);
  const acb = K.RB(ac, 0.62, 0.5, 0.24, 0.1, leather, 0, 0.36, -0.3); acb.rotation.x = -0.12;
  for (const s of [-1, 1]) { K.RB(ac, 0.2, 0.44, 0.84, 0.08, leather, s * 0.4, 0.07, 0); const rl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.84, 20), leather); rl.rotation.x = PI / 2; rl.position.set(s * 0.4, 0.52, 0); rl.scale.set(1, 1, 0.9); ac.add(rl); }
  K.merge(ac);
  R.add('l_armchair', 'armchair', ac, { sit: A.once('Sit in the armchair', (o, eng) => { if (eng) { eng.tween(eng.camProxy, { x: 2.6, z: 3.75, y: 1.1 }, 1000); eng.lookAtPoint(V3(-1.65, 1.05, TZ), 1000); } }, { s: 'whoosh' }) }, { say: 'the armchair' });
  const bsh = cabinetBox(K, r, 1.35, 0, FZ - 0.2, 1.1, 2.0, 0.36, '#6e4a30', { shelves: 5, ry: PI });
  for (let i = 0; i < 5; i++) books(K, bsh, 0, i * 0.4 + 0.02, 0.02, 14, 0.95);
  R.add('l_bookshelf', 'bookshelf', bsh, {}, { say: 'the bookshelf' });
  const cr = K.G(r, -1.85, 0, FZ - 0.35); const crM = K.m('#3a2a1f', { r: 0.6 });
  K.C(cr, 0.025, 0.03, 1.75, crM, 0, 0, 0); K.S(cr, 0.04, crM, 0, 1.77, 0);
  for (let i = 0; i < 2; i++) { const ft = K.B(cr, 0.55, 0.03, 0.05, crM, 0, 0, 0); ft.rotation.y = i * Math.PI / 2; }
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.4; const hkk = K.C(cr, 0.012, 0.012, 0.16, crM, 0, 0, 0); hkk.position.set(Math.cos(a) * 0.07, 1.62, Math.sin(a) * 0.07); hkk.rotation.set(Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9); }
  K.merge(cr);
  R.add('l_coatrack', 'coat-rack', cr, {}, { say: 'the coat rack' });
  const coat = K.G(cr, -0.12, 1.64, -0.06, 0.9); const coatM = K.m('#6b7a4a', { r: 0.95 });
  K.RB(coat, 0.42, 0.86, 0.12, 0.05, coatM, 0, -0.95, 0); K.RB(coat, 0.22, 0.14, 0.1, 0.04, K.m('#5b683e', { r: 0.95 }), 0, -0.14, 0.02);
  for (const s of [-1, 1]) { const sl = K.RB(coat, 0.1, 0.72, 0.1, 0.04, coatM, s * 0.25, -0.88, 0); sl.rotation.z = s * 0.1; }
  for (const s of [-1, 1]) { const lp = K.B(coat, 0.07, 0.3, 0.01, K.m('#5b683e', { r: 0.95 }), s * 0.05, -0.42, 0.062); lp.rotation.z = -s * 0.25; }
  K.B(coat, 0.3, 0.05, 0.13, K.m('#5b683e', { r: 0.95 }), 0, -0.58, 0);
  for (let i = 0; i < 3; i++) K.C(coat, 0.012, 0.012, 0.006, K.m('#2a2a2a'), 0.0, -0.3 - i * 0.18, 0.062).rotation.x = Math.PI / 2;
  K.merge(coat);
  R.add('l_coat', 'coat', coat, { take: A.take(coat, V3(0.6, 1.6, -0.9), { labels: ['Put on your coat', 'Hang up your coat'], full: true, hide: true }) }, { say: 'the coat' });
  const umb = K.G(cr, 0.12, 1.6, 0.06); const umbM = K.m('#2f6db5', { r: 0.6 });
  K.T(umb, 0.035, 0.008, K.m('#3a2416'), 0, 0, 0, Math.PI, 0, 0); K.C(umb, 0.007, 0.007, 0.15, K.m('#3a2416'), 0.035, -0.15, 0);
  K.C(umb, 0.012, 0.06, 0.55, umbM, 0.035, -0.72, 0).rotation.x = Math.PI; umb.children[umb.children.length - 1].position.set(0.035, -0.45, 0);
  K.C(umb, 0.004, 0.004, 0.1, K.m('#c9ced3', { mt: 0.8 }), 0.035, -0.82, 0);
  R.add('l_umbrella', 'umbrella', umb, { take: A.take(umb, V3(0.6, 1.2, -1.0), { labels: ['Take the umbrella', 'Hang the umbrella back up'], full: true, hide: true }) }, { say: 'the umbrella' });
  const gt = K.G(r, LX + 0.13, 0, FZ - 0.6, PI / 2); const gtt = K.G(gt); gtt.rotation.x = -0.17;
  const gM = K.m('#c46a2c', { r: 0.4 }), gN = K.m('#3a2416', { r: 0.5 });
  K.S(gtt, 0.2, gM, 0, 0.24, 0, 1, 1, 0.3); K.S(gtt, 0.155, gM, 0, 0.5, 0, 1, 1, 0.3); K.C(gtt, 0.055, 0.055, 0.005, K.m('#1d1d1f'), 0, 0, 0).position.set(0, 0.45, 0.061);
  gtt.children[gtt.children.length - 1].rotation.x = Math.PI / 2;
  K.B(gtt, 0.05, 0.5, 0.03, gN, 0, 0.62, 0); K.B(gtt, 0.07, 0.13, 0.025, gN, 0, 1.12, 0); K.B(gtt, 0.1, 0.02, 0.02, gN, 0, 0.25, 0.06);
  K.merge(gtt);
  R.add('l_guitar', 'guitar', gt, { play: A.once('Play the guitar', (o, eng) => { if (eng) wiggle(eng, gtt, 'z', 0.03, 3, 90); }, { s: 'strum' }) }, { say: 'the guitar' });
  const db = K.G(r, 0.4, 0, FZ - 0.55);
  K.C(db, 0.38, 0.4, 0.08, K.m('#8a8580', { r: 1 }), 0, 0, 0); K.T(db, 0.33, 0.07, K.m('#9a958f', { r: 1 }), 0, 0.12, 0, Math.PI * 2, Math.PI / 2, 0);
  K.merge(db);
  R.add('l_dogbed', 'dog-bed', db, {}, { say: 'the dog bed' });
  const dog = K.G(db, 0, 0.1, 0, 0.6); const dogM = K.m('#d9a05b', { r: 0.95 }), dogD = K.m('#a8743a', { r: 0.95 });
  K.S(dog, 0.14, dogM, 0, 0.1, 0, 1.6, 0.75, 0.9); K.S(dog, 0.085, dogM, 0.22, 0.14, 0.04); K.S(dog, 0.045, dogM, 0.3, 0.12, 0.06, 1.2, 0.8, 0.9);
  K.S(dog, 0.014, K.m('#1d1d1f'), 0.35, 0.13, 0.07); K.S(dog, 0.008, K.m('#1d1d1f'), 0.27, 0.17, 0.1); K.S(dog, 0.008, K.m('#1d1d1f'), 0.29, 0.17, 0.02);
  for (const s of [-1, 1]) { const ear = K.RB(dog, 0.05, 0.1, 0.02, 0.01, dogD, 0.2, 0.12, 0.04 + s * 0.075); ear.rotation.x = s * 0.3; }
  for (const [lx, lz] of [[0.14, 0.1], [0.16, -0.05]]) K.RB(dog, 0.14, 0.05, 0.05, 0.02, dogM, lx + 0.06, 0.02, lz);
  K.merge(dog, [], { vc: true });
  const tail = K.G(dog, -0.2, 0.12, 0); const tl = K.C(tail, 0.018, 0.012, 0.16, dogM, 0, 0, 0); tl.rotation.z = 1.2;
  let wag = 0;
  R.add('l_dog', 'dog', dog, { pet: A.once('Pet the dog', (o, eng) => { wag = 2.2; if (eng) bob(eng, dog, 0.03, 1); }, { s: 'bark' }) }, { say: 'the dog' });
  R.tick((dt, t) => { if (wag > 0) { wag -= dt; tail.rotation.y = Math.sin(t * 22) * 0.6; } else tail.rotation.y = 0; dog.scale.y = 1 + Math.sin(t * 2) * 0.02; });

  // ---------------------------------------------------------------- toys on the rug: puzzle, building blocks
  const pzT = K.canvasTex('puzzle', 128, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#8ecae6'); gr.addColorStop(1, '#219ebc'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffb703'; g.beginPath(); g.arc(90, 34, 16, 0, Math.PI * 2); g.fill(); g.fillStyle = '#2a9d8f'; g.fillRect(0, 88, w, 40);
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 2; for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32, h); g.stroke(); g.beginPath(); g.moveTo(0, i * 32); g.lineTo(w, i * 32); g.stroke(); }
    g.fillStyle = '#c9b48f'; g.fillRect(64, 64, 64, 32); g.fillRect(96, 96, 32, 32);
  });
  const pz = K.G(r, -1.25, 0.014, 0.45, 0.2);
  K.B(pz, 0.42, 0.008, 0.42, K.m('#ffffff', { map: pzT, r: 0.8 }), 0, 0, 0);
  for (const [px, pz_, pr] of [[0.3, 0.05, 0.4], [0.28, -0.15, 1.1], [0.36, 0.2, 2.0]]) { const pc = K.B(pz, 0.1, 0.01, 0.1, K.m('#f0b33c', { r: 0.8 }), px, 0, pz_); pc.rotation.y = pr; }
  K.merge(pz);
  R.add('l_puzzle', 'puzzle', pz, { piece: A.once('Put in a piece', (o, eng) => bob(eng, pz, 0.02, 1), { s: 'tick' }) }, { say: 'the puzzle' });
  const blk = K.G(r, -1.6, 0.014, 1.6); const bCols = ['#e74c3c', '#f1c40f', '#3498db', '#2ecc71', '#9b59b6'];
  const blocks = bCols.map((c, i) => { const b = K.G(blk, 0, i * 0.08, 0, i * 0.3); K.B(b, 0.08, 0.08, 0.08, K.m(c, { r: 0.5 }), 0, 0, 0); return { b, home: { x: 0, y: i * 0.08, z: 0 }, fall: { x: 0.12 + i * 0.07, y: 0, z: (i % 2 ? 0.1 : -0.08) + i * 0.02 } }; });
  R.add('l_blocks', 'building-blocks', blk, { down: { type: 'toggle', labels: ['Knock down the tower', 'Build the tower again'], full: true, apply(v, o, eng, opts) {
    snd(eng, opts, v ? 'kick' : 'pop');
    blocks.forEach(({ b, home, fall }, i) => { const t = v ? fall : home; tw(eng, b.position, t, 350 + i * 60, opts); tw(eng, b.rotation, { x: v ? (i % 2 ? 1.57 : 0) : 0, z: v ? (i % 2 ? 0 : 1.57) : 0 }, 350 + i * 60, opts); });
  } } }, { say: 'the building blocks' });

  // ---------------------------------------------------------------- ceiling: lit cove over the sitting area, recessed spots, round cove and pendant over the table (the light)
  const coveM = K.m('#f5f4f1', { r: 0.9 });
  const CX0 = -2.45, CX1 = 1.95, CZ0 = -1.2, CZ1 = 3.05, BW = 0.34;
  const cove = K.G(r);
  for (const [w, d, x, z] of [[BW, CZ1 - CZ0 + 2 * BW, CX0 - BW / 2, (CZ0 + CZ1) / 2], [BW, CZ1 - CZ0 + 2 * BW, CX1 + BW / 2, (CZ0 + CZ1) / 2], [CX1 - CX0, BW, (CX0 + CX1) / 2, CZ0 - BW / 2], [CX1 - CX0, BW, (CX0 + CX1) / 2, CZ1 + BW / 2]]) K.B(cove, w, 0.1, d, coveM, x, H - 0.1, z);
  for (const [w, d, x, z] of [[0.012, CZ1 - CZ0, CX0 + 0.004, (CZ0 + CZ1) / 2], [0.012, CZ1 - CZ0, CX1 - 0.004, (CZ0 + CZ1) / 2], [CX1 - CX0, 0.012, (CX0 + CX1) / 2, CZ0 + 0.004], [CX1 - CX0, 0.012, (CX0 + CX1) / 2, CZ1 - 0.004]]) led(cove, w, 0.008, d, x, H - 0.098, z);
  K.merge(cove);
  const coveGlow = glow(r, CX1 - CX0, CZ1 - CZ0, glowTex('l-covewash', (u, v) => 0.7 * Math.max(Math.exp(-u * 9), Math.exp(-(1 - u) * 9), Math.exp(-v * 9), Math.exp(-(1 - v) * 9))), '#ffc68f', 0.55, (CX0 + CX1) / 2, H - 0.003, (CZ0 + CZ1) / 2, PI / 2);
  const lightsG = K.G(r);
  const lensM = K.m('#fff4e0', { basic: true, tm: false });
  let mainSpot = null;
  for (const [x, z] of [[-0.25, 0.9], [-1.7, -0.3], [1.2, -0.3], [-1.7, 2.2], [1.2, 2.2], [2.7, 0.3], [2.7, 2.3], [-0.6, -3.3], [2.3, -3.6], [0.3, -3.6], [-2.3, 3.75], [1.2, 3.75], [-2.8, 0.15]]) {
    const sp = K.G(lightsG, x, H, z);
    const rg = K.C(sp, 0.055, 0.055, 0.006, K.m('#dcd9d3', { r: 0.4 }), 0, -0.006, 0, 24); rg.castShadow = false;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.038, 24), lensM); lens.rotation.x = PI / 2; lens.position.y = -0.008; sp.add(lens);
    if (!mainSpot) mainSpot = rg;
  }
  // round recessed cove over the dining table, glowing amber, a white dome pendant below it
  const rc = K.G(r, DX, H, DZ);
  K.T(rc, 0.66, 0.05, coveM, 0, -0.05, 0, PI * 2, PI / 2, 0);
  const ringLedM = K.m('#ffd9a8', { basic: true, tm: false }).clone(); ringLedM.color.setRGB(2.2, 1.5, 0.85);
  const rcLed = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.008, 6, 80), ringLedM); rcLed.rotation.x = PI / 2; rcLed.position.y = -0.03; rc.add(rcLed);
  const rcGlow = glow(r, 1.6, 1.6, glowTex('l-roundcove', (u, v) => { const d = Math.hypot(u - 0.5, v - 0.5) * 2; return d < 0.78 ? 0.55 - d * 0.12 : 0.46 * Math.exp(-(d - 0.78) / 0.07); }), '#ffa25a', 0.6, DX, H - 0.002, DZ, PI / 2);
  const pend = K.G(lightsG, DX, H, DZ);
  K.C(pend, 0.003, 0.003, H - 1.68 - 0.24, K.m('#d9d9d9'), 0, -(H - 1.68 - 0.24) - 0.0, 0);
  pend.children[0].position.y = -(H - 1.68 - 0.24) / 2;
  const domeM = K.m('#f7f7f5', { r: 0.3, side: true });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.26, 32, 14, 0, PI * 2, 0, PI / 2), domeM); dome.position.y = -(H - 1.68); pend.add(dome);
  const bulbM = K.m('#fff0d8', { basic: true, tm: false }).clone();
  const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.2, 28), bulbM); bulb.rotation.x = PI / 2; bulb.position.y = -(H - 1.68) + 0.01; pend.add(bulb);
  K.merge(lightsG, [pend]);
  const mainL = new THREE.PointLight('#ffd2a0', 0, 10, 1.5); mainL.position.set(-0.3, H - 0.5, 0.9); r.add(mainL);
  const dinL = new THREE.PointLight('#ffc890', 0, 6, 1.6); dinL.position.set(DX, 1.4, DZ); r.add(dinL);
  const hemi = R.hemi, hemiBase = hemi.intensity;
  R.add('l_light', 'ceiling-light', lightsG, { on: A.power(v => {
    mainL.intensity = v ? 11 : 0; dinL.intensity = v ? 4 : 0; coveGlow.visible = rcGlow.visible = v; hemi.intensity = hemiBase * (v ? 1.25 : 1);
    if (v) { lensM.color.setRGB(2.6, 2.3, 1.9); bulbM.color.setRGB(2.2, 1.9, 1.5); ringLedM.color.setRGB(2.2, 1.5, 0.85); } else { lensM.color.set('#55524d'); bulbM.color.set('#8a8783'); ringLedM.color.set('#5a554f'); }
    const sw = byId('l_switch'); if (sw) { sw.st.on = v; sw.flip && sw.flip(v); }
  }) }, { say: 'the light', labelY: H - 0.35, whole: pend });

  // smoke detector on the ceiling
  const sd = K.G(r, 0.5, H, 0.4);
  K.C(sd, 0.075, 0.075, 0.035, K.m('#fbfbf8', { r: 0.5 }), 0, -0.035, 0); K.C(sd, 0.05, 0.05, 0.008, K.m('#eceae4', { r: 0.5 }), 0, -0.043, 0);
  const sdLed = K.m('#300', { e: '#ff2d2d', ei: 0 }); K.S(sd, 0.006, sdLed, 0.04, -0.04, 0.02);
  R.add('l_smoke', 'smoke-detector', sd, { test: A.once('Test the smoke detector', (o, eng) => { sdLed.emissiveIntensity = 2.5; setTimeout(() => { sdLed.emissiveIntensity = 0; }, 1500); }, { s: 'beep' }) }, { say: 'the smoke detector', labelY: 2.45 });
  R.cfg.p = 'l';
  R.startStates = { l_light: { on: true } };
}

// ================================================================ HOME OFFICE
// A home office laid out after two reference pictures: a thick white marble desk on a marble pedestal in the middle,
// a white high-back chair with a tan leather headrest behind it and two grey guest chairs on tan wooden star bases in
// front; along the left wall a black-framed shelf unit with marble backs, walnut doors and LED strips over a black base
// with a marble top; along the back wall walnut paneling, white blinds over a wide window and a floating marble counter
// (the computer corner) with a black cabinet and walnut drawers under it; a linear black LED pendant over the desk,
// square double spotlights in the ceiling and large grey porcelain floor tiles. What the pictures do not show (the
// whiteboard, the calendar, the bulletin board, the diploma, the fan) is on the side and front walls, in the same style.
// Every object, word and action of the earlier office is still here.
function office(K, R) {
  const { THREE } = K, PI = Math.PI, rnd = K.rnd;
  const H = 2.7, W = 4.6, D = 4.4, LX = -W / 2, RX = W / 2, BZ = -D / 2, FZ = D / 2;
  const CT = 0.78;                          // top of the marble counter and of the base under the shelves
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const byId = id => R.objects.find(o => o.id === id);
  const { glowTex, down, glow, led } = glowKit(K);
  const flatten = (g, skip = []) => {
    g.updateMatrixWorld(true); const ms = [];
    g.traverse(o => { if (o.isMesh && o.parent !== g && !skip.includes(o.parent)) ms.push(o); });
    for (const me of ms) g.attach(me);
    for (const c of [...g.children]) if (!c.isMesh && !c.isLight && !skip.includes(c) && !c.children.length) g.remove(c);
    return g;
  };

  // ---------------------------------------------------------------- textures
  // large light grey porcelain tiles, one 1.4 m tile per texture, a soft cloudy surface, thin grout
  const floorTex = K.canvasTex('o-tile', 512, 512, (g, w, h) => {
    g.fillStyle = '#8e8d89'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { const x = rnd() * w, y = rnd() * h, rr = 10 + rnd() * 40, c = rnd() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(80,80,78,0.035)'; g.fillStyle = c; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); }
    for (let i = 0; i < 9000; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.05)'; g.fillRect(rnd() * w, rnd() * h, 1, 1); }
    g.fillStyle = '#76756f'; g.fillRect(0, 0, w, 1.5); g.fillRect(0, 0, 1.5, h);
  }, [4, 4]);
  
  // grey geometric wallpaper (quarter circles), above the shelves
  const geoTex = K.canvasTex('o-geo', 256, 256, (g, w, h) => {
    const s = w / 4, cols = ['#7b7a77', '#8e8d8a', '#a3a29f', '#6c6b69', '#b3b2af'];
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const k = (x * 7 + y * 3) % 5; g.fillStyle = cols[k]; g.fillRect(x * s, y * s, s, s);
      g.fillStyle = cols[(k + 2) % 5]; const q = (x + y * 3) % 4, cx = x * s + (q % 2) * s, cy = y * s + (q > 1 ? s : 0);
      g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, s, 0, PI * 2); g.save(); g.clip(new Path2D(`M${x * s} ${y * s}h${s}v${s}h${-s}z`)); g.fill(); g.restore();
    }
    for (let i = 0; i < 5000; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)'; g.fillRect(rnd() * w, rnd() * h, 1, 1); }
  }, [8, 0.5]);
  // white calacatta marble: wandering grey veins, a wide soft stroke under a thin dark one
  const marbleTex = K.canvasTex('o-marble', 1024, 1024, (g, w, h) => {
    g.fillStyle = '#f3f2ef'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { g.fillStyle = 'rgba(200,200,204,0.05)'; g.beginPath(); g.arc(rnd() * w, rnd() * h, 30 + rnd() * 90, 0, 7); g.fill(); }
    const vein = (x, y, a, len, wd, depth) => {
      const pts = [[x, y]];
      for (let i = 0; i < len; i++) { a += (rnd() - 0.5) * 0.22 + (rnd() < 0.08 ? (rnd() - 0.5) * 0.9 : 0); x += Math.cos(a) * 12; y += Math.sin(a) * 12; pts.push([x, y]);
        if (depth < 1 && rnd() < 0.03) vein(x, y, a + (rnd() - 0.5) * 1.6, len * 0.35, wd * 0.6, depth + 1); }
      for (const [lw, c] of [[wd * 5, 'rgba(150,150,156,0.10)'], [wd * 2.2, 'rgba(125,125,132,0.22)'], [wd, 'rgba(95,96,104,0.55)']]) {
        g.lineWidth = lw; g.strokeStyle = c; g.lineJoin = g.lineCap = 'round'; g.beginPath(); pts.forEach(([px, py], i) => i ? g.lineTo(px, py) : g.moveTo(px, py)); g.stroke(); }
    };
    for (let i = 0; i < 3; i++) vein(-30, h * (0.15 + i * 0.3 + rnd() * 0.1), -0.5 + rnd() * 0.5, 110, 1.6 + rnd() * 1.4, 0);
    for (let i = 0; i < 3; i++) vein(rnd() * w, -20, 1.0 + rnd() * 0.5, 60, 0.7 + rnd() * 0.6, 1);
    for (let i = 0; i < 4000; i++) { g.fillStyle = 'rgba(0,0,0,0.03)'; g.fillRect(rnd() * w, rnd() * h, 1, 1); }
  });
  // white venetian blinds, light coming through between the slats
  const blindTex = K.canvasTex('o-blinds', 64, 512, (g, w, h) => {
    for (let y = 0; y < h; y += 16) { const gr = g.createLinearGradient(0, y, 0, y + 16); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.55, '#ecebe7'); gr.addColorStop(0.8, '#bdbcb8'); gr.addColorStop(0.86, '#77767a'); gr.addColorStop(0.92, '#fffdf6'); gr.addColorStop(1, '#ffffff'); g.fillStyle = gr; g.fillRect(0, y, w, 16); }
  }, [1, 2]);

  // ---------------------------------------------------------------- shell, light
  R.lights('day', [-3, 5, 4]);
  R.shell({ w: W, d: D, h: H, yaw: 0.2, door: 0.75,
    floor: K.m('#ffffff', { map: floorTex, r: 0.35 }),
    wall: K.m('#ffffff', { map: K.tex.noise('#d6d4d0', [3, 2], 0.012), r: 0.9 }),
    ceil: K.m('#ffffff', { map: K.tex.noise('#e4e3e0', [3, 2], 0.008), r: 0.95 }),
    base: '#dcdad5',
    windows: [{ side: 'back', c: 0.95, y: 0.85, w: 2.3, h: 1.45, view: 'city', id: 'o_window' }] });
  R.ambient = ['clock', 'city'];
  R.hemi.color.set('#fff1e0'); R.hemi.groundColor.set('#6a645c'); R.hemi.intensity = 0.34; R.sun.intensity = 0.18; R.envIntensity = 0.24;   // softer than daylight: the LED strips and the pendant carry the room
  const r = R.root;
  const blackM = K.m('#1b1b1d', { r: 0.45, mt: 0.3 });
  const steel = K.m('#c9ced3', { mt: 0.85, r: 0.3 }), black = K.m('#1e1f22', { r: 0.4 });
  const walnut = K.m('#a2826a', { map: K.photo('assets/tex/oak.jpg', [1, 1], '#917962'), r: 0.5 });
  const marble = K.m('#ffffff', { map: marbleTex, r: 0.2 });
  const tanWood = K.m('#b9814f', { r: 0.5 });
  const tanLeather = K.m('#b68a63', { r: 0.55 });
  const whiteFab = K.m('#ffffff', { map: K.tex.noise('#ebe8e2', [3, 3], 0.05), r: 1 });
  const greyFab = K.m('#ffffff', { map: K.tex.noise('#a8a6a2', [3, 3], 0.06), r: 1 });

  // ---------------------------------------------------------------- back wall: walnut paneling around the window, white blinds, lit soffit
  const WX0 = 0.95 - 1.15 - 0.07, WX1 = 0.95 + 1.15 + 0.07, WY1 = 0.85 + 1.45 + 0.06, SOF = 2.48;
  const pan = K.G(r);
  for (const [x0, x1, y0, y1] of [[LX, WX0, 0, SOF], [WX1, RX, 0, SOF], [WX0, WX1, 0, 0.79], [WX0, WX1, WY1, SOF]]) K.B(pan, x1 - x0, y1 - y0, 0.02, walnut, (x0 + x1) / 2, y0, BZ + 0.01);
  for (let x = LX + 0.3; x < RX; x += 0.3) if (x < WX0 || x > WX1) K.B(pan, 0.004, SOF, 0.022, K.m('#3e2516'), x, 0, BZ + 0.011);
  K.merge(pan);
  const sof = K.G(r); K.B(sof, W, H - SOF, 0.34, K.m('#f3f2ef', { r: 0.9 }), 0, SOF, BZ + 0.17);
  led(sof, W - 0.1, 0.008, 0.02, 0, SOF - 0.004, BZ + 0.33); K.merge(sof);
  const bl = K.G(r, 0.95, 0, BZ + 0.11);
  const blindM = K.m('#ffffff', { map: blindTex, e: '#fff7ea', ei: 0.12, r: 0.7 });
  K.B(bl, 2.46, 0.06, 0.06, K.m('#f4f3ef', { r: 0.5 }), 0, SOF - 0.06, 0);
  const blinds = K.P(bl, 2.4, SOF - 0.06 - 0.84, blindM, 0, 0.84 + (SOF - 0.06 - 0.84) / 2, 0);
  blinds.raycast = () => {};   // taps go through the blinds to the window
  K.B(bl, 2.4, 0.02, 0.04, K.m('#f4f3ef', { r: 0.5 }), 0, 0.83, 0);
  // a narrow second window by the corner, its blinds down
  K.B(bl, 0.5, 0.06, 0.06, K.m('#f4f3ef', { r: 0.5 }), -2.62, SOF - 0.06, 0);
  K.P(bl, 0.46, SOF - 0.06 - 0.84, blindM, -2.62, 0.84 + (SOF - 0.06 - 0.84) / 2, -0.005);
  K.merge(bl, [blinds]);
  const coveGlow = glow(r, W - 0.2, 1.5, glowTex('o-cove', down(5)), '#ffd9a8', 0.55, 0, SOF - 0.75, BZ + 0.125);

  // ---------------------------------------------------------------- floating marble counter along the window (the computer corner)
  const ctr = K.G(r);
  K.B(ctr, W, 0.045, 0.52, marble, 0, CT - 0.045, BZ + 0.26);
  K.B(ctr, W, 0.07, 0.03, marble, 0, CT - 0.07, BZ + 0.505);
  // black cabinet in the corner, with an open niche
  K.B(ctr, 0.9, CT - 0.07, 0.5, blackM, LX + 0.45, 0, BZ + 0.25);
  K.B(ctr, 0.5, 0.3, 0.02, K.m('#0f0f10', { r: 0.6 }), LX + 0.6, 0.25, BZ + 0.501);
  // walnut drawers at the other end
  const oDr = K.G(r);
  K.B(oDr, 0.72, CT - 0.07, 0.5, walnut, RX - 0.36, 0, BZ + 0.25);
  for (let i = 0; i < 3; i++) K.B(oDr, 0.7, 0.004, 0.006, K.m('#3e2516'), RX - 0.36, 0.24 * (i + 1), BZ + 0.502);
  K.merge(ctr); K.merge(oDr);
  R.add('o_drawers', 'drawer', oDr, {}, { say: 'the drawers', nofoot: true });
  // black vases with plants, a black tray with wine glasses
  const leafM = K.m('#3f7a3a', { r: 0.7 }), leafM2 = K.m('#5a9a48', { r: 0.7 });
  const vasesG = K.G(r), plantsG = K.G(r);
  const vaseP = (x, z, s) => {
    const v = K.G(vasesG, x, CT, z), g = K.G(plantsG, x, CT, z);
    K.S(v, 0.07 * s, blackM, 0, 0.06 * s, 0, 1, 0.9, 1); K.S(v, 0.055 * s, blackM, 0, 0.16 * s, 0, 1, 0.8, 1); K.S(v, 0.06 * s, blackM, 0, 0.25 * s, 0, 1, 0.9, 1); K.merge(v);
    for (let i = 0; i < 14; i++) { const a = i * 2.4, rr = 0.03 + (i % 4) * 0.025; const lf = K.S(g, 0.045 * s, i % 2 ? leafM : leafM2, Math.cos(a) * rr * s, (0.36 + (i % 5) * 0.045) * s, Math.sin(a) * rr * s, 0.45, 1.3, 0.2); lf.rotation.set(Math.sin(a) * 0.7, -a, Math.cos(a) * 0.7); }
    return K.merge(g);
  };
  vaseP(LX + 0.3, BZ + 0.25, 1.15); vaseP(LX + 0.85, BZ + 0.22, 0.9);
  R.add('o_vases', 'vase', vasesG, {}, { say: 'the vases', nofoot: true }); R.add('o_plants', 'plant', plantsG, {}, { say: 'the plants', nofoot: true });
  const tray = K.G(r, -1.05, CT, BZ + 0.27, 0.1), wgl = K.G(r, -1.05, CT, BZ + 0.27, 0.1);
  K.B(tray, 0.4, 0.012, 0.26, blackM, 0, 0, 0); for (const [w, d, x, z] of [[0.4, 0.008, 0, 0.126], [0.4, 0.008, 0, -0.126], [0.008, 0.26, 0.196, 0], [0.008, 0.26, -0.196, 0]]) K.B(tray, w, 0.03, d, blackM, x, 0, z);
  const glassW = K.m('#e8f2f5', { o: 0.28, r: 0.05 });
  for (const [gx, gz] of [[-0.12, 0.05], [-0.02, -0.05], [0.08, 0.04], [0.15, -0.06]]) { K.C(wgl, 0.03, 0.03, 0.004, glassW, gx, 0.012, gz); K.C(wgl, 0.003, 0.003, 0.1, glassW, gx, 0.016, gz); K.C(wgl, 0.035, 0.012, 0.1, glassW, gx, 0.116, gz, 14, true); }
  K.merge(tray); K.merge(wgl);
  R.add('o_tray', 'tray', tray, {}, { say: 'the tray', nofoot: true }); R.add('o_wineglasses', 'glass', wgl, {}, { say: 'the glasses', nofoot: true });

  // ---------------------------------------------------------------- the computer: monitor, keyboard, mouse on the counter; the tower under it
  const WS = 1.05;   // middle of the work place on the counter
  const mon = K.G(r, WS, CT, BZ + 0.25);
  K.RB(mon, 0.22, 0.01, 0.16, 0.004, black, 0, 0, 0); K.B(mon, 0.03, 0.22, 0.02, black, 0, 0.01, -0.03);
  K.RB(mon, 0.64, 0.38, 0.02, 0.006, black, 0, 0.16, 0);
  const scr = screenTex(K, 'monitor', 320, 190, (g, w, h, mode, pct) => {
    if (mode === 'off') { g.fillStyle = '#070809'; g.fillRect(0, 0, w, h); return; }
    if (mode === 'login') { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#355c7d'); gr.addColorStop(1, '#6c5b7b'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.beginPath(); g.arc(w / 2, 70, 24, 0, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,.9)'; g.fillRect(w / 2 - 70, 110, 140, 20); g.fillStyle = '#333'; g.font = '13px sans-serif'; g.fillText('Password  ••••••', w / 2 - 62, 124); g.fillStyle = '#fff'; g.font = 'bold 14px sans-serif'; g.textAlign = 'center'; g.fillText('Log in', w / 2, 155); g.textAlign = 'left'; return; }
    g.fillStyle = '#e9eef4'; g.fillRect(0, 0, w, h); g.fillStyle = '#2b6cb0'; g.fillRect(0, 0, w, 18); g.fillStyle = '#fff'; g.font = 'bold 11px sans-serif'; g.fillText(mode === 'backup' ? 'Backup' : 'Report.docx', 8, 13);
    g.fillStyle = '#fff'; g.fillRect(40, 28, w - 80, h - 40); g.fillStyle = '#8a96a3'; for (let i = 0; i < 9; i++) g.fillRect(56, 42 + i * 13, (w - 112) * (0.6 + ((i * 37) % 40) / 100), 5);
    if (mode === 'backup') { g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(60, h / 2 - 22, w - 120, 44); g.fillStyle = '#2b6cb0'; g.fillRect(70, h / 2, (w - 140) * pct, 10); g.fillStyle = '#222'; g.font = '12px sans-serif'; g.fillText('Backing up files… ' + Math.round(pct * 100) + '%', 70, h / 2 - 6); }
  });
  scr.draw('off');
  const mScreen = K.P(mon, 0.62, 0.35, K.m('#ffffff', { basic: true, map: scr.tex, tm: false }), 0, 0.355, 0.0105);
  K.merge(mon, [mScreen]);
  R.add('o_monitor', 'monitor', mon, {}, { say: 'the monitor', focus: mScreen });
  const tower = K.G(r, 0.55, 0, BZ + 0.3);
  K.RB(tower, 0.19, 0.44, 0.42, 0.01, K.m('#202124', { r: 0.35 }), 0, 0, 0);
  K.B(tower, 0.005, 0.3, 0.3, K.m('#30343a', { r: 0.2, mt: 0.4 }), 0.096, 0.07, 0);
  const pwr = K.C(tower, 0.015, 0.015, 0.004, K.m('#111', { e: '#3fa9ff', ei: 0 }), 0, 0.38, 0.211); pwr.rotation.x = PI / 2;
  let logged = false;
  R.add('o_computer', 'computer', tower, {
    on: A.power(v => { pwr.material.emissiveIntensity = v ? 2 : 0; logged = false; scr.draw(v ? 'login' : 'off'); }),
    login: A.once('Log in', (o, eng) => { logged = true; scr.draw('desk'); }, { s: 'key', needs: o => o.st.on, needsMsg: 'off' }),
    backup: A.once('Back up your files', (o, eng) => { let p = 0; const go = () => { p += 0.1; scr.draw('backup', Math.min(1, p)); if (p < 1) setTimeout(go, 120); else setTimeout(() => scr.draw('desk'), 500); }; go(); }, { s: 'click', needs: o => o.st.on, needsMsg: 'off' }),
  }, { say: 'the computer' });
  // keyboard, mouse pad, mouse
  const mp = K.G(r, WS + 0.33, CT, BZ + 0.4, -0.05); K.RB(mp, 0.25, 0.004, 0.21, 0.02, K.m('#3d3f43', { r: 1 }), 0, 0, 0);
  R.add('o_mousepad', 'mouse-pad', mp, {}, { say: 'the mouse pad' });
  const kb = K.G(r, WS - 0.05, CT + 0.004, BZ + 0.41);
  K.RB(kb, 0.42, 0.016, 0.13, 0.006, K.m('#d9dbde', { mt: 0.5, r: 0.35 }), 0, 0, 0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 13; j++) K.B(kb, 0.024, 0.006, 0.024, K.m('#f5f5f6', { r: 0.4 }), -0.182 + j * 0.0303, 0.016, -0.045 + i * 0.03);
  K.merge(kb);
  R.add('o_keyboard', 'keyboard', kb, { type: A.once('Type on the keyboard', (o, eng) => {}, { s: 'key' }) }, { say: 'the keyboard' });
  const mouse = K.G(r, WS + 0.35, CT + 0.004, BZ + 0.41); K.S(mouse, 0.032, K.m('#f2f3f5', { r: 0.35 }), 0, 0.013, 0, 0.9, 0.45, 1.4);
  R.add('o_mouse', 'mouse', mouse, { click: A.once('Click the mouse', () => {}, { s: 'click' }) }, { say: 'the mouse' });
  // webcam on top of the monitor
  const wc = K.G(mon, 0, 0.545, 0.0);
  K.RB(wc, 0.09, 0.032, 0.035, 0.012, black, 0, 0, 0); const wcLens = K.C(wc, 0.011, 0.011, 0.004, K.m('#0d1b2a', { r: 0.1, mt: 0.5 }), 0, 0, 0); wcLens.rotation.x = PI / 2; wcLens.position.set(0, 0.016, 0.019);
  const wcLed = K.m('#111', { e: '#38d27a', ei: 0 }); K.S(wc, 0.003, wcLed, 0.028, 0.016, 0.018);
  R.add('o_webcam', 'webcam', wc, { on: A.power(v => { wcLed.emissiveIntensity = v ? 2 : 0; }, { labels: ['Turn on the webcam', 'Turn off the webcam'], full: true }) }, { say: 'the webcam' });
  // sticky notes on the side of the monitor
  const sn = K.G(mon, 0.36, 0.48, 0.012);
  const stM = [K.m('#ffe066', { r: 0.9 }), K.m('#ff9ecd', { r: 0.9 }), K.m('#8ce99a', { r: 0.9 })];
  for (let i = 0; i < 3; i++) K.B(sn, 0.07, 0.07, 0.003, stM[i], 0, -i * 0.085, 0).rotation.z = (i - 1) * 0.08;
  const newNote = K.B(sn, 0.07, 0.07, 0.003, stM[0], 0.0, -0.26, 0); newNote.visible = false;
  R.add('o_sticky', 'sticky-notes', sn, { write: A.once('Write a sticky note', (o, eng) => { newNote.visible = true; if (eng) { newNote.scale.setScalar(0.01); eng.tween(newNote.scale, { x: 1, y: 1, z: 1 }, 400); } }, { s: 'sweep' }) }, { say: 'the sticky notes' });
  // flash drive in the front of the tower
  const fd = K.G(tower, 0.0, 0.3, 0.211);
  K.RB(fd, 0.022, 0.01, 0.05, 0.003, K.m('#e4572e', { r: 0.4 }), 0, 0, 0.025); K.B(fd, 0.014, 0.006, 0.014, steel, 0, 0.002, 0.0);
  R.add('o_flashdrive', 'flash-drive', fd, { take: A.take(fd, V3(0.0, 0.45, 0.6), { labels: ['Unplug the flash drive', 'Plug in the flash drive'], full: true, s: 'click' }) }, { say: 'the flash drive' });
  // outlet on the paneling under the counter, power strip and charger on the floor
  R.outlet(1.0, 0.3, BZ + 0.021, 0, { id: 'o_outlet' });
  const ps = K.G(r, 1.0, 0.0, BZ + 0.12); K.RB(ps, 0.36, 0.04, 0.07, 0.01, K.m('#f4f4f4', { r: 0.4 }), 0, 0, 0);
  const psLed = K.B(ps, 0.015, 0.005, 0.015, K.m('#222', { e: '#ff3b30', ei: 1.5 }), 0.16, 0.04, 0);
  for (let i = 0; i < 4; i++) K.B(ps, 0.04, 0.005, 0.03, K.m('#d8d8d8'), -0.12 + i * 0.07, 0.04, 0);
  K.merge(ps, [psLed]);
  R.add('o_strip', 'power-strip', ps, {}, { say: 'the power strip' });
  const chg = K.G(r, 1.4, 0.0, BZ + 0.55); K.RB(chg, 0.06, 0.03, 0.05, 0.008, K.m('#fafafa', { r: 0.4 }), 0, 0, 0);
  const cord = K.G(chg); for (let i = 0; i < 6; i++) K.C(cord, 0.005, 0.005, 0.08, K.m('#fafafa'), -0.05 - i * 0.05, 0.005, Math.sin(i) * 0.03).rotation.z = PI / 2;
  K.merge(cord);
  R.add('o_charger', 'charger', chg, { plug: A.take(chg, V3(1.16, 0.04, BZ + 0.12), { labels: ['Plug in the charger', 'Unplug the charger'], full: true, s: 'click' }) }, { say: 'the charger' });
  // stationery on the counter
  const stp = K.G(r, -0.12, CT, BZ + 0.3, -0.3);
  K.RB(stp, 0.05, 0.03, 0.16, 0.01, K.m('#2c2e33', { r: 0.4 }), 0, 0, 0);
  const stTop = K.G(stp, 0, 0.03, 0.07); K.RB(stTop, 0.05, 0.03, 0.16, 0.01, K.m('#d23b3b', { r: 0.35 }), 0, 0, -0.07);
  R.add('o_stapler', 'stapler', stp, { staple: A.once('Staple the pages', (o, eng) => { if (eng) { eng.tween(stTop.rotation, { x: 0.12 }, 90, () => eng.tween(stTop.rotation, { x: 0 }, 150)); } }, { s: 'staple' }) }, { say: 'the stapler' });
  const tp = K.G(r, 0.08, CT, BZ + 0.22, 0.2);
  K.RB(tp, 0.12, 0.055, 0.05, 0.015, K.m('#2c2e33', { r: 0.4 }), 0, 0, 0); const roll = K.C(tp, 0.028, 0.028, 0.02, K.m('#d9f0ff', { o: 0.6, r: 0.1 }), 0, 0, 0); roll.rotation.x = PI / 2; roll.position.set(-0.01, 0.06, 0);
  R.add('o_tape', 'tape', tp, { tear: A.once('Tear off some tape', (o, eng) => { if (eng) wiggle(eng, roll, 'z', 0.5, 2, 80); }, { s: 'zip' }) }, { say: 'the tape' });
  const sci = K.G(r, 0.1, CT, BZ + 0.4, 0.9);
  K.T(sci, 0.022, 0.006, K.m('#e2483d', { r: 0.4 }), -0.05, 0.006, 0.02, PI * 2, PI / 2); K.T(sci, 0.022, 0.006, K.m('#e2483d', { r: 0.4 }), -0.05, 0.006, -0.025, PI * 2, PI / 2);
  K.B(sci, 0.12, 0.004, 0.012, steel, 0.03, 0.003, 0.005).rotation.y = 0.12; K.B(sci, 0.12, 0.004, 0.012, steel, 0.03, 0.006, -0.005).rotation.y = -0.12;
  K.merge(sci);
  R.add('o_scissors', 'scissors', sci, {}, { say: 'the scissors' });
  const rul = K.G(r, -0.45, CT, BZ + 0.42, 0.08);
  const rulT = K.canvasTex('ruler', 256, 16, (g, w, h) => { g.fillStyle = '#f3d36a'; g.fillRect(0, 0, w, h); g.fillStyle = '#3a3a3a'; for (let i = 0; i <= 30; i++) g.fillRect(4 + i * 8.2, 0, 1, i % 5 ? 5 : 9); });
  K.B(rul, 0.3, 0.004, 0.03, K.m('#ffffff', { map: rulT, r: 0.6 }), 0, 0, 0);
  R.add('o_ruler', 'ruler', rul, { measure: A.once('Measure the paper', (o, eng) => bob(eng, rul, 0.02, 1), { s: 'tick' }) }, { say: 'the ruler' });
  const hl = K.G(r, -0.4, CT + 0.004, BZ + 0.3, -0.25); const hlc = K.C(hl, 0.009, 0.009, 0.12, K.m('#f7e733', { r: 0.4 }), 0, 0, 0); hlc.rotation.z = PI / 2; hlc.position.set(0, 0.009, 0);
  const hlCap = K.C(hl, 0.0095, 0.0095, 0.03, K.m('#2a2a2a', { r: 0.4 }), 0, 0, 0); hlCap.rotation.z = PI / 2; hlCap.position.set(0.07, 0.009, 0);
  R.add('o_highlighter', 'highlighter', hl, { take: A.take(hl, V3(-0.4, 1.15, BZ + 1.1), { labels: ['Pick up the highlighter', 'Put the highlighter down'], full: true, rot: { x: 0, y: 0, z: 0.6 } }) }, { say: 'the highlighter' });
  const env = K.G(r, -0.75, CT, BZ + 0.32, 0.15);
  K.B(env, 0.17, 0.004, 0.1, K.m('#f5ecd7', { r: 0.9 }), 0, 0, 0); const flapE = K.B(env, 0.12, 0.002, 0.07, K.m('#ebe0c6', { r: 0.9 }), 0, 0.004, -0.02); flapE.rotation.y = PI / 4; flapE.scale.set(0.7, 1, 0.7);
  K.B(env, 0.02, 0.002, 0.025, K.m('#e4572e'), 0.065, 0.005, -0.03);
  K.merge(env, [], { vc: true });
  R.add('o_envelope', 'envelope', env, { take: A.take(env, V3(-0.75, 1.1, BZ + 1.1), { labels: ['Open the envelope', 'Put the envelope down'], full: true, rot: { x: -1.0, y: 0, z: 0 } }) }, { say: 'the envelope' });
  const pcl = K.G(r, -0.55, CT, BZ + 0.22);
  K.C(pcl, 0.045, 0.04, 0.02, K.m('#9ad1d4', { r: 0.4 }), 0, 0, 0);
  for (let i = 0; i < 6; i++) { const c = K.T(pcl, 0.012, 0.0015, steel, Math.cos(i) * 0.018, 0.022, Math.sin(i * 1.7) * 0.016, PI * 2, PI / 2, i * 0.6); c.scale.x = 0.5; }
  K.merge(pcl, [], { vc: true });
  R.add('o_paperclips', 'paper-clip', pcl, {}, { say: 'the paper clips' });

  // ---------------------------------------------------------------- left wall: black base cabinet (black top), the filing drawers, the printer
  const bs = K.G(r);
  const B0 = BZ + 0.5, B1 = 1.0, BD = 0.45;   // the base runs from the counter to here, BD deep
  K.B(bs, BD + 0.02, 0.03, B1 - B0, K.m('#151517', { r: 0.3, mt: 0.2 }), LX + (BD + 0.02) / 2, CT - 0.03, (B0 + B1) / 2);
  const FZc = 0.2, FW = 0.5;
  for (const [z0, z1] of [[B0, FZc - FW / 2], [FZc + FW / 2, B1]]) {
    K.B(bs, BD, CT - 0.03, z1 - z0, blackM, LX + BD / 2, 0, (z0 + z1) / 2);
    const n = Math.max(1, Math.round((z1 - z0) / 0.45));
    for (let k = 1; k < n; k++) K.B(bs, 0.006, CT - 0.1, 0.004, K.m('#060606'), LX + BD + 0.001, 0.04, z0 + (k * (z1 - z0)) / n);
  }
  K.B(bs, BD, 0.06, FW, blackM, LX + BD / 2, 0, FZc);
  K.merge(bs);
  const fc = K.G(r, LX + BD / 2, 0, FZc, PI / 2);   // local +z = into the room
  K.B(fc, FW, 0.02, BD, K.m('#111112'), 0, 0.06, 0); K.B(fc, FW, CT - 0.03, 0.02, K.m('#111112'), 0, 0, -BD / 2 + 0.01);
  for (const sx of [-1, 1]) K.B(fc, 0.02, CT - 0.03, BD, blackM, sx * (FW / 2 - 0.01), 0, 0);
  const fcd = [];
  for (let i = 0; i < 3; i++) {
    const g = K.G(fc, 0, 0.075 + i * 0.215, BD / 2 - 0.01);
    K.B(g, FW - 0.045, 0.2, 0.02, blackM, 0, 0, 0); K.B(g, 0.16, 0.012, 0.02, tanWood, 0, 0.17, 0.014);
    const trM = K.m('#2a2a2c', { r: 0.7 });
    K.B(g, FW - 0.08, 0.01, 0.38, trM, 0, 0.01, -0.2); for (const sx of [-1, 1]) K.B(g, 0.01, 0.15, 0.38, trM, sx * (FW / 2 - 0.045), 0.01, -0.2); K.B(g, FW - 0.08, 0.15, 0.01, trM, 0, 0.01, -0.39);
    for (let k = 0; k < 6; k++) K.B(g, FW - 0.12, 0.13, 0.005, K.m(['#f6e7b4', '#cde4f6', '#f6d1cd'][k % 3]), 0, 0.02, -0.06 - k * 0.05);
    K.merge(g, [], { vc: true }); fcd.push(g);
  }
  K.merge(fc, [], { vc: true });
  R.add('o_filing', 'filing-cabinet', fc, { open: A.slide(fcd[1], 'z', 0.34) }, { say: 'the filing cabinet' });
  const pr = K.G(r, LX + 0.24, CT, -1.2, PI / 2);
  K.RB(pr, 0.42, 0.18, 0.36, 0.02, K.m('#2a2b2e', { r: 0.4 }), 0, 0, 0); K.B(pr, 0.28, 0.02, 0.1, K.m('#3a3c40'), 0, 0.18, -0.08);
  K.B(pr, 0.12, 0.004, 0.05, K.m('#55595f', { r: 0.2 }), 0.1, 0.18, 0.1);
  const paper = K.B(pr, 0.21, 0.004, 0.28, K.m('#ffffff', { r: 0.9 }), 0, 0.09, 0.05); paper.visible = false;
  K.B(pr, 0.3, 0.01, 0.12, K.m('#3a3c40'), 0, 0.08, 0.22);
  R.add('o_printer', 'printer', pr, { print: A.once('Print out the report', (o, eng) => { paper.visible = true; paper.position.z = -0.05; if (eng) eng.tween(paper.position, { z: 0.25 }, 1200); else paper.position.z = 0.25; }, { s: 'print' }) }, { say: 'the printer' });
  // a small purple plant and a book on the base
  { const g = K.G(r, LX + 0.25, CT, -0.45); K.C(g, 0.08, 0.06, 0.1, K.m('#2a2a2a', { r: 0.6 }), 0, 0, 0); const pm = K.m('#5a3a5e', { r: 0.7 }), pm2 = K.m('#7b4f7a', { r: 0.7 }); for (let i = 0; i < 16; i++) { const a = i * 2.4, rr = 0.02 + (i % 4) * 0.02; const lf = K.S(g, 0.04, i % 2 ? pm : pm2, Math.cos(a) * rr, 0.12 + (i % 3) * 0.03, Math.sin(a) * rr, 1, 0.35, 0.7); lf.rotation.set(Math.sin(a) * 0.4, -a, 0); } K.merge(g); }
  { const g = K.G(r, LX + 0.25, CT, 0.75, 0.2); K.B(g, 0.2, 0.03, 0.26, K.m('#6b4a32', { r: 0.6 }), 0, 0, 0); K.B(g, 0.12, 0.08, 0.04, K.m('#e9e2d2', { r: 0.6 }), 0, 0.03, 0); K.merge(g, [], { vc: true }); }

  // ---------------------------------------------------------------- left wall: black-framed shelf unit, marble backs, walnut doors, LED strips
  const sh = K.G(r, LX, 0, 0, PI / 2);   // local x runs toward the back wall (world -z), local +z into the room
  const SXs = [-1.0, -0.12, 0.82, 1.7], SYs = [CT, 1.2, 1.62, 2.04, 2.42], SDP = 0.3;
  const shut = { '1,2': 1, '2,0': 1, '3,2': 1 };   // walnut doors (row,col); the other cells are open
  const marbleSh = K.m('#ffffff', { map: marbleTex, r: 0.3 });
  for (let c = 0; c < 3; c++) for (let rw = 0; rw < 4; rw++) {
    const x0 = SXs[c], x1 = SXs[c + 1], y0 = SYs[rw], y1 = SYs[rw + 1];
    K.P(sh, x1 - x0, y1 - y0, marbleSh, (x0 + x1) / 2, (y0 + y1) / 2, 0.004);
    if (shut[rw + ',' + c]) K.B(sh, x1 - x0 - 0.04, y1 - y0 - 0.035, 0.02, walnut, (x0 + x1) / 2, y0 + 0.017, SDP - 0.01);
  }
  for (const x of SXs) K.B(sh, 0.03, SYs[4] - CT + 0.04, SDP, blackM, x, CT, SDP / 2);
  for (const y of SYs.slice(1)) K.B(sh, SXs[3] - SXs[0] + 0.03, 0.03, SDP, blackM, (SXs[0] + SXs[3]) / 2, y, SDP / 2);
  K.merge(sh);
  const shLed = K.G(sh);
  for (const y of SYs.slice(1)) led(shLed, SXs[3] - SXs[0] - 0.04, 0.006, 0.012, (SXs[0] + SXs[3]) / 2, y - 0.007, SDP - 0.05);
  K.merge(shLed);
  // one glow card per row (the light from the strip above, on the marble backs)
  const shGlowT = glowTex('o-shelfglow', down(4.5, 0.02));
  for (let rw = 0; rw < 4; rw++) glow(sh, SXs[3] - SXs[0] - 0.03, SYs[rw + 1] - SYs[rw] - 0.03, shGlowT, '#ffdcaa', 1.15, (SXs[0] + SXs[3]) / 2, (SYs[rw] + SYs[rw + 1]) / 2 - 0.015, 0.008);
  R.add('o_shelf', 'shelf', sh, {}, { say: 'the shelf' });
  // binders (bottom, front), folders (second row, front), the globe (top, front); books, a wooden box, black sculptures, vases
  const C0 = -0.56, C1 = 0.35, C2 = 1.26;   // middles of the three columns
  const bnd = K.G(sh, C0 - 0.2, CT + 0.03, 0.15, 0); const bCol = ['#2b6cb0', '#e4572e', '#2ecc71'];
  for (let i = 0; i < 3; i++) { K.RB(bnd, 0.06, 0.3, 0.22, 0.006, K.m(bCol[i], { r: 0.5 }), i * 0.065, 0, 0); K.B(bnd, 0.04, 0.07, 0.004, K.m('#ffffff'), i * 0.065, 0.17, 0.111); K.C(bnd, 0.01, 0.01, 0.004, K.m('#1d1d1f'), i * 0.065, 0.06, 0.112).rotation.x = PI / 2; }
  K.merge(bnd, [], { vc: true });
  R.add('o_binder', 'binder', bnd, { take: A.take(bnd, V3(C0 - 0.2, 1.15, 0.95), { labels: ['Take down a binder', 'Put the binder back'], full: true }) }, { say: 'the binders' });
  const fld = K.G(sh, C0 - 0.1, 1.215, 0.15, 0.1);
  for (let i = 0; i < 3; i++) K.B(fld, 0.24, 0.012, 0.17, K.m(['#f2c14e', '#9b59b6', '#e67e22'][i], { r: 0.6 }), 0, i * 0.013, 0).rotation.y = (i - 1) * 0.08;
  K.B(fld, 0.22, 0.004, 0.16, K.m('#ffffff', { r: 0.9 }), 0.006, 0.04, 0.003);
  K.merge(fld, [], { vc: true });
  R.add('o_folder', 'folder', fld, { take: A.take(fld, V3(C0 - 0.1, 1.1, 0.95), { labels: ['Take a folder', 'Put the folder back'], full: true, rot: { x: -1.0, y: 0, z: 0 } }) }, { say: 'the folders' });
  const glb = K.G(sh, C0 - 0.15, 2.055, 0.15);
  K.C(glb, 0.05, 0.06, 0.015, K.m('#1c1c1c', { r: 0.5 }), 0, 0, 0); K.C(glb, 0.006, 0.006, 0.06, K.m('#c9a76b', { mt: 0.8 }), 0, 0.015, 0);
  const globeT = K.canvasTex('globe', 128, 64, (g, w, h) => { g.fillStyle = '#3a86c8'; g.fillRect(0, 0, w, h); g.fillStyle = '#6fb36a'; for (const [x, y, rx, ry] of [[22, 22, 14, 10], [30, 42, 8, 12], [62, 20, 12, 8], [66, 40, 9, 11], [96, 24, 18, 10], [106, 46, 8, 5]]) { g.beginPath(); g.ellipse(x, y, rx, ry, 0.3, 0, PI * 2); g.fill(); } });
  const ball = K.S(glb, 0.085, K.m('#ffffff', { map: globeT, r: 0.5 }), 0, 0.165, 0, 1, 1, 1, 24); ball.rotation.z = 0.4;
  K.T(glb, 0.095, 0.004, K.m('#c9a76b', { mt: 0.8 }), 0, 0.165, 0, PI, 0, PI / 2).rotation.set(0, PI / 2, 0.4);
  K.merge(glb, [ball], { vc: true });
  let spinG = 0;
  R.add('o_globe', 'globe', glb, { spin: A.once('Spin the globe', () => { spinG = 2.5; }, { s: 'whoosh' }) }, { say: 'the globe' });
  R.tick(dt => { if (spinG > 0) { spinG -= dt; ball.rotation.y += dt * spinG * 6; } });
  const deco = K.G(sh);
  books(K, deco, C1, CT + 0.03, 0.14, 12, 0.55, 0, ['#2b2b2b', '#e8e2d6', '#8a7b6a', '#c9bfae', '#3d3d3d']);
  K.B(deco, 0.06, 0.3, 0.22, K.m('#c8a77a', { r: 0.6 }), C2 - 0.3, CT + 0.03, 0.12); K.B(deco, 0.06, 0.3, 0.22, K.m('#2c2c2c', { r: 0.6 }), C2 - 0.23, CT + 0.03, 0.12);
  K.B(deco, 0.24, 0.24, 0.04, K.m('#202020', { r: 0.5 }), C0 + 0.2, 1.23, 0.06); K.B(deco, 0.16, 0.06, 0.18, K.m('#c39a63', { r: 0.6 }), C0 + 0.2, 1.23, 0.18);
  K.B(deco, 0.3, 0.12, 0.2, K.m('#d8c7a8', { r: 0.6 }), C1, 1.23, 0.14);
  for (const [x, hh, s] of [[C1 - 0.15, 0.2, 1], [C1 - 0.02, 0.15, 0.8], [C1 + 0.12, 0.12, 0.9]]) { K.C(deco, 0.02 * s, 0.03 * s, hh, K.m('#151515', { r: 0.3 }), x, 1.65, 0.15); K.S(deco, 0.035 * s, K.m('#151515', { r: 0.3 }), x, 1.65 + hh, 0.15); }
  K.B(deco, 0.26, 0.04, 0.18, K.m('#e2733a', { r: 0.6 }), C2, 1.65, 0.14); K.B(deco, 0.24, 0.03, 0.17, K.m('#f0ece4', { r: 0.6 }), C2, 1.69, 0.14);
  for (const [x, s] of [[C1 - 0.12, 1], [C1 + 0.12, 0.75]]) { K.S(deco, 0.09 * s, K.m('#bdbab4', { r: 0.6 }), x, 2.04 + 0.1 * s, 0.15, 1, 1.1, 1); K.C(deco, 0.03 * s, 0.05 * s, 0.1 * s, K.m('#bdbab4', { r: 0.6 }), x, 2.04 + 0.18 * s, 0.15); }
  K.merge(deco, [], { vc: true });
  // geometric wallpaper above the shelves, the whole wall
  const wpG = K.G(r); K.P(wpG, D, H - SYs[4], K.m('#ffffff', { map: geoTex, r: 0.9 }), LX + 0.003, (H + SYs[4]) / 2, 0, PI / 2);
  R.add('o_wallpaper', 'wallpaper', wpG, {}, { say: 'the wallpaper', nofoot: true });
  // pothos trailing down from a planter on top of the shelves, at the front end
  { const g = K.G(r, LX + 0.17, SYs[4] + 0.03, 0.82); K.C(g, 0.11, 0.09, 0.15, K.m('#2a2a2a', { r: 0.6 }), 0, 0, 0);
    const pl = [K.m('#3c7a34', { r: 0.6 }), K.m('#5c9c42', { r: 0.6 }), K.m('#7fb24f', { r: 0.6 })], stemM = K.m('#4f7a3a', { r: 0.7 });
    for (let v = 0; v < 9; v++) { const a = -1.2 + v * 0.42, len = 7 + (v * 5) % 9; let x = Math.cos(a) * 0.08, z = Math.sin(a) * 0.12, y = 0.12;
      for (let i = 0; i < len; i++) { x += 0.025 + rnd() * 0.02; z += Math.sin(a) * 0.03 + (rnd() - 0.5) * 0.04; y -= 0.075 + rnd() * 0.03;
        const px = x, py = y, pz = z;
        const lf = K.S(g, 0.038 + rnd() * 0.014, pl[(i + v) % 3], x + 0.02, y, z, 1, 0.16, 0.8); lf.rotation.set(0.3 + rnd() * 0.5, rnd() * 6.3, 0.9 + rnd() * 0.4);
        if (i) { const st = K.C(g, 0.003, 0.003, 0.1, stemM, 0, 0, 0, 5); st.position.set(px, py, pz); st.rotation.set((rnd() - 0.5) * 0.4, 0, 0.35); } } }
    K.merge(g); R.add('o_planter', 'planter', g, {}, { say: 'the planter', nofoot: true }); }

  // ---------------------------------------------------------------- the marble desk in the middle, its drawer in the pedestal (on the chair side)
  const DZc = -0.35;
  const desk = K.G(r, -0.2, 0, DZc);
  K.B(desk, 2.2, 0.065, 1.0, marble, 0, 0.695, 0);   // top surface at 0.76, where the things on the desk sit
  const PX = 0.45, PW = 0.95, PD = 0.5;
  K.B(desk, PW, 0.56, PD, marble, PX, 0, 0);
  for (const sx of [-1, 1]) K.B(desk, 0.2, 0.14, PD, marble, PX + sx * (PW / 2 - 0.1), 0.56, 0);
  K.B(desk, PW - 0.4, 0.14, 0.02, marble, PX, 0.56, PD / 2 - 0.01);
  K.B(desk, PW - 0.4, 0.004, PD - 0.02, K.m('#2a2a2a'), PX, 0.559, 0);
  K.merge(desk);
  const dDraw = K.G(desk, PX, 0.565, -PD / 2);   // the drawer front, on the chair side; it slides out toward the chair
  K.B(dDraw, PW - 0.405, 0.13, 0.02, marble, 0, 0, -0.01); K.B(dDraw, 0.12, 0.01, 0.02, tanWood, 0, 0.1, -0.028);
  { const trM = K.m('#ece7df'); K.B(dDraw, PW - 0.44, 0.01, 0.4, trM, 0, 0.01, 0.2); for (const sx of [-1, 1]) K.B(dDraw, 0.01, 0.1, 0.4, trM, sx * (PW - 0.44) / 2, 0.01, 0.2); K.B(dDraw, PW - 0.44, 0.1, 0.01, trM, 0, 0.01, 0.395); }
  K.merge(dDraw, [], { vc: true, rm: true });
  const eraser = K.G(dDraw, 0.05, 0.02, 0.09, 0.3); K.RB(eraser, 0.08, 0.03, 0.04, 0.007, K.m('#f39ab1', { r: 0.8 }), 0, 0, 0);
  R.add('o_desk', 'desk', desk, { open: A.slide(dDraw, 'z', -0.3) }, { say: 'the desk' });
  byId('o_desk').acts.open.labels = ['Open the desk drawer', 'Close the desk drawer'];
  byId('o_desk').acts.open.full = true;
  R.add('o_eraser', 'eraser', eraser, {}, { say: 'the eraser' });
  // laptop (facing the chair)
  const lap = K.G(desk, 0.0, 0.76, -0.12, PI);
  K.RB(lap, 0.34, 0.015, 0.23, 0.008, K.m('#dfe1e4', { mt: 0.6, r: 0.3 }), 0, 0, 0);
  const lid = K.G(lap, 0, 0.015, -0.115);
  K.RB(lid, 0.34, 0.23, 0.01, 0.008, K.m('#dfe1e4', { mt: 0.6, r: 0.3 }), 0, 0, 0);
  const lapScr = K.P(lid, 0.31, 0.2, K.m('#2d3748', { e: '#4a6fa5', ei: 0.6 }), 0, 0.115, 0.006);
  // open: the lid stands, leaning back a little; closed: it lies flat on the base, the screen face down
  R.add('o_laptop', 'laptop', lap, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'click'); tw(eng, lid.rotation, { x: v ? -0.3 : PI / 2 }, 600, opts); lapScr.material.emissiveIntensity = v ? 0.6 : 0; } } }, { say: 'the laptop' });
  byId('o_laptop').st.open = true;
  lid.rotation.x = PI / 2; lapScr.material.emissiveIntensity = 0; // closed until opened by state
  R.startStates = { o_laptop: { open: true } };
  // black LED desk lamp
  const dl = K.G(r, WS - 0.6, CT, BZ + 0.25, PI / 2);
  K.C(dl, 0.07, 0.075, 0.015, black, 0, 0, 0, 24);
  const arm = K.G(dl, 0, 0.015, 0); K.C(arm, 0.011, 0.011, 0.44, black, 0, 0, 0); arm.rotation.z = 0.28;
  const headG = K.G(dl, -0.12, 0.42, 0.0); const lampHeadM = K.m('#1e1f22', { r: 0.4 });
  K.RB(headG, 0.3, 0.018, 0.05, 0.008, lampHeadM, -0.12, -0.009, 0);
  const bulb = K.B(headG, 0.26, 0.003, 0.03, K.m('#fff6e0', { e: '#fff1c4', ei: 0 }), -0.12, -0.011, 0);
  const dlL = new THREE.SpotLight('#fff1d0', 0, 3, 0.9, 0.5, 1.5); dlL.position.set(-0.24, 0.4, 0); dlL.target.position.set(-0.45, 0, 0.1); dl.add(dlL); dl.add(dlL.target);
  R.add('o_lamp', 'desk-lamp', dl, { on: A.power(v => { dlL.intensity = v ? 6 : 0; bulb.material.emissiveIntensity = v ? 2 : 0; }) }, { say: 'the desk lamp' });
  // pen cup, notebook, phone, headphones, calculator
  const pcup = K.G(desk, 0.62, 0.76, -0.32); K.C(pcup, 0.04, 0.04, 0.1, K.m('#1c1c1c', { r: 0.4 }), 0, 0, 0);
  const pen = K.G(pcup, 0.01, 0.04, 0, 0); K.C(pen, 0.006, 0.006, 0.15, K.m('#1f4ea8', { r: 0.3 }), 0, 0, 0); pen.rotation.z = 0.15;
  const pencil = K.G(pcup, -0.015, 0.04, 0.01); K.C(pencil, 0.006, 0.006, 0.16, K.m('#f2c230', { r: 0.6 }), 0, 0, 0); K.C(pencil, 0.0, 0.006, 0.02, K.m('#e8c9a0'), 0, 0.16, 0); pencil.rotation.z = -0.18;
  R.add('o_pen', 'pen', pen, {}, { say: 'the pen' }); R.add('o_pencil', 'pencil', pencil, {}, { say: 'the pencil' });
  const nb = K.G(desk, 0.42, 0.76, -0.1, 0.15); K.B(nb, 0.17, 0.015, 0.23, K.m('#c0392b', { r: 0.6 }), 0, 0, 0); for (let i = 0; i < 8; i++) K.T(nb, 0.008, 0.002, steel, -0.085, 0.008, -0.1 + i * 0.028, PI * 2, 0, PI / 2);
  K.merge(nb);
  R.add('o_notebook', 'notebook', nb, {}, { say: 'the notebook' });
  const phone = K.G(desk, -0.55, 0.76, -0.2, -0.3); K.RB(phone, 0.075, 0.01, 0.15, 0.01, K.m('#111216', { r: 0.2 }), 0, 0, 0);
  const phScr = K.P(phone, 0.065, 0.135, K.m('#0d0f14', { e: '#5fa8ff', ei: 0 }), 0, 0.0105, 0, 0, -PI / 2);
  R.add('o_phone', 'phone', phone, { ring: A.once('Answer the phone', (o, eng) => { phScr.material.emissiveIntensity = 0.8; if (eng) { wiggle(eng, phone, 'y', 0.08, 6, 60); setTimeout(() => (phScr.material.emissiveIntensity = 0), 2500); } }, { s: 'ring' }) }, { say: 'the phone' });
  const hp = K.G(r, 1.95, CT, BZ + 0.3, -0.3);   // standing on the counter, the band up
  const hpM = K.m('#2f3542', { r: 0.4 });
  K.T(hp, 0.085, 0.01, hpM, 0, 0.04, 0, PI, 0, 0);
  for (const sx of [-1, 1]) { const cup = K.C(hp, 0.04, 0.04, 0.03, hpM, 0, 0, 0); cup.rotation.z = PI / 2; cup.position.set(sx * 0.07, 0.04, 0); }
  K.merge(hp);
  R.add('o_headphones', 'headphones', hp, { take: A.take(hp, V3(1.7, 1.4, 0.2), { labels: ['Put on your headphones', 'Take off your headphones'], full: true, hide: true }) }, { say: 'your headphones' });
  const calc = K.G(r, 1.7, CT, BZ + 0.36, 0.2);
  K.RB(calc, 0.09, 0.015, 0.14, 0.008, K.m('#3a3d44', { r: 0.5 }), 0, 0, 0); K.B(calc, 0.07, 0.003, 0.03, K.m('#b8c9a8', { r: 0.4 }), 0, 0.015, -0.045);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) K.B(calc, 0.014, 0.004, 0.012, K.m(j === 3 ? '#e4572e' : '#d9dde1'), -0.027 + j * 0.018, 0.015, -0.01 + i * 0.019);
  K.merge(calc, [], { vc: true });
  R.add('o_calculator', 'calculator', calc, { add: A.once('Add up the numbers', (o, eng) => bob(eng, calc, 0.01, 2), { s: 'tick' }) }, { say: 'the calculator' });
  // black metal wastebasket by the desk
  const wb = K.G(r, 1.3, 0, -0.1); K.C(wb, 0.14, 0.12, 0.32, K.m('#1c1c1e', { r: 0.45, mt: 0.4 }), 0, 0, 0, 24, true); K.C(wb, 0.12, 0.12, 0.005, K.m('#1c1c1e'), 0, 0.002, 0);
  for (let i = 0; i < 3; i++) K.S(wb, 0.04, K.m('#f3f3f3', { r: 1 }), (i - 1) * 0.04, 0.3, (i % 2) * 0.03);
  K.merge(wb);
  R.add('o_bin', 'wastebasket', wb, {}, { say: 'the wastebasket' });

  // ---------------------------------------------------------------- chairs: the white high-back desk chair (spins), two grey guest chairs, a white one at the counter
  const starBase = (g, m, cast = true) => {
    for (let i = 0; i < 5; i++) { const a = (i / 5) * PI * 2; const lg = K.B(g, 0.045, 0.035, 0.3, m, Math.sin(a) * 0.15, 0.06, Math.cos(a) * 0.15); lg.rotation.y = a; K.S(g, 0.028, black, Math.sin(a) * 0.29, 0.028, Math.cos(a) * 0.29); }
    K.C(g, 0.03, 0.03, 0.36, steel, 0, 0.07, 0);
  };
  const oc = K.G(r, -0.25, 0, DZc - 0.88);   // faces the desk (+z)
  starBase(oc, tanWood); K.merge(oc);
  const seat = K.G(oc, 0, 0.44, 0);
  K.RB(seat, 0.5, 0.08, 0.48, 0.035, whiteFab, 0, 0, 0.03);
  // slim high back, slightly narrower at the top, leaning back; the tan leather headrest on top of it
  const bk = K.G(seat, 0, 0.1, -0.22); bk.rotation.x = -0.14;
  K.RB(bk, 0.46, 0.34, 0.055, 0.025, whiteFab, 0, 0, 0); K.RB(bk, 0.43, 0.24, 0.055, 0.025, whiteFab, 0, 0.32, -0.004);
  K.RB(bk, 0.4, 0.17, 0.06, 0.03, tanLeather, 0, 0.55, -0.006);
  K.B(bk, 0.06, 0.3, 0.03, K.m('#d9d5ce', { r: 0.6 }), 0, 0.02, -0.04);
  for (const sx of [-1, 1]) { K.B(seat, 0.025, 0.2, 0.025, black, sx * 0.25, 0.04, -0.02); const ar = K.RB(seat, 0.055, 0.028, 0.34, 0.012, tanWood, sx * 0.27, 0.22, 0.05); ar.rotation.x = 0.06; }
  flatten(seat); K.merge(seat);
  R.add('o_chair', 'chair', oc, { spin: A.once('Spin the chair', (o, eng) => { if (eng) eng.tween(seat.rotation, { y: seat.rotation.y + PI * 2 }, 900); }, { s: 'whoosh' }) }, { say: 'the chair' });
  const gch = K.G(r);
  const guest = (x, z, ry) => {
    const g = K.G(gch, x, 0, z, ry);
    starBase(g, tanWood);
    K.RB(g, 0.5, 0.1, 0.48, 0.05, greyFab, 0, 0.43, 0.02);
    const bk = K.RB(g, 0.5, 0.36, 0.08, 0.05, greyFab, 0, 0.5, -0.22); bk.rotation.x = -0.18;
    for (const sx of [-1, 1]) { K.RB(g, 0.08, 0.26, 0.4, 0.04, greyFab, sx * 0.25, 0.47, -0.02); const ar = K.RB(g, 0.06, 0.035, 0.34, 0.015, tanWood, sx * 0.27, 0.74, 0.02); ar.rotation.x = 0.06; }
    flatten(g); K.merge(g);
  };
  guest(-0.75, DZc + 0.98, PI + 0.12); guest(0.35, DZc + 0.98, PI - 0.12);
  R.add('o_guestchairs', 'chair', gch, {}, { say: 'the chairs', nofoot: true });
  { const g = K.G(r, WS + 0.1, 0, BZ + 0.95, PI); starBase(g, K.m('#d0ccc4', { mt: 0.6, r: 0.3 }));
    K.RB(g, 0.48, 0.09, 0.46, 0.045, whiteFab, 0, 0.44, 0.02); const bk = K.RB(g, 0.46, 0.5, 0.08, 0.04, whiteFab, 0, 0.56, -0.23); bk.rotation.x = -0.1;
    flatten(g); K.merge(g); }

  // ---------------------------------------------------------------- right wall: glass whiteboard, calendar, standing fan
  const wbd = K.G(r, RX - 0.015, 1.0, 0.05, -PI / 2);
  K.B(wbd, 1.4, 0.9, 0.02, K.m('#f7f7f5', { r: 0.08 }), 0, 0, 0);
  const wbt = K.canvasTex('wb', 256, 160, (g, w, h) => { g.fillStyle = '#fbfcfd'; g.fillRect(0, 0, w, h); g.strokeStyle = '#2b6cb0'; g.lineWidth = 3; g.font = 'bold 20px sans-serif'; g.fillStyle = '#2b6cb0'; g.fillText('To-do list', 16, 30); g.fillStyle = '#c0392b'; g.font = '16px sans-serif'; ['Report: Friday', 'Call the bank', 'Back up files'].forEach((s, i) => g.fillText('• ' + s, 20, 62 + i * 26)); g.strokeRect(180, 100, 50, 40); });
  K.P(wbd, 1.34, 0.84, K.m('#ffffff', { map: wbt, r: 0.1 }), 0, 0.45, 0.0105);
  K.B(wbd, 0.5, 0.025, 0.05, K.m('#1c1c1e', { r: 0.5 }), 0, -0.03, 0.03);
  for (const [c, x] of [['#2b6cb0', -0.12], ['#c0392b', -0.04], ['#1c1c1e', 0.04]]) { const mk = K.C(wbd, 0.008, 0.008, 0.11, K.m(c, { r: 0.4 }), x, -0.005, 0.035); mk.rotation.z = PI / 2; }
  K.merge(wbd);
  R.add('o_whiteboard', 'whiteboard', wbd, {}, { say: 'the whiteboard' });
  const cal = K.G(r, RX - 0.01, 1.5, 1.35, -PI / 2);
  const calt = K.canvasTex('cal', 160, 200, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#e4572e'; g.fillRect(0, 0, w, 40); g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif'; g.fillText('DECEMBER', 22, 28); g.fillStyle = '#333'; g.font = '12px sans-serif'; for (let i = 0; i < 31; i++) g.fillText(String(i + 1), 10 + (i % 7) * 21, 62 + Math.floor(i / 7) * 26); g.strokeStyle = '#e4572e'; g.lineWidth = 2; g.beginPath(); g.arc(10 + 4 * 21 + 6, 62 + 2 * 26 - 4, 10, 0, 7); g.stroke(); });
  K.B(cal, 0.42, 0.55, 0.01, K.m('#ffffff', { map: calt, r: 0.9 }), 0, 0, 0);
  R.add('o_calendar', 'calendar', cal, {}, { say: 'the calendar' });
  const fn = K.G(r, 1.75, 0, 1.55, -2.3);
  const fanM = K.m('#f4f4f1', { r: 0.4 }), fanD = K.m('#1c1c1e', { r: 0.45 });
  K.C(fn, 0.16, 0.18, 0.03, fanD, 0, 0, 0); K.C(fn, 0.015, 0.015, 0.95, fanM, 0, 0.03, 0);
  K.C(fn, 0.06, 0.06, 0.1, fanM, 0, 0.98, -0.06).rotation.x = PI / 2;
  const cage = K.G(fn, 0, 1.04, 0.0);
  K.T(cage, 0.19, 0.006, K.m('#d9dde1', { mt: 0.5 }), 0, 0, 0.03, PI * 2, 0, 0); K.T(cage, 0.19, 0.006, K.m('#d9dde1', { mt: 0.5 }), 0, 0, -0.03, PI * 2, 0, 0);
  for (let i = 0; i < 6; i++) { const sp_ = K.B(cage, 0.004, 0.38, 0.004, K.m('#d9dde1', { mt: 0.5 }), 0, -0.19, 0.032); sp_.rotation.z = i * PI / 6; sp_.position.set(0, 0, 0.032); }
  K.merge(cage);
  const fBl = K.G(fn, 0, 1.04, 0.0); for (let i = 0; i < 3; i++) { const b = K.B(fBl, 0.07, 0.15, 0.008, K.m('#cfd5da', { o: 0.85, r: 0.3 }), 0, 0, 0); b.position.set(Math.sin(i * 2.094) * 0.08, Math.cos(i * 2.094) * 0.08, 0); b.rotation.z = -i * 2.094; }
  K.merge(fn, [], { vc: true });
  const fanO = R.add('o_fan', 'fan', fn, { on: A.power(() => {}, { loop: 'fan' }) }, { say: 'the fan' });
  R.tick(dt => { fanO.spd = (fanO.spd || 0) + ((fanO.st.on ? 14 : 0) - (fanO.spd || 0)) * Math.min(1, dt * 1.5); fBl.rotation.z += fanO.spd * dt; });

  // ---------------------------------------------------------------- left wall (front part): diploma and clipboard; front wall: bulletin board with thumbtacks
  const dip = K.G(r, LX + 0.02, 1.45, 1.75, PI / 2);
  const dipT = K.canvasTex('diploma', 160, 120, (g, w, h) => { g.fillStyle = '#fbf6e9'; g.fillRect(0, 0, w, h); g.strokeStyle = '#b08d57'; g.lineWidth = 4; g.strokeRect(8, 8, w - 16, h - 16); g.fillStyle = '#2c3e50'; g.font = 'italic bold 18px serif'; g.textAlign = 'center'; g.fillText('Diploma', w / 2, 40); g.font = '10px serif'; g.fillText('awarded to', w / 2, 58); g.fillStyle = '#8a96a3'; g.fillRect(40, 70, 80, 2); g.fillStyle = '#c0392b'; g.beginPath(); g.arc(w - 34, h - 30, 11, 0, PI * 2); g.fill(); });
  K.B(dip, 0.5, 0.38, 0.025, K.m('#1c1c1c', { r: 0.4 }), 0, 0, 0); K.P(dip, 0.44, 0.32, K.m('#ffffff', { map: dipT, r: 0.8 }), 0, 0.19, 0.0135);
  R.add('o_diploma', 'diploma', dip, {}, { say: 'the diploma' });
  const cb = K.G(r, RX - 0.02, 1.3, 1.9, -PI / 2);
  K.RB(cb, 0.24, 0.33, 0.012, 0.01, K.m('#a77a52', { r: 0.6 }), 0, 0, 0); K.B(cb, 0.2, 0.26, 0.003, K.m('#ffffff', { r: 0.9 }), 0, 0.02, 0.008);
  for (let i = 0; i < 6; i++) K.B(cb, 0.14 - (i % 3) * 0.02, 0.006, 0.002, K.m('#8a96a3'), -0.01, 0.2 - i * 0.03, 0.01);
  K.RB(cb, 0.1, 0.04, 0.02, 0.006, steel, 0, 0.3, 0.01);
  K.merge(cb, [], { vc: true });
  R.add('o_clipboard', 'clipboard', cb, {}, { say: 'the clipboard' });
  const bb = K.G(r, -1.2, 1.3, FZ - 0.015, PI);
  K.B(bb, 0.9, 0.62, 0.025, K.m('#1c1c1c', { r: 0.5 }), 0, 0, 0); K.B(bb, 0.84, 0.56, 0.006, K.m('#c69c6d', { map: K.tex.noise('#c69c6d', [2, 2], 0.08), r: 1 }), 0, 0.03, 0.013);
  const notes = [['#ffffff', -0.22, 0.4, 0.16, 0.2], ['#ffe066', 0.05, 0.42, 0.13, 0.13], ['#cde4f6', 0.26, 0.34, 0.16, 0.18], ['#ffd1dc', -0.08, 0.18, 0.14, 0.12], ['#e7f5d6', 0.2, 0.14, 0.12, 0.12]];
  for (const [c, nx, ny, nw, nh] of notes) K.B(bb, nw, nh, 0.003, K.m(c, { r: 0.9 }), nx, ny - nh / 2, 0.017);
  K.merge(bb, [], { vc: true });
  R.add('o_bulletin', 'bulletin-board', bb, {}, { say: 'the bulletin board' });
  const tks = K.G(bb, 0, 0, 0.021); const tkM = [K.m('#e4572e', { r: 0.3 }), K.m('#2b6cb0', { r: 0.3 }), K.m('#2ecc71', { r: 0.3 })];
  notes.forEach(([, nx, ny], i) => { K.S(tks, 0.011, tkM[i % 3], nx, ny - 0.02, 0.004, 1, 1, 0.6); });
  K.merge(tks, [], { vc: true });
  R.add('o_thumbtack', 'thumbtack', tks, { pin: A.once('Pin up a note', (o, eng) => bob(eng, tks, 0.01, 1), { s: 'tick' }) }, { say: 'the thumbtacks' });
  R.lightSwitch(1.42, 1.15, FZ - 0.006, PI);

  // ---------------------------------------------------------------- ceiling: square double spotlights, a round speaker, a dome camera, the linear LED pendant over the desk (the light)
  const lightsG = K.G(r);
  const lensM = K.m('#fff4e0', { basic: true, tm: false }).clone();
  for (const [x, z, ry] of [[-1.2, -1.45, 0], [1.3, -1.45, 0], [-1.2, 0.9, 0], [1.3, 0.9, 0], [0.05, 1.75, 0], [-1.75, -0.4, PI / 2]]) {
    const sp = K.G(lightsG, x, H, z, ry);
    K.B(sp, 0.2, 0.008, 0.11, K.m('#141414', { r: 0.5 }), 0, -0.008, 0);
    for (const s of [-1, 1]) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.03, 20), lensM); l.rotation.x = PI / 2; l.position.set(s * 0.048, -0.0095, 0); sp.add(l); }
  }
  const pend = K.G(lightsG, -0.2, 0, DZc);
  const PY = 1.86, PL = 1.3;
  const barLedM = K.m('#fff4e0', { basic: true, tm: false }).clone();
  for (const s of [-1, 1]) {
    K.B(pend, PL, 0.035, 0.035, black, 0, PY, s * 0.08);
    const lb = new THREE.Mesh(new THREE.BoxGeometry(PL - 0.02, 0.004, 0.022), barLedM); lb.position.set(0, PY - 0.002, s * 0.08); pend.add(lb);
    for (const e of [-1, 1]) K.C(pend, 0.0025, 0.0025, H - PY - 0.035, K.m('#bfbfbf'), e * (PL / 2 - 0.08), PY + 0.035, s * 0.08);
  }
  for (const e of [-1, 1]) K.B(pend, 0.02, 0.02, 0.18, black, e * (PL / 2 - 0.02), PY + 0.008, 0);
  K.merge(lightsG, [pend]);
  const spk = K.G(r, 0.8, H, 0.25); K.C(spk, 0.1, 0.1, 0.008, K.m('#eeedea', { r: 0.6 }), 0, -0.008, 0, 28); K.T(spk, 0.1, 0.004, K.m('#e2e0dc'), 0, -0.006, 0, PI * 2, PI / 2, 0); K.merge(spk);
  R.add('o_speaker', 'speaker', spk, {}, { say: 'the speaker', nofoot: true });
  const cam = K.G(r, LX + 0.35, H, BZ + 0.6); K.C(cam, 0.05, 0.05, 0.015, K.m('#f4f4f2', { r: 0.4 }), 0, -0.015, 0); K.S(cam, 0.04, K.m('#1a1a1a', { r: 0.1, mt: 0.3 }), 0, -0.02, 0, 1, 0.8, 1); K.merge(cam);
  R.add('o_camera', 'security-camera', cam, {}, { say: 'the security camera', nofoot: true });
  const deskGlow = glow(r, 1.9, 1.1, glowTex('o-deskglow', (u, v) => Math.exp(-((u - 0.5) ** 2) * 7 - ((v - 0.5) ** 2) * 14) * 0.6), '#fff0dc', 0.5, -0.2, 0.765, DZc, -PI / 2);
  const mainL = new THREE.PointLight('#fff0dc', 0, 8, 1.5); mainL.position.set(0, H - 0.4, 0.2); r.add(mainL);
  const pendL = new THREE.PointLight('#fff2e2', 0, 4, 1.6); pendL.position.set(-0.2, PY - 0.25, DZc); r.add(pendL);
  const hemi = R.hemi, hemiBase = hemi.intensity;
  R.add('o_light', 'ceiling-light', lightsG, { on: A.power(v => {
    mainL.intensity = v ? 5 : 0; pendL.intensity = v ? 3 : 0; deskGlow.visible = coveGlow.visible = v; hemi.intensity = hemiBase * (v ? 1.25 : 1);
    if (v) { lensM.color.setRGB(2.6, 2.3, 1.9); barLedM.color.setRGB(2.4, 2.3, 2.1); } else { lensM.color.set('#55524d'); barLedM.color.set('#6b6965'); }
    const sw = byId('o_switch'); if (sw) { sw.st.on = v; sw.flip && sw.flip(v); }
  }) }, { say: 'the light', labelY: H - 0.35, whole: pend });
  R.cfg.p = 'o';
  R.startStates.o_light = { on: true };
}

// ================================================================ LAUNDRY
// A modern laundry room laid out after a reference picture: matte grey cabinets on a marble plinth along the left
// wall with a marble tank sink, a black wall faucet and an open walnut niche; glossy white subway tiles; a walnut
// upper cabinet with an LED strip and grey cubbies; a front-loading washer and dryer side by side under a grey
// counter; a walnut shelf with two lit hanging rails and shirts on wooden hangers; a tall grey two-door cabinet;
// a walnut wall above; large light grey floor tiles; a glass sliding wall onto the garden with big plants.
// Every object, word and action of the earlier laundry is still here.
function laundry(K, R) {
  const { THREE } = K, PI = Math.PI, rnd = K.rnd;
  const H = 2.7, W = 3.4, D = 4.4, LX = -W / 2, RX = W / 2, BZ = -D / 2, FZ = D / 2;
  const CT = 0.92;                 // counter top
  const CF = LX + 0.62;            // front face of the left cabinets (they face +x)
  const ZE = 0.5;                  // where the left cabinets end
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const byId = id => R.objects.find(o => o.id === id);
  const { glowTex, down, glow, led } = glowKit(K);
  // a plane whose texture keeps its real size: one copy of the texture every `tile` metres
  const sheet = (p, w, h, mat, x, y, z, ry = 0, tile = 0.6) => {
    const me = K.P(p, w, h, mat, x, y, z, ry); const uv = me.geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile, uv.getY(i) * h / tile);
    return me;
  };
  // move the meshes of nested groups up into g (same place in the world), so K.merge can join them
  const flatten = g => {
    g.updateMatrixWorld(true); const ms = [];
    g.traverse(o => { if (o.isMesh && o.parent !== g) ms.push(o); });
    for (const me of ms) g.attach(me);
    for (const c of [...g.children]) if (!c.isMesh && !c.isLight && !c.children.length) g.remove(c);
    return g;
  };

  // ---------------------------------------------------------------- textures
  // large light grey porcelain tiles (one 1.4 m tile per texture)
  const floorTex = K.canvasTex('la-tile', 512, 512, (g, w, h) => {
    g.fillStyle = '#bab9b5'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { const x = rnd() * w, y = rnd() * h, rr = 10 + rnd() * 40; g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(90,90,88,0.035)'; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); }
    for (let i = 0; i < 9000; i++) { g.fillStyle = rnd() > 0.5 ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.05)'; g.fillRect(rnd() * w, rnd() * h, 1, 1); }
    g.fillStyle = '#a3a29d'; g.fillRect(0, 0, w, 1.5); g.fillRect(0, 0, 1.5, h);
  });
  // glossy white subway tiles, 15 x 7.5 cm, half-offset rows, bevelled edges; one texture = 60 x 60 cm
  const tileTex = K.canvasTex('la-subway', 512, 512, (g, w, h) => {
    g.fillStyle = '#d4d3cf'; g.fillRect(0, 0, w, h);
    const tw_ = w / 4, th = h / 8;
    for (let row = 0; row < 8; row++) for (let col = -1; col < 5; col++) {
      const x = col * tw_ + (row % 2 ? tw_ / 2 : 0) + 1.5, y = row * th + 1.5, ww = tw_ - 3, hh = th - 3;
      const gr = g.createLinearGradient(0, y, 0, y + hh); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.14, '#f7f7f5'); gr.addColorStop(0.82, '#efefec'); gr.addColorStop(1, '#d9d8d4');
      g.fillStyle = gr; g.fillRect(x, y, ww, hh);
      g.fillStyle = 'rgba(255,255,255,0.8)'; g.fillRect(x + 3, y + 3, ww - 6, 2);
      g.fillStyle = 'rgba(0,0,0,0.06)'; g.fillRect(x + ww - 3, y + 2, 2, hh - 4);
    }
  });
  // woven wicker for the hamper, the baskets and the laundry basket
  const weaveTex = K.canvasTex('la-weave', 128, 128, (g, w, h) => {
    g.fillStyle = '#9c7c55'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) {
      const a = ((x + y) / 8) % 2; const gr = a ? g.createLinearGradient(x, 0, x + 8, 0) : g.createLinearGradient(0, y, 0, y + 8);
      gr.addColorStop(0, '#8a6b46'); gr.addColorStop(0.5, '#c9a77b'); gr.addColorStop(1, '#8a6b46'); g.fillStyle = gr; g.fillRect(x + 0.5, y + 0.5, 7, 7);
    }
  }, [3, 2]);

  // ---------------------------------------------------------------- shell, the glass wall onto the garden, light
  R.lights('day', [5, 4, 1]);
  R.shell({ w: W, d: D, h: H, yaw: 0.12, door: 0.1,
    floor: K.m('#ffffff', { map: floorTex, r: 0.3 }),
    wall: K.m('#ffffff', { map: K.tex.noise('#dcd8d1', [3, 2], 0.01), r: 0.9 }),
    ceil: K.m('#ffffff', { map: K.tex.noise('#f1f0ed', [3, 2], 0.006), r: 0.95 }),
    base: '#d8d5cf',
    openings: [{ side: 'right', a: 0.1 - 1.5, b: 0.1 + 1.5, lo: 0.14, hi: 2.4 }] });
  R.ambient = ['birds'];
  R.hemi.intensity *= 0.72; R.sun.intensity *= 0.7; R.envIntensity = 0.35;
  const r = R.root;
  const glassWall = R.window({ side: 'right', c: 0.1, y: 0.14, w: 3.0, h: 2.26, view: 'garden', id: 'la_window' });
  {
    // black aluminium frames and a grey stone threshold instead of the white window frame
    const frameOld = K.m('#f7f5f0', { r: 0.4 }), sillOld = K.m('#f3f0ea', { r: 0.35 });
    const frameNew = K.m('#25262a', { r: 0.45, mt: 0.4 }), sillNew = K.m('#a19f9a', { r: 0.45 });
    glassWall.traverse(o => { if (!o.isMesh) return; if (o.material === frameOld) o.material = frameNew; else if (o.material === sillOld) o.material = sillNew; });
    // outside: a light paved strip, then the lawn up to the garden picture
    const pave = K.P(r, 1.0, 9, K.m('#d9d6cf', { basic: true }), RX + 0.56, 0.002, 0.1, 0, -PI / 2);
    const lawn = K.P(r, 1.3, 9, K.m('#ffffff', { basic: true, map: K.tex.noise('#86b35c', [4, 8], 0.14) }), RX + 1.7, 0.001, 0.1, 0, -PI / 2);
    pave.receiveShadow = lawn.receiveShadow = false; pave.castShadow = lawn.castShadow = false;
  }

  // ---------------------------------------------------------------- materials
  const greyCab = K.m('#ffffff', { map: K.tex.noise('#7b7f80', [2, 2], 0.012), r: 0.78 });
  const greyTop = K.m('#787c7e', { r: 0.6 });
  const gapM = K.m('#55595b', { r: 0.8 });
  const black = K.m('#1c1c1e', { r: 0.4, mt: 0.35 });
  const walnut = K.m('#5c4637', { map: K.photo('assets/tex/oak.jpg', [1, 1], '#917962'), r: 0.55 });
  const walnutL = K.m('#9a7656', { map: K.photo('assets/tex/oak.jpg', [1, 1], '#917962'), r: 0.55 });
  const marble = K.m('#e6e4e0', { map: K.photo('assets/tex/marble.jpg', [1, 1], '#d9d7d3'), r: 0.25 });
  const tiles = K.m('#ffffff', { map: tileTex, r: 0.12 });
  const white = K.m('#f6f7f8', { r: 0.3 });
  const chrome = K.m('#cfd5da', { mt: 0.9, r: 0.2 });
  const wicker = K.m('#ffffff', { map: weaveTex, r: 1 });
  const pull = (p, w, x, y, z, ry = 0) => { const g = K.G(p, x, y, z, ry); K.B(g, w, 0.012, 0.03, black, 0, 0, 0.012); K.B(g, w, 0.03, 0.006, black, 0, -0.018, 0.024); return g; };

  // ---------------------------------------------------------------- walls: subway tiles, walnut above, the walnut shelf
  const wallG = K.G(r);
  sheet(wallG, 0.36 - LX, 1.9 - CT, tiles, (LX + 0.36) / 2, (CT + 1.9) / 2, BZ + 0.003);
  sheet(wallG, ZE - BZ, 1.95 - CT, tiles, LX + 0.003, (CT + 1.95) / 2, (BZ + ZE) / 2, PI / 2);
  K.B(wallG, 1.24 - LX, H - 1.94, 0.02, walnut, (LX + 1.24) / 2, 1.94, BZ + 0.012);
  for (let x = LX + 0.25; x < 1.24; x += 0.25) K.B(wallG, 0.003, H - 1.94, 0.022, K.m('#3a271b'), x, 1.94, BZ + 0.013);
  K.B(wallG, 0.36 - (LX + 0.35), 0.04, 0.3, walnut, (LX + 0.35 + 0.36) / 2, 1.9, BZ + 0.15);
  K.merge(wallG);

  // ---------------------------------------------------------------- left wall: grey cabinets, marble sink, open walnut niche
  const lc = K.G(r);
  const SZ0 = -1.52, SZ1 = -0.96, NZ0 = -0.86;      // sink from SZ0 to SZ1, niche from NZ0 to ZE
  const ld = K.G(r);   // the drawer fronts under and over the niche (their own object, "drawer")
  const body = (z0, z1, y0, y1, p = lc) => K.B(p, CF - LX, y1 - y0, z1 - z0, greyCab, (LX + CF) / 2, y0, (z0 + z1) / 2);
  K.B(lc, CF - LX - 0.04, 0.1, ZE - BZ, marble, (LX + CF - 0.04) / 2, 0, (BZ + ZE) / 2);
  body(BZ, SZ0, 0.1, 0.88); body(SZ0, SZ1, 0.1, 0.55); body(SZ1, NZ0, 0.1, 0.42); body(SZ1, NZ0, 0.72, 0.88); body(SZ1, NZ0, 0.42, 0.72);
  body(NZ0, ZE, 0.1, 0.42, ld); body(NZ0, ZE, 0.72, 0.88, ld);
  K.B(lc, CF - LX + 0.015, 0.04, SZ0 - BZ, greyTop, (LX + CF + 0.015) / 2, 0.88, (BZ + SZ0) / 2);
  K.B(lc, CF - LX + 0.015, 0.04, ZE - SZ1, greyTop, (LX + CF + 0.015) / 2, 0.88, (SZ1 + ZE) / 2);
  // the niche: walnut bottom, top and back, deep enough for the bottles
  const NB = LX + 0.28;
  K.B(lc, CF - NB, 0.02, ZE - NZ0, walnutL, (NB + CF) / 2, 0.42, (NZ0 + ZE) / 2);
  K.B(lc, CF - NB, 0.02, ZE - NZ0, walnutL, (NB + CF) / 2, 0.70, (NZ0 + ZE) / 2);
  K.B(lc, 0.02, 0.3, ZE - NZ0, walnutL, NB + 0.01, 0.42, (NZ0 + ZE) / 2);
  K.B(lc, CF - LX, 0.3, 0.02, greyCab, (LX + CF) / 2, 0.42, ZE - 0.01);
  // door and drawer gaps, black flat pulls
  const fx = CF + 0.0015;
  const seam = (z, y0, y1, p = lc) => K.B(p, 0.003, y1 - y0, 0.004, gapM, fx, y0, z);
  const hseam = (z0, z1, y) => K.B(lc, 0.003, 0.004, z1 - z0, gapM, fx, y, (z0 + z1) / 2);
  hseam(BZ, SZ0, 0.55); seam(SZ0, 0.1, 0.88); seam((SZ0 + SZ1) / 2, 0.1, 0.55); seam(SZ1, 0.1, 0.88);
  const nz = [NZ0, NZ0 + (ZE - NZ0) / 3, NZ0 + 2 * (ZE - NZ0) / 3, ZE];
  for (const z of nz.slice(1, 3)) { seam(z, 0.1, 0.42, ld); seam(z, 0.72, 0.88, ld); }
  for (let i = 0; i < 3; i++) { const zc = (nz[i] + nz[i + 1]) / 2; pull(ld, 0.12, fx, 0.4, zc, PI / 2); pull(ld, 0.12, fx, 0.86, zc, PI / 2); }
  pull(lc, 0.12, fx, 0.86, (BZ + SZ0) / 2 + 0.1, PI / 2); pull(lc, 0.12, fx, 0.53, (BZ + SZ0) / 2 + 0.1, PI / 2);
  pull(lc, 0.08, fx, 0.53, (SZ0 + SZ1) / 2 - 0.08, PI / 2); pull(lc, 0.08, fx, 0.53, (SZ0 + SZ1) / 2 + 0.08, PI / 2);
  flatten(lc); K.merge(lc); flatten(ld); K.merge(ld);
  R.add('la_cabinet', 'cabinet', lc, {}, { say: 'the cabinets', nofoot: true });
  R.add('la_drawers', 'drawer', ld, {}, { say: 'the drawers', nofoot: true });
  // two stoneware vases with eucalyptus branches at the front of the counter
  const vs = K.G(r, LX + 0.32, CT, 0.22);
  const stone = K.m('#c9bba4', { r: 0.9 });
  K.C(vs, 0.075, 0.08, 0.26, stone, 0, 0, 0, 24); K.C(vs, 0.05, 0.075, 0.05, stone, 0, 0.26, 0, 24); K.C(vs, 0.045, 0.05, 0.03, stone, 0, 0.31, 0, 24);
  K.C(vs, 0.06, 0.065, 0.18, stone, 0.02, 0, 0.22, 24); K.C(vs, 0.04, 0.06, 0.04, stone, 0.02, 0.18, 0.22, 24);
  const leafM = K.m('#6f8f6a', { r: 0.7 }), stemM = K.m('#7a5a3c');
  for (let i = 0; i < 4; i++) {
    const st = K.G(vs, 0, 0.3, 0); st.rotation.set((i - 1.5) * 0.18, i * 1.3, (i % 2 ? 0.2 : -0.15));
    K.C(st, 0.004, 0.005, 0.5 + i * 0.05, stemM, 0, 0, 0);
    for (let k = 0; k < 7; k++) { const lf = K.S(st, 0.03, leafM, (k % 2 ? 0.025 : -0.025), 0.18 + k * 0.05, 0, 1, 0.55, 0.15, 6); lf.rotation.z = k % 2 ? -0.6 : 0.6; }
  }
  flatten(vs); K.merge(vs, [], { vc: true });
  R.add('la_vases', 'vase', vs, {}, { say: 'the vases', nofoot: true });

  // ---------------------------------------------------------------- the marble tank sink, black wall faucet, brush, gloves, rag
  const SZc = (SZ0 + SZ1) / 2, SW = SZ1 - SZ0;
  const us = K.G(r, 0, 0, SZc);
  K.B(us, CF + 0.015 - (LX + 0.02), 0.15, SW, marble, (LX + 0.02 + CF + 0.015) / 2, 0.55, 0);
  K.B(us, 0.05, 0.28, SW, marble, CF - 0.01, 0.7, 0); K.B(us, 0.05, 0.28, SW, marble, LX + 0.045, 0.7, 0);
  K.B(us, CF - LX - 0.1, 0.28, 0.05, marble, (LX + CF) / 2, 0.7, -SW / 2 + 0.025); K.B(us, CF - LX - 0.1, 0.28, 0.05, marble, (LX + CF) / 2, 0.7, SW / 2 - 0.025);
  K.C(us, 0.03, 0.03, 0.004, K.m('#55585c', { mt: 0.8, r: 0.3 }), (LX + CF) / 2 + 0.02, 0.7, 0);
  const uf = K.G(us, LX, 1.2, 0);
  K.C(uf, 0.03, 0.03, 0.012, black, 0.006, -0.03, 0).rotation.z = PI / 2;
  K.B(uf, 0.3, 0.024, 0.024, black, 0.15, -0.012, 0); K.B(uf, 0.024, 0.07, 0.024, black, 0.29, -0.08, 0);
  for (const s of [-1, 1]) { K.C(uf, 0.022, 0.022, 0.012, black, 0.006, -0.03, s * 0.16).rotation.z = PI / 2; K.B(uf, 0.07, 0.014, 0.014, black, 0.04, 0, s * 0.16); }
  const uStream = K.C(uf, 0.008, 0.012, 0.43, K.m('#bfe3ff', { o: 0.55, r: 0.05 }), 0.29, -0.51, 0); uStream.visible = false;
  K.merge(uf, [uStream]); K.merge(us);
  R.add('la_utilsink', 'utility-sink', us, { on: A.power(v => { uStream.visible = v; }, { loop: 'water', labels: ['Turn on the faucet', 'Turn off the faucet'], full: true }) }, { say: 'the utility sink' });
  const sb = K.G(r, LX + 0.4, CT, -1.78, 0.5);
  K.RB(sb, 0.16, 0.03, 0.07, 0.012, K.m('#b08a62', { r: 0.6 }), 0, 0.025, 0); for (let i = 0; i < 12; i++) K.C(sb, 0.006, 0.006, 0.025, K.m('#ece6da'), -0.06 + (i % 6) * 0.024, 0.0, (i < 6 ? -0.018 : 0.018));
  K.merge(sb, [], { vc: true });
  R.add('la_brush', 'scrub-brush', sb, { scrub: A.once('Scrub the stain', (o, eng) => { if (eng) wiggle(eng, sb, 'y', 0.3, 4, 70); }, { s: 'sweep' }) }, { say: 'the scrub brush' });
  // rubber gloves draped over the front edge of the counter
  const gl = K.G(r, CF - 0.04, CT, -0.72); const glM = K.m('#f0c93f', { r: 0.6 });
  for (const s of [-1, 1]) { K.RB(gl, 0.12, 0.025, 0.1, 0.01, glM, 0, 0, s * 0.06); K.RB(gl, 0.022, 0.17, 0.1, 0.01, glM, 0.07, -0.16, s * 0.06); }
  K.merge(gl);
  R.add('la_gloves', 'rubber-gloves', gl, { take: A.take(gl, V3(-0.5, 1.35, 0.4), { labels: ['Put on the rubber gloves', 'Take off the rubber gloves'], full: true, hide: true }) }, { say: 'the rubber gloves' });
  // a grey rag folded over the front wall of the sink
  const rag = K.G(r, CF - 0.01, 0.98, SZc + 0.12); const ragM = K.m('#a7aeb4', { r: 1 });
  K.B(rag, 0.07, 0.012, 0.16, ragM, 0, 0, 0); K.B(rag, 0.012, 0.2, 0.15, ragM, 0.04, -0.19, 0);
  R.add('la_rag', 'rag', rag, { wipe: A.once('Wipe it with a rag', (o, eng) => { if (eng) wiggle(eng, rag, 'x', 0.2, 2, 90); }, { s: 'sweep' }) }, { say: 'the rag' });

  // ---------------------------------------------------------------- products in the niche (they face the room)
  const NY = 0.44, NX = CF - 0.16;
  const det = K.G(r, NX, NY, -0.7, PI / 2);
  K.RB(det, 0.17, 0.2, 0.11, 0.025, K.m('#f2f3f1', { r: 0.4 }), 0, 0, 0); K.C(det, 0.035, 0.035, 0.035, K.m('#2f7fd6', { r: 0.4 }), 0.045, 0.2, 0);
  K.B(det, 0.03, 0.09, 0.05, K.m('#f2f3f1', { r: 0.4 }), -0.075, 0.08, 0); K.B(det, 0.12, 0.09, 0.004, K.m('#2f7fd6', { r: 0.5 }), 0.01, 0.06, 0.056);
  K.merge(det);
  R.add('la_detergent', 'detergent', det, { pour: A.once('Add the detergent', (o, eng) => {
    if (eng) { const home = det.position.clone(); eng.tween(det.position, { x: -0.84, y: 0.6, z: -1.3 }, 500, () => { eng.tween(det.rotation, { z: -1.1 }, 300, () => { sound.one('pour'); setTimeout(() => { eng.tween(det.rotation, { z: 0 }, 300); eng.tween(det.position, { x: home.x, y: home.y, z: home.z }, 500); }, 700); }); }); }
  }, { s: 'whoosh' }) }, { say: 'the detergent' });
  const sof = bottle(K, r, NX, NY, -0.5, '#a88fc9', 0.22, 0.05); R.add('la_softener', 'fabric-softener', sof, {}, { say: 'the fabric softener' });
  const ble = bottle(K, r, NX, NY, -0.36, '#f4f4f2', 0.22, 0.05, '#2e86de'); ble.rotation.y = PI / 2; K.B(ble, 0.07, 0.07, 0.004, K.m('#2e86de'), 0, 0.08, 0.051); R.add('la_bleach', 'bleach', ble, {}, { say: 'the bleach' });
  const srm = K.G(r, NX, NY, -0.22, PI / 2);
  K.C(srm, 0.035, 0.04, 0.17, K.m('#7fbf9a', { r: 0.35 }), 0, 0, 0); K.RB(srm, 0.04, 0.06, 0.05, 0.01, K.m('#f4f4f1', { r: 0.4 }), 0, 0.17, 0.0); K.B(srm, 0.012, 0.015, 0.04, K.m('#f4f4f1'), 0, 0.2, 0.04); K.B(srm, 0.012, 0.04, 0.012, K.m('#f4f4f1'), 0, 0.14, 0.035);
  K.merge(srm, [], { vc: true });
  const dsb = K.G(r, NX, NY, -0.06, PI / 2);
  K.RB(dsb, 0.12, 0.16, 0.08, 0.01, K.m('#9fd3e3', { r: 0.6 }), 0, 0, 0); K.B(dsb, 0.08, 0.04, 0.004, K.m('#ffffff', { r: 1 }), 0, 0.16, 0); K.B(dsb, 0.07, 0.05, 0.004, K.m('#ffffff'), 0, 0.06, 0.041);
  K.merge(dsb, [], { vc: true });
  R.add('la_dryersheets', 'dryer-sheet', dsb, { take: A.once('Toss a dryer sheet in the dryer', (o, eng) => bob(eng, dsb, 0.03, 1), { s: 'whoosh' }) }, { say: 'the dryer sheets' });
  // glass jars with cork lids and a wire basket of cloths
  const jr = K.G(r, NX, NY, 0.12);
  const glassM = K.m('#e8f1f4', { o: 0.35, r: 0.05 });
  for (const [z, h] of [[0, 0.16], [0.09, 0.12]]) { K.C(jr, 0.04, 0.04, h, glassM, 0, 0, z); K.C(jr, 0.037, 0.037, h * 0.55, K.m('#f7f4ec', { r: 1 }), 0, 0.004, z); K.C(jr, 0.036, 0.036, 0.03, K.m('#c49a6c', { r: 0.9 }), 0, h, z); }
  K.merge(jr); R.add('la_jar', 'jar', jr, {}, { say: 'the jars', nofoot: true });
  const wb = K.G(r, NX + 0.01, NY, 0.36); const wireM = K.m('#2a2a2c', { mt: 0.6, r: 0.4 });
  for (const s of [-1, 1]) { K.B(wb, 0.004, 0.12, 0.2, wireM, s * 0.1, 0, 0); K.B(wb, 0.2, 0.12, 0.004, wireM, 0, 0, s * 0.1); }
  for (let i = 0; i < 4; i++) K.B(wb, 0.2, 0.004, 0.2, wireM, 0, 0.03 * i, 0);
  K.RB(wb, 0.18, 0.08, 0.18, 0.02, K.m('#eae6dc', { r: 1 }), 0, 0.06, 0);
  K.merge(wb, [], { vc: true });

  // ---------------------------------------------------------------- upper walnut cabinet with an LED strip, grey cubbies, baskets, a trailing pothos
  const up = K.G(r);
  K.B(up, 0.35, 0.32, ZE - BZ, walnut, LX + 0.175, 1.95, (BZ + ZE) / 2);
  led(up, 0.012, 0.006, ZE - BZ - 0.06, LX + 0.3, 1.942, (BZ + ZE) / 2);
  const cubM = K.m('#7b7f80', { r: 0.75 });
  const CZ1 = BZ + 1.0;
  const cub = K.G(r);   // the grey cubbies above it stay decoration
  K.B(cub, 0.02, H - 2.27, CZ1 - BZ, cubM, LX + 0.01, 2.27, (BZ + CZ1) / 2);
  for (const y of [2.27, 2.47, H - 0.02]) K.B(cub, 0.33, 0.02, CZ1 - BZ, cubM, LX + 0.165, y, (BZ + CZ1) / 2);
  for (let i = 0; i <= 3; i++) K.B(cub, 0.33, H - 2.27, 0.02, cubM, LX + 0.165, 2.27, BZ + 0.01 + i * (CZ1 - BZ - 0.02) / 3);
  K.merge(up); K.merge(cub);
  R.add('la_upcabinet', 'cabinet', up, {}, { say: 'the cabinet', nofoot: true });
  const tileGlow = glow(r, ZE - BZ - 0.1, 1.0, glowTex('la-down', down(4.2)), '#ffd9a8', 0.75, LX + 0.006, 1.45, (BZ + ZE) / 2, 0, PI / 2);
  for (const [z, w] of [[-0.85, 0.34], [-0.4, 0.3]]) { const bk = K.G(r, LX + 0.17, 2.27, z); K.RB(bk, 0.3, 0.22, w, 0.02, wicker, 0, 0, 0); K.T(bk, w / 2 - 0.02, 0.008, wicker, 0, 0.22, 0, PI * 2, PI / 2); K.merge(bk); }
  const pot = K.G(r, LX + 0.17, 2.29, BZ + 0.5);
  K.C(pot, 0.07, 0.06, 0.11, K.m('#ece8df', { r: 0.8 }), 0, 0, 0);
  const potL = K.m('#4f8a3e', { r: 0.6 }), potL2 = K.m('#6aa84f', { r: 0.6 });
  for (let s = 0; s < 5; s++) {
    const len = 0.45 + s * 0.12, ang = -0.6 + s * 0.3;
    for (let k = 0; k < 9; k++) { const t = k / 8; const lf = K.S(pot, 0.028, k % 2 ? potL : potL2, 0.1 + Math.min(t * 4, 1) * 0.1 + t * 0.04, 0.1 - t * len, Math.sin(ang) * (0.06 + t * 0.12), 1, 0.7, 0.25, 6); lf.rotation.set(0.3, ang + k, 0.5); }
  }
  K.merge(pot, [], { vc: true });
  R.add('la_pothos', 'plant', pot, {}, { say: 'the plant', nofoot: true });

  // ---------------------------------------------------------------- back: washer and dryer under a grey counter
  const MZ = BZ + 0.33;
  const bc = K.G(r);
  K.B(bc, 0.34 - CF, 0.04, 0.66, greyTop, (CF + 0.34) / 2, 0.88, BZ + 0.33);
  K.B(bc, 0.03, 0.78, 0.64, greyCab, 0.325, 0.1, BZ + 0.32); K.B(bc, 0.028, 0.1, 0.6, marble, 0.325, 0, BZ + 0.3);
  K.merge(bc);
  const machine = (x, isDryer) => {
    const g = K.G(r, x, 0, MZ);
    K.RB(g, 0.6, 0.85, 0.6, 0.02, white, 0, 0, 0);
    K.B(g, 0.58, 0.004, 0.006, K.m('#d8dbde'), 0, 0.69, 0.301);
    const panel = K.m('#16171a', { r: 0.25 });
    K.B(g, 0.12, 0.05, 0.006, panel, 0.09, 0.74, 0.302);
    const ledM = K.m('#16171a', { e: '#8fd8ff', ei: 0 }).clone();
    const ledBar = K.B(g, 0.08, 0.018, 0.004, ledM, 0.09, 0.756, 0.306);
    const knob = K.C(g, 0.035, 0.035, 0.022, K.m('#2b2c30', { r: 0.35 }), -0.07, 0.765, 0.31); knob.rotation.x = PI / 2; knob.position.set(-0.07, 0.765, 0.31);
    for (let i = 0; i < 4; i++) K.B(g, 0.014, 0.008, 0.004, K.m('#9aa0a6'), 0.19, 0.725 + i * 0.012, 0.302);
    if (!isDryer) K.B(g, 0.15, 0.07, 0.006, K.m('#eef0f2', { r: 0.3 }), -0.2, 0.735, 0.302);
    // drum seen through the door
    const drum = K.G(g, 0, 0.4, 0.17);
    const dc = K.C(drum, 0.19, 0.19, 0.14, K.m(isDryer ? '#3a3c40' : '#9aa3ab', { mt: 0.8, r: 0.35 }), 0, 0, 0, 28, true); dc.rotation.x = PI / 2; dc.position.set(0, 0, 0);
    const back = K.C(drum, 0.19, 0.19, 0.004, K.m(isDryer ? '#2c2e31' : '#7f878e', { mt: 0.7, r: 0.4 }), 0, 0, 0); back.rotation.x = PI / 2; back.position.set(0, 0, -0.07);
    for (let i = 0; i < 3; i++) { const lf = K.B(drum, 0.03, 0.05, 0.13, K.m(isDryer ? '#55585d' : '#b9c0c6', { mt: 0.6, r: 0.4 }), 0, 0, 0); const a = i * 2.094; lf.position.set(Math.cos(a) * 0.16, Math.sin(a) * 0.16, 0); lf.rotation.z = a + PI / 2; }
    const clothesIn = K.G(drum); for (let i = 0; i < 4; i++) K.S(clothesIn, 0.07, K.m(['#5b7fa6', '#f4f2ee', '#b5654a', '#6f8f6a'][i], { r: 1 }), Math.cos(i * 1.6) * 0.08, Math.sin(i * 1.6) * 0.08 - 0.05, -0.02);
    clothesIn.visible = false;
    // the door: a black ring around tinted glass, hinged on the left
    const door = K.G(g, -0.215, 0.4, 0.305);
    K.T(door, 0.2, 0.04, K.m('#151618', { r: 0.3 }), 0.215, 0, 0.02);
    const gl_ = K.C(door, 0.17, 0.17, 0.02, K.m(isDryer ? '#3c4046' : '#a9c3d3', { o: isDryer ? 0.7 : 0.4, r: 0.05 }), 0, 0, 0); gl_.rotation.x = PI / 2; gl_.position.set(0.215, 0, 0.02);
    K.T(door, 0.165, 0.012, K.m('#8a9096', { mt: 0.7, r: 0.3 }), 0.215, 0, 0.012);
    // kick panel; the dryer has a vent grille
    K.B(g, 0.58, 0.004, 0.006, K.m('#dcdfe2'), 0, 0.12, 0.301);
    if (isDryer) for (let i = 0; i < 6; i++) K.B(g, 0.14, 0.006, 0.006, K.m('#c9cdd1'), 0.17, 0.03 + i * 0.014, 0.302);
    K.merge(g, [ledBar]);
    return { g, door, drum, led: ledBar, clothesIn, x };
  };
  const wa = machine(-0.68, false);
  const dr = machine(-0.02, true);
  let spinW = 0;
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
    if (washer.st.on) { wa.drum.rotation.z += dt * (spinW > 0 ? 18 : 3); wa.g.position.x = wa.x + Math.sin(t * 40) * 0.002 * (spinW > 0 ? 3 : 1); spinW -= dt; }
    const d = byId('la_dryer'); if (d.st.on) dr.drum.rotation.z += dt * 4;
  });
  // the dryer's lint filter: a slot at the bottom of the front, full of fluff
  const lint = K.G(dr.g, -0.12, 0.03, 0.302);
  K.B(lint, 0.2, 0.07, 0.006, K.m('#b4bac0', { mt: 0.5, r: 0.4 }), 0, 0, 0);
  for (let i = 0; i < 5; i++) K.B(lint, 0.17, 0.003, 0.003, K.m('#7f868d'), 0, 0.012 + i * 0.012, 0.004);
  const fluff = K.B(lint, 0.17, 0.05, 0.01, K.m('#d3d9e1', { r: 1 }), 0, 0.01, 0.008);
  R.add('la_lint', 'lint', lint, { clean: A.once('Clean the lint trap', (o, eng) => { if (eng) eng.tween(fluff.scale, { x: 0.01, y: 0.01 }, 500); else fluff.visible = false; }, { s: 'whoosh', reset: () => { fluff.scale.set(1, 1, 1); fluff.visible = true; } }) }, { say: 'the lint trap' });
  // towels on the counter, by the corner
  const tow = K.G(r, -0.86, CT, BZ + 0.34);
  const towelPieces = []; for (let i = 0; i < 3; i++) towelPieces.push(K.RB(tow, 0.32, 0.05, 0.24, 0.02, K.m(['#d9d4ca', '#f4f2ee', '#ffffff'][i], { r: 1 }), 0, i * 0.052, 0));
  const messyRot = [0.5, -0.4, 0.8];
  towelPieces.forEach((p, i) => { p.rotation.y = messyRot[i]; p.position.x = (i - 1) * 0.06; });
  R.add('la_towels', 'towel', tow, { fold: { type: 'toggle', labels: ['Fold the towels', 'Unfold the towels'], full: true, apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); towelPieces.forEach((p, i) => { tw(eng, p.rotation, { y: v ? 0 : messyRot[i] }, 500, opts); tw(eng, p.position, { x: v ? 0 : (i - 1) * 0.06 }, 500, opts); }); } } }, { say: 'the towels' });
  // folded jeans on the counter, waiting for the clothesline
  const jeans = K.G(r, 0.02, CT, BZ + 0.36, 0.1);
  const jm = K.m('#4a6a96', { r: 1 });
  K.RB(jeans, 0.36, 0.05, 0.3, 0.02, jm, 0, 0, 0); K.RB(jeans, 0.34, 0.04, 0.28, 0.02, jm, 0, 0.05, 0.005); K.B(jeans, 0.3, 0.004, 0.006, K.m('#c9a45a'), 0, 0.09, 0.14);
  K.merge(jeans);
  R.add('la_jeans', 'jeans', jeans, { take: A.take(jeans, V3(0.2, 2.16, 1.15), { labels: ['Hang the jeans on the clothesline', 'Take the jeans down'], full: true, rot: { x: PI / 2, y: 0, z: 0 } }) }, { say: 'the jeans' });

  // ---------------------------------------------------------------- walnut shelf above: towels, plants, two lit hanging rails with shirts
  const sh = K.G(r);
  for (const [z0, n, cols] of [[-0.55, 4, ['#f4f2ee', '#ece8e0', '#f4f2ee', '#d9cfbf']]]) for (let i = 0; i < n; i++) K.RB(sh, 0.34, 0.045, 0.22, 0.015, K.m(cols[i], { r: 1 }), z0, 1.94 + i * 0.047, BZ + 0.14);
  K.merge(sh, [], { vc: true });
  const shp = K.G(r);
  for (const x of [-0.12, 0.17]) {
    const pp = K.G(shp, x, 1.94, BZ + 0.15);
    const ringM = K.m('#b88a62', { r: 0.8 });
    for (let i = 0; i < 4; i++) K.C(pp, 0.085 - i * 0.004, 0.08 - i * 0.004, 0.035, ringM, 0, i * 0.035, 0, 24);
    const fl = K.m('#4e8a3c', { r: 0.6 }), fl2 = K.m('#6a9f4f', { r: 0.6 });
    for (let i = 0; i < 12; i++) { const a = i * 0.52; const lf = K.S(pp, 0.06, i % 2 ? fl : fl2, Math.cos(a) * 0.06, 0.2 + (i % 3) * 0.04, Math.sin(a) * 0.05, 0.35, 1.5, 0.2, 6); lf.rotation.set(Math.sin(a) * 0.7, -a, Math.cos(a) * 0.7); }
    flatten(pp); K.merge(pp, [], { vc: true });
  }
  R.add('la_plants', 'plant', shp, {}, { say: 'the plants', nofoot: true });
  const rails = K.G(r);
  const railLed = [];
  for (const x of [-0.68, -0.02]) {
    K.B(rails, 0.55, 0.02, 0.025, black, x, 1.78, BZ + 0.2);
    for (const s of [-1, 1]) K.B(rails, 0.012, 0.11, 0.012, black, x + s * 0.26, 1.79, BZ + 0.2);
    railLed.push(led(rails, 0.5, 0.004, 0.01, x, 1.776, BZ + 0.2));
  }
  K.merge(rails, railLed);
  const railGlow = glow(r, 1.5, 0.75, glowTex('la-rail', down(4.5)), '#ffe2bc', 0.7, -0.35, 1.42, BZ + 0.004);
  const hangers = K.G(r), shirts = K.G(r); const hangM = K.m('#c08a5e', { r: 0.55 });   // the shirts on them stay decoration
  const shirtAt = (x, col, withShirt) => {
    const hg = K.G(hangers, x, 1.66, BZ + 0.2), sg = K.G(shirts, x, 1.66, BZ + 0.2);
    K.T(hg, 0.012, 0.003, hangM, 0, 0.11, 0, PI * 1.4, 0, 0);
    for (const s of [-1, 1]) { const a = K.B(hg, 0.2, 0.012, 0.008, hangM, s * 0.09, 0.05, 0); a.rotation.z = -s * 0.45; }
    K.B(hg, 0.36, 0.008, 0.008, hangM, 0, 0.0, 0);
    if (withShirt) {
      const sm = K.m(col, { r: 1 });
      K.RB(sg, 0.34, 0.58, 0.04, 0.02, sm, 0, -0.56, 0);
      for (const s of [-1, 1]) { const sl = K.RB(sg, 0.08, 0.5, 0.035, 0.015, sm, s * 0.17, -0.5, 0); sl.rotation.z = s * 0.06; }
      K.B(sg, 0.12, 0.04, 0.045, K.m(col, { r: 0.9 }), 0, 0.0, 0);
      K.B(sg, 0.006, 0.5, 0.042, K.m('#ffffff', { r: 0.9 }), 0, -0.5, 0.001);
    }
  };
  shirtAt(-0.85, '#d6d3cb', false); shirtAt(-0.76, '#d6d3cb', false); shirtAt(-0.6, '#e4e1da', true);
  shirtAt(-0.12, '#a8bdd3', true); shirtAt(0.0, '#dad7cf', true); shirtAt(0.1, '#c9c2b4', true); shirtAt(0.18, '#d6d3cb', false);
  flatten(hangers); K.merge(hangers, [], { vc: true }); flatten(shirts); K.merge(shirts, [], { vc: true });
  R.add('la_hangers', 'hanger', hangers, {}, { say: 'the hangers', nofoot: true });

  // ---------------------------------------------------------------- tall grey cabinet; the cleaning nook beside it
  const tc = K.G(r, 0.8, 0, BZ + 0.3);
  K.B(tc, 0.88, 0.12, 0.56, marble, 0, 0, 0.01);
  K.B(tc, 0.88, 2.23, 0.6, greyCab, 0, 0.12, 0);
  K.B(tc, 0.004, 2.21, 0.004, gapM, 0, 0.13, 0.301);
  for (const s of [-1, 1]) { K.B(tc, 0.012, 0.22, 0.03, black, s * 0.05, 0.95, 0.312); }
  K.merge(tc);
  R.add('la_tallcabinet', 'cabinet', tc, {}, { say: 'the cabinet', nofoot: true });
  const bu = K.G(r, 1.47, 0, -1.84); const buM = K.m('#8c9499', { r: 0.45 });
  K.C(bu, 0.16, 0.13, 0.3, buM, 0, 0, 0, 20, true); K.C(bu, 0.13, 0.13, 0.01, buM, 0, 0.005, 0); K.T(bu, 0.16, 0.012, buM, 0, 0.3, 0, PI * 2, PI / 2);
  K.T(bu, 0.15, 0.006, K.m('#c9ced3', { mt: 0.8 }), 0, 0.3, 0, PI, 0, 0);
  const water = K.C(bu, 0.145, 0.145, 0.01, K.m('#9fd2ff', { o: 0.6, r: 0.05 }), 0, 0.2, 0); water.visible = false;
  K.merge(bu, [water]);
  R.add('la_bucket', 'bucket', bu, { fill: A.power(v => { water.visible = v; }, { labels: ['Fill the bucket with water', 'Empty the bucket'], full: true, s: 'pour' }) }, { say: 'the bucket' });
  const mop = K.G(bu, 0.02, 0.05, 0.02); const mopT = K.G(mop); mopT.rotation.x = -0.18;
  K.C(mopT, 0.014, 0.014, 1.35, K.m('#b08a62', { r: 0.6 }), 0, 0.05, 0);
  for (let i = 0; i < 10; i++) { const a = i * 0.63; const st = K.C(mopT, 0.012, 0.012, 0.2, K.m('#f1ede4', { r: 1 }), Math.cos(a) * 0.04, 0, Math.sin(a) * 0.04); st.rotation.set(Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3); }
  K.merge(mopT, [], { vc: true });
  R.add('la_mop', 'mop', mop, { mop: A.once('Mop the floor', (o, eng) => { if (eng) wiggle(eng, mopT, 'z', 0.2, 4, 120); }, { s: 'sweep' }) }, { say: 'the mop' });
  const sq = K.G(r, 1.47, 0, -2.05); const sqT = K.G(sq); sqT.rotation.x = -0.12;
  K.C(sqT, 0.016, 0.016, 1.2, K.m('#c9ced3', { mt: 0.7, r: 0.3 }), 0, 0.05, 0); K.B(sqT, 0.4, 0.06, 0.04, K.m('#2b2c30', { r: 0.5 }), 0, 0.0, 0); K.B(sqT, 0.4, 0.035, 0.012, K.m('#1d1d1f', { r: 0.9 }), 0, -0.02, 0.0);
  K.merge(sqT, [], { vc: true });
  R.add('la_squeegee', 'squeegee', sq, { use: A.once('Squeegee the water', (o, eng) => { if (eng) wiggle(eng, sqT, 'z', 0.15, 2, 120); }, { s: 'sweep' }) }, { say: 'the squeegee' });
  // a cordless stick vacuum leaning on the wall by the glass
  const VZ = -1.48;
  const vc = K.G(r, RX - 0.14, 0, VZ, -PI / 2); const vcT = K.G(vc); vcT.rotation.x = -0.09;
  const vcD = K.m('#2e3034', { r: 0.45 }), vcC = K.m('#b87a4b', { mt: 0.7, r: 0.35 });
  K.RB(vcT, 0.26, 0.05, 0.11, 0.02, vcD, 0, 0, 0.02); K.B(vcT, 0.22, 0.012, 0.012, vcC, 0, 0.02, 0.08);
  K.C(vcT, 0.016, 0.016, 0.85, vcC, 0, 0.05, 0);
  K.C(vcT, 0.055, 0.055, 0.2, vcD, 0, 0.88, 0.02); K.C(vcT, 0.05, 0.05, 0.16, K.m('#cfd8e3', { o: 0.5, r: 0.1 }), 0, 0.9, 0.09);
  K.B(vcT, 0.03, 0.18, 0.04, vcD, 0, 1.06, -0.04); K.B(vcT, 0.03, 0.03, 0.12, vcD, 0, 1.22, 0.0);
  K.merge(vcT, [], { vc: true });
  const vac = R.add('la_vacuum', 'vacuum-cleaner', vc, { on: A.power(() => {}, { loop: 'vacuum' }) }, { say: 'the vacuum cleaner' });
  R.tick((dt, t) => { if (vac.st.on) vc.position.z = VZ + Math.sin(t * 3) * 0.06; });

  // ---------------------------------------------------------------- laundry basket with clothes (in front of the washer)
  const bk = K.G(r, -0.45, 0, -0.95);
  K.C(bk, 0.3, 0.25, 0.36, wicker, 0, 0, 0, 20, true); K.C(bk, 0.25, 0.25, 0.01, wicker, 0, 0.005, 0); K.T(bk, 0.3, 0.015, K.m('#8a6b46', { r: 0.9 }), 0, 0.36, 0, PI * 2, PI / 2);
  const pile = K.G(bk, 0, 0.28, 0);
  const pieceCols = ['#ffffff', '#b5654a', '#f1efe9', '#5b7fa6', '#ffffff', '#6f8f6a'];
  const isWhite = c => c === '#ffffff' || c === '#f1efe9';
  const pieces = pieceCols.map((c, i) => K.S(pile, 0.11, K.m(c, { r: 1 }), Math.cos(i) * 0.12, (i % 2) * 0.05, Math.sin(i) * 0.12, 1, 0.55, 1));
  const sortedPos = pieces.map((p, i) => new THREE.Vector3(isWhite(pieceCols[i]) ? -0.13 : 0.13, (i % 3) * 0.06, (i % 2 ? 0.07 : -0.07)));
  const homePos = pieces.map(p => p.position.clone());
  K.merge(bk);
  R.add('la_basket', 'laundry-basket', bk, { sort: { type: 'toggle', labels: ['Sort the laundry', 'Mix it up'], full: true, apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); pieces.forEach((p, i) => tw(eng, p.position, (v ? sortedPos : homePos)[i], 600, opts)); } } }, { say: 'the laundry basket' });
  R.add('la_clothes', 'clothes', pile, { take: A.take(pile, V3(-0.23, 0.15, -0.55), { labels: ['Load the washing machine', 'Take the clothes out'], full: true, hide: true, needs: () => washer.st.open, needsMsg: 'closed', after: v => { wa.clothesIn.visible = v; } }) }, { say: 'the clothes' });

  // ---------------------------------------------------------------- walnut folding table at the front of the left wall; the hamper in the corner
  const ft = K.G(r, LX + 0.3, 0, 1.18);
  K.RB(ft, 0.55, 0.04, 1.1, 0.01, walnutL, 0, 0.86, 0);
  for (const z of [-0.5, 0.5]) { K.B(ft, 0.5, 0.025, 0.025, black, 0, 0, z); K.B(ft, 0.025, 0.84, 0.025, black, 0.22, 0.02, z); K.B(ft, 0.025, 0.84, 0.025, black, -0.22, 0.02, z); K.B(ft, 0.5, 0.025, 0.025, black, 0, 0.82, z); }
  K.merge(ft);
  R.add('la_table', 'folding-table', ft, {}, { say: 'the folding table' });
  const TY = 0.9;
  const sw = K.G(ft, 0.02, TY, -0.36); const swM = K.m('#a9573f', { r: 1 });
  K.RB(sw, 0.32, 0.08, 0.27, 0.025, swM, 0, 0, 0); K.B(sw, 0.33, 0.02, 0.27, K.m('#8f4a36', { r: 1 }), 0, 0.03, 0);
  K.merge(sw);
  R.add('la_sweater', 'sweater', sw, { take: A.take(sw, V3(0.6, 0.9, 0.3), { labels: ['Put on the sweater', 'Take off the sweater'], full: true, hide: true }) }, { say: 'the sweater' });
  const ts = K.G(ft, 0.02, TY, -0.04, 0.05);
  const tsT = K.canvasTex('tshirt', 64, 64, (g, w, h) => { g.fillStyle = '#3d8b5a'; g.fillRect(0, 0, w, h); g.fillStyle = '#f1faee'; g.font = 'bold 22px sans-serif'; g.textAlign = 'center'; g.fillText('★', w / 2, h / 2 + 8); });
  K.RB(ts, 0.3, 0.035, 0.26, 0.012, K.m('#3d8b5a', { r: 1 }), 0, 0, 0); K.P(ts, 0.14, 0.14, K.m('#ffffff', { map: tsT, r: 1 }), 0, 0.036, 0, 0, -PI / 2);
  R.add('la_tshirt', 't-shirt', ts, { fold: A.once('Fold the T-shirt', (o, eng) => bob(eng, ts, 0.05, 1), { s: 'whoosh' }) }, { say: 'the T-shirt' });
  const pn = K.G(ft, 0.02, TY, 0.29); K.RB(pn, 0.3, 0.06, 0.32, 0.02, K.m('#6b5b45', { r: 1 }), 0, 0, 0); K.B(pn, 0.3, 0.004, 0.006, K.m('#5a4a36'), 0, 0.06, 0.0);
  K.merge(pn);
  R.add('la_pants', 'pants', pn, { take: A.take(pn, V3(0.6, 0.9, 0.3), { labels: ['Put the pants away', 'Take the pants out'], full: true, hide: true }) }, { say: 'the pants' });
  const shs = K.G(pn, 0, 0.06, 0.02, 0.2); K.RB(shs, 0.24, 0.035, 0.2, 0.012, K.m('#e2c27a', { r: 1 }), 0, 0, 0); K.B(shs, 0.006, 0.036, 0.16, K.m('#cdae64'), 0, 0, 0.0);
  R.add('la_shorts', 'shorts', shs, { take: A.take(shs, V3(0.6, 0.5, 0.3), { labels: ['Put on your shorts', 'Take off your shorts'], full: true, hide: true }) }, { say: 'the shorts' });
  const lr = K.G(ft, 0.15, TY, 0.1, 0.2);
  K.C(lr, 0.035, 0.035, 0.1, K.m('#f4f4f1', { r: 0.9 }), 0, 0, 0).rotation.z = PI / 2; lr.children[0].position.set(0, 0.035, 0);
  K.B(lr, 0.012, 0.012, 0.13, K.m('#2b2b2b'), 0, 0.035, 0.07); K.C(lr, 0.014, 0.014, 0.1, K.m('#c46a4a', { r: 0.5 }), 0, 0.035, 0.13).rotation.x = PI / 2; lr.children[2].position.set(0, 0.035, 0.18);
  R.add('la_lintroller', 'lint-roller', lr, { roll: A.once('Use the lint roller', (o, eng) => { if (eng) { const hz = lr.position.z; eng.tween(lr.position, { z: hz - 0.12 }, 200, () => eng.tween(lr.position, { z: hz }, 250)); } }, { s: 'zip' }) }, { say: 'the lint roller' });
  const sk = K.G(ft, -0.08, TY, 0.47); const skM = K.m('#c98a7a', { r: 0.5 });
  K.B(sk, 0.18, 0.01, 0.12, skM, 0, 0, 0); K.B(sk, 0.18, 0.06, 0.01, skM, 0, 0, -0.055); K.B(sk, 0.18, 0.06, 0.01, skM, 0, 0, 0.055); K.B(sk, 0.01, 0.06, 0.12, skM, -0.085, 0, 0); K.B(sk, 0.01, 0.06, 0.12, skM, 0.085, 0, 0);
  for (let i = 0; i < 4; i++) K.C(sk, 0.012, 0.012, 0.03, K.m(['#3498db', '#e74c3c', '#f1c40f', '#2ecc71'][i], { r: 0.8 }), -0.055 + i * 0.035, 0.01, -0.02);
  K.merge(sk, [], { vc: true });
  const skLid = K.G(sk, 0, 0.06, -0.06); K.B(skLid, 0.185, 0.012, 0.125, skM, 0, 0, 0.0625);
  R.add('la_sewingkit', 'sewing-kit', sk, { open: A.hinge(skLid, 'x', -1.6, { s: 'click', sc: 'click' }) }, { say: 'the sewing kit', focus: skLid });
  const th = K.G(ft, 0.16, TY, 0.5);
  K.C(th, 0.022, 0.022, 0.008, K.m('#c99a62', { r: 0.6 }), 0, 0, 0); K.C(th, 0.018, 0.018, 0.05, K.m('#3498db', { r: 0.9 }), 0, 0.008, 0); K.C(th, 0.022, 0.022, 0.008, K.m('#c99a62', { r: 0.6 }), 0, 0.058, 0);
  K.merge(th, [], { vc: true });
  R.add('la_thread', 'thread', th, { pull: A.once('Pull some thread', (o, eng) => { if (eng) wiggle(eng, th, 'y', 0.8, 2, 100); }, { s: 'zip' }) }, { say: 'the thread' });
  const nd = K.G(ft, 0.17, TY, 0.37);
  K.S(nd, 0.035, K.m('#e74c3c', { r: 0.9 }), 0, 0.025, 0, 1, 0.75, 1); const ndl = K.C(nd, 0.0025, 0.0025, 0.08, K.m('#d9dde1', { mt: 0.9, r: 0.2 }), 0, 0, 0); ndl.position.set(0.01, 0.06, 0); ndl.rotation.z = -0.4;
  K.S(nd, 0.006, K.m('#f1c40f'), -0.012, 0.055, 0.015);
  R.add('la_needle', 'needle', nd, { sew: A.once('Sew on a button', (o, eng) => { if (eng) wiggle(eng, ndl, 'z', 0.3, 3, 80); }, { s: 'tick' }) }, { say: 'the needle' });
  const hm = K.G(r, LX + 0.25, 0, 1.965, PI / 2);
  K.RB(hm, 0.45, 0.6, 0.38, 0.04, wicker, 0, 0, 0);
  const hlid = K.G(hm, 0, 0.6, -0.19); K.RB(hlid, 0.47, 0.04, 0.4, 0.02, K.m('#8a6b46', { r: 0.9 }), 0, 0, 0.19);
  K.S(hm, 0.1, K.m('#b5654a', { r: 1 }), 0.05, 0.55, 0.02, 1, 0.5, 1);
  K.merge(hm);
  R.add('la_hamper', 'hamper', hm, { open: A.hinge(hlid, 'x', -1.3, { s: 'click', sc: 'click' }) }, { say: 'the hamper' });

  // ---------------------------------------------------------------- ironing board and iron, in the light by the glass
  const ib = K.G(r, 0.74, 0, 0.78, -PI / 2);
  K.RB(ib, 1.25, 0.03, 0.36, 0.08, K.m('#ffffff', { map: K.tex.stripes('#d9d6cf', '#e6e3dc', [8, 2]), r: 1 }), 0, 0.85, 0);
  const legM = K.m('#2b2c30', { mt: 0.5, r: 0.4 });
  K.B(ib, 0.03, 0.95, 0.03, legM, -0.25, 0, 0).rotation.z = 0.45; K.B(ib, 0.03, 0.95, 0.03, legM, 0.25, 0, 0).rotation.z = -0.45;
  K.merge(ib);
  R.add('la_board', 'ironing-board', ib, {}, { say: 'the ironing board' });
  const iron = K.G(ib, 0.42, 0.88, 0, 0);
  K.RB(iron, 0.24, 0.06, 0.12, 0.03, K.m('#eef0f2', { r: 0.3 }), 0, 0, 0); K.B(iron, 0.24, 0.015, 0.12, chrome, 0, 0, 0); K.B(iron, 0.16, 0.012, 0.1, K.m('#5fa8c4', { r: 0.35 }), -0.02, 0.058, 0);
  K.T(iron, 0.07, 0.015, K.m('#2d3436'), -0.02, 0.1, 0, PI, 0, 0);
  const ironLed = K.S(iron, 0.01, K.m('#333', { e: '#ff3b30', ei: 0 }), 0.06, 0.065, 0.05);
  const ironSteam = K.G(iron, 0, 0, 0); for (let i = 0; i < 4; i++) K.S(ironSteam, 0.025, K.m('#ffffff', { o: 0.3 }), -0.05 + i * 0.04, 0.02, 0.08); ironSteam.visible = false;
  const ironObj = R.add('la_iron', 'iron', iron, { on: A.power(v => { ironLed.material.emissiveIntensity = v ? 2 : 0; ironSteam.visible = v; }) }, { say: 'the iron' });
  R.tick((dt, t) => { if (ironSteam.visible) ironSteam.children.forEach((s, i) => { const k = (t * 0.8 + i / 4) % 1; s.position.y = 0.02 + k * 0.15; s.material.opacity = 0.3 * (1 - k); }); });
  const shirt = K.G(ib, -0.15, 0.88, 0);
  const shirtM = K.m('#f1f1f1', { r: 1 });
  K.RB(shirt, 0.5, 0.02, 0.32, 0.01, shirtM, 0, 0.0, 0);
  const wrinkles = K.G(shirt); for (let i = 0; i < 5; i++) { const wr = K.C(wrinkles, 0.005, 0.005, 0.22, K.m('#cfcfcf', { r: 1 }), 0, 0, 0); wr.rotation.set(PI / 2, 0, 0.4 * (i % 2 ? 1 : -1)); wr.position.set(-0.2 + i * 0.1, 0.022, 0); }
  const stainG = K.G(shirt);
  const stain = K.C(stainG, 0.035, 0.035, 0.004, K.m('#8b5a2b', { r: 1 }), 0.12, 0.02, 0.05);
  R.add('la_shirt', 'shirt', shirt, {
    wrinkled: A.flag(v => { wrinkles.visible = v; }),
    iron: A.once('Iron the shirt', (o, eng) => {
      if (eng) { const hp = iron.position.clone(); eng.tween(iron.position, { x: -0.3 }, 400, () => eng.tween(iron.position, { x: 0.0 }, 400, () => eng.tween(iron.position, { x: hp.x }, 400))); setTimeout(() => eng.act('la_shirt', 'wrinkled', false, { quiet: true }), 600); }
      else wrinkles.visible = false;
    }, { s: 'whoosh', needs: () => ironObj.st.on, needsMsg: 'off' }),
  }, { say: 'the shirt' });
  R.add('la_stain', 'stain', stainG, {}, { say: 'the stain' });
  R.add('la_stainremover', 'stain-remover', srm, { spray: A.once('Spray the stain remover on the stain', (o, eng) => { if (eng) eng.tween(stain.scale, { x: 0.01, z: 0.01 }, 600); else stain.visible = false; }, { s: 'spray', reset: () => { stain.scale.set(1, 1, 1); stain.visible = true; } }) }, { say: 'the stain remover' });

  // ---------------------------------------------------------------- drying rack with socks, by the glass
  const rk = K.G(r, 1.02, 0, -0.95); const rkM = K.m('#eef0f1', { mt: 0.4, r: 0.35 });
  K.B(rk, 0.025, 1.0, 0.025, rkM, -0.4, 0, 0).rotation.x = 0.25; K.B(rk, 0.025, 1.0, 0.025, rkM, 0.4, 0, 0).rotation.x = 0.25;
  K.B(rk, 0.025, 1.0, 0.025, rkM, -0.4, 0, 0.3).rotation.x = -0.25; K.B(rk, 0.025, 1.0, 0.025, rkM, 0.4, 0, 0.3).rotation.x = -0.25;
  for (let i = 0; i < 4; i++) { const bar = K.C(rk, 0.007, 0.007, 0.8, rkM, 0, 0, 0); bar.rotation.z = PI / 2; bar.position.set(0, 0.62 + i * 0.1, 0.15 + (i % 2 ? 0.08 : -0.08)); }
  K.merge(rk);
  R.add('la_rack', 'drying-rack', rk, {}, { say: 'the drying rack' });
  const socks = K.G(rk, -0.15, 0.93, 0.07); for (let i = 0; i < 3; i++) { const sg = K.G(socks, i * 0.15, 0, 0); const c = ['#e2c27a', '#c98a7a', '#7fae9a'][i]; K.B(sg, 0.06, 0.16, 0.01, K.m(c, { r: 1 }), 0, -0.16, 0); K.B(sg, 0.06, 0.01, 0.09, K.m(c, { r: 1 }), 0, -0.17, 0.04); K.merge(sg); }
  R.add('la_socks', 'socks', socks, {}, { say: 'the socks' });

  // ---------------------------------------------------------------- retractable clothesline across the front of the room
  const CLZ = 1.15;
  const cl = K.G(r, 0, 2.32, CLZ);
  const lineMesh = K.C(cl, 0.004, 0.004, W, K.m('#f1f1f1'), 0, 0, 0); lineMesh.rotation.z = PI / 2; lineMesh.position.set(0, 0, 0);
  K.RB(cl, 0.05, 0.12, 0.16, 0.02, K.m('#f4f4f2', { r: 0.4 }), LX + 0.025, -0.06, 0); K.C(cl, 0.012, 0.012, 0.03, K.m('#9aa0a6'), RX - 0.015, -0.015, 0).rotation.z = PI / 2;
  const pins = K.G(cl); const pinM = K.m('#c89f6b', { r: 0.7 });
  const hanging = [];
  for (const [c, x] of [['#e4e1da', -1.3], ['#a8bdd3', -0.9], ['#c9c2b4', 1.3]]) { hanging.push(K.RB(cl, 0.34, 0.34, 0.02, 0.02, K.m(c, { r: 1 }), x, -0.36, 0)); K.B(pins, 0.015, 0.06, 0.02, pinM, x - 0.12, -0.04, 0); K.B(pins, 0.015, 0.06, 0.02, pinM, x + 0.12, -0.04, 0); }
  K.merge(pins);
  R.add('la_line', 'clothesline', cl, {}, { say: 'the clothesline', labelY: 2.27 });
  R.add('la_pin', 'clothespin', pins, {}, { say: 'the clothespins', labelY: 2.27 });
  R.tick((dt, t) => { hanging.forEach((c, i) => { c.rotation.x = Math.sin(t * 1.3 + i) * 0.06; }); });

  // ---------------------------------------------------------------- front wall: breaker box, tankless water heater; outlet on the back tiles
  R.outlet(0.2, 0.97, BZ + 0.006, 0, { id: 'la_outlet' });
  const wh = K.G(r, 1.15, 0, FZ - 0.08, PI);
  K.RB(wh, 0.34, 0.52, 0.14, 0.02, K.m('#f4f4f2', { r: 0.4 }), 0, 1.15, 0);
  K.B(wh, 0.1, 0.05, 0.006, K.m('#16171a', { r: 0.25 }), 0, 1.45, 0.071); K.B(wh, 0.05, 0.014, 0.004, K.m('#16171a', { e: '#66d9ff', ei: 1.2 }), 0, 1.468, 0.075);
  for (const s of [-1, 1]) K.C(wh, 0.014, 0.014, 0.85, K.m('#b87333', { mt: 0.8, r: 0.35 }), s * 0.09, 0.3, -0.01);
  K.C(wh, 0.01, 0.01, 0.95, K.m('#d9d9d6', { r: 0.5 }), 0.0, 0.2, -0.03);
  K.merge(wh, [], { vc: true });
  R.add('la_waterheater', 'water-heater', wh, {}, { say: 'the water heater' });
  const bx = K.G(r, -0.82, 1.02, FZ - 0.03, PI);
  K.B(bx, 0.36, 0.5, 0.05, K.m('#d9dcdf', { mt: 0.3, r: 0.45 }), 0, 0, 0.0);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) K.B(bx, 0.09, 0.03, 0.02, K.m('#2b2b2b'), -0.07 + j * 0.14, 0.08 + i * 0.065, 0.03);
  K.merge(bx, [], { vc: true });
  const bxDoor = K.G(bx, -0.18, 0, 0.03); K.B(bxDoor, 0.36, 0.5, 0.012, K.m('#e6e8ea', { mt: 0.3, r: 0.45 }), 0.18, 0, 0.006); K.B(bxDoor, 0.04, 0.012, 0.012, K.m('#2b2b2b'), 0.33, 0.25, 0.015);
  R.add('la_breaker', 'breaker-box', bx, { open: A.hinge(bxDoor, 'y', -1.8, { s: 'click', sc: 'doorClose' }) }, { say: 'the breaker box', focus: bxDoor });

  // ---------------------------------------------------------------- big plants by the glass
  const frond = (p, x, y, z, len, ang, tilt, mA, mB) => {
    const f = K.G(p, x, y, z); f.rotation.set(0, ang, 0);
    const n = 9; for (let k = 0; k < n; k++) { const t = k / (n - 1); const lf = K.S(f, 0.05 * (1 - t * 0.5), k % 2 ? mA : mB, t * len, Math.sin(t * 1.7) * len * tilt, 0, 1.3, 0.12, 0.5, 6); lf.rotation.z = Math.cos(t * 1.7) * tilt; }
    return f;
  };
  const fernA = K.m('#4b8a3e', { r: 0.65 }), fernB = K.m('#6ba653', { r: 0.65 });
  const st1 = K.G(r, 1.36, 0, 1.55);
  for (let i = 0; i < 3; i++) { const a = i * 2.09; const lg = K.B(st1, 0.015, 0.62, 0.015, black, Math.cos(a) * 0.17, 0, Math.sin(a) * 0.17); lg.rotation.set(Math.sin(a) * 0.08, 0, -Math.cos(a) * 0.08); }
  K.T(st1, 0.2, 0.008, black, 0, 0.6, 0, PI * 2, PI / 2); K.T(st1, 0.18, 0.006, black, 0, 0.12, 0, PI * 2, PI / 2);
  K.C(st1, 0.2, 0.16, 0.26, K.m('#a57a52', { r: 0.7 }), 0, 0.6, 0, 24);
  for (let i = 0; i < 14; i++) frond(st1, 0, 0.84, 0, 0.38 + (i % 3) * 0.09, i * 0.45, 0.9 - (i % 4) * 0.25, fernA, fernB);
  flatten(st1); K.merge(st1, [], { vc: true });
  R.add('la_fern', 'plant', st1, {}, { say: 'the plant', nofoot: true });
  const fl1 = K.G(r, 1.4, 0, -0.33);
  K.C(fl1, 0.17, 0.13, 0.34, K.m('#2b2c2e', { r: 0.6 }), 0, 0, 0, 24);
  for (let i = 0; i < 14; i++) frond(fl1, 0, 0.34, 0, 0.36 + (i % 3) * 0.1, i * 0.4, 1.2 - (i % 4) * 0.25, fernA, fernB);
  flatten(fl1); K.merge(fl1, [], { vc: true });
  R.add('la_fern2', 'plant', fl1, {}, { say: 'the plant', nofoot: true });

  // ---------------------------------------------------------------- the light: a flush square LED panel; the switch by the door
  R.lightSwitch(0.75, 1.15, FZ - 0.006, PI);
  const lp = K.G(r, 0, H, -0.35);
  K.B(lp, 0.64, 0.02, 0.64, K.m('#f2f2f0', { r: 0.5 }), 0, -0.02, 0);
  const panelM = K.m('#ffffff', { basic: true, tm: false }).clone();
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.58), panelM); panel.rotation.x = PI / 2; panel.position.set(0, -0.0205, 0); lp.add(panel);
  const mainL = new THREE.PointLight('#fff3e2', 0, 8, 1.5); mainL.position.set(0, H - 0.45, -0.3); r.add(mainL);
  const hemi = R.hemi, hemiBase = hemi.intensity;
  R.add('la_light', 'ceiling-light', lp, { on: A.power(v => {
    mainL.intensity = v ? 6 : 0; hemi.intensity = hemiBase * (v ? 1.2 : 1);
    tileGlow.visible = railGlow.visible = v;
    if (v) panelM.color.setRGB(2.4, 2.3, 2.15); else panelM.color.set('#8d8c89');
    const sw = byId('la_switch'); if (sw) { sw.st.on = v; sw.flip && sw.flip(v); }
  }) }, { say: 'the light', labelY: H - 0.35 });
  R.cfg.p = 'la';
  R.startStates = { la_light: { on: true } };
}

// ================================================================ GARAGE
// A bright modern garage in the style of the rest of the house: light polished-concrete floor, white walls,
// linear LED lights, a walnut slatted wall around a black-framed frosted-glass garage door, a workbench with grey
// cabinets and a walnut top under a black pegboard, black shelving with walnut shelves, and a compact crossover SUV
// (a generic one: no maker's badge or name). Every object, word and action of the earlier garage is still here.
function garage(K, R) {
  const { THREE } = K, PI = Math.PI;
  const H = 3, W = 6, D = 6.5, LX = -W / 2, RX = W / 2, BZ = -D / 2, FZ = D / 2;
  const V3 = (px, py, pz) => new THREE.Vector3(px, py, pz);
  const byId = id => R.objects.find(o => o.id === id);
  const sheet = (p, w, h, mat, x, y, z, ry = 0, tile = 0.5) => {
    const me = K.P(p, w, h, mat, x, y, z, ry); const uv = me.geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile, uv.getY(i) * h / tile);
    return me;
  };
  // light polished concrete with saw-cut joints (one 1.4 m slab per texture)
  const floorTex = K.canvasTex('g-concrete', 512, 512, (g, w, h) => {
    g.fillStyle = '#cfcdc8'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 320; i++) { const x = K.rnd() * w, y = K.rnd() * h, rr = 8 + K.rnd() * 46; g.fillStyle = K.rnd() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(80,78,74,0.04)'; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); }
    for (let i = 0; i < 12000; i++) { g.fillStyle = K.rnd() > 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)'; g.fillRect(K.rnd() * w, K.rnd() * h, 1, 1); }
    g.fillStyle = '#a9a7a1'; g.fillRect(0, 0, w, 2); g.fillRect(0, 0, 2, h);
  });
  R.lights('day', [0, 4, -8]);
  R.hemi.intensity *= 0.55; R.sun.intensity *= 0.45;
  R.shell({ w: W, d: D, h: H, yaw: 0.54, door: 1.9, floor: K.m('#ffffff', { map: floorTex, r: 0.32 }),
    wall: K.m('#ffffff', { map: K.tex.noise('#efede9', [3, 2], 0.01), r: 0.9 }),
    ceil: K.m('#ffffff', { map: K.tex.noise('#f4f3f0', [3, 2], 0.006), r: 0.95 }), base: '#d9d6d0',
    openings: [{ side: 'back', a: -1.6, b: 1.6, lo: 0, hi: 2.4 }] });
  R.ambient = ['hum'];
  R.envIntensity = 0.42;
  const r = R.root, steel = K.m('#b8bec4', { mt: 0.85, r: 0.3 }), black = K.m('#1c1d20', { r: 0.6 });
  const matte = K.m('#202124', { r: 0.45, mt: 0.35 });
  const walnut = K.m('#5c4637', { map: K.photo('assets/tex/oak.jpg', [1, 1], '#917962'), r: 0.55 });
  const walnutL = K.m('#9a7656', { map: K.photo('assets/tex/oak.jpg', [1, 1], '#917962'), r: 0.55 });
  const greyCab = K.m('#ffffff', { map: K.tex.noise('#8f9395', [2, 2], 0.012), r: 0.75 });
  const gapM = K.m('#5b5f62', { r: 0.8 });
  const pull = (p, w, x, y, z, ry = 0) => { const g = K.G(p, x, y, z, ry); K.B(g, w, 0.012, 0.03, matte, 0, 0, 0.012); return g; };

  // ---------------------------------------------------------------- driveway, garden, walnut slats around the garage door
  const drv = K.P(r, 8, 6, K.m('#ffffff', { map: K.tex.noise('#c4c1ba', [4, 3], 0.06), r: 0.85 }), 0, 0.001, -6.3, 0, -PI / 2); R.floors.push(drv);
  K.P(r, 16, 6, K.m('#ffffff', { basic: true, map: K.tex.sky('#8fc6ff', '#e3f1ff', 'trees') }), 0, 2.5, -9.2);
  const slats = K.G(r);
  const backM = K.m('#2b211b', { r: 0.8 });
  K.Bs(slats, 1.4, H, 0.012, backM, (LX + -1.6) / 2, 0, BZ + 0.006); K.Bs(slats, 1.4, H, 0.012, backM, (1.6 + RX) / 2, 0, BZ + 0.006); K.Bs(slats, 3.2, H - 2.4, 0.012, backM, 0, 2.4, BZ + 0.006);
  for (let x = LX + 0.05; x < RX - 0.02; x += 0.1) {
    if (x > -1.62 && x < 1.62) K.Bs(slats, 0.06, H - 2.42, 0.03, walnut, x, 2.42, BZ + 0.027);
    else K.Bs(slats, 0.06, H, 0.03, walnut, x, 0, BZ + 0.027);
  }
  K.merge(slats);
  R.add('g_slats', 'wood-slat-wall', slats, {}, { say: 'the wood slat wall', nofoot: true });
  // black door frame around the opening
  const df = K.G(r); for (const s of [-1, 1]) K.Bs(df, 0.08, 2.44, 0.1, matte, s * 1.64, 0, BZ + 0.05); K.Bs(df, 3.36, 0.08, 0.1, matte, 0, 2.4, BZ + 0.05); K.merge(df);

  // ---------------------------------------------------------------- the garage door: black aluminium sections with frosted glass
  const gdoor = K.G(r, 0, 0, BZ);
  const panels = K.G(gdoor);
  const frost = K.m('#eef2f4', { e: '#ffffff', ei: 0.5, r: 0.2 });
  for (let i = 0; i < 5; i++) {
    K.Bs(panels, 3.2, 0.06, 0.05, matte, 0, i * 0.48, 0);
    for (let k = 0; k < 4; k++) K.Bs(panels, 0.74, 0.43, 0.03, frost, -1.2 + k * 0.8, i * 0.48 + 0.04, 0.005);
    for (let k = 0; k <= 4; k++) K.Bs(panels, 0.06, 0.42, 0.05, matte, -1.6 + k * 0.8 + (k === 0 ? 0.03 : k === 4 ? -0.03 : 0), i * 0.48 + 0.06, 0);
  }
  K.Bs(panels, 3.2, 0.04, 0.05, matte, 0, 2.36, 0);
  K.merge(panels);
  const hemi0 = R.hemi.intensity, sun0 = R.sun.intensity;
  R.add('g_garagedoor', 'garage-door', gdoor, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) { snd(eng, opts, 'whoosh'); if (eng && !opts.instant) { sound.loop('drill', true); setTimeout(() => sound.loop('drill', false), 1600); } tw(eng, panels.position, { y: v ? 2.25 : 0 }, 1800, opts); tw(eng, panels.scale, { y: v ? 0.08 : 1 }, 1800, opts); tw(eng, R.hemi, { intensity: v ? hemi0 * 1.45 : hemi0 }, 1800, opts); tw(eng, R.sun, { intensity: v ? sun0 * 2.2 : sun0 }, 1800, opts); } } }, { say: 'the garage door' });

  // ---------------------------------------------------------------- the car: a compact crossover SUV facing the room
  const car = K.G(r, -1.1, 0, -0.6, 0);
  const paint = K.m('#f2f3f1', { r: 0.22, mt: 0.15 });
  const trim = K.m('#18191b', { r: 0.5 }), gloss = K.m('#0e0f11', { r: 0.14, mt: 0.35 });
  const glassM = K.m('#2a3a48', { r: 0.06, mt: 0.75 });
  // a side profile (z forward, y up) pushed out across the car's width, with rounded edges
  const BEV = 0.05;
  const extrude = (p, draw, width, mat) => {
    const sh = new THREE.Shape(); draw(sh);
    const geo = new THREE.ExtrudeGeometry(sh, { depth: width - 2 * BEV, bevelEnabled: true, bevelThickness: BEV, bevelSize: BEV, bevelSegments: K.low ? 1 : 2, curveSegments: K.low ? 5 : 8 });
    const me = new THREE.Mesh(geo, mat); me.rotation.y = -PI / 2; me.position.x = (width - 2 * BEV) / 2;
    me.castShadow = K.shadows; me.receiveShadow = K.shadows; p.add(me); return me;
  };
  extrude(car, s => {
    s.moveTo(-2.15, 0.32); s.lineTo(-1.79, 0.32); s.lineTo(-1.79, 0.36); s.absarc(-1.32, 0.36, 0.47, PI, 0, true);
    s.lineTo(-0.85, 0.32); s.lineTo(0.85, 0.32); s.lineTo(0.85, 0.36); s.absarc(1.32, 0.36, 0.47, PI, 0, true);
    s.lineTo(1.79, 0.32); s.lineTo(2.12, 0.32); s.quadraticCurveTo(2.22, 0.34, 2.22, 0.48); s.lineTo(2.22, 0.7);
    s.quadraticCurveTo(2.2, 0.8, 2.06, 0.84); s.lineTo(1.15, 1.0); s.lineTo(0.95, 1.07); s.lineTo(-1.7, 1.18);
    s.lineTo(-2.08, 1.14); s.quadraticCurveTo(-2.2, 1.02, -2.2, 0.92); s.lineTo(-2.2, 0.5); s.quadraticCurveTo(-2.2, 0.32, -2.15, 0.32);
  }, 1.8, paint);
  extrude(car, s => {
    s.moveTo(1.12, 0.95); s.lineTo(0.22, 1.55); s.quadraticCurveTo(0.12, 1.6, 0.0, 1.6); s.lineTo(-1.45, 1.6);
    s.quadraticCurveTo(-1.7, 1.59, -1.78, 1.5); s.lineTo(-2.02, 1.1); s.lineTo(-2.0, 0.98); s.lineTo(1.12, 0.95);
  }, 1.46, glassM);
  // black roof with rails, pillars, body-coloured rear pillar, door seams and handles
  K.RB(car, 1.5, 0.035, 1.8, 0.015, gloss, 0, 1.64, -0.62);
  for (const s of [-1, 1]) {
    K.B(car, 0.035, 0.04, 1.5, trim, s * 0.6, 1.672, -0.65);
    K.B(car, 0.03, 0.5, 0.09, trim, s * 0.745, 1.06, -0.45);
    for (const z of [0.86, -0.45, -1.36]) K.B(car, 0.006, 0.6, 0.006, gapM, s * 0.903, 0.42, z);
    for (const z of [0.12, -0.98]) K.B(car, 0.025, 0.03, 0.13, trim, s * 0.91, 0.9, z);
    K.B(car, 0.02, 0.13, 1.66, trim, s * 0.905, 0.3, 0);
    for (const z of [-1.32, 1.32]) K.T(car, 0.44, 0.045, trim, s * 0.89, 0.36, z, PI, 0, PI / 2);
  }
  // front: thin bar between the headlights, wide black grille, black lower bumper; rear: black bumper
  const gT = K.canvasTex('g-grille', 128, 64, (g, w, h) => { g.fillStyle = '#0d0e10'; g.fillRect(0, 0, w, h); g.strokeStyle = '#3a3d42'; g.lineWidth = 2; for (let y = 4; y < h; y += 10) for (let x = (y / 10 % 2) * 7; x < w; x += 14) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + 5, y + 4); g.lineTo(x + 10, y); g.stroke(); } });
  K.B(car, 1.34, 0.24, 0.02, K.m('#ffffff', { map: gT, r: 0.35 }), 0, 0.34, 2.272);
  K.B(car, 0.86, 0.035, 0.02, gloss, 0, 0.69, 2.272);
  K.B(car, 1.72, 0.12, 0.05, trim, 0, 0.24, 2.25); K.B(car, 1.72, 0.16, 0.05, trim, 0, 0.26, -2.24);
  for (const s of [-1, 1]) K.B(car, 0.42, 0.1, 0.015, gloss, s * 0.64, 0.62, 2.268);
  K.merge(car);
  R.add('g_car', 'car', car, { honk: A.once('Honk the horn', () => {}, { s: 'honk' }) }, { say: 'the car' });
  // headlights: slim C-shaped LED strips
  const hlM = K.m('#d9dee2', { e: '#fff6d8', ei: 0, r: 0.1, mt: 0.5 });
  const hl = K.G(car);
  for (const s of [-1, 1]) { K.B(hl, 0.38, 0.04, 0.02, hlM, s * 0.63, 0.67, 2.282); K.B(hl, 0.035, 0.11, 0.02, hlM, s * 0.83, 0.6, 2.28); }
  const beamL = new THREE.SpotLight('#fff6d8', 0, 8, 0.45, 0.5, 1.2); beamL.position.set(0, 0.66, 2.35); beamL.target.position.set(0, 0.2, 6); car.add(beamL); car.add(beamL.target);
  K.merge(hl);
  R.add('g_headlights', 'headlights', hl, { on: A.power(v => { hlM.emissiveIntensity = v ? 3 : 0; beamL.intensity = v ? 30 : 0; }) }, { say: 'the headlights' });
  // tires on two-tone alloy wheels
  const tires = K.G(car);
  const tireM = K.m('#1b1b1b', { r: 0.9 }), rimD = K.m('#3a3d41', { mt: 0.7, r: 0.35 }), rimS = K.m('#d3d7db', { mt: 0.9, r: 0.22 });
  for (const [x, z] of [[-0.8, 1.32], [0.8, 1.32], [-0.8, -1.32], [0.8, -1.32]]) {
    const s = Math.sign(x);
    const t = K.C(tires, 0.36, 0.36, 0.24, tireM, 0, 0, 0, 20); t.rotation.z = PI / 2; t.position.set(x, 0.36, z);
    const d = K.C(tires, 0.25, 0.25, 0.02, rimD, 0, 0, 0, 16); d.rotation.z = PI / 2; d.position.set(x + s * 0.115, 0.36, z);
    for (let k = 0; k < 5; k++) { const a = k * 2 * PI / 5; const sp = K.B(tires, 0.014, 0.21, 0.055, rimS, 0, 0, 0); sp.rotation.x = a; sp.position.set(x + s * 0.127, 0.36 + Math.cos(a) * 0.13, z + Math.sin(a) * 0.13); }
    const cap = K.C(tires, 0.05, 0.05, 0.02, rimS, 0, 0, 0, 16); cap.rotation.z = PI / 2; cap.position.set(x + s * 0.13, 0.36, z);
  }
  K.merge(tires);
  R.add('g_tire', 'tire', tires, {}, { say: 'the tires' });

  // ---------------------------------------------------------------- workbench (right wall): grey cabinets, walnut top, black pegboard, wall cabinet
  const wb = K.G(r, 2.65, 0, -0.4, -PI / 2);
  K.RB(wb, 2.0, 0.06, 0.65, 0.012, walnutL, 0, 0.85, 0);
  for (const cx of [-0.62, 0.62]) {
    K.B(wb, 0.72, 0.8, 0.6, greyCab, cx, 0.05, -0.01);
    K.B(wb, 0.7, 0.05, 0.56, matte, cx, 0, -0.01);
    for (const y of [0.33, 0.6]) K.B(wb, 0.7, 0.004, 0.004, gapM, cx, y, 0.291);
    for (const y of [0.25, 0.53, 0.78]) pull(wb, 0.16, cx, y, 0.29);
  }
  K.B(wb, 0.5, 0.025, 0.55, walnutL, 0, 0.2, 0);
  K.merge(wb); wb.children.filter(c => c.isGroup && !c.children.some(m => !m.isMesh)).forEach(c => K.merge(c));
  R.add('g_bench', 'workbench', wb, {}, { say: 'the workbench' });
  const pegT = K.canvasTex('g-peg', 64, 64, (g, w, h) => { g.fillStyle = '#2a2c30'; g.fillRect(0, 0, w, h); g.fillStyle = '#121316'; for (let y = 8; y < h; y += 16) for (let x = 8; x < w; x += 16) { g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fill(); } });
  const peg = K.G(wb, 0, 1.15, -0.31);
  K.B(peg, 1.9, 1.0, 0.02, K.m('#ffffff', { map: pegT, r: 0.7 }), 0, 0, 0);
  { const pm = peg.children[0]; const uv = pm.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.9 / 0.25, uv.getY(i) * 1.0 / 0.25); }
  const wc = K.G(r, 2.82, 2.22, -0.4, -PI / 2); // the wall cabinet over the bench (its own piece, not part of the workbench's picture)
  K.B(wc, 1.9, 0.6, 0.34, greyCab, 0, 0, 0); K.B(wc, 0.004, 0.58, 0.004, gapM, 0, 0.01, 0.171); K.B(wc, 0.004, 0.58, 0.004, gapM, -0.48, 0.01, 0.171); K.B(wc, 0.004, 0.58, 0.004, gapM, 0.48, 0.01, 0.171);
  for (const x of [-0.53, -0.43, 0.43, 0.53]) pull(wc, 0.1, x, 0.06, 0.17);
  const { led } = glowKit(K);
  const ledM = led(wc, 1.8, 0.006, 0.012, 0, -0.006, 0.1);
  K.merge(wc, [ledM]);
  R.add('g_cabinet', 'cabinet', wc, {}, { say: 'the cabinet', nofoot: true });
  const tools = K.G(peg);
  // hammer
  const ham = K.G(tools, -0.7, 0.55, 0.03); K.B(ham, 0.03, 0.3, 0.03, K.m('#a0522d', { r: 0.6 }), 0, -0.15, 0); K.B(ham, 0.14, 0.05, 0.05, K.m('#4a4e54', { mt: 0.8, r: 0.3 }), 0.02, 0.13, 0);
  R.add('g_hammer', 'hammer', ham, { hit: A.once('Hammer the nail', (o, eng) => { if (eng) wiggle(eng, ham, 'z', 0.5, 4, 90); }, { s: 'staple' }) }, { say: 'the hammer' });
  const sd = K.G(tools, -0.45, 0.55, 0.03); K.C(sd, 0.022, 0.022, 0.12, K.m('#f39c12', { r: 0.4 }), 0, -0.12, 0); K.C(sd, 0.006, 0.006, 0.18, steel, 0, -0.3, 0);
  R.add('g_screwdriver', 'screwdriver', sd, {}, { say: 'the screwdriver' });
  const pl = K.G(tools, 0.3, 0.55, 0.03); for (let i = 0; i < 4; i++) K.B(pl, 0.03, 0.24, 0.018, K.m(['#2980b9', '#c0392b', '#27ae60', '#8e44ad'][i], { r: 0.5 }), i * 0.08, -0.15, 0); K.merge(pl);
  R.add('g_tools', 'tools', tools, {}, { say: 'the tools' });
  // toolbox on bench with wrench inside
  const tb = K.G(wb, -0.45, 0.91, 0.05);
  const tbM = K.m('#d63031', { r: 0.4, mt: 0.3 });
  K.B(tb, 0.5, 0.2, 0.25, tbM, 0, 0, 0);
  const tbLid = K.G(tb, 0, 0.2, -0.125); K.B(tbLid, 0.5, 0.06, 0.25, tbM, 0, 0, 0.125); K.B(tbLid, 0.2, 0.03, 0.03, K.m('#2d3436'), 0, 0.06, 0.125);
  const wr = K.G(tb, 0.05, 0.2, 0, 0); K.B(wr, 0.26, 0.012, 0.03, steel, 0, 0, 0); K.T(wr, 0.025, 0.008, steel, 0.14, 0.006, 0, PI * 1.5, PI / 2);
  const tbo = R.add('g_toolbox', 'toolbox', tb, { open: A.hinge(tbLid, 'x', -1.4, { s: 'click', sc: 'click' }) }, { say: 'the toolbox' });
  R.add('g_wrench', 'wrench', wr, { take: A.take(wr, new THREE.Vector3(0.2, 0.45, 0.45), { labels: ['Take the wrench', 'Put the wrench back'], full: true, rot: { x: 0, y: 0.6, z: 0.6 }, needs: () => tbo.st.open, needsMsg: 'closed' }) }, { say: 'the wrench' });
  // drill, flashlight, nails, screws on the bench
  const dri = K.G(wb, 0.25, 0.91, 0.05, 0.4);
  K.RB(dri, 0.22, 0.09, 0.07, 0.03, K.m('#f1c40f', { r: 0.4 }), 0, 0.14, 0); K.RB(dri, 0.06, 0.16, 0.06, 0.02, K.m('#2d3436', { r: 0.5 }), -0.05, 0, 0);
  const bit = K.C(dri, 0.006, 0.006, 0.1, steel, 0.16, 0.18, 0); bit.rotation.z = PI / 2; bit.position.set(0.16, 0.185, 0);
  R.add('g_drill', 'drill', dri, { on: A.power(() => {}, { loop: 'drill' }) }, { say: 'the drill' });
  R.tick(dt => { const d = byId('g_drill'); if (d.st.on) bit.rotation.x += dt * 40; });
  const fla = K.G(wb, 0.6, 0.91, 0.15, -0.3);
  K.C(fla, 0.025, 0.025, 0.2, K.m('#2c3e50', { r: 0.4 }), 0, 0.025, 0).rotation.z = PI / 2; fla.children[0].position.set(0, 0.03, 0);
  K.C(fla, 0.035, 0.025, 0.05, K.m('#95a5a6', { mt: 0.8 }), 0.12, 0.03, 0).rotation.z = PI / 2; fla.children[1].position.set(0.12, 0.03, 0);
  const flaLens = K.C(fla, 0.03, 0.03, 0.005, K.m('#fff', { e: '#fff6c8', ei: 0 }), 0.145, 0.03, 0); flaLens.rotation.z = PI / 2; flaLens.position.set(0.147, 0.03, 0);
  const flaL = new THREE.SpotLight('#fff6c8', 0, 6, 0.4, 0.5, 1.5); flaL.position.set(0.15, 0.03, 0); flaL.target.position.set(2, -0.4, 0); fla.add(flaL); fla.add(flaL.target);
  R.add('g_flashlight', 'flashlight', fla, { on: A.power(v => { flaL.intensity = v ? 12 : 0; flaLens.material.emissiveIntensity = v ? 3 : 0; }) }, { say: 'the flashlight' });
  const jar = (id, w, x, c) => { const g = K.G(wb, x, 0.91, -0.18); K.C(g, 0.05, 0.05, 0.1, K.m('#e8f4ff', { o: 0.45, r: 0.05 }), 0, 0, 0); K.C(g, 0.052, 0.052, 0.02, K.m(c), 0, 0.1, 0); for (let i = 0; i < 8; i++) K.C(g, 0.003, 0.003, 0.05, steel, (K.rnd() - 0.5) * 0.06, 0.01, (K.rnd() - 0.5) * 0.06).rotation.z = K.rnd(); K.merge(g); R.add(id, w, g, {}, { say: 'the ' + w + 's' }); };
  jar('g_nail', 'nail', 0.75, '#c0392b'); jar('g_screw', 'screw', 0.88, '#2980b9');
  const cord = K.G(peg, 0.75, 0.3, 0.05); for (let i = 0; i < 4; i++) K.T(cord, 0.12 - i * 0.004, 0.012, K.m('#f39c12', { r: 0.5 }), 0, -0.1, i * 0.012, PI * 2, 0, 0);
  K.merge(cord);
  R.add('g_cord', 'extension-cord', cord, {}, { say: 'the extension cord' });

  // ---------------------------------------------------------------- shelving (left wall): black frame, walnut shelves, grey bins
  const sh = K.G(r, -2.7, 0, 1.6, PI / 2);
  for (const x of [-0.75, 0.75]) for (const z of [-0.2, 0.2]) K.B(sh, 0.035, 2.0, 0.035, matte, x, 0, z);
  for (let i = 0; i < 4; i++) K.B(sh, 1.55, 0.03, 0.45, walnutL, 0, 0.3 + i * 0.5, 0);
  R.add('g_shelf', 'shelf', sh, {}, { say: 'the shelf' });
  const binM = K.m('#a3a8ac', { r: 0.6 }), binL = K.m('#7f8488', { r: 0.6 });
  const bins = K.G(sh);
  K.RB(bins, 0.45, 0.28, 0.36, 0.02, binM, -0.45, 1.33, 0); K.B(bins, 0.46, 0.025, 0.37, binL, -0.45, 1.61, 0);
  K.RB(bins, 0.36, 0.24, 0.36, 0.02, binM, 0.4, 0.83, 0); K.B(bins, 0.37, 0.025, 0.37, binL, 0.4, 1.07, 0);
  K.RB(bins, 0.5, 0.22, 0.36, 0.02, binM, -0.35, 0.33, 0); K.B(bins, 0.51, 0.025, 0.37, binL, -0.35, 0.55, 0);
  K.merge(bins); R.add('g_bins', 'storage-bin', bins, {}, { say: 'the storage bins', nofoot: true });
  const cans = K.G(sh, 0.2, 1.83, 0); for (let i = 0; i < 3; i++) { K.C(cans, 0.08, 0.08, 0.16, K.m(['#3498db', '#e74c3c', '#f1c40f'][i], { mt: 0.5, r: 0.4 }), -0.4 + i * 0.2, 0, 0); K.C(cans, 0.081, 0.081, 0.01, steel, -0.4 + i * 0.2, 0.16, 0); }
  K.merge(sh); K.merge(cans);
  R.add('g_paint', 'paint', cans, {}, { say: 'the paint cans' });
  const boxM = K.m('#c69c6d', { r: 0.95 });
  const box = K.G(r, -1.6, 0, 2.3); K.B(box, 0.45, 0.32, 0.38, boxM, 0, 0, 0); K.B(box, 0.46, 0.02, 0.06, K.m('#d9b98c'), 0, 0.32, 0);
  R.add('g_box', 'box', box, { take: A.take(box, new THREE.Vector3(-2.7, 1.83, 2.05), { labels: ['Put the box on the shelf', 'Take the box down'], full: true }) }, { say: 'the box' });
  // ladder leaning on the left wall
  const lad = K.G(r, -2.48, 0, -1.6, PI / 2); const ladM = K.m('#c9ced2', { mt: 0.8, r: 0.3 });
  const ladInner = K.G(lad); ladInner.rotation.x = -0.2;
  K.B(ladInner, 0.05, 2.4, 0.03, ladM, -0.22, 0, 0); K.B(ladInner, 0.05, 2.4, 0.03, ladM, 0.22, 0, 0); for (let i = 0; i < 7; i++) K.B(ladInner, 0.44, 0.03, 0.04, ladM, 0, 0.25 + i * 0.32, 0);
  K.merge(ladInner);
  R.add('g_ladder', 'ladder', lad, {}, { say: 'the ladder' });

  // ---------------------------------------------------------------- bike + helmet + pump (front right)
  const bike = K.G(r, 1.8, 0, 1.9, PI / 2.3);
  const wheel = (x) => { const w = K.G(bike, x, 0.34, 0); K.T(w, 0.32, 0.025, K.m('#1b1b1b', { r: 0.9 }), 0, 0, 0, PI * 2, 0, 0); for (let i = 0; i < 8; i++) K.B(w, 0.004, 0.6, 0.004, steel, 0, -0.3, 0).rotation.z = (i / 8) * PI; return w; };
  const w1 = wheel(-0.52), w2 = wheel(0.52);
  w1.children.forEach((c, i) => { if (i > 0) c.position.set(0, 0, 0); }); w2.children.forEach((c, i) => { if (i > 0) c.position.set(0, 0, 0); });
  const fM = K.m('#16a085', { r: 0.35, mt: 0.4 });
  const bar = (x1, y1, x2, y2) => { const len = Math.hypot(x2 - x1, y2 - y1); const b = K.C(bike, 0.018, 0.018, len, fM, 0, 0, 0); b.position.set((x1 + x2) / 2, (y1 + y2) / 2, 0); b.rotation.z = Math.atan2(y2 - y1, x2 - x1) - PI / 2; };
  bar(-0.52, 0.34, -0.05, 0.36); bar(-0.05, 0.36, 0.38, 0.72); bar(-0.05, 0.36, -0.15, 0.75); bar(-0.15, 0.75, 0.38, 0.72); bar(0.38, 0.72, 0.52, 0.34); bar(-0.52, 0.34, -0.15, 0.75);
  K.RB(bike, 0.2, 0.04, 0.08, 0.02, black, -0.18, 0.78, 0); K.C(bike, 0.012, 0.012, 0.4, black, 0.4, 0.88, 0).rotation.x = PI / 2; bike.children[bike.children.length - 1].position.set(0.4, 0.88, 0);
  K.merge(w1); K.merge(w2); K.merge(bike);
  R.add('g_bike', 'bike', bike, { spin: A.once('Spin the wheel', (o, eng) => { if (eng) eng.tween(w1.rotation, { z: w1.rotation.z - 12 }, 1500); }, { s: 'whoosh' }) }, { say: 'the bike' });
  const pump = K.G(r, 2.35, 0, 1.35);
  K.B(pump, 0.22, 0.02, 0.08, black, 0, 0, 0); K.C(pump, 0.03, 0.03, 0.6, K.m('#2c82c9', { r: 0.4 }), 0, 0.02, 0);
  const handle = K.G(pump, 0, 0.62, 0); K.C(handle, 0.008, 0.008, 0.25, steel, 0, 0, 0); K.B(handle, 0.22, 0.03, 0.03, black, 0, 0.25, 0);
  K.merge(pump);
  R.add('g_pump', 'pump-up', pump, { pump: A.once('Pump up the tire', (o, eng) => { if (eng) { let k = 0; const go = () => { if (k++ > 5) return; eng.tween(handle.position, { y: 0.4 }, 160, () => eng.tween(handle.position, { y: 0.62 }, 160, go)); }; go(); } }, { s: 'pump' }) }, { say: 'the bike pump' });
  const helm = K.G(r, 2.95, 1.6, 1.9, -PI / 2);
  K.S(helm, 0.15, K.m('#e84393', { r: 0.3 }), 0, 0, 0.12, 1, 0.75, 1.2); K.C(helm, 0.01, 0.01, 0.05, steel, 0, 0, 0).rotation.x = PI / 2;
  R.add('g_helmet', 'helmet', helm, { take: A.take(helm, new THREE.Vector3(1.9, 1.75, 2.4), { labels: ['Put on your helmet', 'Hang up your helmet'], full: true, hide: true }) }, { say: 'your helmet' });
  // broom
  const br = K.G(r, 2.75, 0, 2.6); const brI = K.G(br); brI.rotation.z = 0.18;
  K.C(brI, 0.012, 0.012, 1.3, K.m('#2b2c30', { r: 0.5 }), 0, 0.12, 0); K.B(brI, 0.3, 0.12, 0.06, K.m('#d8b35a', { r: 1 }), 0, 0, 0);
  K.merge(brI);
  R.add('g_broom', 'broom', br, { sweep: A.once('Sweep the floor', (o, eng) => { if (eng) wiggle(eng, brI, 'x', 0.35, 6, 150); }, { s: 'sweep' }) }, { say: 'the broom' });

  // ---------------------------------------------------------------- more detail
  const gdo = byId('g_garagedoor');
  const pushDoor = (o, eng) => { if (eng) setTimeout(() => eng.act('g_garagedoor', 'open', !gdo.st.open), 250); };
  R.outlet(2.995, 1.05, 0.75, -PI / 2, { id: 'g_outlet' });
  const dg = K.G(r); dg.add(drv);
  R.add('g_driveway', 'driveway', dg, {}, { say: 'the driveway', labelY: 0.3 });
  // car details: windshield + wipers, side mirrors, hood (engine under it), liftgate, license plate
  const ws = K.G(car); const wsp = K.G(ws, 0, 0.95, 1.12); wsp.rotation.x = -0.983;
  K.B(wsp, 1.38, 1.04, 0.008, K.m('#2a4152', { r: 0.04, mt: 0.7 }), 0, 0.01, 0.056);
  for (const s of [-1, 1]) K.B(wsp, 0.07, 1.06, 0.012, trim, s * 0.725, 0, 0.052);
  const wip = K.G(wsp, 0, 0, 0.068); const wipers = [];
  for (const wx of [-0.5, 0.16]) { const w = K.G(wip, wx, 0.04, 0); K.B(w, 0.02, 0.52, 0.02, black, 0, 0, 0); w.rotation.z = -1.4; wipers.push(w); }
  const wpo = R.add('g_wiper', 'windshield-wiper', wip, { on: A.power(v => { if (!v) wipers.forEach(w => { w.rotation.z = -1.4; }); }, { labels: ['Turn on the wipers', 'Turn off the wipers'], full: true }) }, { say: 'the windshield wipers', front: new K.THREE.Vector3(0, 0.3, 1) });
  R.tick((dt, t) => { if (wpo.st.on) { const a = -1.4 + (1 - Math.cos(t * 4)) * 0.7; wipers.forEach(w => { w.rotation.z = a; }); } });
  R.add('g_windshield', 'windshield', ws, {}, { say: 'the windshield' });
  const mir = K.G(car); const mirs = [];
  for (const s of [-1, 1]) { const mp = K.G(mir, s * 0.86, 1.04, 0.82); K.B(mp, 0.08, 0.025, 0.03, trim, s * 0.04, 0, 0); K.RB(mp, 0.2, 0.12, 0.08, 0.03, gloss, s * 0.15, -0.03, 0); K.B(mp, 0.17, 0.095, 0.004, K.m('#d6e6f2', { r: 0.05, mt: 0.85 }), s * 0.15, -0.02, -0.042); K.B(mp, 0.12, 0.012, 0.01, K.m('#ffb347', { e: '#ff9f1a', ei: 0.3 }), s * 0.17, 0.06, 0.035); K.merge(mp); mirs.push([mp, s]); }
  R.add('g_mirror', 'side-mirror', mir, { fold: { type: 'toggle', labels: ['Fold the mirrors', 'Unfold the mirrors'], full: true, apply(v, o, eng, opts) { snd(eng, opts, 'click'); mirs.forEach(([mp, s]) => tw(eng, mp.rotation, { y: v ? s * 1.2 : 0 }, 500, opts)); } } }, { say: 'the side mirrors' });
  const HOOD = 0.163;
  const hp = K.G(car, 0, 1.065, 1.14); hp.rotation.x = HOOD; K.RB(hp, 1.62, 0.025, 0.93, 0.01, paint, 0, 0, 0.465);
  const eng0 = K.G(car, 0, 0.9, 1.6); eng0.visible = false;
  K.RB(eng0, 0.72, 0.2, 0.42, 0.03, K.m('#3b3f45', { mt: 0.6, r: 0.4 }), -0.08, 0, 0);
  for (let i = 0; i < 4; i++) K.C(eng0, 0.028, 0.028, 0.04, K.m('#9aa1a8', { mt: 0.6, r: 0.4 }), -0.32 + i * 0.16, 0.2, -0.08);
  K.B(eng0, 0.22, 0.17, 0.16, K.m('#1e1e1e', { r: 0.5 }), 0.52, 0, 0.1); K.C(eng0, 0.02, 0.02, 0.03, K.m('#c0392b', { r: 0.5 }), 0.46, 0.17, 0.14); K.C(eng0, 0.02, 0.02, 0.03, black, 0.58, 0.17, 0.14);
  K.C(eng0, 0.035, 0.035, 0.03, K.m('#f1c40f', { r: 0.4 }), -0.2, 0.2, 0.1); K.C(eng0, 0.06, 0.06, 0.14, K.m('#5dade2', { r: 0.4 }), 0.52, 0, -0.14);
  K.merge(eng0, [], { vc: true });
  R.add('g_engine', 'engine', eng0, {}, { say: 'the engine' });
  R.add('g_hood', 'hood', hp, { open: { type: 'toggle', labels: ['Open the hood', 'Close the hood'], full: true, apply(v, o, eng, opts) { snd(eng, opts, v ? 'door' : 'doorClose'); if (v) eng0.visible = true; tw(eng, hp.rotation, { x: v ? -0.9 : HOOD }, 700, opts, () => { if (!v) eng0.visible = false; }); } } }, { say: 'the hood' });
  // the liftgate: rear window, then the body-coloured lower panel with the tail lights; hinged at the roof
  const tp = K.G(car, 0, 1.56, -1.82);
  const gs = K.G(tp); gs.rotation.x = 0.54;
  K.B(gs, 1.34, 0.45, 0.012, glassM, 0, -0.46, -0.012); K.B(gs, 1.44, 0.03, 0.12, gloss, 0, -0.02, 0.02);
  const gl2 = K.G(tp, 0, -0.4, -0.24); gl2.rotation.x = 0.25;
  K.B(gl2, 1.68, 0.56, 0.03, paint, 0, -0.56, -0.02);
  const tailM = K.m('#7a0d12', { e: '#ff2a2a', ei: 0.35, r: 0.2 });
  K.B(gl2, 1.5, 0.035, 0.02, tailM, 0, -0.14, -0.04); for (const s of [-1, 1]) K.B(gl2, 0.04, 0.12, 0.02, tailM, s * 0.73, -0.2, -0.04);
  K.merge(gs); K.merge(gl2);
  R.add('g_trunk', 'trunk', tp, { open: A.hinge(tp, 'x', 0.95, { labels: ['Open the trunk', 'Close the trunk'] }) }, { say: 'the trunk' });
  const plT = K.canvasTex('plate-eng4d', 256, 64, (g, w, h) => { g.fillStyle = '#f7f7f2'; g.fillRect(0, 0, w, h); g.strokeStyle = '#1d3f8f'; g.lineWidth = 4; g.strokeRect(3, 3, w - 6, h - 6); g.textAlign = 'center'; g.fillStyle = '#c0392b'; g.font = 'bold 12px sans-serif'; g.fillText('HOME SWEET HOME', w / 2, 17); g.fillStyle = '#1d3f8f'; g.font = 'bold 34px monospace'; g.fillText('ENG 4D', w / 2, 53); });
  const lp = K.G(car, 0, 0.38, 2.29); K.B(lp, 0.52, 0.13, 0.012, K.m('#c9cdd1', { mt: 0.7, r: 0.3 }), 0, 0, 0); K.P(lp, 0.5, 0.12, K.m('#ffffff', { map: plT, r: 0.5 }), 0, 0.065, 0.0065);
  R.add('g_plate', 'license-plate', lp, {}, { say: 'the license plate' });
  // by the entry door: key rack with the car keys, garage door button, fire extinguisher, bins
  const kr = K.G(r, 0.55, 1.5, 3.243, PI); K.RB(kr, 0.3, 0.09, 0.014, 0.01, walnut, 0, 0, 0);
  for (const hx of [-0.09, 0, 0.09]) { const hk = K.C(kr, 0.005, 0.005, 0.04, matte, 0, 0, 0); hk.rotation.x = PI / 2; hk.position.set(hx, 0.03, 0.025); }
  K.merge(kr, [], { vc: true });
  const keys = K.G(r, 0.55, 1.51, 3.215, PI); const kb = K.m('#c9a96a', { mt: 0.9, r: 0.3 });
  K.T(keys, 0.02, 0.003, steel, 0, 0, 0);
  K.RB(keys, 0.024, 0.02, 0.004, 0.004, kb, -0.012, -0.045, 0); K.B(keys, 0.01, 0.05, 0.003, kb, -0.012, -0.095, 0);
  K.RB(keys, 0.024, 0.02, 0.004, 0.004, steel, 0.006, -0.043, 0.004); K.B(keys, 0.01, 0.045, 0.003, steel, 0.006, -0.088, 0.004);
  K.RB(keys, 0.036, 0.056, 0.014, 0.01, K.m('#1e1e1e', { r: 0.5 }), 0.03, -0.076, -0.004);
  K.merge(keys, [], { vc: true }); keys.scale.setScalar(1.6);
  R.add('g_keys', 'keys', keys, { take: A.take(keys, V3(1.7, 1.3, 2.4), { labels: ['Take the car keys', 'Hang up the keys'], full: true, hide: true, s: 'key' }) }, { say: 'the car keys' });
  const bt = K.G(r, 0.98, 1.22, 3.243, PI); K.RB(bt, 0.08, 0.12, 0.014, 0.008, K.m('#f7f5f0', { r: 0.4 }), 0, 0, 0);
  const btn = K.C(bt, 0.022, 0.022, 0.012, K.m('#5d6d7e', { r: 0.4 }), 0, 0, 0); btn.rotation.x = PI / 2; btn.position.set(0, 0.07, 0.012);
  R.add('g_button', 'button', bt, { push: A.once('Push the button', (o, eng) => { pushDoor(o, eng); if (eng) eng.tween(btn.position, { z: 0.004 }, 120, () => eng.tween(btn.position, { z: 0.012 }, 160)); }, { s: 'click' }) }, { say: 'the button' });
  const op = K.G(r, 0, 2.62, -0.75); const opM = K.m('#ecebe6', { r: 0.5 }), railM = K.m('#8d939a', { mt: 0.7, r: 0.4 });
  K.RB(op, 0.34, 0.17, 0.46, 0.03, opM, 0, 0, 0);
  const opLight = K.B(op, 0.22, 0.012, 0.14, K.m('#fffbe8', { e: '#fff3c4', ei: 0 }), 0, -0.012, 0.12);
  K.B(op, 0.06, 0.045, 2.35, railM, 0, 0.2, -1.3); K.B(op, 0.03, 0.21, 0.03, railM, 0, 0.17, 0);
  K.merge(op, [opLight], { vc: true });
  R.add('g_opener', 'garage-door-opener', op, { push: A.once('Open or close the garage door', (o, eng) => { pushDoor(o, eng); if (eng) { opLight.material.emissiveIntensity = 2; setTimeout(() => { opLight.material.emissiveIntensity = 0; }, 2600); } }, { s: 'click' }) }, { say: 'the garage door opener' });
  const fe = K.G(r, 0.7, 0.32, 3.155, PI); const feR = K.m('#d63031', { r: 0.35, mt: 0.2 }), feD = K.m('#2d3436', { r: 0.5 });
  K.B(fe, 0.05, 0.34, 0.02, feD, 0, 0.04, -0.085);
  K.C(fe, 0.075, 0.075, 0.42, feR, 0, 0, 0); K.S(fe, 0.075, feR, 0, 0.42, 0, 1, 0.5, 1);
  K.C(fe, 0.02, 0.02, 0.06, feD, 0, 0.44, 0); K.B(fe, 0.13, 0.015, 0.03, feD, 0.03, 0.5, 0);
  const feH = K.C(fe, 0.009, 0.009, 0.32, feD, 0, 0, 0); feH.position.set(0.085, 0.3, 0.02); feH.rotation.z = 0.15;
  K.C(fe, 0.016, 0.012, 0.07, feD, 0.105, 0.08, 0.02);
  const feT = K.canvasTex('extinguisher-label', 64, 96, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#d63031'; g.font = 'bold 13px sans-serif'; g.textAlign = 'center'; g.fillText('FIRE', w / 2, 22); g.fillStyle = '#2d3436'; g.font = 'bold 28px sans-serif'; g.fillText('ABC', w / 2, 60); g.fillRect(10, 72, w - 20, 4); g.fillRect(10, 82, w - 30, 4); });
  K.P(fe, 0.09, 0.13, K.m('#ffffff', { map: feT, r: 0.6 }), 0, 0.2, 0.076);
  K.merge(fe, [], { vc: true });
  const puff = K.G(fe, 0.1, 0.1, 0.2); const puffM = K.m('#f4f6f7', { o: 0.75, r: 1 });
  for (let i = 0; i < 9; i++) K.S(puff, 0.06 + (i % 3) * 0.03, puffM, (K.rnd() - 0.5) * 0.2, (K.rnd() - 0.5) * 0.15, 0.1 + i * 0.07);
  K.merge(puff); puff.visible = false;
  R.add('g_extinguisher', 'fire-extinguisher', fe, { use: A.once('Use the fire extinguisher', (o, eng) => { if (!eng) return; puff.visible = true; puff.scale.setScalar(0.2); eng.tween(puff.scale, { x: 1, y: 1, z: 1 }, 600, () => setTimeout(() => { puff.visible = false; }, 900)); }, { s: 'spray' }) }, { say: 'the fire extinguisher' });
  const recT = K.canvasTex('recycle-sign', 128, 128, (g, w, h) => { g.fillStyle = '#1f6fb2'; g.fillRect(0, 0, w, h); g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 10; g.lineCap = 'round'; const P = [[64, 20], [110, 100], [18, 100]];
    for (let i = 0; i < 3; i++) { const [ax, ay] = P[i], [bx, by] = P[(i + 1) % 3]; const sx = ax + (bx - ax) * 0.2, sy = ay + (by - ay) * 0.2, ex = ax + (bx - ax) * 0.68, ey = ay + (by - ay) * 0.68; g.beginPath(); g.moveTo(sx, sy); g.lineTo(ex, ey); g.stroke(); const an = Math.atan2(by - ay, bx - ax); g.beginPath(); g.moveTo(ex + Math.cos(an) * 16, ey + Math.sin(an) * 16); g.lineTo(ex + Math.cos(an + 2.3) * 14, ey + Math.sin(an + 2.3) * 14); g.lineTo(ex + Math.cos(an - 2.3) * 14, ey + Math.sin(an - 2.3) * 14); g.fill(); } });
  const bin = (id, w, bx, col, say, fill) => {
    const g = K.G(r, bx, 0, 2.97); const M = K.m(col, { r: 0.55 });
    K.B(g, 0.44, 0.03, 0.44, M, 0, 0, 0); K.B(g, 0.44, 0.68, 0.03, M, 0, 0, 0.205); K.B(g, 0.44, 0.68, 0.03, M, 0, 0, -0.205); K.B(g, 0.03, 0.68, 0.44, M, -0.205, 0, 0); K.B(g, 0.03, 0.68, 0.44, M, 0.205, 0, 0);
    for (const sx of [-0.16, 0.16]) { const wh = K.C(g, 0.045, 0.045, 0.03, black, 0, 0, 0); wh.rotation.z = PI / 2; wh.position.set(sx, 0.04, 0.2); }
    fill(g); K.merge(g, [], { vc: true });
    const lid = K.G(g, 0, 0.68, 0.22); K.RB(lid, 0.47, 0.04, 0.47, 0.012, M, 0, 0, -0.235); K.B(lid, 0.16, 0.03, 0.04, M, 0, 0.02, -0.45); K.merge(lid);
    R.add(id, w, g, { open: A.hinge(lid, 'x', 1.5, { s: 'click', sc: 'doorClose', labels: ['Open the lid', 'Close the lid'] }) }, { say });
  };
  bin('g_recycling', 'recycling-bin', -0.55, '#2e86de', 'the recycling bin', g => {
    K.P(g, 0.24, 0.24, K.m('#ffffff', { map: recT, r: 0.6 }), 0, 0.38, -0.222, PI);
    bottle(K, g, -0.1, 0.03, 0.05, '#27ae60', 0.3, 0.05); bottle(K, g, 0.08, 0.03, -0.06, '#7fc8f8', 0.28, 0.045);
    for (let i = 0; i < 4; i++) K.C(g, 0.035, 0.035, 0.12, K.m(['#e74c3c', '#bdc3c7', '#f1c40f', '#bdc3c7'][i], { mt: 0.6, r: 0.35 }), -0.12 + i * 0.08, 0.45, 0.1 - (i % 2) * 0.12);
    K.B(g, 0.3, 0.3, 0.12, K.m('#c69c6d', { r: 0.95 }), 0.02, 0.3, -0.1);
  });
  bin('g_trash', 'trash-can', 0.0, '#3b3f44', 'the trash can', g => { K.B(g, 0.38, 0.62, 0.38, K.m('#1e1e1e', { r: 0.7 }), 0, 0.03, 0); });
  // workbench extras: vise, tape measure, safety goggles; pliers and saw on the pegboard
  const vs = K.G(wb, -0.8, 0.91, 0.2); const vsM = K.m('#34617f', { mt: 0.5, r: 0.45 });
  K.B(vs, 0.18, 0.05, 0.14, vsM, 0.02, 0, 0); K.B(vs, 0.05, 0.12, 0.14, vsM, -0.06, 0.05, 0);
  K.B(vs, 0.065, 0.05, 0.1, K.m('#d4a373', { r: 0.8 }), -0.0025, 0.1, 0);
  const jaw = K.G(vs, 0.1, 0.05, 0); K.B(jaw, 0.05, 0.12, 0.14, vsM, 0, 0, 0);
  const rod = K.C(jaw, 0.012, 0.012, 0.16, steel, 0, 0, 0); rod.rotation.z = PI / 2; rod.position.set(0.1, 0.06, 0);
  const crank = K.C(jaw, 0.006, 0.006, 0.16, steel, 0, 0, 0); crank.rotation.x = PI / 2; crank.position.set(0.18, 0.06, 0);
  K.merge(vs, [], { vc: true }); K.merge(jaw);
  R.add('g_vise', 'vise', vs, { tight: A.slide(jaw, 'x', -0.045, { labels: ['Tighten the vise', 'Loosen the vise'], s: 'click' }) }, { say: 'the vise' });
  const tm = K.G(wb, -0.08, 0.91, 0.16, -0.25);
  K.RB(tm, 0.075, 0.075, 0.04, 0.015, K.m('#f1c40f', { r: 0.4 }), 0, 0, 0); K.C(tm, 0.02, 0.02, 0.006, black, 0, 0, 0).position.set(0, 0.0375, 0.022);
  tm.children[1].rotation.x = PI / 2;
  const tBlade = K.G(tm, 0.035, 0.004, 0); K.B(tBlade, 0.5, 0.003, 0.018, K.m('#f7dc6f', { r: 0.5 }), 0.25, 0, 0); tBlade.scale.x = 0.04;
  K.merge(tm);
  R.add('g_tape', 'tape-measure', tm, { pull: { type: 'toggle', labels: ['Pull out the tape', 'Let the tape go back'], full: true, apply(v, o, eng, opts) { snd(eng, opts, 'zip'); tw(eng, tBlade.scale, { x: v ? 1 : 0.04 }, v ? 600 : 260, opts); } } }, { say: 'the tape measure' });
  const gg = K.G(wb, 0.02, 0.91, -0.17, 0.2);
  K.RB(gg, 0.17, 0.06, 0.035, 0.02, K.m('#dff3ff', { o: 0.5, r: 0.05 }), 0, 0, 0); K.B(gg, 0.175, 0.012, 0.038, K.m('#f39c12', { r: 0.5 }), 0, 0.054, 0);
  K.T(gg, 0.085, 0.006, black, 0, 0.03, 0, PI, -PI / 2, 0);
  R.add('g_goggles', 'safety-goggles', gg, { take: A.take(gg, V3(0.1, 1.45, 0.6), { labels: ['Put on the safety goggles', 'Take off the safety goggles'], full: true, hide: true }) }, { say: 'the safety goggles' });
  const pli = K.G(tools, -0.2, 0.42, 0.03); const pliM = K.m('#c0392b', { r: 0.5 });
  K.B(pli, 0.012, 0.07, 0.01, steel, -0.006, 0, 0); K.B(pli, 0.012, 0.07, 0.01, steel, 0.006, 0, 0);
  const pv = K.C(pli, 0.012, 0.012, 0.014, steel, 0, 0, 0); pv.rotation.x = PI / 2; pv.position.set(0, 0, 0);
  const h1 = K.B(pli, 0.016, 0.16, 0.012, pliM, 0, 0, 0); h1.position.set(-0.016, -0.08, 0); h1.rotation.z = -0.18;
  const h2 = K.B(pli, 0.016, 0.16, 0.012, pliM, 0, 0, 0); h2.position.set(0.016, -0.08, 0); h2.rotation.z = 0.18;
  K.merge(pli, [], { vc: true });
  R.add('g_pliers', 'pliers', pli, {}, { say: 'the pliers' });
  const saw = K.G(peg, -0.15, 0.1, 0.025);
  K.B(saw, 0.42, 0.1, 0.004, steel, 0, 0, 0); K.B(saw, 0.08, 0.07, 0.004, steel, -0.25, 0.03, 0);
  for (let i = 0; i < 16; i++) K.B(saw, 0.012, 0.012, 0.004, steel, -0.27 + i * 0.03, -0.006, 0).rotation.z = PI / 4;
  K.RB(saw, 0.13, 0.12, 0.028, 0.025, K.m('#a0522d', { r: 0.6 }), 0.27, -0.01, 0); K.B(saw, 0.06, 0.04, 0.03, K.m('#1c1d20', { r: 0.9 }), 0.27, 0.03, 0.001);
  K.merge(saw, [], { vc: true });
  const sawX = saw.position.x;
  R.add('g_saw', 'saw', saw, { saw: A.once('Use the saw', (o, eng) => { if (!eng) return; let k = 0; const go = () => { if (k++ > 5) { eng.tween(saw.position, { x: sawX }, 120); return; } eng.tween(saw.position, { x: sawX + (k % 2 ? 0.07 : -0.07) }, 140, go); }; go(); }, { s: 'sweep' }) }, { say: 'the saw' });
  // shelf extras: motor oil and a paintbrush
  const oil = K.G(sh, 0, 1.33, 0);
  K.merge(bottle(K, oil, 0.1, 0, 0, '#f1c40f', 0.24, 0.055, '#1e1e1e'), [], { vc: true }); K.merge(bottle(K, oil, 0.26, 0, 0.03, '#1e1e1e', 0.24, 0.055, '#c0392b'), [], { vc: true });
  R.add('g_oil', 'motor-oil', oil, {}, { say: 'the motor oil' });
  const pb = K.G(sh, 0.55, 1.33, 0.02, 0.3);
  const ph = K.C(pb, 0.012, 0.015, 0.18, K.m('#b5651d', { r: 0.6 }), 0, 0, 0); ph.rotation.x = PI / 2; ph.position.set(0, 0.016, 0.06);
  K.B(pb, 0.05, 0.018, 0.035, steel, 0, 0.007, -0.045); K.B(pb, 0.048, 0.014, 0.05, K.m('#e1b12c', { r: 1 }), 0, 0.009, -0.088); K.B(pb, 0.049, 0.0145, 0.016, K.m('#3498db', { r: 0.6 }), 0, 0.009, -0.112);
  K.merge(pb, [], { vc: true });
  R.add('g_paintbrush', 'paintbrush', pb, {}, { say: 'the paintbrush' });
  // left wall: gas can, spare tire, fishing rod; cooler by the shelves
  const gc = K.G(r, -2.6, 0, -0.5, PI / 2); const gcM = K.m('#c0392b', { r: 0.4 });
  K.RB(gc, 0.34, 0.4, 0.17, 0.04, gcM, 0, 0, 0);
  K.B(gc, 0.2, 0.035, 0.05, black, -0.04, 0.43, 0); K.B(gc, 0.03, 0.04, 0.04, black, -0.13, 0.39, 0); K.B(gc, 0.03, 0.04, 0.04, black, 0.05, 0.39, 0);
  const spout = K.C(gc, 0.022, 0.03, 0.18, K.m('#f1c40f', { r: 0.4 }), 0, 0, 0); spout.rotation.z = -0.7; spout.position.set(0.16, 0.46, 0);
  for (const sz of [-0.088, 0.088]) { const xa = K.B(gc, 0.3, 0.02, 0.006, K.m('#a93226', { r: 0.4 }), 0, 0, 0); xa.position.set(0, 0.2, sz); xa.rotation.z = 0.8; const xb = K.B(gc, 0.3, 0.02, 0.006, K.m('#a93226', { r: 0.4 }), 0, 0, 0); xb.position.set(0, 0.2, sz); xb.rotation.z = -0.8; }
  K.merge(gc, [], { vc: true });
  R.add('g_gascan', 'gas-can', gc, {}, { say: 'the gas can' });
  const st = K.G(r, -2.86, 0, 0.35); st.rotation.z = 0.12;
  K.T(st, 0.24, 0.09, K.m('#1b1b1b', { r: 0.9 }), 0, 0.34, 0, PI * 2, 0, PI / 2);
  const rim = K.C(st, 0.16, 0.16, 0.1, steel, 0, 0, 0); rim.rotation.z = PI / 2; rim.position.set(0, 0.34, 0);
  R.add('g_sparetire', 'spare-tire', st, {}, { say: 'the spare tire' });
  const fr = K.G(r, -2.75, 0, -1.02); const frI = K.G(fr); frI.rotation.z = 0.1;
  K.C(frI, 0.006, 0.014, 1.9, K.m('#2c3e50', { r: 0.4 }), 0, 0.02, 0); K.C(frI, 0.018, 0.018, 0.3, K.m('#c8a26a', { r: 0.9 }), 0, 0.05, 0);
  const reel = K.C(frI, 0.035, 0.035, 0.03, K.m('#bdc3c7', { mt: 0.7, r: 0.35 }), 0, 0, 0); reel.rotation.z = PI / 2; reel.position.set(0.05, 0.42, 0);
  K.B(frI, 0.03, 0.012, 0.012, steel, 0.02, 0.415, 0);
  for (let i = 0; i < 4; i++) K.T(frI, 0.009, 0.0016, steel, 0.014, 0.75 + i * 0.3, 0, PI * 2, 0, PI / 2);
  K.merge(frI, [], { vc: true });
  R.add('g_fishingrod', 'fishing-rod', fr, {}, { say: 'the fishing rod' });
  const co = K.G(r, -2.17, 0, 1.78, 0.15); const coM = K.m('#2e86de', { r: 0.45 }), coW = K.m('#f5f6f7', { r: 0.5 });
  K.B(co, 0.54, 0.03, 0.34, coW, 0, 0, 0); K.B(co, 0.54, 0.3, 0.03, coM, 0, 0, 0.155); K.B(co, 0.54, 0.3, 0.03, coM, 0, 0, -0.155); K.B(co, 0.03, 0.3, 0.34, coM, -0.255, 0, 0); K.B(co, 0.03, 0.3, 0.34, coM, 0.255, 0, 0);
  for (let i = 0; i < 4; i++) K.C(co, 0.032, 0.032, 0.12, K.m(['#e74c3c', '#27ae60', '#f1c40f', '#8e44ad'][i], { mt: 0.5, r: 0.35 }), -0.15 + i * 0.1, 0.03, 0.03 - (i % 2) * 0.06);
  for (const hx of [-0.285, 0.285]) K.B(co, 0.04, 0.03, 0.12, coW, hx, 0.2, 0);
  const coLid = K.G(co, 0, 0.3, -0.17); K.RB(coLid, 0.56, 0.05, 0.36, 0.02, coW, 0, 0, 0.17);
  K.merge(co, [], { vc: true });
  R.add('g_cooler', 'cooler', co, { open: A.hinge(coLid, 'x', -1.4, { s: 'click', sc: 'click', labels: ['Open the cooler', 'Close the cooler'] }) }, { say: 'the cooler' });
  // toys: skateboard, scooter, basketball
  const skb = K.G(r, 0.5, 0, 2.0, 0.5); const deck = K.m('#2d3436', { r: 0.85 });
  K.RB(skb, 0.62, 0.022, 0.21, 0.01, deck, 0, 0.085, 0); K.RB(skb, 0.61, 0.008, 0.2, 0.004, K.m('#e17055', { r: 0.6 }), 0, 0.078, 0);
  for (const s of [-1, 1]) { const tail = K.RB(skb, 0.14, 0.022, 0.21, 0.01, deck, 0, 0, 0); tail.position.set(s * 0.37, 0.115, 0); tail.rotation.z = s * 0.35; }
  for (const tx of [-0.22, 0.22]) { K.B(skb, 0.04, 0.03, 0.16, steel, tx, 0.05, 0); for (const tz of [-0.085, 0.085]) { const wh = K.C(skb, 0.028, 0.028, 0.03, K.m('#f5f6f7', { r: 0.4 }), 0, 0, 0); wh.rotation.x = PI / 2; wh.position.set(tx, 0.028, tz); } }
  K.merge(skb, [], { vc: true });
  const skH = skb.position.clone();
  R.add('g_skateboard', 'skateboard', skb, { roll: A.once('Roll the skateboard', (o, eng) => { if (!eng) return; eng.tween(skb.position, { x: skH.x + Math.cos(0.5) * 0.8, z: skH.z - Math.sin(0.5) * 0.8 }, 700, () => eng.tween(skb.position, { x: skH.x, z: skH.z }, 900)); }, { s: 'whoosh' }) }, { say: 'the skateboard' });
  const sc = K.G(r, 2.62, 0, -2.35, PI / 2); const scM = K.m('#00b894', { r: 0.4, mt: 0.3 });
  K.RB(sc, 0.55, 0.035, 0.12, 0.012, scM, 0, 0.07, 0);
  for (const wx of [-0.3, 0.3]) { const wh = K.C(sc, 0.06, 0.06, 0.03, K.m('#2d3436', { r: 0.7 }), 0, 0, 0); wh.rotation.x = PI / 2; wh.position.set(wx, 0.06, 0); }
  const stem = K.C(sc, 0.016, 0.016, 0.78, steel, 0, 0, 0); stem.rotation.z = 0.12; stem.position.set(0.27, 0.46, 0);
  const hbar = K.C(sc, 0.014, 0.014, 0.34, black, 0, 0, 0); hbar.rotation.x = PI / 2; hbar.position.set(0.223, 0.85, 0);
  for (const gz of [-0.14, 0.14]) { const gr = K.C(sc, 0.019, 0.019, 0.07, K.m('#e17055', { r: 0.6 }), 0, 0, 0); gr.rotation.x = PI / 2; gr.position.set(0.223, 0.85, gz); }
  K.merge(sc, [], { vc: true });
  R.add('g_scooter', 'scooter', sc, {}, { say: 'the scooter' });
  const bbg = K.G(r, 2.05, 0, -2.8); const ball = K.G(bbg, 0, 0.12, 0);
  K.S(ball, 0.12, K.m('#e67e22', { r: 0.75 }), 0, 0, 0);
  K.T(ball, 0.121, 0.003, black, 0, 0, 0); K.T(ball, 0.121, 0.003, black, 0, 0, 0, PI * 2, PI / 2, 0); K.T(ball, 0.121, 0.003, black, 0, 0, 0, PI * 2, 0, PI / 2);
  K.merge(ball, [], { vc: true });
  R.add('g_basketball', 'basketball', bbg, { bounce: A.once('Bounce the ball', (o, eng) => { if (!eng) return; let k = 0; const go = () => { if (k++ >= 4) return; eng.tween(ball.position, { y: 0.12 + 0.55 / k }, 220, () => eng.tween(ball.position, { y: 0.12 }, 200, () => { sound.one('kick'); go(); })); }; go(); }, { s: 'kick' }) }, { say: 'the basketball' });
  // dustpan next to the broom
  const dp = K.G(r, 2.72, 0, 2.15, -PI / 2); const dpM = K.m('#3b3f44', { r: 0.5 });
  K.B(dp, 0.3, 0.008, 0.24, dpM, 0, 0, 0); K.B(dp, 0.3, 0.07, 0.012, dpM, 0, 0, -0.114); K.B(dp, 0.012, 0.06, 0.24, dpM, -0.144, 0, 0); K.B(dp, 0.012, 0.06, 0.24, dpM, 0.144, 0, 0);
  const dph = K.B(dp, 0.035, 0.025, 0.2, dpM, 0, 0, 0); dph.position.set(0, 0.06, -0.2); dph.rotation.x = 0.35;
  K.merge(dp);
  R.add('g_dustpan', 'dustpan', dp, {}, { say: 'the dustpan' });
  // a cobweb in the back corner, with a spider on a thread
  const webM = K.m('#eef2f4', { o: 0.5, r: 1 });
  const cw = K.G(r, -2.78, 2.78, -3.03, PI / 4);
  for (let i = 0; i < 8; i++) { const a = i * PI / 4 + 0.2, len = 0.3 + (i % 3) * 0.05; const sp = K.B(cw, 0.004, len, 0.002, webM, 0, 0, 0); sp.rotation.z = a; sp.position.set(-Math.sin(a) * len / 2, Math.cos(a) * len / 2, 0); }
  for (const rr of [0.08, 0.16, 0.24]) K.T(cw, rr, 0.0018, webM, 0, 0, 0);
  const thread = K.C(cw, 0.0012, 0.0012, 1, webM, 0.05, -1, 0.03);
  K.merge(cw, [thread]);
  const spS = { L: 0.6 };
  const spG = K.G(cw, 0.05, -0.6, 0.03); const spM = K.m('#1c1d20', { r: 0.6 });
  K.S(spG, 0.032, spM, 0, 0, -0.01, 1, 0.85, 1.25); K.S(spG, 0.02, spM, 0, 0, 0.035);
  for (let i = 0; i < 8; i++) { const s = i < 4 ? -1 : 1, k = i % 4; const leg = K.B(spG, 0.075, 0.005, 0.005, spM, 0, 0, 0); leg.position.set(s * 0.045, -0.008, 0.03 - k * 0.022); leg.rotation.y = s * (k - 1.5) * 0.35; leg.rotation.z = -s * 0.45; }
  K.merge(spG);
  R.add('g_spider', 'spider', spG, { scare: A.once('Scare the spider', (o, eng) => { if (eng) eng.tween(spS, { L: 0.08 }, 450, () => setTimeout(() => eng.tween(spS, { L: 0.6 }, 2600), 1800)); }, { s: 'squeak' }) }, { say: 'the spider' });
  R.add('g_cobweb', 'cobweb', cw, {}, { say: 'the cobweb' });
  R.tick((dt, t) => { const L = spS.L + Math.sin(t * 1.3) * 0.02; spG.position.y = -L; thread.scale.y = L; thread.position.y = -L / 2; });

  // ---------------------------------------------------------------- the light: two linear LED fixtures; the switch by the door
  R.cfg.p = 'g';
  const lg = K.G(r, 0, H, 0);
  const fixM = K.m('#f2f2f0', { r: 0.5 });
  const panelM = K.m('#ffffff', { basic: true, tm: false }).clone();
  const pls = [];
  for (const [x, z, len] of [[-1.1, -0.6, 3.6], [1.35, -0.1, 3.0]]) {
    K.B(lg, 0.14, 0.05, len, fixM, x, -0.05, z);
    const pn = new THREE.Mesh(new THREE.PlaneGeometry(0.1, len - 0.04), panelM); pn.rotation.x = PI / 2; pn.position.set(x, -0.0505, z); lg.add(pn);
    for (const dz of [-len / 4, len / 4]) { const L = new THREE.PointLight('#f4f8ff', 0, 9, 1.5); L.position.set(x, -0.35, z + dz); lg.add(L); pls.push(L); }
  }
  K.merge(lg);
  const LI = 5;
  R.add('g_light', 'ceiling-light', lg, { on: A.power((v, ob, eng, opts) => {
    const set = on => { pls.forEach(L => { L.intensity = on ? LI : 0; }); if (on) panelM.color.setRGB(2.4, 2.4, 2.35); else panelM.color.set('#8d8c89'); };
    if (v && eng && !opts.instant) { let k = 0; const fl = () => { k++; set(k % 2 === 1); if (k < 5) setTimeout(fl, 70 + Math.random() * 90); else set(true); }; fl(); }
    else set(v);
    const sw = byId('g_switch'); if (sw) { sw.st.on = v; sw.flip && sw.flip(v); }
  }) }, { say: 'the light', labelY: H - 0.35 });
  R.lightSwitch(1.2, 1.15, 3.19);
  R.startStates = { g_light: { on: true } };
  R.start.pos = [1.9, 1.6, 2.2];
  R.eye = 1.6;
}

// ================================================================ BACKYARD / GARDEN
// Resort-style backyard after the reference photo: an infinity pool on a teak deck behind a glass railing with a
// view of green hills, loungers with towels and cream umbrellas, a pergola with curtains, vines and hanging bulbs over
// the picnic table, a stone outdoor kitchen with a built-in grill, hood and chimney, tall hedges and palms, a striped
// lawn, a kids' corner (rubber floor, playhouse with a blue slide, octagonal sandbox, seesaw), a two-tier stone
// birdbath in a pebble bed, flagstones in gravel with bollard lights, big cream planters, topiaries and hydrangeas.
// The house keeps the modern style of the rest of the home. Every object, word, action and both missions are kept.
function garden(K, R) {
  const { THREE } = K;
  R.lights('day', [5, 8, 3]);
  R.cfg.p = 'ga';
  const r = R.root;
  R.W = 14; R.D = 12; R.H = 6;
  const walnut = K.m('#9a7656', { map: K.photo('assets/tex/oak.jpg', [1, 1], '#917962'), r: 0.55 }); // lighter than indoors: in full sun the darker walnut reads as black
  const blackM = K.m('#1c1d20', { r: 0.45, mt: 0.3 }), steelD = K.m('#b8bec4', { mt: 0.85, r: 0.3 });
  const V3 = (px, py, pz) => new THREE.Vector3(px, py, pz);
  const steelG = K.m('#b8bec4', { mt: 0.85, r: 0.3 }), blackG = K.m('#1c1d20', { r: 0.6 });
  const lowS = (p, rad, mat, x, y, z, sx = 1, sy = 1, sz = 1) => K.S(p, rad, mat, x, y, z, sx, sy, sz, 7); // cheap sphere for foliage
  // a rod (cylinder) from point a to point b
  const rod = (p, a, b, rt, rb, mat, sides = 8) => { const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length(); const m = K.C(p, rt, rb, len, mat, 0, 0, 0, sides); m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return m; };
  // a long flat leaf from (x,y,z), heading yaw, tilted d (negative = up); returns the tip
  const frond = (p, mat, x, y, z, yaw, d, len, wid, th = 0.03) => { const m = K.S(p, 1, mat, 0, 0, 0, wid, th, len / 2, 8); m.rotation.order = 'YXZ'; m.rotation.set(d, yaw, 0); const c = Math.cos(d), tx = Math.sin(yaw) * c, ty = -Math.sin(d), tz = Math.cos(yaw) * c; m.position.set(x + tx * len / 2, y + ty * len / 2, z + tz * len / 2); return [x + tx * len, y + ty * len, z + tz * len]; };
  const lawnTex = K.canvasTex('ga-lawn', 256, 256, (g, w, h) => {
    g.fillStyle = '#4c8c33'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,220,0.07)' : 'rgba(0,30,0,0.07)'; g.fillRect(i * 64, 0, 64, h); }
    for (let i = 0; i < 3200; i++) { const x = K.rnd() * w, y = K.rnd() * h, l = 2 + K.rnd() * 4; g.strokeStyle = `rgba(${40 + K.rnd() * 50 | 0},${100 + K.rnd() * 75 | 0},${22 + K.rnd() * 30 | 0},0.5)`; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (K.rnd() - 0.5) * 1.5, y - l); g.stroke(); }
  }, [10, 15]);
  const ledgeTex = K.canvasTex('ga-ledge', 256, 256, (g, w, h) => {
    g.fillStyle = '#a8977c'; g.fillRect(0, 0, w, h); const cs = ['#d8cab0', '#cbbb9d', '#e2d6c0', '#bfae90', '#d2c3a6'];
    for (let y = 0; y < h; y += 16) { let x = -K.rnd() * 30; while (x < w) { const bw = 24 + K.rnd() * 46; g.fillStyle = cs[(K.rnd() * cs.length) | 0]; g.fillRect(x + 1, y + 1, bw - 2, K.rnd() < 0.3 ? 11 : 14); x += bw; } }
  }, [2, 3]);
  const ledgeM = K.m('#ffffff', { map: ledgeTex, r: 0.85 });
  const deckTex = (rx, rz) => K.canvasTex('ga-deck' + rx + 'x' + rz, 256, 256, (g, w, h) => {
    for (let i = 0; i < 8; i++) { const c = 150 + (K.rnd() * 26 | 0); g.fillStyle = `rgb(${c + 25},${c - 18},${c - 62})`; g.fillRect(i * 32, 0, 32, h);
      g.fillStyle = 'rgba(70,40,20,0.12)'; for (let k = 0; k < 6; k++) g.fillRect(i * 32 + 4 + K.rnd() * 24, 0, 1, h);
      g.fillStyle = 'rgba(40,24,12,0.55)'; g.fillRect(i * 32, 0, 1.5, h); if (i % 3 === 0) g.fillRect(i * 32, K.rnd() * h, 32, 1.2); }
  }, [rx, rz]);
  const hedgeTex = (rx, ry) => K.canvasTex('ga-hedge' + rx + 'x' + ry, 128, 128, (g, w, h) => {
    g.fillStyle = '#2c5424'; g.fillRect(0, 0, w, h); const cs = ['#3d6b2e', '#4a7d36', '#355f29', '#5b8f40', '#24461d'];
    for (let i = 0; i < 900; i++) { g.fillStyle = cs[(K.rnd() * cs.length) | 0]; g.beginPath(); g.ellipse(K.rnd() * w, K.rnd() * h, 2 + K.rnd() * 2.5, 1.2 + K.rnd() * 1.5, K.rnd() * 3, 0, 6.3); g.fill(); }
  }, [rx, ry]);
  const waterTex = K.canvasTex('ga-water', 256, 256, (g, w, h) => {
    const lg = g.createLinearGradient(0, 0, w, h); lg.addColorStop(0, '#29aed0'); lg.addColorStop(1, '#45c6de'); g.fillStyle = lg; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1.6;
    for (let i = 0; i < 70; i++) { const x = K.rnd() * w, y = K.rnd() * h, rr = 6 + K.rnd() * 14; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + rr, y - rr * 0.6, x + rr * 1.6, y + rr * 0.5, x + rr * 2.4, y); g.stroke(); }
  }, [2, 4]);
  const mosaic = (rx, ry) => K.canvasTex('ga-mosaic' + rx + 'x' + ry, 128, 128, (g, w, h) => { g.fillStyle = '#e8f4f6'; g.fillRect(0, 0, w, h); const cs = ['#7fd0e3', '#5fc0da', '#9fdcea', '#4bb3cf']; for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) { g.fillStyle = cs[(K.rnd() * 4) | 0]; g.fillRect(i * 8 + 0.6, j * 8 + 0.6, 6.8, 6.8); } }, [rx, ry]);
  const gravelTex = (rx, ry) => K.canvasTex('ga-gravel' + rx + 'x' + ry, 128, 128, (g, w, h) => { g.fillStyle = '#d6d1c7'; g.fillRect(0, 0, w, h); const cs = ['#ece8e0', '#bdb6aa', '#f6f3ec', '#a9a194']; for (let i = 0; i < 1400; i++) { g.fillStyle = cs[(K.rnd() * 4) | 0]; g.beginPath(); g.arc(K.rnd() * w, K.rnd() * h, 0.8 + K.rnd() * 1.6, 0, 6.3); g.fill(); } }, [rx, ry]);
  const macTex = K.canvasTex('ga-macrame', 128, 64, (g, w, h) => { g.fillStyle = '#efe7d6'; g.fillRect(0, 0, w, h); g.strokeStyle = '#c9ba9b'; g.lineWidth = 2; for (let i = -8; i < 24; i++) { g.beginPath(); g.moveTo(i * 8, 0); g.lineTo(i * 8 + 32, h); g.stroke(); g.beginPath(); g.moveTo(i * 8 + 32, 0); g.lineTo(i * 8, h); g.stroke(); } }, [3, 1]);
  const travTex = (rx, ry) => K.tex.tiles('#e6dcc8', '#cdbfa5', 2, [rx, ry]);
  R.scene.fog = new THREE.Fog('#cfe6ff', 40, 170); // far: the yard now looks out over a valley
  // sky dome
  const sky = new THREE.Mesh(new THREE.SphereGeometry(190, 24, 12), K.m('#ffffff', { basic: true, side: true, map: K.tex.sky('#5aa9f0', '#e6f3ff', 'none') })); sky.material.fog = false; r.add(sky);
  // ground
  const grassM = K.m('#ffffff', { map: lawnTex, r: 0.95 });
  const ground = K.P(r, 13.4, 40, grassM, 0, 0, 0, 0, -Math.PI / 2); R.floors.push(ground); // centered as before (the camera frames 'grass' from its middle); stops where the pool deck starts
  K.P(r, 13.3, 40, grassM, -13.35, 0, 0, 0, -Math.PI / 2); // beyond the left hedge
  K.P(r, 5.1, 13.8, grassM, 9.25, 0, -13.1, 0, -Math.PI / 2); // behind the back hedge, past the deck
  const lawn = K.G(r); lawn.add(ground);
  R.add('ga_grass', 'grass', lawn, {}, { say: 'the grass', labelY: 0.4 });
  R.objects[R.objects.length - 1].focusPoint = true;
  // house wall behind (with back door) + patio
  const house = K.G(r, 0, 0, 5.2);
  K.B(house, 20, 3.3, 0.3, K.m('#f3f2ee', { map: K.tex.noise('#f3f2ee', [8, 2], 0.025), r: 0.85 }), 2.5, 0, 0.15);
  K.Bs(house, 2.9, 3.25, 0.03, ledgeM, 3.9, 0, -0.015);
  K.B(house, 1.1, 2.2, 0.05, K.m('#141518', { r: 0.9 }), 0, 0, -0.02);
  K.Bs(house, 3.5, 3.25, 0.004, K.m('#2a2421', { r: 0.9 }), 0, 0, -0.003);
  for (let x = -1.7; x < 1.71; x += 0.1) { if (Math.abs(x) < 0.62) K.Bs(house, 0.06, 0.95, 0.025, walnut, x, 2.3, -0.0125); else K.Bs(house, 0.06, 3.25, 0.025, walnut, x, 0, -0.0125); }
  for (const s of [-1, 1]) K.Bs(house, 0.05, 2.3, 0.06, blackM, s * 0.6, 0, -0.03);
  K.Bs(house, 1.25, 0.05, 0.06, blackM, 0, 2.25, -0.03);
  K.merge(house);
  const patio = K.P(r, 5, 2.4, K.m('#ffffff', { map: travTex(5, 2.4), r: 0.55 }), 0, 0.006, 3.9, 0, -Math.PI / 2); R.floors.push(patio);
  // fence around with gate
  const fenceG = K.G(r); const fM = K.m('#6b5240', { map: K.photo('assets/tex/oak.jpg', [5, 1], '#917962'), r: 0.6 });
  const fenceRun = (x1, z1, x2, z2) => { const len = Math.hypot(x2 - x1, z2 - z1), ang = Math.atan2(x2 - x1, z2 - z1), cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
    for (let i = 0; i < 7; i++) { const b = K.Bs(fenceG, 0.03, 0.12, len, fM, cx, 0.06 + i * 0.15, cz); b.rotation.y = ang; }
    const cap = K.Bs(fenceG, 0.05, 0.03, len + 0.07, blackM, cx, 1.1, cz); cap.rotation.y = ang;
    const n = Math.max(1, Math.round(len / 1.8)); for (let i = 0; i <= n; i++) { const t = i / n; K.Bs(fenceG, 0.07, 1.13, 0.07, blackM, x1 + (x2 - x1) * t, 0, z1 + (z2 - z1) * t); } };
  fenceRun(-6.5, -6, -0.62, -6); fenceRun(0.62, -6, 11.55, -6);
  fenceRun(-6.5, -6, -6.5, 5);
  K.merge(fenceG);
  // things spread over the whole yard (the fence all round, the birds, the windows, the long gutter): the camera
  // aims at one stretch of them, not at the empty middle of the yard. An unseen box marks that stretch.
  const aimBox = (w, h, d, x, y, z) => { const m = K.B(r, w, h, d, fM, x, y, z); m.visible = false; m.castShadow = false; return m; };
  R.add('ga_fence', 'fence', fenceG, {}, { say: 'the fence', focus: aimBox(2.4, 1.1, 0.1, -2.2, 0, -6) });
  const gate = K.G(r, -0.55, 0, -6); const gateLeaf = K.G(gate);
  for (const x of [0.02, 1.08]) K.Bs(gateLeaf, 0.04, 1.12, 0.05, blackM, x, 0, 0);
  for (const y of [0, 1.08]) K.Bs(gateLeaf, 1.1, 0.04, 0.05, blackM, 0.55, y, 0);
  for (let i = 0; i < 7; i++) K.Bs(gateLeaf, 1.02, 0.12, 0.03, fM, 0.55, 0.06 + i * 0.15, 0);
  K.Bs(gateLeaf, 0.025, 0.32, 0.03, steelD, 0.96, 0.45, -0.045);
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
  K.B(bh, 0.25, 0.25, 0.22, K.m('#f2f0ea', { r: 0.7 }), 0, 0, 0); const roof = K.B(bh, 0.32, 0.03, 0.28, blackM, -0.07, 0.27, 0); roof.rotation.z = 0.5; const roof2 = K.B(bh, 0.32, 0.03, 0.28, blackM, 0.07, 0.27, 0); roof2.rotation.z = -0.5;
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
  K.B(bed, 1.4, 0.15, 3.4, K.m('#5a4030', { map: K.tex.noise('#5a4030', [2, 4], 0.12), r: 1 }), 0, 0, 0);
  const bstM = K.m('#ddd5c6', { r: 0.9 });
  for (let i = 0; i < 12; i++) for (const s of [-1, 1]) lowS(bed, 0.09, bstM, s * 0.77, 0.05, -1.65 + i * 0.3, 1.0, 0.6, 1.4);
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) lowS(bed, 0.09, bstM, -0.6 + i * 0.3, 0.05, s * 1.78, 1.4, 0.6, 1.0);
  K.merge(bed);
  const flowers = K.G(bed); const petal = ['#ff6b6b', '#feca57', '#ff9ff3', '#ffffff', '#a29bfe'];
  const heads = [];
  for (let i = 0; i < 16; i++) { const fx = (i % 4) * 0.32 - 0.48, fz = Math.floor(i / 4) * 0.8 - 1.2; K.C(flowers, 0.01, 0.01, 0.45, K.m('#3f7a30'), fx, 0.15, fz); const h = K.G(flowers, fx, 0.62, fz); for (let k = 0; k < 5; k++) K.S(h, 0.04, K.m(petal[i % petal.length], { r: 0.8 }), Math.cos(k * 1.256) * 0.045, 0, Math.sin(k * 1.256) * 0.045, 1, 0.4, 1); K.S(h, 0.03, K.m('#f9ca24'), 0, 0.01, 0); K.merge(h); heads.push(h); }
  const fl2 = [K.m('#3f7a30', { r: 0.85 }), K.m('#5a9a40', { r: 0.85 })];
  for (let i = 0; i < 12; i++) lowS(flowers, 0.14, fl2[i % 2], ((i % 3) - 1) * 0.42 + 0.05, 0.2, -1.45 + Math.floor(i / 3) * 0.8 + 0.3, 1.4, 0.7, 1.3);
  K.merge(flowers);
  R.add('ga_flower', 'flower', flowers, {}, { say: 'the flowers' });
  R.tick((dt, t) => heads.forEach((h, i) => { h.rotation.z = Math.sin(t * 1.5 + i) * 0.08; }));
  const weeds = K.G(bed); const wM = K.m('#7a8f2a', { r: 1 });
  for (let i = 0; i < 7; i++) { const wx = (K.rnd() - 0.5) * 1.1, wz = (K.rnd() - 0.5) * 3; for (let k = 0; k < 4; k++) { const b = K.B(weeds, 0.04, 0.24 + K.rnd() * 0.12, 0.02, wM, wx + k * 0.035, 0.15, wz); b.rotation.z = (k - 1.5) * 0.3; } }
  K.merge(weeds);
  R.add('ga_weeds', 'weeds', weeds, {
    pulled: A.flag((v) => { weeds.visible = !v; }),
    pull: A.once('Pull the weeds', (o, eng) => { if (eng) { eng.tween(weeds.position, { y: 0.6 }, 400, () => eng.act('ga_weeds', 'pulled', true, { quiet: true })); } else weeds.visible = false; }, { s: 'whoosh', reset: () => { weeds.position.y = 0; } }),
  }, { say: 'the weeds' });
  R.objects.find(o => o.id === 'ga_weeds').acts.pulled.apply = (v) => { weeds.visible = !v; if (!v) weeds.position.y = 0; };
  // bushes along the back fence
  const bushes = K.G(r); const bxM = [K.m('#3f7a30', { r: 0.85 }), K.m('#4f8f3a', { r: 0.85 }), K.m('#35692a', { r: 0.85 })], stemM = K.m('#5d4632', { r: 0.9 });
  const hyd = [K.m('#f5f3ee', { r: 0.85 }), K.m('#e9eef2', { r: 0.85 }), K.m('#f6dbe4', { r: 0.85 })];
  [[1.5, 0], [2.55, 1], [3.6, 0], [4.65, 1], [5.7, 0]].forEach(([bx, kind], n) => {
    if (!kind) { K.C(bushes, 0.03, 0.035, 1.45, stemM, bx, 0, -5.45, 8); K.S(bushes, 0.34, bxM[0], bx, 0.4, -5.45, 1, 1, 1, 14); K.S(bushes, 0.27, bxM[1], bx, 0.98, -5.45, 1, 1, 1, 14); K.S(bushes, 0.19, bxM[2], bx, 1.45, -5.45, 1, 1, 1, 12); return; }
    K.S(bushes, 0.5, bxM[n % 3], bx, 0.42, -5.4, 1.1, 0.85, 0.9, 14);
    for (let i = 0; i < 11; i++) { const a = i * 2.39, rr = 0.2 + (i % 3) * 0.12; lowS(bushes, 0.12, hyd[(i + n) % 3], bx + Math.cos(a) * rr, 0.62 + (2 - (i % 3)) * 0.07, -5.4 + Math.sin(a) * rr * 0.8 - 0.12); }
  });
  K.merge(bushes, [], { vc: true });
  R.add('ga_bush', 'bush', bushes, {}, { say: 'the bushes' });
  // vegetable patch: soil, shovel, seeds, wheelbarrow
  const soil = K.G(r, -0.8, 0, -3.2); K.RB(soil, 2.2, 0.12, 1.2, 0.05, K.m('#6a4d38', { r: 1 }), 0, 0, 0);
  for (const s of [-1, 1]) { K.Bs(soil, 2.26, 0.15, 0.03, blackM, 0, 0, s * 0.615); K.Bs(soil, 0.03, 0.15, 1.26, blackM, s * 1.115, 0, 0); }
  K.merge(soil);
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
  const pots = K.G(r); const potM = K.m('#e4dccb', { r: 0.8 }), potB = K.m('#cfc4ae', { r: 0.8 }), soilP = K.m('#4a3424', { r: 1 }), leafP = [K.m('#4d8a38', { r: 0.7 }), K.m('#62a046', { r: 0.7 })];
  for (const [x, s] of [[-2.2, 1.2], [-1.4, 0.9], [2.2, 1.0]]) {
    K.C(pots, 0.27 * s, 0.19 * s, 0.56 * s, potM, x, 0, 4.5, 18); K.T(pots, 0.265 * s, 0.025 * s, potB, x, 0.56 * s, 4.5, Math.PI * 2, Math.PI / 2, 0);
    for (const y of [0.16, 0.32]) K.T(pots, (0.205 + y * 0.12) * s, 0.008 * s, potB, x, y * s, 4.5, Math.PI * 2, Math.PI / 2, 0);
    K.C(pots, 0.25 * s, 0.25 * s, 0.02, soilP, x, 0.53 * s, 4.5, 14);
    for (let i = 0; i < 7; i++) frond(pots, leafP[i % 2], x, 0.55 * s, 4.5, i * 0.9 + x, -1.0 + (i % 3) * 0.28, (0.5 + (i % 2) * 0.2) * s, 0.12 * s, 0.02);
  }
  K.merge(pots, [], { vc: true });
  R.add('ga_pot', 'flowerpot', pots, {}, { say: 'the flowerpots', focus: aimBox(1.3, 0.8, 0.4, -1.8, 0, 4.5) }); // aim at the pair left of the door, not at the door between the pots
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
  const bwM = walnut, biM = blackM;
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
  R.add('ga_bird', 'bird', birds, { chirp: A.once('Listen to the birds', () => {}, { s: 'success' }) }, { say: 'the birds', focus: birdList[0].b });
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
  // ================= decor after the reference photo: each named piece is its own group (bake + merge = a few draw calls each)
  const dec = K.G(r), decVC = K.G(r);   // the pieces with no word (stone wall, bougainvillea, the far valley)
  // move every mesh of the nested groups (loungers, palms, stools...) up into g with its transform baked in, so one merge covers them all
  const bake = g => { g.updateWorldMatrix(true, true); const inv = g.matrixWorld.clone().invert(), ms = []; g.traverse(m => { if (m.isMesh && m.parent !== g) ms.push(m); });
    for (const m of ms) { const geo = m.geometry.clone(); geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)); const n = new THREE.Mesh(geo, m.material); n.castShadow = m.castShadow; n.receiveShadow = m.receiveShadow; m.parent.remove(m); g.add(n); }
    for (const c of [...g.children]) if (!c.isMesh) g.remove(c); }; // plain-colored pieces are merged into one mesh with vertex colors
  const piece = () => K.G(r);
  const named = (g, id, w, say, ex = {}, keep = []) => { bake(g); K.merge(g, keep, { vc: true, rm: true }); return R.add(id, w, g, {}, { say, nofoot: true, ...ex }); };
  const travM = K.m('#ffffff', { map: travTex(4, 2.6), r: 0.55 }), travTop = K.m('#e8dfcd', { map: K.tex.noise('#e8dfcd', [2, 1], 0.05), r: 0.5 });
  const teakM = K.m('#a77b52', { r: 0.6 }), creamC = K.m('#f2ece0', { r: 0.9 }), towelW = K.m('#ffffff', { r: 0.95 }), towelB = K.m('#cfe3ea', { r: 0.95 });
  const blackB = K.m('#1c1d20', { r: 0.5, mt: 0.3 }), glassR = K.m('#d6ecef', { o: 0.22, r: 0.05, mt: 0.1, side: true });
  // ---- outdoor kitchen against the house (stone, travertine tops, teak doors) + floor
  const kfl = K.P(r, 4.2, 2.65, travM, 4.6, 0.006, 3.875, 0, -Math.PI / 2); R.floors.push(kfl);
  const okit = piece();
  for (const [cx, w] of [[2.93, 0.56], [4.57, 1.16]]) {
    K.Bs(okit, w, 0.86, 0.6, ledgeM, cx, 0, 4.865); K.Bs(okit, w + 0.04, 0.05, 0.66, travTop, cx, 0.86, 4.85);
    for (let i = 0; i < Math.round(w / 0.56); i++) { const dx = cx - w / 2 + 0.28 + i * 0.56; K.Bs(okit, 0.5, 0.66, 0.02, teakM, dx, 0.1, 4.56); K.Bs(okit, 0.012, 0.22, 0.02, steelG, dx + 0.18, 0.4, 4.545); }
  }
  K.Bs(okit, 1.2, 0.04, 0.26, teakM, 4.6, 1.5, 5.06); // shelf on the stone wall
  for (let i = 0; i < 4; i++) K.C(okit, 0.055, 0.055, 0.16 + (i % 2) * 0.06, [K.m('#e9e2d2', { r: 0.6 }), K.m('#9db7a2', { r: 0.6 }), K.m('#e9e2d2', { r: 0.6 }), K.m('#c9b28e', { r: 0.6 })][i], 4.15 + i * 0.28, 1.54, 5.06, 12);
  const brd = K.Bs(okit, 0.32, 0.45, 0.025, K.m('#b98a5a', { r: 0.7 }), 2.95, 0.91, 5.12); brd.rotation.x = -0.12;
  K.C(okit, 0.13, 0.1, 0.1, K.m('#ece5d6', { r: 0.7 }), 4.9, 0.91, 4.8, 16); for (let i = 0; i < 5; i++) K.S(okit, 0.035, K.m('#f2c230', { r: 0.6 }), 4.9 + Math.cos(i * 1.3) * 0.05, 1.0 + (i % 2) * 0.03, 4.8 + Math.sin(i * 1.3) * 0.05, 1, 0.85, 1, 10);
  named(okit, 'ga_okitchen', 'outdoor-kitchen', 'the outdoor kitchen');
  // hood and stone chimney over the grill
  const hoodG = piece(), hoodM = K.m('#c8cdd2', { mt: 0.85, r: 0.28 });
  const hood = K.C(hoodG, 0.13, 0.57, 0.42, hoodM, 3.6, 1.74, 4.88, 4); hood.rotation.y = Math.PI / 4;
  K.Bs(hoodG, 0.22, 0.88, 0.22, hoodM, 3.6, 2.16, 4.98);
  named(hoodG, 'ga_hood', 'range-hood', 'the range hood');
  const chim = piece();
  K.Bs(chim, 0.66, 1.6, 0.6, ledgeM, 3.6, 3.25, 5.65); K.Bs(chim, 0.76, 0.06, 0.7, blackB, 3.6, 4.85, 5.65); K.Bs(chim, 0.28, 0.25, 0.28, blackB, 3.6, 4.91, 5.65);
  named(chim, 'ga_chimney', 'chimney', 'the chimney');
  // island with three rattan stools
  const isl = piece();
  K.Bs(isl, 2.0, 0.86, 0.56, ledgeM, 4.0, 0, 3.6); K.Bs(isl, 2.14, 0.06, 0.72, travTop, 4.0, 0.86, 3.58);
  K.C(isl, 0.07, 0.05, 0.22, K.m('#ffffff', { r: 0.4 }), 3.5, 0.92, 3.6, 14);
  for (let i = 0; i < 6; i++) lowS(isl, 0.05, K.m(i % 2 ? '#f6f3ee' : '#4d8a38', { r: 0.8 }), 3.5 + Math.cos(i) * 0.06, 1.17 + (i % 3) * 0.03, 3.6 + Math.sin(i) * 0.06);
  K.C(isl, 0.17, 0.1, 0.07, K.m('#d8cdb7', { r: 0.8 }), 4.5, 0.92, 3.6, 16); for (let i = 0; i < 6; i++) K.S(isl, 0.035, K.m('#f2c230', { r: 0.6 }), 4.5 + Math.cos(i * 1.05) * 0.08, 1.0, 3.6 + Math.sin(i * 1.05) * 0.08, 1, 0.85, 1, 10);
  named(isl, 'ga_island', 'counter', 'the counter');
  const rattan = K.m('#b88f5e', { map: K.tex.stripes('#c49a66', '#9c7748', [6, 1]), r: 0.85 });
  const stools = piece();
  for (const sx of [3.3, 4.0, 4.7]) {
    const st = K.G(stools, sx, 0, 3.0);
    for (const [lx, lz] of [[-0.15, -0.15], [0.15, -0.15], [-0.15, 0.15], [0.15, 0.15]]) rod(st, [lx, 0, lz], [lx * 0.6, 0.64, lz * 0.6], 0.012, 0.012, blackB, 6);
    K.T(st, 0.16, 0.01, blackB, 0, 0.3, 0, Math.PI * 2, Math.PI / 2, 0);
    K.C(st, 0.19, 0.17, 0.08, rattan, 0, 0.64, 0, 16); K.C(st, 0.18, 0.18, 0.03, creamC, 0, 0.72, 0, 16);
    const bk = K.C(st, 0.19, 0.19, 0.22, rattan, 0, 0.78, 0.0, 16, true); bk.scale.z = 0.5; bk.position.z = -0.12;
  }
  named(stools, 'ga_stools', 'bar-stool', 'the bar stools');
  // ---- pool deck (teak), travertine coping, infinity pool, glass railing
  const deckG = piece(), deckFl = [];
  const deckP = (w, d, cx, cz) => { const m = K.P(deckG, w, d, K.m('#ffffff', { map: deckTex(Math.max(1, Math.round(w / 1.6)), Math.max(1, Math.round(d / 1.6))), r: 0.65 }), cx, 0.04, cz, 0, -Math.PI / 2); R.floors.push(m); deckFl.push(m); return m; };
  deckP(1.3, 11.4, 7.35, -0.5); deckP(3.6, 4.2, 9.8, 3.1); deckP(3.6, 1.6, 9.8, -5.4); deckP(0.15, 5.6, 11.53, -1.8);
  for (const [x0, x1, z0, z1] of [[6.7, 8.0, -6.2, 5.2], [8.0, 11.6, 1.0, 5.2], [8.0, 11.6, -6.2, -4.6]]) K.Bs(deckG, x1 - x0, 0.034, z1 - z0, K.m('#6e5340', { r: 0.9 }), (x0 + x1) / 2, 0, (z0 + z1) / 2);
  named(deckG, 'ga_deck', 'deck', 'the deck', { labelY: 0.4 }, deckFl);
  const poolG = piece();
  K.Bs(poolG, 0.34, 0.06, 5.94, travTop, 8.0 - 0.13, 0.04, -1.8); K.Bs(poolG, 3.66, 0.06, 0.34, travTop, 9.76, 0.04, 1.13); K.Bs(poolG, 3.66, 0.06, 0.34, travTop, 9.76, 0.04, -4.73);
  K.P(poolG, 3.45, 5.6, K.m('#ffffff', { map: mosaic(6, 11) }), 9.725, -1.3, -1.8, 0, -Math.PI / 2);
  K.P(poolG, 5.6, 1.3, K.m('#ffffff', { map: mosaic(8, 3) }), 8.0, -0.65, -1.8, Math.PI / 2);
  K.P(poolG, 3.45, 1.3, K.m('#ffffff', { map: mosaic(8, 3) }), 9.725, -0.65, 1.0, Math.PI);
  K.P(poolG, 3.45, 1.3, K.m('#ffffff', { map: mosaic(8, 3) }), 9.725, -0.65, -4.6, 0);
  K.P(poolG, 5.6, 1.3, K.m('#ffffff', { map: mosaic(8, 3) }), 11.45, -0.65, -1.8, -Math.PI / 2);
  for (let i = 0; i < 3; i++) K.Bs(poolG, 1.2, 1.3 - 0.3 * (i + 1) - 0.0, 0.32, K.m('#eef6f7', { r: 0.5 }), 8.62, -1.3, 0.84 - i * 0.32);
  K.P(poolG, 3.45, 5.6, K.m('#ffffff', { map: waterTex, o: 0.82, r: 0.04, mt: 0.1 }), 9.725, -0.03, -1.8, 0, -Math.PI / 2); // runs to the glass: the infinity edge
  K.Bs(poolG, 0.06, 0.02, 5.6, K.m('#3f5a60', { r: 0.4 }), 11.47, -0.045, -1.8);
  named(poolG, 'ga_swimpool', 'pool', 'the pool');
  R.tick((dt, t) => { waterTex.offset.set(Math.sin(t * 0.25) * 0.03, t * 0.012); });
  const pLad = piece();
  for (const lx of [10.25, 10.65]) { rod(pLad, [lx, -0.9, 0.93], [lx, 0.45, 0.93], 0.016, 0.016, steelG); rod(pLad, [lx, 0.45, 0.93], [lx, 0.62, 1.12], 0.016, 0.016, steelG); rod(pLad, [lx, 0.62, 1.12], [lx, 0.07, 1.34], 0.016, 0.016, steelG); }
  for (let i = 0; i < 3; i++) K.Bs(pLad, 0.42, 0.02, 0.06, steelG, 10.45, -0.25 - i * 0.28, 0.95);
  named(pLad, 'ga_poolladder', 'ladder', 'the ladder');
  // retaining wall at the edge and the frameless glass railing
  K.Bs(decVC, 0.2, 9.0, 11.4, K.m('#cfc6b5', { map: K.tex.noise('#cfc6b5', [3, 4], 0.08), r: 0.9 }), 11.68, -9.0, -0.5);
  const rail = piece();
  for (let z = -6.2; z < 5.2; z += 1.425) { K.Bs(rail, 0.02, 1.05, 1.4, glassR, 11.6, 0.05, z + 0.71); K.Bs(rail, 0.05, 0.12, 0.05, steelG, 11.6, 0.04, z + 0.15); K.Bs(rail, 0.05, 0.12, 0.05, steelG, 11.6, 0.04, z + 1.27); }
  K.Bs(rail, 0.06, 0.03, 11.4, steelG, 11.6, 1.1, -0.5);
  named(rail, 'ga_railing', 'railing', 'the railing');
  // loungers with white cushions and towels
  const loungers = piece();
  const lounger = (x, z, ry) => {
    const lg = K.G(loungers, x, 0.04, z, ry);
    K.Bs(lg, 0.7, 0.08, 1.9, teakM, 0, 0.22, 0); for (const [lx, lz] of [[-0.3, -0.85], [0.3, -0.85], [-0.3, 0.85], [0.3, 0.85]]) K.Bs(lg, 0.06, 0.22, 0.06, teakM, lx, 0, lz);
    K.RB(lg, 0.66, 0.09, 1.3, 0.04, towelW, 0, 0.3, 0.28);
    const bk = K.G(lg, 0, 0.32, -0.38); bk.rotation.x = -0.75; K.Bs(bk, 0.7, 0.06, 0.66, teakM, 0, 0, -0.33); K.RB(bk, 0.66, 0.09, 0.62, 0.04, towelW, 0, 0.05, -0.33);
    K.RB(lg, 0.5, 0.02, 0.5, 0.01, towelB, 0, 0.395, 0.45); K.RB(lg, 0.5, 0.03, 0.12, 0.015, towelB, 0, 0.395, 0.18);
  };
  lounger(8.9, 2.9, Math.PI); lounger(10.2, 2.9, Math.PI); lounger(7.35, -3.2, Math.PI / 2);
  named(loungers, 'ga_lounger', 'lounge-chair', 'the lounge chairs');
  const sideT = piece();
  K.C(sideT, 0.22, 0.22, 0.42, teakM, 9.55, 0.04, 3.4, 16); K.C(sideT, 0.1, 0.08, 0.22, K.m('#ffffff', { r: 0.4 }), 9.55, 0.46, 3.4, 12);
  named(sideT, 'ga_sidetable', 'end-table', 'the end table');
  // market umbrellas (cream canopy, teak pole)
  const umbrella = (x, z, id) => { const ug = piece(), u = K.G(ug, x, 0, z); K.C(u, 0.3, 0.34, 0.08, K.m('#5d5f62', { r: 0.6 }), 0, 0.04, 0, 16); K.C(u, 0.025, 0.025, 2.4, teakM, 0, 0.1, 0, 8);
    K.C(u, 0.06, 1.25, 0.45, K.m('#efe6d3', { r: 0.95, side: true }), 0, 2.05, 0, 8, true); K.C(u, 0.12, 0.12, 0.18, K.m('#efe6d3', { r: 0.95 }), 0, 2.48, 0, 8); K.C(u, 0.13, 0.13, 0.02, K.m('#efe6d3', { r: 0.95 }), 0, 2.5, 0, 8);
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + Math.PI / 8; rod(u, [0, 2.0, 0], [Math.cos(a) * 1.15, 2.08, Math.sin(a) * 1.15], 0.008, 0.008, teakM, 4); }
    named(ug, id, 'patio-umbrella', 'the patio umbrella'); };
  umbrella(9.55, 3.95, 'ga_umbrella'); umbrella(7.35, -1.4, 'ga_umbrella2');
  // ---- hedges and palms around the yard
  const hedges = piece();
  const hedgeFoot = [];
  const hedge = (w, h, d, x, z) => hedgeFoot.push([x - w / 2, z - d / 2, x + w / 2, z + d / 2]) && K.RB(hedges, w, h, d, 0.12, K.m('#ffffff', { map: hedgeTex(Math.max(1, Math.round(Math.max(w, d) / 1.2)), Math.max(1, Math.round(h / 1.2))), r: 0.95 }), x, 0, z);
  hedge(5.85, 2.7, 0.55, -3.68, -6.5); hedge(10.85, 2.7, 0.55, 6.18, -6.5); hedge(0.55, 2.7, 11.95, -6.85, -0.78); hedge(1.6, 2.0, 0.55, 0, -7.1);
  named(hedges, 'ga_hedge', 'hedge', 'the hedge', { nofoot: false, foot: hedgeFoot });
  const palm = (par, x, z, h, lean = 0.08) => {
    const pg = K.G(par, x, 0, z); const trunkM = K.m('#8c7a64', { r: 0.95 }), ring = K.m('#6f5f4c', { r: 0.95 }), frM = [K.m('#3f7a2e', { r: 0.8 }), K.m('#4f8f38', { r: 0.8 }), K.m('#35692a', { r: 0.8 })];
    const top = [Math.sin(lean) * h, h, 0];
    rod(pg, [0, 0, 0], top, 0.11, 0.17, trunkM, 8); for (let i = 1; i < 9; i++) { const t = i / 9; K.T(pg, 0.12 + (1 - t) * 0.05, 0.02, ring, top[0] * t, h * t, 0, Math.PI * 2, Math.PI / 2, 0); }
    for (let i = 0; i < 11; i++) { const yaw = i * 0.571 * Math.PI / 1.0 + (i % 2) * 0.3; const t1 = frond(pg, frM[i % 3], top[0], h, 0, yaw, -0.25 + (i % 3) * 0.12, 1.3, 0.34, 0.03); frond(pg, frM[(i + 1) % 3], t1[0], t1[1], t1[2], yaw, 0.55 + (i % 2) * 0.2, 1.0, 0.28, 0.03); }
    for (let i = 0; i < 5; i++) K.S(pg, 0.09, K.m('#7a5a34', { r: 0.8 }), top[0] + Math.cos(i * 1.3) * 0.12, h - 0.15, Math.sin(i * 1.3) * 0.12, 1, 1, 1, 8);
  };
  const palm1 = piece(), palms = piece();
  palm(palms, -5.6, -7.0, 6.5); palm(palm1, 2.6, -7.1, 7.6, -0.06); palm(palms, 8.4, -7.0, 6.8); palm(palms, 11.0, -6.1, 5.9, -0.12); palm(palms, -7.6, -1.6, 7.2); palm(palms, -7.5, 3.6, 6.0, 0.1);
  named(palm1, 'ga_palm', 'palm-tree', 'the palm tree'); named(palms, 'ga_palms', 'palm-tree', 'the palm trees');
  // big canopy trees beyond the hedges
  const leafT = [K.m('#355f29', { r: 0.9 }), K.m('#447536', { r: 0.9 }), K.m('#2c5424', { r: 0.9 })];
  const bigTrees = piece();
  for (const [tx, tz, ts] of [[-2.6, -9.5, 2.6], [5.5, -10.0, 3.0], [-9.5, -6.5, 2.4], [13.5, -9.0, 2.2]]) { K.C(bigTrees, 0.2, 0.3, ts * 1.6, K.m('#5d4632', { r: 0.95 }), tx, 0, tz, 8); for (let i = 0; i < 6; i++) lowS(bigTrees, ts * (0.7 + (i % 3) * 0.12), leafT[i % 3], tx + Math.cos(i * 1.05) * ts * 0.7, ts * 1.6 + 0.6 + (i % 2) * ts * 0.4, tz + Math.sin(i * 1.05) * ts * 0.5, 1, 0.75, 1); }
  named(bigTrees, 'ga_trees', 'tree', 'the trees');
  // ---- pergola over the picnic table (teak posts and rafters, cream curtains, vines, jute rug)
  const pgW = K.m('#6b4a33', { map: K.tex.wood('#7a5638', '#5e412b', [1, 3]), r: 0.7 });
  const perg = piece();
  for (const px of [-3.75, -1.05]) for (const pz of [0.15, 2.45]) K.Bs(perg, 0.14, 2.5, 0.14, pgW, px, 0, pz);
  for (const pz of [0.15, 2.45]) K.Bs(perg, 3.2, 0.2, 0.12, pgW, -2.4, 2.32, pz);
  for (let i = 0; i < 8; i++) K.Bs(perg, 0.06, 0.12, 2.9, pgW, -3.6 + i * 0.343, 2.52, 1.3);
  named(perg, 'ga_pergola', 'pergola', 'the pergola');
  const curt = K.m('#ffffff', { map: K.tex.stripes('#f6f2ea', '#e6dfd2', [3, 1]), r: 0.95, side: true }), tieM = K.m('#cdb89a', { r: 0.9 });
  const curts = piece();
  for (const px of [-3.75, -1.05]) for (const pz of [0.15, 2.45]) { const off = px < -2 ? -0.12 : 0.12;
    const cg = K.G(curts, px + off * 0.2, 0, pz); for (let k = 0; k < 3; k++) { const dx = (k - 1) * 0.035; const c1 = K.C(cg, 0.17, 0.045, 1.25, curt, dx, 1.05, 0, 10, true); c1.scale.z = 0.35; const c2 = K.C(cg, 0.045, 0.2, 1.02, curt, dx, 0.03, 0, 10, true); c2.scale.z = 0.35; }
    K.T(cg, 0.1, 0.018, tieM, 0, 1.05, 0.02, Math.PI * 2, Math.PI / 2, 0); K.Bs(cg, 0.3, 0.02, 0.02, blackB, 0, 2.3, 0); }
  named(curts, 'ga_curtains', 'curtains', 'the curtains');
  const vineM = [K.m('#3f7a2e', { r: 0.85 }), K.m('#5a9a40', { r: 0.85 }), K.m('#2f5e24', { r: 0.85 })];
  const vines = piece();
  for (let i = 0; i < 46; i++) { const vx = -3.8 + (i * 0.618 % 1) * 2.8, vz = (i % 2 ? 0.15 : 2.45) + ((i * 0.37) % 1 - 0.5) * 0.25; lowS(vines, 0.12 + (i % 3) * 0.03, vineM[i % 3], vx, 2.5 + (i % 3) * 0.05, vz, 1.3, 0.6, 1); }
  for (const px of [-3.75, -1.05]) for (const pz of [0.15, 2.45]) for (let k = 0; k < 7; k++) lowS(vines, 0.045, vineM[k % 3], px + Math.sin(k * 2.1) * 0.08, 1.4 + k * 0.15, pz + Math.cos(k * 2.1) * 0.08, 1, 1.3, 1);
  named(vines, 'ga_vine', 'vine', 'the vines');
  const rugG = piece();
  K.Bs(rugG, 2.4, 0.008, 1.8, K.m('#cdb48d', { map: K.tex.stripes('#d6bf98', '#bfa47a', [8, 1]), r: 1 }), -2.4, 0.004, 1.3);
  named(rugG, 'ga_rug', 'rug', 'the rug', { labelY: 0.3 });
  // ---- kids' corner: green rubber floor and a seesaw
  const rub = K.RB(dec, 2.5, 0.04, 4.4, 0.02, K.m('#4f9a45', { map: K.tex.noise('#4f9a45', [3, 5], 0.08), r: 0.95 }), -5.15, 0, -3.7); R.floors.push(rub);
  const ssG = piece(), ss2 = K.G(ssG, -4.35, 0, -2.6);
  K.Bs(ss2, 0.2, 0.36, 0.2, K.m('#e7c84a', { r: 0.6 }), 0, 0.04, 0); const plank = K.Bs(ss2, 0.22, 0.05, 1.9, K.m('#c9a274', { r: 0.7 }), 0, 0.4, 0); plank.rotation.x = 0.16;
  for (const s of [-1, 1]) { K.Bs(ss2, 0.24, 0.06, 0.28, K.m('#2f80d6', { r: 0.4 }), 0, 0.41 - s * 0.13, s * 0.75); rod(ss2, [-0.12, 0.47 - s * 0.12, s * 0.58], [0.12, 0.47 - s * 0.12, s * 0.58], 0.015, 0.015, K.m('#e0483a', { r: 0.4 })); rod(ss2, [0, 0.43 - s * 0.12, s * 0.58], [0, 0.65 - s * 0.12, s * 0.58], 0.015, 0.015, K.m('#e0483a', { r: 0.4 })); }
  named(ssG, 'ga_seesaw', 'seesaw', 'the seesaw');
  // ---- bollard lights along the path (one object) and the deck (another)
  const bolG = K.m('#fff2c8', { e: '#ffd98a', ei: 0.6, r: 0.4 });
  const pathL = piece(), deckL = piece();
  for (const [bx, bz] of [[-0.75, 2.2], [-0.8, 0.75], [-0.6, -0.75], [0.7, -1.25], [6.55, 1.5], [6.55, -2.5]]) { const g = bx > 5 ? deckL : pathL; K.C(g, 0.045, 0.045, 0.55, blackB, bx, 0, bz, 10); K.C(g, 0.042, 0.042, 0.08, bolG, bx, 0.45, bz, 10); K.C(g, 0.06, 0.06, 0.03, blackB, bx, 0.55, bz, 10); }
  named(pathL, 'ga_pathlight', 'path-light', 'the path lights'); named(deckL, 'ga_pathlights', 'path-light', 'the path lights');
  // lantern by the back door
  const lant = piece();
  K.Bs(lant, 0.2, 0.36, 0.2, blackB, -2.85, 0, 4.85); K.Bs(lant, 0.16, 0.3, 0.16, K.m('#fff6dc', { e: '#ffd98a', ei: 0.35, o: 0.85, r: 0.3 }), -2.85, 0.03, 4.85); K.C(lant, 0.0, 0.14, 0.08, blackB, -2.85, 0.36, 4.85, 4);
  named(lant, 'ga_lantern', 'lantern', 'the lantern');
  // ---- big cream planters with palms on the deck corners, bougainvillea and hydrangea mounds
  const pot1 = piece(), potsG = piece();
  const bigPot = (g, x, z, s) => { K.C(g, 0.36 * s, 0.26 * s, 0.7 * s, K.m('#e4dccb', { r: 0.8 }), x, 0.04, z, 16); for (let i = 0; i < 8; i++) frond(g, [K.m('#4d8a38', { r: 0.7 }), K.m('#62a046', { r: 0.7 })][i % 2], x, 0.7 * s, z, i * 0.785, -1.1 + (i % 3) * 0.3, 0.9 * s, 0.18 * s, 0.02); };
  bigPot(pot1, 7.0, 4.75, 1.2); bigPot(potsG, 11.2, 4.7, 1.1); bigPot(potsG, 11.2, -5.75, 1.1); bigPot(potsG, 7.0, -5.75, 1.2);
  named(pot1, 'ga_planter', 'planter', 'the planter'); named(potsG, 'ga_planters', 'planter', 'the planters');
  const boug = [K.m('#d6337f', { r: 0.8 }), K.m('#e2559a', { r: 0.8 }), K.m('#3f7a2e', { r: 0.85 })];
  for (const [bx, bz, n] of [[7.0, -6.0, 9], [-6.4, -5.9, 8], [-6.4, 4.3, 8], [6.2, -6.05, 6]]) for (let i = 0; i < n; i++) lowS(decVC, 0.26, boug[i % 3], bx + Math.cos(i * 1.7) * 0.4, 0.4 + (i % 3) * 0.35, bz + Math.sin(i * 1.7) * 0.25, 1, 0.8, 1);
  const hydM = [K.m('#f5f3ee', { r: 0.85 }), K.m('#dfe8f2', { r: 0.85 }), K.m('#3f7a2e', { r: 0.85 })];
  const hydG = piece();
  for (let k = 0; k < 7; k++) { const hx = -6.35, hz = -0.9 + k * 0.8; if ((hz > -1.4 && hz < -0.6) || hz > 1.9) continue; for (let i = 0; i < 5; i++) lowS(hydG, 0.2, hydM[i % 3], hx + Math.cos(i * 1.3) * 0.1, 0.25 + (i % 2) * 0.18, hz + Math.sin(i * 1.3) * 0.25, 1, 0.85, 1); }
  named(hydG, 'ga_hydrangea', 'hydrangea', 'the hydrangeas');
  // ---- the view past the railing: valley floor, hills, tree clumps and tiled roofs
  K.P(r, 140, 160, K.m('#5f8f45', { map: K.tex.noise('#5f8f45', [10, 10], 0.12), r: 1 }), 81.7, -9, 0, 0, -Math.PI / 2);
  const hillM = [K.m('#5b8a44', { r: 1 }), K.m('#6b9a52', { r: 1 }), K.m('#4d7a3a', { r: 1 }), K.m('#7aa25e', { r: 1 })];
  const hills = piece();
  [[48, -32, 22, 8], [58, -4, 26, 11], [52, 26, 22, 9], [90, -28, 40, 19], [88, 22, 42, 21], [40, 9, 12, 4]].forEach(([hx, hz, hr, hy], i) => K.S(hills, hr, hillM[i % 4], hx, -9, hz, 1.4, hy / hr, 1.1, 14));
  named(hills, 'ga_hill', 'hill', 'the hills', { labelAt: V3(46, 3, -6), aim: () => V3(50, -1, -4) });
  const roofT = K.m('#b4563b', { r: 0.85 }), wallT = K.m('#efe6d6', { r: 0.9 });
  for (let i = 0; i < 16; i++) { const hx = 22 + (i * 7.3) % 26, hz = -22 + (i * 11.7) % 44; K.Bs(decVC, 2.2, 1.6, 1.8, wallT, hx, -9, hz); const rf = K.C(decVC, 0.01, 1.7, 0.9, roofT, hx, -7.4, hz, 4); rf.rotation.y = Math.PI / 4; rf.scale.set(1.0, 1, 0.85); }
  for (let i = 0; i < 26; i++) { const tx = 16 + (i * 5.9) % 34, tz = -30 + (i * 13.1) % 60; lowS(decVC, 1.6 + (i % 3) * 0.6, leafT[i % 3], tx, -8 + (i % 2), tz, 1, 0.8, 1); }
  bake(dec); bake(decVC); K.merge(dec); K.merge(decVC, [], { vc: true, rm: true });
  R.bounds = { minX: -6, maxX: 10.9, minZ: -5.5, maxZ: 4.6 };
  R.start = { pos: [0, 1.6, 3.6], from: [0, 1.6, 5.8], yaw: -0.25 };
  // back door of the house: the entry
  const bdp = K.G(r, -0.55, 0, 5.05); const bdl = K.G(bdp, 0.55, 0, 0); K.B(bdl, 1.08, 2.18, 0.05, K.m('#1f2023', { r: 0.4, mt: 0.2 }), 0, 0, 0); K.Bs(bdl, 0.16, 1.7, 0.01, K.m('#6f8796', { r: 0.08, mt: 0.4 }), -0.3, 0.24, -0.027);
  K.Bs(bdl, 0.025, 0.75, 0.025, steelD, 0.4, 0.68, -0.075); for (const y of [0.74, 1.37]) K.Bs(bdl, 0.015, 0.015, 0.05, steelD, 0.4, y, -0.05); K.merge(bdl);
  R.add('ga_door', 'door', bdp, { open: A.hinge(bdp, 'y', 1.6) }, { say: 'the back door' });
  // ---- more detail -------------------------------------------------------
  const sitAt = (eng, x, z, y, look) => { eng.tween(eng.camProxy, { x, z, y }, 1100); eng.lookAtPoint(look, 1100); };
  // the house: roof, gutter, windows, porch light, string lights, doormat
  R.add('ga_house', 'house', house, {}, { say: 'the house', labelAt: V3(-1.8, 2.75, 5.15), aim: eng => V3(eng.camera.position.x, 2.0, 5.2) });
  const hroof = K.G(r, 0, 3.25, 4.9); const roofP = K.G(hroof); roofP.rotation.x = -0.5; // eave just in front of the wall top, so the slope shows from the yard
  K.B(roofP, 20.6, 0.1, 2.0, K.m('#ffffff', { map: K.tex.stripes('#4a4e53', '#3f4348', [13, 1]), r: 0.5, mt: 0.35 }), 2.5, 0, 1.0);
  R.add('ga_roof', 'roof', hroof, {}, { say: 'the roof', focus: aimBox(5, 0.35, 0.5, 0, 3.25, 5.15), dist: 5, front: V3(0, 0.35, -1), mid: true }); // the lower slope, seen from out in the yard; the roof's middle is inside the house
  const gut = K.G(r, 0, 3.13, 4.86); const gutM = K.m('#26282b', { r: 0.4, mt: 0.3 });
  K.B(gut, 20.6, 0.12, 0.014, gutM, 2.5, 0, -0.06); K.B(gut, 20.6, 0.014, 0.12, gutM, 2.5, 0, 0);
  K.B(gut, 0.08, 3.13, 0.08, gutM, -6.2, -3.13, 0.24); K.B(gut, 0.08, 0.08, 0.3, gutM, -6.2, -3.13, 0.07);
  K.merge(gut);
  R.add('ga_gutter', 'gutter', gut, {}, { say: 'the gutter', focus: aimBox(3, 0.12, 0.12, -2, 3.13, 4.86), dist: 4, front: V3(0, 0.35, -1) });
  const winG = K.G(r); const glassW = K.m('#3a4955', { o: 0.95, r: 0.08, mt: 0.4 }), trim = blackM;
  for (const wx of [-3.5, 7.3]) {
    K.Bs(winG, 1.9, 1.6, 0.04, glassW, wx, 0.7, 5.18);
    K.Bs(winG, 2.02, 0.06, 0.08, trim, wx, 0.64, 5.16); K.Bs(winG, 2.02, 0.06, 0.08, trim, wx, 2.3, 5.16); K.Bs(winG, 0.06, 1.72, 0.08, trim, wx - 0.98, 0.64, 5.16); K.Bs(winG, 0.06, 1.72, 0.08, trim, wx + 0.98, 0.64, 5.16);
    K.Bs(winG, 0.04, 1.6, 0.06, trim, wx + 0.3, 0.7, 5.16); K.Bs(winG, 2.1, 0.04, 0.18, K.m('#2b2c30', { r: 0.5 }), wx, 0.6, 5.11);
  }
  K.merge(winG, [], { vc: true });
  R.add('ga_window', 'window', winG, {}, { say: 'the windows', labelAt: new THREE.Vector3(-3.5, 2.6, 5.1), focus: aimBox(2.0, 1.72, 0.08, -3.5, 0.64, 5.16) });
  const pl = K.G(r, 0.95, 1.85, 5.17); const plM = K.m('#2d3436', { r: 0.5, mt: 0.4 });
  const plM2 = K.m('#1c1d20', { r: 0.45, mt: 0.3 }); K.Bs(pl, 0.09, 0.34, 0.02, plM2, 0, -0.04, 0.0); K.Bs(pl, 0.03, 0.03, 0.06, plM2, 0, 0.12, -0.04);
  K.C(pl, 0.055, 0.055, 0.13, plM2, 0, -0.03, -0.1, 16); K.C(pl, 0.055, 0.055, 0.12, plM2, 0, 0.16, -0.1, 16);
  const plGlass = K.m('#fff3d6', { e: '#ffcf73', ei: 0, r: 0.2 }); K.C(pl, 0.05, 0.05, 0.06, plGlass, 0, 0.1, -0.1, 16);
  const plL = lampPoint(K, pl, 0, 0.14, -0.25, '#ffd9a0', 5);
  K.merge(pl);
  R.add('ga_porchlight', 'porch-light', pl, { on: A.power(v => { plGlass.emissiveIntensity = v ? 1.6 : 0; plL.intensity = v ? 3 : 0; }, { labels: ['Turn on the porch light', 'Turn off the porch light'], full: true }) }, { say: 'the porch light' });
  const sl8 = K.G(r); const wireM = K.m('#2d3436', { r: 0.6 }), bulbM = K.m('#fff4d6', { e: '#ffcf73', ei: 0, r: 0.3 });
  for (const zz of [0.6, 1.3, 2.0]) { // three strands across the pergola over the picnic table, bulbs on short drops
    const cx = -2.4, L = 2.6, sag = 0.2, R0 = (L * L / 4 + sag * sag) / (2 * sag), half = Math.asin((L / 2) / R0), cy = 2.42 - sag + R0;
    const wire = K.T(sl8, R0, 0.005, wireM, cx, cy, zz, half * 2); wire.rotation.z = 1.5 * Math.PI - half;
    for (let i = 1; i < 8; i++) { const a = 1.5 * Math.PI - half + (i / 8) * half * 2, bx = cx + R0 * Math.cos(a), by = cy + R0 * Math.sin(a); K.C(sl8, 0.003, 0.003, 0.12 + (i % 2) * 0.08, wireM, bx, by - 0.12 - (i % 2) * 0.08, zz, 4); K.S(sl8, 0.042, bulbM, bx, by - 0.17 - (i % 2) * 0.08, zz, 1, 1.35, 1, 10); }
  }
  K.merge(sl8);
  R.add('ga_stringlights', 'string-lights', sl8, { on: A.power(v => { bulbM.emissiveIntensity = v ? 2.2 : 0; }, { labels: ['Turn on the string lights', 'Turn off the string lights'], full: true }) }, { say: 'the string lights' });
  const welT = K.canvasTex('welcome-mat', 256, 150, (g, w, h) => { g.fillStyle = '#3a3b3d'; g.fillRect(0, 0, w, h); g.strokeStyle = '#25262a'; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20); g.fillStyle = '#d9d4ca'; g.font = 'bold 44px sans-serif'; g.textAlign = 'center'; g.fillText('WELCOME', w / 2, h / 2 + 15); });
  const dm = K.G(r, 0, 0, 4.68); K.RB(dm, 0.9, 0.016, 0.55, 0.01, K.m('#2a2b2e', { r: 1 }), 0, 0.006, 0);
  const dmTop = K.P(dm, 0.86, 0.5, K.m('#ffffff', { map: welT, r: 1 }), 0, 0.0225, 0, 0, -Math.PI / 2); dmTop.rotation.z = Math.PI;
  R.add('ga_doormat', 'doormat', dm, {}, { say: 'the doormat' });
  const pg = K.G(r); pg.add(patio);
  R.add('ga_patio', 'patio', pg, {}, { say: 'the patio', labelAt: V3(-1.2, 0.05, 3.3) });
  // sky, sun and clouds
  const skyG = K.G(r); skyG.add(sky);
  R.add('ga_sky', 'sky', skyG, {}, { say: 'the sky', labelAt: V3(-2, 7, -14), aim: eng => { const c = eng.camera.position; return V3(c.x - Math.sin(eng.yaw) * 6, 7, c.z - Math.cos(eng.yaw) * 6); } });
  const sun = K.G(r, 17, 27, 10); const sunM = K.m('#fff6c4', { basic: true }); sunM.fog = false; K.S(sun, 2.2, sunM, 0, 0, 0);
  R.add('ga_sun', 'sun', sun, {}, { say: 'the sun', aim: () => sun.getWorldPosition(V3(0, 0, 0)) });
  const cloudM = K.m('#fbfdff', { r: 1, e: '#ffffff', ei: 0.45 }); cloudM.fog = false;
  const clouds = K.G(r);
  for (const [cx, cy, cz, s] of [[-8, 10, -20, 1.2], [5, 12, -24, 1.5], [14, 9, -12, 1.0], [-15, 11, 2, 1.1]]) for (let i = 0; i < 5; i++) K.S(clouds, (1 + (i % 2) * 0.5) * s, cloudM, cx + (i - 2) * 1.3 * s, cy + (i % 2) * 0.5 * s, cz + (i % 3) * 0.4, 1, 0.7, 1, 12);
  K.merge(clouds);
  // look up at the cloud nearest to where you are facing
  const cloudAt = [[-8, 10, -20], [5, 12, -24], [14, 9, -12], [-15, 11, 2]];
  R.add('ga_cloud', 'cloud', clouds, {}, { say: 'the clouds', aim: eng => {
    const c = eng.camera.position; let best = null, bd = 9;
    for (const [x, y, z] of cloudAt) { const a = Math.atan2(-(x - c.x), -(z - c.z)); const d = Math.abs((((a - eng.yaw) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI); if (d < bd) { bd = d; best = V3(x, y, z); } }
    return best;
  } });
  R.tick((dt, t) => { clouds.position.x = Math.sin(t * 0.03) * 4; });
  // grill: a stainless grill built into the stone outdoor kitchen against the house (lid hinged at the back)
  const gr = K.G(r, 3.6, 0, 4.87); const grM = K.m('#c8cdd2', { mt: 0.85, r: 0.28 }), grD = K.m('#2a2c2f', { r: 0.5, mt: 0.4 });
  K.Bs(gr, 0.78, 0.84, 0.6, grM, 0, 0, 0);
  for (const s of [-1, 1]) { K.Bs(gr, 0.36, 0.58, 0.01, grM, s * 0.19, 0.08, -0.305); K.Bs(gr, 0.012, 0.36, 0.02, steelG, s * 0.04, 0.2, -0.32); }
  K.Bs(gr, 0.74, 0.02, 0.56, grD, 0, 0.84, 0); for (const s of [-1, 1]) { K.Bs(gr, 0.74, 0.08, 0.02, grD, 0, 0.84, s * 0.27); K.Bs(gr, 0.02, 0.08, 0.56, grD, s * 0.36, 0.84, 0); }
  for (let i = 0; i < 4; i++) { const kb = K.C(gr, 0.022, 0.022, 0.025, grD, 0, 0, 0, 12); kb.rotation.x = Math.PI / 2; kb.position.set(-0.24 + i * 0.16, 0.76, -0.31); }
  const coalM = K.m('#3a2a22', { e: '#ff6a1a', ei: 0, r: 0.9 }); for (let i = 0; i < 12; i++) K.S(gr, 0.03, coalM, (K.rnd() - 0.5) * 0.6, 0.875, (K.rnd() - 0.5) * 0.4, 1, 0.5, 1, 8);
  for (let i = 0; i < 9; i++) K.Bs(gr, 0.008, 0.01, 0.5, steelG, (i - 4) * 0.08, 0.905, 0);
  K.merge(gr);
  const grLid = K.G(gr, 0, 0.92, 0.28);
  K.RB(grLid, 0.76, 0.17, 0.56, 0.05, grM, 0, 0, -0.28); K.Bs(grLid, 0.5, 0.02, 0.02, steelG, 0, 0.1, -0.6); for (const s of [-1, 1]) K.Bs(grLid, 0.02, 0.06, 0.05, steelG, s * 0.22, 0.07, -0.58);
  K.C(grLid, 0.025, 0.025, 0.01, K.m('#f3f3f0', { r: 0.4 }), 0, 0.17, -0.3, 12);
  K.merge(grLid);
  const smoke = K.G(gr, 0, 1.0, 0); const smM = K.m('#d9dde0', { o: 0.35, r: 1 }); for (let i = 0; i < 6; i++) K.S(smoke, 0.07 + i * 0.015, smM, 0, i * 0.25, 0, 1, 1, 1, 10); smoke.visible = false;
  const gro = R.add('ga_grill', 'grill', gr, {
    open: A.hinge(grLid, 'x', 1.6, { s: 'door', sc: 'doorClose', labels: ['Open the grill', 'Close the grill'] }),
    on: A.power(v => { coalM.emissiveIntensity = v ? 1.8 : 0; smoke.visible = v; }, { loop: 'fire', labels: ['Light the grill', 'Put out the grill'], full: true }),
  }, { say: 'the grill' });
  R.tick((dt, t) => { if (!smoke.visible) return; smoke.children.forEach((s, i) => { const k = ((t * 0.35 + i / 6) % 1); s.position.set(Math.sin(t + i) * 0.08 + k * 0.2, k * 1.4, Math.cos(t * 0.7 + i) * 0.06); s.scale.setScalar(0.6 + k * 1.4); }); });
  // picnic table with lemonade, a picnic basket and sunscreen
  const pt = K.G(r, -2.4, 0, 1.3); const ptM = K.m('#ffffff', { map: K.tex.wood('#93694a', '#7d5a3e', [2, 1]), r: 0.6 });
  for (let i = 0; i < 4; i++) K.B(pt, 1.8, 0.04, 0.17, ptM, 0, 0.72, -0.27 + i * 0.18);
  for (const s of [-1, 1]) { K.B(pt, 1.8, 0.04, 0.26, ptM, 0, 0.42, s * 0.62); for (const lx of [-0.7, 0.7]) { const leg = K.B(pt, 0.07, 0.94, 0.07, ptM, 0, 0, 0); leg.position.set(lx, 0.36, s * 0.45); leg.rotation.x = -s * 0.695; } }
  for (const lx of [-0.7, 0.7]) K.B(pt, 0.06, 0.06, 1.5, ptM, lx, 0.36, 0);
  K.merge(pt);
  R.add('ga_picnictable', 'picnic-table', pt, { sit: A.once('Sit at the picnic table', (o, eng) => { if (eng) sitAt(eng, -2.4, 2.1, 1.15, V3(-2.4, 0.8, 1.0)); }, { s: 'whoosh' }) }, { say: 'the picnic table' });
  const lemY = K.m('#f9e076', { o: 0.85, r: 0.2 }), glassL = K.m('#eaf6ff', { o: 0.35, r: 0.05 });
  const lm = K.G(pt, -0.45, 0.76, 0.02); const pitcher = K.G(lm);
  K.C(pitcher, 0.075, 0.065, 0.24, glassL, 0, 0, 0); K.C(pitcher, 0.068, 0.06, 0.17, lemY, 0, 0.005, 0);
  const hdl = K.T(pitcher, 0.06, 0.012, glassL, -0.075, 0.13, 0, Math.PI); hdl.rotation.z = Math.PI / 2;
  K.C(pitcher, 0.032, 0.032, 0.006, K.m('#f4d03f', { r: 0.5 }), 0.02, 0.17, 0.02).rotation.x = 0.5;
  const cupFills = [];
  for (const i of [0, 1]) { K.C(lm, 0.035, 0.03, 0.1, glassL, 0.17 + i * 0.1, 0, i ? 0.06 : -0.04); const f = K.C(lm, 0.031, 0.027, 0.075, lemY, 0, 0, 0); f.geometry.translate(0, 0.0375, 0); f.position.set(0.17 + i * 0.1, 0.005, i ? 0.06 : -0.04); f.scale.y = i ? 1 : 0.05; cupFills.push(f); }
  R.add('ga_lemonade', 'lemonade', lm, { pour: A.once('Pour some lemonade', (o, eng) => {
    if (!eng) { cupFills[0].scale.y = 1; return; }
    eng.tween(pitcher.rotation, { z: -0.6 }, 400, () => { sound.one('pour'); eng.tween(cupFills[0].scale, { y: 1 }, 900, () => eng.tween(pitcher.rotation, { z: 0 }, 400)); });
  }, { s: 'click', reset: () => { cupFills[0].scale.y = 0.05; } }) }, { say: 'the lemonade' });
  const bk = K.G(pt, 0.3, 0.76, 0.05, 0.2); const wick = K.m('#ffffff', { map: K.tex.stripes('#c8a26a', '#a47a48', [6, 2]), r: 0.9 });
  K.RB(bk, 0.38, 0.18, 0.26, 0.02, wick, 0, 0, 0);
  const checkT = K.canvasTex('picnic-check', 64, 64, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#e74c3c'; for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if ((a + b) % 2 === 0) g.fillRect(a * 16, b * 16, 16, 16); });
  K.P(bk, 0.36, 0.24, K.m('#ffffff', { map: checkT, r: 0.9 }), 0, 0.181, 0, 0, -Math.PI / 2);
  K.T(bk, 0.12, 0.01, K.m('#a47a48', { r: 0.8 }), 0, 0.2, 0, Math.PI);
  const f1 = K.G(bk, 0, 0.18, 0); K.B(f1, 0.38, 0.02, 0.13, wick, 0, 0, 0.065); const f2 = K.G(bk, 0, 0.18, 0); K.B(f2, 0.38, 0.02, 0.13, wick, 0, 0, -0.065);
  R.add('ga_basket', 'picnic-basket', bk, { open: { type: 'toggle', labels: ['Open the picnic basket', 'Close the picnic basket'], full: true, apply(v, o, eng, opts) { snd(eng, opts, 'click'); tw(eng, f1.rotation, { x: v ? -1.6 : 0 }, 450, opts); tw(eng, f2.rotation, { x: v ? 1.6 : 0 }, 450, opts); } } }, { say: 'the picnic basket' });
  const ss = bottle(K, pt, 0.72, 0.76, -0.22, '#ff9f43', 0.16, 0.032, '#ffffff'); K.merge(ss, [], { vc: true });
  R.add('ga_sunscreen', 'sunscreen', ss, { use: A.once('Put on some sunscreen', (o, eng) => { if (eng) bob(eng, ss, 0.08, 2, 140); }, { s: 'squeak' }) }, { say: 'the sunscreen' });
  // hammock on a stand
  const hm = K.G(r, 3.7, 0, -3.3); const stM = K.m('#a77b52', { r: 0.6 });
  K.B(hm, 2.6, 0.08, 0.1, stM, 0, 0, 0);
  for (const s of [-1, 1]) { const post = K.B(hm, 0.08, 1.3, 0.08, stM, 0, 0, 0); post.position.set(s * 1.2, 0.62, 0); post.rotation.z = -s * 0.35; K.B(hm, 0.1, 0.06, 0.7, stM, s * 1.25, 0, 0); }
  K.merge(hm);
  const hb = K.G(hm, 0, 1.2, 0); const fabH = K.m('#ffffff', { map: macTex, r: 0.95, side: true }), fringeM = K.m('#ece3cf', { r: 0.95 });
  const sagY = xx => -0.5 * (1 - xx * xx);
  for (let i = 0; i < 10; i++) { const x0 = -1 + i * 0.2, x1 = x0 + 0.2, y0 = sagY(x0), y1 = sagY(x1); const seg = K.B(hb, 0.205, 0.02, 0.72, fabH, 0, 0, 0); seg.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0); seg.rotation.z = Math.atan2(y1 - y0, 0.2); for (const sz of [-0.37, 0.37]) for (const dx of [-0.05, 0.05]) K.Bs(hb, 0.012, 0.14, 0.012, fringeM, (x0 + x1) / 2 + dx, (y0 + y1) / 2 - 0.15, sz); }
  for (const s of [-1, 1]) { const rp = K.B(hb, 0.012, 0.012, 0.012, stM, 0, 0, 0); rp.scale.x = 36; rp.position.set(s * 1.21, 0.01, 0); }
  K.merge(hb);
  let hAmp = 0;
  R.add('ga_hammock', 'hammock', hm, { swing: A.once('Swing in the hammock', () => { hAmp = 0.28; }, { s: 'swing' }) }, { say: 'the hammock' });
  R.tick((dt, t) => { hAmp *= Math.pow(0.85, dt); hb.rotation.x = Math.sin(t * 2.1) * hAmp; });
  // kiddie pool with a rubber duck
  const pool = K.G(r, 1.3, 0, 1.0);
  K.T(pool, 0.68, 0.1, K.m('#4fc3f7', { r: 0.35 }), 0, 0.1, 0, Math.PI * 2, Math.PI / 2, 0); K.T(pool, 0.68, 0.08, K.m('#ffffff', { r: 0.35 }), 0, 0.25, 0, Math.PI * 2, Math.PI / 2, 0);
  K.C(pool, 0.7, 0.7, 0.01, K.m('#81d4fa', { r: 0.5 }), 0, 0, 0);
  K.merge(pool, [], { vc: true });
  const water = K.C(pool, 0.64, 0.64, 0.02, K.m('#4aa8e8', { o: 0.6, r: 0.05 }), 0, 0.2, 0);
  const ripple = K.T(pool, 0.2, 0.01, K.m('#e8f6ff', { o: 0.7, r: 0.1 }), 0.1, 0.225, 0.1, Math.PI * 2, Math.PI / 2, 0); ripple.visible = false;
  R.add('ga_pool', 'kiddie-pool', pool, { splash: A.once('Splash in the pool', (o, eng) => { if (!eng) return; ripple.visible = true; ripple.scale.setScalar(0.3); eng.tween(ripple.scale, { x: 2.8, y: 2.8, z: 2.8 }, 900, () => { ripple.visible = false; }); }, { s: 'splash' }) }, { say: 'the kiddie pool' });
  const duck = K.G(pool, -0.2, 0.22, -0.15, 0.6); const dkY = K.m('#f9d71c', { r: 0.4 });
  K.S(duck, 0.06, dkY, 0, 0.03, 0, 1.3, 0.8, 1); K.S(duck, 0.038, dkY, 0.05, 0.09, 0); K.B(duck, 0.035, 0.012, 0.025, K.m('#f39c12', { r: 0.4 }), 0.09, 0.08, 0);
  K.S(duck, 0.007, blackG, 0.075, 0.105, 0.022); K.S(duck, 0.007, blackG, 0.075, 0.105, -0.022);
  K.merge(duck, [], { vc: true });
  R.add('ga_duck', 'rubber-duck', duck, { squeeze: A.once('Squeeze the duck', (o, eng) => { if (eng) bob(eng, duck, 0.05, 2, 120); }, { s: 'squeak' }) }, { say: 'the rubber duck' });
  R.tick((dt, t) => { duck.position.y = 0.21 + Math.sin(t * 1.7) * 0.008; duck.rotation.z = Math.sin(t * 1.3) * 0.08; });
  // sandbox with a sandcastle and a bucket
  const sb = K.G(r, -4.9, 0, -4.4); const sbW = walnut, sand = K.m('#e8d3a3', { map: K.tex.noise('#e8d3a3', [2, 2], 0.1), r: 1 });
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; const bd = K.Bs(sb, 0.62, 0.22, 0.08, sbW, Math.sin(a) * 0.7, 0, Math.cos(a) * 0.7); bd.rotation.y = a; const cap = K.Bs(sb, 0.68, 0.03, 0.17, sbW, Math.sin(a) * 0.71, 0.22, Math.cos(a) * 0.71); cap.rotation.y = a; }
  const sandC = K.C(sb, 0.69, 0.69, 0.14, sand, 0, 0, 0, 8); sandC.rotation.y = Math.PI / 8;
  K.RB(sb, 0.24, 0.06, 0.1, 0.02, K.m('#e0483a', { r: 0.45 }), 0.3, 0.14, -0.36); K.C(sb, 0.05, 0.04, 0.07, K.m('#f2c230', { r: 0.45 }), -0.05, 0.14, -0.47, 12); K.C(sb, 0.045, 0.035, 0.06, K.m('#3f8fd8', { r: 0.45 }), 0.45, 0.14, 0.2, 12);
  K.merge(sb, [], { vc: true });
  R.add('ga_sandbox', 'sandbox', sb, {}, { say: 'the sandbox' });
  const cs = K.G(sb, 0.2, 0.14, 0.15); const csM = K.m('#d9bf86', { r: 1 });
  K.B(cs, 0.3, 0.1, 0.3, csM, 0, 0, 0);
  for (const [a, b] of [[-0.13, -0.13], [0.13, -0.13], [-0.13, 0.13], [0.13, 0.13]]) { K.C(cs, 0.045, 0.05, 0.17, csM, a, 0, b, 10); K.C(cs, 0, 0.05, 0.06, csM, a, 0.17, b, 10); }
  K.C(cs, 0.07, 0.08, 0.22, csM, 0, 0.1, 0, 12); K.C(cs, 0, 0.075, 0.08, csM, 0, 0.32, 0, 12);
  K.merge(cs);
  const flag = K.P(cs, 0.05, 0.035, K.m('#e74c3c', { side: true, r: 0.6 }), 0.025, 0.44, 0); K.C(cs, 0.002, 0.002, 0.08, blackG, 0, 0.38, 0);
  R.add('ga_castle', 'sandcastle', cs, { knock: { type: 'toggle', labels: ['Knock down the sandcastle', 'Build the sandcastle'], full: true, apply(v, o, eng, opts) { snd(eng, opts, v ? 'kick' : 'sweep'); flag.visible = !v; tw(eng, cs.scale, v ? { x: 1.4, y: 0.12, z: 1.4 } : { x: 1, y: 1, z: 1 }, v ? 350 : 900, opts); } } }, { say: 'the sandcastle' });
  const pail = K.G(sb, -0.35, 0.14, -0.25); const pailM = K.m('#e84393', { r: 0.45 });
  K.C(pail, 0.09, 0.07, 0.16, pailM, 0, 0, 0); K.T(pail, 0.088, 0.005, steelG, 0, 0.16, 0, Math.PI);
  const spade = K.G(pail, 0.18, 0, 0.05, 0.5); K.B(spade, 0.07, 0.01, 0.09, K.m('#00b894', { r: 0.45 }), 0, 0, 0); K.B(spade, 0.02, 0.012, 0.15, K.m('#00b894', { r: 0.45 }), 0, 0, -0.11);
  K.merge(spade); K.merge(pail);
  R.add('ga_bucket', 'bucket', pail, {}, { say: 'the bucket' });
  // slide
  const sl = K.G(r, -5.4, 0, -1.0); const slM = K.m('#2f80d6', { r: 0.25 });
  const wdP = K.m('#c9a274', { r: 0.7 }), wdD = K.m('#a77b52', { r: 0.7 }), creamP = K.m('#f3ecdd', { r: 0.8 }), trimP = K.m('#ffffff', { r: 0.6 }), shing = K.m('#8a5a3a', { r: 0.85 }), darkP = K.m('#3a2c22', { r: 0.9 });
  for (const [px, pz] of [[-0.5, -0.42], [0.5, -0.42], [-0.5, 1.2], [0.5, 1.2]]) K.Bs(sl, 0.09, 1.1, 0.09, wdD, px, 0, pz);
  K.Bs(sl, 1.1, 0.07, 1.72, wdP, 0, 1.06, 0.39);
  for (const s of [-1, 1]) { K.Bs(sl, 0.04, 0.55, 0.04, trimP, s * 0.5, 1.13, -0.4); K.Bs(sl, 0.04, 0.04, 0.62, trimP, s * 0.5, 1.64, -0.1); for (let i = 0; i < 4; i++) K.Bs(sl, 0.02, 0.5, 0.02, trimP, s * 0.5, 1.13, -0.3 + i * 0.12); K.Bs(sl, 0.04, 0.55, 0.04, trimP, s * 0.28, 1.13, -0.4); K.Bs(sl, 0.22, 0.04, 0.04, trimP, s * 0.39, 1.64, -0.4); }
  const cz = 0.7; // the cabin behind the porch
  K.Bs(sl, 1.0, 0.92, 0.05, creamP, 0, 1.13, cz + 0.48);
  for (const s of [-1, 1]) { K.Bs(sl, 0.05, 0.92, 1.0, creamP, s * 0.48, 1.13, cz); K.Bs(sl, 0.3, 0.92, 0.05, creamP, s * 0.35, 1.13, cz - 0.48); }
  K.Bs(sl, 0.4, 0.22, 0.05, creamP, 0, 1.83, cz - 0.48); K.Bs(sl, 0.4, 0.7, 0.01, darkP, 0, 1.13, cz - 0.45);
  for (const s of [-1, 1]) { K.Bs(sl, 0.01, 0.3, 0.36, darkP, s * 0.505, 1.45, cz); K.Bs(sl, 0.012, 0.04, 0.44, trimP, s * 0.51, 1.41, cz); K.Bs(sl, 0.012, 0.04, 0.44, trimP, s * 0.51, 1.75, cz); for (const dz of [-0.2, 0.2]) K.Bs(sl, 0.012, 0.38, 0.04, trimP, s * 0.51, 1.41, cz + dz); }
  for (const [tx, tz] of [[-0.49, cz - 0.49], [0.49, cz - 0.49], [-0.49, cz + 0.49], [0.49, cz + 0.49]]) K.Bs(sl, 0.06, 0.92, 0.06, trimP, tx, 1.13, tz);
  for (const s of [-1, 1]) { const rp = K.Bs(sl, 0.68, 0.04, 1.24, shing, 0, 0, 0); rp.rotation.z = -s * 0.62; rp.position.set(s * 0.28, 2.27, cz - 0.02); }
  for (const gz of [cz - 0.48, cz + 0.48]) { const gb = K.C(sl, 0.6, 0.6, 0.04, creamP, 0, 0, 0, 3); gb.rotation.x = -Math.PI / 2; gb.scale.z = 0.444; gb.position.set(0, 2.183, gz); }
  for (const lz of [-0.33, -0.03]) rod(sl, [-0.55, 1.12, lz], [-0.95, 0, lz], 0.025, 0.025, wdD);
  for (let i = 1; i < 5; i++) { const t = i / 5; K.Bs(sl, 0.03, 0.03, 0.32, wdD, -0.55 - 0.4 * t, 1.12 * (1 - t) - 0.015, -0.18); }
  K.merge(sl, [], { vc: true });
  const chute = K.G(sl, 0, 1.12, -0.25); chute.rotation.x = -0.508;
  K.B(chute, 0.5, 0.03, 1.89, slM, 0, -0.03, -0.945); K.B(chute, 0.03, 0.12, 1.89, slM, -0.25, -0.03, -0.945); K.B(chute, 0.03, 0.12, 1.89, slM, 0.25, -0.03, -0.945);
  K.merge(chute);
  R.add('ga_slide', 'slide', sl, { slide: A.once('Go down the slide', (o, eng) => { if (!eng) return; eng.tween(eng.camProxy, { x: -5.4, z: -0.95, y: 2.0 }, 900); eng.lookAtPoint(V3(-5.4, 0.6, -3.6), 900); setTimeout(() => { sound.one('whoosh'); eng.tween(eng.camProxy, { x: -5.4, z: -2.7, y: 1.0 }, 900); }, 1300); }, { s: 'step' }) }, { say: 'the slide' });
  // soccer ball, birdbath, garden gnome, stepping stones, flower bed
  const ballT = K.canvasTex('soccer-ball', 128, 64, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#1e1e1e'; for (const [px, py] of [[16, 16], [48, 40], [80, 16], [112, 40], [16, 56], [80, 56], [48, 6], [112, 6]]) { g.beginPath(); for (let k = 0; k < 5; k++) { const a = k * 1.2566 - 1.57; g.lineTo(px + Math.cos(a) * 9, py + Math.sin(a) * 7); } g.fill(); } });
  const ball = K.G(r, -1.0, 0, -0.2); const ballM = K.S(ball, 0.11, K.m('#ffffff', { map: ballT, r: 0.6 }), 0, 0.11, 0);
  const ballH = ball.position.clone();
  R.add('ga_ball', 'ball', ball, { kick: A.once('Kick the ball', (o, eng) => { if (!eng) return; eng.tween(ball.position, { x: ballH.x - 0.4, z: ballH.z - 2.2 }, 900); eng.tween(ballM.rotation, { x: ballM.rotation.x - 18 }, 900, () => setTimeout(() => { eng.tween(ball.position, { x: ballH.x, z: ballH.z }, 1400); eng.tween(ballM.rotation, { x: ballM.rotation.x + 18 }, 1400); }, 900)); }, { s: 'kick' }) }, { say: 'the ball' });
  const bbath = K.G(r, 2.05, 0, -0.4); const stoneM = K.m('#d9d3c7', { map: K.tex.noise('#d9d3c7', [2, 2], 0.05), r: 0.85 });
  K.C(bbath, 0.66, 0.68, 0.03, K.m('#ffffff', { map: gravelTex(2, 2), r: 0.9 }), 0, 0, 0, 28);
  const ringM = K.m('#cfc8ba', { r: 0.9 }); for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2; lowS(bbath, 0.07, ringM, Math.cos(a) * 0.69, 0.03, Math.sin(a) * 0.69, 1.2, 0.6, 1); }
  const bbF = [K.m('#3f7a30', { r: 0.85 }), K.m('#f2a7c3', { r: 0.8 }), K.m('#f5f3ee', { r: 0.8 }), K.m('#b48ad8', { r: 0.8 })];
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + 0.3; lowS(bbath, 0.1, bbF[0], Math.cos(a) * 0.5, 0.08, Math.sin(a) * 0.5, 1.2, 0.7, 1.2); for (let k = 0; k < 3; k++) lowS(bbath, 0.04, bbF[1 + (i + k) % 3], Math.cos(a) * 0.5 + (k - 1) * 0.05, 0.15 + (k % 2) * 0.02, Math.sin(a) * 0.5 + ((k * 7) % 3 - 1) * 0.04); }
  K.C(bbath, 0.2, 0.24, 0.07, stoneM, 0, 0.03, 0, 8); K.C(bbath, 0.07, 0.1, 0.5, stoneM, 0, 0.1, 0, 16); K.S(bbath, 0.11, stoneM, 0, 0.36, 0, 1, 0.7, 1, 16);
  K.C(bbath, 0.42, 0.16, 0.12, stoneM, 0, 0.6, 0, 28); K.T(bbath, 0.42, 0.025, stoneM, 0, 0.72, 0, Math.PI * 2, Math.PI / 2, 0);
  K.C(bbath, 0.045, 0.06, 0.3, stoneM, 0, 0.72, 0, 12); K.C(bbath, 0.16, 0.06, 0.07, stoneM, 0, 1.02, 0, 20); K.S(bbath, 0.035, stoneM, 0, 1.13, 0, 1, 1.3, 1, 10);
  K.merge(bbath, [], { vc: true });
  const bbW = K.m('#7fc7e0', { o: 0.8, r: 0.05 }); K.C(bbath, 0.395, 0.395, 0.01, bbW, 0, 0.705, 0, 28); K.C(bbath, 0.14, 0.14, 0.01, bbW, 0, 1.075, 0, 20);
  const bRip = K.T(bbath, 0.08, 0.006, K.m('#e8f6ff', { o: 0.7, r: 0.1 }), 0, 0.725, 0, Math.PI * 2, Math.PI / 2, 0); bRip.visible = false;
  const trickle = K.G(bbath); const dropM = K.m('#d6f0fa', { o: 0.7, r: 0.1 }); for (let i = 0; i < 8; i++) K.S(trickle, 0.009, dropM, 0, 0, 0, 1, 1.6, 1, 6);
  R.tick((dt, t) => trickle.children.forEach((d, i) => { const a = (i % 4) * Math.PI / 2 + 0.4, k = (t * 0.9 + Math.floor(i / 4) / 2) % 1; d.position.set(Math.cos(a) * (0.16 + k * 0.05), 1.09 - k * 0.37, Math.sin(a) * (0.16 + k * 0.05)); }));
  R.add('ga_birdbath', 'birdbath', bbath, { splash: A.once('Splash the water', (o, eng) => { if (!eng) return; bRip.visible = true; bRip.scale.setScalar(0.4); eng.tween(bRip.scale, { x: 3.2, y: 3.2, z: 3.2 }, 800, () => { bRip.visible = false; }); }, { s: 'splash' }) }, { say: 'the birdbath' });
  const gn = K.G(r, 2.7, 0, -1.3, -0.4); const skin = K.m('#f5cba7', { r: 0.6 });
  K.C(gn, 0.09, 0.12, 0.2, K.m('#2e86de', { r: 0.5 }), 0, 0, 0); K.B(gn, 0.2, 0.025, 0.2, K.m('#5d4037', { r: 0.6 }), 0, 0.12, 0);
  K.S(gn, 0.07, skin, 0, 0.27, 0); K.C(gn, 0.0, 0.07, 0.14, K.m('#f5f6fa', { r: 0.9 }), 0, 0.13, 0.04, 12); K.S(gn, 0.018, K.m('#f1948a', { r: 0.5 }), 0, 0.27, 0.07);
  K.C(gn, 0, 0.075, 0.24, K.m('#e74c3c', { r: 0.5 }), 0, 0.3, 0, 14); K.S(gn, 0.008, blackG, -0.025, 0.29, 0.062); K.S(gn, 0.008, blackG, 0.025, 0.29, 0.062);
  K.merge(gn, [], { vc: true });
  R.add('ga_gnome', 'garden-gnome', gn, { hi: A.once('Say hi to the gnome', (o, eng) => { if (eng) wiggle(eng, gn, 'z', 0.15, 4, 110); }, { s: 'pop' }) }, { say: 'the garden gnome' });
  const stones = K.G(r); const stM2 = K.m('#d3cdc1', { map: K.tex.noise('#d3cdc1', [1, 1], 0.07), r: 0.85 });
  [[-0.05, 2.45, 0.3], [-0.15, 1.85, 1.4], [-0.2, 1.25, 2.2], [-0.12, 0.65, 0.8], [0.0, 0.05, 2.9], [0.12, -0.55, 1.7], [0.15, -1.15, 0.4], [0.05, -1.75, 2.5]].forEach(([sx, sz, ry], i) => { const st = K.C(stones, 0.27, 0.28, 0.035, stM2, sx, 0, sz, 7); st.rotation.y = ry; st.scale.set(1.15 - (i % 3) * 0.08, 1, 0.82 + (i % 2) * 0.1); });
  K.P(stones, 1.1, 4.8, K.m('#ffffff', { map: gravelTex(1, 4.4), r: 0.9 }), -0.05, 0.004, 0.35, 0, -Math.PI / 2);
  K.merge(stones); stones.children.forEach(c => R.floors.push(c));
  R.add('ga_stones', 'stepping-stones', stones, {}, { say: 'the stepping stones', labelY: 0.25 });
  R.add('ga_bed', 'flower-bed', bed, {}, { say: 'the flower bed' });
  // scarecrow by the vegetable patch
  const scw = K.G(r, -1.9, 0, -4.3, 0.3); const pole = K.m('#8b5a2b', { r: 0.8 }), straw = K.m('#e1b12c', { r: 1 });
  K.C(scw, 0.03, 0.03, 1.75, pole, 0, 0, 0); const arm = K.C(scw, 0.025, 0.025, 1.0, pole, 0, 0, 0); arm.rotation.z = Math.PI / 2; arm.position.set(0, 1.3, 0);
  K.RB(scw, 0.42, 0.5, 0.2, 0.05, K.m('#ffffff', { map: K.tex.stripes('#c0392b', '#7b241c', [3, 3]), r: 0.9 }), 0, 0.92, 0);
  for (const s of [-1, 1]) { const sv = K.C(scw, 0.055, 0.065, 0.3, K.m('#c0392b', { r: 0.9 }), 0, 0, 0); sv.rotation.z = Math.PI / 2; sv.position.set(s * 0.33, 1.3, 0); K.C(scw, 0.0, 0.05, 0.1, straw, s * 0.52, 1.25, 0, 8); K.C(scw, 0.07, 0.05, 0.08, straw, 0, 0.84, 0, 8); }
  K.S(scw, 0.12, K.m('#d4b483', { r: 1 }), 0, 1.6, 0); K.C(scw, 0.24, 0.24, 0.02, straw, 0, 1.69, 0, 16); K.C(scw, 0.09, 0.11, 0.12, straw, 0, 1.7, 0, 16);
  K.S(scw, 0.015, blackG, -0.04, 1.63, 0.11); K.S(scw, 0.015, blackG, 0.04, 1.63, 0.11);
  K.merge(scw, [], { vc: true });
  R.add('ga_scarecrow', 'scarecrow', scw, { wave: A.once('Wave at the scarecrow', (o, eng) => { if (eng) wiggle(eng, scw, 'z', 0.08, 6, 160); }, { s: 'whoosh' }) }, { say: 'the scarecrow' });
  // compost bin, shed, lawn chair
  const cb = K.G(r, 5.7, 0, -3.9, -0.3); const cbM = K.m('#3b3f44', { r: 0.55 });
  K.B(cb, 0.7, 0.8, 0.7, cbM, 0, 0, 0); for (let i = 0; i < 3; i++) K.B(cb, 0.5, 0.025, 0.01, K.m('#2a2d31', { r: 0.6 }), 0, 0.3 + i * 0.12, 0.351);
  K.B(cb, 0.6, 0.01, 0.6, K.m('#4a3426', { r: 1 }), 0, 0.8, 0);
  K.merge(cb, [], { vc: true });
  const cbLid = K.G(cb, 0, 0.8, -0.36); K.RB(cbLid, 0.76, 0.05, 0.74, 0.02, cbM, 0, 0, 0.37); K.B(cbLid, 0.16, 0.03, 0.04, K.m('#2a2d31', { r: 0.6 }), 0, 0.05, 0.68);
  R.add('ga_compost', 'compost-bin', cb, { open: A.hinge(cbLid, 'x', -1.5, { s: 'click', sc: 'doorClose', labels: ['Open the compost bin', 'Close the compost bin'] }) }, { say: 'the compost bin' });
  const shd = K.G(r, -5.4, 0, 3.0); const shW = K.m('#ffffff', { map: K.tex.stripes('#3d4044', '#35383c', [6, 1]), r: 0.75, side: true }), shTrim = blackM;
  K.B(shd, 0.05, 2.0, 1.6, shW, -0.875, 0, 0); K.B(shd, 1.8, 2.0, 0.05, shW, 0, 0, -0.775); K.B(shd, 1.8, 2.0, 0.05, shW, 0, 0, 0.775);
  K.B(shd, 0.05, 2.0, 0.35, shW, 0.875, 0, -0.625); K.B(shd, 0.05, 2.0, 0.35, shW, 0.875, 0, 0.625); K.B(shd, 0.05, 0.2, 0.9, shW, 0.875, 1.8, 0);
  K.B(shd, 1.75, 0.02, 1.5, K.m('#5d4a3a', { r: 0.9 }), 0, 0, 0);
  for (const s of [-1, 1]) K.B(shd, 0.06, 2.0, 0.06, shTrim, 0.9, 0, s * 0.8);
  K.B(shd, 0.5, 0.35, 0.3, K.m('#6b4f3a', { r: 1 }), -0.55, 0.02, -0.45); K.B(shd, 0.45, 0.3, 0.3, K.m('#6b4f3a', { r: 1 }), -0.55, 0.02, 0.1);
  const rf = K.C(shd, 0.98, 0.98, 2.1, K.m('#2b2c30', { r: 0.6, mt: 0.3 }), 0, 0, 0, 3); rf.rotation.set(-Math.PI / 2, 0, Math.PI / 2); rf.scale.set(1.08, 1, 0.55); rf.position.set(0, 2.27, 0);
  K.merge(shd);
  const shDoor = K.G(shd, 0.9, 0, -0.45); K.B(shDoor, 0.04, 1.8, 0.9, walnut, 0, 0, 0.45); K.B(shDoor, 0.045, 0.04, 0.85, blackM, 0, 0.9, 0.45); K.S(shDoor, 0.025, steelG, 0.04, 0.95, 0.8);
  K.merge(shDoor, [], { vc: true });
  R.add('ga_shed', 'shed', shd, { open: A.hinge(shDoor, 'y', 1.4, { labels: ['Open the shed', 'Close the shed'] }) }, { say: 'the shed' });
  const lc = K.G(r, 7.55, 0.04, 2.55, Math.PI); const fab = K.m('#ffffff', { map: K.tex.stripes('#efe9dd', '#d6ccb9', [2, 1]), r: 0.85 }), alu = K.m('#a77b52', { r: 0.6 });
  K.B(lc, 0.55, 0.03, 0.5, fab, 0, 0.38, 0); const lcb = K.B(lc, 0.55, 0.6, 0.03, fab, 0, 0, 0); lcb.position.set(0, 0.7, -0.28); lcb.rotation.x = -0.25;
  for (const [lx, lz] of [[-0.27, -0.24], [0.27, -0.24], [-0.27, 0.24], [0.27, 0.24]]) K.C(lc, 0.012, 0.012, 0.38, alu, lx, 0, lz);
  for (const s of [-1, 1]) K.B(lc, 0.04, 0.03, 0.5, alu, s * 0.3, 0.6, 0);
  K.merge(lc, [], { vc: true });
  R.add('ga_lawnchair', 'lawn-chair', lc, { sit: A.once('Sit in the lawn chair', (o, eng) => { if (eng) sitAt(eng, 7.55, 2.55, 1.05, V3(9.5, 0.4, -1.8)); }, { s: 'whoosh' }) }, { say: 'the lawn chair' });
  // pruning shears on the bench
  const shr = K.G(bench, 0.45, 0.48, 0.05, 0.3);
  const bl1 = K.B(shr, 0.14, 0.008, 0.018, steelG, 0, 0, 0); bl1.position.set(0.09, 0.004, 0.006); bl1.rotation.y = 0.12;
  const bl2 = K.B(shr, 0.14, 0.008, 0.018, steelG, 0, 0, 0); bl2.position.set(0.09, 0.012, -0.006); bl2.rotation.y = -0.12;
  const sh1 = K.B(shr, 0.15, 0.016, 0.026, K.m('#d63031', { r: 0.5 }), 0, 0, 0); sh1.position.set(-0.07, 0.008, 0.022); sh1.rotation.y = -0.25;
  const sh2 = K.B(shr, 0.15, 0.016, 0.026, K.m('#d63031', { r: 0.5 }), 0, 0, 0); sh2.position.set(-0.07, 0.008, -0.022); sh2.rotation.y = 0.25;
  K.merge(shr, [], { vc: true });
  R.add('ga_shears', 'pruning-shears', shr, {}, { say: 'the pruning shears' });
  // puddle and rocks
  const pd = K.G(r, 1.0, 0, 2.3); const pdW = K.C(pd, 0.38, 0.38, 0.006, K.m('#7fa7c9', { o: 0.75, r: 0.05, mt: 0.2 }), 0, 0.002, 0, 20); pdW.scale.z = 0.7;
  const pdR = K.T(pd, 0.1, 0.006, K.m('#e8f6ff', { o: 0.7, r: 0.1 }), 0, 0.012, 0, Math.PI * 2, Math.PI / 2, 0); pdR.visible = false;
  R.add('ga_puddle', 'puddle', pd, { jump: A.once('Jump in the puddle', (o, eng) => { if (!eng) return; pdR.visible = true; pdR.scale.setScalar(0.4); eng.tween(pdR.scale, { x: 3.2, y: 3.2, z: 2.4 }, 800, () => { pdR.visible = false; }); }, { s: 'splash' }) }, { say: 'the puddle' });
  const rocks = K.G(r, 5.6, 0, 0.2); const rkM = K.m('#8e8a83', { r: 0.95 });
  K.S(rocks, 0.22, rkM, 0, 0.1, 0, 1.3, 0.75, 1, 6); K.S(rocks, 0.15, K.m('#a19d95', { r: 0.95 }), 0.3, 0.07, 0.25, 1, 0.7, 1.2, 6); K.S(rocks, 0.11, rkM, -0.25, 0.05, 0.3, 1.2, 0.8, 1, 6);
  K.merge(rocks, [], { vc: true });
  R.add('ga_rock', 'rock', rocks, {}, { say: 'the rocks' });
  // little garden animals: squirrel, bee, ladybug, snail
  const sq = K.G(r, -3.05, 0, -2.15, 2.455); sq.scale.setScalar(1.3); const fur = K.m('#9c6b43', { r: 0.9 }), furL = K.m('#b9895e', { r: 0.95 });
  K.S(sq, 0.07, fur, 0, 0.08, 0, 1.4, 1, 0.9); K.S(sq, 0.045, fur, 0.1, 0.13, 0); K.C(sq, 0, 0.014, 0.035, fur, 0.1, 0.165, 0.02, 6); K.C(sq, 0, 0.014, 0.035, fur, 0.1, 0.165, -0.02, 6);
  K.S(sq, 0.008, blackG, 0.135, 0.14, 0.022); K.S(sq, 0.008, blackG, 0.135, 0.14, -0.022);
  for (const [tx, ty, tr] of [[-0.1, 0.12, 0.05], [-0.14, 0.2, 0.055], [-0.13, 0.28, 0.05], [-0.09, 0.33, 0.04]]) K.S(sq, tr, furL, tx, ty, 0);
  K.merge(sq, [], { vc: true });
  const sqH = sq.position.clone();
  R.add('ga_squirrel', 'squirrel', sq, { climb: A.once('Watch the squirrel climb', (o, eng) => { if (!eng) return; eng.tween(sq.rotation, { z: 1.3 }, 250); eng.tween(sq.position, { x: -3.33, y: 1.7, z: -2.4 }, 900, () => setTimeout(() => { eng.tween(sq.position, { x: sqH.x, y: 0, z: sqH.z }, 900, () => eng.tween(sq.rotation, { z: 0 }, 250)); }, 1800)); }, { s: 'squeak' }) }, { say: 'the squirrel' });
  const bee = K.G(r, 3.6, 0.85, 0); bee.scale.setScalar(1.6);
  K.S(bee, 0.03, K.m('#f6c90e', { r: 0.6 }), 0, 0, 0, 1.4, 1, 1); for (const bx of [-0.012, 0.012]) K.T(bee, 0.03, 0.007, blackG, bx, 0, 0, Math.PI * 2, 0, Math.PI / 2); K.S(bee, 0.02, blackG, 0.045, 0.005, 0);
  K.merge(bee, [], { vc: true });
  const beeW = K.m('#ffffff', { o: 0.6, side: true, r: 0.2 }); const bw1 = K.P(bee, 0.04, 0.03, beeW, 0, 0.032, 0.018, 0, -Math.PI / 2), bw2 = K.P(bee, 0.04, 0.03, beeW, 0, 0.032, -0.018, 0, -Math.PI / 2);
  R.add('ga_bee', 'bee', bee, { buzz: A.once('Listen to the bee', () => {}, { s: 'buzz' }) }, { say: 'the bee' });
  R.tick((dt, t) => { const a = t * 0.9; bee.position.set(3.6 + Math.sin(a) * 0.55, 0.85 + Math.sin(t * 3) * 0.08, Math.sin(a * 0.5) * 1.3); bee.rotation.y = Math.atan2(-Math.cos(a * 0.5) * 0.65, Math.cos(a) * 0.55) ; bw1.rotation.x = -Math.PI / 2 + Math.sin(t * 60) * 0.6; bw2.rotation.x = -Math.PI / 2 - Math.sin(t * 60) * 0.6; });
  const lb = K.G(r, 2.98, 0.15, 0); lb.scale.setScalar(1.6);
  K.S(lb, 0.03, K.m('#e30b0b', { r: 0.35 }), 0, 0.012, 0, 1.2, 0.6, 1); K.S(lb, 0.014, blackG, 0.035, 0.008, 0);
  for (const [dx, dz] of [[-0.012, 0.012], [-0.012, -0.012], [0.012, 0.014], [0.012, -0.014]]) K.S(lb, 0.006, blackG, dx, 0.028, dz, 1, 0.5, 1, 8);
  K.merge(lb, [], { vc: true });
  R.add('ga_ladybug', 'ladybug', lb, {}, { say: 'the ladybug' });
  R.tick((dt, t) => { const k = t * 0.12; lb.position.z = Math.sin(k) * 1.1; lb.rotation.y = Math.cos(k) >= 0 ? -Math.PI / 2 : Math.PI / 2; });
  const sn = K.G(r, -2.0, 0.006, 4.25); sn.scale.setScalar(1.7); const snB = K.m('#a3b18a', { r: 0.7 });
  K.S(sn, 0.02, snB, 0.01, 0.01, 0, 3, 0.6, 1); K.S(sn, 0.03, K.m('#a0522d', { r: 0.5 }), -0.01, 0.042, 0, 1, 1, 0.75); K.T(sn, 0.016, 0.006, K.m('#7a3e1d', { r: 0.5 }), -0.01, 0.042, 0.022);
  for (const ez of [-0.008, 0.008]) { const st2 = K.C(sn, 0.0025, 0.0025, 0.03, snB, 0, 0, 0); st2.position.set(0.062, 0.03, ez); st2.rotation.z = -0.4; }
  K.merge(sn, [], { vc: true });
  R.add('ga_snail', 'snail', sn, {}, { say: 'the snail' });
  R.tick((dt, t) => { sn.position.x = -2.0 + Math.sin(t * 0.04) * 0.35; sn.rotation.y = Math.cos(t * 0.04) >= 0 ? 0 : Math.PI; });
  R.entryDoor = 'ga_door';
  R.ambient = ['birds', 'wind'];
}

// ================================================================ SUPERMARKET
// A neighborhood supermarket: produce on the left, three aisles in the middle, bakery, dairy and deli
// at the back, a chest freezer on the right, checkouts next to the automatic doors.
// Packages carry pictures, not words, so the picture of a product never gives its name away.
// A store holds far more small things than a room of the house, so its kit spends fewer triangles
// on each: sharp boxes for small packages, lighter spheres and cylinders, one-step rounded corners.
function liteKit(K0) {
  const { THREE } = K0;
  return { ...K0,
    B: (p, w, h, d, ...a) => (Math.max(w, h, d) < 0.45 ? K0.Bs : K0.B)(p, w, h, d, ...a),
    S: (p, r, mat, x, y, z, sx, sy, sz, seg) => K0.S(p, r, mat, x, y, z, sx, sy, sz, Math.min(seg ?? 16, r < 0.025 ? 6 : r < 0.06 ? 8 : r < 0.12 ? 10 : 14)),
    C: (p, rt, rb, h, mat, x, y, z, seg, open) => K0.C(p, rt, rb, h, mat, x, y, z, Math.min(seg ?? 20, Math.max(rt, rb) < 0.08 ? 10 : 16), open),
    T: (p, Rr, r, mat, x, y, z, arc = Math.PI * 2, rx, ry) => {
      const me = K0.T(p, Rr, r, mat, x, y, z, arc, rx, ry);
      if (Rr < 0.2) { me.geometry.dispose(); me.geometry = new THREE.TorusGeometry(Rr, r, 6, arc < Math.PI * 1.2 ? 8 : 14, arc); }
      return me;
    },
    RB: (p, w, h, d, r, mat, x, y, z) => {
      const me = K0.RB(p, w, h, d, r, mat, x, y, z);
      if (!K0.low && THREE.RoundedBoxGeometry) { me.geometry.dispose(); me.geometry = new THREE.RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2, h / 2, d / 2)); }
      return me;
    } };
}
function supermarket(K0, R) {
  const K = liteKit(K0);
  const { THREE } = K, V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  R.lights('day', [2, 9, 5]);
  R.cfg.p = 'sm';
  const r = R.root, W = 15, D = 14, H = 4.2;
  R.shell({ w: W, d: D, h: H, floor: K.m('#ffffff', { map: K.tex.tiles('#eceae4', '#cfccc4', 2, [1, 1]), r: 0.3 }),
    wall: K.m('#f3f2ed', { r: 0.9 }), ceil: K.m('#e9ebec', { r: 0.95 }), base: '#5f8f5a',
    openings: [{ side: 'front', a: -1.15, b: 1.15, lo: 0, hi: 2.5 }, { side: 'front', a: -6.4, b: -2.8, lo: 0.45, hi: 2.45 }] });
  R.start = { pos: [0, 1.6, 5.2], from: [0, 1.6, 8.6], yaw: 0 };
  R.ambient = ['hum'];

  // ---------- small tools
  const deco = K.G(r);      // static pieces, merged at the end
  const crates = K.G(r);    // wooden crates and tables of the produce section
  const filler = K.G(r);    // the rest of the stock on the shelves
  // bring every mesh of a group (and of its sub-groups) up to the group itself, so it can be merged
  const flatten = grp => {
    grp.updateMatrixWorld(true);
    const list = [];
    const walk = n => { for (const c of n.children) { if (c.userData.keep || c.userData.isObj) continue; if (c.isMesh) { if (c.parent !== grp) list.push(c); } else if (!c.isLight) walk(c); } };
    walk(grp);
    for (const me of list) grp.attach(me);
    for (const c of [...grp.children]) if (!c.isMesh && !c.isLight && !c.userData.keep && !c.userData.isObj) grp.remove(c);
    return grp;
  };
  const done = g => K.merge(flatten(g), [], { vc: true, rm: !!K.rmMerge });
  const M = (c, o) => K.m(c, { r: 0.55, ...(o || {}) });
  const font = (s, w = 800) => `${w} ${s}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
  const circ = (g, x, y, rr, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill(); };
  const ell = (g, x, y, rx, ry, c, rot = 0) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); g.fill(); };
  const rect = (g, x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  // package art: a coloured pack with a simple picture
  const art = (key, bg, draw, o = {}) => K.m('#ffffff', { map: K.canvasTex('sm-' + key, o.w || 96, o.h || 128, (g, w, h) => { rect(g, 0, 0, w, h, bg); draw(g, w, h); }), r: o.r ?? 0.55 });
  // signs: one or more lines of text
  const sign = (key, w, h, bg, fg, lines, extra) => K.m('#ffffff', { map: K.canvasTex('sms-' + key, w, h, (g, W2, H2) => {
    rect(g, 0, 0, W2, H2, bg);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [t, size, y, wt] of lines) { g.font = font(size, wt); g.fillText(t, W2 / 2, y); }
    extra && extra(g, W2, H2);
  }), r: 0.6 });
  const wireM = K.m('#9aa0a6', { mt: 0.6, r: 0.4 });
  const hang = (p, x, y, z, w, h, mat, ry = 0) => {
    const g = K.G(p, x, y, z, ry); K.B(g, w, h, 0.035, mat, 0, 0, 0);
    for (const s of [-1, 1]) K.C(g, 0.004, 0.004, H - y - h, wireM, s * w * 0.4, h, 0, 6);
    return g;
  };
  const chromeM = K.m('#c8ccd0', { mt: 0.85, r: 0.25 });

  // ---------- the building: lights, wall band, doors, window, outside
  for (const x of [-4.6, 0, 4.6]) for (let z = -6; z <= 6; z += 1.5) K.B(deco, 1.2, 0.05, 0.16, K.m('#ffffff', { basic: true }), x, H - 0.07, z);
  const bandM = K.m('#5f8f5a', { r: 0.7 });
  K.B(deco, W, 0.16, 0.02, bandM, 0, 2.55, -D / 2 + 0.01); K.B(deco, 0.02, 0.16, D, bandM, -W / 2 + 0.01, 2.55, 0); K.B(deco, 0.02, 0.16, D, bandM, W / 2 - 0.01, 2.55, 0);
  R.ceilingLight(-1.5, -1.2, { tube: true, i: 10, dist: 16, color: '#f3f7ff' });
  R.startStates = { sm_light: { on: true } };
  // automatic sliding doors
  const doors = K.G(r, 0, 0, D / 2 - 0.1);
  const glassM = K.m('#d6ecfb', { o: 0.16, r: 0.05 }), frameM = K.m('#8d969e', { mt: 0.6, r: 0.35 });
  const leaf = x => {
    const lf = K.G(doors, x, 0, 0);
    K.B(lf, 1.1, 0.06, 0.05, frameM, 0, 0, 0); K.B(lf, 1.1, 0.06, 0.05, frameM, 0, 2.38, 0);
    K.B(lf, 0.05, 2.44, 0.05, frameM, -0.53, 0, 0); K.B(lf, 0.05, 2.44, 0.05, frameM, 0.53, 0, 0);
    K.B(lf, 1.0, 0.04, 0.052, K.m('#e6c84a', { r: 0.5 }), 0, 1.05, 0);
    const gl = K.P(lf, 1.02, 2.32, glassM, 0, 1.22, 0); gl.castShadow = false;
    K.merge(lf, [gl]); return lf;
  };
  const dL = leaf(-0.56), dR = leaf(0.56);
  K.B(deco, 2.5, 0.12, 0.18, frameM, 0, 2.5, D / 2 - 0.1);
  R.add('sm_door', 'door', doors, { open: { type: 'toggle', labels: ['Open', 'Close'], apply(v, o, eng, opts) {
    snd(eng, opts, 'whoosh'); tw(eng, dL.position, { x: v ? -1.62 : -0.56 }, 700, opts); tw(eng, dR.position, { x: v ? 1.62 : 0.56 }, 700, opts); } } }, { say: 'the doors' });
  R.entryDoor = 'sm_door';
  const win = R.window({ side: 'front', c: -4.6, w: 3.6, y: 0.45, h: 2.0, view: 'city', noObj: true });
  R.add('sm_window', 'window', win, {}, { say: 'the window', focus: win.children.find(m => m.isMesh && m.material.transparent) });
  const outside = K.G(r);
  K.P(outside, 30, 7, K.m('#ffffff', { map: K.tex.noise('#b7b4ac', [10, 3], 0.05), r: 0.95 }), 0, -0.004, D / 2 + 3.5, 0, -Math.PI / 2);
  K.P(outside, 40, 14, K.m('#ffffff', { basic: true, map: K.tex.sky('#8cc4f2', '#e6f2fb', 'city') }), 0, 5, D / 2 + 7, Math.PI);
  K.B(outside, 5, 0.75, 0.08, sign('front', 512, 80, '#2f7d4f', '#ffffff', [['SUPERMARKET', 54, 42]]), 0, 2.95, D / 2 + 0.18);
  const exitM = sign('exit', 256, 96, '#1f8a43', '#ffffff', [['EXIT', 64, 50]], g => { g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(222, 48); g.lineTo(196, 30); g.lineTo(196, 66); g.fill(); });
  const exitG = K.G(r, 1.9, 2.55, D / 2 - 0.08); K.B(exitG, 0.62, 0.23, 0.05, exitM, 0, 0, 0);
  R.add('sm_exit', 'exit', exitG, {}, { say: 'the exit sign' });
  const logo = K.G(r, -1.4, 2.85, -D / 2 + 0.05);
  K.B(logo, 4.2, 0.78, 0.05, sign('logo', 640, 120, '#ffffff', '#2f7d4f', [['SUPERMARKET', 76, 64]], g => { rect(g, 0, 0, 640, 10, '#e6a23a'); rect(g, 0, 110, 640, 10, '#e6a23a'); }), 0, 0, 0);
  R.add('sm_logo', 'supermarket', logo, {}, { say: 'the supermarket sign' });

  // ---------- carts, baskets and the shopping list
  const cartM = K.m('#ffffff', { map: K.canvasTex('sm-wire', 128, 128, (g, w, h) => { g.strokeStyle = '#c2c7cc'; g.lineWidth = 3; for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * 16, 0); g.lineTo(i * 16, h); g.stroke(); g.beginPath(); g.moveTo(0, i * 16); g.lineTo(w, i * 16); g.stroke(); } }), o: 0.99, side: true, r: 0.35, mt: 0.6 });
  const cartBody = (p, x, z, ry) => {
    const g = K.G(p, x, 0, z, ry);
    K.B(g, 0.55, 0.42, 0.82, cartM, 0, 0.5, 0);
    K.B(g, 0.56, 0.02, 0.84, chromeM, 0, 0.92, 0);
    for (const s of [-1, 1]) { K.B(g, 0.025, 0.5, 0.025, chromeM, s * 0.25, 0.45, 0.4); K.B(g, 0.025, 0.025, 0.9, chromeM, s * 0.22, 0.12, 0); }
    const hb = K.C(g, 0.018, 0.018, 0.56, K.m('#d33b2c', { r: 0.4 }), 0, 0, 0); hb.rotation.z = Math.PI / 2; hb.position.set(0, 1.0, 0.45);
    for (const [wx, wz] of [[-0.22, -0.38], [0.22, -0.38], [-0.22, 0.38], [0.22, 0.38]]) { const w = K.C(g, 0.045, 0.045, 0.03, K.m('#2b2b2b', { r: 0.7 }), 0, 0, 0); w.rotation.z = Math.PI / 2; w.position.set(wx, 0.045, wz); }
    return g;
  };
  for (let i = 0; i < 3; i++) cartBody(deco, -5.8 + i * 0.12, 6.15 - i * 0.28, Math.PI);
  const cart = cartBody(r, -4.6, 5.9, Math.PI);
  done(cart);
  const list = K.G(cart, 0.05, 0.94, 0.2); list.rotation.y = 0.3;
  K.B(list, 0.11, 0.004, 0.15, art('list', '#fffdf3', (g, w, h) => { rect(g, 0, 0, w, 14, '#e2554a'); g.strokeStyle = '#9db3d6'; g.lineWidth = 1.5; for (let i = 0; i < 8; i++) { g.beginPath(); g.moveTo(8, 26 + i * 13); g.lineTo(w - 8, 26 + i * 13); g.stroke(); } g.strokeStyle = '#2b3a67'; g.lineWidth = 2.5; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(12, 22 + i * 13); g.lineTo(30 + ((i * 23) % 40), 22 + i * 13); g.stroke(); } }), 0, 0, 0);
  list.userData.keep = true;
  R.add('sm_list', 'shopping-list', list, {}, { say: 'the shopping list' });
  R.add('sm_cart', 'shopping-cart', cart, { take: A.take(cart, V3(-3.4, 0, 4.4), { labels: ['Take a shopping cart', 'Put the cart back'], s: 'drawer', rot: { x: 0, y: Math.PI * 0.75, z: 0 } }) }, { say: 'the shopping cart' });
  const bk = K.G(r, -1.75, 0, 6.1);
  K.B(bk, 0.5, 0.12, 0.36, K.m('#5c636a', { r: 0.6 }), 0, 0, 0);
  const basketM = K.m('#d8392b', { r: 0.45 }), basketM2 = K.m('#ffffff', { map: K.canvasTex('sm-holes', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#d8392b'); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.fillStyle = 'rgba(0,0,0,0.0)'; g.clearRect(4 + i * 16, 4 + j * 16, 8, 8); } }), o: 0.99, side: true, r: 0.45 });
  const basketOne = (p, y) => { const g = K.G(p, 0, y, 0); K.B(g, 0.44, 0.2, 0.32, basketM2, 0, 0, 0); K.B(g, 0.44, 0.02, 0.32, basketM, 0, 0, 0); K.B(g, 0.45, 0.025, 0.33, basketM, 0, 0.19, 0); return g; };
  for (let i = 0; i < 4; i++) basketOne(bk, 0.12 + i * 0.07);
  const topB = basketOne(bk, 0.12 + 4 * 0.07); topB.userData.keep = true;
  K.T(topB, 0.14, 0.012, K.m('#2b2b2b', { r: 0.6 }), 0, 0.2, 0, Math.PI, 0, Math.PI / 2);
  K.merge(topB);
  done(bk);
  R.add('sm_basket', 'shopping-basket', bk, { take: A.take(topB, V3(0, 1.0, -0.5), { labels: ['Grab a shopping basket', 'Put the basket back'], hide: true }) }, { say: 'the shopping baskets' });

  // ---------- produce: wall display (fruit), island (vegetables), floor bins
  const woodM = K.m('#ffffff', { map: K.tex.wood('#c49a6c', '#ad8556', [1, 1]), r: 0.8 });
  const crate = (x, y, z, ry, w, d, tilt = 0.22, hgt = 0.14) => {
    const cg = K.G(crates, x, y, z, ry), ct = K.G(cg); ct.rotation.x = tilt;
    K.B(ct, w, 0.03, d, woodM, 0, 0, 0);
    K.B(ct, w, hgt, 0.025, woodM, 0, 0, d / 2 - 0.012); K.B(ct, w, hgt, 0.025, woodM, 0, 0, -d / 2 + 0.012);
    K.B(ct, 0.025, hgt, d, woodM, -w / 2 + 0.012, 0, 0); K.B(ct, 0.025, hgt, d, woodM, w / 2 - 0.012, 0, 0);
    const o = K.G(r, x, y, z, ry), t = K.G(o); t.rotation.x = tilt;
    return { o, t, w, d };
  };
  // fill a crate with a heap of one fruit or vegetable; one of them can be picked up
  // things whose review picture shows one of them up close, not the whole display
  const CLOSE = new Set(['sm_bananas', 'sm_grapes', 'sm_yogurt', 'sm_bulbs']);
  const heap = (c, id, word, say, fn, nx, nz, o = {}) => {
    const { t, w, d } = c, layers = o.layers ?? 2;
    for (let L = 0; L < layers; L++) for (let i = 0; i < nx - L; i++) for (let j = 0; j < nz - L; j++) {
      const x = -w / 2 + (w / nx) * (i + 0.5 + L * 0.5) + (K.rnd() - 0.5) * 0.02;
      const z = -d / 2 + (d / nz) * (j + 0.5 + L * 0.5) + (K.rnd() - 0.5) * 0.02;
      if (L === layers - 1 && i === Math.floor((nx - L) / 2) && j === nz - L - 1 && o.take !== false) continue;
      fn(t, x, 0.03 + L * (o.lh || 0.05), z, i + j * 3 + L);
    }
    let pick = null;
    if (o.take !== false) {
      const L = layers - 1, i = Math.floor((nx - L) / 2), j = nz - L - 1;
      pick = K.G(t, -w / 2 + (w / nx) * (i + 0.5 + L * 0.5), 0.03 + L * (o.lh || 0.05), -d / 2 + (d / nz) * (j + 0.5 + L * 0.5));
      pick.userData.keep = true; fn(pick, 0, 0, 0, 1); K.merge(flatten(pick), [], { vc: true });
    }
    done(t);
    const acts = {};
    if (pick) acts.take = A.take(pick, pick.position.clone().add(V3(0, 0.4, d / 2 + 0.3)), { labels: o.labels, hide: true });
    return R.add(id, word, c.o, acts, { say, ...(pick && CLOSE.has(id) ? { whole: pick } : {}), ...(o.extra || {}) });
  };
  const F = {
    apple: (p, x, y, z, k) => { K.S(p, 0.04, M(k % 3 ? '#c62f2b' : '#d94a2f'), x, y + 0.038, z, 1, 0.92, 1, 12); K.C(p, 0.004, 0.004, 0.02, M('#4a3424'), x, y + 0.066, z, 5); },
    orange: (p, x, y, z) => { K.S(p, 0.043, M('#f39a1e', { r: 0.8 }), x, y + 0.042, z, 1, 1, 1, 12); K.S(p, 0.007, M('#5d7a2a'), x, y + 0.084, z, 1, 0.5, 1, 6); },
    banana: (p, x, y, z, k) => { const g = K.G(p, x, y + 0.03, z, k * 0.8); const bm = M('#f5c518', { r: 0.6 }); for (let i = 0; i < 4; i++) K.T(g, 0.085, 0.021, bm, 0, i * 0.01, (i - 1.5) * 0.028, Math.PI * 0.6, Math.PI / 2, 0); K.C(g, 0.012, 0.012, 0.04, M('#6b5a2a'), 0.0, -0.01, 0.0); },
    grapes: (p, x, y, z, k) => { const c = M(k % 2 ? '#5b2a5e' : '#9bbf47', { r: 0.35 }); for (let j = 0; j < 5; j++) for (let i = 0; i < 5 - j; i++) K.S(p, 0.014, c, x + (i - (4 - j) / 2) * 0.024, y + 0.016 + (j % 2) * 0.012, z + (j - 2) * 0.022, 1, 1, 1, 8); K.C(p, 0.003, 0.003, 0.03, M('#5c4a2a'), x, y + 0.01, z - 0.06, 4); },
    strawberry: (p, x, y, z) => { K.B(p, 0.13, 0.05, 0.1, M('#58a64a'), x, y, z); for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { const b = K.C(p, 0.014, 0.003, 0.03, M('#d5222c', { r: 0.4 }), x + (i - 1) * 0.038, y + 0.045, z + (j - 0.5) * 0.04, 8); b.rotation.x = Math.PI; b.position.y += 0.03; K.S(p, 0.012, M('#3f8a3a'), x + (i - 1) * 0.038, y + 0.078, z + (j - 0.5) * 0.04, 1, 0.3, 1, 6); } },
    mango: (p, x, y, z) => { K.S(p, 0.048, M('#f0a632'), x, y + 0.04, z, 1.25, 0.85, 0.95, 12); K.S(p, 0.034, M('#d6542e'), x + 0.025, y + 0.055, z, 1.1, 0.8, 0.9, 10); },
    pear: (p, x, y, z) => { const c = M('#bfc644'); K.S(p, 0.04, c, x, y + 0.04, z, 1, 1, 1, 12); K.S(p, 0.026, c, x, y + 0.09, z, 1, 1.15, 1, 10); K.C(p, 0.003, 0.003, 0.025, M('#4a3424'), x, y + 0.115, z, 4); },
    plum: (p, x, y, z) => { K.S(p, 0.03, M('#5a1d3c', { r: 0.35 }), x, y + 0.03, z, 1, 0.95, 1, 10); },
    avocado: (p, x, y, z, k) => { K.S(p, 0.045, M('#2f4a22', { r: 0.8 }), x, y + 0.035, z, 1.3, 0.8, 0.9, 12); if (k === 4) { K.S(p, 0.042, M('#c9d77a'), x, y + 0.07, z + 0.01, 1.25, 0.25, 0.85, 12); K.S(p, 0.018, M('#6b4423'), x, y + 0.08, z + 0.01, 1, 0.9, 1, 8); } },
    lemon: (p, x, y, z) => { const c = M('#f3d335'); K.S(p, 0.034, c, x, y + 0.032, z, 1.3, 0.95, 0.95, 12); K.S(p, 0.008, c, x + 0.045, y + 0.032, z, 1, 1, 1, 6); },
    lime: (p, x, y, z) => { K.S(p, 0.027, M('#4e9b30'), x, y + 0.026, z, 1.1, 1, 1, 10); },
    papaya: (p, x, y, z, k) => { K.S(p, 0.055, M(k % 2 ? '#e3a53a' : '#c9b24a'), x, y + 0.045, z, 1.8, 0.85, 0.9, 14); },
    tomato: (p, x, y, z) => { K.S(p, 0.034, M('#d4322a', { r: 0.35 }), x, y + 0.03, z, 1, 0.85, 1, 12); K.C(p, 0.012, 0.012, 0.004, M('#3f7a30'), x, y + 0.058, z, 5); },
    cucumber: (p, x, y, z) => { const c = M('#2f6b2a', { r: 0.5 }); const b = K.C(p, 0.022, 0.022, 0.18, c, 0, 0, 0, 10); b.rotation.z = Math.PI / 2; b.position.set(x, y + 0.022, z); K.S(p, 0.022, c, x - 0.09, y + 0.022, z, 1, 1, 1, 8); K.S(p, 0.022, c, x + 0.09, y + 0.022, z, 1, 1, 1, 8); },
    pepper: (p, x, y, z, k) => { const c = M(['#d4262c', '#f2c12e', '#3f8a3a'][k % 3], { r: 0.3 }); for (let i = 0; i < 3; i++) K.S(p, 0.03, c, x + Math.cos(i * 2.1) * 0.016, y + 0.04, z + Math.sin(i * 2.1) * 0.016, 1, 1.25, 1, 10); K.C(p, 0.005, 0.006, 0.025, M('#3f7a30'), x, y + 0.075, z, 5); },
    broccoli: (p, x, y, z) => { K.C(p, 0.014, 0.018, 0.06, M('#8fbf5a'), x, y, z, 6); for (let i = 0; i < 6; i++) K.S(p, 0.028, M('#2f6b2a', { r: 0.9 }), x + Math.cos(i) * 0.03 * (i ? 1 : 0), y + 0.075 + (i ? 0 : 0.012), z + Math.sin(i) * 0.03 * (i ? 1 : 0), 1, 0.8, 1, 8); },
    lettuce: (p, x, y, z) => { K.S(p, 0.07, M('#a6d46f', { r: 0.8 }), x, y + 0.06, z, 1, 0.85, 1, 12); for (let i = 0; i < 4; i++) { const l = K.S(p, 0.06, M('#7fbe4c', { r: 0.8 }), x + Math.cos(i * 1.57) * 0.035, y + 0.05, z + Math.sin(i * 1.57) * 0.035, 1, 0.75, 0.35, 10); l.rotation.y = -i * 1.57; } },
    spinach: (p, x, y, z, k) => { const g = K.G(p, x, y, z, k * 0.5); const lm = M('#2d5a24', { r: 0.8 }); for (let i = 0; i < 6; i++) { const l = K.S(g, 0.035, lm, (i - 2.5) * 0.014, 0.02, 0.05, 0.55, 0.15, 1.3, 8); l.rotation.y = (i - 2.5) * 0.18; } K.C(g, 0.012, 0.012, 0.012, M('#c9b48a'), 0, 0.01, -0.02, 6); for (let i = 0; i < 5; i++) { const s = K.C(g, 0.003, 0.003, 0.08, M('#7ea85a'), 0, 0, 0, 4); s.rotation.x = Math.PI / 2; s.position.set((i - 2) * 0.008, 0.012, -0.03); } },
    carrot: (p, x, y, z, k) => { const g = K.G(p, x, y + 0.016, z, (k % 3 - 1) * 0.2); const b = K.C(g, 0.017, 0.004, 0.17, M('#ec7a22'), 0, 0, 0, 8); b.rotation.z = Math.PI / 2; b.position.set(0, 0, 0); for (let i = 0; i < 3; i++) { const t2 = K.C(g, 0.0, 0.006, 0.07, M('#4f9a3a'), 0, 0, 0, 4); t2.rotation.z = Math.PI / 2 + (i - 1) * 0.35; t2.position.set(-0.115, 0.008, (i - 1) * 0.008); } },
    potato: (p, x, y, z, k) => { K.S(p, 0.04, M(k % 2 ? '#b9874f' : '#a87a45', { r: 0.95 }), x, y + 0.03, z, 1.3, 0.78, 1, 9); },
    onion: (p, x, y, z) => { const c = M('#c4883a', { r: 0.6 }); K.S(p, 0.038, c, x, y + 0.036, z, 1, 0.95, 1, 10); K.C(p, 0.0, 0.01, 0.03, c, x, y + 0.065, z, 5); },
    garlic: (p, x, y, z) => { const c = M('#efe8dc', { r: 0.7 }); K.S(p, 0.026, c, x, y + 0.022, z, 1, 0.85, 1, 10); K.C(p, 0.0, 0.008, 0.022, c, x, y + 0.04, z, 5); },
    corn: (p, x, y, z, k) => { const g = K.G(p, x, y + 0.025, z, (k % 3 - 1) * 0.15); const b = K.C(g, 0.025, 0.02, 0.17, M('#f2cf3b', { r: 0.6 }), 0, 0, 0, 10); b.rotation.z = Math.PI / 2; for (const s of [-1, 1]) { const h2 = K.B(g, 0.17, 0.004, 0.035, M('#8db35a'), 0.012, 0.004, s * 0.018); h2.rotation.x = s * 0.6; } },
    ginger: (p, x, y, z) => { const c = M('#c9a26b', { r: 0.9 }); K.S(p, 0.022, c, x, y + 0.018, z, 1.8, 0.8, 1, 8); K.S(p, 0.016, c, x + 0.03, y + 0.022, z + 0.02, 1.5, 0.8, 1, 8); K.S(p, 0.014, c, x - 0.028, y + 0.02, z - 0.015, 1.4, 0.8, 1, 8); },
    watermelon: (p, x, y, z, k) => { const m2 = K.m('#ffffff', { map: K.tex.stripes('#2f6b2a', '#4f8f3a', [3, 1]), r: 0.5 }); const s = K.S(p, 0.15, m2, x, y + 0.13, z, 1.3, 0.85, 0.95, 16); s.rotation.y = k; },
    melon: (p, x, y, z) => { K.S(p, 0.1, M('#d2c472', { r: 0.9 }), x, y + 0.095, z, 1.1, 0.95, 1, 14); },
    cabbage: (p, x, y, z) => { K.S(p, 0.095, M('#b4d688', { r: 0.8 }), x, y + 0.09, z, 1, 0.92, 1, 12); for (let i = 0; i < 3; i++) { const l = K.S(p, 0.09, M('#93c16a', { r: 0.8 }), x + Math.cos(i * 2.1) * 0.03, y + 0.08, z + Math.sin(i * 2.1) * 0.03, 1, 0.8, 0.4, 10); l.rotation.y = -i * 2.1; } },
    pineapple: (p, x, y, z) => { const pm = K.m('#ffffff', { map: K.canvasTex('sm-pine', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#c9922f'); g.strokeStyle = '#7a5418'; g.lineWidth = 2; for (let i = -8; i < 16; i++) { g.beginPath(); g.moveTo(i * 8, 0); g.lineTo(i * 8 + 64, 64); g.stroke(); g.beginPath(); g.moveTo(i * 8 + 64, 0); g.lineTo(i * 8, 64); g.stroke(); } }, [2, 2]), r: 0.8 }); K.S(p, 0.07, pm, x, y + 0.1, z, 1, 1.45, 1, 12); for (let i = 0; i < 8; i++) { const l = K.C(p, 0.0, 0.012, 0.13, M('#4f8a3a'), 0, 0, 0, 4); l.position.set(x + Math.cos(i * 0.8) * 0.012, y + 0.2, z + Math.sin(i * 0.8) * 0.012); l.rotation.set(Math.sin(i * 0.8) * 0.45, 0, -Math.cos(i * 0.8) * 0.45); } },
    coconut: (p, x, y, z) => { K.S(p, 0.07, K.m('#ffffff', { map: K.tex.noise('#6b4423', [2, 2], 0.18), r: 0.95 }), x, y + 0.065, z, 1, 0.95, 1, 12); },
  };
  // wall display: two tiers of crates along the left wall
  K.B(crates, 0.55, 0.7, 6.0, woodM, -6.47, 0, -1.4); K.B(crates, 0.6, 1.0, 6.0, woodM, -7.1, 0, -1.4);
  const wall = [['sm_bananas', 'banana', 'the bananas', 'banana', 3, 2, ['Pick a bunch of bananas', 'Put the bananas back']],
    ['sm_apples', 'apple', 'the apples', 'apple', 5, 4, ['Pick an apple', 'Put the apple back']],
    ['sm_oranges', 'orange', 'the oranges', 'orange', 5, 4, ['Pick an orange', 'Put the orange back']],
    ['sm_grapes', 'grapes', 'the grapes', 'grapes', 3, 2, ['Pick a bunch of grapes', 'Put the grapes back']],
    ['sm_strawberry', 'strawberry', 'the strawberries', 'strawberry', 3, 2, ['Take a box of strawberries', 'Put the strawberries back']],
    ['sm_mango', 'mango', 'the mangoes', 'mango', 4, 3, ['Pick a mango', 'Put the mango back']]];
  const wall2 = [['sm_pear', 'pear', 'the pears', 'pear', 5, 4, ['Pick a pear', 'Put the pear back']],
    ['sm_plum', 'plum', 'the plums', 'plum', 6, 5, ['Pick a plum', 'Put the plum back']],
    ['sm_avocado', 'avocado', 'the avocados', 'avocado', 4, 3, ['Pick an avocado', 'Put the avocado back']],
    ['sm_lemon', 'lemon', 'the lemons', 'lemon', 5, 4, ['Pick a lemon', 'Put the lemon back']],
    ['sm_lime', 'lime', 'the limes', 'lime', 6, 5, ['Pick a lime', 'Put the lime back']],
    ['sm_papaya', 'papaya', 'the papayas', 'papaya', 3, 3, ['Pick a papaya', 'Put the papaya back']]];
  wall.forEach(([id, w, say, f, nx, nz, labels], i) => heap(crate(-6.47, 0.7, -3.95 + i * 0.95, Math.PI / 2, 0.9, 0.5), id, w, say, F[f], nx, nz, { labels }));
  wall2.forEach(([id, w, say, f, nx, nz, labels], i) => heap(crate(-7.1, 1.0, -3.95 + i * 0.95, Math.PI / 2, 0.9, 0.5, 0.3), id, w, say, F[f], nx, nz, { labels }));
  // island of vegetables, two sloping sides
  K.B(crates, 0.9, 0.68, 3.9, K.m('#4f7a3f', { r: 0.8 }), -4.75, 0, -1.05);
  const isl = [['sm_tomato', 'tomato', 'the tomatoes', 'tomato', 6, 5], ['sm_cucumber', 'cucumber', 'the cucumbers', 'cucumber', 2, 5], ['sm_pepper', 'bell-pepper', 'the bell peppers', 'pepper', 5, 4],
    ['sm_broccoli', 'broccoli', 'the broccoli', 'broccoli', 4, 3], ['sm_lettuce', 'lettuce', 'the lettuce', 'lettuce', 3, 2], ['sm_spinach', 'spinach', 'the spinach', 'spinach', 4, 2]];
  const isl2 = [['sm_carrot', 'carrot', 'the carrots', 'carrot', 2, 6], ['sm_potato', 'potato', 'the potatoes', 'potato', 5, 4], ['sm_onion', 'onion', 'the onions', 'onion', 5, 4],
    ['sm_garlic', 'garlic', 'the garlic', 'garlic', 7, 5], ['sm_corn', 'corn', 'the corn', 'corn', 2, 5], ['sm_ginger', 'ginger', 'the ginger', 'ginger', 4, 4]];
  const pickLab = say => { const n = say.replace(/^the /, ''); return [`Pick some ${n}`, `Put the ${n} back`]; };
  isl.forEach(([id, w, say, f, nx, nz], i) => heap(crate(-4.52, 0.68, -2.68 + i * 0.65, Math.PI / 2, 0.62, 0.44, 0.32), id, w, say, F[f], nx, nz, { labels: pickLab(say) }));
  isl2.forEach(([id, w, say, f, nx, nz], i) => heap(crate(-4.98, 0.68, -2.68 + i * 0.65, -Math.PI / 2, 0.62, 0.44, 0.32), id, w, say, F[f], nx, nz, { labels: pickLab(say) }));
  // floor bins for the big ones
  const bins = [['sm_watermelon', 'watermelon', 'the watermelons', 'watermelon', 2, 2, -6.55, 2.4, ['Pick a watermelon', 'Put the watermelon back']],
    ['sm_melon', 'melon', 'the melons', 'melon', 3, 3, -5.55, 2.4, ['Pick a melon', 'Put the melon back']],
    ['sm_pineapple', 'pineapple', 'the pineapples', 'pineapple', 3, 2, -4.55, 2.4, ['Pick a pineapple', 'Put the pineapple back']],
    ['sm_coconut', 'coconut', 'the coconuts', 'coconut', 4, 4, -6.55, 3.45, ['Pick a coconut', 'Put the coconut back']],
    ['sm_cabbage', 'cabbage', 'the cabbages', 'cabbage', 3, 3, -5.55, 3.45, ['Pick a cabbage', 'Put the cabbage back']]];
  for (const [id, w, say, f, nx, nz, x, z, labels] of bins) { K.B(crates, 0.86, 0.5, 0.86, woodM, x, 0, z); heap(crate(x, 0.5, z, 0, 0.86, 0.86, 0, 0.2), id, w, say, F[f], nx, nz, { labels, layers: f === 'watermelon' ? 1 : 2, lh: f === 'pineapple' ? 0.02 : 0.12 }); }
  // little chalkboard prices
  const chalkM = art('chalk', '#2c2f2e', (g, w, h) => { g.fillStyle = '#f5f1e6'; g.textAlign = 'center'; g.font = font(26); g.fillText('$1.99', w / 2, 52); g.font = font(16, 600); g.fillText('per lb', w / 2, 82); }, { w: 96, h: 112 });
  for (let i = 0; i < 6; i++) { const t2 = K.B(deco, 0.003, 0.09, 0.08, chalkM, -6.19, 0.62, -3.95 + i * 0.95); t2.rotation.z = 0.1; }
  const prod = hang(r, -5.6, 2.75, -1.0, 1.5, 0.42, sign('produce', 384, 108, '#3f8a3a', '#ffffff', [['PRODUCE', 58, 56]], g => { circ(g, 34, 54, 18, '#e74c3c'); circ(g, 350, 54, 18, '#f39c12'); }));
  done(prod);
  R.add('sm_produce', 'produce', prod, {}, { say: 'the produce sign' });
  // hanging produce scale
  const sc = K.G(r, -4.75, 0, 1.45);
  K.C(sc, 0.012, 0.012, H - 1.95, wireM, 0, 1.95, 0, 6);
  const dialFace = K.C(sc, 0.12, 0.12, 0.05, K.m('#ffffff', { map: K.canvasTex('sm-dial', 128, 128, (g, w, h) => { rect(g, 0, 0, w, h, '#ffffff'); g.strokeStyle = '#333'; g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.stroke(); for (let i = 0; i < 20; i++) { const a = i / 20 * Math.PI * 2; g.beginPath(); g.moveTo(64 + Math.sin(a) * 50, 64 - Math.cos(a) * 50); g.lineTo(64 + Math.sin(a) * (i % 5 ? 44 : 38), 64 - Math.cos(a) * (i % 5 ? 44 : 38)); g.stroke(); } }), r: 0.4 }), 0, 0, 0, 24);
  dialFace.rotation.x = Math.PI / 2; dialFace.position.set(0, 1.78, 0);
  K.T(sc, 0.12, 0.012, chromeM, 0, 1.78, 0, Math.PI * 2, 0, 0);
  const needle = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.09, 0.004).translate(0, 0.045, 0), K.m('#d33b2c')); needle.position.set(0, 1.78, 0.03); sc.add(needle);
  needle.userData.keep = true;
  const pan = K.G(sc, 0, 1.45, 0);
  K.S(pan, 0.2, chromeM, 0, 0.08, 0, 1, 0.35, 1, 16);
  for (let i = 0; i < 3; i++) { const ch = K.C(pan, 0.003, 0.003, 0.26, wireM, Math.cos(i * 2.1) * 0.12, 0.1, Math.sin(i * 2.1) * 0.12, 4); ch.rotation.set(Math.sin(i * 2.1) * 0.3, 0, -Math.cos(i * 2.1) * 0.3); }
  pan.userData.keep = true; K.merge(pan);
  done(sc);
  R.add('sm_scale', 'scale', sc, { weigh: A.once('Weigh the fruit', (o, eng) => { if (!eng) return; eng.tween(pan.position, { y: 1.38 }, 300, () => eng.tween(pan.position, { y: 1.45 }, 900)); eng.tween(needle.rotation, { z: -2.2 }, 300, () => setTimeout(() => eng.tween(needle.rotation, { z: 0 }, 600), 900)); }, { s: 'ding' }) }, { say: 'the scale' });

  // ---------- bakery corner
  const bak = K.G(r, -6.1, 0, -6.5);
  cabinetBox(K, bak, 0, 0, 0, 2.0, 1.6, 0.5, '#a5774b', { shelves: 3 });
  K.B(bak, 1.6, 0.4, 0.04, sign('bakery', 384, 96, '#7a4a25', '#ffe7c2', [['BAKERY', 58, 50]]), 0, 2.05, -0.45);
  for (let i = 0; i < 6; i++) { const cr = K.T(bak, 0.05, 0.022, M('#d9a04a', { r: 0.7 }), -0.75 + i * 0.3, 1.13, 0.05, Math.PI * 1.2, Math.PI / 2, 0); cr.rotation.z = 0.3; }
  for (let i = 0; i < 7; i++) K.C(bak, 0.045, 0.04, 0.06, M('#8a5a2b'), -0.8 + i * 0.27, 0.03, 0.04, 10);
  done(bak);
  R.add('sm_bakery', 'bakery', bak, {}, { say: 'the bakery' });
  const bread = K.G(r, -6.1, 0.55, -6.45);
  const loafM = M('#b9772f', { r: 0.7 }), scoreM = M('#e3b56b');
  // the last two loaves are the bread's review picture
  const near = K.G(bread); near.userData.keep = true;
  for (let i = 0; i < 6; i++) { const lx = -0.78 + i * 0.27, gq = i >= 4 ? near : bread; K.RB(gq, 0.22, 0.12, 0.13, 0.05, loafM, lx, 0, 0.02); for (let k = 0; k < 3; k++) { const s = K.B(gq, 0.03, 0.004, 0.09, scoreM, lx - 0.06 + k * 0.06, 0.108, 0.02); s.rotation.y = 0.5; } }
  K.C(bread, 0.12, 0.1, 0.24, M('#9c7a4a', { r: 0.9 }), 1.2, -0.55, 0.1, 12);
  for (let i = 0; i < 5; i++) { const bg = K.C(bread, 0.028, 0.028, 0.6, loafM, 0, 0, 0, 10); bg.position.set(1.2 + Math.cos(i * 1.3) * 0.05, -0.25, 0.1 + Math.sin(i * 1.3) * 0.05); bg.rotation.set(Math.sin(i) * 0.12, 0, Math.cos(i) * 0.12); }
  K.merge(near, [], { vc: true }); done(bread);
  R.add('sm_bread', 'bread', bread, { smell: A.once('Smell the fresh bread', (o, eng) => bob(eng, bread, 0.02, 1), { s: 'whoosh' }) }, { say: 'the bread', whole: near });

  // ---------- gondolas (three aisles)
  const LV = [0.1, 0.55, 0.9, 1.22], GH = 1.55, GL = 4.8, GZ0 = -4.6, GD = 0.9, SEG = GL / 4, GX = [-2.2, 0.6, 3.4];
  const shelfM = K.m('#e6e9ec', { r: 0.4, mt: 0.25 }), postM = K.m('#c9cfd4', { r: 0.4, mt: 0.45 }), stripM = K.m('#ffd84a', { r: 0.5 }), kickM = K.m('#4f5a63', { r: 0.6 }), tagM = K.m('#ffffff', { r: 0.6 });
  const gondola = (id, gx) => {
    const g = K.G(r, gx, 0, GZ0 + GL / 2);
    K.B(g, 0.05, GH, GL, postM, 0, 0, 0);
    K.B(g, GD, 0.1, GL, kickM, 0, 0, 0);
    for (const s of [-1, 1]) for (const y of LV) {
      K.B(g, GD / 2 - 0.03, 0.025, GL, shelfM, s * GD / 4, y - 0.025, 0);
      K.B(g, 0.012, 0.04, GL, stripM, s * (GD / 2 - 0.01), y - 0.04, 0);
      for (let k = 0; k < 8; k++) K.B(g, 0.004, 0.026, 0.07, tagM, s * (GD / 2 - 0.002), y - 0.034, -GL / 2 + 0.3 + k * 0.6);
    }
    K.B(g, GD, 0.03, GL, shelfM, 0, GH, 0);
    for (const zz of [-GL / 2 + 0.02, GL / 2 - 0.02]) K.B(g, GD, GH, 0.04, postM, 0, 0, zz);
    K.merge(g, [], { vc: true });
    return R.add(id, 'shelf', g, {}, { say: 'the shelves' });
  };
  gondola('sm_shelf', GX[0]); gondola('sm_shelf2', GX[1]); gondola('sm_shelf3', GX[2]);
  const aisleSign = (n, sub) => sign('aisle' + n, 320, 128, '#1d5c8f', '#ffffff', [['AISLE ' + n, 46, 44], [sub, 24, 96, 600]], g => { rect(g, 0, 70, 320, 3, '#7fb3dd'); });
  [['sm_aisle', 1, 'Snacks · Sweets', -0.8], ['sm_aisle2', 2, 'Breakfast · Pantry', 2.0], ['sm_aisle3', 3, 'Home · Baby · Pets', 4.55]].forEach(([id, n, sub, x]) => {
    const g = hang(r, x, 2.75, -2.2, 1.1, 0.44, aisleSign(n, sub)); done(g); R.add(id, 'aisle', g, {}, { say: 'the aisle sign' });
  });
  const used = new Set();
  const cell = (gi, s, lv, seg) => { used.add(`${gi}${s}${lv}${seg}`); return { x: GX[gi] + s * 0.24, y: LV[lv], z: GZ0 + SEG * (seg + 0.5), ry: s * Math.PI / 2 }; };
  // n facings of one product on a 1.2 m shelf section; the middle one can be taken off the shelf
  const product = (id, word, say, c, make, n, o = {}) => {
    const g = K.G(r, c.x, c.y, c.z, c.ry);
    const span = (o.span || SEG) - 0.1, step = span / n, mid = Math.floor(n / 2);
    let pick = null;
    for (let i = 0; i < n; i++) {
      const x = -span / 2 + step * (i + 0.5);
      if (i === mid && o.take !== false) { pick = K.G(g, x, 0, 0); pick.userData.keep = true; make(pick, 0, i); K.merge(flatten(pick), [], { vc: true }); }
      else make(g, x, i);
    }
    o.more && o.more(g);
    done(g);
    const acts = { ...(o.acts || {}) };
    if (pick) acts.take = A.take(pick, pick.position.clone().add(V3(0, 0.24, 0.42)), { labels: o.labels, hide: true, needs: o.needs, needsMsg: o.needsMsg });
    return R.add(id, word, g, acts, { say, facing: true, ...(pick && CLOSE.has(id) ? { whole: pick } : {}), ...(o.extra || {}) });
  };
  const box = (w, h, d, mat) => (g, x) => K.B(g, w, h, d, mat, x, 0, 0);
  const bot = (cols, h, rr, cap, band) => (g, x, i) => { bottle(K, g, x, 0, 0, cols[i % cols.length], h, rr, cap); if (band) K.C(g, rr * 1.04, rr * 1.04, h * 0.28, band, x, h * 0.25, 0, 14); };
  // product art
  const cerealM = art('cereal', '#f2b632', (g, w, h) => { rect(g, 0, 0, w, 24, '#d9342b'); ell(g, 48, 92, 34, 16, '#ffffff'); ell(g, 48, 84, 32, 8, '#f8f3e6'); for (let i = 0; i < 9; i++) ell(g, 24 + (i * 7) % 50, 78 + (i % 3) * 3, 6, 3, '#e08a1e', i); circ(g, 70, 46, 12, '#ffffff'); });
  const coffeeM = art('coffee', '#3b2415', (g, w, h) => { rect(g, 0, 0, w, 18, '#c0392b'); rect(g, 30, 60, 34, 30, '#ffffff'); g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.beginPath(); g.arc(68, 75, 9, -1.4, 1.4); g.stroke(); ell(g, 47, 94, 28, 5, '#ffffff'); ell(g, 47, 62, 15, 3, '#6b3a1c'); g.lineWidth = 3; for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(37 + i * 10, 52); g.quadraticCurveTo(42 + i * 10, 42, 37 + i * 10, 32); g.stroke(); } });
  const teaM = art('tea', '#3f8a4a', (g, w, h) => { rect(g, 0, 0, w, 16, '#f2e6c8'); rect(g, 28, 58, 34, 26, '#ffffff'); ell(g, 45, 86, 26, 5, '#ffffff'); ell(g, 70, 44, 14, 8, '#9fd27a', -0.6); g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.beginPath(); g.moveTo(45, 58); g.lineTo(45, 34); g.stroke(); rect(g, 40, 28, 10, 8, '#e8c26a'); });
  const sugarM = art('sugar', '#ffffff', (g, w, h) => { rect(g, 0, 0, w, 30, '#2f6db5'); rect(g, 0, h - 14, w, 14, '#2f6db5'); g.strokeStyle = '#9db7dd'; g.lineWidth = 2; for (const [x, y] of [[22, 60], [50, 60], [36, 84], [62, 84], [24, 92]]) { rect(g, x, y, 20, 20, '#f6f8fb'); g.strokeRect(x, y, 20, 20); } });
  const riceM = art('rice', '#f4f1e8', (g, w, h) => { rect(g, 0, 0, w, 26, '#c0392b'); rect(g, 12, 40, 72, 60, '#e9e4d6'); for (let i = 0; i < 70; i++) ell(g, 16 + K.rnd() * 64, 44 + K.rnd() * 52, 3.5, 1.6, '#ffffff', K.rnd() * 3); });
  const beansM = art('beans', '#2b1e1a', (g, w, h) => { for (let i = 0; i < 90; i++) ell(g, K.rnd() * w, 30 + K.rnd() * (h - 30), 5, 3, i % 4 ? '#140b0b' : '#3d2a24', K.rnd() * 3); rect(g, 0, 0, w, 28, '#e67e22'); circ(g, 48, 14, 9, '#ffffff'); });
  const pastaM = art('pasta', '#f1d27a', (g, w, h) => { g.strokeStyle = '#d9a83a'; g.lineWidth = 2; for (let i = 0; i < 14; i++) { g.beginPath(); g.moveTo(8 + i * 6, 30); g.lineTo(8 + i * 6, h - 6); g.stroke(); } rect(g, 0, 0, w, 28, '#1f5fa8'); circ(g, 48, 14, 8, '#ffffff'); });
  const flourM = art('flour', '#fbfaf5', (g, w, h) => { rect(g, 0, 0, w, 22, '#e3b341'); g.strokeStyle = '#b8862a'; g.lineWidth = 3; g.beginPath(); g.moveTo(48, 112); g.lineTo(48, 44); g.stroke(); for (let i = 0; i < 5; i++) { ell(g, 40, 50 + i * 11, 7, 4, '#d9a83a', 0.6); ell(g, 56, 50 + i * 11, 7, 4, '#d9a83a', -0.6); } });
  const chipsM = art('chips', '#e2412b', (g, w, h) => { rect(g, 0, 0, w, 14, '#f5c518'); for (let i = 0; i < 4; i++) ell(g, 30 + (i % 2) * 34, 56 + Math.floor(i / 2) * 30, 18, 12, '#f2c94c', i * 0.7); }, { r: 0.3 });
  const crackM = art('crackers', '#1f5fa8', (g, w, h) => { rect(g, 0, 0, w, 16, '#f2e6c8'); for (let i = 0; i < 4; i++) { const x = 14 + (i % 2) * 36, y = 36 + Math.floor(i / 2) * 40; rect(g, x, y, 32, 32, '#e3b56b'); for (let k = 0; k < 4; k++) circ(g, x + 8 + (k % 2) * 16, y + 8 + Math.floor(k / 2) * 16, 2, '#a7742f'); } });
  const cookieM = art('cookies', '#7a3d1c', (g, w, h) => { rect(g, 0, 0, w, 16, '#f2e6c8'); for (let i = 0; i < 3; i++) { circ(g, 48, 44 + i * 26, 20, '#d9a25a'); for (let k = 0; k < 4; k++) circ(g, 40 + (k * 7) % 18, 38 + i * 26 + (k % 2) * 9, 2.6, '#3b1e0c'); } });
  const chocM = art('choc', '#4a2a7a', (g, w, h) => { rect(g, w * 0.55, 0, w * 0.45, h, '#5a3010'); g.strokeStyle = '#3a1f08'; g.lineWidth = 2; for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(w * 0.55, i * 32); g.lineTo(w, i * 32); g.stroke(); } g.beginPath(); g.moveTo(w * 0.78, 0); g.lineTo(w * 0.78, h); g.stroke(); circ(g, 24, 64, 12, '#e8c26a'); });
  const nutsM = art('nuts', '#c99a5b', (g, w, h) => { rect(g, 0, 0, w, 22, '#c0392b'); for (let i = 0; i < 10; i++) { const x = 14 + (i % 4) * 22, y = 40 + Math.floor(i / 4) * 28; ell(g, x, y, 7, 9, '#e2c08a'); ell(g, x + 6, y + 10, 7, 9, '#e2c08a'); } });
  const honeyM = art('honey', '#e0a11b', (g, w, h) => { g.strokeStyle = '#b57a0c'; g.lineWidth = 2; for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) { const x = 8 + i * 16 + (j % 2) * 8, y = 30 + j * 14; g.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; g.lineTo(x + Math.cos(a) * 7, y + Math.sin(a) * 7); } g.closePath(); g.stroke(); } rect(g, 0, 0, w, 20, '#f6e7b0'); });
  const canMs = [art('can1', '#c0392b', (g, w, h) => { rect(g, 0, 0, w, 14, '#f2e6c8'); rect(g, 0, h - 14, w, 14, '#f2e6c8'); circ(g, 48, 64, 22, '#e74c3c'); circ(g, 48, 46, 6, '#3f8a3a'); }),
    art('can2', '#2f6b2a', (g, w, h) => { rect(g, 0, 0, w, 14, '#f2e6c8'); rect(g, 0, h - 14, w, 14, '#f2e6c8'); for (let i = 0; i < 9; i++) circ(g, 30 + (i % 3) * 18, 46 + Math.floor(i / 3) * 18, 8, '#8fd16b'); }),
    art('can3', '#f2c12e', (g, w, h) => { rect(g, 0, 0, w, 14, '#2f6db5'); rect(g, 0, h - 14, w, 14, '#2f6db5'); ell(g, 48, 64, 14, 34, '#f7dc5a'); for (let i = 0; i < 6; i++) rect(g, 38, 34 + i * 10, 20, 2, '#d9a83a'); })];
  const spicesM = [M('#b8321f'), M('#8a5a2b'), M('#d9a520'), M('#4f7a2a')];
  const jarItem = (g, x, i) => { K.C(g, 0.022, 0.022, 0.07, K.m('#ffffff', { o: 0.5, r: 0.1 }), x, 0, 0, 10); K.C(g, 0.02, 0.02, 0.055, spicesM[i % 4], x, 0.004, 0, 10); K.C(g, 0.023, 0.023, 0.022, M('#222222'), x, 0.07, 0, 10); };
  // Aisle 1 — gondola A, left side (drinks and snacks) and right side (sweets)
  product('sm_water', 'water', 'the bottled water', cell(0, -1, 0, 0), (g, x) => { K.C(g, 0.085, 0.085, 0.3, K.m('#bfe3ff', { o: 0.7, r: 0.1 }), x, 0, 0, 14); K.C(g, 0.086, 0.086, 0.08, M('#2f8fd8'), x, 0.12, 0, 14); K.C(g, 0.03, 0.03, 0.05, M('#2a6fb0'), x, 0.3, 0, 10); }, 5, { labels: ['Take a bottle of water', 'Put the water back'] });
  product('sm_soda', 'soda', 'the soda', cell(0, -1, 0, 2), bot(['#3b1b12', '#3aa655', '#f08a24'], 0.32, 0.05, '#c0392b', M('#c0392b')), 8, { labels: ['Take a bottle of soda', 'Put the soda back'] });
  product('sm_peanuts', 'peanuts', 'the peanuts', cell(0, -1, 1, 1), (g, x) => { K.C(g, 0.05, 0.05, 0.12, nutsM, x, 0, 0, 14).rotation.y = Math.PI; K.C(g, 0.052, 0.052, 0.025, M('#c0392b'), x, 0.12, 0, 14); }, 8, { labels: ['Take a jar of peanuts', 'Put the peanuts back'] });
  product('sm_chips', 'chips', 'the chips', cell(0, -1, 2, 2), (g, x) => { const b = K.RB(g, 0.17, 0.25, 0.08, 0.035, chipsM, x, 0, 0); b.scale.z = 0.9; }, 6, { labels: ['Take a bag of chips', 'Put the chips back'] });
  product('sm_cookies', 'cookies', 'the cookies', cell(0, 1, 1, 0), box(0.14, 0.18, 0.05, cookieM), 7, { labels: ['Take a pack of cookies', 'Put the cookies back'] });
  product('sm_chocolate', 'chocolate', 'the chocolate', cell(0, 1, 2, 1), (g, x) => { for (let k = 0; k < 3; k++) K.B(g, 0.16, 0.08, 0.015, chocM, x, k * 0.085, 0); }, 6, { labels: ['Take a chocolate bar', 'Put the chocolate back'] });
  product('sm_crackers', 'crackers', 'the crackers', cell(0, 1, 1, 2), box(0.16, 0.21, 0.05, crackM), 6, { labels: ['Take a box of crackers', 'Put the crackers back'] });
  // Aisle 1 — gondola B, left side (breakfast)
  product('sm_cereal', 'cereal', 'the cereal', cell(1, -1, 2, 0), box(0.2, 0.28, 0.07, cerealM), 5, { labels: ['Take a box of cereal', 'Put the cereal back'] });
  product('sm_coffee', 'coffee', 'the coffee', cell(1, -1, 1, 1), box(0.1, 0.17, 0.06, coffeeM), 9, { labels: ['Take a bag of coffee', 'Put the coffee back'] });
  product('sm_tea', 'tea', 'the tea', cell(1, -1, 2, 2), (g, x) => { K.B(g, 0.13, 0.08, 0.07, teaM, x, 0, 0); K.B(g, 0.13, 0.08, 0.07, teaM, x, 0.082, 0); }, 7, { labels: ['Take a box of tea', 'Put the tea back'] });
  product('sm_honey', 'honey', 'the honey', cell(1, -1, 3, 3), (g, x) => { K.C(g, 0.04, 0.04, 0.11, honeyM, x, 0, 0, 14).rotation.y = Math.PI; K.C(g, 0.042, 0.042, 0.025, M('#f2e6c8'), x, 0.11, 0, 14); }, 9, { labels: ['Take a jar of honey', 'Put the honey back'] });
  product('sm_sugar', 'sugar', 'the sugar', cell(1, -1, 0, 3), box(0.13, 0.22, 0.08, sugarM), 7, { labels: ['Take a bag of sugar', 'Put the sugar back'] });
  // the coupon dispenser hangs from the cereal shelf
  const cp = K.G(r, GX[1] - 0.46, LV[2] - 0.12, GZ0 + SEG * 0.5 + 0.35, -Math.PI / 2);
  K.B(cp, 0.09, 0.12, 0.05, M('#d33b2c'), 0, 0, 0); K.B(cp, 0.012, 0.012, 0.004, K.m('#ff3b30', { e: '#ff3b30', ei: 1.4 }), 0.02, 0.1, 0.026);
  const coupon = K.G(cp, 0, 0.03, 0.03); K.B(coupon, 0.07, 0.004, 0.06, art('coupon', '#ffffff', (g, w, h) => { g.setLineDash([4, 3]); g.strokeStyle = '#d33b2c'; g.lineWidth = 3; g.strokeRect(4, 4, w - 8, h - 8); g.fillStyle = '#d33b2c'; g.textAlign = 'center'; g.font = font(30); g.fillText('$2', w / 2, h / 2 + 10); }, { w: 96, h: 80 }), 0, 0, 0.03); coupon.rotation.x = -1.2;
  coupon.userData.keep = true; done(cp);
  R.add('sm_coupon', 'coupon', cp, { take: A.take(coupon, V3(0, 0.1, 0.3), { labels: ['Take a coupon', 'Put the coupon back'], hide: true, s: 'print' }) }, { say: 'the coupon' });
  // Aisle 2 — gondola B, right side (pantry)
  product('sm_rice', 'rice', 'the rice', cell(1, 1, 0, 0), box(0.16, 0.26, 0.08, riceM), 6, { labels: ['Take a bag of rice', 'Put the rice back'] });
  product('sm_beans', 'beans', 'the beans', cell(1, 1, 0, 1), box(0.13, 0.2, 0.06, beansM), 7, { labels: ['Take a bag of beans', 'Put the beans back'] });
  product('sm_pasta', 'pasta', 'the pasta', cell(1, 1, 1, 2), box(0.075, 0.28, 0.04, pastaM), 11, { labels: ['Take a pack of pasta', 'Put the pasta back'] });
  product('sm_flour', 'flour', 'the flour', cell(1, 1, 1, 0), box(0.13, 0.22, 0.08, flourM), 7, { labels: ['Take a bag of flour', 'Put the flour back'] });
  product('sm_oil', 'olive-oil', 'the olive oil', cell(1, 1, 2, 1), bot(['#3d5a1e'], 0.29, 0.035, '#c9a227', M('#f2e6c8')), 11, { labels: ['Take a bottle of olive oil', 'Put the olive oil back'] });
  product('sm_cans', 'canned-food', 'the canned food', cell(1, 1, 2, 3), (g, x, i) => { for (let k = 0; k < 2; k++) { const c = K.C(g, 0.04, 0.04, 0.1, canMs[(i + k) % 3], x, k * 0.102, 0, 16); c.rotation.y = Math.PI; K.C(g, 0.038, 0.038, 0.005, chromeM, x, k * 0.102 + 0.1, 0, 16); } }, 10, { labels: ['Take a can', 'Put the can back'] });
  product('sm_spices', 'spices', 'the spices', cell(1, 1, 3, 2), jarItem, 16, { labels: ['Take a jar of spices', 'Put the spices back'] });
  product('sm_hotsauce', 'hot-sauce', 'the hot sauce', cell(1, 1, 3, 0), bot(['#b3221b'], 0.17, 0.022, '#2f7a2f', M('#f2e6c8')), 16, { labels: ['Take a bottle of hot sauce', 'Put the hot sauce back'] });
  // Aisle 2 — gondola C, left side (cleaning and home)
  product('sm_cleaning', 'cleaning-products', 'the cleaning products', cell(2, -1, 1, 0), (g, x, i) => { const c = ['#4fb3e8', '#f3d23a', '#e85f9c'][i % 3]; K.RB(g, 0.09, 0.2, 0.06, 0.02, M(c, { r: 0.3 }), x, 0, 0); K.C(g, 0.015, 0.015, 0.03, M('#ffffff'), x, 0.2, 0, 8); K.B(g, 0.06, 0.03, 0.025, M('#ffffff'), x + 0.02, 0.225, 0); K.B(g, 0.012, 0.05, 0.02, M('#ffffff'), x + 0.012, 0.18, 0.03); }, 8, { labels: ['Take a cleaning spray', 'Put the cleaner back'] });
  product('sm_detergent', 'detergent', 'the laundry detergent', cell(2, -1, 0, 1), (g, x) => { K.RB(g, 0.17, 0.3, 0.12, 0.03, M('#2a63c9', { r: 0.35 }), x, 0, 0); K.C(g, 0.03, 0.03, 0.04, M('#f08a24'), x - 0.04, 0.3, 0, 10); K.T(g, 0.04, 0.012, M('#2a63c9'), x + 0.04, 0.3, 0, Math.PI, 0, 0); }, 5, { labels: ['Take the detergent', 'Put the detergent back'] });
  product('sm_sponge', 'sponge', 'the sponges', cell(2, -1, 2, 2), (g, x) => { K.B(g, 0.1, 0.045, 0.06, M('#f6d24a', { r: 0.95 }), x, 0, 0); K.B(g, 0.1, 0.015, 0.06, M('#3f9a4a'), x, 0.045, 0); K.B(g, 0.1, 0.045, 0.06, M('#f6d24a', { r: 0.95 }), x, 0.07, 0); K.B(g, 0.1, 0.015, 0.06, M('#3f9a4a'), x, 0.115, 0); }, 9, { labels: ['Take a pack of sponges', 'Put the sponges back'] });
  product('sm_soap', 'soap', 'the soap', cell(2, -1, 2, 0), (g, x, i) => { K.B(g, 0.09, 0.06, 0.05, M(['#f6d6e3', '#d6ecf6', '#eaf6d6'][i % 3]), x, 0, 0); K.B(g, 0.09, 0.06, 0.05, M(['#d6ecf6', '#eaf6d6', '#f6d6e3'][i % 3]), x, 0.062, 0); }, 10, { labels: ['Take a bar of soap', 'Put the soap back'] });
  product('sm_tp', 'toilet-paper', 'the toilet paper', cell(2, -1, 0, 3), (g, x) => { for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { K.C(g, 0.055, 0.055, 0.12, M('#fbfbf8', { r: 0.95 }), x + (a - 0.5) * 0.11, b * 0.12, 0, 12); K.C(g, 0.02, 0.02, 0.122, M('#c9b48a'), x + (a - 0.5) * 0.11, b * 0.12, 0, 8); } K.B(g, 0.23, 0.03, 0.12, M('#5aa0e0', { r: 0.4 }), x, 0.24, 0); }, 4, { labels: ['Take a pack of toilet paper', 'Put the toilet paper back'] });
  product('sm_trashbags', 'trash-bags', 'the trash bags', cell(2, -1, 1, 2), box(0.16, 0.13, 0.09, art('trash', '#2b2f33', (g, w, h) => { rect(g, 0, 0, w, 20, '#f2c12e'); circ(g, 48, 72, 26, '#111317'); circ(g, 48, 72, 9, '#5c6670'); })), 6, { labels: ['Take a box of trash bags', 'Put the trash bags back'] });
  product('sm_bulbs', 'light-bulb', 'the light bulbs', cell(2, -1, 3, 1), (g, x) => { K.B(g, 0.07, 0.04, 0.07, M('#f2e6c8'), x, 0, 0); K.C(g, 0.014, 0.016, 0.03, chromeM, x, 0.04, 0, 10); K.S(g, 0.03, K.m('#fffbe8', { e: '#fff2c2', ei: 0.3, r: 0.1 }), x, 0.1, 0, 1, 1.15, 1, 12); }, 9, { labels: ['Take a light bulb', 'Put the light bulb back'] });
  // Aisle 3 — gondola C, right side (baby, pets, party)
  product('sm_diapers', 'diapers', 'the diapers', cell(2, 1, 0, 0), box(0.3, 0.38, 0.18, art('diapers', '#9fd3f5', (g, w, h) => { rect(g, 0, 0, w, 16, '#ffffff'); circ(g, 48, 66, 26, '#f6d2b5'); circ(g, 38, 60, 3, '#333'); circ(g, 58, 60, 3, '#333'); g.strokeStyle = '#333'; g.lineWidth = 2.5; g.beginPath(); g.arc(48, 70, 10, 0.3, Math.PI - 0.3); g.stroke(); ell(g, 48, 40, 14, 6, '#c98a4a'); })), 3, { labels: ['Take a pack of diapers', 'Put the diapers back'] });
  product('sm_petfood', 'pet-food', 'the pet food', cell(2, 1, 0, 2), box(0.28, 0.4, 0.12, art('pet', '#c0392b', (g, w, h) => { rect(g, 0, 0, w, 16, '#f2c12e'); circ(g, 48, 74, 16, '#ffffff'); for (let i = 0; i < 4; i++) circ(g, 28 + i * 13, 50 - (i % 3 ? 6 : 0), 6, '#ffffff'); rect(g, 26, 104, 44, 8, '#f2e6c8'); circ(g, 26, 104, 6, '#f2e6c8'); circ(g, 26, 112, 6, '#f2e6c8'); circ(g, 70, 104, 6, '#f2e6c8'); circ(g, 70, 112, 6, '#f2e6c8'); })), 3, { labels: ['Take a bag of pet food', 'Put the pet food back'] });
  product('sm_plates', 'paper-plates', 'the paper plates', cell(2, 1, 2, 1), (g, x) => { const p0 = K.C(g, 0.11, 0.11, 0.1, M('#fbfbf8', { r: 0.8 }), 0, 0, 0, 20); p0.rotation.x = Math.PI / 2; p0.position.set(x, 0.115, 0); const p1 = K.C(g, 0.075, 0.075, 0.102, M('#f0f0ea', { r: 0.8 }), 0, 0, 0, 20); p1.rotation.x = Math.PI / 2; p1.position.set(x, 0.115, 0.001); }, 4, { labels: ['Take a pack of paper plates', 'Put the plates back'] });
  // an empty slot with an "out of stock" tag
  const oc = cell(2, 1, 1, 3), emp = K.G(r, oc.x, oc.y, oc.z, oc.ry);
  K.B(emp, 0.9, 0.02, 0.3, M('#c9a26b', { r: 0.9 }), 0, 0, 0);
  K.B(emp, 0.2, 0.07, 0.006, sign('oos', 192, 64, '#d33b2c', '#ffffff', [['OUT OF', 22, 20], ['STOCK', 26, 46]]), 0, -0.07, 0.2);
  done(emp);
  R.add('sm_empty', 'out-of-stock', emp, {}, { say: 'the empty shelf' });
  // every other shelf section is full of other things
  const pal = ['#d9534f', '#f0ad4e', '#5cb85c', '#5bc0de', '#428bca', '#9b59b6', '#e67e22', '#f4d03f', '#ecf0f1', '#95a5a6', '#16a085', '#c0392b'];
  for (let gi = 0; gi < 3; gi++) for (const s of [-1, 1]) for (let lv = 0; lv < 4; lv++) for (let seg = 0; seg < 4; seg++) {
    if (used.has(`${gi}${s}${lv}${seg}`)) continue;
    const c = cell(gi, s, lv, seg), g = K.G(filler, c.x, c.y, c.z, c.ry);
    const hMax = lv === 0 ? 0.36 : 0.27, kind = (gi * 7 + lv * 3 + seg + (s > 0 ? 5 : 0)) % 4;
    const bw = [0.12, 0.09, 0.16, 0.07][kind], bh = hMax * [0.85, 0.7, 0.95, 0.6][kind], n = Math.floor((SEG - 0.12) / (bw + 0.012));
    const c1 = pal[(gi * 5 + lv * 3 + seg * 2 + (s > 0 ? 1 : 0)) % pal.length], c2 = pal[(gi * 3 + lv + seg * 5 + 4) % pal.length];
    for (let i = 0; i < n; i++) {
      const x = -(SEG - 0.12) / 2 + (bw + 0.012) * (i + 0.5);
      if (kind === 1) { K.C(g, bw / 2, bw / 2, bh, M(c1), x, 0, 0, 10); K.C(g, bw / 2 + 0.002, bw / 2 + 0.002, bh * 0.3, M(c2), x, bh * 0.3, 0, 10); }
      else { K.B(g, bw, bh, 0.12, M(c1), x, 0, 0); K.B(g, bw * 0.96, bh * 0.25, 0.122, M(c2), x, bh * 0.45, 0); }
    }
  }
  // end caps facing the entrance: a chips display, the soda sale, a stack of paper towels
  const capZ = GZ0 + GL + 0.32;
  const capA = K.G(r, GX[0], 0, capZ);
  cabinetBox(K, capA, 0, 0, 0, 0.9, 1.3, 0.55, '#d9dde1', { shelves: 3 });
  for (let k = 0; k < 3; k++) for (let i = 0; i < 4; i++) K.RB(capA, 0.17, 0.24, 0.08, 0.035, chipsM, -0.3 + i * 0.2, 0.02 + k * 0.433, 0.08);
  done(capA);
  const price = K.G(r, GX[0] + 0.33, 1.05, capZ + 0.3);
  K.B(price, 0.24, 0.16, 0.012, sign('price', 192, 128, '#ffd84a', '#c0392b', [['$1.99', 56, 58], ['was $2.49', 20, 104, 700]]), 0, 0, 0);
  K.C(price, 0.004, 0.004, 0.12, chromeM, 0, -0.12, -0.005, 4);
  done(price);
  R.add('sm_price', 'price', price, {}, { say: 'the price tag' });
  // the soda pyramid belongs to the sale display, so it hides what is behind it
  const sale = K.G(r, GX[1], 0, capZ + 0.05);
  const capB = K.G(sale, 0, 0, -0.05);
  for (let k = 0; k < 4; k++) for (let i = 0; i < 4 - k; i++) for (let j = 0; j < 2; j++) { const cs = K.G(capB, (i - (3 - k) / 2) * 0.22, k * 0.21, (j - 0.5) * 0.24); K.B(cs, 0.21, 0.2, 0.23, M('#8a5a2b', { r: 0.9 }), 0, 0, 0); K.B(cs, 0.212, 0.07, 0.232, M(['#c0392b', '#3aa655'][(i + k) % 2]), 0, 0.12, 0); }

  K.C(sale, 0.012, 0.012, 1.85, chromeM, 0, 0, -0.18, 6);
  K.C(sale, 0.14, 0.16, 0.03, M('#3a3f44'), 0, 0, -0.18, 12);
  const rim = K.C(sale, 0.32, 0.32, 0.02, M('#e5262f'), 0, 0, 0, 24); rim.rotation.x = Math.PI / 2; rim.position.set(0, 2.05, -0.17);
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.31, 28), sign('sale', 256, 256, '#e5262f', '#ffffff', [['SALE', 70, 104], ['50% OFF', 38, 166]], g => { g.strokeStyle = '#ffd84a'; g.lineWidth = 8; g.beginPath(); g.arc(128, 128, 118, 0, Math.PI * 2); g.stroke(); }));
  face.position.set(0, 2.05, -0.155); sale.add(face);
  done(sale);
  R.add('sm_sale', 'sale', sale, {}, { say: 'the sale sign' });
  const capC = K.G(r, GX[2], 0, capZ);
  for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) { K.C(capC, 0.12, 0.12, 0.3, M('#fbfbf8', { r: 0.9 }), (i - 1) * 0.26, k * 0.31, 0, 12); K.C(capC, 0.122, 0.122, 0.06, M('#5aa0e0'), (i - 1) * 0.26, k * 0.31 + 0.12, 0, 12); }
  done(capC);
  // line posts in front of the checkout
  const ln = K.G(r, 2.35, 0, 1.6);
  for (const z of [-0.8, 0.6]) { K.C(ln, 0.14, 0.16, 0.03, M('#3a3f44'), 0, 0, z, 14); K.C(ln, 0.025, 0.025, 0.95, chromeM, 0, 0, z, 10); K.C(ln, 0.035, 0.035, 0.05, chromeM, 0, 0.93, z, 10); }
  K.B(ln, 0.012, 0.05, 1.4, K.m('#c0392b', { r: 0.5 }), 0, 0.86, -0.1);
  done(ln);
  R.add('sm_line', 'wait-in-line', ln, {}, { say: 'the line', labelY: 1.15 });

  // ---------- dairy case (back wall)
  const DX = -1.4, dairy = K.G(r, DX, 0, -D / 2 + 0.45);
  const bodyM = K.m('#3a4249', { r: 0.5, mt: 0.3 });
  K.B(dairy, 4.9, 0.3, 0.8, bodyM, 0, 0, 0); K.B(dairy, 4.9, 0.12, 0.8, bodyM, 0, 2.08, 0);
  K.B(dairy, 4.9, 2.2, 0.04, K.m('#f4f7fa', { e: '#eef6ff', ei: 0.35 }), 0, 0, -0.38);
  for (const x of [-2.43, 2.43]) K.B(dairy, 0.04, 2.2, 0.8, bodyM, x, 0, 0);
  const wireShelf = K.m('#d8dde2', { mt: 0.5, r: 0.35 });
  for (const y of [0.3, 0.75, 1.2, 1.62]) K.B(dairy, 4.8, 0.02, 0.62, wireShelf, 0, y - 0.02, -0.04);
  K.B(dairy, 1.6, 0.34, 0.05, sign('dairy', 384, 96, '#2f6db5', '#ffffff', [['DAIRY', 62, 50]], g => { for (let i = 0; i < 3; i++) circ(g, 40 + i * 4, 48, 14 - i * 3, i % 2 ? '#2f6db5' : '#ffffff'); }), 0.4, 2.22, 0.05);
  const fDoors = [];
  for (let i = 0; i < 4; i++) {
    const pv = K.G(dairy, -2.4 + i * 1.2, 0.3, 0.4); const lf = K.G(pv);
    K.B(lf, 1.18, 0.05, 0.04, frameM, 0.59, 0, 0); K.B(lf, 1.18, 0.05, 0.04, frameM, 0.59, 1.73, 0);
    K.B(lf, 0.05, 1.78, 0.04, frameM, 0.025, 0, 0); K.B(lf, 0.05, 1.78, 0.04, frameM, 1.155, 0, 0);
    K.B(lf, 0.025, 0.5, 0.04, chromeM, 1.08, 0.7, 0.04);
    const gl = K.P(lf, 1.1, 1.7, glassM, 0.59, 0.89, 0.005); gl.castShadow = false; gl.raycast = () => {}; // taps go through the glass to the products
    K.merge(lf, [gl]); pv.userData.keep = true; fDoors.push(pv);
  }
  done(dairy);
  const fridgeOpen = () => R.objects.find(o => o.id === 'sm_dairy')?.st.open;
  const dItem = (id, word, say, door, lv, make, n, labels) => {
    const y = [0.3, 0.75, 1.2, 1.62][lv];
    return product(id, word, say, { x: DX - 1.8 + door * 1.2, y, z: -D / 2 + 0.55, ry: 0 }, make, n, { labels, needs: fridgeOpen, needsMsg: 'closed', span: 1.15 });
  };
  const cartonM = art('juice', '#f39c12', (g, w, h) => { rect(g, 0, 0, w, 26, '#ffffff'); circ(g, 48, 74, 24, '#f7b733'); circ(g, 48, 74, 18, '#f39c12'); for (let i = 0; i < 6; i++) { g.strokeStyle = '#fbe3a6'; g.lineWidth = 2; g.beginPath(); g.moveTo(48, 74); g.lineTo(48 + Math.cos(i) * 18, 74 + Math.sin(i) * 18); g.stroke(); } ell(g, 60, 46, 10, 5, '#3f8a3a', -0.5); });
  dItem('sm_milk', 'milk', 'the milk', 0, 1, (g, x, i) => { K.RB(g, 0.11, 0.24, 0.11, 0.03, M('#fbfbf8', { r: 0.35 }), x, 0, 0); K.B(g, 0.112, 0.07, 0.112, M(['#2f6db5', '#d33b2c'][i % 2]), x, 0.08, 0); K.C(g, 0.02, 0.02, 0.025, M(['#2f6db5', '#d33b2c'][i % 2]), x, 0.24, 0, 10); }, 8, ['Take the milk', 'Put the milk back']);
  dItem('sm_juice', 'juice', 'the orange juice', 0, 2, (g, x) => { K.B(g, 0.08, 0.2, 0.08, cartonM, x, 0, 0); const tp = K.B(g, 0.056, 0.056, 0.08, M('#ffffff'), x, 0.17, 0); tp.rotation.z = Math.PI / 4; K.C(g, 0.012, 0.012, 0.012, M('#f39c12'), x - 0.02, 0.23, 0.02, 8); }, 10, ['Take a carton of juice', 'Put the juice back']);
  dItem('sm_yogurt', 'yogurt', 'the yogurt', 0, 0, (g, x, i) => { for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { K.C(g, 0.032, 0.027, 0.07, M('#fbfbf8', { r: 0.4 }), x + (a - 0.5) * 0.068, b * 0.072, 0, 12); K.C(g, 0.033, 0.033, 0.004, M(['#e85f9c', '#9b59b6', '#f0ad4e'][i % 3], { r: 0.3, mt: 0.4 }), x + (a - 0.5) * 0.068, b * 0.072 + 0.07, 0, 12); } }, 7, ['Take a yogurt', 'Put the yogurt back']);
  dItem('sm_eggs', 'eggs', 'the eggs', 1, 0, (g, x) => { for (let b = 0; b < 2; b++) { K.B(g, 0.28, 0.045, 0.11, M('#c9c2b4', { r: 0.95 }), x, b * 0.085, 0); for (let a = 0; a < 6; a++) for (let c2 = 0; c2 < 2; c2++) K.S(g, 0.021, M('#f1e4cc', { r: 0.6 }), x + (a - 2.5) * 0.045, b * 0.085 + 0.05, (c2 - 0.5) * 0.05, 1, 1.25, 1, 8); } }, 3, ['Take a carton of eggs', 'Put the eggs back']);
  dItem('sm_hotdogs', 'hot-dogs', 'the hot dogs', 1, 1, box(0.16, 0.11, 0.03, art('hotdogs', '#f2c12e', (g, w, h) => { rect(g, 10, 30, 76, 86, '#f6e9df'); for (let i = 0; i < 4; i++) { ell(g, 48, 44 + i * 20, 32, 7, '#c7533a'); ell(g, 44, 42 + i * 20, 20, 2, '#e98b6f'); } })), 6, ['Take a pack of hot dogs', 'Put the hot dogs back']);
  dItem('sm_butter', 'butter', 'the butter', 1, 2, (g, x) => { K.B(g, 0.12, 0.05, 0.07, art('butter', '#f6d04d', (gg, w, h) => { rect(gg, 0, 0, w, 24, '#2f6db5'); rect(gg, 22, 60, 52, 34, '#fff1a8'); rect(gg, 22, 60, 52, 8, '#ffe066'); }), x, 0, 0); K.B(g, 0.12, 0.05, 0.07, art('butter', '#f6d04d', () => {}), x, 0.052, 0); }, 7, ['Take the butter', 'Put the butter back']);
  // the rest of the dairy case: cream, cheese packs, milk cartons
  for (const [door, lv] of [[2, 0], [2, 1], [2, 2], [3, 0], [3, 1], [3, 2], [0, 3], [1, 3], [2, 3], [3, 3]]) {
    const y = [0.3, 0.75, 1.2, 1.62][lv], g = K.G(filler, DX - 1.8 + door * 1.2, y, -D / 2 + 0.55);
    for (let i = 0; i < 8; i++) { const c = ['#fbfbf8', '#f6d04d', '#e8f0fb', '#fbe3e8'][(door + lv + i) % 4]; K.B(g, 0.11, 0.16 - (lv === 3 ? 0.04 : 0), 0.09, M(c, { r: 0.4 }), -0.5 + i * 0.14, 0, 0); K.B(g, 0.112, 0.04, 0.092, M(['#2f6db5', '#3aa655', '#d33b2c'][(door + i) % 3]), -0.5 + i * 0.14, 0.05, 0); }
  }
  R.add('sm_dairy', 'dairy', dairy, { open: { type: 'toggle', labels: ['Open the fridge doors', 'Close the fridge doors'], full: true, apply(v, o, eng, opts) {
    snd(eng, opts, v ? 'door' : 'doorClose'); fDoors.forEach((pv, i) => tw(eng, pv.rotation, { y: v ? -1.25 : 0 }, 600 + i * 60, opts)); } } }, { say: 'the dairy case' });

  // ---------- deli counter (back right)
  const deli = K.G(r, 4.9, 0, -D / 2 + 0.75);
  K.B(deli, 3.8, 0.85, 0.9, K.m('#ffffff', { map: K.tex.wood('#8a5a36', '#7a4c2c', [4, 1]), r: 0.7 }), 0, 0, 0);
  K.B(deli, 3.82, 0.04, 0.95, M('#e9ecef', { mt: 0.3 }), 0, 0.85, 0);
  K.B(deli, 3.7, 0.03, 0.75, M('#f6f6f2'), 0, 0.89, -0.05);
  const front = K.P(deli, 3.76, 0.5, glassM, 0, 1.12, 0.36, 0, -0.35); front.castShadow = false;
  K.B(deli, 3.8, 0.03, 0.35, M('#e9ecef', { mt: 0.3 }), 0, 1.36, -0.25);
  K.B(deli, 3.9, 1.8, 0.05, K.m('#ffffff', { map: K.tex.tiles('#ffffff', '#d7dbdf', 6, [8, 3]), r: 0.4 }), 0, 0.85, -0.68);
  K.B(deli, 1.3, 0.36, 0.05, sign('deli', 320, 96, '#8a2b2b', '#ffffff', [['DELI', 62, 50]]), 0, 2.2, -0.64);
  done(deli);
  R.add('sm_deli', 'deli', deli, {}, { say: 'the deli counter' });
  const tray = (p, w, d) => K.B(p, w, 0.015, d, M('#ffffff', { r: 0.4 }), 0, 0, 0);
  const deliItem = (id, word, say, x, build, label) => { const g = K.G(r, 4.9 + x, 0.92, -D / 2 + 0.72); build(g); done(g); return R.add(id, word, g, { order: A.once(label, (o, eng) => bob(eng, g, 0.04, 1), { s: 'ding' }) }, { say }); };
  deliItem('sm_meat', 'meat', 'the meat', -1.45, g => { tray(g, 0.6, 0.45); for (let i = 0; i < 4; i++) { const sx = (i % 2 - 0.5) * 0.26, sz = (Math.floor(i / 2) - 0.5) * 0.2; K.S(g, 0.08, M('#f1e3d3', { r: 0.7 }), sx, 0.022, sz, 1.32, 0.16, 1.02, 14); K.S(g, 0.078, M('#a3262a', { r: 0.6 }), sx, 0.026, sz, 1.3, 0.18, 1, 14); } }, 'Ask for some meat');
  deliItem('sm_chicken', 'chicken', 'the chicken', -0.75, g => { tray(g, 0.6, 0.45); for (const cx of [-0.13, 0.13]) { const sk = M('#f0c9a8', { r: 0.6 }); K.S(g, 0.09, sk, cx, 0.07, 0, 0.95, 0.68, 1.2, 14); for (const s of [-1, 1]) { K.S(g, 0.034, sk, cx + s * 0.06, 0.05, 0.1, 0.8, 0.8, 1.6, 10); K.S(g, 0.016, M('#fbf2e6'), cx + s * 0.065, 0.05, 0.155, 1, 1, 1, 6); } } }, 'Ask for a chicken');
  deliItem('sm_fish', 'fish', 'the fish', 0.0, g => { K.B(g, 0.7, 0.04, 0.5, K.m('#ffffff', { map: K.tex.noise('#eef6fb', [2, 2], 0.12), r: 0.2 }), 0, 0, 0); for (let i = 0; i < 3; i++) { const z = (i - 1) * 0.14, fm = M('#aeb8c2', { mt: 0.55, r: 0.3 }); K.S(g, 0.05, fm, 0, 0.07, z, 3.0, 0.55, 0.85, 14); const tl = K.C(g, 0.0, 0.04, 0.07, fm, 0, 0, 0, 3); tl.rotation.z = -Math.PI / 2; tl.position.set(0.18, 0.07, z); K.S(g, 0.008, M('#111111'), -0.12, 0.08, z + 0.035, 1, 1, 1, 6); } }, 'Ask for some fish');
  deliItem('sm_ham', 'ham', 'the ham', 0.75, g => { tray(g, 0.6, 0.45); const hm = M('#e8939a', { r: 0.5 }); const lg = K.C(g, 0.07, 0.07, 0.3, hm, 0, 0, 0, 16); lg.rotation.z = Math.PI / 2; lg.position.set(-0.08, 0.085, -0.05); for (let i = 0; i < 5; i++) { const s = K.C(g, 0.065, 0.065, 0.006, hm, 0.12 + i * 0.03, 0.02 + i * 0.004, 0.1, 16); s.rotation.x = 0.2; } }, 'Ask for some sliced ham');
  deliItem('sm_cheese', 'cheese', 'the cheese', 1.45, g => { tray(g, 0.6, 0.45); const cm = M('#f2c94c', { r: 0.5 }); K.C(g, 0.15, 0.15, 0.11, cm, -0.08, 0.015, 0, 24); const wd = K.B(g, 0.14, 0.08, 0.08, cm, 0.17, 0.015, 0.07); wd.rotation.y = 0.5; for (let i = 0; i < 5; i++) K.S(g, 0.012, M('#d9a520'), -0.08 + Math.cos(i * 1.3) * 0.1, 0.07, Math.sin(i * 1.3) * 0.1 + 0.02, 1, 0.3, 1, 6); }, 'Ask for some cheese');

  // ---------- chest freezer (right)
  const FX = 5.7, FZ = -2.0, fz = K.G(r, FX, 0, FZ);
  const fzM = K.m('#f4f6f8', { r: 0.35, mt: 0.2 }), fzB = K.m('#2f6db5', { r: 0.5 });
  K.RB(fz, 1.05, 0.45, 4.0, 0.04, fzM, 0, 0, 0);
  for (const s of [-1, 1]) { K.B(fz, 0.065, 0.4, 4.0, fzM, s * 0.49, 0.45, 0); K.B(fz, 1.05, 0.4, 0.065, fzM, 0, 0.45, s * 1.97); K.B(fz, 0.01, 0.06, 4.0, fzB, s * 0.53, 0.62, 0); K.B(fz, 1.07, 0.06, 0.01, fzB, 0, 0.62, s * 2.005); }
  K.B(fz, 0.92, 0.02, 3.86, K.m('#cfe8f8', { e: '#dff2ff', ei: 0.4 }), 0, 0.45, 0);
  const lid1 = K.G(fz, 0, 0.86, -0.98), lid2 = K.G(fz, 0, 0.87, 0.98);
  for (const ld of [lid1, lid2]) { const gl = K.B(ld, 0.98, 0.012, 1.94, K.m('#dff1fb', { o: 0.22, r: 0.05 }), 0, 0, 0); gl.castShadow = false; gl.raycast = () => {}; K.B(ld, 1.0, 0.02, 0.04, frameM, 0, 0, 0.96); K.B(ld, 1.0, 0.02, 0.04, frameM, 0, 0, -0.96); K.merge(ld, [gl]); ld.userData.keep = true; }
  K.B(fz, 0.5, 0.3, 0.02, sign('frozen', 192, 128, '#2f6db5', '#ffffff', [['FROZEN', 40, 48], ['FOOD', 40, 92]], g => { g.strokeStyle = '#bfe3ff'; g.lineWidth = 3; for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(170 + Math.cos(i * 1.05) * 14, 20 + Math.sin(i * 1.05) * 14); g.lineTo(170 - Math.cos(i * 1.05) * 14, 20 - Math.sin(i * 1.05) * 14); g.stroke(); } }), 0, 0.15, 2.02);
  done(fz);
  R.add('sm_freezer', 'freezer', fz, { open: { type: 'toggle', labels: ['Open the freezer', 'Close the freezer'], full: true, apply(v, o, eng, opts) { snd(eng, opts, 'drawer'); tw(eng, lid1.position, { z: v ? 0.9 : -0.98 }, 600, opts); } } }, { say: 'the freezer' });
  const frozenOpen = () => R.objects.find(o => o.id === 'sm_freezer')?.st.open;
  const fItem = (id, word, say, z, make, nx, nz, labels) => {
    const g = K.G(r, FX, 0.47, FZ + z); let pick = null;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = (i - (nx - 1) / 2) * (0.8 / nx), zz = (j - (nz - 1) / 2) * (0.9 / nz);
      if (i === Math.floor(nx / 2) && j === 0) { pick = K.G(g, x, 0, zz); pick.userData.keep = true; make(pick, 0, 0, i + j); K.merge(flatten(pick), [], { vc: true }); }
      else make(g, x, zz, i + j);
    }
    done(g);
    return R.add(id, word, g, { take: A.take(pick, V3(pick.position.x, 0.75, pick.position.z), { labels, hide: true, needs: frozenOpen, needsMsg: 'closed' }) }, { say });
  };
  const icM = [art('ic1', '#f6c7d6', (g, w, h) => { circ(g, 48, 64, 40, '#e85f9c'); circ(g, 48, 64, 22, '#fbe3ec'); }, { w: 128, h: 128 }), art('ic2', '#6b3a1c', (g, w, h) => { circ(g, 48, 64, 40, '#a0602e'); circ(g, 48, 64, 22, '#e8c99a'); }, { w: 128, h: 128 }), art('ic3', '#f6efd8', (g, w, h) => { circ(g, 48, 64, 40, '#f2e6c8'); circ(g, 48, 64, 22, '#c9a26b'); }, { w: 128, h: 128 })];
  fItem('sm_icecream', 'ice-cream', 'the ice cream', -1.35, (g, x, z, k) => { K.C(g, 0.075, 0.065, 0.1, M('#ffffff', { r: 0.4 }), x, 0, z, 16); K.C(g, 0.078, 0.078, 0.02, icM[k % 3], x, 0.1, z, 16); }, 4, 3, ['Take the ice cream', 'Put the ice cream back']);
  const pizzaM = art('pizza', '#c0392b', (g, w, h) => { circ(g, 48, 64, 40, '#e3b56b'); circ(g, 48, 64, 33, '#d9442f'); for (let i = 0; i < 8; i++) circ(g, 48 + Math.cos(i * 0.8) * 20, 64 + Math.sin(i * 0.8) * 20, 6, i % 2 ? '#f2e6a0' : '#8a1f1f'); });
  fItem('sm_pizza', 'frozen-pizza', 'the frozen pizza', 0.0, (g, x, z) => { for (let k = 0; k < 3; k++) K.B(g, 0.28, 0.035, 0.28, pizzaM, x, k * 0.037, z); }, 3, 2, ['Take a frozen pizza', 'Put the pizza back']);
  const peasM = art('peas', '#2f8a3a', (g, w, h) => { for (let i = 0; i < 20; i++) circ(g, 14 + (i % 5) * 17, 44 + Math.floor(i / 5) * 17, 7, '#8fd16b'); rect(g, 0, 0, w, 24, '#bfe3ff'); g.strokeStyle = '#2f6db5'; g.lineWidth = 3; for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(48 + Math.cos(i * 1.05) * 9, 12 + Math.sin(i * 1.05) * 9); g.lineTo(48 - Math.cos(i * 1.05) * 9, 12 - Math.sin(i * 1.05) * 9); g.stroke(); } });
  fItem('sm_frozen', 'frozen-food', 'the frozen food', 1.3, (g, x, z) => { const b = K.RB(g, 0.18, 0.06, 0.26, 0.025, peasM, x, 0, z); b.scale.y = 0.9; }, 4, 3, ['Take a bag of frozen peas', 'Put the frozen food back']);

  // ---------- checkout lane 1
  const CX = 3.25, ck = K.G(r, CX, 0, 3.75);
  K.B(ck, 0.7, 0.86, 2.5, K.m('#ffffff', { map: K.tex.wood('#5a6772', '#52606b', [1, 3]), r: 0.6 }), 0, 0, 0);
  K.B(ck, 0.72, 0.04, 2.52, M('#e3e6e9', { mt: 0.2 }), 0, 0.86, 0);
  K.B(ck, 0.08, 0.06, 0.62, M('#c9cfd4'), -0.33, 0.9, 0.95);
  const laneLight = K.C(ck, 0.09, 0.09, 0.12, K.m('#3aa655', { e: '#3aa655', ei: 0 }), 0.3, 2.0, -1.2, 16);
  K.C(ck, 0.012, 0.012, 1.1, chromeM, 0.3, 0.9, -1.2, 6);
  K.B(ck, 0.004, 0.08, 0.08, sign('lane', 64, 64, '#ffffff', '#1d5c8f', [['1', 44, 34]]), 0.3, 1.82, -1.2).rotation.y = Math.PI / 2;
  laneLight.userData.keep = true;
  done(ck);
  R.add('sm_checkout', 'checkout', ck, { on: A.power(v => { laneLight.material.emissiveIntensity = v ? 1.4 : 0; }, { labels: ['Open the checkout', 'Close the checkout'] }) }, { say: 'the checkout' });
  R.startStates.sm_checkout = { on: true };
  const beltT = K.canvasTex('sm-belt', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#2b2b2b'); for (let i = 0; i < 4; i++) rect(g, 0, i * 16, w, 7, '#3b3b3b'); }, [1, 6]);
  const beltM = K.m('#ffffff', { map: beltT, r: 0.85 });
  const belt = K.G(r, CX - 0.08, 0.905, 3.2);
  K.B(belt, 0.48, 0.012, 1.35, beltM, 0, 0, 0);
  K.B(belt, 0.03, 0.04, 0.4, M('#e2554a'), 0.0, 0.012, 0.3);
  let beltOn = false;
  R.tick(dt => { if (beltOn) beltT.offset.y -= dt * 0.6; });
  R.add('sm_belt', 'conveyor-belt', belt, { on: A.power(v => { beltOn = v; }, { labels: ['Start the conveyor belt', 'Stop the conveyor belt'], s: 'click' }) }, { say: 'the conveyor belt' });
  const scn = K.G(r, CX - 0.05, 0.9, 4.15);
  K.B(scn, 0.4, 0.01, 0.3, K.m('#1c2530', { r: 0.1, mt: 0.3 }), 0, 0, 0);
  const laser = K.B(scn, 0.36, 0.004, 0.006, K.m('#ff2d2d', { e: '#ff2d2d', ei: 0.6 }), 0, 0.011, 0);
  K.B(scn, 0.06, 0.18, 0.3, M('#2b333b'), 0.22, 0, 0);
  laser.userData.keep = true;
  done(scn);
  R.add('sm_scanner', 'scanner', scn, { scan: A.once('Scan the barcode', (o, eng) => { if (!eng) return; laser.material.emissiveIntensity = 3; setTimeout(() => { laser.material.emissiveIntensity = 0.6; }, 400); }, { s: 'beep' }) }, { say: 'the scanner' });
  const reg = K.G(r, CX + 0.15, 0.9, 4.5);
  const regScr = screenTex(K, 'sm-reg', 256, 160, (g, w, h, total) => { rect(g, 0, 0, w, h, '#0f2a3d'); g.fillStyle = '#7fe0a7'; g.font = font(26, 700); g.textAlign = 'left'; g.fillText('Milk     $3.49', 16, 40); g.fillText('Cereal   $4.29', 16, 74); g.fillText('Apples   $2.10', 16, 108); g.fillStyle = '#ffffff'; g.fillText('TOTAL  ' + (total || '$9.88'), 16, 146); });
  regScr.draw();
  K.B(reg, 0.42, 0.12, 0.34, M('#2f363d', { r: 0.5 }), 0, 0, 0);
  const drawer = K.G(reg, 0, 0.0, 0); K.B(drawer, 0.38, 0.09, 0.3, M('#3d454d'), 0, 0.012, 0); K.B(drawer, 0.12, 0.02, 0.01, chromeM, 0, 0.05, -0.155);
  for (let i = 0; i < 4; i++) K.B(drawer, 0.07, 0.01, 0.12, M('#7fae72'), -0.13 + i * 0.085, 0.09, 0.0);
  drawer.userData.keep = true; K.merge(drawer, [], { vc: true });
  K.C(reg, 0.02, 0.02, 0.28, M('#2f363d'), 0.1, 0.12, 0.1, 8);
  const scr = K.G(reg, 0.1, 0.42, 0.1, -Math.PI / 2 + 0.3); K.B(scr, 0.3, 0.2, 0.03, M('#20262b'), 0, 0, 0);
  K.P(scr, 0.27, 0.17, K.m('#ffffff', { map: regScr.tex, basic: true }), 0, 0.1, 0.016);
  scr.userData.keep = true;
  K.B(reg, 0.22, 0.03, 0.12, M('#1f2428'), -0.05, 0.12, -0.05);
  done(reg);
  R.add('sm_register', 'cash-register', reg, { open: A.slide(drawer, 'x', 0.22, { labels: ['Open the cash register', 'Close the cash register'], s: 'ding' }) }, { say: 'the cash register', front: V3(-0.8, 0.55, 0.35) });
  const rc = K.G(r, CX + 0.15, 1.02, 4.32);
  K.B(rc, 0.12, 0.05, 0.08, M('#2f363d'), 0, 0, 0);
  const paper = K.G(rc, 0, 0.05, -0.02); K.B(paper, 0.075, 0.16, 0.002, art('receipt', '#ffffff', (g, w, h) => { g.fillStyle = '#555'; for (let i = 0; i < 12; i++) rect(g, 8, 10 + i * 10, 20 + (i * 13) % 50, 3, '#777'); rect(g, 8, h - 18, 60, 5, '#222'); }, { w: 64, h: 160 }), 0, 0, 0);
  paper.userData.keep = true; done(rc);
  R.add('sm_receipt', 'receipt', rc, { take: A.take(paper, V3(-0.4, 0.25, -0.2), { labels: ['Take the receipt', 'Put the receipt down'], hide: true, s: 'print' }) }, { say: 'the receipt' });
  const rd = K.G(r, CX - 0.52, 0, 4.25, -Math.PI / 2);
  K.C(rd, 0.012, 0.012, 1.0, chromeM, 0, 0, 0, 6); K.C(rd, 0.09, 0.1, 0.02, M('#3a3f44'), 0, 0, 0, 12);
  const term = K.G(rd, 0, 1.05, 0); term.rotation.x = -0.5;
  K.RB(term, 0.1, 0.16, 0.04, 0.012, M('#24292e', { r: 0.4 }), 0, 0, 0);
  const rdScr = screenTex(K, 'sm-pay', 128, 96, (g, w, h, ok) => { rect(g, 0, 0, w, h, ok ? '#1f8a43' : '#0f2a3d'); g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.font = font(ok ? 22 : 18, 800); g.fillText(ok ? 'APPROVED' : 'TAP / INSERT', w / 2, ok ? 56 : 44); if (!ok) { g.font = font(28); g.fillText('$9.88', w / 2, 78); } });
  rdScr.draw(false);
  K.P(term, 0.08, 0.06, K.m('#ffffff', { map: rdScr.tex, basic: true }), 0, 0.12, 0.021);
  for (let i = 0; i < 9; i++) K.B(term, 0.018, 0.012, 0.006, M('#c9cfd4'), -0.025 + (i % 3) * 0.025, 0.02 + Math.floor(i / 3) * 0.018, 0.021);
  term.userData.keep = true; K.merge(term, [term.children.find(m => m.material.map === rdScr.tex)]);
  done(rd);
  R.add('sm_reader', 'card-machine', rd, { pay: A.once('Tap to pay', (o, eng) => { rdScr.draw(true); setTimeout(() => rdScr.draw(false), 2500); }, { s: 'beep', reset: () => rdScr.draw(false) }) }, { say: 'the card reader', whole: term });
  const card = K.G(r, CX - 0.24, 0.905, 4.42);
  K.RB(card, 0.085, 0.003, 0.054, 0.004, art('card', '#1d5c8f', (g, w, h) => { rect(g, 0, 20, w, 12, '#0f2a3d'); rect(g, 10, 44, 20, 16, '#e3c35a'); for (let i = 0; i < 4; i++) rect(g, 10 + i * 20, 70, 16, 4, '#bcd3ea'); }, { w: 96, h: 64 }), 0, 0, 0);
  done(card);
  R.add('sm_card', 'credit-card', card, { pay: A.once('Pay with your card', (o, eng) => { if (!eng) return; eng.tween(card.position, { x: CX - 0.5, y: 1.15, z: 4.3 }, 500, () => { rdScr.draw(true); sound.one('beep'); setTimeout(() => { eng.tween(card.position, { x: CX - 0.24, y: 0.905, z: 4.42 }, 500); rdScr.draw(false); }, 1500); }); }, { s: 'whoosh' }) }, { say: 'the credit card' });
  const cash = K.G(r, CX - 0.23, 0.905, 4.6);
  for (let i = 0; i < 4; i++) { const b = K.B(cash, 0.155, 0.002, 0.066, art('bill', '#8fbf7a', (g, w, h) => { g.strokeStyle = '#3f6b3a'; g.lineWidth = 3; g.strokeRect(4, 4, w - 8, h - 8); circ(g, w / 2, h / 2, 14, '#c9e2b8'); g.fillStyle = '#3f6b3a'; g.font = font(18); g.fillText('20', 10, 24); }, { w: 128, h: 56 }), 0, i * 0.003, 0); b.rotation.y = i * 0.25; }
  done(cash);
  R.add('sm_money', 'money', cash, { pay: A.once('Pay in cash', (o, eng) => { if (!eng) return; eng.tween(cash.position, { x: CX + 0.15, y: 1.1 }, 500, () => setTimeout(() => eng.tween(cash.position, { x: CX - 0.23, y: 0.905 }, 500), 900)); }, { s: 'coin' }) }, { say: 'the money' });
  const coins = K.G(r, CX - 0.2, 0.905, 4.75);
  for (let i = 0; i < 6; i++) K.C(coins, 0.012, 0.012, 0.003, M(i % 2 ? '#c9a24a' : '#b8bcc0', { mt: 0.8, r: 0.3 }), 0, i * 0.0032, 0, 14);
  for (let i = 0; i < 3; i++) K.C(coins, 0.011, 0.011, 0.003, M('#c9a24a', { mt: 0.8, r: 0.3 }), 0.04 + i * 0.03, 0, 0.02 * i, 14);
  done(coins);
  R.add('sm_coins', 'coins', coins, { count: A.once('Count the coins', (o, eng) => bob(eng, coins, 0.03, 2), { s: 'coin' }) }, { say: 'the coins' });
  // bagging area at the end of the lane: two full grocery bags and a reusable bag on a hook
  const gro = K.G(r, CX - 0.05, 0.9, 4.8);
  for (const bx of [-0.14, 0.14]) {
    K.B(gro, 0.22, 0.3, 0.14, K.m('#ffffff', { map: K.tex.noise('#c9a26b', [1, 1], 0.08), r: 0.95 }), bx, 0, 0.12);
    K.C(gro, 0.028, 0.028, 0.3, M('#c98a3a'), bx - 0.04, 0.2, 0.12, 8).rotation.z = 0.25;
    K.S(gro, 0.05, M('#7fbe4c'), bx + 0.05, 0.31, 0.12, 1, 0.8, 1, 10);
  }
  done(gro);
  R.add('sm_groceries', 'groceries', gro, { take: A.take(gro, V3(CX - 0.8, 1.0, 5.4), { labels: ['Carry the groceries', 'Put the groceries down'] }) }, { say: 'the groceries' });
  const bag = K.G(r, CX + 0.37, 0.55, 4.95, Math.PI / 2);
  K.B(bag, 0.36, 0.34, 0.012, M('#3aa655', { r: 0.95 }), 0, 0, 0.03);
  K.T(bag, 0.08, 0.01, M('#2f8a43', { r: 0.95 }), 0, 0.36, 0.03, Math.PI, 0, 0);
  K.C(bag, 0.012, 0.012, 0.05, chromeM, 0, 0.42, 0.0, 6).rotation.x = Math.PI / 2;
  done(bag);
  R.add('sm_bag', 'bag', bag, { take: A.take(bag, V3(CX + 0.6, 0.9, 5.2), { labels: ['Take a reusable bag', 'Hang the bag back'], s: 'whoosh' }) }, { say: 'the reusable bag' });
  // impulse buys at the start of the lane: lollipops and gum
  const rack = K.G(r, CX - 0.55, 0, 2.55, -Math.PI / 2);
  cabinetBox(K, rack, 0, 0, 0, 0.6, 1.1, 0.3, '#d9dde1', { shelves: 2 });
  done(rack);
  const candy = K.G(r, CX - 0.55, 0.57, 2.55, -Math.PI / 2);
  for (let i = 0; i < 3; i++) { K.C(candy, 0.06, 0.05, 0.1, K.m('#ffffff', { o: 0.5, r: 0.1 }), -0.18 + i * 0.18, 0, 0, 12); for (let k = 0; k < 5; k++) { const a = k * 1.25; K.C(candy, 0.003, 0.003, 0.14, M('#ffffff'), -0.18 + i * 0.18 + Math.cos(a) * 0.02, 0.05, Math.sin(a) * 0.02, 4); K.S(candy, 0.022, M(['#e74c3c', '#f1c40f', '#9b59b6', '#2ecc71', '#e67e22'][(k + i) % 5], { r: 0.2 }), -0.18 + i * 0.18 + Math.cos(a) * 0.03, 0.2, Math.sin(a) * 0.03, 1, 1, 0.5, 10); } }
  done(candy);
  R.add('sm_candy', 'candy', candy, { take: A.once('Ask for a lollipop', (o, eng) => bob(eng, candy, 0.03, 1), { s: 'pop' }) }, { say: 'the candy' });
  const gum = K.G(r, CX - 0.55, 0.02, 2.55, -Math.PI / 2);
  for (let i = 0; i < 8; i++) K.B(gum, 0.06, 0.09, 0.018, art('gum', ['#2ecc71', '#e85f9c', '#3498db'][i % 3], (g, w, h) => { rect(g, 0, h * 0.4, w, h * 0.2, '#ffffff'); }, { w: 48, h: 96 }), -0.24 + i * 0.07, 0, 0.08);
  done(gum);
  R.add('sm_gum', 'chewing-gum', gum, { take: A.once('Take a pack of gum', (o, eng) => bob(eng, gum, 0.03, 1), { s: 'whoosh' }) }, { say: 'the chewing gum' });
  // self-checkout kiosk
  const sk = K.G(r, 5.9, 0, 3.7, -Math.PI / 2);
  K.B(sk, 0.6, 0.85, 0.5, M('#e9ecef', { r: 0.4 }), 0, 0, 0);
  K.B(sk, 0.5, 0.01, 0.35, K.m('#1c2530', { r: 0.1 }), 0, 0.85, 0.03);
  K.B(sk, 0.5, 0.04, 0.4, M('#d0d5da'), 0.6, 0.72, 0);
  K.C(sk, 0.012, 0.012, 0.4, chromeM, 0.6, 0.76, -0.18, 6);
  const skScr = screenTex(K, 'sm-self', 256, 192, (g, w, h, step) => { rect(g, 0, 0, w, h, '#ffffff'); rect(g, 0, 0, w, 40, '#2f7d4f'); g.fillStyle = '#ffffff'; g.font = font(22); g.textAlign = 'center'; g.fillText('Welcome!', w / 2, 28); g.fillStyle = '#1d2b36'; g.font = font(24, 700); g.fillText(step ? 'Scan your first item' : 'Touch to start', w / 2, 100); rect(g, 64, 130, 128, 40, step ? '#e6a23a' : '#2f7d4f'); g.fillStyle = '#ffffff'; g.font = font(20); g.fillText(step ? 'Pay' : 'Start', w / 2, 158); });
  skScr.draw(false);
  const sks = K.G(sk, 0, 1.2, -0.12); sks.rotation.x = -0.35; K.B(sks, 0.42, 0.32, 0.04, M('#24292e'), 0, 0, 0); K.P(sks, 0.38, 0.28, K.m('#ffffff', { map: skScr.tex, basic: true }), 0, 0.16, 0.021);
  K.C(sk, 0.03, 0.03, 0.3, M('#24292e'), 0, 0.85, -0.12, 8);
  sks.userData.keep = true;
  done(sk);
  R.add('sm_self', 'self-checkout', sk, { start: A.once('Touch the screen', () => { skScr.draw(true); }, { s: 'click', reset: () => skScr.draw(false) }) }, { say: 'the self-checkout' });

  // ---------- finish: merge the static pieces
  K.merge(flatten(deco), [], { vc: true });
  K.merge(flatten(crates));
  K.merge(flatten(filler), [], { vc: true });
  R.bounds = { minX: -W / 2 + 0.4, maxX: W / 2 - 0.4, minZ: -D / 2 + 0.4, maxZ: D / 2 - 0.4 };
}

// ================================================================ PLACES OUTSIDE THE HOUSE: shared helpers
// Drawing helpers for the places after the supermarket (restaurant, store, park, playroom).
function placeKit(K, key) {
  const { THREE } = K;
  // bring every mesh of a group (and of its sub-groups) up to the group itself, so it can be merged
  const flatten = grp => {
    grp.updateMatrixWorld(true);
    const list = [];
    const walk = n => { for (const c of n.children) { if (c.userData.keep || c.userData.isObj) continue; if (c.isMesh) { if (c.parent !== grp) list.push(c); } else if (!c.isLight) walk(c); } };
    walk(grp);
    for (const me of list) grp.attach(me);
    for (const c of [...grp.children]) if (!c.isMesh && !c.isLight && !c.userData.keep && !c.userData.isObj) grp.remove(c);
    return grp;
  };
  const done = g => K.merge(flatten(g), [], { vc: true, rm: !!K.rmMerge });
  const M = (c, o) => K.m(c, { r: 0.55, ...(o || {}) });
  const font = (s, w = 800) => `${w} ${s}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
  const rect = (g, x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const circ = (g, x, y, rr, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill(); };
  const art = (k, bg, draw, o = {}) => K.m('#ffffff', { map: K.canvasTex(key + '-' + k, o.w || 96, o.h || 128, (g, w, h) => { rect(g, 0, 0, w, h, bg); draw(g, w, h); }, o.rep), r: o.r ?? 0.55 });
  // a flat sign: lines of [text, size, y, weight]
  const sign = (k, w, h, bg, fg, lines, extra) => K.m('#ffffff', { map: K.canvasTex(key + 's-' + k, w, h, (g, W2, H2) => {
    rect(g, 0, 0, W2, H2, bg);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [t, size, y, wt] of lines) { g.font = font(size, wt); g.fillText(t, W2 / 2, y); }
    extra && extra(g, W2, H2);
  }), r: 0.6 });
  // a mesh from any geometry, with the kit's shadow rules
  const mesh = (p, geo, mat, x = 0, y = 0, z = 0) => {
    const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z);
    geo.computeBoundingSphere(); me.castShadow = K.shadows && geo.boundingSphere.radius > 0.09 && !mat.transparent; me.receiveShadow = K.shadows;
    if (p) p.add(me); return me;
  };
  return { flatten, done, M, font, rect, circ, art, sign, mesh };
}

// ================================================================ RESTAURANT
function restaurant(K0, R) {
  const K = liteKit(K0);
  const { THREE } = K, V3 = (x, y, z) => new THREE.Vector3(x, y, z), PI = Math.PI;
  const { flatten, done, M, font, rect, circ, art, sign, mesh } = placeKit(K, 'rs');
  R.lights('day', [-3, 8, 5]);
  R.cfg.p = 'rs';
  const r = R.root, W = 13, D = 12, H = 3.3;
  const checker = K.canvasTex('rs-checker', 128, 128, (g) => { for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) rect(g, i * 32, j * 32, 32, 32, (i + j) % 2 ? '#2f2b2a' : '#efe8dc'); });
  R.shell({ w: W, d: D, h: H, floor: K.m('#ffffff', { map: checker, r: 0.32 }), wall: K.m('#f3e5cc', { r: 0.9 }), ceil: K.m('#f2ece2', { r: 0.95 }), base: '#7b2f2a',
    windows: [{ side: 'front', c: -3.5, w: 3.8, y: 0.95, h: 1.4, view: 'city' },
      { side: 'left', c: -0.55, w: 3.4, y: 1.0, h: 1.3, view: 'city', n: 2, noObj: true },
      { side: 'front', c: 4.6, w: 2.0, y: 0.95, h: 1.3, view: 'city', n: 3, noObj: true }],
    openings: [{ side: 'front', a: 1.05, b: 2.15, lo: 0, hi: 2.3 }, { side: 'back', a: -0.55, b: 1.55, lo: 1.0, hi: 1.8 }, { side: 'back', a: 2.6, b: 3.5, lo: 0, hi: 2.15 }] });
  R.start = { pos: [1.6, 1.6, 5.0], from: [1.6, 1.6, 8.4], yaw: 0.42 };
  R.ambient = ['hum'];

  // ---------- materials and small tools
  const deco = K.G(r);   // static pieces, merged at the end
  const woodM = K.m('#ffffff', { map: K.tex.wood('#9a6a45', '#8a5d3b', [1, 1]), r: 0.6 });
  const darkWood = M('#5a3826', { r: 0.6 });
  const metalM = K.m('#3a3a3c', { r: 0.4, mt: 0.6 });
  const chromeM = K.m('#cfd3d6', { mt: 0.85, r: 0.25 });
  const steelM = K.m('#b9bec3', { mt: 0.7, r: 0.35 });
  const plateM = M('#fbfaf6', { r: 0.25 });
  const bowlM = K.m('#fbfaf6', { r: 0.25, side: true });
  const glassM = K.m('#e6f3fa', { o: 0.3, r: 0.05, side: true });
  const redM = M('#b5352e', { r: 0.4 });
  const TY = 0.76, CY = 0.766;   // table top, and the top of a tablecloth
  const plate = (p, x, y, z, rr = 0.12) => { K.C(p, rr, rr * 0.82, 0.016, plateM, x, y, z, 20); return y + 0.016; };
  const bowl = (p, x, y, z, rr = 0.08, h = 0.06, mat = bowlM) => { K.C(p, rr, rr * 0.6, h, mat, x, y, z, 18, true); K.C(p, rr * 0.6, rr * 0.6, 0.004, mat, x, y, z, 12); };
  const glass = (p, x, y, z, rr = 0.034, h = 0.12) => { K.C(p, rr, rr * 0.85, h, glassM, x, y, z, 14, true); K.C(p, rr * 0.85, rr * 0.85, 0.006, glassM, x, y, z, 12); };
  // a liquid level that can rise: a unit-high cylinder inside a group scaled on y
  const level = (p, x, y, z, rr, mat, v) => { const g = K.G(p, x, y, z); K.C(g, rr, rr * 0.86, 1, mat, 0, 0, 0, 14); g.scale.y = v; g.userData.keep = true; return g; };
  const straw = (p, x, y, z, len = 0.2, c = '#d6312a', tilt = 0.18) => { const s = K.C(p, 0.0045, 0.0045, len, K.m('#ffffff', { map: K.tex.stripes('#ffffff', c, [1, 4]), r: 0.4 }), x, y, z, 6); s.rotation.z = tilt; return s; };
  const table = (p, x, z, w, d) => {
    const g = K.G(p, x, 0, z);
    K.B(g, w, 0.04, d, woodM, 0, 0.72, 0);
    if (w > 1.05 || d > 1.05) { for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.B(g, 0.05, 0.72, 0.05, darkWood, a * (w / 2 - 0.08), 0, b * (d / 2 - 0.08)); }
    else { K.C(g, 0.045, 0.045, 0.7, metalM, 0, 0.02, 0, 12); K.C(g, 0.26, 0.3, 0.03, metalM, 0, 0, 0, 16); }
    return g;
  };
  const gingham = (key, c) => K.m('#ffffff', { map: K.canvasTex('rs-cloth' + key, 64, 64, (g, w, h) => {
    rect(g, 0, 0, w, h, '#ffffff'); g.globalAlpha = 0.5; for (let i = 0; i < 8; i += 2) { rect(g, i * 8, 0, 8, h, c); rect(g, 0, i * 8, w, 8, c); }
    g.globalAlpha = 1; for (let i = 0; i < 8; i += 2) for (let j = 0; j < 8; j += 2) rect(g, i * 8, j * 8, 8, 8, c);
  }, [3, 3]), r: 0.85 });
  const cloth = (p, x, z, w, d, mat) => {
    const g = K.G(p, x, 0, z);
    K.Bs(g, w + 0.1, 0.006, d + 0.1, mat, 0, 0.76, 0);
    for (const s of [-1, 1]) { K.Bs(g, w + 0.1, 0.22, 0.006, mat, 0, 0.545, s * (d / 2 + 0.05)); K.Bs(g, 0.006, 0.22, d + 0.1, mat, s * (w / 2 + 0.05), 0.545, 0); }
    return g;
  };
  // knife, fork and spoon lying along z, handle towards +z
  const fork = (p, x, y, z) => { const g = K.G(p, x, y, z); K.Bs(g, 0.012, 0.004, 0.12, chromeM, 0, 0, 0.03); K.Bs(g, 0.022, 0.004, 0.035, chromeM, 0, 0, -0.045); for (let i = 0; i < 4; i++) K.Bs(g, 0.003, 0.004, 0.035, chromeM, -0.009 + i * 0.006, 0, -0.08); return g; };
  const knife = (p, x, y, z) => { const g = K.G(p, x, y, z); K.Bs(g, 0.014, 0.008, 0.09, M('#2f2f31', { r: 0.5 }), 0, 0, 0.05); K.Bs(g, 0.016, 0.003, 0.12, chromeM, 0, 0.002, -0.055); return g; };
  const spoon = (p, x, y, z) => { const g = K.G(p, x, y, z); K.Bs(g, 0.01, 0.004, 0.12, chromeM, 0, 0, 0.03); K.S(g, 0.02, chromeM, 0, 0.004, -0.055, 1, 0.25, 1.4, 10); return g; };
  const setting = (p, x, z, flip, matC = '#f4efe2') => {   // a place setting for decoration: placemat, plate, fork, knife, glass
    const s = flip ? -1 : 1, y = p.userData.cy ?? TY;
    K.Bs(p, 0.42, 0.003, 0.3, M(matC, { r: 0.9 }), x, y, z);
    plate(p, x, y + 0.003, z, 0.11);
    const f = fork(p, x - 0.17 * s, y + 0.003, z); f.rotation.y = flip ? PI : 0;
    const k = knife(p, x + 0.17 * s, y + 0.003, z); k.rotation.y = flip ? PI : 0;
    glass(p, x + 0.2 * s, y, z - 0.2 * s);
  };
  const chairs = (p, list) => { for (const [x, z, ry] of list) chairMesh(K, p, x, z, ry, '#7a4a2e'); };

  // ---------- the building: wainscot, pendants, door, outside
  const panelM = M('#8c5a3c', { r: 0.6 }), railM = M('#7b2f2a', { r: 0.45 });
  const wains = (x1, x2, z1, z2) => {   // a lower wood panel along a wall, with a red rail on top
    const along = Math.abs(x2 - x1) > Math.abs(z2 - z1), len = along ? x2 - x1 : z2 - z1, cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
    K.Bs(deco, along ? len : 0.02, 0.8, along ? 0.02 : len, panelM, cx, 0, cz);
    K.Bs(deco, along ? len : 0.045, 0.05, along ? 0.045 : len, railM, cx, 0.8, cz);
  };
  wains(-6.5, 2.6, -5.99, -5.99); wains(3.5, 6.5, -5.99, -5.99);
  wains(-6.49, -6.49, -6, 6); wains(6.49, 6.49, -6, 6);
  wains(-6.5, 1.05, 5.99, 5.99); wains(2.15, 6.5, 5.99, 5.99);
  // pendant lamps over the tables
  const shadeM = M('#2f5d4a', { r: 0.4 }), bulbM = K.m('#fff1c9', { basic: true });
  for (const [x, z] of [[-1.6, 2.6], [2.3, 0.6], [-1.6, -1.65], [-1.6, -0.75], [2.3, -2.6], [-4.3, 4.1], [-5.85, -2.1], [-5.85, 1.0]]) {
    K.C(deco, 0.006, 0.006, 0.8, metalM, x, H - 0.8, z, 5);
    K.C(deco, 0.05, 0.2, 0.17, shadeM, x, H - 0.97, z, 16);
    K.S(deco, 0.05, bulbM, x, H - 0.98, z, 1, 1, 1, 10);
  }
  R.ceilingLight(0.4, 2.2, { i: 9, dist: 13, color: '#ffe6c2' });
  R.lightSwitch(0.75, 1.25, D / 2 - 0.012, PI);
  R.startStates = { rs_light: { on: true } };
  // glass front door
  const frameM = M('#2c2c2e', { r: 0.4, mt: 0.4 });
  K.Bs(deco, 0.06, 2.3, 0.14, frameM, 1.02, 0, D / 2); K.Bs(deco, 0.06, 2.3, 0.14, frameM, 2.18, 0, D / 2); K.Bs(deco, 1.22, 0.08, 0.14, frameM, 1.6, 2.26, D / 2);
  const dPivot = K.G(r, 1.08, 0, D / 2 - 0.02);
  K.Bs(dPivot, 1.04, 0.1, 0.05, frameM, 0.52, 0, 0); K.Bs(dPivot, 1.04, 0.1, 0.05, frameM, 0.52, 2.12, 0);
  K.Bs(dPivot, 0.06, 2.22, 0.05, frameM, 0.03, 0, 0); K.Bs(dPivot, 0.06, 2.22, 0.05, frameM, 1.01, 0, 0);
  const dGlass = K.P(dPivot, 0.92, 2.02, K.m('#d6ecfb', { o: 0.18, r: 0.05 }), 0.52, 1.11, 0); dGlass.castShadow = false;
  const bar = K.C(dPivot, 0.014, 0.014, 0.7, chromeM, 0.52, 1.0, -0.06, 8); bar.rotation.z = PI / 2;
  K.Bs(dPivot, 0.3, 0.12, 0.004, sign('hours', 150, 60, '#ffffff', '#7b2f2a', [['OPEN', 26, 22], ['7am – 10pm', 14, 46, 600]]), 0.75, 1.45, 0.027);
  K.merge(dPivot, [dGlass]);
  R.add('rs_door', 'door', dPivot, { open: A.hinge(dPivot, 'y', 1.45, { s: 'door' }) }, { say: 'the door', focus: dGlass });
  R.entryDoor = 'rs_door';
  const outside = K.G(r);
  K.P(outside, 30, 7, K.m('#ffffff', { map: K.tex.noise('#b7b4ac', [10, 3], 0.05), r: 0.95 }), 0, -0.004, D / 2 + 3.5, 0, -PI / 2);
  K.P(outside, 40, 14, K.m('#ffffff', { basic: true, map: K.tex.sky('#8cc4f2', '#e6f2fb', 'city') }), 0, 5, D / 2 + 7, PI);
  K.B(outside, 3.2, 0.6, 0.08, sign('front', 480, 90, '#7b2f2a', '#ffe6a8', [['SUNNY TABLE', 52, 46]]), 1.6, 2.6, D / 2 + 0.16);
  K.merge(outside);

  // ---------- entrance: wait sign, host stand, booster seats, bench, coat rack, plant
  const ws = K.G(r, 0.55, 0, 4.6);
  K.C(ws, 0.17, 0.2, 0.03, metalM, 0, 0, 0, 16); K.C(ws, 0.014, 0.014, 1.08, chromeM, 0, 0.03, 0, 8);
  K.B(ws, 0.46, 0.6, 0.025, frameM, 0, 1.05, 0);
  K.P(ws, 0.42, 0.56, sign('wait', 210, 280, '#fdf8ee', '#7b2f2a', [['PLEASE', 34, 58], ['WAIT TO BE', 32, 112], ['SEATED', 40, 164], ['Thank you!', 20, 232, 600]], g => { rect(g, 30, 196, 150, 3, '#c8a35a'); }), 0, 1.35, 0.014);
  done(ws);
  R.add('rs_wait', 'wait-to-be-seated', ws, {}, { say: 'the sign', labelY: 1.75, front: V3(-0.45, 0.2, 1) }); // read from the entrance side, clear of the open entrance door
  const host = K.G(r, 3.0, 0, 4.55);
  K.B(host, 0.62, 1.04, 0.46, darkWood, 0, 0, 0);
  K.B(host, 0.5, 0.8, 0.01, panelM, 0, 0.12, 0.232);
  K.B(host, 0.68, 0.04, 0.52, woodM, 0, 1.04, 0);
  for (let i = 0; i < 4; i++) K.B(host, 0.22, 0.012, 0.3, M(i % 2 ? '#6e1f1c' : '#7b2f2a', { r: 0.5 }), -0.15, 1.08 + i * 0.013, -0.04);
  const lamp = K.G(host, 0.22, 1.08, -0.15); K.C(lamp, 0.05, 0.06, 0.02, metalM, 0, 0, 0, 10); K.C(lamp, 0.006, 0.006, 0.25, metalM, 0, 0.02, 0, 6); K.C(lamp, 0.03, 0.07, 0.08, shadeM, 0, 0.25, 0, 12);
  done(host);
  R.add('rs_host', 'host-stand', host, {}, { say: 'the host stand' });
  // booster seats stacked by the host stand; the top one goes on a chair
  const boosterOne = (p, y) => {
    const g = K.G(p, 0, y, 0), bm = M('#9aa3ab', { r: 0.5 });
    K.RB(g, 0.32, 0.1, 0.32, 0.03, bm, 0, 0, 0); K.RB(g, 0.32, 0.16, 0.04, 0.015, bm, 0, 0.08, -0.14);
    for (const s of [-1, 1]) K.RB(g, 0.04, 0.08, 0.28, 0.015, bm, s * 0.14, 0.08, 0);
    K.Bs(g, 0.2, 0.006, 0.16, M('#e9edf0'), 0, 0.1, 0.02);
    return g;
  };
  const boost = K.G(r, 3.62, 0, 4.72);
  boosterOne(boost, 0); boosterOne(boost, 0.1);
  const topBoost = boosterOne(boost, 0.2); topBoost.userData.keep = true; K.merge(topBoost);
  done(boost);
  R.add('rs_booster', 'booster-seat', boost, { take: A.take(topBoost, V3(-1.6 - 3.62, 0.5, 1.8 - 4.72), { labels: ['Put the booster seat on the chair', 'Take the booster seat off'], s: 'whoosh' }) }, { say: 'the booster seat' });
  // crayons for the kids, on the host stand
  const cray = K.G(r, 3.12, 1.08, 4.48);
  K.B(cray, 0.1, 0.022, 0.065, art('crayons', '#f1c232', (g, w, h) => { rect(g, 0, h * 0.35, w, h * 0.3, '#2e7d32'); g.fillStyle = '#ffffff'; g.font = font(13); g.textAlign = 'center'; g.fillText('CRAYONS', w / 2, h * 0.55); }, { w: 96, h: 64 }), 0, 0, 0);
  ['#d32f2f', '#1e88e5', '#43a047', '#fdd835', '#8e24aa'].forEach((c, i) => { const cr = K.C(cray, 0.005, 0.005, 0.11, M(c, { r: 0.6 }), -0.035 + i * 0.017, 0.012, 0.0, 6); cr.rotation.x = PI / 2; cr.position.z = -0.02 - (i % 2) * 0.015; });
  done(cray);
  R.add('rs_crayons', 'crayons', cray, { take: A.take(cray, V3(-1.2, CY, 2.25), { labels: ['Give the kids the crayons', 'Put the crayons back'], rot: { x: 0, y: 0.4, z: 0 } }) }, { say: 'the crayons' });
  const bench = K.G(r, 4.6, 0, 5.5);
  K.B(bench, 1.8, 0.06, 0.44, woodM, 0, 0.4, -0.02); K.RB(bench, 1.76, 0.07, 0.4, 0.03, M('#a8322d', { r: 0.4 }), 0, 0.46, -0.02);
  K.B(bench, 1.8, 0.5, 0.06, woodM, 0, 0.5, 0.2);
  for (const x of [-0.82, 0.82]) for (const z of [-0.18, 0.15]) K.B(bench, 0.06, 0.4, 0.06, darkWood, x, 0, z);
  done(bench);
  R.add('rs_bench', 'bench', bench, {}, { say: 'the bench' });
  const rack = K.G(r, 6.05, 0, 5.45);
  K.C(rack, 0.2, 0.22, 0.03, darkWood, 0, 0, 0, 14); K.C(rack, 0.02, 0.02, 1.75, darkWood, 0, 0.03, 0, 8);
  for (let i = 0; i < 4; i++) { const hk = K.C(rack, 0.008, 0.008, 0.16, darkWood, Math.cos(i * 1.57) * 0.06, 1.66, Math.sin(i * 1.57) * 0.06, 6); hk.rotation.set(Math.sin(i * 1.57) * 0.9, 0, -Math.cos(i * 1.57) * 0.9); }
  K.RB(rack, 0.36, 0.7, 0.12, 0.05, M('#3b5b7a', { r: 0.8 }), 0.1, 0.95, 0.0);
  K.C(rack, 0.1, 0.11, 0.06, M('#5b4636', { r: 0.8 }), -0.08, 1.74, 0.02, 14); K.C(rack, 0.16, 0.16, 0.008, M('#5b4636', { r: 0.8 }), -0.08, 1.74, 0.02, 16);
  done(rack);
  R.add('rs_coatrack', 'coat-rack', rack, {}, { say: 'the coat rack' });
  R.add('rs_plant', 'plant', plant(K, r, -0.5, 0, 5.5, 1.3, '#7b2f2a'), {}, { say: 'the plant' });
  const clock = K.G(r, -6.47, 2.4, 3.4);
  const clockTex = K.canvasTex('rs-clock', 128, 128, (g, w) => {
    circ(g, 64, 64, 62, '#fdfaf2'); g.fillStyle = '#2b2b2b';
    for (let i = 0; i < 12; i++) { const a = i * PI / 6; g.fillRect(64 + Math.sin(a) * 50 - 2, 64 - Math.cos(a) * 50 - 5, 4, 10); }
    g.strokeStyle = '#2b2b2b'; g.lineCap = 'round'; g.lineWidth = 6; g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + 26, 64 - 14); g.stroke();
    g.lineWidth = 4; g.beginPath(); g.moveTo(64, 64); g.lineTo(64 - 4, 64 - 46); g.stroke(); circ(g, 64, 64, 5, '#b5352e');
  });
  const face = K.C(clock, 0.2, 0.2, 0.03, K.m('#ffffff', { map: clockTex, r: 0.4 }), 0.02, 0, 0, 24); face.rotation.z = -PI / 2;
  K.T(clock, 0.2, 0.018, M('#7b2f2a', { r: 0.4 }), 0.035, 0, 0, PI * 2, 0, PI / 2);
  done(clock);
  R.add('rs_clock', 'clock', clock, {}, { say: 'the clock', front: V3(1, 0.1, 0.3) });

  // ---------- booth 1 (a family lunch): burger, fries, sauces, milkshake, kids' menu, high chair, bib
  const vinylM = M('#a8322d', { r: 0.35 }), vinylDark = M('#7f2420', { r: 0.45 });
  const booth = (id, zc) => {
    const g = K.G(r, -5.85, 0, zc);
    K.B(g, 1.2, 0.04, 0.78, woodM, 0, 0.72, 0);
    K.C(g, 0.045, 0.045, 0.7, metalM, 0.35, 0.02, 0, 12); K.C(g, 0.2, 0.24, 0.03, metalM, 0.35, 0, 0, 14);
    for (const s of [-1, 1]) {
      K.B(g, 1.25, 0.4, 0.5, vinylDark, 0, 0, s * 0.72);
      K.RB(g, 1.25, 0.1, 0.52, 0.04, vinylM, 0, 0.4, s * 0.72);
      K.RB(g, 1.25, 0.72, 0.14, 0.05, vinylM, 0, 0.45, s * 1.0);
      K.B(g, 1.27, 0.05, 0.18, woodM, 0, 1.17, s * 1.0);
    }
    done(g);
    return R.add(id, 'booth', g, {}, { say: 'the booth' });
  };
  booth('rs_booth', -2.1); booth('rs_booth2', 1.0);
  const hc = K.G(r, -4.98, 0, -2.1, -PI / 2), hcM = M('#f4efe6', { r: 0.5 });
  for (const [a, b] of [[-0.16, -0.15], [0.16, -0.15], [-0.16, 0.15], [0.16, 0.15]]) { const l = K.C(hc, 0.014, 0.018, 0.56, hcM, a, 0, b, 8); l.rotation.set(b * 0.5, 0, -a * 0.5); }
  K.RB(hc, 0.36, 0.05, 0.34, 0.02, hcM, 0, 0.55, 0); K.RB(hc, 0.36, 0.45, 0.04, 0.02, hcM, 0, 0.6, -0.16);
  for (const s of [-1, 1]) K.B(hc, 0.03, 0.03, 0.3, hcM, s * 0.17, 0.75, 0);
  K.RB(hc, 0.46, 0.03, 0.3, 0.012, M('#e9e2d6', { r: 0.4 }), 0, 0.77, 0.26);
  K.B(hc, 0.3, 0.02, 0.1, hcM, 0, 0.22, 0.2);
  done(hc);
  R.add('rs_highchair', 'high-chair', hc, {}, { say: 'the high chair' });
  const bib = K.G(r, -5.24, 0.8, -2.1, 0.4);
  K.RB(bib, 0.16, 0.006, 0.19, 0.03, art('bib', '#8fc9e8', (g, w, h) => { rect(g, 0, 0, w, 10, '#ffffff'); circ(g, w / 2, h * 0.55, 20, '#fdd835'); circ(g, w / 2 + 14, h * 0.45, 9, '#fdd835'); circ(g, w / 2 + 17, h * 0.43, 2, '#333'); rect(g, w / 2 + 22, h * 0.46, 8, 4, '#f57c00'); }), 0, 0, 0);
  done(bib);
  R.add('rs_bib', 'bib', bib, { take: A.take(bib, V3(-5.24, 1.2, -2.1), { labels: ['Put on the bib', 'Take off the bib'], s: 'whoosh', hide: true }) }, { say: 'the bib' });
  const bun = M('#d4914a', { r: 0.6 });
  const burgerOn = (p, x, y, z) => {
    K.S(p, 0.062, bun, x, y + 0.018, z, 1, 0.32, 1, 14);
    K.C(p, 0.064, 0.064, 0.022, M('#5a3420', { r: 0.85 }), x, y + 0.026, z, 16);
    const ch = K.Bs(p, 0.11, 0.006, 0.11, M('#f3c33a', { r: 0.5 }), x, y + 0.048, z); ch.rotation.y = 0.6;
    K.C(p, 0.058, 0.058, 0.007, M('#d23a2f', { r: 0.5 }), x, y + 0.054, z, 14);
    K.S(p, 0.07, M('#6db33f', { r: 0.7 }), x, y + 0.064, z, 1, 0.09, 1, 12);
    K.S(p, 0.064, bun, x, y + 0.066, z, 1, 0.62, 1, 14);
    for (let i = 0; i < 9; i++) { const a = i * 2.4, rr = 0.012 + (i % 3) * 0.013; const s = K.S(p, 0.004, M('#f6ecd0'), x + Math.cos(a) * rr, y + 0.066 + 0.0397 * Math.sqrt(1 - (rr / 0.064) ** 2), z + Math.sin(a) * rr, 1.6, 0.6, 1, 6); s.rotation.y = a; }
  };
  const bg = K.G(r, -5.95, TY, -2.27);
  plate(bg, 0, 0, 0); burgerOn(bg, 0, 0.016, 0); K.S(bg, 0.012, M('#4f7f2f'), 0.07, 0.025, 0.05, 2.4, 0.8, 1, 8);
  done(bg);
  R.add('rs_burger', 'burger', bg, { eat: A.once('Take a bite of the burger', (o, eng) => bob(eng, bg, 0.03, 1), { s: 'pop' }) }, { say: 'the burger' });
  const fr = K.G(r, -5.68, TY, -2.32);
  const holder = K.C(fr, 0.06, 0.044, 0.09, art('fries', '#d6312a', (g, w, h) => { rect(g, 0, h * 0.4, w, 10, '#ffd54f'); }, { w: 64, h: 64 }), 0, 0, 0, 4); holder.rotation.y = PI / 4;
  const fryM = M('#f2c14e', { r: 0.7 });
  for (let i = 0; i < 16; i++) { const f = K.Bs(fr, 0.011, 0.11, 0.011, fryM, ((i % 4) - 1.5) * 0.018, 0.04 + (i % 3) * 0.012, (Math.floor(i / 4) - 1.5) * 0.016); f.rotation.set((i % 3 - 1) * 0.18, 0, ((i * 7) % 5 - 2) * 0.09); }
  done(fr);
  R.add('rs_fries', 'french-fries', fr, { eat: A.once('Eat a french fry', (o, eng) => bob(eng, fr, 0.03, 1), { s: 'pop' }) }, { say: 'the french fries' });
  const squeeze = (id, word, say, x, z, c, cap, label, txt) => {
    const g = K.G(r, x, TY, z);
    K.C(g, 0.027, 0.03, 0.12, M(c, { r: 0.3 }), 0, 0, 0, 12);
    K.C(g, 0.0275, 0.0305, 0.05, art(label, c, (g2, w, h) => { rect(g2, 0, 10, w, h - 20, '#ffffff'); g2.fillStyle = c; g2.font = font(17); g2.textAlign = 'center'; g2.fillText(txt, w / 2, h / 2 + 6); }, { w: 96, h: 48 }), 0, 0.04, 0, 12);
    K.C(g, 0.008, 0.024, 0.035, M(cap, { r: 0.4 }), 0, 0.12, 0, 10);
    K.C(g, 0.003, 0.006, 0.015, M(cap, { r: 0.4 }), 0, 0.155, 0, 6);
    done(g);
    return R.add(id, word, g, { squeeze: A.once('Squeeze the ' + say.replace('the ', ''), (o, eng) => { if (eng) wiggle(eng, g, 'x', 0.35, 2, 110); }, { s: 'squeak' }) }, { say });
  };
  squeeze('rs_ketchup', 'ketchup', 'the ketchup', -6.33, -2.27, '#c9271f', '#c9271f', 'ketchup', 'KETCHUP');
  squeeze('rs_mustard', 'mustard', 'the mustard', -6.33, -2.12, '#f1c40f', '#f1c40f', 'mustard', 'MUSTARD');
  squeeze('rs_mayo', 'mayonnaise', 'the mayonnaise', -6.33, -1.97, '#f4efe2', '#4a7fc1', 'mayo', 'MAYO');
  const shake = K.G(r, -5.52, TY, -1.88);
  glass(shake, 0, 0, 0, 0.042, 0.17);
  K.C(shake, 0.038, 0.032, 0.15, M('#f2a7b8', { r: 0.6 }), 0, 0.006, 0, 14);
  K.S(shake, 0.04, M('#ffffff', { r: 0.8 }), 0, 0.17, 0, 1, 0.75, 1, 12);
  K.S(shake, 0.013, M('#c4142b', { r: 0.25 }), 0, 0.205, 0, 1, 1, 1, 8);
  straw(shake, 0.015, 0.1, 0, 0.26, '#e85f9c', -0.2);
  done(shake);
  R.add('rs_milkshake', 'milkshake', shake, { drink: A.once('Drink the milkshake', (o, eng) => bob(eng, shake, 0.03, 1), { s: 'pop' }) }, { say: 'the milkshake' });
  const km = K.G(r, -5.96, TY, -1.9, 0.08);
  K.Bs(km, 0.22, 0.004, 0.15, art('kidsmenu', '#fff7e0', (g, w, h) => {
    rect(g, 0, 0, w, 26, '#43a047'); g.fillStyle = '#ffffff'; g.font = font(17); g.textAlign = 'center'; g.fillText("KIDS' MENU", w / 2, 19);
    g.fillStyle = '#2b2b2b'; g.font = font(11, 700); g.textAlign = 'left';
    ['Mini burger', 'Mac & cheese', 'Chicken nuggets', 'Grilled cheese'].forEach((t, i) => g.fillText('• ' + t, 8, 46 + i * 16));
    circ(g, w - 26, 70, 14, '#e53935'); circ(g, w - 44, 92, 12, '#1e88e5'); circ(g, w - 18, 104, 11, '#fdd835');
  }, { w: 160, h: 112 }), 0, 0, 0);
  done(km);
  R.add('rs_kidsmenu', 'kids-menu', km, { open: A.once("Read the kids' menu", (o, eng) => bob(eng, km, 0.05, 1), { s: 'whoosh' }) }, { say: "the kids' menu" });

  // ---------- booth 2 (breakfast): pancakes, syrup, waffles, omelet, bacon, smoothie, hot chocolate
  const pc = K.G(r, -5.95, TY, 0.84);
  plate(pc, 0, 0, 0);
  for (let i = 0; i < 4; i++) K.C(pc, 0.078 - i * 0.002, 0.08 - i * 0.002, 0.017, M('#d7a05e', { r: 0.7 }), (i % 2) * 0.004, 0.016 + i * 0.017, 0, 18);
  K.C(pc, 0.074, 0.074, 0.004, M('#8a4512', { r: 0.15 }), 0.004, 0.084, 0, 18);
  for (let i = 0; i < 3; i++) K.S(pc, 0.012, M('#8a4512', { r: 0.15 }), Math.cos(i * 2.2) * 0.07, 0.06 - i * 0.01, Math.sin(i * 2.2) * 0.07, 1, 1.8, 1, 6);
  K.Bs(pc, 0.03, 0.016, 0.03, M('#f6dd84', { r: 0.4 }), 0, 0.09, 0);
  done(pc);
  R.add('rs_pancakes', 'pancakes', pc, { eat: A.once('Cut the pancakes', (o, eng) => bob(eng, pc, 0.02, 1), { s: 'click' }) }, { say: 'the pancakes' });
  const sy = K.G(r, -6.3, TY, 0.84);
  K.C(sy, 0.03, 0.034, 0.1, M('#a04f16', { r: 0.15 }), 0, 0, 0, 12);
  K.C(sy, 0.0345, 0.0345, 0.04, art('syrup', '#f4ead2', (g, w, h) => { g.fillStyle = '#7b2f2a'; g.font = font(13); g.textAlign = 'center'; g.fillText('MAPLE', w / 2, 20); g.fillText('SYRUP', w / 2, 38); }, { w: 96, h: 48 }), 0, 0.025, 0, 12);
  K.C(sy, 0.012, 0.03, 0.025, M('#a04f16', { r: 0.15 }), 0, 0.1, 0, 10); K.C(sy, 0.013, 0.013, 0.02, M('#2f2f31'), 0, 0.125, 0, 8);
  K.T(sy, 0.022, 0.006, M('#a04f16', { r: 0.15 }), 0.033, 0.08, 0, PI, 0, 0).rotation.z = -PI / 2;
  done(sy);
  R.add('rs_syrup', 'syrup', sy, { pour: A.once('Pour syrup on the pancakes', (o, eng) => { if (eng) wiggle(eng, sy, 'x', 0.5, 2, 160); }, { s: 'pour' }) }, { say: 'the syrup' });
  const wf = K.G(r, -5.95, TY, 1.2);
  plate(wf, 0, 0, 0);
  const wfM = K.m('#ffffff', { map: K.canvasTex('rs-waffle', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#d9a25a'); for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) rect(g, 3 + i * 12.5, 3 + j * 12.5, 8, 8, '#b97f3a'); }), r: 0.7 });
  for (const [x, ry] of [[-0.03, 0.2], [0.035, -0.35]]) { const w = K.Bs(wf, 0.1, 0.02, 0.1, wfM, x, 0.016 + (x > 0 ? 0.02 : 0), 0); w.rotation.y = ry; }
  for (let i = 0; i < 3; i++) K.S(wf, 0.014, M('#d5222c', { r: 0.4 }), -0.02 + i * 0.02, 0.07, 0.02 - i * 0.01, 1, 1.2, 1, 8);
  K.S(wf, 0.022, M('#ffffff', { r: 0.8 }), 0.03, 0.065, -0.02, 1, 0.7, 1, 10);
  done(wf);
  R.add('rs_waffle', 'waffles', wf, {}, { say: 'the waffles' });
  const om = K.G(r, -5.56, TY, 1.16);
  plate(om, 0, 0, 0);
  K.S(om, 0.07, M('#f2cf5b', { r: 0.6 }), -0.01, 0.026, 0.035, 1.3, 0.27, 0.72, 16);
  for (let i = 0; i < 6; i++) K.Bs(om, 0.008, 0.003, 0.003, M('#3f8a3a'), -0.05 + i * 0.016, 0.044, 0.03 + (i % 2) * 0.02);
  done(om);
  R.add('rs_omelet', 'omelet', om, {}, { say: 'the omelet' });
  const bc = K.G(r, -5.55, TY + 0.016, 1.1);
  const bacM = K.m('#ffffff', { map: K.canvasTex('rs-bacon', 64, 16, (g, w, h) => { rect(g, 0, 0, w, h, '#a3402b'); rect(g, 0, 5, w, 3, '#e8b48f'); rect(g, 0, 11, w, 2, '#e8b48f'); }), r: 0.5 });
  for (let k = 0; k < 3; k++) for (let i = 0; i < 4; i++) { const s = K.Bs(bc, 0.035, 0.005, 0.018, bacM, -0.05 + i * 0.033, 0.003 + (i % 2) * 0.006, -0.03 + k * 0.022); s.rotation.z = (i % 2 ? -1 : 1) * 0.35; }
  done(bc);
  R.add('rs_bacon', 'bacon', bc, {}, { say: 'the bacon' });
  const sm = K.G(r, -5.45, TY, 0.76);
  glass(sm, 0, 0, 0, 0.038, 0.16);
  K.C(sm, 0.035, 0.03, 0.14, M('#e8743a', { r: 0.6 }), 0, 0.006, 0, 14);
  const sb = K.S(sm, 0.016, M('#d5222c', { r: 0.4 }), 0.035, 0.16, 0, 1, 1.2, 1, 8); sb.rotation.z = 0.4;
  straw(sm, -0.01, 0.1, 0, 0.24, '#43a047', 0.15);
  done(sm);
  R.add('rs_smoothie', 'smoothie', sm, { drink: A.once('Drink the smoothie', (o, eng) => bob(eng, sm, 0.03, 1), { s: 'pop' }) }, { say: 'the smoothie' });
  const hcc = K.G(r, -6.28, TY, 1.25);
  K.C(hcc, 0.045, 0.04, 0.1, K.m('#f4efe6', { r: 0.4, side: true }), 0, 0, 0, 16, true); K.C(hcc, 0.04, 0.04, 0.005, M('#f4efe6'), 0, 0, 0, 12);
  K.C(hcc, 0.043, 0.043, 0.004, M('#5a3220', { r: 0.3 }), 0, 0.088, 0, 16);
  K.T(hcc, 0.026, 0.007, M('#f4efe6', { r: 0.4 }), 0.05, 0.05, 0, PI * 2, 0, 0);
  for (let i = 0; i < 4; i++) K.Bs(hcc, 0.014, 0.012, 0.014, M('#ffffff', { r: 0.9 }), Math.cos(i * 1.6) * 0.018, 0.094, Math.sin(i * 1.6) * 0.018);
  done(hcc);
  R.add('rs_hotchoc', 'hot-chocolate', hcc, { blow: A.once('Blow on the hot chocolate', (o, eng) => bob(eng, hcc, 0.02, 1), { s: 'whoosh' }) }, { say: 'the hot chocolate' });

  // ---------- table A: our table, fully set (the "ordering lunch" mission happens here)
  const tA = table(r, -1.6, 2.6, 1.1, 1.4); done(tA);
  R.add('rs_table', 'table', tA, {}, { say: 'the table' });
  const tcA = cloth(r, -1.6, 2.6, 1.1, 1.4, gingham('A', '#c0392b')); done(tcA);
  R.add('rs_tablecloth', 'tablecloth', tcA, {}, { say: 'the tablecloth' });
  const decoA = K.G(r); decoA.userData.cy = CY;
  // the other diner's place (facing +z) and the chairs
  K.Bs(decoA, 0.42, 0.003, 0.3, M('#f4efe2', { r: 0.9 }), -1.6, CY, 2.2); plate(decoA, -1.6, CY + 0.003, 2.2, 0.12);
  const f2 = fork(decoA, -1.41, CY + 0.003, 2.2); f2.rotation.y = PI; const k2 = knife(decoA, -1.78, CY + 0.003, 2.2); k2.rotation.y = PI;
  chairs(decoA, [[-1.6, 1.72, 0]]);
  done(decoA);
  const chA = K.G(r); chairMesh(K, chA, -1.6, 3.45, PI, '#7a4a2e'); done(chA);
  R.add('rs_chair', 'chair', chA, { pull: A.slide(chA, 'z', 0.32, { labels: ['Pull out the chair', 'Push in the chair'], s: 'drawer' }) }, { say: 'the chair' });
  const pm = K.G(r, -1.6, CY, 3.0);
  K.Bs(pm, 0.44, 0.003, 0.3, art('placemat', '#e2bd7c', (g, w, h) => { for (let i = 0; i < w; i += 6) rect(g, i, 0, 2, h, '#d3a964'); g.strokeStyle = '#c0392b'; g.lineWidth = 5; g.strokeRect(6, 6, w - 12, h - 12); g.fillStyle = '#7b2f2a'; g.font = font(14); g.textAlign = 'center'; g.fillText('SUNNY TABLE', w / 2, 28); g.lineWidth = 2; g.strokeStyle = '#d9a25a'; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(w / 2, h / 2 + 12, 18 + i * 12, PI * 0.1, PI * 0.9); g.stroke(); } }, { w: 176, h: 120 }), 0, 0, 0);
  done(pm);
  R.add('rs_placemat', 'placemat', pm, {}, { say: 'the placemat' });
  const pl = K.G(r, -1.6, CY + 0.003, 3.0); plate(pl, 0, 0, 0, 0.125); mesh(pl, new THREE.TorusGeometry(0.1, 0.003, 4, 48), M('#c0392b', { r: 0.4 }), 0, 0.016, 0).rotation.x = PI / 2; done(pl);
  R.add('rs_plate', 'plate', pl, {}, { say: 'the plate' });
  const nap = K.G(r, -1.91, CY + 0.003, 3.02);
  K.Bs(nap, 0.1, 0.014, 0.18, M('#ffffff', { r: 0.9 }), 0, 0, 0); K.Bs(nap, 0.1, 0.004, 0.03, M('#c0392b', { r: 0.8 }), 0, 0.014, 0.05);
  done(nap);
  R.add('rs_napkin', 'napkin', nap, { take: A.take(nap, V3(-1.6, 0.62, 3.35), { labels: ['Put the napkin on your lap', 'Put the napkin on the table'], s: 'whoosh' }) }, { say: 'the napkin' });
  const fk = fork(r, -1.79, CY + 0.004, 3.0); done(fk); R.add('rs_fork', 'fork', fk, {}, { say: 'the fork' });
  const kn = knife(r, -1.42, CY + 0.004, 3.0); done(kn); R.add('rs_knife', 'knife', kn, {}, { say: 'the knife' });
  const sp = spoon(r, -1.355, CY + 0.004, 3.0); done(sp); R.add('rs_spoon', 'spoon', sp, {}, { say: 'the spoon' });
  const gl = K.G(r, -1.38, CY, 2.79);
  glass(gl, 0, 0, 0, 0.035, 0.12);
  const water = level(gl, 0, 0.006, 0, 0.031, K.m('#cfe9f7', { o: 0.55, r: 0.05 }), 0.03);
  done(gl);
  R.add('rs_glass', 'glass', gl, {}, { say: 'the glass' });
  const stw = K.G(r, -1.24, CY + 0.006, 3.25, 0); stw.rotation.z = PI / 2;
  K.C(stw, 0.005, 0.005, 0.2, K.m('#ffffff', { map: K.tex.stripes('#ffffff', '#d6312a', [1, 4]), r: 0.4 }), 0, -0.1, 0, 6);
  done(stw);
  R.add('rs_straw', 'straw', stw, { take: A.take(stw, V3(-1.37, CY + 0.12, 2.79), { labels: ['Put the straw in the glass', 'Take the straw out'], rot: { x: 0, y: 0, z: 0.16 }, s: 'whoosh' }) }, { say: 'the straw' });
  const pit = K.G(r, -1.95, CY, 2.7), pitIn = K.G(pit);
  K.C(pitIn, 0.055, 0.06, 0.2, glassM, 0, 0, 0, 16, true); K.C(pitIn, 0.06, 0.06, 0.006, glassM, 0, 0, 0, 14);
  K.C(pitIn, 0.052, 0.056, 0.14, K.m('#cfe9f7', { o: 0.55, r: 0.05 }), 0, 0.006, 0, 14);
  K.T(pitIn, 0.055, 0.009, glassM, -0.058, 0.11, 0, PI, 0, 0).rotation.z = PI / 2;
  const spout = K.C(pitIn, 0.012, 0.022, 0.04, glassM, 0.055, 0.18, 0, 8, true); spout.rotation.z = -0.8;
  pitIn.userData.keep = true;
  done(pit);
  R.add('rs_pitcher', 'pitcher', pit, { pour: A.once('Pour some water', (o, eng) => {
    if (!eng) { water.scale.y = 0.08; return; }
    eng.tween(pitIn.rotation, { z: -0.7 }, 450, () => { eng.tween(water.scale, { y: 0.085 }, 700, () => eng.tween(pitIn.rotation, { z: 0 }, 450)); });
  }, { s: 'pour', reset: () => { water.scale.y = 0.03; } }) }, { say: 'the pitcher' });
  const bb = K.G(r, -1.75, CY, 2.48);
  K.C(bb, 0.09, 0.07, 0.06, K.m('#ffffff', { map: K.tex.stripes('#b98547', '#9c6d36', [8, 2]), r: 0.9 }), 0, 0, 0, 14);
  K.S(bb, 0.085, gingham('A', '#c0392b'), 0, 0.06, 0, 1, 0.12, 1, 12);
  const rolls = K.G(bb);
  for (const [x, z, ry] of [[-0.03, -0.02, 0.3], [0.035, 0.0, -0.4], [0.0, 0.04, 1.2]]) { const rl = K.S(rolls, 0.034, M('#c98a4b', { r: 0.7 }), x, 0.075, z, 1.25, 0.8, 1, 10); rl.rotation.y = ry; }
  rolls.userData.keep = true; K.merge(rolls);
  done(bb);
  R.add('rs_breadbasket', 'bread-basket', bb, { take: A.once('Take a roll', (o, eng) => bob(eng, rolls, 0.06, 1), { s: 'whoosh' }) }, { say: 'the bread basket' });
  const bu = K.G(r, -1.75, CY, 2.72);
  K.C(bu, 0.045, 0.038, 0.01, plateM, 0, 0, 0, 14);
  K.Bs(bu, 0.028, 0.012, 0.022, M('#f6dd84', { r: 0.45 }), -0.012, 0.01, 0); K.Bs(bu, 0.028, 0.012, 0.022, M('#f6dd84', { r: 0.45 }), 0.016, 0.01, 0.008);
  done(bu);
  R.add('rs_butter', 'butter', bu, {}, { say: 'the butter' });
  const cd = K.G(r, -1.58, CY, 2.6);
  K.C(cd, 0.032, 0.028, 0.026, K.m('#c0392b', { o: 0.8, r: 0.1 }), 0, 0, 0, 12);
  K.C(cd, 0.017, 0.017, 0.085, M('#f8f0dc', { r: 0.6 }), 0, 0.004, 0, 10);
  K.S(cd, 0.017, M('#efe3c4', { r: 0.6 }), 0, 0.089, 0, 1, 0.25, 1, 8);
  K.C(cd, 0.0016, 0.0016, 0.012, M('#2b2b2b'), 0, 0.09, 0, 5);
  const flame = K.C(cd, 0.0, 0.008, 0.022, K.m('#ffb347', { e: '#ff9a2e', ei: 1.5 }), 0, 0.1, 0, 8); flame.userData.keep = true;
  flame.visible = false;
  done(cd);
  R.add('rs_candle', 'candle', cd, { on: A.power(v => { flame.visible = v; }, { labels: ['Light the candle', 'Blow out the candle'], s: 'click' }) }, { say: 'the candle' });
  const va = K.G(r, -1.45, CY, 2.52);
  K.C(va, 0.014, 0.024, 0.1, K.m('#3f78b8', { r: 0.18 }), 0, 0, 0, 12);
  K.S(va, 0.026, K.m('#3f78b8', { r: 0.18 }), 0, 0.03, 0, 1, 1.1, 1, 12);
  K.C(va, 0.017, 0.014, 0.012, K.m('#3f78b8', { r: 0.18 }), 0, 0.1, 0, 12);
  K.C(va, 0.003, 0.003, 0.11, M('#3f7a30'), 0, 0.1, 0, 5);
  for (let i = 0; i < 6; i++) K.S(va, 0.018, M('#e2554a', { r: 0.6 }), Math.cos(i * 1.05) * 0.019, 0.215, Math.sin(i * 1.05) * 0.019, 1, 0.55, 1, 8);
  K.S(va, 0.011, M('#f6c544'), 0, 0.222, 0, 1, 0.8, 1, 6);
  for (const s of [-1, 1]) { const lf = K.S(va, 0.02, M('#3f8a3a'), s * 0.016, 0.16, 0, 1.5, 0.3, 0.6, 6); lf.rotation.z = s * 0.5; }
  done(va);
  R.add('rs_vase', 'vase', va, {}, { say: 'the vase' });
  const shaker = (id, word, say, x, z, fill, label) => {
    const g = K.G(r, x, CY, z);
    K.C(g, 0.016, 0.019, 0.065, glassM, 0, 0, 0, 10, true);
    K.C(g, 0.015, 0.017, 0.045, M(fill, { r: 0.9 }), 0, 0.002, 0, 10);
    K.C(g, 0.017, 0.017, 0.012, chromeM, 0, 0.065, 0, 10); K.S(g, 0.017, chromeM, 0, 0.077, 0, 1, 0.45, 1, 10);
    done(g);
    return R.add(id, word, g, { shake: A.once(label, (o, eng) => { if (eng) wiggle(eng, g, 'z', 0.45, 4, 80); }, { s: 'sweep' }) }, { say });
  };
  shaker('rs_salt', 'salt', 'the salt', -1.29, 2.58, '#ffffff', 'Shake the salt');
  shaker('rs_pepper', 'pepper', 'the pepper', -1.29, 2.47, '#3a3430', 'Shake the pepper');
  const sug = K.G(r, -1.2, CY, 2.4);
  K.C(sug, 0.034, 0.028, 0.045, plateM, 0, 0, 0, 14); K.C(sug, 0.036, 0.036, 0.008, plateM, 0, 0.045, 0, 14); K.S(sug, 0.008, plateM, 0, 0.056, 0, 1, 1, 1, 8);
  K.T(sug, 0.014, 0.004, plateM, 0.036, 0.025, 0, PI * 2, 0, 0);
  done(sug);
  R.add('rs_sugarbowl', 'sugar-bowl', sug, {}, { say: 'the sugar bowl' });
  const tp = K.G(r, -1.42, CY, 2.39);
  K.C(tp, 0.014, 0.016, 0.04, glassM, 0, 0, 0, 10, true);
  for (let i = 0; i < 9; i++) { const t = K.C(tp, 0.0012, 0.0012, 0.065, M('#e3c48f', { r: 0.8 }), Math.cos(i * 0.7) * 0.007, 0.005, Math.sin(i * 0.7) * 0.007, 4); t.rotation.set(Math.sin(i) * 0.12, 0, Math.cos(i) * 0.12); }
  done(tp);
  R.add('rs_toothpicks', 'toothpicks', tp, { take: A.once('Take a toothpick', (o, eng) => bob(eng, tp, 0.02, 1), { s: 'click' }) }, { say: 'the toothpicks' });
  // the menu lies at our place; "reading" it lifts it up towards the diner
  const mn = K.G(r, -1.18, CY + 0.003, 3.18);
  const menuM = art('menu', '#6e1f1c', (g, w, h) => {
    g.strokeStyle = '#d9b56a'; g.lineWidth = 3; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = '#f3d28a'; g.textAlign = 'center'; g.font = font(26); g.fillText('MENU', w / 2, 46);
    g.font = font(10, 700); ['Soup of the day', 'Burger & fries', 'Grilled steak', 'Pasta', 'Salads', 'Desserts'].forEach((t, i) => g.fillText(t, w / 2, 76 + i * 15));
  }, { w: 112, h: 160 });
  const mBody = K.G(mn, 0, 0, -0.14);
  K.Bs(mBody, 0.2, 0.008, 0.28, M('#6e1f1c', { r: 0.6 }), 0, 0, 0); K.Bs(mBody, 0.2, 0.002, 0.28, menuM, 0, 0.008, 0);
  done(mn);
  R.add('rs_menu', 'menu', mn, { open: A.hinge(mn, 'x', 1.15, { labels: ['Read the menu', 'Put the menu down'], s: 'whoosh', sc: 'whoosh', ms: 500 }) }, { say: 'the menu' });
  // the other diner's coffee: cup and saucer
  const sau = K.G(r, -1.86, CY, 2.3); K.C(sau, 0.066, 0.05, 0.01, plateM, 0, 0, 0, 16); K.T(sau, 0.055, 0.002, M('#c0392b'), 0, 0.01, 0, PI * 2, PI / 2, 0); done(sau);
  R.add('rs_saucer', 'saucer', sau, {}, { say: 'the saucer' });
  const cup = K.G(r, -1.86, CY + 0.01, 2.3);
  K.C(cup, 0.04, 0.028, 0.055, K.m('#fbfaf6', { r: 0.25, side: true }), 0, 0, 0, 16, true); K.C(cup, 0.028, 0.028, 0.004, plateM, 0, 0, 0, 12);
  K.C(cup, 0.037, 0.037, 0.003, M('#4a2a18', { r: 0.2 }), 0, 0.045, 0, 14);
  K.T(cup, 0.017, 0.005, plateM, 0.045, 0.03, 0, PI * 2, 0, 0);
  done(cup);
  R.add('rs_cup', 'cup', cup, { drink: A.once('Drink the coffee', (o, eng) => bob(eng, cup, 0.04, 1), { s: 'pour' }) }, { say: 'the cup' });
  // the tip, next to our napkin; "leaving" it puts it on the check
  const tip = K.G(r, -1.93, CY + 0.002, 3.22);
  for (let i = 0; i < 2; i++) { const b = K.Bs(tip, 0.12, 0.002, 0.052, art('bill', '#8fbf7a', (g, w, h) => { g.strokeStyle = '#3f6b3a'; g.lineWidth = 3; g.strokeRect(4, 4, w - 8, h - 8); circ(g, w / 2, h / 2, 12, '#c9e2b8'); g.fillStyle = '#3f6b3a'; g.font = font(15); g.fillText('5', 10, 22); }, { w: 112, h: 48 }), 0, i * 0.003, 0); b.rotation.y = 0.15 + i * 0.25; }
  K.C(tip, 0.012, 0.012, 0.003, M('#c9a24a', { mt: 0.8, r: 0.3 }), 0.05, 0.006, 0.0, 14);
  done(tip);
  R.add('rs_tip', 'tip', tip, { leave: A.take(tip, V3(-1.2, CY + 0.016, 2.01), { labels: ['Leave a tip', 'Take the tip back'], s: 'coin', rot: { x: 0, y: PI / 2, z: 0 } }) }, { say: 'the tip' });

  // ---------- table E (by the window): reserved
  const tE = K.G(r);
  table(tE, -4.3, 4.1, 0.9, 0.9); cloth(tE, -4.3, 4.1, 0.9, 0.9, M('#fbf8f1', { r: 0.9 }));
  tE.userData.cy = CY; setting(tE, -4.3, 4.35, false); setting(tE, -4.3, 3.85, true);
  chairs(tE, [[-4.3, 4.75, PI], [-4.3, 3.45, 0]]);
  done(tE);
  const rsv = K.G(r, -4.3, CY, 4.1, 0.5);
  const rsvM = sign('reserved', 128, 64, '#ffffff', '#7b2f2a', [['RESERVED', 22, 34]], g => { g.strokeStyle = '#c8a35a'; g.lineWidth = 3; g.strokeRect(5, 5, 118, 54); });
  for (const s of [-1, 1]) { const c = K.Bs(rsv, 0.13, 0.065, 0.003, rsvM, 0, 0, s * 0.016); c.rotation.x = s * 0.25; c.position.y = 0.0; }
  done(rsv);
  R.add('rs_reserved', 'reservation', rsv, {}, { say: 'the reserved sign' });

  // ---------- table B: lunch plates — salad, dressing, steak, mashed potatoes, fried chicken, iced tea
  const tB = K.G(r); table(tB, 2.3, 0.6, 1.0, 1.0); chairs(tB, [[2.3, -0.12, 0], [2.3, 1.32, PI]]); done(tB);
  const sal = K.G(r, 2.05, TY, 0.36);
  bowl(sal, 0, 0, 0, 0.1, 0.06);
  for (let i = 0; i < 9; i++) { const l = K.S(sal, 0.035, M(i % 3 ? '#7fbe4c' : '#a6d46f', { r: 0.8 }), Math.cos(i * 0.9) * 0.045 * (i % 2 ? 1 : 0.5), 0.05, Math.sin(i * 0.9) * 0.045 * (i % 2 ? 1 : 0.5), 1, 0.4, 0.75, 8); l.rotation.y = i; }
  for (let i = 0; i < 4; i++) K.S(sal, 0.013, M('#d4322a', { r: 0.35 }), Math.cos(i * 1.6 + 0.4) * 0.05, 0.068, Math.sin(i * 1.6 + 0.4) * 0.05, 1, 1, 1, 8);
  for (let i = 0; i < 3; i++) { const c = K.C(sal, 0.016, 0.016, 0.005, M('#cfe3a0', { r: 0.6 }), Math.cos(i * 2.1 + 1) * 0.03, 0.07, Math.sin(i * 2.1 + 1) * 0.03, 10); c.rotation.x = 0.3; }
  for (let i = 0; i < 4; i++) K.Bs(sal, 0.012, 0.012, 0.012, M('#d9a25a'), Math.cos(i * 1.5) * 0.02, 0.072, Math.sin(i * 1.5) * 0.02);
  done(sal);
  R.add('rs_salad', 'salad', sal, { mix: A.once('Toss the salad', (o, eng) => bob(eng, sal, 0.02, 2), { s: 'whoosh' }) }, { say: 'the salad' });
  const drs = K.G(r, 2.3, TY, 0.28);
  K.C(drs, 0.024, 0.026, 0.1, glassM, 0, 0, 0, 14, true);
  K.C(drs, 0.022, 0.024, 0.072, M('#f1e6c6', { r: 0.4 }), 0, 0.003, 0, 12);
  K.S(drs, 0.024, glassM, 0, 0.1, 0, 1, 0.5, 1, 12);
  K.C(drs, 0.008, 0.011, 0.035, glassM, 0, 0.108, 0, 10, true);
  K.C(drs, 0.0095, 0.0095, 0.014, M('#c0392b', { r: 0.4 }), 0, 0.14, 0, 10);
  K.C(drs, 0.0268, 0.0268, 0.036, art('dressing', '#2f6b3a', (g, w, h) => { g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle'; for (const u of [0.07, 0.57, 1.07]) { g.font = font(30); g.fillText('RANCH', w * u, h * 0.42); g.font = font(14, 600); g.fillText('dressing', w * u, h * 0.8); } }, { w: 256, h: 64 }), 0, 0.028, 0, 16, true);
  done(drs);
  R.add('rs_dressing', 'dressing', drs, { pour: A.once('Pour the dressing on the salad', (o, eng) => { if (eng) wiggle(eng, drs, 'x', 0.5, 2, 140); }, { s: 'pour' }) }, { say: 'the dressing' });
  const stk = K.G(r, 2.55, TY, 0.36);
  plate(stk, 0, 0, 0, 0.13);
  const grill = K.m('#ffffff', { map: K.canvasTex('rs-steak', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#6e3b22'); g.globalAlpha = 0.85; for (let i = -2; i < 6; i++) { g.save(); g.translate(i * 14, 0); g.rotate(0.6); rect(g, 0, -20, 4, 120, '#2a1408'); g.restore(); } }), r: 0.6 });
  K.S(stk, 0.07, grill, -0.015, 0.026, 0, 1.25, 0.22, 0.85, 14);
  K.Bs(stk, 0.022, 0.01, 0.022, M('#f6dd84'), -0.02, 0.045, 0.0);
  for (let i = 0; i < 3; i++) K.S(stk, 0.016, M('#2f6b2a', { r: 0.9 }), 0.075, 0.03, -0.035 + i * 0.035, 1, 0.8, 1, 8);
  done(stk);
  R.add('rs_steak', 'steak', stk, { cut: A.once('Cut the steak', (o, eng) => bob(eng, stk, 0.015, 2), { s: 'click' }) }, { say: 'the steak' });
  const msh = K.G(r, 2.6, TY, 0.74);
  bowl(msh, 0, 0, 0, 0.06, 0.045);
  K.S(msh, 0.055, M('#efe2b0', { r: 0.85 }), 0, 0.04, 0, 1, 0.55, 1, 12);
  K.Bs(msh, 0.02, 0.008, 0.02, M('#f6dd84'), 0, 0.07, 0);
  K.S(msh, 0.03, M('#8a5a2a', { r: 0.3 }), 0.012, 0.064, 0.0, 1, 0.12, 1, 10);
  done(msh);
  R.add('rs_mashed', 'mashed-potatoes', msh, {}, { say: 'the mashed potatoes' });
  const ck = K.G(r, 2.05, TY, 0.82, 0.3);
  K.B(ck, 0.2, 0.012, 0.15, redM, 0, 0, 0);
  for (const s of [-1, 1]) { K.B(ck, 0.2, 0.05, 0.01, redM, 0, 0, s * 0.07); K.B(ck, 0.01, 0.05, 0.15, redM, s * 0.095, 0, 0); }
  K.Bs(ck, 0.19, 0.003, 0.14, gingham('B', '#d6312a'), 0, 0.012, 0);
  const crisp = K.m('#ffffff', { map: K.tex.noise('#c98a3a', [2, 2], 0.2), r: 0.9 });
  for (let i = 0; i < 4; i++) {
    const d = K.G(ck, -0.05 + (i % 2) * 0.09, 0.04, -0.03 + Math.floor(i / 2) * 0.06, i * 1.3);
    K.S(d, 0.03, crisp, 0, 0, 0, 1.5, 0.95, 1, 10); K.C(d, 0.006, 0.006, 0.04, M('#f3ecdc'), 0.05, -0.006, 0, 6).rotation.z = PI / 2;
    K.S(d, 0.009, M('#f3ecdc'), 0.072, 0, 0, 1, 1, 1, 6);
  }
  done(ck);
  R.add('rs_chicken', 'fried-chicken', ck, {}, { say: 'the fried chicken' });
  const it = K.G(r, 2.38, TY, 0.86);
  glass(it, 0, 0, 0, 0.037, 0.15);
  K.C(it, 0.034, 0.029, 0.13, K.m('#a0521d', { o: 0.88, r: 0.1 }), 0, 0.006, 0, 14);
  for (let i = 0; i < 3; i++) { const c = K.Bs(it, 0.022, 0.022, 0.022, K.m('#eef7fb', { o: 0.6, r: 0.05 }), Math.cos(i * 2.1) * 0.012, 0.125, Math.sin(i * 2.1) * 0.012); c.rotation.set(i, i * 2, 0); }
  const lem = K.C(it, 0.026, 0.026, 0.006, M('#f3d335', { r: 0.4 }), 0.034, 0.15, 0, 12); lem.rotation.x = PI / 2;
  straw(it, -0.01, 0.1, 0, 0.22, '#e6a23a', 0.15);
  done(it);
  R.add('rs_icedtea', 'iced-tea', it, { stir: A.once('Stir the iced tea', (o, eng) => { if (eng) wiggle(eng, it, 'y', 0.6, 3, 120); }, { s: 'click' }) }, { say: 'the iced tea' });

  // ---------- table C (a big family table): pizza, spaghetti and meatballs, sushi, chopsticks, tacos, fried rice, shrimp
  const tC = K.G(r); table(tC, -1.6, -1.2, 1.3, 1.8);
  chairs(tC, [[-2.45, -1.8, PI / 2], [-2.45, -1.2, PI / 2], [-2.45, -0.6, PI / 2], [-0.75, -1.8, -PI / 2], [-0.75, -1.2, -PI / 2], [-0.75, -0.6, -PI / 2]]);
  done(tC);
  const pz = K.G(r, -1.6, TY, -1.2);
  K.C(pz, 0.06, 0.07, 0.01, chromeM, 0, 0, 0, 14); K.C(pz, 0.01, 0.01, 0.09, chromeM, 0, 0.01, 0, 6); K.C(pz, 0.19, 0.19, 0.006, chromeM, 0, 0.1, 0, 24);
  const crustM = M('#d9a05b', { r: 0.75 }), sauceM = M('#c8402c', { r: 0.6 }), cheeseM = K.m('#ffffff', { map: K.tex.noise('#f4d27a', [2, 2], 0.1), r: 0.6 });
  const pie = (p, a0, len) => {
    mesh(p, new THREE.CylinderGeometry(0.18, 0.18, 0.018, 24, 1, false, a0, len), crustM, 0, 0.009, 0);
    mesh(p, new THREE.CylinderGeometry(0.165, 0.165, 0.006, 24, 1, false, a0, len), sauceM, 0, 0.02, 0);
    mesh(p, new THREE.CylinderGeometry(0.158, 0.158, 0.006, 24, 1, false, a0, len), cheeseM, 0, 0.024, 0);
  };
  const pzTop = K.G(pz, 0, 0.106, 0);
  pie(pzTop, PI / 4, PI * 1.75);
  for (let i = 0; i < 9; i++) { const a = PI / 4 + 0.25 + i * 0.62, rr = 0.06 + (i % 3) * 0.035; K.C(pzTop, 0.022, 0.022, 0.004, M('#a8322d', { r: 0.5 }), Math.sin(a) * rr, 0.027, Math.cos(a) * rr, 12); }
  for (let i = 0; i < 4; i++) { const a = PI / 4 + 0.6 + i * 1.3; K.S(pzTop, 0.012, M('#3f8a3a'), Math.sin(a) * 0.11, 0.03, Math.cos(a) * 0.11, 1.4, 0.2, 0.8, 6); }
  const slice = K.G(pzTop); pie(slice, 0, PI / 4);
  K.C(slice, 0.02, 0.02, 0.004, M('#a8322d', { r: 0.5 }), Math.sin(PI / 8) * 0.1, 0.027, Math.cos(PI / 8) * 0.1, 12);
  slice.userData.keep = true; K.merge(slice);
  done(pz);
  R.add('rs_pizza', 'pizza', pz, { take: A.take(slice, V3(0.05, 0.3, 0.35), { labels: ['Take a slice of pizza', 'Put the slice back'], hide: true }) }, { say: 'the pizza' });
  const mb = K.G(r, -1.95, TY, -1.78);
  plate(mb, 0, 0, 0, 0.125);
  const noodleM = K.m('#ffffff', { map: K.canvasTex('rs-noodles', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#e9cd84'); g.strokeStyle = '#f6e3a8'; g.lineWidth = 2; for (let i = 0; i < 26; i++) { g.beginPath(); g.arc(((i * 37) % 64), ((i * 23) % 64), 6 + (i % 4) * 3, 0, PI * 1.4); g.stroke(); } }, [2, 2]), r: 0.6 });
  K.S(mb, 0.085, noodleM, 0, 0.022, 0, 1, 0.38, 1, 14);
  K.S(mb, 0.055, sauceM, 0, 0.045, 0, 1, 0.25, 1, 12);
  for (let i = 0; i < 3; i++) K.S(mb, 0.022, M('#6b3a22', { r: 0.8 }), Math.cos(i * 2.1) * 0.03, 0.06, Math.sin(i * 2.1) * 0.03, 1, 0.95, 1, 10);
  K.S(mb, 0.01, M('#3f8a3a'), 0, 0.085, 0, 1.4, 0.3, 0.8, 6);
  done(mb);
  R.add('rs_meatballs', 'meatballs', mb, {}, { say: 'the meatballs' });
  const su = K.G(r, -1.25, TY, -1.8);
  K.B(su, 0.26, 0.022, 0.13, woodM, 0, 0, 0);
  for (let i = 0; i < 4; i++) {
    K.C(su, 0.02, 0.02, 0.026, M('#1f2a22', { r: 0.6 }), -0.09 + i * 0.045, 0.022, -0.03, 10);
    K.C(su, 0.017, 0.017, 0.002, M('#f7f4ea', { r: 0.9 }), -0.09 + i * 0.045, 0.048, -0.03, 10);
    K.C(su, 0.007, 0.007, 0.003, M('#f07c4a', { r: 0.4 }), -0.09 + i * 0.045, 0.049, -0.03, 8);
  }
  const salmonM = K.m('#ffffff', { map: K.canvasTex('rs-salmon', 32, 32, (g, w, h) => { rect(g, 0, 0, w, h, '#f07c4a'); for (let i = 0; i < 4; i++) { g.save(); g.translate(i * 9, 0); g.rotate(0.5); rect(g, 0, -4, 2, 40, '#fbd0b8'); g.restore(); } }), r: 0.35 });
  for (let i = 0; i < 2; i++) { K.Bs(su, 0.05, 0.018, 0.024, M('#f7f4ea', { r: 0.9 }), -0.05 + i * 0.07, 0.022, 0.035); K.Bs(su, 0.056, 0.008, 0.028, salmonM, -0.05 + i * 0.07, 0.04, 0.035); }
  K.S(su, 0.012, M('#8cbf4a'), 0.105, 0.03, 0.035, 1, 0.7, 1, 6); K.S(su, 0.014, M('#f4b8b0'), 0.105, 0.028, -0.025, 1.3, 0.4, 1, 6);
  done(su);
  R.add('rs_sushi', 'sushi', su, {}, { say: 'the sushi' });
  const chp = K.G(r, -1.06, TY, -1.62);
  K.Bs(chp, 0.034, 0.012, 0.014, M('#2f2f31'), 0, 0, -0.07);
  for (const x of [-0.009, 0.009]) { const c = K.C(chp, 0.0035, 0.0055, 0.23, M('#7b1f1c', { r: 0.25 }), x, 0.014, 0, 6); c.rotation.x = PI / 2 - 0.04; }
  done(chp);
  K.Bs(r, 0.036, 0.002, 0.11, art('chopsleeve', '#f4efe4', (g, w, h) => rect(g, 0, h * 0.38, w, h * 0.24, '#c0392b'), { w: 16, h: 64 }), -1.01, TY, -1.6);
  R.add('rs_chopsticks', 'chopsticks', chp, { take: A.take(chp, V3(-1.06, TY + 0.25, -1.4), { labels: ['Pick up the chopsticks', 'Put the chopsticks down'], rot: { x: -0.5, y: 0, z: 0 } }) }, { say: 'the chopsticks', front: V3(0.55, 1, 0.25) });
  const tc = K.G(r, -1.95, TY, -0.66);
  plate(tc, 0, 0, 0, 0.125);
  const shellM = K.m('#e9c46a', { r: 0.7, side: true });
  for (let i = 0; i < 3; i++) {
    const t = K.G(tc, 0, 0.065, -0.055 + i * 0.055, 0.1);
    const sh = mesh(t, new THREE.CylinderGeometry(0.048, 0.048, 0.11, 12, 1, true, PI, PI), shellM); sh.rotation.z = PI / 2;
    K.S(t, 0.036, M('#6db33f', { r: 0.8 }), 0, -0.004, 0, 1.4, 0.35, 0.5, 8);
    K.S(t, 0.03, M('#7a4528', { r: 0.9 }), 0, -0.012, 0, 1.5, 0.35, 0.45, 8);
    for (let j = 0; j < 3; j++) K.Bs(t, 0.01, 0.008, 0.01, M('#d4322a'), -0.03 + j * 0.03, 0.002, 0);
    K.Bs(t, 0.07, 0.004, 0.012, M('#f6c544'), 0, 0.006, 0.005);
  }
  done(tc);
  R.add('rs_tacos', 'tacos', tc, {}, { say: 'the tacos' });
  const ri = K.G(r, -1.25, TY, -0.66);
  bowl(ri, 0, 0, 0, 0.09, 0.055, K.m('#ffffff', { map: K.tex.stripes('#fbfaf6', '#3f6fb5', [12, 1]), r: 0.3, side: true }));
  K.S(ri, 0.078, K.m('#ffffff', { map: K.canvasTex('rs-rice', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#e7cf8e'); for (let i = 0; i < 160; i++) { g.fillStyle = '#f7ecc8'; g.fillRect((i * 37) % 64, (i * 53) % 64, 3, 2); } for (let i = 0; i < 14; i++) circ(g, (i * 29) % 64, (i * 41) % 64, 2.2, '#5fa83f'); for (let i = 0; i < 12; i++) rect(g, (i * 19 + 7) % 64, (i * 31 + 11) % 64, 3, 3, '#e8792a'); for (let i = 0; i < 10; i++) rect(g, (i * 23 + 3) % 64, (i * 17 + 29) % 64, 4, 3, '#f6d34c'); }, [2, 2]), r: 0.85 }), 0, 0.04, 0, 1, 0.5, 1, 14);
  done(ri);
  R.add('rs_friedrice', 'fried-rice', ri, {}, { say: 'the fried rice' });
  const shr = K.G(r, -1.2, TY, -1.2);
  plate(shr, 0, 0, 0, 0.115);
  const shrM = K.m('#ffffff', { map: K.tex.stripes('#f08a5d', '#f6b48f', [6, 1]), r: 0.45 });
  for (let i = 0; i < 5; i++) { const a = i * 1.26; const s = K.T(shr, 0.022, 0.009, shrM, Math.cos(a) * 0.055, 0.026, Math.sin(a) * 0.055, PI * 1.45, PI / 2, -a); K.C(shr, 0.0, 0.01, 0.018, M('#e0552f'), Math.cos(a) * 0.055 + Math.cos(a + 1.6) * 0.022, 0.027, Math.sin(a) * 0.055 + Math.sin(a + 1.6) * 0.022, 5).rotation.z = PI / 2; s.rotation.order = 'YXZ'; }
  K.S(shr, 0.022, M('#f3d335', { r: 0.4 }), 0, 0.03, 0, 1.3, 0.8, 0.7, 8);
  done(shr);
  R.add('rs_shrimp', 'shrimp', shr, {}, { say: 'the shrimp' });

  // ---------- table D: sandwich, grilled cheese, appetizer, to-go box
  const tD = K.G(r); table(tD, 2.3, -2.6, 1.0, 1.0); chairs(tD, [[2.3, -3.32, 0], [2.3, -1.88, PI]]); done(tD);
  const tri = (p, x, y, z, rr, h, mat, ry) => { const m = K.C(p, rr, rr, h, mat, x, y, z, 3); m.rotation.y = ry; return m; };
  const sw = K.G(r, 2.05, TY, -2.85);
  plate(sw, 0, 0, 0, 0.13);
  const breadM = M('#f1dcaa', { r: 0.85 }), crustS = M('#c98a4b', { r: 0.8 });
  for (const [x, z, ry] of [[-0.035, 0.01, 0.2], [0.04, -0.01, PI + 0.2]]) {
    const y0 = 0.016;
    tri(sw, x, y0, z, 0.068, 0.012, crustS, ry); tri(sw, x, y0 + 0.012, z, 0.07, 0.006, M('#6db33f'), ry + 0.05); tri(sw, x, y0 + 0.018, z, 0.066, 0.004, M('#d23a2f'), ry);
    tri(sw, x, y0 + 0.022, z, 0.067, 0.012, M('#e9b5a1', { r: 0.7 }), ry); tri(sw, x, y0 + 0.034, z, 0.067, 0.004, M('#f3c33a'), ry - 0.05); tri(sw, x, y0 + 0.038, z, 0.068, 0.012, breadM, ry);
  }
  K.C(sw, 0.0015, 0.0015, 0.09, M('#e3c48f'), -0.035, 0.02, 0.01, 4); K.C(sw, 0.0, 0.007, 0.018, M('#e53935'), -0.035, 0.105, 0.01, 6);
  K.S(sw, 0.014, M('#4f7f2f'), 0.06, 0.025, 0.08, 2.6, 0.8, 1, 8);
  done(sw);
  R.add('rs_sandwich', 'sandwich', sw, { eat: A.once('Eat half of the sandwich', (o, eng) => bob(eng, sw, 0.03, 1), { s: 'pop' }) }, { say: 'the sandwich' });
  const gc = K.G(r, 2.55, TY, -2.85);
  plate(gc, 0, 0, 0, 0.13);
  for (const [x, z, ry] of [[-0.035, 0.0, 0.5], [0.04, 0.0, PI + 0.5]]) { tri(gc, x, 0.016, z, 0.07, 0.012, M('#d99a4e', { r: 0.7 }), ry); tri(gc, x, 0.028, z, 0.074, 0.006, M('#f6c544', { r: 0.4 }), ry); tri(gc, x, 0.034, z, 0.07, 0.012, M('#d99a4e', { r: 0.7 }), ry); }
  done(gc);
  R.add('rs_grilledcheese', 'grilled-cheese', gc, {}, { say: 'the grilled cheese' });
  const ap = K.G(r, 2.55, TY, -2.36);
  plate(ap, 0, 0, 0, 0.12);
  const ringM = K.m('#ffffff', { map: K.tex.noise('#d79a45', [2, 1], 0.18), r: 0.85 });
  for (let i = 0; i < 6; i++) K.T(ap, 0.03, 0.011, ringM, Math.cos(i * 1.05) * 0.045 * (i < 5 ? 1 : 0), 0.028 + (i === 5 ? 0.02 : 0), Math.sin(i * 1.05) * 0.045 * (i < 5 ? 1 : 0), PI * 2, PI / 2 + (i % 2) * 0.3, i);
  K.C(ap, 0.024, 0.02, 0.022, bowlM, 0.075, 0.016, 0.06, 10); K.C(ap, 0.021, 0.021, 0.003, M('#c8402c'), 0.075, 0.034, 0.06, 10);
  done(ap);
  R.add('rs_appetizer', 'appetizer', ap, {}, { say: 'the onion rings' });
  const tg = K.G(r, 2.06, TY, -2.36);
  const foam = M('#c39a62', { r: 0.85 });
  K.B(tg, 0.17, 0.045, 0.15, foam, 0, 0, 0);
  K.P(tg, 0.13, 0.034, sign('togo', 128, 32, '#c39a62', '#5a3a1c', [['TO GO', 24, 17, 900]], (g, w, h) => { rect(g, 4, 3, w - 8, 2, '#5a3a1c'); rect(g, 4, h - 5, w - 8, 2, '#5a3a1c'); }), 0, 0.0225, 0.0755);
  const lid = K.G(tg, 0, 0.045, -0.075); K.B(lid, 0.17, 0.035, 0.15, foam, 0, 0, 0.075);
  K.P(lid, 0.08, 0.08, art('togolid', '#c39a62', (g, w, h) => { g.strokeStyle = '#5a3a1c'; g.lineWidth = 5; g.beginPath(); g.arc(w / 2, h / 2, w * 0.44, 0, PI * 2); g.stroke(); g.fillStyle = '#5a3a1c'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = font(24); g.fillText('THANK', w / 2, h * 0.4); g.fillText('YOU!', w / 2, h * 0.62); }, { w: 128, h: 128 }), 0, 0.0355, 0.075, 0, -PI / 2);
  lid.userData.keep = true; K.merge(lid);
  done(tg);
  R.add('rs_togo', 'to-go-box', tg, { ask: A.once('Ask for a to-go box', (o, eng) => { if (!eng) return; bob(eng, tg, 0.04, 1); eng.tween(lid.rotation, { x: -1.2 }, 400, () => setTimeout(() => eng.tween(lid.rotation, { x: 0 }, 400), 700)); }, { s: 'whoosh', reset: () => { lid.rotation.x = 0; } }) }, { say: 'the to-go box' });

  // ---------- the counter: stools, register, card machine, tip jar, sundae, whipped cream, cherries, trays, the check
  const cnt = K.G(r, 4.3, 0, -1.2);
  K.B(cnt, 0.6, 1.0, 5.2, M('#a8322d', { r: 0.4 }), 0, 0, 0);
  K.B(cnt, 0.02, 0.06, 5.2, chromeM, -0.3, 0.15, 0); K.B(cnt, 0.02, 0.04, 5.2, chromeM, -0.3, 0.9, 0);
  K.B(cnt, 0.72, 0.05, 5.3, M('#f2ede3', { r: 0.3 }), -0.04, 1.0, 0);
  const foot = K.C(cnt, 0.018, 0.018, 5.0, chromeM, -0.42, 0.2, 0, 8); foot.rotation.x = PI / 2; foot.position.set(-0.42, 0.2, 0);
  done(cnt);
  R.add('rs_counter', 'counter', cnt, {}, { say: 'the counter' });
  const CT = 1.05;
  const st = K.G(r), spin = [];
  for (let i = 0; i < 5; i++) {
    const s = K.G(st, 3.62, 0, -3.2 + i * 0.9);
    K.C(s, 0.2, 0.22, 0.03, chromeM, 0, 0, 0, 16); K.C(s, 0.035, 0.035, 0.62, chromeM, 0, 0.03, 0, 10);
    const seat = K.G(s, 0, 0.65, 0); K.C(seat, 0.19, 0.19, 0.08, vinylM, 0, 0, 0, 18); K.C(seat, 0.195, 0.195, 0.02, chromeM, 0, -0.01, 0, 18); K.Bs(seat, 0.04, 0.01, 0.06, M('#7f2420'), 0, 0.08, 0.12);
    if (i === 2) { seat.userData.keep = true; K.merge(seat, [], { vc: true }); spin.push(seat); }
  }
  done(st);
  R.add('rs_stools', 'bar-stool', st, { spin: A.once('Spin a stool', (o, eng) => { if (eng) eng.tween(spin[0].rotation, { y: spin[0].rotation.y + PI * 2 }, 900); }, { s: 'squeak' }) }, { say: 'the bar stools' });
  // register (staff side faces +x)
  const reg = K.G(r, 4.42, CT, 1.12);
  const regScr = screenTex(K, 'rs-reg', 256, 160, (g, w, h) => { rect(g, 0, 0, w, h, '#0f2a3d'); g.fillStyle = '#7fe0a7'; g.font = font(24, 700); g.textAlign = 'left'; g.fillText('Soup        $5.50', 14, 38); g.fillText('Orange juice $3.25', 14, 72); g.fillText('Tax          $0.70', 14, 106); g.fillStyle = '#ffffff'; g.fillText('TOTAL   $9.45', 14, 144); });
  regScr.draw();
  K.B(reg, 0.3, 0.1, 0.36, M('#2f363d', { r: 0.5 }), 0, 0, 0);
  const rdrw = K.G(reg); K.B(rdrw, 0.27, 0.07, 0.32, M('#3d454d'), 0, 0.012, 0); K.B(rdrw, 0.01, 0.02, 0.1, chromeM, 0.14, 0.04, 0); rdrw.userData.keep = true; K.merge(rdrw);
  K.C(reg, 0.018, 0.018, 0.2, M('#2f363d'), 0, 0.1, 0, 8);
  const rs = K.G(reg, 0, 0.36, 0, PI / 2 - 0.25); K.B(rs, 0.3, 0.2, 0.03, M('#20262b'), 0, 0, 0); K.P(rs, 0.27, 0.17, K.m('#ffffff', { map: regScr.tex, basic: true }), 0, 0.1, 0.016); rs.userData.keep = true;
  done(reg);
  R.add('rs_register', 'cash-register', reg, { open: A.slide(rdrw, 'x', 0.18, { labels: ['Open the cash register', 'Close the cash register'], s: 'ding' }) }, { say: 'the cash register', front: V3(0.8, 0.55, 0.35) });
  // card machine, facing the customers (-x)
  const rd = K.G(r, 4.16, CT, 0.74, -PI / 2);
  K.C(rd, 0.05, 0.06, 0.02, M('#3a3f44'), 0, 0, 0, 12);
  const term = K.G(rd, 0, 0.07, 0); term.rotation.x = -0.6;
  K.RB(term, 0.09, 0.15, 0.035, 0.012, M('#24292e', { r: 0.4 }), 0, 0, 0);
  const rdScr = screenTex(K, 'rs-pay', 128, 96, (g, w, h, ok) => { rect(g, 0, 0, w, h, ok ? '#1f8a43' : '#0f2a3d'); g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.font = font(ok ? 22 : 18, 800); g.fillText(ok ? 'APPROVED' : 'TAP / INSERT', w / 2, ok ? 56 : 42); if (!ok) { g.font = font(28); g.fillText('$9.45', w / 2, 78); } });
  rdScr.draw(false);
  const rdP = K.P(term, 0.075, 0.055, K.m('#ffffff', { map: rdScr.tex, basic: true }), 0, 0.11, 0.019);
  for (let i = 0; i < 9; i++) K.B(term, 0.017, 0.011, 0.005, M('#c9cfd4'), -0.024 + (i % 3) * 0.024, 0.015 + Math.floor(i / 3) * 0.017, 0.018);
  term.userData.keep = true; K.merge(term, [rdP]);
  done(rd);
  R.add('rs_reader', 'card-machine', rd, { pay: A.once('Pay with your card', () => { rdScr.draw(true); setTimeout(() => rdScr.draw(false), 2500); }, { s: 'beep', reset: () => rdScr.draw(false) }) }, { say: 'the card reader', whole: term });
  const tj = K.G(r, 4.2, CT, 0.42);
  K.C(tj, 0.05, 0.05, 0.13, glassM, 0, 0, 0, 14, true); K.C(tj, 0.05, 0.05, 0.006, glassM, 0, 0, 0, 12);
  K.C(tj, 0.052, 0.052, 0.012, chromeM, 0, 0.13, 0, 14, true);
  for (let i = 0; i < 5; i++) { const b = K.Bs(tj, 0.06, 0.02, 0.03, M('#8fbf7a', { r: 0.8 }), Math.cos(i * 1.3) * 0.015, 0.02 + i * 0.012, Math.sin(i * 1.3) * 0.015); b.rotation.set(i, i * 0.7, 0.4); }
  K.C(tj, 0.0505, 0.0505, 0.04, art('tips', '#fff7e0', (g, w, h) => { g.fillStyle = '#7b2f2a'; g.font = font(20); g.textAlign = 'center'; g.fillText('TIPS', w / 2, h / 2 + 7); g.fillText('♥', w * 0.85, h / 2 + 7); }, { w: 128, h: 32 }), 0, 0.06, 0, 14, true);
  done(tj);
  R.add('rs_tipjar', 'tip-jar', tj, { drop: A.once('Put a coin in the tip jar', (o, eng) => bob(eng, tj, 0.015, 1), { s: 'coin' }) }, { say: 'the tip jar' });
  // the check, in a black folder by the register; asking for it brings it to our table
  const chk = K.G(r, 4.18, CT + 0.002, 1.02);
  K.Bs(chk, 0.11, 0.012, 0.22, M('#1d1d1f', { r: 0.5 }), 0, 0, 0);
  K.Bs(chk, 0.075, 0.002, 0.1, art('check', '#ffffff', (g, w, h) => { g.fillStyle = '#333'; g.font = font(11); g.fillText('CHECK', 8, 16); for (let i = 0; i < 6; i++) rect(g, 8, 26 + i * 12, 30 + (i * 17) % 36, 3, '#888'); rect(g, 8, h - 16, 60, 5, '#222'); }, { w: 80, h: 112 }), 0.0, 0.012, -0.08);
  done(chk);
  R.add('rs_check', 'check', chk, { ask: A.take(chk, V3(-1.2, CY + 0.001, 2.01), { labels: ['Ask for the check', 'Give the check back'], rot: { x: 0, y: PI / 2, z: 0 }, s: 'whoosh' }) }, { say: 'the check' });
  // sundae, whipped cream and cherries
  const sun = K.G(r, 4.25, CT, -0.45);
  K.C(sun, 0.035, 0.04, 0.006, glassM, 0, 0, 0, 14); K.C(sun, 0.008, 0.008, 0.06, glassM, 0, 0.006, 0, 8);
  K.C(sun, 0.062, 0.022, 0.08, glassM, 0, 0.066, 0, 16, true);
  for (const [x, y, z, c] of [[-0.022, 0.15, 0.012, '#f6efdc'], [0.022, 0.15, 0.012, '#6b3a22'], [0, 0.152, -0.025, '#f5a3b6']]) K.S(sun, 0.034, M(c, { r: 0.8 }), x, y, z, 1, 0.9, 1, 12);
  K.S(sun, 0.045, M('#4a2a18', { r: 0.2 }), 0, 0.172, 0, 1, 0.25, 1, 12);
  const wh = K.G(sun, 0, 0.18, 0); K.S(wh, 0.04, M('#ffffff', { r: 0.85 }), 0, 0.012, 0, 1, 0.7, 1, 12); K.S(wh, 0.024, M('#ffffff', { r: 0.85 }), 0, 0.04, 0, 1, 0.9, 1, 10);
  wh.userData.keep = true; K.merge(wh); wh.scale.setScalar(0.001); wh.visible = false;
  done(sun);
  R.add('rs_sundae', 'sundae', sun, {}, { say: 'the sundae' });
  const wc = K.G(r, 4.43, CT, -0.72);
  K.C(wc, 0.028, 0.028, 0.14, art('whip', '#ffffff', (g, w, h) => { rect(g, 0, h * 0.3, w, h * 0.4, '#d6312a'); g.fillStyle = '#ffffff'; g.font = font(11); g.textAlign = 'center'; g.fillText('WHIPPED', w / 2, h / 2 - 2); g.fillText('CREAM', w / 2, h / 2 + 12); }, { w: 96, h: 64 }), 0, 0, 0, 12);
  K.S(wc, 0.028, M('#d0d4d8', { mt: 0.6, r: 0.3 }), 0, 0.14, 0, 1, 0.5, 1, 10); K.C(wc, 0.006, 0.01, 0.03, M('#ffffff'), 0, 0.15, 0, 6);
  done(wc);
  const showCream = (v, eng) => { wh.visible = v; if (eng && v) eng.tween(wh.scale, { x: 1, y: 1, z: 1 }, 500); else wh.scale.setScalar(v ? 1 : 0.001); };
  R.add('rs_whipped', 'whipped-cream', wc, { add: A.once('Add whipped cream to the sundae', (o, eng) => { if (eng) wiggle(eng, wc, 'z', 0.4, 2, 120); showCream(true, eng); }, { s: 'spray', reset: () => showCream(false) }) }, { say: 'the whipped cream' });
  const chr = K.G(r, 4.2, CT, -0.92);
  K.C(chr, 0.05, 0.035, 0.04, glassM, 0, 0, 0, 14, true);
  const cherry = (p, x, y, z) => { K.S(p, 0.012, M('#9e0f1f', { r: 0.2 }), x, y, z, 1, 1, 1, 8); const s = K.C(p, 0.0012, 0.0012, 0.03, M('#4a7a2a'), x, y + 0.01, z, 4); s.rotation.z = 0.3; };
  for (let i = 0; i < 8; i++) cherry(chr, Math.cos(i * 0.8) * 0.025 * (i % 2 ? 1 : 0.5), 0.02 + (i % 3) * 0.008, Math.sin(i * 0.8) * 0.025 * (i % 2 ? 1 : 0.5));
  const oneCherry = K.G(chr, 0.0, 0.045, 0.0); cherry(oneCherry, 0, 0, 0); oneCherry.userData.keep = true; K.merge(oneCherry);
  done(chr);
  R.add('rs_cherry', 'cherry', chr, { take: A.take(oneCherry, V3(0.05, 0.255, 0.47), { labels: ['Put a cherry on top', 'Take the cherry off'], s: 'pop' }) }, { say: 'the cherries' });
  const trs = K.G(r, 4.3, CT, -3.45);
  for (let i = 0; i < 4; i++) K.RB(trs, 0.42, 0.014, 0.32, 0.01, M(i % 2 ? '#7b2f2a' : '#5a3826', { r: 0.5 }), 0, i * 0.016, 0);
  const topTray = K.G(trs, 0, 0.064, 0); K.RB(topTray, 0.42, 0.014, 0.32, 0.01, M('#7b2f2a', { r: 0.5 }), 0, 0, 0); topTray.userData.keep = true;
  done(trs);
  R.add('rs_trays', 'tray', trs, { take: A.take(topTray, V3(-0.7, -0.05, 0.25), { labels: ['Take a tray', 'Put the tray back'], s: 'whoosh' }) }, { say: 'the trays' });

  // ---------- dessert case at the end of the counter: cake, pie, fruit salad, cupcakes, brownies, flan, Jell-O
  const cs = K.G(r, 4.35, 0, 2.2);
  K.B(cs, 0.7, 0.95, 1.3, M('#a8322d', { r: 0.4 }), 0, 0, 0); K.B(cs, 0.02, 0.05, 1.3, chromeM, -0.35, 0.88, 0);
  K.B(cs, 0.7, 0.01, 1.3, M('#f7f4ee'), 0, 0.95, 0);
  for (const [x, z] of [[-0.34, -0.64], [0.34, -0.64], [-0.34, 0.64], [0.34, 0.64]]) K.B(cs, 0.02, 0.6, 0.02, chromeM, x, 0.95, z);
  K.B(cs, 0.72, 0.03, 1.32, chromeM, 0, 1.55, 0);
  K.B(cs, 0.66, 0.008, 1.26, glassM, 0, 1.25, 0);
  const pane = (w, h, x, z, ry) => { const p = K.P(cs, w, h, K.m('#e6f3fa', { o: 0.18, r: 0.05, side: true }), x, 1.25, z, ry); p.castShadow = false; return p; };
  const panes = [pane(1.26, 0.6, 0.34, 0, PI / 2), pane(0.66, 0.6, 0, -0.64, 0), pane(0.66, 0.6, 0, 0.64, 0)];
  K.B(cs, 0.6, 0.012, 0.02, K.m('#ffffff', { basic: true }), 0, 1.535, 0);
  const csDoor = K.G(cs, -0.35, 1.55, 0);
  const dp = K.P(csDoor, 1.26, 0.6, K.m('#e6f3fa', { o: 0.18, r: 0.05, side: true }), 0, -0.3, 0, PI / 2); dp.castShadow = false;
  K.B(csDoor, 0.025, 0.025, 1.28, chromeM, -0.01, -0.62, 0);
  csDoor.userData.keep = true; K.merge(csDoor, [dp]);
  K.merge(flatten(cs), panes, { vc: true });
  let caseOpen = false;
  R.add('rs_case', 'dessert', cs, { open: A.hinge(csDoor, 'z', -1.25, { labels: ['Open the dessert case', 'Close the dessert case'], s: 'drawer', sc: 'drawer', after: v => { caseOpen = v; } }) }, { say: 'the dessert case', focus: dp });
  const S1 = 0.955, S2 = 1.26;
  const cake = K.G(r, 4.37, S1, 1.78);
  K.C(cake, 0.12, 0.08, 0.015, plateM, 0, 0, 0, 20); K.C(cake, 0.015, 0.015, 0.05, plateM, 0, 0.015, 0, 8); K.C(cake, 0.13, 0.13, 0.01, plateM, 0, 0.065, 0, 22);
  const layerM = K.m('#ffffff', { map: K.canvasTex('rs-cakeside', 64, 32, (g, w, h) => { rect(g, 0, 0, w, h, '#5a3220'); rect(g, 0, 10, w, 4, '#f3e2c4'); rect(g, 0, 21, w, 4, '#f3e2c4'); }), r: 0.7 });
  const cakeBody = (p, a0, len) => {
    mesh(p, new THREE.CylinderGeometry(0.11, 0.11, 0.09, 24, 1, false, a0, len), layerM, 0, 0.045, 0);
    mesh(p, new THREE.CylinderGeometry(0.112, 0.112, 0.012, 24, 1, false, a0, len), M('#7a4428', { r: 0.5 }), 0, 0.096, 0);
  };
  const cakeTop = K.G(cake, 0, 0.075, 0); cakeBody(cakeTop, PI / 3, PI * 5 / 3);
  for (let i = 0; i < 6; i++) { const a = PI / 3 + 0.4 + i * 0.85; K.S(cakeTop, 0.012, M('#9e0f1f', { r: 0.2 }), Math.sin(a) * 0.085, 0.11, Math.cos(a) * 0.085, 1, 1, 1, 6); }
  const cslice = K.G(cakeTop); cakeBody(cslice, 0, PI / 3); K.S(cslice, 0.012, M('#9e0f1f', { r: 0.2 }), Math.sin(PI / 6) * 0.085, 0.11, Math.cos(PI / 6) * 0.085, 1, 1, 1, 6);
  cslice.userData.keep = true; K.merge(cslice);
  done(cake);
  R.add('rs_cake', 'cake', cake, { take: A.take(cslice, V3(-0.55, 0.25, 0.15), { labels: ['Take a slice of cake', 'Put the slice back'], hide: true, needs: () => caseOpen, needsMsg: 'closed' }) }, { say: 'the cake' });
  const pi_ = K.G(r, 4.37, S1, 2.24);
  K.C(pi_, 0.105, 0.085, 0.035, M('#e8e2d6', { r: 0.3 }), 0, 0, 0, 20);
  K.C(pi_, 0.1, 0.1, 0.012, K.m('#ffffff', { map: K.canvasTex('rs-pie', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#a33a2a'); for (let i = 0; i < 5; i++) { rect(g, 4 + i * 12, 0, 6, h, '#e0a95e'); rect(g, 0, 4 + i * 12, w, 6, '#d9a05b'); } }), r: 0.7 }), 0, 0.035, 0, 20);
  K.T(pi_, 0.1, 0.012, M('#d9a05b', { r: 0.7 }), 0, 0.046, 0, PI * 2, PI / 2, 0);
  done(pi_);
  R.add('rs_pie', 'pie', pi_, {}, { say: 'the pie' });
  const fs = K.G(r, 4.37, S1, 2.62);
  K.C(fs, 0.075, 0.045, 0.06, glassM, 0, 0, 0, 16, true); K.C(fs, 0.045, 0.045, 0.004, glassM, 0, 0, 0, 12);
  ['#d5222c', '#f0a632', '#7fbf3f', '#5b2a5e', '#f3d335', '#d5222c', '#f0a632', '#7fbf3f', '#f3d335', '#5b2a5e', '#d5222c', '#f0a632', '#7fbf3f', '#f3d335'].forEach((c, i) => { const a = i * 2.3, rr = 0.012 + (i % 3) * 0.018; const b = K.Bs(fs, 0.022, 0.02, 0.022, M(c, { r: 0.4 }), Math.cos(a) * rr, 0.04 + (i % 4) * 0.008, Math.sin(a) * rr); b.rotation.set(i, i * 0.5, 0); });
  done(fs);
  R.add('rs_fruitsalad', 'fruit-salad', fs, {}, { say: 'the fruit salad' });
  const cc = K.G(r, 4.37, S2, 1.72);
  const paperM = K.m('#ffffff', { map: K.tex.stripes('#f5a3b6', '#ffffff', [6, 1]), r: 0.7 });
  for (const [x, z, c] of [[-0.06, -0.05, '#f5a3b6'], [0.05, -0.04, '#fff3d6'], [0, 0.06, '#8d5a3b']]) {
    K.C(cc, 0.028, 0.021, 0.035, paperM, x, 0, z, 12);
    K.S(cc, 0.03, M(c, { r: 0.75 }), x, 0.04, z, 1, 0.6, 1, 10); K.S(cc, 0.02, M(c, { r: 0.75 }), x, 0.058, z, 1, 0.8, 1, 8);
    for (let i = 0; i < 4; i++) K.Bs(cc, 0.006, 0.003, 0.002, M(['#e53935', '#1e88e5', '#fdd835', '#43a047'][i]), x + Math.cos(i * 1.6) * 0.016, 0.058, z + Math.sin(i * 1.6) * 0.016);
  }
  done(cc);
  R.add('rs_cupcake', 'cupcake', cc, {}, { say: 'the cupcakes' });
  const bw = K.G(r, 4.37, S2, 2.0);
  K.C(bw, 0.075, 0.06, 0.01, plateM, 0, 0, 0, 16);
  const browM = K.m('#ffffff', { map: K.tex.noise('#4a2a1a', [1, 1], 0.12), r: 0.5 });
  for (const [x, y, z, ry] of [[-0.028, 0.01, -0.02, 0.1], [0.03, 0.01, -0.015, -0.2], [0.0, 0.01, 0.035, 0.3], [0.0, 0.036, 0.0, 0.7]]) { const b = K.Bs(bw, 0.05, 0.026, 0.05, browM, x, y, z); b.rotation.y = ry; }
  done(bw);
  R.add('rs_brownie', 'brownie', bw, {}, { say: 'the brownies' });
  const fl = K.G(r, 4.37, S2, 2.3);
  K.C(fl, 0.07, 0.055, 0.01, plateM, 0, 0, 0, 16); K.C(fl, 0.058, 0.058, 0.004, M('#a5551b', { r: 0.15 }), 0, 0.01, 0, 16);
  K.C(fl, 0.042, 0.052, 0.05, M('#f2c46b', { r: 0.45 }), 0, 0.012, 0, 18); K.C(fl, 0.043, 0.043, 0.006, M('#a5551b', { r: 0.15 }), 0, 0.06, 0, 18);
  done(fl);
  R.add('rs_flan', 'flan', fl, {}, { say: 'the flan' });
  const jl = K.G(r, 4.37, S2, 2.6), jlIn = K.G(jl);
  for (const [x, z, c] of [[-0.04, -0.03, '#e53935'], [0.04, -0.02, '#43a047'], [0, 0.05, '#e53935']]) {
    K.C(jl, 0.03, 0.026, 0.06, glassM, x, 0, z, 12, true);
    K.C(jlIn, 0.027, 0.024, 0.042, K.m(c, { o: 0.85, r: 0.1 }), x, 0.004, z, 12); K.S(jlIn, 0.012, M('#ffffff', { r: 0.85 }), x, 0.052, z, 1, 0.7, 1, 8);
  }
  jlIn.userData.keep = true; K.merge(jlIn);
  done(jl);
  R.add('rs_jello', 'jell-o', jl, { wiggle: A.once('Wiggle the Jell-O', (o, eng) => { if (eng) wiggle(eng, jlIn, 'z', 0.06, 6, 70); }, { s: 'pop' }) }, { say: 'the Jell-O' });

  // ---------- back bar against the right wall: coffee machine, soda fountain, ice, menu board
  const bb2 = K.G(r, 6.2, 0, -1.6);
  K.B(bb2, 0.55, 0.95, 4.2, woodM, 0, 0, 0); K.B(bb2, 0.6, 0.04, 4.25, M('#f2ede3', { r: 0.3 }), -0.02, 0.95, 0);
  for (let i = 0; i < 6; i++) K.B(bb2, 0.01, 0.75, 0.6, panelM, -0.28, 0.1, -1.75 + i * 0.7);
  for (let i = 0; i < 4; i++) { const cupS = K.C(bb2, 0.035, 0.028, 0.06, plateM, -0.05, 0.99 + i * 0.05, 1.7, 12); cupS.scale.y = 0.95; }
  for (let i = 0; i < 6; i++) glass(bb2, -0.12 + (i % 2) * 0.08, 0.99, 1.2 + Math.floor(i / 2) * 0.09, 0.03, 0.1);
  done(bb2);
  const BT = 0.99;
  const cof = K.G(r, 6.18, BT, -2.9, -PI / 2);
  K.RB(cof, 0.4, 0.42, 0.3, 0.03, steelM, 0, 0, 0); K.B(cof, 0.42, 0.03, 0.32, M('#2f2f31'), 0, 0.42, 0);
  for (const x of [-0.09, 0.09]) { K.C(cof, 0.03, 0.03, 0.04, M('#2f2f31'), x, 0.25, 0.17, 10); K.C(cof, 0.006, 0.006, 0.1, M('#2f2f31'), x, 0.25, 0.25, 6).rotation.x = PI / 2; }
  K.B(cof, 0.36, 0.02, 0.12, M('#2f2f31'), 0, 0.03, 0.2);
  const cofLed = K.B(cof, 0.06, 0.02, 0.006, K.m('#7fe0a7', { e: '#2ecc71', ei: 0 }), 0.12, 0.35, 0.152); cofLed.userData.keep = true;
  const pot = K.G(cof, -0.1, 0.05, 0.2); K.C(pot, 0.05, 0.055, 0.11, glassM, 0, 0, 0, 12, true); K.C(pot, 0.048, 0.053, 0.06, M('#3b2416', { r: 0.2 }), 0, 0.003, 0, 12); K.C(pot, 0.05, 0.03, 0.03, M('#2f2f31'), 0, 0.11, 0, 12); K.B(pot, 0.012, 0.08, 0.02, M('#2f2f31'), 0.065, 0.02, 0);
  done(cof);
  R.add('rs_coffee', 'coffee-maker', cof, { on: A.power(v => { cofLed.material.emissiveIntensity = v ? 1.4 : 0; }, { labels: ['Turn on the coffee machine', 'Turn off the coffee machine'], s: 'click', loop: 'coffee' }) }, { say: 'the coffee machine' });
  const sod = K.G(r, 6.2, BT, -1.6, -PI / 2);
  K.RB(sod, 0.52, 0.62, 0.34, 0.03, M('#2f363d', { r: 0.4 }), 0, 0, 0);
  K.P(sod, 0.48, 0.26, art('soda', '#20262b', (g, w, h) => { [['COLA', '#8b2b1f'], ['ORANGE', '#e67e22'], ['LEMON', '#9ccc3d'], ['WATER', '#4aa3df']].forEach(([t, c], i) => { rect(g, 6 + i * 46, 10, 42, h - 20, c); g.fillStyle = '#ffffff'; g.font = font(10); g.textAlign = 'center'; g.fillText(t, 27 + i * 46, h / 2 + 4); }); }, { w: 192, h: 104 }), 0, 0.45, 0.172);
  for (let i = 0; i < 4; i++) { K.C(sod, 0.012, 0.008, 0.04, chromeM, -0.17 + i * 0.113, 0.25, 0.14, 8); K.B(sod, 0.03, 0.06, 0.012, M('#d0d5da'), -0.17 + i * 0.113, 0.17, 0.165); }
  K.B(sod, 0.5, 0.02, 0.14, steelM, 0, 0.0, 0.17);
  const sCup = K.G(sod, -0.057, 0.02, 0.15); K.C(sCup, 0.034, 0.026, 0.11, K.m('#ffffff', { map: K.tex.stripes('#ffffff', '#d6312a', [6, 1]), r: 0.6, side: true }), 0, 0, 0, 12, true);
  const sLvl = level(sCup, 0, 0.004, 0, 0.03, M('#5a2a14', { r: 0.2 }), 0.03); sCup.userData.keep = true;
  done(sod);
  R.add('rs_soda', 'soda', sod, { refill: A.once('Get a refill', (o, eng) => { if (!eng) { sLvl.scale.y = 0.1; return; } sLvl.scale.y = 0.03; eng.tween(sLvl.scale, { y: 0.1 }, 1100); }, { s: 'pour', reset: () => { sLvl.scale.y = 0.03; } }) }, { say: 'the soda fountain' });
  const ic = K.G(r, 6.2, BT, -0.55, -PI / 2);
  K.B(ic, 0.34, 0.01, 0.28, steelM, 0, 0, 0);
  for (const s of [-1, 1]) { K.B(ic, 0.34, 0.12, 0.01, steelM, 0, 0, s * 0.135); K.B(ic, 0.01, 0.12, 0.28, steelM, s * 0.165, 0, 0); }
  const iceM = K.m('#eef7fb', { o: 0.75, r: 0.05 });
  for (let i = 0; i < 18; i++) { const c = K.Bs(ic, 0.03, 0.03, 0.03, iceM, -0.12 + (i % 6) * 0.048, 0.08 + (i % 2) * 0.01, -0.09 + Math.floor(i / 6) * 0.09); c.rotation.set(i * 0.7, i, 0); }
  const scoop = K.G(ic, 0.05, 0.12, 0.05); K.C(scoop, 0.03, 0.025, 0.06, steelM, 0, 0, 0, 10).rotation.x = 1.2; K.C(scoop, 0.008, 0.008, 0.08, M('#2f2f31'), 0, 0.03, -0.06, 6).rotation.x = 1.2; scoop.userData.keep = true; K.merge(scoop);
  K.merge(flatten(ic), [], {});
  R.add('rs_ice', 'ice', ic, { scoop: A.once('Scoop some ice', (o, eng) => bob(eng, scoop, 0.06, 1), { s: 'whoosh' }) }, { say: 'the ice' });
  const mbd = K.G(r, 6.47, 1.75, -1.6);
  K.B(mbd, 0.04, 1.06, 3.06, darkWood, 0, -0.03, 0);
  K.P(mbd, 3.0, 1.0, art('menuboard', '#262422', (g, w, h) => {
    g.textAlign = 'left';
    const cols = [[['BURGERS', '$8'], ['FRIES', '$3'], ['HOT DOGS', '$5'], ['SANDWICHES', '$7']], [['SOUP', '$5'], ['SALADS', '$7'], ['STEAK', '$15'], ['PIZZA', '$10']], [['PANCAKES', '$6'], ['MILKSHAKES', '$4'], ['COFFEE', '$2'], ['DESSERTS', '$5']]];
    cols.forEach((col, ci) => col.forEach(([t, p], i) => { g.fillStyle = '#f3e7cf'; g.font = font(17); g.fillText(t, 18 + ci * 200, 50 + i * 40); g.fillStyle = '#f6c544'; g.textAlign = 'right'; g.fillText(p, 188 + ci * 200, 50 + i * 40); g.textAlign = 'left'; }));
    rect(g, 0, 0, w, 8, '#a8322d'); rect(g, 0, h - 8, w, 8, '#a8322d');
  }, { w: 600, h: 200 }), -0.025, 0.5, 0, -PI / 2);
  done(mbd);
  R.add('rs_menuboard', 'menu-board', mbd, {}, { say: 'the menu board', front: V3(-1, 0.1, 0.15) });

  // ---------- back wall: the pass to the kitchen (soup, juice, bell, orders), sign, specials, picture, kitchen door, apron
  const PY = 1.02;
  const pass = K.G(r, 0.5, 0, -6.0);
  K.B(pass, 2.3, 0.04, 0.5, steelM, 0, 0.98, 0);
  for (const x of [-0.6, 0.6]) { K.B(pass, 0.5, 0.06, 0.14, steelM, x, 1.7, -0.04); K.B(pass, 0.44, 0.01, 0.1, K.m('#ff7a3a', { basic: true }), x, 1.695, -0.04); }
  K.C(pass, 0.008, 0.008, 2.0, chromeM, 0, 1.76, 0.09, 6).rotation.z = PI / 2;
  const kplate = K.G(pass, 0.2, PY, -0.05); plate(kplate, 0, 0, 0, 0.12); burgerOn(kplate, 0, 0.016, 0);
  done(pass);
  const soup = K.G(r, -0.25, PY, -5.95);
  bowl(soup, 0, 0, 0, 0.085, 0.06);
  K.C(soup, 0.078, 0.078, 0.004, M('#d9532b', { r: 0.5 }), 0, 0.048, 0, 18);
  for (let i = 0; i < 5; i++) K.Bs(soup, 0.012, 0.01, 0.012, M('#d9a25a'), Math.cos(i * 1.3) * 0.035, 0.054, Math.sin(i * 1.3) * 0.035);
  for (let i = 0; i < 6; i++) K.Bs(soup, 0.006, 0.002, 0.004, M('#3f8a3a'), Math.cos(i * 2.1) * 0.05, 0.053, Math.sin(i * 2.1) * 0.05);
  const steam = K.G(soup, 0, 0.07, 0), puffs = [];
  const puffM = K.m('#ffffff', { o: 0.35, r: 1 });
  for (let i = 0; i < 3; i++) puffs.push(K.S(steam, 0.022, puffM.clone(), (i - 1) * 0.025, i * 0.03, 0, 1, 1.4, 1, 8));
  steam.userData.keep = true;
  done(soup);
  let soupHere = false;
  R.tick((dt, t) => { if (!soupHere) return; puffs.forEach((p, i) => { const k = ((t * 0.5 + i / 3) % 1); p.position.y = k * 0.12; p.material.opacity = 0.35 * (1 - k); }); });
  R.add('rs_soup', 'soup', soup, {
    order: A.take(soup, V3(-1.6, CY + 0.019, 3.0), { labels: ['Order the soup', 'Send the soup back'], s: 'ding', after: v => { soupHere = v; steam.visible = v; } }),
    taste: A.once('Taste the soup', (o, eng) => bob(eng, soup, 0.02, 1), { s: 'pop', needs: o => o.st.order }),
  }, { say: 'the soup' });
  steam.visible = false;
  const ju = K.G(r, 0.15, PY, -5.95);
  glass(ju, 0, 0, 0, 0.035, 0.13);
  K.C(ju, 0.032, 0.028, 0.105, M('#f39a1e', { r: 0.4 }), 0, 0.006, 0, 14);
  const os = K.C(ju, 0.03, 0.03, 0.007, M('#f7b23b', { r: 0.4 }), 0.035, 0.13, 0, 12); os.rotation.x = PI / 2;
  done(ju);
  R.add('rs_juice', 'juice', ju, { order: A.take(ju, V3(-1.22, CY, 2.72), { labels: ['Order an orange juice', 'Send the juice back'], s: 'ding' }) }, { say: 'the orange juice' });
  const bell = K.G(r, 1.3, PY, -5.85);
  K.C(bell, 0.04, 0.045, 0.012, M('#2f2f31'), 0, 0, 0, 14); K.S(bell, 0.035, K.m('#d9c27a', { mt: 0.9, r: 0.2 }), 0, 0.012, 0, 1, 0.8, 1, 14);
  const plunger = K.G(bell, 0, 0.04, 0); K.C(plunger, 0.004, 0.004, 0.015, M('#2f2f31'), 0, 0, 0, 6); K.S(plunger, 0.007, M('#2f2f31'), 0, 0.016, 0, 1, 0.7, 1, 6); plunger.userData.keep = true; K.merge(plunger);
  done(bell);
  R.add('rs_bell', 'bell', bell, { ring: A.once('Ring the bell', (o, eng) => bob(eng, plunger, -0.006, 1, 70), { s: 'ding' }) }, { say: 'the bell' });
  const ord = K.G(r, 0.5, 1.62, -5.86);
  K.Bs(ord, 0.44, 0.012, 0.014, steelM, 0, 0.176, -0.004);
  [-0.135, 0, 0.135].forEach((x, i) => { const t = K.Bs(ord, 0.115, 0.18, 0.002, art('ticket' + i, '#fff1a8', (g, w, h) => { rect(g, 0, 0, w, 22, '#e0b23a'); g.fillStyle = '#2b2b2b'; g.font = font(14); g.fillText('#' + (21 + i), 6, 17); for (let j = 0; j < 6; j++) rect(g, 6, 32 + j * 13, 22 + ((j + i) * 17) % 32, 4, '#3a3a3a'); }, { w: 64, h: 112 }), x, 0, 0); t.rotation.z = (i - 1) * 0.06; });
  done(ord);
  R.add('rs_order', 'order', ord, { read: A.once('Read the order', (o, eng) => { if (eng) wiggle(eng, ord, 'z', 0.04, 2, 100); }, { s: 'whoosh' }) }, { say: 'the orders' });
  const sg = K.G(r, 0.5, 2.45, -5.985);
  K.B(sg, 2.7, 0.62, 0.03, darkWood, 0, -0.31, -0.01);
  K.P(sg, 2.6, 0.54, sign('name', 520, 108, '#7b2f2a', '#ffe6a8', [['SUNNY TABLE', 50, 44], ['R E S T A U R A N T', 22, 86, 700]], g => { g.strokeStyle = '#ffe6a8'; g.lineWidth = 3; g.strokeRect(8, 8, 504, 92); }), 0, 0, 0.012);
  done(sg);
  R.add('rs_sign', 'restaurant', sg, {}, { say: 'the restaurant sign' });
  const sp2 = K.G(r, -3.7, 1.6, -5.985);
  K.B(sp2, 1.04, 1.24, 0.03, darkWood, 0, -0.62, -0.01);
  K.P(sp2, 0.96, 1.16, art('special', '#2b3330', (g, w, h) => {
    g.textAlign = 'center'; g.fillStyle = '#f6efe0'; g.font = "700 26px 'Comic Sans MS', 'Chalkboard SE', cursive"; g.fillText("TODAY'S SPECIAL", w / 2, 40);
    g.strokeStyle = '#f6efe0'; g.lineWidth = 2; g.beginPath(); g.moveTo(40, 52); g.lineTo(w - 40, 52); g.stroke();
    g.font = "700 30px 'Comic Sans MS', 'Chalkboard SE', cursive"; g.fillStyle = '#f6c544'; g.fillText('Lasagna', w / 2, 100);
    g.fillStyle = '#f6efe0'; g.font = "20px 'Comic Sans MS', 'Chalkboard SE', cursive"; g.fillText('with garlic bread', w / 2, 128); g.fillText('$12.99', w / 2, 158);
    g.fillText('Soup of the day:', w / 2, 200); g.fillStyle = '#f39a7a'; g.font = "700 24px 'Comic Sans MS', 'Chalkboard SE', cursive"; g.fillText('Tomato', w / 2, 228);
    g.strokeStyle = '#f6efe0'; g.lineWidth = 2; g.beginPath(); g.arc(w / 2, 262, 16, 0, PI); g.stroke(); g.beginPath(); g.moveTo(w / 2 - 22, 262); g.lineTo(w / 2 + 22, 262); g.stroke();
  }, { w: 240, h: 290 }), 0, 0, 0.012);
  done(sp2);
  R.add('rs_special', 'todays-special', sp2, {}, { say: "today's special" });
  const pic = K.G(r, -5.6, 1.75, -5.985);
  K.B(pic, 0.62, 0.48, 0.03, M('#c8a35a', { r: 0.35, mt: 0.4 }), 0, -0.24, -0.01);
  K.P(pic, 0.54, 0.4, art('picture', '#f3d9a4', (g, w, h) => { rect(g, 0, h * 0.62, w, h * 0.38, '#8c5a3c'); g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(w * 0.36, h * 0.62, 34, 8, 0, 0, PI * 2); g.fill(); rect(g, w * 0.36 - 20, h * 0.36, 40, 34, '#ffffff'); g.beginPath(); g.ellipse(w * 0.36, h * 0.36, 20, 5, 0, 0, PI * 2); g.fillStyle = '#5a3220'; g.fill(); g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.beginPath(); g.arc(w * 0.36 + 22, h * 0.48, 9, -1.4, 1.4); g.stroke(); g.fillStyle = '#d9a05b'; g.beginPath(); g.moveTo(w * 0.62, h * 0.62); g.lineTo(w * 0.86, h * 0.62); g.lineTo(w * 0.74, h * 0.4); g.fill(); rect(g, w * 0.62, h * 0.6, w * 0.24, 4, '#a33a2a'); }, { w: 160, h: 120 }), 0, 0, 0.012);
  done(pic);
  R.add('rs_picture', 'picture', pic, {}, { say: 'the picture' });
  // kitchen door: swings into the kitchen
  K.Bs(deco, 0.06, 2.15, 0.14, frameM, 2.57, 0, -6.06); K.Bs(deco, 0.06, 2.15, 0.14, frameM, 3.53, 0, -6.06); K.Bs(deco, 1.02, 0.06, 0.14, frameM, 3.05, 2.12, -6.06);
  const kd = K.G(r, 2.62, 0, -6.04);
  K.B(kd, 0.86, 2.08, 0.04, M('#a8322d', { r: 0.45 }), 0.43, 0, 0);
  K.B(kd, 0.86, 0.3, 0.046, steelM, 0.43, 0, 0);
  const port = K.C(kd, 0.13, 0.13, 0.05, glassM, 0.43, 1.45, 0, 18); port.rotation.x = PI / 2; port.position.set(0.43, 1.45, 0);
  K.T(kd, 0.13, 0.014, steelM, 0.43, 1.45, 0.0, PI * 2, 0, 0);
  K.B(kd, 0.18, 0.05, 0.05, steelM, 0.7, 1.0, 0);
  done(kd);
  R.add('rs_kdoor', 'door', kd, { open: A.hinge(kd, 'y', 1.3, { labels: ['Open the kitchen door', 'Close the kitchen door'], s: 'door', sc: 'doorClose' }) }, { say: 'the kitchen door' });
  const apr = K.G(r, 3.95, 1.0, -5.96);
  K.C(apr, 0.008, 0.008, 0.05, chromeM, 0, 0.72, 0.02, 6).rotation.x = PI / 2;
  const aprM = M('#2f5d8a', { r: 0.85 });
  K.B(apr, 0.22, 0.2, 0.012, aprM, 0, 0.42, 0.012); K.RB(apr, 0.4, 0.44, 0.014, 0.02, aprM, 0, 0.0, 0.014);
  K.B(apr, 0.16, 0.1, 0.004, M('#5a86b5', { r: 0.85 }), 0, 0.12, 0.023);
  K.T(apr, 0.1, 0.008, aprM, 0, 0.62, 0.012, PI, 0, 0);
  for (const s of [-1, 1]) { const t = K.B(apr, 0.02, 0.3, 0.006, aprM, s * 0.2, 0.1, 0.016); t.rotation.z = s * 0.2; }
  done(apr);
  R.add('rs_apron', 'apron', apr, { take: A.take(apr, V3(3.95, 1.2, -5.3), { labels: ['Put on the apron', 'Hang the apron back'], hide: true, s: 'whoosh' }) }, { say: 'the apron' });
  // restroom door on the right wall, near the back
  const rr = K.G(r, 6.47, 0, -5.0);
  K.B(rr, 0.04, 2.05, 0.88, M('#8c5a3c', { r: 0.55 }), 0, 0, 0);
  K.B(rr, 0.05, 2.1, 0.05, darkWood, 0, 0, -0.46); K.B(rr, 0.05, 2.1, 0.05, darkWood, 0, 0, 0.46); K.B(rr, 0.05, 0.05, 0.97, darkWood, 0, 2.08, 0);
  K.S(rr, 0.028, K.m('#c9a96a', { r: 0.25, mt: 0.9 }), -0.05, 1.0, 0.34, 1, 1, 1, 10);
  K.P(rr, 0.32, 0.4, art('restroom', '#ffffff', (g, w, h) => {
    rect(g, 0, 0, w, h, '#1f5c8f'); g.fillStyle = '#ffffff';
    circ(g, w * 0.3, 32, 10, '#ffffff'); rect(g, w * 0.3 - 10, 46, 20, 40, '#ffffff'); rect(g, w * 0.3 - 9, 86, 7, 30, '#ffffff'); rect(g, w * 0.3 + 2, 86, 7, 30, '#ffffff');
    circ(g, w * 0.7, 32, 10, '#ffffff'); g.beginPath(); g.moveTo(w * 0.7, 46); g.lineTo(w * 0.7 - 16, 96); g.lineTo(w * 0.7 + 16, 96); g.fill(); rect(g, w * 0.7 - 8, 96, 6, 20, '#ffffff'); rect(g, w * 0.7 + 2, 96, 6, 20, '#ffffff');
    rect(g, w / 2 - 1, 24, 2, 96, '#ffffff'); g.font = font(18); g.textAlign = 'center'; g.fillText('RESTROOMS', w / 2, 146);
  }, { w: 128, h: 160 }), -0.025, 1.6, 0, -PI / 2);
  done(rr);
  R.add('rs_restroom', 'restroom', rr, {}, { say: 'the restroom', front: V3(-1, 0.1, 0.2) });
  // ceiling fan
  const fan = K.G(r, 0.4, H, -0.6);
  K.C(fan, 0.012, 0.012, 0.3, metalM, 0, -0.3, 0, 6); K.C(fan, 0.08, 0.1, 0.1, metalM, 0, -0.4, 0, 14);
  const blades = K.G(fan, 0, -0.36, 0);
  for (let i = 0; i < 4; i++) { const b = K.Bs(blades, 0.55, 0.012, 0.13, darkWood, 0, 0, 0); b.position.set(Math.cos(i * PI / 2) * 0.33, 0, Math.sin(i * PI / 2) * 0.33); b.rotation.y = -i * PI / 2; }
  blades.userData.keep = true; K.merge(blades);
  done(fan);
  let fanOn = false;
  R.tick(dt => { if (fanOn) blades.rotation.y += dt * 5; });
  R.add('rs_fan', 'ceiling-fan', fan, { on: A.power(v => { fanOn = v; }, { labels: ['Turn on the fan', 'Turn off the fan'], s: 'click' }) }, { say: 'the ceiling fan', labelY: H - 0.5 });

  // ---------- the kitchen behind the pass and the kitchen door (only seen through them)
  const kit = K.G(r);
  const tileM = K.m('#ffffff', { map: K.tex.tiles('#f4f4f2', '#cfd3d6', 4, [6, 2]), r: 0.4 });
  K.P(kit, 5.6, 2.6, K.m('#ffffff', { map: K.tex.tiles('#9a9fa4', '#7f858b', 2, [6, 3]), r: 0.7 }), 1.5, 0.002, -7.4, 0, -PI / 2);
  K.P(kit, 5.6, 3.0, tileM, 1.5, 1.5, -8.7, 0);
  K.P(kit, 2.6, 3.0, tileM, -1.3, 1.5, -7.4, PI / 2); K.P(kit, 2.6, 3.0, tileM, 4.3, 1.5, -7.4, -PI / 2);
  K.P(kit, 5.6, 2.6, M('#e9e9e6'), 1.5, 3.0, -7.4, 0, PI / 2);
  K.B(kit, 2.2, 0.9, 0.6, steelM, 0.5, 0, -6.6);
  K.B(kit, 1.4, 0.9, 0.7, steelM, 0.6, 0, -8.3); K.B(kit, 1.6, 0.5, 0.7, steelM, 0.6, 2.1, -8.3);
  for (const x of [0.3, 0.9]) { K.C(kit, 0.12, 0.12, 0.18, steelM, x, 0.9, -8.2, 14); }
  K.B(kit, 0.9, 1.8, 0.5, steelM, 3.6, 0, -8.3);
  K.merge(flatten(kit), [], {});

  // ---------- finish: merge the static pieces
  K.merge(flatten(deco), [], { vc: true });
  R.bounds = { minX: -W / 2 + 0.4, maxX: W / 2 - 0.4, minZ: -D / 2 + 0.4, maxZ: D / 2 - 0.4 };
}

// ================================================================ CLOTHING STORE
function clothing(K0, R) {
  const K = liteKit(K0);
  const { THREE } = K, V3 = (x, y, z) => new THREE.Vector3(x, y, z), PI = Math.PI;
  const { flatten, done, M, font, rect, circ, art, sign, mesh } = placeKit(K, 'cs');
  R.lights('day', [-3, 8, 5]);
  R.cfg.p = 'cs';
  const r = R.root, W = 12, D = 11, H = 3.2;
  R.shell({ w: W, d: D, h: H, floor: K.m('#ffffff', { map: K.tex.wood('#dcc29a', '#d1b58a', [1, 1]), r: 0.42 }), wall: K.m('#f5f2ed', { r: 0.9 }), ceil: K.m('#fbfaf7', { r: 0.95 }), base: '#cbbfab',
    windows: [{ side: 'front', c: -3.3, w: 3.9, y: 0.34, h: 2.2, view: 'city', n: 2, noObj: true },
      { side: 'front', c: 4.3, w: 2.0, y: 0.95, h: 1.4, view: 'city' }],
    openings: [{ side: 'front', a: 1.05, b: 2.15, lo: 0, hi: 2.3 }] });
  R.start = { pos: [1.6, 1.6, 4.3], from: [1.6, 1.6, 7.8], yaw: 0.3 };
  R.ambient = ['hum'];

  // ---------- materials
  const deco = K.G(r);   // static pieces, merged at the end
  const chromeM = K.m('#d3d6d9', { mt: 0.85, r: 0.22 });
  const blackM = M('#26272a', { r: 0.45 });
  const woodM = K.m('#ffffff', { map: K.tex.wood('#c9a27a', '#bb946c', [1, 1]), r: 0.55 });
  const whiteM = M('#f7f6f2', { r: 0.5 });
  const glassM = K.m('#e6f3fa', { o: 0.22, r: 0.05, side: true });
  const goldM = K.m('#e2b84f', { mt: 0.9, r: 0.25 });
  const silverM = K.m('#e3e6e9', { mt: 0.9, r: 0.2 });
  const formM = M('#f1ede6', { r: 0.35 });
  const velvetM = M('#2c2b3a', { r: 0.95 });
  const pat = (k, bg, draw, rep = [4, 4], o = {}) => K.m('#ffffff', { map: K.canvasTex('cs-' + k, o.w || 64, o.h || 64, (g, w, h) => { rect(g, 0, 0, w, h, bg); draw(g, w, h); }, rep), r: o.r ?? 0.85 });
  const denimM = pat('denim', '#4a6fa5', (g, w, h) => {
    for (let i = 0; i < 180; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,40,0.13)'; g.fillRect(K.rnd() * w, K.rnd() * h, 6, 1); }
    g.strokeStyle = 'rgba(255,255,255,0.08)'; for (let i = -h; i < w; i += 4) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.stroke(); }
  }, [7, 7]);
  const plaidM = pat('plaid', '#b3262b', (g, w, h) => {
    g.globalAlpha = 0.55; rect(g, 0, 18, w, 16, '#1f2a44'); rect(g, 18, 0, 16, h, '#1f2a44');
    g.globalAlpha = 0.7; rect(g, 0, 50, w, 3, '#f2d64b'); rect(g, 50, 0, 3, h, '#f2d64b');
    g.globalAlpha = 0.3; rect(g, 0, 4, w, 5, '#000000'); rect(g, 4, 0, 5, h, '#000000'); g.globalAlpha = 1;
  }, [5, 5]);
  const polkaM = pat('polka', '#c8333a', (g) => { circ(g, 16, 16, 7, '#ffffff'); circ(g, 48, 48, 7, '#ffffff'); }, [8, 8]);
  const cordM = pat('cord', '#8a5a33', (g, w, h) => { for (let i = 0; i < 8; i++) { rect(g, i * 8, 0, 4, h, '#9c693d'); rect(g, i * 8 + 4, 0, 1, h, '#6e4526'); } }, [10, 2]);
  const knit = (k, c, rep = [12, 12]) => pat('knit' + k, c, (g) => { g.globalAlpha = 0.2; g.fillStyle = '#000000'; for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { g.beginPath(); g.ellipse(i * 8 + 4, j * 8 + 4, 2.4, 3.6, 0, 0, PI * 2); g.fill(); } g.globalAlpha = 1; }, rep, { r: 0.95 });
  const heatherM = K.m('#ffffff', { map: K.tex.noise('#9a9ca0', [6, 6], 0.12), r: 0.95 });

  // ---------- garment kit: flat silhouettes with soft (bevelled) edges, cut from outlines in meters
  const shapeOf = pts => { const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]); return s; };
  // half an outline from the top centre to the bottom centre; the other half is its mirror
  const sym = half => [...half, ...half.filter(p => p[0] !== 0).reverse().map(([x, y]) => [-x, y])];
  const mir = pts => pts.map(([x, y]) => [-x, y]).reverse();
  const geoCache = new Map();
  const cut = (p, key, pts, mat, o = {}) => {
    const dep = o.d ?? 0.02, bev = o.b ?? 0.008, ck = key + '|' + dep + '|' + bev;
    let geo = geoCache.get(ck);
    if (!geo) { geo = new THREE.ExtrudeGeometry(shapeOf(pts), { depth: dep, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 2, curveSegments: 4, steps: 1 }); geo.translate(0, 0, -dep / 2); geoCache.set(ck, geo); }
    const me = mesh(p, geo.clone(), mat, o.x || 0, o.y || 0, o.z || 0);
    me.castShadow = false;   // flat cloth: its shadow adds a draw call and is barely seen
    if (o.s) me.scale.setScalar(o.s);
    return me;
  };
  const SH = {
    tee: sym([[0, -0.075], [0.045, -0.05], [0.075, -0.005], [0.2, -0.035], [0.32, -0.15], [0.265, -0.24], [0.2, -0.19], [0.205, -0.68], [0, -0.68]]),
    long: sym([[0, -0.08], [0.05, -0.05], [0.08, 0], [0.21, -0.04], [0.27, -0.12], [0.31, -0.62], [0.235, -0.63], [0.205, -0.26], [0.205, -0.7], [0, -0.7]]),
    body: sym([[0, -0.09], [0.05, -0.05], [0.08, 0], [0.205, -0.04], [0.21, -0.68], [0, -0.68]]),
    dress: sym([[0, -0.09], [0.06, -0.04], [0.08, 0], [0.12, 0], [0.13, -0.1], [0.16, -0.18], [0.13, -0.36], [0.3, -0.95], [0, -0.98]]),
    skirt: sym([[0, 0], [0.17, 0], [0.18, -0.05], [0.3, -0.55], [0, -0.57]]),
    pants: sym([[0, 0], [0.2, 0], [0.21, -0.2], [0.23, -0.98], [0.05, -0.98], [0.02, -0.32], [0, -0.28]]),
    leggings: sym([[0, 0], [0.16, 0], [0.165, -0.25], [0.12, -0.95], [0.05, -0.95], [0.02, -0.3], [0, -0.27]]),
    shorts: sym([[0, 0], [0.2, 0], [0.22, -0.15], [0.25, -0.42], [0.05, -0.42], [0.02, -0.28], [0, -0.26]]),
    tank: sym([[0, -0.12], [0.07, -0.07], [0.085, 0], [0.12, 0], [0.13, -0.1], [0.2, -0.2], [0.2, -0.66], [0, -0.66]]),
    vest: sym([[0, -0.22], [0.075, 0], [0.13, -0.01], [0.15, -0.1], [0.21, -0.2], [0.215, -0.64], [0, -0.66]]),
    swim: sym([[0, -0.12], [0.06, -0.05], [0.07, 0], [0.1, 0], [0.11, -0.1], [0.15, -0.2], [0.13, -0.38], [0.17, -0.5], [0.15, -0.56], [0.05, -0.5], [0, -0.52]]),
    onesie: sym([[0, -0.04], [0.04, -0.02], [0.05, 0], [0.1, -0.02], [0.16, -0.08], [0.13, -0.13], [0.1, -0.11], [0.1, -0.3], [0.09, -0.34], [0.04, -0.4], [0, -0.4]]),
    footies: sym([[0, -0.04], [0.04, -0.02], [0.05, 0], [0.11, -0.02], [0.15, -0.08], [0.19, -0.3], [0.14, -0.31], [0.11, -0.12], [0.11, -0.36], [0.12, -0.6], [0.165, -0.62], [0.165, -0.66], [0.03, -0.66], [0.03, -0.42], [0, -0.4]]),
    bib: sym([[0, -0.12], [0.1, -0.12], [0.1, -0.3], [0.15, -0.32], [0.16, -0.66], [0.04, -0.66], [0.02, -0.46], [0, -0.44]]),
    sleeve: [[0.2, -0.04], [0.27, -0.12], [0.31, -0.58], [0.235, -0.58], [0.205, -0.26]],
    cuff: [[0.235, -0.58], [0.31, -0.58], [0.315, -0.65], [0.238, -0.65]],
    collar: sym([[0, 0.005], [0.1, 0.012], [0.14, -0.03], [0.12, -0.125], [0.045, -0.075], [0, -0.115]]),
  };
  // a print drawn in the garment's own meters: x from -0.5 to 0.5, y down from 0 (the neck) to 1
  const gArt = (k, bg, draw, o = {}) => {
    const t = K.canvasTex('cs-g-' + k, 256, 256, (g, w, h) => { rect(g, 0, 0, w, h, bg); g.save(); g.scale(w, h); g.translate(0.5, 0); draw(g); g.restore(); });
    t.offset.set(0.5, 1); return K.m('#ffffff', { map: t, r: o.r ?? 0.8 });
  };
  const line = (g, pts, c, wd) => { g.strokeStyle = c; g.lineWidth = wd; g.lineCap = 'round'; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const [x, y] of pts.slice(1)) g.lineTo(x, y); g.stroke(); };
  const dot = (g, x, y, rr, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, rr, 0, PI * 2); g.fill(); };
  const hangerM = M('#b58a5c', { r: 0.5 });
  const hanger = (p, w = 0.42) => {
    const g = K.G(p);
    for (const s of [-1, 1]) { const b = K.Bs(g, w / 2 + 0.01, 0.02, 0.014, hangerM, s * w / 4, -0.052, 0); b.rotation.z = -s * 0.3; }
    K.C(g, 0.003, 0.003, 0.035, chromeM, 0, -0.03, 0, 5); K.T(g, 0.02, 0.003, chromeM, 0, 0.022, 0, PI * 1.3, 0, 0);
    return g;
  };
  // a garment on its hanger: the group sits at the hook and the garment faces +z of the group
  const hang = (x, y, z, ry, build, o = {}) => { const g = K.G(r, x, y, z, ry); if (o.hanger !== false) hanger(g, o.hw); const c = K.G(g, 0, o.drop ?? -0.04, 0); build(c); return g; };
  const nest = (g) => { done(g); g.userData.keep = true; return g; };
  // a rod centred on (x, y, z) along an axis ('x', 'y' or 'z')
  const rod = (p, rr, len, mat, x, y, z, ax = 'x', seg = 8) => { const me = K.C(p, rr, rr, len, mat, 0, 0, 0, seg); me.position.set(x, y, z); if (ax === 'x') me.rotation.z = PI / 2; else if (ax === 'z') me.rotation.x = PI / 2; return me; };
  let dressTaken = false;

  // ---------- lights, ceiling track spots, door, outside
  R.ceilingLight(0, 0.6, { i: 12, dist: 16, color: '#fff4e2' });
  R.lightSwitch(0.75, 1.25, D / 2 - 0.012, PI);
  R.startStates = { cs_light: { on: true } };
  for (const z of [2.2, -1.6]) {
    K.Bs(deco, 8.5, 0.03, 0.05, blackM, 0, H - 0.03, z);
    for (let i = 0; i < 6; i++) { const can = K.C(deco, 0.04, 0.05, 0.14, blackM, -3.6 + i * 1.45, H - 0.2, z, 10); can.rotation.x = (i % 2 ? 0.45 : -0.45); }
  }
  const frameM = M('#2c2c2e', { r: 0.4, mt: 0.4 });
  K.Bs(deco, 0.06, 2.3, 0.14, frameM, 1.02, 0, D / 2); K.Bs(deco, 0.06, 2.3, 0.14, frameM, 2.18, 0, D / 2); K.Bs(deco, 1.22, 0.08, 0.14, frameM, 1.6, 2.26, D / 2);
  const dPivot = K.G(r, 1.08, 0, D / 2 - 0.02);
  K.Bs(dPivot, 1.04, 0.1, 0.05, frameM, 0.52, 0, 0); K.Bs(dPivot, 1.04, 0.1, 0.05, frameM, 0.52, 2.12, 0);
  K.Bs(dPivot, 0.06, 2.22, 0.05, frameM, 0.03, 0, 0); K.Bs(dPivot, 0.06, 2.22, 0.05, frameM, 1.01, 0, 0);
  const dGlass = K.P(dPivot, 0.92, 2.02, K.m('#d6ecfb', { o: 0.18, r: 0.05 }), 0.52, 1.11, 0); dGlass.castShadow = false;
  const bar = K.C(dPivot, 0.014, 0.014, 0.7, chromeM, 0.52, 1.0, -0.06, 8); bar.rotation.z = PI / 2;
  K.Bs(dPivot, 0.3, 0.12, 0.004, sign('hours', 150, 60, '#ffffff', '#1f3b57', [['OPEN', 26, 22], ['10am – 9pm', 14, 46, 600]]), 0.75, 1.45, 0.027);
  K.merge(dPivot, [dGlass]);
  R.add('cs_door', 'door', dPivot, { open: A.hinge(dPivot, 'y', 1.45, { s: 'door' }) }, { say: 'the door', focus: dGlass });
  R.entryDoor = 'cs_door';
  const outside = K.G(r);
  K.P(outside, 30, 7, K.m('#ffffff', { map: K.tex.noise('#b7b4ac', [10, 3], 0.05), r: 0.95 }), 0, -0.004, D / 2 + 3.5, 0, -PI / 2);
  K.P(outside, 40, 14, K.m('#ffffff', { basic: true, map: K.tex.sky('#8cc4f2', '#e6f2fb', 'city') }), 0, 5, D / 2 + 7, PI);
  K.B(outside, 3.4, 0.55, 0.08, sign('front', 500, 80, '#1f3b57', '#f4e7c9', [['MAPLE & CO.', 48, 42]]), 1.6, 2.62, D / 2 + 0.16);
  K.merge(outside);
  // by the door: shopping baskets, umbrella stand, plant
  const bk = K.G(r, 0.45, 0, 4.95);
  const basketOne = (p, y) => { const g = K.G(p, 0, y, 0); const bm = M('#c0392b', { r: 0.5 }); K.B(g, 0.42, 0.008, 0.3, bm, 0, 0, 0); for (const s of [-1, 1]) { K.B(g, 0.42, 0.2, 0.008, bm, 0, 0, s * 0.15); K.B(g, 0.008, 0.2, 0.3, bm, s * 0.21, 0, 0); } const hd = K.T(g, 0.15, 0.007, blackM, 0, 0.2, 0, PI, 0, 0); hd.rotation.y = PI / 2; return g; };
  basketOne(bk, 0); basketOne(bk, 0.05);
  const topBasket = basketOne(bk, 0.1); topBasket.userData.keep = true; K.merge(topBasket, [], { vc: true });
  done(bk);
  R.add('cs_basket', 'shopping-basket', bk, { take: A.take(topBasket, V3(-0.45 + 0.9, 0.8, -4.95 + 0.6), { labels: ['Pick up a basket', 'Put the basket back'], s: 'whoosh' }) }, { say: 'the shopping baskets' });
  const um = K.G(r, 2.65, 0, 4.95);
  K.C(um, 0.12, 0.11, 0.45, M('#2f3e4e', { r: 0.4 }), 0, 0, 0, 16, true); K.C(um, 0.11, 0.11, 0.01, M('#2f3e4e'), 0, 0.01, 0, 14);
  [['#d6312a', -0.04, 0.03, 0.12], ['#2f6fb0', 0.04, -0.02, -0.1], ['#f1c232', 0.0, 0.05, 0.05]].forEach(([c, x, z, t]) => {
    const u = K.G(um, x, 0.02, z); u.rotation.z = t; K.C(u, 0.035, 0.01, 0.62, M(c, { r: 0.5 }), 0, 0.12, 0, 8); K.C(u, 0.006, 0.006, 0.16, blackM, 0, 0.74, 0, 6); K.T(u, 0.03, 0.007, blackM, -0.03, 0.9, 0, PI, 0, 0);
  });
  done(um);
  R.add('cs_umbrella', 'umbrella', um, {}, { say: 'the umbrellas' });
  R.add('cs_plant', 'plant', plant(K, r, 5.45, 0, 4.75, 1.2, '#1f3b57'), {}, { say: 'the plant' });

  // ---------- the store window: a platform behind the glass, a mannequin in a dress, hat boxes
  const disp = K.G(r, -3.3, 0, 5.02);
  K.B(disp, 3.9, 0.3, 0.8, whiteM, 0, 0, 0); K.B(disp, 3.92, 0.025, 0.82, woodM, 0, 0.3, 0);
  for (const [x, c] of [[-1.45, '#d9b8a0'], [-1.35, '#9fc2c9']]) K.C(disp, 0.16, 0.16, 0.17, M(c, { r: 0.6 }), x, 0.325 + (c === '#9fc2c9' ? 0.17 : 0), 0.05, 18);
  K.Bs(disp, 0.5, 0.36, 0.02, sign('newin', 200, 144, '#ffffff', '#1f3b57', [['NEW', 44, 52], ['SEASON', 30, 100]]), 1.3, 0.325, 0.12);
  const mq = K.G(disp, 0.05, 0.325, -0.05, 2.6);
  const mannequinBody = (g, o = {}) => {
    K.C(g, 0.2, 0.22, 0.025, chromeM, 0, 0, 0, 20); K.C(g, 0.012, 0.012, 0.32, chromeM, 0.03, 0.025, -0.06, 6);
    if (!o.legs) for (const s of [-1, 1]) K.C(g, 0.06, 0.045, 0.8, formM, s * 0.075, 0.07, 0, 12);
    if (!o.feet) for (const s of [-1, 1]) K.RB(g, 0.07, 0.06, 0.2, 0.02, formM, s * 0.075, 0.025, 0.04);
    if (!o.torso) { K.S(g, 0.16, formM, 0, 0.9, 0, 1, 0.65, 0.72, 16); K.C(g, 0.15, 0.12, 0.42, formM, 0, 0.98, 0, 16); }
    K.S(g, 0.16, formM, 0, 1.38, 0, 1.25, 0.45, 0.72, 16);
    if (!o.arms) for (const s of [-1, 1]) { const a = K.C(g, 0.04, 0.032, 0.62, formM, s * 0.205, 0.79, 0, 10); a.rotation.z = s * 0.07; K.S(g, 0.035, formM, s * 0.215, 0.77, 0, 0.8, 1.3, 0.6, 10); }
    K.C(g, 0.04, 0.045, 0.1, formM, 0, 1.43, 0, 10);
    K.S(g, 0.095, formM, 0, 1.62, 0.005, 0.85, 1.12, 0.92, 16);
  };
  mannequinBody(mq);
  const tealM = M('#2a8c8c', { r: 0.7 });
  K.C(mq, 0.158, 0.128, 0.42, tealM, 0, 0.98, 0, 16);
  mesh(mq, new THREE.LatheGeometry([[0.128, 0.99], [0.14, 0.94], [0.2, 0.75], [0.27, 0.52], [0.272, 0.5]].map(([x, y]) => new THREE.Vector2(x, y)).reverse(), 18), tealM);
  for (const s of [-1, 1]) K.Bs(mq, 0.03, 0.06, 0.13, tealM, s * 0.1, 1.38, 0);
  K.T(mq, 0.06, 0.004, goldM, 0, 1.45, 0.03, PI * 2, PI / 2 - 0.35, 0);
  nest(mq);
  done(disp);
  R.add('cs_mannequin', 'mannequin', mq, {}, { say: 'the mannequin' });
  R.add('cs_display', 'store-window', disp, {}, { say: 'the store window', front: V3(0.25, 0.35, -1) });

  // ---------- left wall (women): a long rail with dresses, a skirt, a blouse, a swimsuit, a tank top
  rod(deco, 0.014, 4.3, chromeM, -5.62, 1.9, 1.75, 'z');
  for (const z of [3.85, -0.35]) K.Bs(deco, 0.36, 0.03, 0.03, chromeM, -5.8, 1.89, z);
  K.Bs(deco, 1.4, 0.3, 0.02, sign('women', 280, 60, '#f5f2ed', '#1f3b57', [['WOMEN', 36, 32]]), -5.97, 2.4, 1.75).rotation.y = PI / 2;
  const LW = (z, build, o) => hang(-5.6, 1.92, z, PI / 2, build, o);
  const dressM = gArt('dress', '#f4c430', g => {
    rect(g, -0.16, 0.34, 0.32, 0.035, '#ffffff');
    for (let i = 0; i < 26; i++) { const x = ((i * 37) % 52) / 100 - 0.26, y = 0.42 + ((i * 53) % 52) / 100; dot(g, x, y, 0.012, '#ffffff'); dot(g, x, y, 0.005, '#e07a1f'); }
  });
  const dr = LW(3.45, c => cut(c, 'dress', SH.dress, dressM));
  done(dr);
  R.add('cs_dress', 'dress', dr, { take: A.take(dr, V3(-5.3, 1.98, -5.36), { labels: ['Take the dress to the fitting room', 'Put the dress back'], rot: { x: 0, y: 0, z: 0 }, s: 'whoosh', after: v => { dressTaken = v; } }) }, { say: 'the yellow dress' });
  const pd = LW(2.8, c => cut(c, 'dress', SH.dress, polkaM));
  done(pd);
  R.add('cs_polka', 'polka-dots', pd, {}, { say: 'the polka-dot dress' });
  const skM = gArt('skirt', '#1f3b57', g => { for (let i = 0; i < 9; i++) line(g, [[-0.15 + i * 0.0375, 0.06], [-0.27 + i * 0.0675, 0.56]], 'rgba(0,0,0,0.25)', 0.006); rect(g, -0.18, 0, 0.36, 0.05, '#18304a'); });
  const sk = LW(2.15, c => { cut(c, 'skirt', SH.skirt, skM, { y: -0.05 }); for (const s of [-1, 1]) K.Bs(c, 0.02, 0.06, 0.02, chromeM, s * 0.15, -0.05, 0); }, { hw: 0.36 });
  done(sk);
  R.add('cs_skirt', 'skirt', sk, {}, { say: 'the skirt' });
  // size divider on the rail
  const sz = K.G(r, -5.62, 1.9, 1.83, PI / 2);
  K.Bs(sz, 0.12, 0.14, 0.005, sign('size', 60, 70, '#1f3b57', '#ffffff', [['M', 38, 44]], g => { circ(g, 30, 10, 6, '#f5f2ed'); }), 0, -0.15, 0);
  done(sz);
  R.add('cs_size', 'size', sz, { check: A.once('Check the size', (o, eng) => { if (eng) wiggle(eng, sz, 'z', 0.25, 2, 120); }, { s: 'click' }) }, { say: 'the size', front: V3(0, 0, 1) });
  const blM = gArt('blouse', '#cfe0f2', g => {
    line(g, [[0, 0.09], [0, 0.7]], '#e2d6c4', 0.018);
    for (let i = 0; i < 6; i++) dot(g, 0, 0.13 + i * 0.1, 0.008, '#b8a68a');
    g.fillStyle = '#fffaf2'; g.beginPath(); g.moveTo(-0.08, 0); g.lineTo(0, 0.09); g.lineTo(-0.11, 0.12); g.closePath(); g.fill(); g.beginPath(); g.moveTo(0.08, 0); g.lineTo(0, 0.09); g.lineTo(0.11, 0.12); g.closePath(); g.fill();
    line(g, [[-0.08, 0], [0, 0.09], [0.08, 0]], '#d8ccb8', 0.004);
  });
  const bl = LW(1.5, c => cut(c, 'long', SH.long, blM));
  done(bl);
  R.add('cs_blouse', 'blouse', bl, {}, { say: 'the blouse' });
  const swM = gArt('swim', '#1aa3a3', g => { for (let i = 0; i < 5; i++) { g.fillStyle = '#ffd166'; g.beginPath(); g.ellipse(-0.08 + (i % 3) * 0.08, 0.2 + i * 0.06, 0.025, 0.012, 0.4, 0, PI * 2); g.fill(); } });
  const sw = LW(0.85, c => cut(c, 'swim', SH.swim, swM), { hw: 0.32 });
  done(sw);
  R.add('cs_swimsuit', 'swimsuit', sw, {}, { say: 'the swimsuit' });
  const tkM = gArt('tank', '#f08a6c', g => { rect(g, -0.2, 0.56, 0.4, 0.02, '#ffffff'); });
  const tk = LW(0.25, c => cut(c, 'tank', SH.tank, tkM), { hw: 0.34 });
  done(tk);
  R.add('cs_tanktop', 'tank-top', tk, {}, { say: 'the tank top' });
  const eh = K.G(r, -5.62, 1.92, -0.2, PI / 2);
  hanger(eh); done(eh);
  R.add('cs_hanger', 'hanger', eh, { take: A.take(eh, V3(-5.3, 1.6, -0.2), { labels: ['Take a hanger', 'Put the hanger back'], s: 'whoosh' }) }, { say: 'the hanger' });

  // ---------- left wall, front-facing: the denim jacket (its parts can be tapped), sweatpants, leggings
  for (const z of [-0.95, -1.75, -2.45]) { K.Bs(deco, 0.36, 0.025, 0.025, chromeM, -5.8, 1.93, z); K.Bs(deco, 0.02, 0.05, 0.02, chromeM, -5.62, 1.93, z); }
  const dj = K.G(r, -5.6, 1.95, -0.95, PI / 2);
  hanger(dj, 0.44);
  const djc = K.G(dj, 0, -0.04, 0);
  cut(djc, 'body', SH.body, denimM, { d: 0.024 });
  cut(djc, 'sleeveL', mir(SH.sleeve), denimM, { d: 0.022 }); cut(djc, 'cuffL', mir(SH.cuff), denimM, { d: 0.024 });
  K.Bs(djc, 0.1, 0.1, 0.012, denimM, -0.1, -0.33, 0.02); K.Bs(djc, 0.115, 0.035, 0.014, denimM, -0.1, -0.235, 0.024); K.S(djc, 0.008, silverM, -0.1, -0.215, 0.034, 1, 1, 0.5, 8);
  K.Bs(djc, 0.4, 0.06, 0.014, denimM, 0, -0.68, 0.018);
  const sl = K.G(djc); cut(sl, 'sleeve', SH.sleeve, denimM, { d: 0.022 }); nest(sl);
  const cf = K.G(djc); cut(cf, 'cuff', SH.cuff, denimM, { d: 0.026 }); K.S(cf, 0.007, silverM, 0.28, -0.615, 0.02, 1, 1, 0.5, 8); nest(cf);
  const cl = K.G(djc, 0, 0, 0.018); cut(cl, 'collar', SH.collar, denimM, { d: 0.01, b: 0.005 }); nest(cl);
  const pk = K.G(djc, 0.1, -0.33, 0.02); K.Bs(pk, 0.1, 0.1, 0.012, denimM, 0, 0, 0); K.Bs(pk, 0.115, 0.035, 0.014, denimM, 0, 0.095, 0.004); K.S(pk, 0.008, silverM, 0, 0.115, 0.014, 1, 1, 0.5, 8); nest(pk);
  const bt = K.G(djc, 0, 0, 0.025); K.Bs(bt, 0.05, 0.56, 0.006, denimM, 0, -0.66, -0.004); for (let i = 0; i < 5; i++) K.S(bt, 0.014, silverM, 0, -0.16 - i * 0.12, 0.002, 1, 1, 0.5, 10); nest(bt);
  nest(djc);   // the parts live in this sub-group, so it is kept (and merged on its own) instead of being flattened away
  done(dj);
  R.add('cs_sleeve', 'sleeve', sl, {}, { say: 'the sleeve' });
  R.add('cs_cuff', 'cuff', cf, {}, { say: 'the cuff' });
  R.add('cs_collar', 'collar', cl, {}, { say: 'the collar' });
  R.add('cs_pocket', 'pocket', pk, {}, { say: 'the pocket' });
  R.add('cs_button', 'button', bt, {}, { say: 'the buttons' });
  R.add('cs_denim', 'denim', dj, {}, { say: 'the denim jacket' });
  // sweatpants on a clip hanger: the waistband and the drawstring can be tapped
  const sp = K.G(r, -5.6, 1.95, -1.75, PI / 2);
  K.Bs(sp, 0.42, 0.02, 0.014, hangerM, 0, -0.03, 0); K.C(sp, 0.003, 0.003, 0.03, chromeM, 0, -0.01, 0, 5); K.T(sp, 0.02, 0.003, chromeM, 0, 0.04, 0, PI * 1.3, 0, 0);
  for (const s of [-1, 1]) K.Bs(sp, 0.025, 0.05, 0.03, chromeM, s * 0.17, -0.06, 0);
  const spc = K.G(sp, 0, -0.07, 0);
  cut(spc, 'pants', SH.pants, heatherM, { d: 0.03 });
  for (const s of [-1, 1]) K.Bs(spc, 0.1, 0.06, 0.032, M('#8a8c90', { r: 0.95 }), s * 0.18, -0.98, 0);
  const wb = K.G(spc, 0, -0.075, 0.003); K.Bs(wb, 0.43, 0.075, 0.034, knit('wb', '#7f8186', [20, 3]), 0, 0, 0); nest(wb);
  const ds = K.G(spc, 0, -0.04, 0.03);
  for (const s of [-1, 1]) { const cd = K.C(ds, 0.004, 0.004, 0.2, whiteM, s * 0.018, -0.2, 0, 6); cd.rotation.z = s * 0.06; K.C(ds, 0.005, 0.005, 0.022, M('#cfd3d6', { mt: 0.6 }), s * 0.024, -0.215, 0, 6); }
  K.T(ds, 0.012, 0.0035, whiteM, 0, -0.005, 0, PI * 2, 0, 0);
  nest(ds);
  nest(spc);
  done(sp);
  R.add('cs_waistband', 'waistband', wb, {}, { say: 'the waistband' });
  R.add('cs_drawstring', 'drawstring', ds, { pull: A.once('Tighten the drawstring', (o, eng) => bob(eng, ds, 0.03, 2, 140), { s: 'zip' }) }, { say: 'the drawstring' });
  R.add('cs_sweatpants', 'sweatpants', sp, {}, { say: 'the sweatpants' });
  const lgM = gArt('leggings', '#1b1c20', g => { for (const s of [-1, 1]) line(g, [[s * 0.15, 0.05], [s * 0.12, 0.92]], '#5a5f6b', 0.01); }, { r: 0.4 });
  const lg = K.G(r, -5.6, 1.95, -2.45, PI / 2);
  K.Bs(lg, 0.36, 0.02, 0.014, hangerM, 0, -0.03, 0); K.T(lg, 0.02, 0.003, chromeM, 0, 0.04, 0, PI * 1.3, 0, 0); K.C(lg, 0.003, 0.003, 0.03, chromeM, 0, -0.01, 0, 5);
  for (const s of [-1, 1]) K.Bs(lg, 0.025, 0.05, 0.03, chromeM, s * 0.14, -0.06, 0);
  cut(K.G(lg, 0, -0.07, 0), 'leggings', SH.leggings, lgM, { d: 0.016 });
  done(lg);
  R.add('cs_leggings', 'leggings', lg, {}, { say: 'the leggings' });

  // ---------- left wall, back: a pegboard with packs (drawings, not words, on the packs)
  K.Bs(deco, 0.02, 1.1, 1.2, pat('peg', '#e8dfd0', (g) => { for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) circ(g, 8 + i * 16, 8 + j * 16, 2, '#b9ab93'); }, [8, 7], { r: 0.8 }), -5.98, 0.55, -3.5);
  const pack = (id, word, say, z, y, bg, drawPic) => {
    const g = K.G(r, -5.94, y, z, PI / 2);
    rod(g, 0.004, 0.1, chromeM, 0, 0.17, 0.04, 'z', 5);
    K.Bs(g, 0.2, 0.055, 0.006, M(bg, { r: 0.6 }), 0, 0.14, 0.06);
    K.Bs(g, 0.19, 0.24, 0.04, art('pack-' + id, '#ffffff', (gg, w, h) => { rect(gg, 0, 0, w, 18, bg); rect(gg, 0, h - 14, w, 14, bg); drawPic(gg, w, h); }, { w: 96, h: 128 }), 0, -0.1, 0.06);
    done(g);
    return R.add(id, word, g, {}, { say });
  };
  pack('cs_underwear', 'underwear', 'the underwear', -3.05, 1.2, '#2f6fb0', (g, w) => { for (let i = 0; i < 3; i++) { g.fillStyle = ['#2f6fb0', '#9aa3ab', '#1b1c20'][i]; const y = 28 + i * 30; g.beginPath(); g.moveTo(22, y); g.lineTo(74, y); g.lineTo(66, y + 22); g.lineTo(52, y + 14); g.lineTo(44, y + 14); g.lineTo(30, y + 22); g.closePath(); g.fill(); rect(g, 22, y, 52, 5, '#ffffff'); } });
  pack('cs_undershirt', 'undershirt', 'the undershirts', -3.5, 1.2, '#7a7f87', (g) => { g.fillStyle = '#f7f7f4'; g.strokeStyle = '#c8ccd0'; g.lineWidth = 2; g.beginPath(); g.moveTo(36, 30); g.lineTo(60, 30); g.lineTo(80, 44); g.lineTo(72, 56); g.lineTo(66, 50); g.lineTo(66, 104); g.lineTo(30, 104); g.lineTo(30, 50); g.lineTo(24, 56); g.lineTo(16, 44); g.closePath(); g.fill(); g.stroke(); g.fillStyle = '#d9dde0'; g.beginPath(); g.arc(48, 30, 9, 0, PI); g.fill(); });
  pack('cs_tights', 'tights', 'the tights', -3.95, 1.2, '#8e3a5a', (g) => { g.fillStyle = '#2b2b33'; g.beginPath(); g.moveTo(40, 24); g.lineTo(58, 24); g.lineTo(56, 70); g.lineTo(54, 104); g.lineTo(70, 108); g.lineTo(70, 114); g.lineTo(44, 114); g.lineTo(44, 70); g.closePath(); g.fill(); rect(g, 36, 22, 26, 6, '#45454f'); });
  const sockPic = (g, x, y, c) => { g.fillStyle = c; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 14, y); g.lineTo(x + 14, y + 44); g.quadraticCurveTo(x + 30, y + 46, x + 30, y + 56); g.quadraticCurveTo(x + 28, y + 64, x + 14, y + 62); g.lineTo(x + 4, y + 60); g.quadraticCurveTo(x - 2, y + 56, x, y + 48); g.closePath(); g.fill(); rect(g, x, y, 14, 8, '#ffffff'); rect(g, x, y + 8, 14, 2, c); };
  pack('cs_socks', 'socks', 'the socks', -3.5, 0.78, '#3a7d44', (g) => { sockPic(g, 14, 30, '#e94f37'); sockPic(g, 40, 34, '#f6c544'); sockPic(g, 66, 30, '#3f88c5'); });

  // ---------- fitting rooms (back left), the mirror, the tailor's table and the fabric
  const partM = M('#e9e2d6', { r: 0.6 });
  const fr = K.G(r, -5.3, 0, -4.9);
  K.Bs(fr, 0.04, 2.2, 1.25, partM, -0.66, 0, 0); K.Bs(fr, 0.05, 2.2, 1.25, partM, 0.69, 0, 0); K.Bs(fr, 1.38, 2.2, 0.02, partM, 0, 0, -0.6);
  K.Bs(fr, 1.38, 0.04, 1.25, partM, 0, 2.2, 0);
  K.B(fr, 0.6, 0.06, 0.32, woodM, 0.25, 0.45, -0.42); for (const x of [0.0, 0.5]) K.B(fr, 0.04, 0.45, 0.04, blackM, x, 0, -0.42);
  K.P(fr, 0.42, 1.2, K.m('#cfd8dc', { mt: 1, r: 0.06 }), -0.66 + 0.025, 1.15, -0.05, PI / 2);
  K.RB(fr, 0.05, 0.05, 0.05, 0.015, chromeM, 0, 1.98, -0.58); K.T(fr, 0.025, 0.004, chromeM, 0, 1.98, -0.56, PI, 0, 0);
  rod(fr, 0.012, 1.36, chromeM, 0, 2.18, 0.63);
  const curtM = K.m('#ffffff', { map: K.tex.stripes('#2a6f73', '#24626a', [6, 1]), r: 0.95 });
  const ct = K.G(fr, -0.67, 0.2, 0.63);
  for (let i = 0; i < 7; i++) K.RB(ct, 0.205, 1.96, 0.035, 0.015, curtM, 0.1 + i * 0.195, 0, (i % 2) * 0.03);
  nest(ct);
  done(fr);
  R.add('cs_curtains', 'curtains', ct, { open: A.power((v, ob, eng, opts) => { tw(eng, ct.scale, { x: v ? 0.16 : 1 }, 450, opts); }, { labels: ['Open the curtain', 'Close the curtain'], s: 'whoosh' }) }, { say: 'the curtain' });
  const curtainOpen = () => R.objects.find(o => o.id === 'cs_curtains').st.open;
  R.add('cs_fitting', 'fitting-room', fr, { try: A.once('Try on the dress', (o, eng) => { const d = R.objects.find(x => x.id === 'cs_dress'); if (eng && d) bob(eng, d.g, 0.05, 2, 160); }, { s: 'whoosh', needs: () => dressTaken && curtainOpen(), needsMsg: 'fitting' }) }, { say: 'the fitting room', front: V3(0.3, 0.3, 1) });
  const fr2 = K.G(deco, -3.9, 0, -4.9);
  K.Bs(fr2, 0.05, 2.2, 1.25, partM, 0.68, 0, 0); K.Bs(fr2, 1.38, 0.04, 1.25, partM, 0, 2.2, 0);
  rod(fr2, 0.012, 1.36, chromeM, 0, 2.18, 0.63);
  for (let i = 0; i < 7; i++) K.RB(fr2, 0.205, 1.96, 0.035, 0.015, curtM, -0.6 + i * 0.195, 0.2, 0.63 + (i % 2) * 0.03);
  K.Bs(deco, 1.6, 0.26, 0.02, sign('fitting', 320, 52, '#1f3b57', '#ffffff', [['FITTING ROOMS', 28, 28]]), -4.6, 2.24, -4.25);
  const mr = K.G(r, -2.85, 0, -5.28);
  K.RB(mr, 0.66, 1.82, 0.06, 0.02, M('#b58a5c', { r: 0.45 }), 0, 0.05, 0);
  const mrGlass = K.P(mr, 0.56, 1.7, K.m('#ffffff', { map: K.canvasTex('cs-mirror', 64, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#dfe8ec'); gr.addColorStop(0.45, '#f7fbfc'); gr.addColorStop(0.55, '#c9d6dc'); gr.addColorStop(1, '#e8eff2'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }), mt: 0.6, r: 0.08, e: '#ffffff', ei: 0 }), 0, 0.96, 0.032);
  for (const s of [-1, 1]) { const lgm = K.B(mr, 0.04, 0.3, 0.04, M('#b58a5c'), s * 0.25, 0, -0.12); lgm.rotation.x = 0.4; }
  K.merge(mr, [mrGlass]);
  R.add('cs_mirror', 'mirror', mr, { look: A.once('Look in the mirror', (o, eng) => { if (!eng) return; mrGlass.material.emissiveIntensity = 0.35; setTimeout(() => { mrGlass.material.emissiveIntensity = 0; }, 700); }, { s: 'chime' }) }, { say: 'the mirror', focus: mrGlass });
  // tailor's table: pants with a pinned hem, pincushion, tape measure, scissors
  const tt = K.G(deco, -1.85, 0, -4.75);
  K.B(tt, 1.2, 0.04, 0.6, woodM, 0, 0.74, 0); for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.B(tt, 0.04, 0.74, 0.04, blackM, a * 0.56, 0, b * 0.26);
  const TT = 0.78;
  const khakiM = K.m('#ffffff', { map: K.tex.noise('#c8b48a', [6, 6], 0.06), r: 0.9 });
  const pn = K.G(r, -1.85, TT + 0.012, -4.72);
  const pnc = K.G(pn, 0.45, 0, 0); pnc.rotation.set(-PI / 2, 0, -PI / 2); cut(pnc, 'pants', SH.pants, khakiM, { d: 0.02, s: 0.92 });
  const hm = K.G(pn, -0.46, 0.012, 0);
  for (const s of [-1, 1]) K.Bs(hm, 0.06, 0.008, 0.19, khakiM, 0, 0, s * 0.13);
  for (let i = 0; i < 6; i++) { const pinx = K.C(hm, 0.0018, 0.0018, 0.07, silverM, -0.0, 0.012, -0.21 + i * 0.07 + (i > 2 ? 0.06 : 0), 5); pinx.rotation.z = PI / 2; K.S(hm, 0.006, M(['#d6312a', '#f1c232', '#3f88c5'][i % 3]), -0.035, 0.012, -0.21 + i * 0.07 + (i > 2 ? 0.06 : 0), 1, 1, 1, 6); }
  nest(hm);
  done(pn);
  R.add('cs_hem', 'hem', hm, {}, { say: 'the hem', front: V3(0.25, 1, 0.45) });
  R.add('cs_pants', 'pants', pn, {}, { say: 'the pants', front: V3(0.1, 1, 0.3) });
  const pc = K.G(r, -1.55, TT, -4.98);
  K.S(pc, 0.06, M('#d6312a', { r: 0.7 }), 0, 0.045, 0, 1, 0.75, 1, 14); K.C(pc, 0.008, 0.015, 0.02, M('#3f8a3a'), 0, 0.085, 0, 6);
  for (let i = 0; i < 7; i++) { const a = i * 0.9, pg = K.G(pc, Math.cos(a) * 0.03, 0.07, Math.sin(a) * 0.03); pg.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5); K.C(pg, 0.0015, 0.0015, 0.05, silverM, 0, 0, 0, 4); K.S(pg, 0.006, M(['#f1c232', '#3f88c5', '#ffffff', '#7b3fa0'][i % 4]), 0, 0.05, 0, 1, 1, 1, 6); }
  done(pc);
  R.add('cs_pin', 'pin', pc, {}, { say: 'the pins' });
  const tm = K.G(r, -2.2, TT, -4.98);
  K.C(tm, 0.05, 0.05, 0.03, M('#f1c232', { r: 0.4 }), 0, 0, 0, 18); K.C(tm, 0.02, 0.02, 0.032, M('#2f2f31'), 0, 0, 0, 10);
  K.Bs(tm, 0.3, 0.002, 0.016, art('tape', '#fff3a0', (g, w, h) => { for (let i = 0; i < 30; i++) rect(g, i * 8, 0, 1, i % 2 ? 6 : 10, '#2b2b2b'); }, { w: 240, h: 16 }), 0.18, 0, 0.03);
  done(tm);
  R.add('cs_tape', 'tape-measure', tm, {}, { say: 'the tape measure', front: V3(0.2, 1, 0.6) });
  const sc = K.G(r, -1.88, TT, -4.99, 0.25); // at the back of the table between the tape measure and the pins, not under the pants
  for (const s of [-1, 1]) { const bl2 = K.Bs(sc, 0.15, 0.004, 0.016, silverM, 0.06, 0, 0); bl2.rotation.y = s * 0.12; const hd = K.T(sc, 0.025, 0.007, M('#d6312a', { r: 0.4 }), -0.05, 0.005, s * 0.025, PI * 2, PI / 2, 0); hd.scale.set(1, 1.4, 1); }
  done(sc);
  R.add('cs_scissors', 'scissors', sc, {}, { say: 'the scissors', front: V3(0.2, 1, 0.5) });
  const fb = K.G(r, -0.95, 0, -5.12);
  K.C(fb, 0.24, 0.22, 0.4, K.m('#ffffff', { map: K.tex.stripes('#b88a54', '#a77a46', [8, 1]), r: 0.9 }), 0, 0, 0, 18, true); K.C(fb, 0.22, 0.22, 0.01, M('#a77a46'), 0, 0.01, 0, 16);
  [[K.m('#ffffff', { map: K.tex.stripes('#e9d8c3', '#d8c2a6', [10, 1]), r: 0.95 }), -0.08, -0.06, 0.08], [plaidM, 0.09, -0.05, -0.1], [M('#2a8c8c', { r: 0.95 }), 0.0, 0.1, 0.05], [denimM, -0.1, 0.08, -0.06], [polkaM, 0.1, 0.09, 0.1]].forEach(([mat, x, z, t]) => {
    const roll = K.G(fb, x, 0.02, z); roll.rotation.set(t, 0, -t * 0.8); K.C(roll, 0.06, 0.06, 1.15, mat, 0, 0, 0, 14); K.C(roll, 0.015, 0.015, 1.17, M('#d8c7a8'), 0, -0.01, 0, 6);
  });
  done(fb);
  R.add('cs_fabric', 'fabric', fb, {}, { say: 'the fabric' });
  const ck = K.G(r, -2.85, 2.42, -5.47);
  K.C(ck, 0.17, 0.17, 0.03, K.m('#ffffff', { map: K.canvasTex('cs-clock', 128, 128, (g) => { circ(g, 64, 64, 62, '#fdfaf2'); g.fillStyle = '#2b2b2b'; for (let i = 0; i < 12; i++) { const a = i * PI / 6; g.fillRect(64 + Math.sin(a) * 50 - 2, 64 - Math.cos(a) * 50 - 5, 4, 10); } g.strokeStyle = '#2b2b2b'; g.lineCap = 'round'; g.lineWidth = 6; g.beginPath(); g.moveTo(64, 64); g.lineTo(84, 50); g.stroke(); g.lineWidth = 4; g.beginPath(); g.moveTo(64, 64); g.lineTo(62, 20); g.stroke(); circ(g, 64, 64, 5, '#1f3b57'); }), r: 0.4 }), 0, 0, 0.02, 24).rotation.x = PI / 2;
  K.T(ck, 0.17, 0.014, M('#1f3b57', { r: 0.4 }), 0, 0, 0.03, PI * 2, 0, 0);
  done(ck);
  R.add('cs_clock', 'clock', ck, {}, { say: 'the clock' });

  // ---------- kids' corner (back wall): onesie, footies, overalls, tracksuit, pajamas, a raincoat on a hook
  rod(deco, 0.012, 1.9, chromeM, 0.4, 1.38, -5.2);
  for (const x of [-0.53, 1.33]) K.Bs(deco, 0.03, 0.03, 0.32, chromeM, x, 1.37, -5.35);
  K.Bs(deco, 1.2, 0.28, 0.02, sign('kids', 240, 56, '#f5f2ed', '#e07a1f', [['KIDS', 34, 30]]), 0.4, 1.95, -5.48);
  const KR = (x, build, o) => hang(x, 1.4, -5.2, 0, build, { hw: 0.28, ...o });
  const onM = gArt('onesie', '#f7d6e0', g => { for (let i = 0; i < 6; i++) { g.fillStyle = '#f4b400'; g.beginPath(); g.ellipse(-0.06 + (i % 3) * 0.06, 0.12 + Math.floor(i / 3) * 0.1, 0.018, 0.013, 0, 0, PI * 2); g.fill(); dot(g, -0.045 + (i % 3) * 0.06, 0.112 + Math.floor(i / 3) * 0.1, 0.009, '#f4b400'); dot(g, -0.042 + (i % 3) * 0.06, 0.112 + Math.floor(i / 3) * 0.1, 0.003, '#222222'); } for (const x of [-0.02, 0, 0.02]) dot(g, x, 0.38, 0.005, '#ffffff'); });
  const on = KR(-0.35, c => cut(c, 'onesie', SH.onesie, onM));
  done(on);
  R.add('cs_onesie', 'onesie', on, {}, { say: 'the onesie' });
  const ftM = gArt('footies', '#8fc1e3', g => { for (let i = 0; i < 14; i++) { const x = ((i * 29) % 30) / 100 - 0.15, y = 0.08 + ((i * 41) % 52) / 100; g.fillStyle = '#ffffff'; g.font = '0.05px sans-serif'; dot(g, x, y, 0.012, '#fff7c2'); } line(g, [[0, 0.03], [0, 0.4]], '#d0d6db', 0.008); });
  const ft = KR(0.02, c => { cut(c, 'footies', SH.footies, ftM); for (const s of [-1, 1]) K.Bs(c, 0.13, 0.045, 0.028, M('#5b8fc9', { r: 0.9 }), s * 0.1, -0.665, 0); });
  done(ft);
  R.add('cs_footies', 'footies', ft, {}, { say: 'the footies' });
  const ov = KR(0.39, c => { cut(c, 'bib', SH.bib, denimM); for (const s of [-1, 1]) { const st = K.Bs(c, 0.025, 0.15, 0.022, denimM, s * 0.075, -0.13, 0.004); st.rotation.z = s * 0.25; K.S(c, 0.011, goldM, s * 0.08, -0.13, 0.016, 1, 1, 0.5, 8); } K.Bs(c, 0.08, 0.07, 0.012, denimM, 0, -0.26, 0.016); }, { hw: 0.22 });
  done(ov);
  R.add('cs_overalls', 'overalls', ov, {}, { say: 'the overalls' });
  const tsM = gArt('track', '#c0392b', g => { for (const s of [-1, 1]) { line(g, [[s * 0.215, 0.05], [s * 0.3, 0.6]], '#ffffff', 0.012); line(g, [[s * 0.2, 0.05], [s * 0.285, 0.6]], '#ffffff', 0.006); } line(g, [[0, 0.07], [0, 0.7]], '#e8e8e8', 0.01); });
  const tpM = gArt('trackp', '#c0392b', g => { for (const s of [-1, 1]) line(g, [[s * 0.205, 0.0], [s * 0.225, 0.98]], '#ffffff', 0.02); });
  const ts = KR(0.76, c => { cut(c, 'pants', SH.pants, tpM, { s: 0.52, y: -0.3, z: -0.012 }); cut(c, 'long', SH.long, tsM, { s: 0.6 }); });
  done(ts);
  R.add('cs_tracksuit', 'tracksuit', ts, {}, { say: 'the tracksuit' });
  const pjM = gArt('pj', '#36507a', g => { g.fillStyle = '#f4d35e'; for (let i = 0; i < 18; i++) { const x = ((i * 37) % 60) / 100 - 0.3, y = 0.06 + ((i * 53) % 92) / 100; g.beginPath(); for (let k = 0; k < 10; k++) { const a = k * PI / 5, rr = k % 2 ? 0.008 : 0.02; g.lineTo(x + Math.sin(a) * rr, y - Math.cos(a) * rr); } g.fill(); } });
  const pj = KR(1.13, c => { cut(c, 'pants', SH.pants, pjM, { s: 0.5, y: -0.28, z: -0.012 }); cut(c, 'tee', SH.tee, pjM, { s: 0.6 }); });
  done(pj);
  R.add('cs_pajamas', 'pajamas', pj, {}, { say: 'the pajamas' });
  const hk = K.G(r, 1.62, 1.5, -5.48);
  K.RB(hk, 0.04, 0.06, 0.02, 0.008, M('#b58a5c'), 0, -0.03, 0); const hkp = K.C(hk, 0.007, 0.007, 0.08, chromeM, 0, 0, 0.04, 6); hkp.rotation.x = PI / 2 - 0.4;
  done(hk);
  R.add('cs_hook', 'hook', hk, {}, { say: 'the hook' });
  const rcM = gArt('rain', '#f4c430', g => { line(g, [[0, 0.07], [0, 0.7]], '#d4a514', 0.01); for (let i = 0; i < 4; i++) dot(g, 0.025, 0.14 + i * 0.13, 0.012, '#1f3b57'); }, { r: 0.35 });
  const rc = K.G(r, 1.62, 1.47, -5.4);
  const rcc = K.G(rc, 0, -0.05, 0); cut(rcc, 'long', SH.long, rcM, { s: 0.65, d: 0.03 });
  K.S(rcc, 0.1, M('#f4c430', { r: 0.35 }), 0, 0.02, -0.03, 1, 0.8, 0.6, 12);
  done(rc);
  R.add('cs_raincoat', 'raincoat', rc, {}, { say: 'the raincoat' });

  // ---------- the counter (back right): jewelry case, card machine, ribbon, register, bags; signs on the wall
  const cnt = K.G(r, 3.2, 0, -4.1);
  K.B(cnt, 1.5, 0.92, 0.6, woodM, 0.45, 0, 0); K.B(cnt, 1.55, 0.04, 0.64, whiteM, 0.45, 0.92, 0);
  K.B(cnt, 0.9, 0.62, 0.6, whiteM, -0.75, 0, 0);
  K.B(cnt, 0.9, 0.02, 0.58, velvetM, -0.75, 0.62, 0);
  for (const x of [-1.19, -0.31]) K.B(cnt, 0.02, 0.3, 0.6, chromeM, x, 0.62, 0);
  const caseGlass = K.B(cnt, 0.9, 0.3, 0.6, glassM, -0.75, 0.62, 0); caseGlass.castShadow = false; caseGlass.userData.keep = true;
  done(cnt);
  R.add('cs_counter', 'counter', cnt, {}, { say: 'the counter' });
  const CT = 0.96, JY = 0.64, JX = 2.45;
  const nk = K.G(r, JX - 0.27, JY, -4.15);
  K.C(nk, 0.05, 0.06, 0.02, velvetM, 0, 0, 0, 14); K.C(nk, 0.015, 0.02, 0.12, velvetM, 0, 0.02, 0, 10); K.S(nk, 0.065, velvetM, 0, 0.16, 0, 1, 0.55, 0.6, 14);
  const chain = K.T(nk, 0.055, 0.0025, goldM, 0, 0.13, 0.03, PI * 2, 0.35, 0); chain.scale.set(1, 1.15, 1);
  K.S(nk, 0.012, M('#3f88c5', { r: 0.1, mt: 0.2 }), 0, 0.075, 0.05, 1, 1.2, 0.6, 10);
  done(nk);
  R.add('cs_necklace', 'necklace', nk, {}, { say: 'the necklace' });
  const bc = K.G(r, JX - 0.05, JY, -4.2);
  K.C(bc, 0.028, 0.028, 0.06, velvetM, 0, 0, 0, 14); K.T(bc, 0.035, 0.005, silverM, 0, 0.045, 0, PI * 2, PI / 2 - 0.25, 0);
  for (let i = 0; i < 6; i++) { const a = i * PI / 3; K.S(bc, 0.007, M(['#e94f37', '#f6c544', '#3f88c5'][i % 3], { r: 0.3 }), Math.cos(a) * 0.036, 0.045 + Math.sin(a) * 0.009, Math.sin(a) * 0.036, 1, 1, 1, 6); }
  done(bc);
  R.add('cs_bracelet', 'bracelet', bc, {}, { say: 'the bracelet' });
  const rg = K.G(r, JX + 0.15, JY, -4.05);
  K.RB(rg, 0.06, 0.04, 0.06, 0.008, M('#7b2f2a', { r: 0.7 }), 0, 0, 0); const lid = K.RB(rg, 0.06, 0.035, 0.012, 0.005, M('#7b2f2a', { r: 0.7 }), 0, 0.04, -0.03); lid.rotation.x = -0.35;
  K.RB(rg, 0.05, 0.008, 0.05, 0.004, M('#f6efe4'), 0, 0.034, 0);
  K.T(rg, 0.012, 0.0025, goldM, 0, 0.055, 0, PI * 2, 0, 0); K.S(rg, 0.006, M('#eaf6ff', { r: 0.02, mt: 0.1 }), 0, 0.068, 0, 1, 1, 1, 8);
  done(rg);
  R.add('cs_ring', 'ring', rg, {}, { say: 'the ring' });
  const er = K.G(r, JX + 0.32, JY, -4.15);
  K.Bs(er, 0.08, 0.1, 0.01, velvetM, 0, 0, 0).rotation.x = -0.2;
  for (const s of [-1, 1]) { K.T(er, 0.008, 0.0016, goldM, s * 0.022, 0.08, 0.01, PI * 2, 0, 0); K.S(er, 0.009, M('#f2f2f2', { r: 0.15 }), s * 0.022, 0.06, 0.012, 1, 1.3, 0.6, 8); }
  done(er);
  R.add('cs_earrings', 'earrings', er, {}, { say: 'the earrings' });
  const wt = K.G(r, JX - 0.15, JY, -3.95);
  K.C(wt, 0.022, 0.022, 0.05, velvetM, 0, 0, 0, 12); const face = K.C(wt, 0.022, 0.022, 0.01, K.m('#ffffff', { map: K.canvasTex('cs-watch', 32, 32, (g) => { circ(g, 16, 16, 16, '#fdfaf2'); g.strokeStyle = '#222'; g.lineWidth = 2; g.beginPath(); g.moveTo(16, 16); g.lineTo(16, 5); g.moveTo(16, 16); g.lineTo(24, 18); g.stroke(); }), r: 0.3 }), 0, 0.07, 0.03, 16); face.rotation.x = PI / 2 - 0.3;
  K.T(wt, 0.03, 0.007, M('#4a2c1d', { r: 0.6 }), 0, 0.055, 0.0, PI * 2, 0, 0);
  done(wt);
  R.add('cs_watch', 'watch', wt, {}, { say: 'the watch' });
  // card machine and receipt
  const rd = K.G(r, 3.05, CT, -3.92);
  K.C(rd, 0.05, 0.06, 0.02, M('#3a3f44'), 0, 0, 0, 12);
  const term = K.G(rd, 0, 0.07, 0); term.rotation.x = -0.6;
  K.RB(term, 0.09, 0.15, 0.035, 0.012, M('#24292e', { r: 0.4 }), 0, 0, 0);
  const rdScr = screenTex(K, 'cs-pay', 128, 96, (g, w, h, ok) => { rect(g, 0, 0, w, h, ok ? '#1f8a43' : '#0f2a3d'); g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.font = font(ok ? 22 : 18, 800); g.fillText(ok ? 'APPROVED' : 'TAP / INSERT', w / 2, ok ? 56 : 42); if (!ok) { g.font = font(28); g.fillText('$64.90', w / 2, 76); } });
  rdScr.draw(false);
  const rdP = K.P(term, 0.075, 0.055, K.m('#ffffff', { map: rdScr.tex, basic: true }), 0, 0.11, 0.019);
  for (let i = 0; i < 9; i++) K.B(term, 0.017, 0.011, 0.005, M('#c9cfd4'), -0.024 + (i % 3) * 0.024, 0.015 + Math.floor(i / 3) * 0.017, 0.018);
  term.userData.keep = true; K.merge(term, [rdP]);
  done(rd);
  R.add('cs_reader', 'card-machine', rd, { pay: A.once('Pay with your card', () => { rdScr.draw(true); setTimeout(() => rdScr.draw(false), 2500); }, { s: 'beep', reset: () => rdScr.draw(false) }) }, { say: 'the card reader' });
  const rcp = K.G(r, 3.25, CT, -3.95, 0.25);
  K.Bs(rcp, 0.08, 0.002, 0.16, art('receipt', '#fdfcf7', (g, w, h) => { g.fillStyle = '#333'; g.font = font(9); g.textAlign = 'center'; g.fillText('MAPLE & CO.', w / 2, 14); for (let i = 0; i < 7; i++) rect(g, 8, 24 + i * 12, 24 + ((i * 13) % 20), 3, '#555'); for (let i = 0; i < 7; i++) rect(g, w - 22, 24 + i * 12, 14, 3, '#555'); rect(g, 8, 112, w - 16, 2, '#333'); }, { w: 64, h: 128 }), 0, 0, 0);
  done(rcp);
  R.add('cs_receipt', 'receipt', rcp, {}, { say: 'the receipt', front: V3(0.1, 1, 0.35) });
  // ribbon spool and a gift box that gets wrapped
  const rb = K.G(r, 3.5, CT, -4.05);
  const ribM = M('#c0392b', { r: 0.35 });
  const spool = K.G(rb, -0.12, 0, 0.05); K.C(spool, 0.05, 0.05, 0.035, ribM, 0, 0, 0, 18); K.C(spool, 0.055, 0.055, 0.004, M('#e9e2d6'), 0, 0.035, 0, 18); K.C(spool, 0.055, 0.055, 0.004, M('#e9e2d6'), 0, 0, 0, 18);
  K.Bs(rb, 0.12, 0.002, 0.022, ribM, -0.02, 0, 0.06);
  K.RB(rb, 0.16, 0.1, 0.12, 0.006, M('#f6efe4', { r: 0.6 }), 0.1, 0, -0.03);
  const bow = K.G(rb, 0.1, 0, -0.03);
  K.Bs(bow, 0.165, 0.103, 0.022, ribM, 0, 0, 0); K.Bs(bow, 0.022, 0.103, 0.125, ribM, 0, 0, 0);
  for (const s of [-1, 1]) { const lp2 = K.T(bow, 0.025, 0.008, ribM, s * 0.025, 0.115, 0, PI * 2, 0, 0); lp2.scale.set(1, 0.6, 1); }
  bow.visible = false; bow.userData.keep = true; K.merge(bow, [], { vc: true });
  done(rb);
  R.add('cs_ribbon', 'ribbon', rb, { wrap: A.once('Wrap the gift with a ribbon', (o, eng, opts) => { bow.visible = true; if (eng && !opts?.instant) bob(eng, bow, 0.03, 1, 140); }, { s: 'whoosh', reset: () => { bow.visible = false; } }) }, { say: 'the ribbon' });
  // register
  const reg = K.G(r, 3.95, CT, -4.25);
  const regScr = screenTex(K, 'cs-reg', 256, 160, (g, w, h) => { rect(g, 0, 0, w, h, '#0f2a3d'); g.fillStyle = '#7fe0a7'; g.font = font(24, 700); g.textAlign = 'left'; g.fillText('Dress (M)    $49.90', 14, 40); g.fillText('Beanie        $15.00', 14, 76); g.fillStyle = '#ffffff'; g.fillText('TOTAL        $64.90', 14, 124); });
  regScr.draw();
  K.B(reg, 0.36, 0.1, 0.3, M('#2f363d', { r: 0.5 }), 0, 0, 0);
  const rdrw = K.G(reg); K.B(rdrw, 0.32, 0.07, 0.27, M('#3d454d'), 0, 0.012, 0); K.B(rdrw, 0.1, 0.02, 0.01, chromeM, 0, 0.04, 0.135); rdrw.userData.keep = true; K.merge(rdrw);
  K.C(reg, 0.018, 0.018, 0.2, M('#2f363d'), 0, 0.1, 0, 8);
  const rs = K.G(reg, 0, 0.36, 0, 0); K.B(rs, 0.3, 0.2, 0.03, M('#20262b'), 0, 0, 0); K.P(rs, 0.27, 0.17, K.m('#ffffff', { map: regScr.tex, basic: true }), 0, 0.1, 0.016); rs.userData.keep = true;
  done(reg);
  R.add('cs_register', 'cash-register', reg, { open: A.slide(rdrw, 'z', 0.18, { labels: ['Open the cash register', 'Close the cash register'], s: 'ding' }) }, { say: 'the cash register' });
  // shopping bags with the store's name
  const bg = K.G(r, 4.25, CT, -3.98);
  const bagOne = (p, x, z, c) => { const g = K.G(p, x, 0, z); K.Bs(g, 0.2, 0.26, 0.1, sign('bag' + c, 100, 130, c, '#ffffff', [['MAPLE', 18, 60], ['& CO.', 14, 82, 600]]), 0, 0, 0); for (const s of [-1, 1]) { const hd = K.T(g, 0.04, 0.004, M('#1b1c20'), 0, 0.26, s * 0.03, PI, 0, 0); hd.rotation.y = 0; } return g; };
  const bag1 = bagOne(bg, 0, 0, '#1f3b57'); bagOne(bg, 0.06, -0.12, '#c9a27a');
  bag1.userData.keep = true; K.merge(bag1);
  done(bg);
  R.add('cs_bag', 'bag', bg, { take: A.take(bag1, V3(-0.15, 0, 0.17), { labels: ['Take your shopping bag', 'Put the bag back'], s: 'whoosh' }) }, { say: 'the shopping bags' });
  const tc = K.G(r, 4.75, 0, -4.75);
  K.C(tc, 0.16, 0.13, 0.4, M('#2f3e4e', { r: 0.5 }), 0, 0, 0, 16, true); K.C(tc, 0.13, 0.13, 0.01, M('#2f3e4e'), 0, 0.01, 0, 14);
  done(tc);
  R.add('cs_trash', 'trash-can', tc, {}, { say: 'the trash can' });
  const sg = K.G(r, 3.2, 2.42, -5.47);
  K.Bs(sg, 2.3, 0.62, 0.04, sign('store', 460, 124, '#1f3b57', '#f4e7c9', [['MAPLE & CO.', 52, 52], ['CLOTHING · SHOES · ACCESSORIES', 18, 98, 600]]), 0, 0, 0);
  done(sg);
  R.add('cs_sign', 'clothing-store', sg, {}, { say: 'the store sign' });
  const rt = K.G(r, 5.0, 1.75, -5.47);
  K.Bs(rt, 0.8, 0.42, 0.03, sign('returns', 200, 105, '#ffffff', '#1f3b57', [['RETURNS', 26, 30], ['& EXCHANGES', 18, 58, 700], ['→', 30, 88]], g => { rect(g, 0, 0, 200, 6, '#c9a27a'); }), 0, 0, 0);
  done(rt);
  R.add('cs_returns', 'return', rt, { ask: A.once('Ask to exchange the sweater', (o, eng) => { if (eng) wiggle(eng, rt, 'z', 0.06, 2, 120); }, { s: 'ding' }) }, { say: 'the returns sign' });

  // ---------- right wall (men): suit, leather jacket, plaid shirt, fleece, windbreaker; ties and belts
  rod(deco, 0.014, 3.6, chromeM, 5.62, 1.9, 1.7, 'z');
  for (const z of [3.5, -0.1]) K.Bs(deco, 0.36, 0.03, 0.03, chromeM, 5.8, 1.89, z);
  K.Bs(deco, 1.4, 0.3, 0.02, sign('men', 280, 60, '#f5f2ed', '#1f3b57', [['MEN', 36, 32]]), 5.97, 2.4, 1.7).rotation.y = -PI / 2;
  const RW = (z, build, o) => hang(5.6, 1.92, z, -PI / 2, build, o);
  const suitM = gArt('suit', '#1f2d4a', g => {
    g.fillStyle = '#f7f7f4'; g.beginPath(); g.moveTo(-0.075, 0.0); g.lineTo(0.075, 0.0); g.lineTo(0, 0.3); g.closePath(); g.fill();
    g.fillStyle = '#b3262b'; g.beginPath(); g.moveTo(-0.018, 0.035); g.lineTo(0.018, 0.035); g.lineTo(0.024, 0.24); g.lineTo(0, 0.28); g.lineTo(-0.024, 0.24); g.closePath(); g.fill(); rect(g, -0.02, 0.02, 0.04, 0.025, '#8f1f24');
    line(g, [[-0.08, 0], [-0.13, 0.12], [-0.02, 0.32]], '#141f36', 0.012); line(g, [[0.08, 0], [0.13, 0.12], [0.02, 0.32]], '#141f36', 0.012);
    line(g, [[0, 0.3], [0, 0.7]], '#141f36', 0.006); dot(g, 0.012, 0.38, 0.01, '#0d1526'); dot(g, 0.012, 0.48, 0.01, '#0d1526');
    rect(g, -0.17, 0.45, 0.08, 0.012, '#141f36'); rect(g, 0.09, 0.45, 0.08, 0.012, '#141f36'); rect(g, 0.11, 0.2, 0.06, 0.01, '#141f36');
  }, { r: 0.6 });
  const su = RW(3.15, c => { cut(c, 'long', SH.long, suitM, { d: 0.024 }); K.Bs(c, 0.36, 0.16, 0.03, M('#1f2d4a', { r: 0.6 }), 0, -0.86, -0.02); K.Bs(c, 0.4, 0.02, 0.03, hangerM, 0, -0.71, -0.02); }, { hw: 0.46 });
  done(su);
  R.add('cs_suit', 'suit', su, {}, { say: 'the suit' });
  const ljM = gArt('leather', '#3f2518', g => {
    line(g, [[0.05, 0.06], [-0.04, 0.3], [0.04, 0.68]], '#c7ccd1', 0.008);
    g.fillStyle = '#2a1810'; g.beginPath(); g.moveTo(-0.08, 0); g.lineTo(-0.16, 0.08); g.lineTo(-0.06, 0.2); g.lineTo(-0.02, 0.04); g.closePath(); g.fill(); g.beginPath(); g.moveTo(0.08, 0); g.lineTo(0.17, 0.09); g.lineTo(0.08, 0.16); g.lineTo(0.03, 0.05); g.closePath(); g.fill();
    rect(g, -0.2, 0.62, 0.4, 0.05, '#2a1810'); line(g, [[-0.16, 0.42], [-0.08, 0.38]], '#c7ccd1', 0.005);
  }, { r: 0.38 });
  const lj = RW(2.5, c => cut(c, 'long', SH.long, ljM, { d: 0.026, s: 0.97 }));
  done(lj);
  R.add('cs_leather', 'leather', lj, {}, { say: 'the leather jacket' });
  const plM = gArt('plaidshirt', '#b3262b', g => {
    for (let i = -6; i < 7; i++) { g.globalAlpha = 0.5; rect(g, i * 0.08, 0, 0.03, 1, '#1f2a44'); rect(g, -0.5, i * 0.08 + 0.5, 1, 0.03, '#1f2a44'); g.globalAlpha = 0.8; rect(g, i * 0.08 + 0.05, 0, 0.004, 1, '#f2d64b'); rect(g, -0.5, i * 0.08 + 0.55, 1, 0.004, '#f2d64b'); }
    g.globalAlpha = 1; line(g, [[0, 0.09], [0, 0.7]], 'rgba(0,0,0,0.25)', 0.006); for (let i = 0; i < 6; i++) dot(g, 0, 0.13 + i * 0.1, 0.008, '#f2efe8');
    g.fillStyle = '#8f1f24'; g.beginPath(); g.moveTo(-0.08, 0); g.lineTo(0, 0.08); g.lineTo(-0.1, 0.11); g.closePath(); g.fill(); g.beginPath(); g.moveTo(0.08, 0); g.lineTo(0, 0.08); g.lineTo(0.1, 0.11); g.closePath(); g.fill();
  });
  const pl = RW(1.85, c => cut(c, 'long', SH.long, plM));
  done(pl);
  R.add('cs_plaid', 'plaid', pl, {}, { say: 'the plaid shirt' });
  const flM = K.m('#ffffff', { map: K.canvasTex('cs-g-fleece', 256, 256, (g, w, h) => { rect(g, 0, 0, w, h, '#6f8b78'); for (let i = 0; i < 2600; i++) { g.fillStyle = K.rnd() > 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.1)'; g.fillRect(K.rnd() * w, K.rnd() * h, 2, 2); } g.save(); g.scale(w, h); g.translate(0.5, 0); line(g, [[0, 0.03], [0, 0.7]], '#2f3b33', 0.012); rect(g, -0.09, 0, 0.18, 0.06, '#5d7766'); g.restore(); }), r: 1 });
  flM.map.offset.set(0.5, 1);
  const fl = RW(1.2, c => cut(c, 'long', SH.long, flM, { d: 0.03, b: 0.012 }));
  done(fl);
  R.add('cs_fleece', 'fleece', fl, {}, { say: 'the fleece jacket' });
  const wbM = gArt('wind', '#2f6fb0', g => { rect(g, -0.5, 0, 1, 0.24, '#f4c430'); rect(g, -0.5, 0.48, 1, 0.3, '#1f3b57'); line(g, [[0, 0.07], [0, 0.7]], '#dfe3e6', 0.01); rect(g, -0.18, 0.3, 0.07, 0.008, '#1b2c45'); }, { r: 0.35 });
  const wbk = RW(0.55, c => { cut(c, 'long', SH.long, wbM, { d: 0.022 }); K.S(c, 0.095, M('#f4c430', { r: 0.35 }), 0, 0.0, -0.035, 1.2, 0.75, 0.6, 12); });
  done(wbk);
  R.add('cs_windbreaker', 'windbreaker', wbk, {}, { say: 'the windbreaker' });
  // tie rack and belt hooks
  const tr = K.G(r, 5.93, 1.55, -0.3, -PI / 2);
  K.Bs(tr, 0.5, 0.04, 0.05, M('#b58a5c'), 0, 0, 0.0);
  ['#b3262b', '#1f3b57', '#2a8c8c', '#7b3fa0', '#f4c430'].forEach((c, i) => {
    const tg = K.G(tr, -0.2 + i * 0.1, 0.0, 0.04);
    const tM = gArt('tie' + i, c, g => { for (let k = 0; k < 9; k++) line(g, [[-0.1, 0.1 + k * 0.08], [0.1, 0.02 + k * 0.08]], 'rgba(255,255,255,0.3)', 0.01); });
    cut(tg, 'tie', sym([[0, 0.0], [0.016, 0.0], [0.02, -0.04], [0.016, -0.06], [0.04, -0.48], [0, -0.53]]), tM, { d: 0.006, b: 0.003 });
  });
  done(tr);
  R.add('cs_tie', 'tie', tr, {}, { say: 'the ties' });
  const bh = K.G(r, 5.93, 1.55, -0.92, -PI / 2);
  K.Bs(bh, 0.4, 0.035, 0.04, M('#b58a5c'), 0, 0, 0);
  [['#4a2c1d', -0.12], ['#1b1c20', 0.0], ['#8a5a33', 0.12]].forEach(([c, x]) => {
    const g = K.G(bh, x, 0, 0.04); rod(g, 0.004, 0.03, chromeM, 0, 0, 0, 'z', 5);
    K.Bs(g, 0.032, 0.62, 0.005, M(c, { r: 0.4 }), 0, -0.64, 0.012);
    K.Bs(g, 0.046, 0.05, 0.007, goldM, 0, -0.06, 0.015); K.Bs(g, 0.034, 0.038, 0.009, M(c, { r: 0.4 }), 0, -0.054, 0.016);
    for (let k = 0; k < 4; k++) K.C(g, 0.003, 0.003, 0.01, M('#1b1c20'), 0, -0.16 - k * 0.04, 0.016, 5).rotation.x = PI / 2;
  });
  done(bh);
  R.add('cs_belt', 'belt', bh, {}, { say: 'the belts' });

  // ---------- shoe wall (right, back): shelves with shoes, high heels, sneakers, boots, sandals, flip-flops, insoles
  const sw0 = K.G(deco, 5.78, 0, -3.4);
  K.B(sw0, 0.38, 2.2, 0.02, woodM, 0, 0, -1.82); K.B(sw0, 0.38, 2.2, 0.02, woodM, 0, 0, 1.82);
  for (const z of [-0.9, 0, 0.9]) K.B(sw0, 0.38, 2.2, 0.02, woodM, 0, 0, z);
  for (const y of [0.25, 0.7, 1.15, 1.6, 2.05]) K.B(sw0, 0.38, 0.025, 3.66, woodM, 0, y, 0);
  K.B(sw0, 0.38, 0.25, 3.66, whiteM, 0, 0, 0);
  K.Bs(deco, 1.4, 0.3, 0.02, sign('shoes', 280, 60, '#f5f2ed', '#1f3b57', [['SHOES', 36, 32]]), 5.97, 2.45, -3.4).rotation.y = -PI / 2;
  // shoe boxes: on top, in the bottom row and in the top row of cubbies (kids' rain boots in one bottom cubby)
  const boxCols = ['#c9a27a', '#1f3b57', '#e9e2d6', '#b3262b'], lidCols = ['#b58f69', '#18304a', '#d9d0c1', '#9a2026'];
  const shoeBox = (y, z, i) => { K.Bs(deco, 0.3, 0.12, 0.2, M(boxCols[i % 4], { r: 0.6 }), 5.75, y, z); K.Bs(deco, 0.31, 0.03, 0.21, M(lidCols[i % 4], { r: 0.6 }), 5.75, y + 0.11, z); };
  [-4.85, -3.95, -3.05, -2.15].forEach((zc, c) => {
    for (const dz of [-0.22, 0.22]) { shoeBox(2.075, zc + dz, c + (dz > 0 ? 1 : 0)); shoeBox(1.625, zc + dz, c + 2 + (dz > 0 ? 1 : 0)); }
    if (c !== 2) for (const dz of [-0.22, 0.22]) { shoeBox(0.275, zc + dz, c + 1); shoeBox(0.415, zc + dz, c + 3); }
  });
  const SX = 5.72;   // shoes point into the room (-x)
  const shoeSpot = (y, z) => K.G(r, SX, y, z, -PI / 2);
  const pairOf = (g, one) => { for (const s of [-1, 1]) { const h = K.G(g, s * 0.065, 0, 0); one(h, s); } };
  const sh = shoeSpot(1.175, -2.05);
  const oxM = M('#6b3f24', { r: 0.3 });
  pairOf(sh, h => { K.RB(h, 0.09, 0.018, 0.27, 0.008, M('#3a2a20'), 0, 0, 0); K.RB(h, 0.082, 0.06, 0.25, 0.03, oxM, 0, 0.012, -0.005); K.S(h, 0.041, oxM, 0, 0.04, 0.085, 1, 0.75, 1.1, 10); K.S(h, 0.03, M('#3b2216'), 0, 0.07, -0.06, 1, 0.3, 1.5, 10); for (let k = 0; k < 3; k++) K.Bs(h, 0.04, 0.004, 0.006, M('#2b2b2b'), 0, 0.072, -0.005 + k * 0.022); });
  done(sh);
  R.add('cs_shoes', 'shoes', sh, {}, { say: 'the shoes' });
  const hh = shoeSpot(1.175, -2.95);
  const redP = M('#c0392b', { r: 0.25 });
  const soleM = M('#1b1c20', { r: 0.35 }), liningM = M('#e9d8c3', { r: 0.7 });
  // a pump: a flat toe, an arch rising to a stiletto heel, low red sides and a heel counter
  pairOf(hh, h => {
    K.RB(h, 0.07, 0.01, 0.1, 0.004, soleM, 0, 0, 0.07);
    K.S(h, 0.038, redP, 0, 0.018, 0.075, 0.95, 0.55, 1.35, 12);
    const a = K.G(h, 0, 0.047, -0.045); a.rotation.x = 0.552;
    K.Bs(a, 0.065, 0.01, 0.155, soleM, 0, -0.005, 0); K.Bs(a, 0.058, 0.003, 0.15, liningM, 0, 0.005, 0);
    for (const sx of [-1, 1]) K.Bs(a, 0.004, 0.03, 0.15, redP, sx * 0.031, 0, 0);
    K.RB(a, 0.066, 0.035, 0.012, 0.004, redP, 0, 0, -0.07);
    K.C(h, 0.013, 0.007, 0.085, soleM, 0, 0, -0.105, 10);
  });
  done(hh);
  R.add('cs_heels', 'high-heels', hh, {}, { say: 'the high heels', front: V3(0.75, 0.55, 0.65) });
  const sn = shoeSpot(1.175, -3.85);
  const snM = M('#2f4a7a', { r: 0.6 });
  const lc = K.G(sn);
  pairOf(sn, (h, s) => { K.RB(h, 0.098, 0.03, 0.28, 0.012, M('#ffffff', { r: 0.4 }), 0, 0, 0); K.RB(h, 0.088, 0.075, 0.25, 0.035, snM, 0, 0.022, -0.005); K.S(h, 0.044, snM, 0, 0.05, 0.085, 1, 0.75, 1.1, 10); K.RB(h, 0.092, 0.035, 0.05, 0.015, M('#ffffff', { r: 0.4 }), 0, 0.02, 0.105); K.Bs(h, 0.004, 0.03, 0.12, M('#ffffff'), s * 0.045, 0.045, -0.02); K.RB(h, 0.05, 0.05, 0.012, 0.005, M('#e94f37'), 0, 0.04, -0.13); });
  const bowL = K.G(lc);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) K.Bs(lc, 0.05, 0.005, 0.006, M('#e94f37', { r: 0.6 }), s * 0.065, 0.098 - k * 0.004, 0.0 + k * 0.022);
    for (const t of [-1, 1]) { const e = K.Bs(bowL, 0.005, 0.004, 0.09, M('#e94f37', { r: 0.6 }), s * 0.065 + t * 0.03, 0.002, 0.06 - t * 0.01); e.rotation.y = t * 0.5; }
  }
  const bowT = K.G(lc);
  for (const s of [-1, 1]) for (const t of [-1, 1]) { const lp2 = K.T(bowT, 0.016, 0.003, M('#e94f37', { r: 0.6 }), s * 0.065 + t * 0.016, 0.105, -0.015, PI * 2, PI / 2 - 0.3, 0); lp2.rotation.z = t * 0.4; }
  bowT.visible = false; bowT.userData.keep = true; bowL.userData.keep = true; K.merge(bowL, [], { vc: true }); K.merge(bowT, [], { vc: true });
  nest(lc);
  done(sn);
  R.add('cs_laces', 'shoelaces', lc, { tie: A.power((v) => { bowT.visible = v; bowL.visible = !v; }, { labels: ['Tie the shoelaces', 'Untie the shoelaces'], s: 'zip' }) }, { say: 'the shoelaces' });
  R.add('cs_sneakers', 'sneakers', sn, {}, { say: 'the sneakers' });
  const bo = shoeSpot(1.175, -4.75);
  const boM = M('#7b4a2a', { r: 0.5 });
  pairOf(bo, h => { K.RB(h, 0.095, 0.025, 0.27, 0.01, M('#2b2018'), 0, 0, 0); K.RB(h, 0.088, 0.07, 0.25, 0.03, boM, 0, 0.02, -0.005); K.S(h, 0.043, boM, 0, 0.05, 0.085, 1, 0.75, 1.1, 10); K.RB(h, 0.09, 0.26, 0.12, 0.03, boM, 0, 0.03, -0.065); K.Bs(h, 0.092, 0.03, 0.124, M('#5a3520'), 0, 0.27, -0.065); });
  done(bo);
  R.add('cs_boots', 'boots', bo, {}, { say: 'the boots' });
  const sa = shoeSpot(0.725, -2.05);
  const tanM = M('#c9a27a', { r: 0.5 });
  const strapM = M('#8a5a33', { r: 0.45 });
  // crossed straps over the toes, one across the middle and one round the heel
  pairOf(sa, h => {
    K.RB(h, 0.09, 0.022, 0.25, 0.01, tanM, 0, 0, 0);
    for (const t of [-1, 1]) { const st = K.RB(h, 0.1, 0.016, 0.026, 0.006, strapM, 0, 0.024, 0.045); st.rotation.y = t * 0.45; }
    K.RB(h, 0.094, 0.03, 0.024, 0.006, strapM, 0, 0.02, -0.03);
    K.RB(h, 0.07, 0.04, 0.012, 0.005, strapM, 0, 0.02, -0.118);
  });
  done(sa);
  R.add('cs_sandals', 'sandals', sa, {}, { say: 'the sandals' });
  const ff = shoeSpot(0.725, -2.95);
  pairOf(ff, h => { K.RB(h, 0.092, 0.02, 0.25, 0.01, M('#2fb0a0', { r: 0.6 }), 0, 0, 0); K.Bs(h, 0.08, 0.004, 0.23, M('#f4c430'), 0, 0.02, 0); for (const t of [-1, 1]) { const st = rod(h, 0.005, 0.11, M('#1b1c20'), t * 0.024, 0.04, 0.03, 'y', 6); st.rotation.set(PI / 2 - 0.35, 0, t * 0.45); } K.S(h, 0.007, M('#1b1c20'), 0, 0.026, 0.075, 1, 1, 1, 6); });
  done(ff);
  R.add('cs_flipflops', 'flip-flops', ff, {}, { say: 'the flip-flops' });
  const footPts = [[0, 0.13], [0.025, 0.128], [0.04, 0.11], [0.045, 0.06], [0.04, 0.0], [0.035, -0.06], [0.034, -0.1], [0.02, -0.125], [0, -0.13], [-0.02, -0.125], [-0.032, -0.1], [-0.03, -0.04], [-0.035, 0.03], [-0.04, 0.09], [-0.03, 0.12]];
  const ins = shoeSpot(0.725, -3.85);
  const insT = K.G(ins);
  for (const s of [-1, 1]) { const f = K.G(insT, s * 0.06, 0.004, 0); f.rotation.x = -PI / 2; f.scale.x = s; cut(f, 'foot', footPts, M('#5b8fc9', { r: 0.8 }), { d: 0.006, b: 0.003 }); cut(f, 'foot', footPts, M('#e9d8c3', { r: 0.8 }), { d: 0.006, b: 0.003, z: -0.006 }); }
  nest(insT);
  done(ins);
  R.add('cs_insoles', 'insoles', ins, { take: A.take(insT, V3(-0.9, 0.47, 0), { labels: ['Put the insoles in the boots', 'Take the insoles out'], hide: true, s: 'whoosh' }) }, { say: 'the insoles' });
  const os = shoeSpot(0.725, -4.75);
  K.Bs(os, 0.24, 0.16, 0.006, sign('stock', 120, 80, '#ffffff', '#c0392b', [['SORRY!', 18, 20], ['OUT OF', 16, 44], ['STOCK', 18, 64]]), 0, 0, -0.08).rotation.x = -0.2;
  K.Bs(os, 0.2, 0.008, 0.06, M('#d6d0c4'), 0, 0, -0.12);
  done(os);
  R.add('cs_stock', 'out-of-stock', os, {}, { say: 'the out-of-stock sign' });
  // kids' rain boots in a bottom cubby (decoration)
  const kb = K.G(deco, SX, 0.275, -3.05, -PI / 2);
  for (const s of [-1, 1]) { K.RB(kb, 0.07, 0.2, 0.1, 0.03, M('#f4c430', { r: 0.35 }), s * 0.05, 0, -0.03); K.RB(kb, 0.07, 0.06, 0.18, 0.025, M('#f4c430', { r: 0.35 }), s * 0.05, 0, 0.02); }
  // a bench to try on shoes
  const bn = K.G(r, 4.55, 0, -2.9);
  K.RB(bn, 0.45, 0.12, 1.4, 0.04, M('#1f3b57', { r: 0.8 }), 0, 0.38, 0); K.B(bn, 0.4, 0.04, 1.36, woodM, 0, 0.36, 0);
  for (const z of [-0.6, 0.6]) K.B(bn, 0.36, 0.36, 0.04, blackM, 0, 0, z);
  done(bn);
  R.add('cs_bench', 'bench', bn, {}, { say: 'the bench' });

  // ---------- table A (center front): folded clothes, a price sign; a sale sign hangs above
  const tA = K.G(deco, -1.5, 0, 2.3);
  K.B(tA, 1.8, 0.05, 0.9, woodM, 0, 0.75, 0); K.B(tA, 1.7, 0.7, 0.8, whiteM, 0, 0.05, 0);
  const AY = 0.8;
  const folded = (x, z, mat, topArt, n = 4, w = 0.34, d = 0.27, ry = 0) => {
    const g = K.G(r, -1.5 + x, AY, 2.3 + z, ry);
    for (let i = 0; i < n; i++) { const it = K.RB(g, w, 0.036, d, 0.012, mat, (i % 2) * 0.006 - 0.003, i * 0.036, 0); it.rotation.y = (i % 3 - 1) * 0.02; }
    K.P(g, w - 0.02, d - 0.02, topArt, 0, n * 0.036 + 0.001, 0, 0, -PI / 2);
    return g;
  };
  const tshirtTop = (k, bg, extra) => art('top-' + k, bg, (g, w, h) => { rect(g, 0, 0, w, h, bg); g.fillStyle = 'rgba(0,0,0,0.12)'; g.beginPath(); g.ellipse(w / 2, 6, 14, 9, 0, 0, PI); g.fill(); g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 2; g.strokeRect(10, 0, w - 20, h); extra && extra(g, w, h); }, { w: 96, h: 76 });
  const stp = folded(-0.62, 0.2, K.m('#ffffff', { map: K.canvasTex('cs-hstr', 16, 16, (g, w, h) => { rect(g, 0, 0, w, h, '#ffffff'); rect(g, 0, 0, w, 8, '#1f3b57'); }, [1, 4]), r: 0.9 }), tshirtTop('striped', '#ffffff', (g, w, h) => { for (let i = 0; i < 6; i++) rect(g, 0, 12 + i * 11, w, 5, '#1f3b57'); }));
  done(stp);
  R.add('cs_striped', 'striped', stp, {}, { say: 'the striped shirts' });
  const jn = folded(-0.2, 0.2, denimM, art('top-jeans', '#4a6fa5', (g, w, h) => { g.strokeStyle = '#e3b04b'; g.lineWidth = 1.5; g.setLineDash([3, 2]); for (const x of [14, 54]) { g.strokeRect(x, 16, 28, 30); g.beginPath(); g.moveTo(x, 30); g.lineTo(x + 14, 40); g.lineTo(x + 28, 30); g.stroke(); } g.setLineDash([]); rect(g, 0, 0, w, 8, '#3f6196'); rect(g, 40, 2, 16, 10, '#8a5a33'); }, { w: 96, h: 76 }));
  done(jn);
  R.add('cs_jeans', 'jeans', jn, {}, { say: 'the jeans' });
  const co = folded(0.22, 0.2, cordM, art('top-cord', '#8a5a33', (g, w, h) => { for (let i = 0; i < 24; i++) { rect(g, i * 4, 0, 2, h, '#9c693d'); } rect(g, 0, 0, w, 9, '#7a4d2b'); circ(g, w / 2, 5, 3, '#d9c27a'); }, { w: 96, h: 76 }));
  done(co);
  R.add('cs_corduroy', 'corduroy', co, {}, { say: 'the corduroy pants' });
  const shM = M('#c8b48a', { r: 0.9 });
  const shs = folded(0.63, 0.2, shM, art('top-shorts', '#c8b48a', (g, w, h) => { rect(g, 0, 0, w, 9, '#b39e74'); g.strokeStyle = '#a28d64'; g.lineWidth = 2; g.beginPath(); g.moveTo(12, 9); g.quadraticCurveTo(22, 26, 12, 34); g.moveTo(w - 12, 9); g.quadraticCurveTo(w - 22, 26, w - 12, 34); g.moveTo(w / 2, 9); g.lineTo(w / 2, 40); g.stroke(); }, { w: 96, h: 76 }), 3);
  done(shs);
  R.add('cs_shorts', 'shorts', shs, {}, { say: 'the shorts' });
  const teeTop = M('#3f88c5', { r: 0.9 });
  const te = folded(-0.62, -0.22, teeTop, tshirtTop('tee', '#3f88c5'));
  done(te);
  R.add('cs_tshirt', 't-shirt', te, {}, { say: 'the T-shirts' });
  const swtM = knit('sweater', '#7b3fa0');
  const sv = folded(-0.2, -0.22, swtM, art('top-sweater', '#7b3fa0', (g, w, h) => { g.globalAlpha = 0.25; for (let i = 0; i < 12; i++) for (let j = 0; j < 9; j++) circ(g, 4 + i * 8, 4 + j * 8, 2.4, '#000'); g.globalAlpha = 1; g.fillStyle = '#6a3290'; g.beginPath(); g.ellipse(w / 2, 4, 16, 10, 0, 0, PI); g.fill(); rect(g, 0, h - 8, w, 8, '#6a3290'); }, { w: 96, h: 76 }));
  const tg = K.G(sv, 0.12, 0.144, 0.13);
  K.C(tg, 0.0012, 0.0012, 0.05, whiteM, 0, -0.04, 0, 4); K.Bs(tg, 0.045, 0.07, 0.003, art('tag', '#ffffff', (g, w, h) => { rect(g, 0, 0, w, 12, '#1f3b57'); g.fillStyle = '#1f3b57'; g.font = font(16); g.textAlign = 'center'; g.fillText('M', w / 2, 36); g.font = font(12); g.fillText('$29', w / 2, 56); circ(g, w / 2, 6, 3, '#ffffff'); }, { w: 48, h: 72 }), 0, -0.115, 0.004);
  nest(tg);
  done(sv);
  R.add('cs_tag', 'tag', tg, { read: A.once('Read the tag', (o, eng) => { if (eng) wiggle(eng, tg, 'z', 0.3, 2, 110); }, { s: 'click' }) }, { say: 'the tag' });
  R.add('cs_sweater', 'sweater', sv, {}, { say: 'the sweaters' });
  const cgM = knit('cardigan', '#e9d8c3');
  const cg = folded(0.22, -0.22, cgM, art('top-cardigan', '#e9d8c3', (g, w, h) => { g.fillStyle = '#d8c2a6'; g.beginPath(); g.moveTo(w / 2 - 18, 0); g.lineTo(w / 2, 30); g.lineTo(w / 2 + 18, 0); g.closePath(); g.fill(); line(g, [[w / 2, 30], [w / 2, h]], '#cbb293', 3); for (let i = 0; i < 4; i++) circ(g, w / 2 + 5, 38 + i * 11, 3, '#7a5c3a'); }, { w: 96, h: 76 }));
  done(cg);
  R.add('cs_cardigan', 'cardigan', cg, {}, { say: 'the cardigans' });
  const pr = K.G(r, -1.5 + 0.63, AY, 2.3 - 0.22, -0.2);
  K.Bs(pr, 0.12, 0.012, 0.06, M('#2b2b2b'), 0, 0, 0);
  const prc = K.Bs(pr, 0.2, 0.14, 0.006, sign('price', 120, 84, '#ffffff', '#1f3b57', [['$19.99', 30, 46]], g => { rect(g, 0, 0, 120, 10, '#c0392b'); }), 0, 0.012, 0); prc.rotation.x = -0.25;
  done(pr);
  R.add('cs_price', 'price', pr, {}, { say: 'the price' });
  const sl2 = K.G(r, -1.5, 2.2, 2.3);
  for (const s of [-1, 1]) K.C(sl2, 0.002, 0.002, H - 2.2 - 0.42, M('#888'), s * 0.4, 0.42, 0, 4);
  K.Bs(sl2, 1.0, 0.44, 0.02, sign('sale', 300, 132, '#c0392b', '#ffffff', [['SALE', 64, 58], ['30% OFF', 28, 108, 700]]), 0, 0, 0);
  done(sl2);
  R.add('cs_sale', 'sale', sl2, {}, { say: 'the sale sign' });

  // ---------- the outfit mannequin (left of center): jeans, a white tee under an open jacket, a scarf, a cap, sneakers
  const om = K.G(r, -3.55, 0, 0.6, 0.55);
  K.C(om, 0.3, 0.32, 0.06, woodM, 0, 0, 0, 24);
  const omb = K.G(om, 0, 0.06, 0);
  mannequinBody(omb, { legs: true, feet: true, torso: true, arms: true });
  for (const s of [-1, 1]) { K.C(omb, 0.068, 0.054, 0.78, denimM, s * 0.075, 0.1, 0, 12); K.RB(omb, 0.085, 0.075, 0.22, 0.03, snM, s * 0.075, 0.02, 0.03); K.Bs(omb, 0.087, 0.012, 0.226, M('#e94f37'), s * 0.075, 0.03, 0.03); }
  K.S(omb, 0.165, denimM, 0, 0.9, 0, 1, 0.65, 0.74, 16);
  K.C(omb, 0.158, 0.13, 0.5, whiteM, 0, 0.88, 0, 16);
  const jkM = M('#5d6b3a', { r: 0.85 });
  for (const s of [-1, 1]) { const pnl = K.G(omb, s * 0.09, 0.86, 0); K.RB(pnl, 0.12, 0.56, 0.34, 0.04, jkM, 0, 0, -0.01); const arm = K.C(omb, 0.05, 0.042, 0.62, jkM, s * 0.21, 0.79, 0, 10); arm.rotation.z = s * 0.07; K.S(omb, 0.035, formM, s * 0.222, 0.76, 0, 0.8, 1.3, 0.6, 10); }
  K.RB(omb, 0.2, 0.5, 0.3, 0.05, jkM, 0, 0.88, -0.03);
  const scf = K.T(omb, 0.07, 0.025, plaidM, 0, 1.45, 0, PI * 2, PI / 2, 0); scf.scale.set(1, 1, 0.8); K.Bs(omb, 0.06, 0.26, 0.02, plaidM, 0.05, 1.2, 0.09);
  K.S(omb, 0.1, M('#c0392b', { r: 0.6 }), 0, 1.68, 0.005, 0.88, 0.62, 0.95, 14); K.RB(omb, 0.17, 0.01, 0.1, 0.004, M('#c0392b', { r: 0.6 }), 0, 1.66, 0.1);
  done(om);
  R.add('cs_outfit', 'outfit', om, {}, { say: 'the outfit' });

  // ---------- table B (accessories): hat on a stand, handbag with its strap, cap, wallet, sunglasses; scarves; a backpack
  const tB = K.G(deco, 3.1, 0, 1.3);
  K.B(tB, 1.3, 0.05, 0.75, woodM, 0, 0.75, 0); for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.B(tB, 0.05, 0.75, 0.05, blackM, a * 0.6, 0, b * 0.32);
  const BY = 0.8;
  const ht = K.G(r, 3.1 - 0.42, BY, 1.3 - 0.12);
  K.C(ht, 0.05, 0.06, 0.012, blackM, 0, 0, 0, 14); K.C(ht, 0.008, 0.008, 0.2, blackM, 0, 0.012, 0, 6);
  const hatM = M('#e9d39a', { r: 0.9 });
  K.C(ht, 0.19, 0.19, 0.008, hatM, 0, 0.21, 0, 26); K.C(ht, 0.085, 0.095, 0.09, hatM, 0, 0.215, 0, 20); K.S(ht, 0.085, hatM, 0, 0.3, 0, 1, 0.35, 1, 18); K.C(ht, 0.097, 0.097, 0.022, M('#1f3b57'), 0, 0.22, 0, 20);
  done(ht);
  R.add('cs_hat', 'hat', ht, { try: A.once('Try on the hat', (o, eng) => bob(eng, ht, 0.08, 1, 220), { s: 'whoosh' }) }, { say: 'the hat' });
  const hb = K.G(r, 3.1, BY, 1.3 - 0.12);
  const hbM = M('#8e3a5a', { r: 0.45 });
  K.RB(hb, 0.3, 0.2, 0.12, 0.04, hbM, 0, 0, 0); const flap = K.G(hb, 0, 0.2, -0.06); K.RB(flap, 0.31, 0.012, 0.1, 0.004, hbM, 0, 0, 0.05); K.RB(flap, 0.31, 0.09, 0.012, 0.004, hbM, 0, -0.08, 0.125); K.Bs(flap, 0.03, 0.02, 0.008, goldM, 0, -0.08, 0.132); flap.userData.keep = true; K.merge(flap, [], { vc: true });
  const stp2 = K.G(hb, 0, 0.2, 0); const strap = K.T(stp2, 0.13, 0.008, M('#6e2a43', { r: 0.45 }), 0, 0, 0, PI, 0, 0); strap.scale.set(1, 1.15, 1); for (const s of [-1, 1]) K.Bs(stp2, 0.02, 0.025, 0.016, goldM, s * 0.13, -0.012, 0); nest(stp2);
  done(hb);
  R.add('cs_strap', 'strap', stp2, {}, { say: 'the strap' });
  R.add('cs_handbag', 'handbag', hb, { open: A.hinge(flap, 'x', -1.6, { labels: ['Open the handbag', 'Close the handbag'], s: 'zip' }) }, { say: 'the handbag' });
  const cp = K.G(r, 3.1 + 0.43, BY, 1.3 - 0.15, -0.5);
  K.S(cp, 0.085, M('#1f3b57', { r: 0.7 }), 0, 0, 0, 1, 0.75, 1.05, 16); K.RB(cp, 0.15, 0.008, 0.11, 0.004, M('#1f3b57', { r: 0.7 }), 0, 0.0, 0.11); K.S(cp, 0.012, M('#1f3b57'), 0, 0.064, 0, 1, 0.6, 1, 8);
  K.Bs(cp, 0.17, 0.002, 0.002, M('#ffffff'), 0, 0.001, 0.0);
  done(cp);
  R.add('cs_cap', 'cap', cp, {}, { say: 'the cap' });
  const wl = K.G(r, 3.1 - 0.35, BY, 1.3 + 0.2, 0.3);
  const wlM = M('#4a2c1d', { r: 0.5 });
  K.RB(wl, 0.11, 0.012, 0.09, 0.006, wlM, 0, 0, 0); const wlTop = K.G(wl, -0.055, 0.012, 0); K.RB(wlTop, 0.11, 0.01, 0.09, 0.006, wlM, 0.055, 0, 0); wlTop.rotation.z = 0.35; wlTop.userData.keep = true; K.merge(wlTop);
  K.Bs(wl, 0.07, 0.03, 0.002, M('#2f6fb0'), 0.01, 0.012, 0.03).rotation.z = 0.2; K.Bs(wl, 0.05, 0.02, 0.004, M('#5a9d4a'), 0.02, 0.012, -0.01);
  done(wl);
  R.add('cs_wallet', 'wallet', wl, { open: A.hinge(wlTop, 'z', 1.6, { labels: ['Open the wallet', 'Close the wallet'], s: 'click' }) }, { say: 'the wallet' });
  const sgl = K.G(r, 3.1 + 0.05, BY, 1.3 + 0.2);
  K.RB(sgl, 0.36, 0.02, 0.1, 0.006, M('#e9e2d6', { r: 0.4 }), 0, 0, 0); K.RB(sgl, 0.36, 0.14, 0.02, 0.006, M('#e9e2d6', { r: 0.4 }), 0, 0.02, -0.04);
  const lensM = K.m('#1b2530', { r: 0.05, mt: 0.3 });
  [['#1b1c20', -0.115], ['#c0392b', 0.0], ['#c9a27a', 0.115]].forEach(([c, x]) => {
    const gl = K.G(sgl, x, 0.105, -0.025);
    for (const s of [-1, 1]) { K.RB(gl, 0.042, 0.032, 0.008, 0.01, lensM, s * 0.024, -0.016, 0.004); K.T(gl, 0.022, 0.003, M(c, { r: 0.3 }), s * 0.024, 0.0, 0.006, PI * 2, 0, 0).scale.set(1, 0.75, 1); }
    K.Bs(gl, 0.012, 0.004, 0.006, M(c), 0, 0.006, 0.006);
  });
  done(sgl);
  R.add('cs_sunglasses', 'sunglasses', sgl, { try: A.once('Try on the sunglasses', (o, eng) => bob(eng, sgl, 0.05, 1, 180), { s: 'whoosh' }) }, { say: 'the sunglasses' });
  // scarves on a small T-stand beside the table
  const sf = K.G(r, 4.05, 0, 1.3);
  K.C(sf, 0.15, 0.17, 0.02, blackM, 0, 0, 0, 16); K.C(sf, 0.012, 0.012, 1.35, chromeM, 0, 0.02, 0, 8); rod(sf, 0.01, 0.5, chromeM, 0, 1.37, 0);
  [[plaidM, -0.17], [knit('scarfR', '#c0392b', [16, 16]), 0.0], [knit('scarfB', '#2f6fb0', [16, 16]), 0.17]].forEach(([mat, x]) => {
    const t = K.T(sf, 0.025, 0.012, mat, x, 1.37, 0, PI, 0, PI / 2); t.rotation.set(0, PI / 2, 0);
    for (const s of [-1, 1]) { K.Bs(sf, 0.1, 0.58, 0.012, mat, x, 0.8, s * 0.028); for (let k = 0; k < 5; k++) K.Bs(sf, 0.006, 0.04, 0.008, mat, x - 0.04 + k * 0.02, 0.76, s * 0.028); }
  });
  done(sf);
  R.add('cs_scarf', 'scarf', sf, {}, { say: 'the scarves' });
  const bp = K.G(r, 4.15, 0, 0.35, -0.4);
  K.B(bp, 0.4, 0.42, 0.4, whiteM, 0, 0, 0);
  const bpM = M('#2f6fb0', { r: 0.6 });
  K.RB(bp, 0.3, 0.38, 0.16, 0.06, bpM, 0, 0.42, 0); K.RB(bp, 0.24, 0.17, 0.06, 0.03, bpM, 0, 0.45, 0.09); K.Bs(bp, 0.2, 0.012, 0.004, chromeM, 0, 0.6, 0.12);
  K.T(bp, 0.05, 0.01, M('#1b1c20'), 0, 0.8, 0, PI, 0, 0);
  done(bp);
  R.add('cs_backpack', 'backpack', bp, {}, { say: 'the backpack' });

  // ---------- winter: table D (beanie, mittens, earmuffs, a turtleneck on a bust) and a T-stand (puffy coat, vest, coat)
  const tD = K.G(deco, 0.9, 0, -1.6);
  K.B(tD, 1.2, 0.05, 0.7, woodM, 0, 0.75, 0); K.B(tD, 1.1, 0.7, 0.6, whiteM, 0, 0.05, 0);
  K.Bs(deco, 0.9, 0.24, 0.02, sign('winter', 240, 64, '#2f6fb0', '#ffffff', [['WINTER', 36, 34]]), 0.9, 2.3, -1.6);
  for (const s of [-1, 1]) K.C(deco, 0.002, 0.002, H - 2.3 - 0.24, M('#888'), 0.9 + s * 0.35, 2.54, -1.6, 4);
  const DY = 0.8;
  const tn = K.G(r, 0.9, DY, -1.82);
  K.C(tn, 0.05, 0.06, 0.02, blackM, 0, 0, 0, 14); K.C(tn, 0.012, 0.012, 0.18, blackM, 0, 0.02, 0, 6);
  const tnM = knit('turtle', '#1b1c20', [14, 14]);
  K.C(tn, 0.15, 0.13, 0.4, tnM, 0, 0.2, 0, 16); K.S(tn, 0.16, tnM, 0, 0.6, 0, 1.2, 0.42, 0.75, 16);
  K.C(tn, 0.05, 0.055, 0.12, tnM, 0, 0.62, 0, 14); K.T(tn, 0.05, 0.012, tnM, 0, 0.7, 0, PI * 2, PI / 2, 0);
  K.S(tn, 0.075, formM, 0, 0.84, 0, 0.85, 1.12, 0.92, 14);
  done(tn);
  R.add('cs_turtleneck', 'turtleneck', tn, {}, { say: 'the turtleneck' });
  const bn2 = K.G(r, 0.9 - 0.38, DY, -1.45);
  const bnM = knit('beanie', '#c0392b', [20, 20]);
  K.S(bn2, 0.09, bnM, 0, 0.02, 0, 1, 1.05, 1, 16); K.C(bn2, 0.092, 0.092, 0.04, knit('beanieB', '#a02f25', [24, 8]), 0, 0.0, 0, 18); K.S(bn2, 0.04, M('#f7f6f2', { r: 1 }), 0, 0.12, 0, 1, 1, 1, 10);
  done(bn2);
  R.add('cs_beanie', 'beanie', bn2, { take: A.take(bn2, V3(3.15, 0.96, -4.25), { labels: ['Take the beanie to the register', 'Put the beanie back'], s: 'whoosh' }) }, { say: 'the beanie' });
  const mt = K.G(r, 0.9 + 0.36, DY, -1.45, 0.3);
  const mtM = knit('mitten', '#2f6fb0', [24, 24]);
  for (const s of [-1, 1]) { const h = K.G(mt, s * 0.07, 0, 0); h.rotation.y = s * 0.15; K.RB(h, 0.1, 0.03, 0.15, 0.015, mtM, 0, 0, 0); K.RB(h, 0.035, 0.028, 0.06, 0.012, mtM, s * 0.055, 0.001, 0.0).rotation.y = s * 0.5; K.RB(h, 0.105, 0.032, 0.04, 0.012, M('#f7f6f2', { r: 1 }), 0, 0, -0.085); }
  done(mt);
  R.add('cs_mittens', 'mittens', mt, { take: A.take(mt, V3(3.5, 0.96, -4.3), { labels: ['Take the mittens to the register', 'Put the mittens back'], s: 'whoosh' }) }, { say: 'the mittens' });
  const em = K.G(r, 0.9 + 0.36, DY, -1.8);
  K.T(em, 0.08, 0.006, M('#d6d0c4', { mt: 0.5, r: 0.3 }), 0, 0.09, 0, PI, 0, 0);
  for (const s of [-1, 1]) K.S(em, 0.045, M('#f7d6e0', { r: 1 }), s * 0.08, 0.06, 0, 0.6, 1, 1, 12);
  done(em);
  R.add('cs_earmuffs', 'earmuffs', em, {}, { say: 'the earmuffs' });
  const tsd = K.G(deco, 2.55, 0, -1.7);
  K.C(tsd, 0.2, 0.22, 0.02, blackM, 0, 0, 0, 16); K.C(tsd, 0.012, 0.012, 1.75, chromeM, 0, 0.02, 0, 8); rod(tsd, 0.012, 1.3, chromeM, 0, 1.76, 0);
  const pfM = gArt('puffy', '#2f6fb0', g => { for (let i = 0; i < 7; i++) { const y = 0.05 + i * 0.1; const gr = g.createLinearGradient(0, y, 0, y + 0.1); gr.addColorStop(0, 'rgba(255,255,255,0.22)'); gr.addColorStop(0.75, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.35)'); g.fillStyle = gr; g.fillRect(-0.5, y, 1, 0.1); } rect(g, -0.1, 0, 0.2, 0.06, '#28609a'); }, { r: 0.55 });
  const pf = hang(2.55 - 0.33, 1.77, -1.7 + 0.02, 0, c => { cut(c, 'long', SH.long, pfM, { d: 0.07, b: 0.025 }); }, { hw: 0.44 });
  const zp = K.G(pf, 0, -0.04, 0.062);
  K.Bs(zp, 0.034, 0.62, 0.006, art('zip', '#2a3f5f', (g, w, h) => { for (let i = 0; i < 64; i++) { rect(g, 5, i * 4, 6, 2, '#c9ced3'); rect(g, 13, i * 4 + 2, 6, 2, '#c9ced3'); } }, { w: 24, h: 256 }), 0, -0.7, 0);
  const pull = K.G(zp, 0, -0.68, 0.006); K.RB(pull, 0.03, 0.065, 0.008, 0.004, silverM, 0, -0.035, 0); K.T(pull, 0.01, 0.003, silverM, 0, 0.0, 0.002, PI * 2, 0, 0); pull.userData.keep = true;
  nest(zp);
  done(pf);
  R.add('cs_zipper', 'zipper', zp, { zip: A.slide(pull, 'y', 0.56, { labels: ['Zip up the coat', 'Unzip the coat'], s: 'zip' }) }, { say: 'the zipper' });
  R.add('cs_puffy', 'puffy-coat', pf, {}, { say: 'the puffy coat' });
  const vsM = gArt('vest', '#3a7d44', g => { for (let i = 0; i < 6; i++) { const y = 0.06 + i * 0.1; g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(-0.5, y + 0.09, 1, 0.01); } line(g, [[0, 0.22], [0, 0.66]], '#2b5c33', 0.01); }, { r: 0.55 });
  const vs = hang(2.55 + 0.33, 1.77, -1.7 + 0.02, 0, c => cut(c, 'vest', SH.vest, vsM, { d: 0.05, b: 0.02 }), { hw: 0.38 });
  done(vs);
  R.add('cs_vest', 'vest', vs, {}, { say: 'the vest' });
  const ctM = gArt('coat', '#9a6b4a', g => { line(g, [[0.02, 0.08], [0.02, 0.98]], '#7d5539', 0.006); for (let i = 0; i < 4; i++) { dot(g, 0.06, 0.2 + i * 0.14, 0.012, '#3a2a20'); dot(g, -0.06, 0.2 + i * 0.14, 0.012, '#3a2a20'); } g.fillStyle = '#7d5539'; g.beginPath(); g.moveTo(-0.08, 0); g.lineTo(-0.16, 0.12); g.lineTo(-0.04, 0.2); g.closePath(); g.fill(); g.beginPath(); g.moveTo(0.08, 0); g.lineTo(0.16, 0.12); g.lineTo(0.04, 0.2); g.closePath(); g.fill(); });
  const coatShape = sym([[0, -0.08], [0.05, -0.05], [0.08, 0], [0.21, -0.04], [0.27, -0.12], [0.31, -0.62], [0.235, -0.63], [0.215, -0.3], [0.25, -1.0], [0, -1.02]]);
  const ctg = hang(2.55, 1.77, -1.7 - 0.03, PI, c => cut(c, 'coat', coatShape, ctM, { d: 0.03 }), { hw: 0.46 });
  done(ctg);
  R.add('cs_coat', 'coat', ctg, {}, { say: 'the coat' });

  // ---------- clearance: a round rack with a sign
  const cr = K.G(r, -2.0, 0, -1.6);
  K.C(cr, 0.25, 0.28, 0.025, blackM, 0, 0, 0, 18); K.C(cr, 0.016, 0.016, 1.6, chromeM, 0, 0.02, 0, 8);
  K.T(cr, 0.55, 0.012, chromeM, 0, 1.3, 0, PI * 2, PI / 2, 0);
  for (let i = 0; i < 4; i++) { const sp2 = K.C(cr, 0.008, 0.008, 0.55, chromeM, 0, 1.3, 0, 6); sp2.rotation.set(0, i * PI / 4, PI / 2); sp2.position.set(0, 1.3, 0); }
  const crCols = ['#e94f37', '#3f88c5', '#f6c544', '#3a7d44', '#7b3fa0', '#f08a6c', '#1f3b57', '#c9a27a', '#2fb0a0', '#9a9ca0'];
  for (let i = 0; i < 10; i++) {
    const a = i * PI * 2 / 10, g = K.G(cr, Math.cos(a) * 0.55, 1.32, Math.sin(a) * 0.55);
    g.rotation.y = -a; hanger(g, 0.38);
    cut(K.G(g, 0, -0.04, 0), i % 2 ? 'tee' : 'long', i % 2 ? SH.tee : SH.long, M(crCols[i], { r: 0.85 }), { s: 0.85 });
  }
  K.C(cr, 0.008, 0.008, 0.25, chromeM, 0, 1.6, 0, 6);
  K.Bs(cr, 0.56, 0.26, 0.012, sign('clear', 224, 104, '#c0392b', '#ffffff', [['CLEARANCE', 32, 40], ['UP TO 70% OFF', 20, 80, 700]]), 0, 1.82, 0);
  done(cr);
  R.add('cs_clearance', 'clearance', cr, {}, { say: 'the clearance rack', labelY: 2.2 });

  // ---------- finish
  K.merge(flatten(deco), [], { vc: true });
  // things hanging on the walls (packs, ties, belts, shoes on the shelves) would only cast a shadow onto the wall
  // behind them: skip those shadows, which halves the shadow pass of this very open room
  r.updateMatrixWorld(true);
  const sph = new THREE.Sphere();
  r.traverse(c => {
    if (!c.isMesh || !c.castShadow) return;
    c.geometry.computeBoundingSphere(); sph.copy(c.geometry.boundingSphere).applyMatrix4(c.matrixWorld);
    if (sph.center.y > 0.45 && (Math.abs(sph.center.x) > W / 2 - 0.6 || sph.center.z < -D / 2 + 0.6)) c.castShadow = false;
  });
  R.bounds = { minX: -W / 2 + 0.4, maxX: W / 2 - 0.4, minZ: -D / 2 + 0.4, maxZ: D / 2 - 0.4 };
}

// ================================================================ PARK
// A city park that you walk into from the street. Outside the fence: the sidewalk, the curb, a street with a
// crosswalk, a pedestrian signal and a bus stop. Inside: paths around a fountain, a playground, a small soccer
// court, a lake with a bridge, a pedal boat and animals, and a picnic on the lawn.
// Signs show pictures or other words, never the word they stand for, so their picture never gives it away.
function park(K0, R) {
  const K = liteKit(K0);
  const { THREE } = K, V3 = (x, y, z) => new THREE.Vector3(x, y, z), PI = Math.PI;
  const { flatten, done, M, font, rect, circ, sign, mesh } = placeKit(K, 'pk');
  const { sun } = R.lights('day', [7, 14, 6]);
  // one shadow map covers the whole park instead of one room
  if (sun.castShadow) { const c = sun.shadow.camera; c.left = -14; c.right = 14; c.top = 14; c.bottom = -14; c.far = 45; sun.shadow.normalBias = 0.03; }
  R.cfg.p = 'pk';
  const r = R.root;
  R.W = 24; R.D = 22; R.H = 8;
  R.scene.fog = new THREE.Fog('#d8eafb', 28, 85);
  R.start = { pos: [0.5, 1.6, 7.9], from: [0.5, 1.6, 10.4], yaw: 0 };
  R.entryDoor = 'pk_gate';
  R.ambient = ['birds', 'wind', 'city'];
  R.labelDist = 14;

  // ---------- small tools
  const nest = (g) => { done(g); g.userData.keep = true; return g; };
  const walkable = g => g.traverse(m => { if (m.isMesh) R.floors.push(m); });
  const rod = (p, rr, len, mat, x, y, z, ax = 'x', seg = 8) => { const me = K.C(p, rr, rr, len, mat, 0, 0, 0, seg); me.position.set(x, y, z); if (ax === 'x') me.rotation.z = PI / 2; else if (ax === 'z') me.rotation.x = PI / 2; return me; };
  const UP = V3(0, 1, 0);
  const setLink = (me, a, b) => { const d = b.clone().sub(a), L = d.length() || 1e-4; me.position.copy(a).addScaledVector(d, 0.5); me.scale.set(1, L, 1); me.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / L)); return me; };
  const link = (p, a, b, rr, mat, seg = 6) => setLink(K.C(p, rr, rr, 1, mat, 0, 0, 0, seg), a, b);
  // a flat rectangle on the ground; tile = metres per texture repeat (one number, or [along x, along z])
  const flat = (p, w, d, mat, x, y, z, ry = 0, tile = 0) => {
    const geo = new THREE.PlaneGeometry(w, d); geo.rotateX(-PI / 2);
    if (tile) { const [tx, tz] = Array.isArray(tile) ? tile : [tile, tile], uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tx, uv.getY(i) * d / tz); }
    const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z); me.rotation.y = ry; me.receiveShadow = K.shadows; p.add(me); return me;
  };
  const disc = (p, rr, mat, x, y, z, seg = 40) => { const geo = new THREE.CircleGeometry(rr, seg); geo.rotateX(-PI / 2); const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z); me.receiveShadow = K.shadows; p.add(me); return me; };
  const uvScale = (me, sx, sy) => { const uv = me.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy); return me; };
  const ctex = (k, w, h, draw, rep) => K.canvasTex('pk-' + k, w, h, draw, rep);
  const tm = (k, w, h, draw, o = {}) => K.m('#ffffff', { map: ctex(k, w, h, draw, o.rep), r: o.r ?? 0.8, ...(o.side ? { side: true } : {}) });
  const cutout = (m, a = 0.5) => { m.alphaTest = a; return m; };
  const speck = (g, w, h, n, a) => { for (let i = 0; i < n; i++) { g.fillStyle = K.rnd() > 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`; g.fillRect(K.rnd() * w, K.rnd() * h, 2, 2); } };
  const rrect = (g, x, y, w, h, rad) => { g.beginPath(); g.moveTo(x + rad, y); g.arcTo(x + w, y, x + w, y + h, rad); g.arcTo(x + w, y + h, x, y + h, rad); g.arcTo(x, y + h, x, y, rad); g.arcTo(x, y, x + w, y, rad); g.closePath(); };
  const noShadow = g => g.traverse(m => { if (m.isMesh) m.castShadow = false; });
  const quiet = (eng, opts) => !eng || opts.instant;

  // ---------- materials
  const ironM = M('#24282c', { mt: 0.55, r: 0.45 });
  const steelM = K.m('#b7bcc1', { mt: 0.8, r: 0.32 });
  const whiteM = M('#f4f3ef', { r: 0.5 });
  const blackM = M('#1d1e21', { r: 0.5 });
  const tyreM = M('#2a2b2e', { r: 0.85 });
  const woodM = K.m('#ffffff', { map: K.tex.wood('#a8743f', '#94632f', [1, 1]), r: 0.7 });
  const plankM = M('#9b6b3d', { r: 0.8 });
  const stoneM = K.m('#ffffff', { map: K.tex.noise('#cfc8ba', [2, 2], 0.07), r: 0.9 });
  const barkM = M('#6b4a2f', { r: 0.95 });
  const leafM = [M('#4f8f3a', { r: 0.9 }), M('#5fa346', { r: 0.9 }), M('#3e7a2e', { r: 0.9 })];
  const lineW = M('#f1f1ec', { r: 0.7 }), lineY = M('#e8c23a', { r: 0.7 });
  const goldM = K.m('#e2b84f', { mt: 0.9, r: 0.25 });
  const pl = c => M(c, { r: 0.38 });   // painted metal, plastic

  // ---------- sky, clouds, grass
  const skyG = K.G(r);
  skyG.add(new THREE.Mesh(new THREE.SphereGeometry(70, 24, 12), K.m('#ffffff', { basic: true, side: true, map: K.tex.sky('#4a9ae6', '#e6f2fd', 'none') })));
  R.add('pk_sky', 'sky', skyG, {}, { say: 'the sky', labelAt: V3(2, 9, -22), aim: eng => { const c = eng.camera.position; return V3(c.x - Math.sin(eng.yaw) * 8, 9, c.z - Math.cos(eng.yaw) * 8); } });
  const cloudM = K.m('#ffffff', { r: 1, e: '#e3ecf7', ei: 0.6 }); cloudM.fog = false;
  const clouds = K.G(r);
  for (const [x, y, z, s] of [[-18, 17, -40, 1.4], [6, 20, -48, 1.8], [26, 16, -30, 1.2], [-34, 18, -12, 1.5], [30, 19, 18, 1.3], [-20, 16, 34, 1.2]]) {
    const c = K.G(clouds, x, y, z); c.scale.setScalar(s);
    for (let i = 0; i < 6; i++) K.S(c, 1.3 + (i % 3) * 0.4, cloudM, (i - 2.5) * 1.3, (i % 2) * 0.5, (i % 3 - 1) * 0.6, 1, 0.6, 1, 10);
  }
  done(clouds); noShadow(clouds);
  R.add('pk_cloud', 'cloud', clouds, {}, { say: 'the clouds', labelAt: V3(6, 18, -46), aim: eng => { const c = eng.camera.position; return V3(c.x - Math.sin(eng.yaw) * 30, 18, c.z - Math.cos(eng.yaw) * 30); } });
  R.tick((dt, t) => { clouds.position.x = Math.sin(t * 0.012) * 6; });
  const grassM = K.m('#ffffff', { map: K.tex.grass(), r: 1 }); grassM.map.repeat.set(36, 18);
  const lawn = K.G(r);
  R.floors.push(flat(lawn, 120, 56, grassM, 0, 0, -16.75));   // up to the sidewalk (z 11.25)
  R.add('pk_grass', 'grass', lawn, {}, { say: 'the grass', aim: R.aimFloor(), labelAt: V3(-1.8, 0.05, -5.0) });

  // ---------- the street: two lanes, the far sidewalk, buildings
  const slabM = tm('slab', 128, 128, (g, w, h) => { rect(g, 0, 0, w, h, '#c9c6bf'); speck(g, w, h, 900, 0.05); rect(g, 0, 0, w, 2, '#9c9890'); rect(g, 0, 0, 2, h, '#9c9890'); }, { r: 0.9 });
  const asphaltM = tm('asph', 128, 128, (g, w, h) => { rect(g, 0, 0, w, h, '#4f5358'); for (let i = 0; i < 1800; i++) { const v = 60 + K.rnd() * 60; g.fillStyle = `rgba(${v},${v},${v + 4},0.5)`; g.fillRect(K.rnd() * w, K.rnd() * h, 1.5, 1.5); } }, { r: 0.95 });
  const curbM = M('#b9b6ae', { r: 0.85 });
  const st = K.G(r);
  flat(st, 120, 6.0, asphaltM, 0, -0.13, 14.3, 0, 3);
  flat(st, 120, 12.7, slabM, 0, 0, 23.65, 0, 1.6);
  K.Bs(st, 120, 0.13, 0.16, curbM, 0, -0.13, 17.38);
  for (let x = -58; x < 58; x += 4) flat(st, 2, 0.12, lineY, x, -0.125, 14.3);
  for (const z of [11.6, 17.0]) flat(st, 120, 0.12, lineW, 0, -0.125, z);
  for (const s of [-1, 1]) { flat(st, 52.8, 2.1, slabM, s * 34.4, 0.012, 10.2, 0, 1.6); K.Bs(st, 52, 0.145, 0.16, curbM, s * 34, -0.13, 11.3); }
  done(st); walkable(st);
  // a row of buildings across the street and a skyline far behind the park
  const facade = (k, wall, win) => tm('fac' + k, 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, wall); for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { rect(g, 6 + i * 32, 8 + j * 32, 20, 18, win); rect(g, 6 + i * 32, 17 + j * 32, 20, 1, 'rgba(255,255,255,0.35)'); } }, { r: 0.85 });
  const facs = [facade('a', '#d9c7a8', '#6f8fa8'), facade('b', '#b8564a', '#5b7890'), facade('c', '#e8e4dc', '#7a98b0'), facade('d', '#8fa3b4', '#4d6577')];
  const city = K.G(r);
  let bx = -46, bi = 0;
  while (bx < 46) { const w = 7 + K.rnd() * 5, h = 7 + K.rnd() * 14; uvScale(K.Bs(city, w, h, 8, facs[bi % 4], bx + w / 2, 0, 33 + K.rnd() * 3), w / 6.4, h / 6.4); bx += w + 0.6; bi++; }
  bx = -52;
  while (bx < 52) { const w = 8 + K.rnd() * 6, h = 16 + K.rnd() * 20; uvScale(K.Bs(city, w, h, 10, facs[(bi + 1) % 4], bx + w / 2, 0, -44 - K.rnd() * 4), w / 6.4, h / 6.4); bx += w + 2 + K.rnd() * 4; bi++; }
  // trees around the park, far away
  for (let z = -14; z <= 8; z += 3.4) for (const s of [-1, 1]) { const x = s * (14.5 + K.rnd() * 2.5), k = 0.9 + K.rnd() * 0.4; K.C(city, 0.22 * k, 0.32 * k, 2.4 * k, barkM, x, 0, z, 6); K.S(city, 1.7 * k, leafM[(bi++) % 3], x, 3.2 * k, z, 1, 1.1, 1, 8); }
  for (let x = -16; x <= 16; x += 3.1) { const z = -14 - K.rnd() * 2.5, k = 0.9 + K.rnd() * 0.5; K.C(city, 0.22 * k, 0.32 * k, 2.4 * k, barkM, x, 0, z, 6); K.S(city, 1.8 * k, leafM[(bi++) % 3], x, 3.3 * k, z, 1, 1.1, 1, 8); }
  done(city); noShadow(city);
  // hedges around the park (scenery, not a word)
  const hedgeM = tm('hedge', 128, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#3f7a30'); for (let i = 0; i < 260; i++) { g.fillStyle = ['#4f8f3a', '#356a28', '#5fa346', '#2f5f24'][i % 4]; g.beginPath(); g.ellipse(K.rnd() * w, K.rnd() * h, 3 + K.rnd() * 3, 2 + K.rnd() * 2, K.rnd() * 3, 0, PI * 2); g.fill(); } }, { rep: [12, 1], r: 0.95 });
  const hedges = K.G(r);
  K.RB(hedges, 23.6, 1.3, 0.9, 0.25, hedgeM, 0, 0, -11.1);
  for (const s of [-1, 1]) K.RB(hedges, 0.9, 1.3, 20.4, 0.25, hedgeM, s * 11.85, 0, -0.9);
  done(hedges);

  // ---------- sidewalk and curb in front of the park
  const sw = K.G(r); flat(sw, 16, 2.1, slabM, 0, 0.012, 10.2, 0, 1.6); done(sw); walkable(sw);
  R.add('pk_sidewalk', 'sidewalk', sw, {}, { say: 'the sidewalk' });
  const cb = K.G(r); K.Bs(cb, 16, 0.145, 0.16, curbM, 0, -0.13, 11.3); done(cb);
  R.add('pk_curb', 'curb', cb, { look: A.once('Look both ways', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    const c = eng.camera.position;
    eng.lookAtPoint(V3(c.x - 12, 0.8, 14), 900); setTimeout(() => eng.lookAtPoint(V3(c.x + 12, 0.8, 14), 1100), 1100); setTimeout(() => eng.lookAtPoint(V3(c.x, 0.6, 15), 800), 2400);
  }, { s: 'step' }) }, { say: 'the curb' });

  // ---------- crosswalk, traffic light and the pedestrian signal (one shared state)
  const sig = { walk: false };
  const tlM = { r: K.m('#4a1510', { e: '#ff2a1a', ei: 0, r: 0.3 }), y: K.m('#4a3a10', { e: '#ffb020', ei: 0, r: 0.3 }), g: K.m('#0f3a1c', { e: '#28e070', ei: 1.6, r: 0.3 }) };
  const handM = K.m('#ffffff', { map: ctex('hand', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#111214'); g.fillStyle = '#ff8a1c'; rrect(g, 20, 26, 24, 26, 6); g.fill(); for (let i = 0; i < 4; i++) { rrect(g, 20 + i * 6.2, 10 + Math.abs(i - 1.5) * 3, 5, 22, 2.5); g.fill(); } rrect(g, 8, 32, 14, 6, 3); g.fill(); }), e: '#ff8a1c', ei: 1.2, r: 0.3 });
  const walkerM = K.m('#ffffff', { map: ctex('walker', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#111214'); g.strokeStyle = '#f4f6f2'; g.fillStyle = '#f4f6f2'; g.lineWidth = 5; g.lineCap = 'round'; circ(g, 33, 12, 5.5, '#f4f6f2'); g.beginPath(); g.moveTo(32, 21); g.lineTo(29, 38); g.lineTo(22, 54); g.moveTo(29, 38); g.lineTo(38, 54); g.moveTo(31, 25); g.lineTo(22, 34); g.moveTo(31, 25); g.lineTo(41, 32); g.stroke(); }), e: '#ffffff', ei: 0, r: 0.3 });
  const showWalk = v => { handM.emissiveIntensity = v ? 0 : 1.2; handM.color.set(v ? '#3a3a3a' : '#ffffff'); walkerM.emissiveIntensity = v ? 1.3 : 0; walkerM.color.set(v ? '#ffffff' : '#3a3a3a'); };
  const carLight = c => { tlM.r.emissiveIntensity = c === 'r' ? 1.8 : 0; tlM.y.emissiveIntensity = c === 'y' ? 1.8 : 0; tlM.g.emissiveIntensity = c === 'g' ? 1.6 : 0; };
  let sigTimer = 0;
  const goWalk = (eng, opts) => {
    sig.walk = true; clearTimeout(sigTimer);
    if (quiet(eng, opts)) { carLight('r'); showWalk(true); return; }
    carLight('y'); sigTimer = setTimeout(() => { carLight('r'); showWalk(true); sound.one('beep'); }, 500);
  };
  const goCars = () => { sig.walk = false; clearTimeout(sigTimer); carLight('g'); showWalk(false); };
  showWalk(false);
  const cw = K.G(r, -4.5, -0.124, 0);
  for (let i = 0; i < 6; i++) flat(cw, 3.0, 0.5, lineW, 0, 0, 11.8 + i * 1.0);
  done(cw); walkable(cw);
  R.add('pk_crosswalk', 'crosswalk', cw, { cross: A.once('Cross the street', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    const farSide = eng.camera.position.z < 14.3, z0 = farSide ? 10.7 : 17.9, z1 = farSide ? 17.9 : 10.7;
    eng.walkTo(-4.5, z0, 700); eng.lookAtPoint(V3(-4.5, 1.2, z1), 700);
    setTimeout(() => { eng.walkTo(-4.5, z1, 2600); }, 760);
    setTimeout(goCars, 4200);
  }, { s: 'step', needs: () => sig.walk, needsMsg: 'walk' }) }, { say: 'the crosswalk', ctx: st, front: V3(0.35, 1.1, 0.7) });
  // traffic light: pole on the corner, the lights face both the cars and the park
  const tl = K.G(r, -6.4, 0, 11.05);
  const poleM = M('#3a4046', { mt: 0.5, r: 0.45 });
  K.C(tl, 0.06, 0.075, 3.0, poleM, 0, 0, 0, 10);
  const head = K.G(tl, 0, 2.35, 0, PI * 0.75);
  K.RB(head, 0.34, 0.96, 0.26, 0.04, blackM, 0, 0, 0);
  ['r', 'y', 'g'].forEach((c, i) => { const y = 0.8 - i * 0.31; K.S(head, 0.105, tlM[c], 0, y, 0.12, 1, 1, 0.35, 14); K.Bs(head, 0.26, 0.02, 0.12, blackM, 0, y + 0.13, 0.19); });
  done(tl);
  R.add('pk_light', 'traffic-light', tl, { change: A.once('Change the light', (o, eng, opts) => { if (sig.walk) goCars(); else goWalk(eng, opts); }, { s: 'click', reset: goCars }) }, { say: 'the traffic light' });
  // pedestrian signal with its push button
  const wk = K.G(r, -2.9, 0, 11.05, PI);
  K.C(wk, 0.05, 0.06, 2.6, poleM, 0, 0, 0, 10);
  K.RB(wk, 0.34, 0.34, 0.2, 0.03, blackM, 0, 2.05, 0);
  mesh(wk, new THREE.PlaneGeometry(0.13, 0.13), handM, -0.075, 2.22, 0.102);
  mesh(wk, new THREE.PlaneGeometry(0.13, 0.13), walkerM, 0.075, 2.22, 0.102);
  K.Bs(wk, 0.3, 0.05, 0.12, blackM, 0, 2.4, 0.08);
  const btnBox = K.G(wk, 0, 1.0, 0.07);
  K.RB(btnBox, 0.12, 0.2, 0.06, 0.015, pl('#f2c230'), 0, 0, 0);
  const btn = K.C(btnBox, 0.028, 0.028, 0.02, blackM, 0, 0.06, 0.03, 14); btn.rotation.x = PI / 2; btn.position.set(0, 0.08, 0.035);
  K.Bs(btnBox, 0.11, 0.07, 0.005, sign('push', 88, 56, '#ffffff', '#111214', [['PUSH', 18, 18], ['BUTTON', 13, 40]]), 0, 0.2, 0.0);
  done(wk);
  R.add('pk_walk', 'crosswalk-signal', wk, { press: A.once('Push the button', (o, eng, opts) => { if (!sig.walk) goWalk(eng, opts); }, { s: 'beep', reset: goCars }) }, { say: 'the crosswalk signal' });
  // speed bump, pothole, speed limit sign
  const bumpM = K.m('#ffffff', { map: ctex('bump', 16, 64, (g, w, h) => { for (let i = 0; i < 4; i++) rect(g, 0, i * 16, w, 16, i % 2 ? '#1f2022' : '#f0c330'); }, [1, 8]), r: 0.7 });
  const bp = K.G(r);
  rod(bp, 0.3, 6.0, bumpM, 2.6, -0.13, 14.3, 'z', 16).scale.z = 0.28;
  done(bp);
  R.add('pk_bump', 'speed-bump', bp, {}, { say: 'the speed bump' });
  const ph = K.G(r, 9.6, -0.127, 13.0);
  const holeGeo = new THREE.CircleGeometry(0.42, 18); { const pos = holeGeo.attributes.position; for (let i = 1; i < pos.count; i++) { const k = 0.8 + K.rnd() * 0.35; pos.setXY(i, pos.getX(i) * k, pos.getY(i) * k * 0.8); } holeGeo.rotateX(-PI / 2); }
  mesh(ph, holeGeo, M('#2a2b2d', { r: 1 }), 0, 0, 0).castShadow = false;
  disc(ph, 0.24, K.m('#6b7a86', { r: 0.1, mt: 0.2 }), 0.04, 0.002, 0.02, 16);
  for (let i = 0; i < 9; i++) { const a = i * 0.7; K.Bs(ph, 0.07 + K.rnd() * 0.06, 0.02, 0.05, M('#5a5e63'), Math.cos(a) * 0.5, -0.005, Math.sin(a) * 0.38).rotation.y = a; }
  done(ph);
  R.add('pk_pothole', 'pothole', ph, {}, { say: 'the pothole' });
  const lim = K.G(r, 10.8, 0, 10.95);
  K.C(lim, 0.04, 0.045, 2.5, poleM, 0, 0, 0, 8);
  const limF = K.G(lim, 0, 2.15, 0, PI * 0.75);
  mesh(limF, new THREE.CircleGeometry(0.32, 32), K.m('#ffffff', { map: ctex('limit', 128, 128, (g, w, h) => { circ(g, 64, 64, 64, '#d8261c'); circ(g, 64, 64, 50, '#ffffff'); g.fillStyle = '#111214'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = font(58, 800); g.fillText('20', 64, 68); }), r: 0.5 }), 0, 0, 0.012);
  K.C(limF, 0.325, 0.325, 0.02, M('#9aa0a6', { mt: 0.6 }), 0, -0.01, 0, 24).rotation.x = PI / 2;
  done(lim);
  R.add('pk_limit', 'speed-limit', lim, {}, { say: 'the speed limit sign' });
  // a parked car on the far side
  const car = K.G(r, 8.2, -0.13, 16.3);
  const carM = M('#2f7f86', { mt: 0.35, r: 0.3 }), carGlass = K.m('#1e2a33', { r: 0.1, mt: 0.3 });
  K.RB(car, 4.1, 0.62, 1.78, 0.18, carM, 0, 0.28, 0);
  K.RB(car, 2.2, 0.62, 1.6, 0.2, carGlass, -0.15, 0.84, 0);
  K.RB(car, 2.0, 0.08, 1.5, 0.04, carM, -0.15, 1.42, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { rod(car, 0.33, 0.24, tyreM, sx * 1.35, 0.33, sz * 0.8, 'z', 16); rod(car, 0.19, 0.25, steelM, sx * 1.35, 0.33, sz * 0.8, 'z', 12); }
  for (const sz of [-1, 1]) { K.Bs(car, 0.04, 0.12, 0.3, K.m('#fff6d8', { e: '#fff1c4', ei: 0.4 }), 2.06, 0.62, sz * 0.6); K.Bs(car, 0.04, 0.12, 0.3, K.m('#a51e1a', { e: '#c0281f', ei: 0.3 }), -2.06, 0.62, sz * 0.6); }
  done(car);
  R.add('pk_car', 'car', car, { honk: A.once('Honk the horn', (o, eng) => wiggle(eng, car, 'z', 0.01, 4, 80), { s: 'honk' }) }, { say: 'the car' });

  // ---------- bus stop on the sidewalk
  const bs = K.G(r, 6.6, 0.012, 9.9);
  const glassM = K.m('#dceef6', { o: 0.25, r: 0.05, side: true });
  for (const x of [-1.5, 1.5]) for (const z of [-0.5, 0.45]) K.C(bs, 0.035, 0.035, 2.4, steelM, x, 0, z, 8);
  K.Bs(bs, 3.0, 2.0, 0.02, glassM, 0, 0.3, -0.5);
  for (const x of [-1.5, 1.5]) K.Bs(bs, 0.02, 2.0, 0.9, glassM, x, 0.3, 0.0);
  K.RB(bs, 3.3, 0.09, 1.35, 0.03, M('#3a6f9e', { r: 0.5 }), 0, 2.4, -0.02);
  K.Bs(bs, 2.2, 0.04, 0.38, woodM, 0, 0.45, -0.25); for (const x of [-0.9, 0.9]) K.Bs(bs, 0.05, 0.45, 0.3, steelM, x, 0, -0.25);
  K.Bs(bs, 0.7, 1.0, 0.03, sign('route', 140, 200, '#f4f3ef', '#24282c', [['12', 54, 46], ['ROUTE', 18, 92, 700], ['Downtown', 16, 130, 600], ['Hospital', 16, 156, 600], ['Station', 16, 182, 600]], (g, W2) => { rect(g, 0, 0, W2, 10, '#3a6f9e'); }), -1.05, 1.0, -0.47);
  K.C(bs, 0.035, 0.035, 2.6, poleM, 1.95, 0, 0.9, 8);
  const busTex = ctex('bus', 128, 128, (g, w, h) => {
    circ(g, 64, 64, 64, '#1f5fa8'); circ(g, 64, 64, 56, '#ffffff'); circ(g, 64, 64, 52, '#1f5fa8');
    g.fillStyle = '#ffffff'; rrect(g, 30, 36, 68, 46, 8); g.fill();
    g.fillStyle = '#1f5fa8'; g.fillRect(36, 42, 25, 16); g.fillRect(67, 42, 25, 16); circ(g, 44, 86, 8, '#ffffff'); circ(g, 84, 86, 8, '#ffffff'); circ(g, 44, 86, 4, '#1f5fa8'); circ(g, 84, 86, 4, '#1f5fa8');
  });
  const busSign = K.G(bs, 1.95, 2.35, 0.9, PI * 0.75);
  mesh(busSign, new THREE.CircleGeometry(0.28, 28), K.m('#ffffff', { map: busTex, r: 0.5, side: true }), 0, 0, 0);
  done(bs);
  R.add('pk_busstop', 'bus-stop', bs, { wait: A.once('Wait at the bus stop', (o, eng, opts) => { if (!quiet(eng, opts)) { eng.walkTo(6.6, 10.4, 1600); eng.lookAtPoint(V3(-6, 1.4, 14.5), 1600); } }, { s: 'step' }) }, { say: 'the bus stop' });

  // ---------- fence, gate and the arch over it
  const fence = K.G(r);
  for (const s of [-1, 1]) {
    const x0 = s * 1.85, x1 = s * 11.6, n = Math.round(Math.abs(x1 - x0) / 0.14);
    for (let k = 0; k <= n; k++) { const x = x0 + (x1 - x0) * k / n; K.Bs(fence, 0.024, 1.25, 0.024, ironM, x, 0, 9); K.C(fence, 0, 0.022, 0.07, ironM, x, 1.25, 9, 4); }
    for (const y of [0.12, 1.05]) K.Bs(fence, Math.abs(x1 - x0), 0.035, 0.035, ironM, (x0 + x1) / 2, y, 9);
    for (let k = 0; k <= 4; k++) { const x = x0 + (x1 - x0) * k / 4; K.Bs(fence, 0.07, 1.4, 0.07, ironM, x, 0, 9); K.S(fence, 0.05, ironM, x, 1.45, 9, 1, 1, 1, 8); }
  }
  done(fence);
  // aim at a stretch of the fence: the middle of the whole line is the open gate, which shows the park behind it
  const fenceAim = K.B(r, 2.4, 1.3, 0.1, ironM, -4.6, 0, 9); fenceAim.visible = false; fenceAim.castShadow = false;
  R.add('pk_fence', 'fence', fence, {}, { say: 'the fence', labelAt: V3(-4.6, 1.35, 9), focus: fenceAim });
  const gateG = K.G(r);
  const leaf = sx => {
    const pv = K.G(gateG, sx * 1.45, 0, 9), n = 10;
    for (let k = 0; k < n; k++) { const x = -sx * (0.07 + k * 0.137), hh = 1.3 + 0.25 * (k / (n - 1)) ** 2; K.Bs(pv, 0.026, hh, 0.026, ironM, x, 0.05, 0); K.C(pv, 0, 0.024, 0.08, ironM, x, 0.05 + hh, 0, 4); }
    for (const y of [0.15, 0.62, 1.2]) K.Bs(pv, 1.42, 0.04, 0.04, ironM, -sx * 0.71, y, 0);
    K.Bs(pv, 0.05, 1.6, 0.05, ironM, -sx * 0.02, 0, 0);
    K.S(pv, 0.035, goldM, -sx * 1.36, 1.0, 0.03, 1, 1, 1, 10);
    done(pv); return pv;
  };
  const gL = leaf(-1), gR = leaf(1);
  R.add('pk_gate', 'gate', gateG, { open: A.hinge(gL, 'y', 1.5, { labels: ['Open the gate', 'Close the gate'], s: 'door', sc: 'doorClose', after: (v, ob, eng, opts) => tw(eng, gR.rotation, { y: v ? -1.5 : 0 }, 650, opts) }) }, { say: 'the gate' });
  const arch = K.G(r, 0, 0, 9);
  const brickM = tm('brick', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#b9b2a6'); for (let j = 0; j < 8; j++) for (let i = -1; i < 3; i++) rect(g, i * 22 + (j % 2) * 11 + 1, j * 8 + 1, 20, 6, ['#9c5a45', '#a8634c', '#8f513e'][(i + j + 3) % 3]); }, { rep: [1, 3], r: 0.9 });
  for (const s of [-1, 1]) { K.RB(arch, 0.42, 2.7, 0.42, 0.03, brickM, s * 1.65, 0, 0); K.RB(arch, 0.5, 0.1, 0.5, 0.02, stoneM, s * 1.65, 2.7, 0); K.S(arch, 0.12, stoneM, s * 1.65, 2.92, 0, 1, 1, 1, 12); }
  K.Bs(arch, 3.0, 0.07, 0.07, ironM, 0, 2.5, 0); K.Bs(arch, 3.0, 0.07, 0.07, ironM, 0, 3.12, 0);
  for (const x of [-1.15, 1.15]) K.T(arch, 0.24, 0.014, ironM, x, 2.82, 0, PI * 2, 0, 0);
  K.Bs(arch, 1.6, 0.44, 0.05, sign('arch', 320, 88, '#1f3b2c', '#f2e6c4', [['WILLOW', 46, 38], ['· EST. 1925 ·', 15, 72, 700]], (g, W2, H2) => { g.strokeStyle = '#d8c48a'; g.lineWidth = 3; g.strokeRect(5, 5, W2 - 10, H2 - 10); }), 0, 2.6, 0);
  done(arch);
  R.add('pk_park', 'park', arch, {}, { say: 'the park', labelY: 3.45 });

  // ---------- bike path along the fence, paths, plaza
  const laneTex = ctex('bike', 256, 64, (g, w, h) => {
    rect(g, 0, 0, w, h, '#a5483a'); speck(g, w, h, 500, 0.06);
    rect(g, 0, 3, w, 3, '#f2efe8'); rect(g, 0, h - 6, w, 3, '#f2efe8');
    g.strokeStyle = '#f2efe8'; g.lineWidth = 3.2; g.lineCap = 'round'; g.lineJoin = 'round';
    const cx = w / 2, cy = h / 2 + 6;
    for (const dx of [-18, 18]) { g.beginPath(); g.arc(cx + dx, cy, 10, 0, PI * 2); g.stroke(); }
    g.beginPath(); g.moveTo(cx - 18, cy); g.lineTo(cx - 3, cy); g.lineTo(cx + 10, cy - 15); g.lineTo(cx + 18, cy); g.moveTo(cx - 3, cy); g.lineTo(cx - 9, cy - 15); g.lineTo(cx + 10, cy - 15); g.moveTo(cx - 13, cy - 16); g.lineTo(cx - 5, cy - 16); g.moveTo(cx + 10, cy - 15); g.lineTo(cx + 8, cy - 21); g.lineTo(cx + 14, cy - 21); g.stroke();
  });
  const lane = K.G(r); flat(lane, 23.2, 1.3, K.m('#ffffff', { map: laneTex, r: 0.9 }), 0, 0.011, 8.0, 0, [5.8, 1.3]); done(lane); walkable(lane);
  R.add('pk_bikepath', 'bike-path', lane, {}, { say: 'the bike path', labelAt: V3(-5.5, 0.05, 8.0) });
  const paveM = tm('pave', 128, 128, (g, w, h) => { rect(g, 0, 0, w, h, '#a39b8d'); for (let j = 0; j < 8; j++) for (let i = 0; i < 4; i++) { const x = i * 32 + (j % 2) * 16; for (const xx of [x, x - w]) rect(g, xx + 1, j * 16 + 1, 30, 14, ['#cfc6b6', '#c6bcab', '#d7cfc0', '#bfb5a4'][(i * 3 + j) % 4]); } speck(g, w, h, 600, 0.05); }, { r: 0.85 });
  const plazaM = tm('plaza', 256, 256, (g, w, h) => {
    rect(g, 0, 0, w, h, '#a99f8f'); const c = w / 2;
    for (let k = 0; k < 10; k++) { const r0 = 128 - k * 11, r1 = r0 - 11, n = Math.max(8, Math.round(r0 / 4.5)); for (let i = 0; i < n; i++) { g.fillStyle = ['#d5ccbc', '#cbc1b0', '#dcd4c6', '#c4b9a7'][(i + k) % 4]; g.beginPath(); g.arc(c, c, r0 - 0.8, (i / n) * PI * 2 + 0.012, ((i + 1) / n) * PI * 2 - 0.012); g.arc(c, c, r1 + 0.8, ((i + 1) / n) * PI * 2 - 0.012, (i / n) * PI * 2 + 0.012, true); g.closePath(); g.fill(); } }
    speck(g, w, h, 900, 0.04);
  }, { r: 0.85 });
  const edgeM = M('#8f877a', { r: 0.9 });
  const paths = K.G(r);
  const westP = K.G(paths); flat(westP, 8.0, 1.8, paveM, -7.2, 0.014, 0, 0, 1.0); for (const s of [-1, 1]) K.Bs(westP, 8.0, 0.05, 0.08, edgeM, -7.2, 0, s * 0.94); nest(westP);
  flat(paths, 2.4, 6.0, paveM, 0, 0.014, 6.0, 0, 1.0);
  flat(paths, 8.0, 1.8, paveM, 7.2, 0.014, 0, 0, 1.0);
  flat(paths, 1.6, 3.2, paveM, 3.12, 0.015, -3.37, 2.49, 1.0);
  disc(paths, 3.3, plazaM, 0, 0.016, 0, 56);
  for (const s of [-1, 1]) { K.Bs(paths, 0.08, 0.05, 6.0, edgeM, s * 1.24, 0, 6.05); K.Bs(paths, 8.0, 0.05, 0.08, edgeM, 7.2, 0, s * 0.94); const e = K.Bs(paths, 0.08, 0.05, 3.0, edgeM, 3.12 + s * 0.67, 0, -3.37 + s * 0.5); e.rotation.y = 2.49; }
  for (const [a0, a1] of [[16.4, 68.1], [111.9, 163.6], [196.4, 292.2], [321.6, 343.6]]) K.T(paths, 3.32, 0.04, edgeM, 0, 0.012, 0, (a1 - a0) * PI / 180, PI / 2, 0).rotation.z = a0 * PI / 180;
  done(paths); walkable(paths);
  R.add('pk_path', 'path', paths, { jog: A.once('Go for a jog', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    eng.walkTo(-3.6, 0, 1300); eng.lookAtPoint(V3(-11, 1.4, 0), 900);
    setTimeout(() => eng.walkTo(-10.4, 0, 2600), 1350); setTimeout(() => { eng.lookAtPoint(V3(0, 1.2, 0), 900); eng.walkTo(-3.6, 0, 2600); }, 4100);
  }, { s: 'step' }) }, { say: 'the paths', focus: westP, labelAt: V3(-6.4, 0.05, 0) });

  // ---------- hopscotch drawn on the entrance path, a bucket of sidewalk chalk next to it
  const hopRows = [[0], [0], [0], [-1, 1], [0], [-1, 1], [0], [0]];
  const sq = [];   // centres of the squares 1..10, in the hopscotch's own frame
  hopRows.forEach((row, i) => row.forEach(s => sq.push([s * 0.21, 1.47 - i * 0.42])));
  const hopTex = ctex('hop', 90, 340, g => {
    g.strokeStyle = 'rgba(250,250,245,0.92)'; g.fillStyle = 'rgba(250,250,245,0.92)'; g.lineWidth = 3.4; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = font(20, 700);
    let n = 1;
    hopRows.forEach((row, i) => {
      const y0 = (1.68 - (i + 1) * 0.42 + 1.7) * 100, y1 = y0 + 42;
      row.forEach(s => {
        const x0 = 45 + s * 21 - 21;
        if (n === 10) { g.beginPath(); g.moveTo(x0 + 1, y1); g.lineTo(x0 + 1, y0 + 21); g.arc(45, y0 + 21, 20, PI, 0); g.lineTo(x0 + 41, y1); g.stroke(); }
        else g.strokeRect(x0 + 1, y0 + 1, 40, 40);
        g.fillText(String(n), 45 + s * 21, (y0 + y1) / 2 + 1); n++;
      });
    });
  });
  const hopG = K.G(r, -0.55, 0.021, 5.1);
  flat(hopG, 0.9, 3.4, cutout(K.m('#ffffff', { map: hopTex, r: 0.95 }), 0.35), 0, 0, 0);
  const pebble = K.S(hopG, 0.035, M('#7d7a74', { r: 0.8 }), sq[0][0], 0.012, sq[0][1], 1.2, 0.45, 1, 8); pebble.userData.keep = true;
  done(hopG); walkable(hopG);
  let hopK = 0;
  R.add('pk_hopscotch', 'hopscotch', hopG, { hop: A.once('Play hopscotch', (o, eng, opts) => {
    hopK = (hopK + 1) % 10; const [x, z] = sq[hopK];
    if (quiet(eng, opts)) { pebble.position.set(x, 0.012, z); return; }
    tw(eng, pebble.position, { x, z, y: 0.22 }, 260, opts, () => tw(eng, pebble.position, { y: 0.012 }, 240, opts));
  }, { s: 'pop', reset: () => { hopK = 0; pebble.position.set(sq[0][0], 0.012, sq[0][1]); } }) }, { say: 'the hopscotch', ctx: paths, front: V3(0.3, 1.2, 0.7) });
  const chalkG = K.G(r, 0.78, 0.014, 3.5);
  K.C(chalkG, 0.09, 0.075, 0.13, K.m('#3fa7d6', { r: 0.4, side: true }), 0, 0, 0, 14, true);
  K.C(chalkG, 0.075, 0.075, 0.005, M('#2d7fa6'), 0, 0.003, 0, 14);
  const chalkC = ['#f5f5f0', '#f7a8c4', '#9fd5f5', '#f7e08a', '#b8e8a2'];
  chalkC.forEach((c, i) => { const ch = K.C(chalkG, 0.016, 0.016, 0.17, M(c, { r: 1 }), Math.cos(i * 1.3) * 0.035, 0.02, Math.sin(i * 1.3) * 0.035, 8); ch.rotation.z = (i - 2) * 0.12; });
  rod(chalkG, 0.016, 0.12, M('#f7a8c4', { r: 1 }), 0.16, 0.016, 0.1, 'x').rotation.y = 0.6;
  const doodle = flat(chalkG, 0.95, 0.95, cutout(K.m('#ffffff', { map: ctex('doodle', 96, 96, g => {
    g.lineWidth = 2.6; g.lineCap = 'round';
    g.strokeStyle = 'rgba(247,224,138,0.95)'; g.beginPath(); g.arc(30, 30, 11, 0, PI * 2); g.stroke(); for (let i = 0; i < 8; i++) { const a = i * PI / 4; g.beginPath(); g.moveTo(30 + Math.cos(a) * 15, 30 + Math.sin(a) * 15); g.lineTo(30 + Math.cos(a) * 21, 30 + Math.sin(a) * 21); g.stroke(); }
    g.strokeStyle = 'rgba(247,168,196,0.95)'; for (let i = 0; i < 5; i++) { const a = i * PI * 2 / 5; g.beginPath(); g.arc(68 + Math.cos(a) * 7, 66 + Math.sin(a) * 7, 5, 0, PI * 2); g.stroke(); }
    g.strokeStyle = 'rgba(184,232,162,0.95)'; g.beginPath(); g.moveTo(68, 74); g.lineTo(66, 92); g.stroke();
    g.strokeStyle = 'rgba(159,213,245,0.95)'; g.beginPath(); g.moveTo(10, 84); g.bezierCurveTo(22, 72, 34, 96, 46, 84); g.stroke();
  }), r: 0.95 }), 0.35), -0.2, 0.008, 1.05);
  doodle.visible = false; doodle.userData.keep = true;
  done(chalkG);
  R.add('pk_chalk', 'chalk', chalkG, { draw: A.power(v => { doodle.visible = v; }, { labels: ['Draw with the chalk', 'Wash off the drawing'], s: 'sweep' }) }, { say: 'the chalk' });

  // ---------- fountain in the middle of the plaza
  const fo = K.G(r);
  const basinM = K.m('#ffffff', { map: K.tex.noise('#d9d2c4', [3, 1], 0.06), r: 0.75, side: true });
  const V2 = (x, y) => new THREE.Vector2(x, y);
  mesh(fo, new THREE.LatheGeometry([V2(1.56, 0.04), V2(1.6, 0.46), V2(1.66, 0.52), V2(1.84, 0.52), V2(1.86, 0.46), V2(1.82, 0.0)], 48), basinM);
  disc(fo, 1.57, K.m('#ffffff', { map: ctex('pool', 64, 64, (g, w, h) => { for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) rect(g, i * 8, j * 8, 8, 8, (i + j) % 2 ? '#6fb8c6' : '#58a0b0'); g.strokeStyle = 'rgba(255,255,255,0.5)'; for (let i = 0; i <= 8; i++) { g.strokeRect(i * 8, -1, 0.5, h + 2); g.strokeRect(-1, i * 8, w + 2, 0.5); } }, [6, 6]), r: 0.5 }), 0, 0.05, 0);
  for (let i = 0; i < 9; i++) { const a = i * 2.2, rr = 0.5 + (i % 3) * 0.3; K.C(fo, 0.022, 0.022, 0.004, goldM, Math.cos(a) * rr, 0.052, Math.sin(a) * rr, 10); }
  mesh(fo, new THREE.LatheGeometry([V2(0.12, 0.86), V2(0.5, 0.92), V2(0.74, 1.06), V2(0.76, 1.12), V2(0.7, 1.12), V2(0.5, 1.0), V2(0.14, 0.98)], 32), basinM);
  mesh(fo, new THREE.LatheGeometry([V2(0.08, 1.5), V2(0.3, 1.55), V2(0.42, 1.66), V2(0.43, 1.7), V2(0.39, 1.7), V2(0.28, 1.6), V2(0.09, 1.58)], 24), basinM);
  K.C(fo, 0.17, 0.22, 0.88, basinM, 0, 0, 0, 16); K.C(fo, 0.08, 0.12, 0.52, basinM, 0, 1.0, 0, 12);
  K.S(fo, 0.07, basinM, 0, 1.76, 0, 1, 1, 1, 10);
  const waterDraw = (c1, c2) => (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, c1); gr.addColorStop(1, c2); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.26)'; g.lineWidth = 1.2;
    for (let i = 0; i < 40; i++) { const x = K.rnd() * w, y = K.rnd() * h, rr = 4 + K.rnd() * 10, a0 = 0.2 + K.rnd(), a1 = a0 + 1.2 + K.rnd() * 1.5; for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) { g.beginPath(); g.arc(x + dx, y + dy, rr, a0, a1); g.stroke(); } }
  };
  const poolTex = ctex('poolw', 128, 128, waterDraw('#6fc0d8', '#4fa6c4'), [3, 3]);
  const poolM = K.m('#ffffff', { map: poolTex, o: 0.55, r: 0.08, mt: 0.1 });
  disc(fo, 1.58, poolM, 0, 0.42, 0, 48); disc(fo, 0.7, poolM, 0, 1.085, 0, 32); disc(fo, 0.39, poolM, 0, 1.665, 0, 24);
  const fallTex = ctex('fall', 64, 64, (g, w, h) => { for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(255,255,255,${0.25 + K.rnd() * 0.45})`; g.fillRect(K.rnd() * w, 0, 1 + K.rnd() * 2, h); } }, [6, 1]);
  const fallM = K.m('#cfeaf5', { map: fallTex, o: 0.5, side: true, r: 0.1 });
  const jets = K.G(fo);
  K.C(jets, 0.43, 0.47, 0.6, fallM, 0, 1.07, 0, 24, true);
  K.C(jets, 0.77, 0.84, 0.66, fallM, 0, 0.43, 0, 28, true);
  K.C(jets, 0.015, 0.05, 0.5, fallM, 0, 1.8, 0, 10, true);
  K.S(jets, 0.09, fallM, 0, 2.3, 0, 1, 0.5, 1, 10);
  jets.userData.keep = true;
  const coin = K.C(fo, 0.024, 0.024, 0.005, goldM, 0, 0, 0, 12); coin.visible = false; coin.userData.keep = true;
  done(fo);
  R.add('pk_fountain', 'fountain', fo, {
    on: A.power(v => { jets.visible = v; }, { labels: ['Turn on the fountain', 'Turn off the fountain'], loop: 'water' }),
    coin: A.once('Throw a coin in the fountain', (o, eng, opts) => {
      if (quiet(eng, opts)) return;
      coin.visible = true; coin.position.set(0.6, 1.5, 2.1);
      tw(eng, coin.position, { x: 0.45, y: 0.42, z: 1.05 }, 650, opts, () => { sound.one('splash'); tw(eng, coin.position, { y: 0.06 }, 900, opts, () => { coin.visible = false; }); });
    }, { s: 'coin' }) }, { say: 'the fountain' });

  // ---------- statue in a round flower bed, butterflies around it
  const bedG = K.G(r, -2.4, 0, 4.6);
  disc(bedG, 0.95, K.m('#ffffff', { map: K.tex.noise('#5b3a26', [2, 2], 0.08), r: 1 }), 0, 0.02, 0, 32);
  K.T(bedG, 0.97, 0.06, stoneM, 0, 0.03, 0, PI * 2, PI / 2, 0);
  const petals = ['#ff6b6b', '#feca57', '#ff9ff3', '#ffffff', '#a29bfe', '#ff8c42'];
  for (let i = 0; i < 34; i++) { const a = i * 2.4, rr = i % 2 ? 0.78 : 0.56, x = Math.cos(a) * rr, z = Math.sin(a) * rr; K.C(bedG, 0.006, 0.006, 0.3, M('#3f7a30'), x, 0.02, z, 4); K.S(bedG, 0.045, M(petals[i % petals.length], { r: 0.8 }), x, 0.34, z, 1, 0.55, 1, 8); K.S(bedG, 0.02, M('#f9ca24'), x, 0.36, z, 1, 1, 1, 6); }
  for (let i = 0; i < 12; i++) { const a = i * 0.52; K.S(bedG, 0.1, leafM[i % 3], Math.cos(a) * 0.68, 0.06, Math.sin(a) * 0.68, 1, 0.5, 1, 8); }
  done(bedG);
  R.add('pk_flowers', 'flower-bed', bedG, {}, { say: 'the flower bed' });
  const stG = K.G(r, -2.4, 0, 4.6, PI / 2);
  const bronzeM = K.m('#7a6440', { mt: 0.7, r: 0.38 }), patM = K.m('#6f8064', { mt: 0.5, r: 0.5 });
  K.RB(stG, 0.82, 0.1, 0.82, 0.02, stoneM, 0, 0, 0); K.RB(stG, 0.7, 0.85, 0.7, 0.03, stoneM, 0, 0.1, 0); K.RB(stG, 0.8, 0.08, 0.8, 0.02, stoneM, 0, 0.95, 0);
  K.Bs(stG, 0.34, 0.16, 0.01, sign('plaque', 170, 80, '#7a6440', '#f1e6c8', [['THE READER', 20, 30], ['1925', 16, 56, 600]]), 0, 0.5, 0.352);
  const Y = 1.03;
  for (const s of [-1, 1]) { K.C(stG, 0.045, 0.04, 0.42, bronzeM, s * 0.07, Y, 0, 8); K.RB(stG, 0.08, 0.05, 0.14, 0.02, bronzeM, s * 0.07, Y, 0.03); }
  K.C(stG, 0.1, 0.24, 0.42, bronzeM, 0, Y + 0.3, 0, 14);
  K.C(stG, 0.12, 0.1, 0.32, bronzeM, 0, Y + 0.7, 0, 12);
  K.S(stG, 0.1, bronzeM, 0, Y + 1.13, 0, 1, 1.05, 1, 14);
  K.S(stG, 0.105, patM, 0, Y + 1.17, -0.015, 1, 0.9, 1, 12); K.S(stG, 0.06, patM, 0, Y + 1.15, -0.1, 1, 1, 1, 10);
  for (const s of [-1, 1]) { link(stG, V3(s * 0.13, Y + 0.98, 0), V3(s * 0.12, Y + 0.78, 0.12), 0.032, bronzeM); link(stG, V3(s * 0.12, Y + 0.78, 0.12), V3(s * 0.08, Y + 0.86, 0.2), 0.028, bronzeM); }
  const bk = K.G(stG, 0, Y + 0.86, 0.22); bk.rotation.x = -0.9; K.B(bk, 0.24, 0.035, 0.17, patM, 0, 0, 0);
  done(stG);
  R.add('pk_statue', 'statue', stG, {}, { say: 'the statue' });
  const wingM = cutout(K.m('#ffffff', { map: ctex('wing', 64, 64, (g) => {
    for (const [x, y, rx, ry, a] of [[24, 22, 20, 17, -0.4], [20, 46, 14, 12, 0.3]]) { g.fillStyle = '#e8862a'; g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, PI * 2); g.fill(); g.strokeStyle = '#1b1b1b'; g.lineWidth = 3; g.stroke(); }
    g.strokeStyle = '#1b1b1b'; g.lineWidth = 1.5; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(2, 30); g.lineTo(14 + i * 9, 8 + i * 3); g.stroke(); }
    for (let i = 0; i < 6; i++) circ(g, 10 + i * 6, 8 + (i % 2) * 3, 1.6, '#ffffff');
  }), side: true, r: 0.6 }), 0.5);
  const wingGeo = new THREE.PlaneGeometry(0.1, 0.1); wingGeo.rotateX(-PI / 2); wingGeo.translate(0.05, 0, 0);
  const flies = [], bfG = K.G(r);
  for (let i = 0; i < 2; i++) {
    const b = K.G(bfG); b.userData.keep = true;
    const body = K.C(b, 0.006, 0.006, 0.07, blackM, 0, 0, 0, 6); body.rotation.x = PI / 2; body.position.y = 0;
    const wr = mesh(b, wingGeo, wingM), wl = mesh(b, wingGeo, wingM); wl.scale.x = -1;
    flies.push({ b, wr, wl, ph: i * 2.6 });
  }
  R.add('pk_butterfly', 'butterfly', bfG, {}, { say: 'the butterflies' });
  R.tick((dt, t) => { for (const f of flies) { const a = t * 0.6 + f.ph; f.b.position.set(-2.4 + Math.cos(a) * 1.15, 0.95 + Math.sin(t * 1.7 + f.ph) * 0.25, 4.6 + Math.sin(a) * 1.15); f.b.rotation.y = -a; const fl = Math.sin(t * 22 + f.ph) * 0.9; f.wr.rotation.z = fl; f.wl.rotation.z = -fl; } });

  // ---------- sign, lampposts, benches, drinking fountain, bins, meeting point
  const sg = K.G(r, 1.85, 0, 4.4);
  for (const x of [-0.2, 0.2]) K.C(sg, 0.03, 0.035, 0.95, woodM, x, 0, 0, 8);
  K.Bs(sg, 0.62, 0.38, 0.03, sign('keepoff', 248, 152, '#2f6b3d', '#ffffff', [['PLEASE', 22, 30, 700], ['KEEP OFF', 34, 72], ['THE GRASS', 34, 112]], (g, W2, H2) => { g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.strokeRect(6, 6, W2 - 12, H2 - 12); }), 0, 0.62, 0);
  done(sg);
  R.add('pk_sign', 'sign', sg, { read: A.once('Read the sign', (o, eng) => wiggle(eng, sg, 'z', 0.03, 2, 120), { s: 'click' }) }, { say: 'the sign' });
  const lampOnM = K.m('#fff3d4', { e: '#ffd27a', ei: 0, r: 0.2 });
  const lampAt = (p, x, z) => { const g = K.G(p, x, 0, z); K.C(g, 0.13, 0.16, 0.35, ironM, 0, 0, 0, 10); K.C(g, 0.045, 0.065, 2.75, ironM, 0, 0.35, 0, 8); K.C(g, 0.09, 0.05, 0.08, ironM, 0, 3.08, 0, 8); K.B(g, 0.22, 0.34, 0.22, lampOnM, 0, 3.15, 0); K.C(g, 0.02, 0.2, 0.16, ironM, 0, 3.49, 0, 4).rotation.y = PI / 4; K.S(g, 0.035, ironM, 0, 3.7, 0, 1, 1, 1, 8); return g; };
  const lamps = K.G(r);
  const lamp0 = nest(lampAt(lamps, 1.75, 6.9));
  for (const [x, z] of [[-1.75, 6.9], [7.2, 1.25], [-6.6, 1.15]]) lampAt(lamps, x, z);
  done(lamps);
  R.add('pk_lamp', 'lamppost', lamps, { on: A.power(v => { lampOnM.emissiveIntensity = v ? 1.5 : 0; }, { labels: ['Turn on the lampposts', 'Turn off the lampposts'] }) }, { say: 'the lampposts', focus: lamp0, whole: lamp0 });
  const benchAt = (p, x, z, ry) => {
    const b = K.G(p, x, 0, z, ry);
    for (const s of [-1, 1]) { K.Bs(b, 0.05, 0.44, 0.05, ironM, s * 0.7, 0, 0.18); K.Bs(b, 0.05, 0.86, 0.05, ironM, s * 0.7, 0, -0.2); K.Bs(b, 0.05, 0.04, 0.46, ironM, s * 0.7, 0.42, -0.01); K.Bs(b, 0.05, 0.04, 0.4, ironM, s * 0.7, 0.64, 0.0); }
    for (let i = 0; i < 4; i++) K.Bs(b, 1.6, 0.035, 0.085, woodM, 0, 0.44, 0.16 - i * 0.1);
    for (let i = 0; i < 3; i++) K.Bs(b, 1.6, 0.085, 0.03, woodM, 0, 0.56 + i * 0.11, -0.22).rotation.x = -0.12;
    return b;
  };
  const benches = K.G(r);
  const bench0 = nest(benchAt(benches, -1.95, -1.95, PI / 4));
  benchAt(benches, 1.95, -1.95, -PI / 4); benchAt(benches, -7.0, 6.95, PI); benchAt(benches, 3.4, 6.8, PI);
  done(benches);
  R.add('pk_bench', 'bench', benches, { sit: A.once('Sit on the bench', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    const ry = bench0.rotation.y, p = bench0.position.clone().add(V3(Math.sin(ry) * 0.12, 0, Math.cos(ry) * 0.12));
    eng.tween(eng.camProxy, { x: p.x, z: p.z, y: 1.12 }, 1400); eng.lookAtPoint(V3(0, 0.9, 0), 1400, undefined, V3(p.x, 1.12, p.z));
  }, { s: 'step' }) }, { say: 'the benches', focus: bench0, whole: bench0 });
  const df = K.G(r, -3.2, 0, -1.65, PI * 0.25);
  K.RB(df, 0.36, 0.18, 0.3, 0.03, stoneM, 0, 0, 0.32);
  K.C(df, 0.14, 0.17, 0.82, steelM, 0, 0, 0, 14); K.C(df, 0.24, 0.15, 0.1, steelM, 0, 0.82, 0, 18);
  disc(df, 0.2, K.m('#9fb4bd', { mt: 0.7, r: 0.2 }), 0, 0.915, 0, 18);
  K.C(df, 0.016, 0.02, 0.08, steelM, 0, 0.92, -0.1, 8);
  K.RB(df, 0.07, 0.07, 0.04, 0.01, pl('#3a6f9e'), 0, 0.7, 0.155);
  const arcW = mesh(df, new THREE.TorusGeometry(0.05, 0.007, 6, 12, PI), K.m('#bfe6f5', { o: 0.75, r: 0.1 }), 0, 0.985, -0.05);
  arcW.rotation.y = PI / 2; arcW.visible = false; arcW.userData.keep = true;
  done(df);
  let dfTimer = 0;
  R.add('pk_drinking', 'drinking-fountain', df, { drink: A.once('Drink from the drinking fountain', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    arcW.visible = true; clearTimeout(dfTimer); dfTimer = setTimeout(() => { arcW.visible = false; }, 2200);
  }, { s: 'pour', reset: () => { arcW.visible = false; } }) }, { say: 'the drinking fountain' });
  const binM = M('#2f6b3d', { mt: 0.4, r: 0.5 });
  const tc = K.G(r, 4.6, 0, -1.45);
  K.C(tc, 0.2, 0.2, 0.03, blackM, 0, 0, 0, 14); K.C(tc, 0.27, 0.24, 0.82, binM, 0, 0.03, 0, 18);
  K.T(tc, 0.27, 0.02, binM, 0, 0.85, 0, PI * 2, PI / 2, 0); K.S(tc, 0.27, binM, 0, 0.85, 0, 1, 0.42, 1, 16);
  K.Bs(tc, 0.2, 0.07, 0.04, blackM, 0, 0.86, 0.22);
  const paper = K.S(tc, 0.045, M('#f3f0e6', { r: 1 }), 0, 1.5, 0.6, 1, 0.9, 1.1, 8); paper.visible = false; paper.userData.keep = true;
  done(tc);
  R.add('pk_trash', 'trash-can', tc, { throw: A.once('Throw away the trash', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    paper.visible = true; paper.position.set(0, 1.45, 0.9);
    tw(eng, paper.position, { y: 0.95, z: 0.18 }, 600, opts, () => tw(eng, paper.position, { y: 0.5, z: 0 }, 250, opts, () => { paper.visible = false; }));
  }, { s: 'whoosh' }) }, { say: 'the trash can' });
  const rc = K.G(r, 5.25, 0, -1.45);
  K.RB(rc, 0.5, 0.85, 0.45, 0.04, pl('#2f6fb0'), 0, 0, 0); K.RB(rc, 0.52, 0.06, 0.47, 0.02, pl('#255d94'), 0, 0.85, 0); K.C(rc, 0.07, 0.07, 0.01, blackM, 0, 0.91, 0, 14);
  mesh(rc, new THREE.PlaneGeometry(0.3, 0.3), K.m('#ffffff', { map: ctex('recycle', 96, 96, (g, w, h) => {
    rect(g, 0, 0, w, h, '#2f6fb0'); g.strokeStyle = '#ffffff'; g.fillStyle = '#ffffff'; g.lineWidth = 7; g.lineCap = 'round';
    for (let i = 0; i < 3; i++) { const a = i * PI * 2 / 3 - PI / 2; g.beginPath(); g.arc(48, 52, 26, a + 0.35, a + 1.75); g.stroke(); const e = a + 1.95, x = 48 + Math.cos(e) * 26, y = 52 + Math.sin(e) * 26, t = e + PI / 2; g.beginPath(); g.moveTo(x + Math.cos(t) * 9, y + Math.sin(t) * 9); g.lineTo(x + Math.cos(e) * 9, y + Math.sin(e) * 9); g.lineTo(x - Math.cos(e) * 9, y - Math.sin(e) * 9); g.closePath(); g.fill(); }
  }), r: 0.5 }), 0, 0.5, 0.227);
  const can = K.C(rc, 0.03, 0.03, 0.1, M('#c9ced3', { mt: 0.8, r: 0.3 }), 0, 0, 0, 10); can.visible = false; can.userData.keep = true;
  done(rc);
  R.add('pk_recycling', 'recycling-bin', rc, { recycle: A.once('Recycle a can', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    can.visible = true; can.position.set(0, 1.5, 0.8);
    tw(eng, can.position, { y: 0.95, z: 0 }, 650, opts, () => { sound.one('drawer'); can.visible = false; });
  }, { s: 'whoosh' }) }, { say: 'the recycling bin' });
  const mp = K.G(r, 3.5, 0, 1.25);
  K.C(mp, 0.035, 0.04, 2.5, poleM, 0, 0, 0, 8);
  K.Bs(mp, 0.54, 0.54, 0.02, M('#9aa0a6', { mt: 0.5 }), 0, 1.93, 0);
  mesh(mp, new THREE.PlaneGeometry(0.5, 0.5), K.m('#ffffff', { map: ctex('meet', 96, 96, (g, w, h) => {
    rect(g, 0, 0, w, h, '#1f8a4c'); g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.strokeRect(4, 4, w - 8, h - 8);
    circ(g, 48, 48, 7, '#ffffff'); g.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) { g.save(); g.translate(48, 48); g.rotate(i * PI / 2); rect(g, -3, -36, 6, 14, '#ffffff'); g.beginPath(); g.moveTo(-9, -22); g.lineTo(9, -22); g.lineTo(0, -13); g.closePath(); g.fill(); g.restore(); }
  }), r: 0.5 }), 0, 2.2, 0.012);
  done(mp);
  R.add('pk_meeting', 'meeting-point', mp, {}, { say: 'the meeting point' });

  // ---------- ice cream cart, with popsicles, cotton candy and a big umbrella
  const cart = K.G(r, 2.75, 0, 2.95, -0.91);
  const cartM = tm('cart', 192, 128, (g, w, h) => {
    rect(g, 0, 0, w, h, '#fbf6ee'); for (let i = 0; i < 12; i++) rect(g, i * 16, h - 26, 8, 26, '#f08bb0');
    [[40, '#f7b6c8'], [96, '#a9d8f2'], [152, '#f9e08b']].forEach(([x, c]) => { g.fillStyle = '#d9a35c'; g.beginPath(); g.moveTo(x - 14, 52); g.lineTo(x + 14, 52); g.lineTo(x, 94); g.closePath(); g.fill(); circ(g, x, 44, 16, c); circ(g, x - 7, 33, 8, c); });
  }, { r: 0.5 });
  K.RB(cart, 1.15, 0.72, 0.62, 0.05, cartM, 0, 0.3, 0);
  K.RB(cart, 1.17, 0.05, 0.64, 0.02, whiteM, 0, 1.02, 0);
  for (const x of [-0.28, 0.28]) K.C(cart, 0.17, 0.17, 0.03, steelM, x, 1.07, 0.04, 18);
  for (const z of [-0.34, 0.34]) { rod(cart, 0.22, 0.05, tyreM, -0.35, 0.22, z, 'z', 16); rod(cart, 0.07, 0.06, steelM, -0.35, 0.22, z, 'z', 10); K.Bs(cart, 0.04, 0.3, 0.04, steelM, 0.48, 0, z * 0.75); }
  rod(cart, 0.018, 0.62, steelM, 0.8, 0.96, 0, 'z');
  for (const z of [-0.28, 0.28]) link(cart, V3(0.57, 0.9, z), V3(0.8, 0.96, z), 0.015, steelM);
  const popG = K.G(cart, 0.15, 1.09, 0.2);
  K.RB(popG, 0.34, 0.06, 0.08, 0.01, whiteM, 0, 0, 0);
  ['#e94f37', '#f6c544', '#3fa7d6', '#8bd17c', '#f08bb0'].forEach((c, i) => { const x = -0.13 + i * 0.065; K.Bs(popG, 0.009, 0.07, 0.004, M('#e2c48f'), x, 0.04, 0); K.RB(popG, 0.05, 0.11, 0.022, 0.01, M(c, { r: 0.35 }), x, 0.1, 0); });
  done(popG);
  R.add('pk_popsicle', 'popsicle', popG, { buy: A.once('Buy a popsicle', (o, eng) => bob(eng, popG, 0.06, 1, 200), { s: 'coin' }) }, { say: 'the popsicles' });
  const cotG = K.G(cart, -0.38, 1.09, 0.2);
  K.C(cotG, 0.05, 0.06, 0.1, whiteM, 0, 0, 0, 12);
  [['#f7a8c4', -0.03], ['#9fd5f5', 0.04]].forEach(([c, x], i) => { K.C(cotG, 0.006, 0.006, 0.3, M('#f4f1ea'), x, 0.05, 0, 6); const m2 = M(c, { r: 1 }); K.S(cotG, 0.075, m2, x, 0.4 + i * 0.02, 0, 1, 1.1, 1, 12); K.S(cotG, 0.05, m2, x + 0.04, 0.45 + i * 0.02, 0.02, 1, 1, 1, 10); K.S(cotG, 0.05, m2, x - 0.035, 0.46 + i * 0.02, -0.02, 1, 1, 1, 10); });
  done(cotG);
  R.add('pk_cotton', 'cotton-candy', cotG, { taste: A.once('Taste the cotton candy', (o, eng) => bob(eng, cotG, 0.05, 1, 200), { s: 'pop' }) }, { say: 'the cotton candy' });
  const umbG = K.G(cart, -0.05, 1.07, -0.18);
  K.C(umbG, 0.015, 0.015, 1.45, steelM, 0, 0, 0, 8);
  const canopy = K.G(umbG, 0, 1.12, 0);
  K.C(canopy, 0.02, 0.85, 0.3, K.m('#ffffff', { map: K.tex.stripes('#e94f64', '#ffffff', [4, 1]), side: true, r: 0.7 }), 0, 0, 0, 16, true);
  K.S(canopy, 0.03, whiteM, 0, 0.32, 0, 1, 1, 1, 8);
  nest(canopy);
  done(umbG);
  R.add('pk_umbrella', 'umbrella', umbG, { close: A.power((v, ob, eng, opts) => tw(eng, canopy.scale, v ? { x: 0.12, y: 1.6, z: 0.12 } : { x: 1, y: 1, z: 1 }, 550, opts), { labels: ['Close the umbrella', 'Open the umbrella'], s: 'whoosh' }) }, { say: 'the umbrella' });
  done(cart);
  const cartFront = V3(2.75 + Math.sin(-0.91) * 1.5, 0, 2.95 + Math.cos(-0.91) * 1.5);
  R.add('pk_cart', 'ice-cream-cart', cart, { line: A.once('Line up at the ice cream cart', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    eng.walkTo(cartFront.x, cartFront.z, 1400); eng.lookAtPoint(V3(2.75, 1.0, 2.95), 1400, undefined, V3(cartFront.x, 1.6, cartFront.z));
  }, { s: 'step' }) }, { say: 'the ice cream cart' });

  // ---------- things with wheels: tricycle, bikes and the bike rack, helmet, knee pads, scooter, skateboard, roller skates
  const tri = K.G(r, -1.7, 0, 2.2, 0.6);
  const triM = pl('#d83a3a');
  rod(tri, 0.2, 0.05, tyreM, 0.42, 0.2, 0, 'z', 16); rod(tri, 0.06, 0.07, steelM, 0.42, 0.2, 0, 'z', 10);
  for (const s of [-1, 1]) { rod(tri, 0.13, 0.04, tyreM, -0.25, 0.13, s * 0.25, 'z', 14); rod(tri, 0.045, 0.05, steelM, -0.25, 0.13, s * 0.25, 'z', 8); }
  rod(tri, 0.012, 0.5, steelM, -0.25, 0.13, 0, 'z');
  link(tri, V3(-0.25, 0.15, 0), V3(0.3, 0.44, 0), 0.025, triM); link(tri, V3(0.42, 0.2, 0), V3(0.33, 0.6, 0), 0.02, triM);
  K.C(tri, 0.015, 0.015, 0.2, triM, -0.05, 0.2, 0, 6); K.RB(tri, 0.2, 0.05, 0.16, 0.02, blackM, -0.06, 0.38, 0);
  rod(tri, 0.012, 0.38, steelM, 0.32, 0.62, 0, 'z');
  for (const s of [-1, 1]) { rod(tri, 0.018, 0.08, M('#f4f1ea'), 0.32, 0.62, s * 0.2, 'z'); K.C(tri, 0.003, 0.02, 0.09, M(s > 0 ? '#f6c544' : '#3fa7d6'), 0.32, 0.53, s * 0.25, 4); }
  for (const s of [-1, 1]) K.Bs(tri, 0.06, 0.015, 0.04, blackM, 0.42 + s * 0.06, 0.2 - s * 0.05, s * 0.07);
  done(tri);
  const triHome = tri.position.clone();
  R.add('pk_tricycle', 'tricycle', tri, { ride: A.once('Ride the tricycle', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    const d = V3(Math.cos(0.6), 0, -Math.sin(0.6));
    tw(eng, tri.position, { x: triHome.x + d.x * 1.1, z: triHome.z + d.z * 1.1 }, 1100, opts, () => tw(eng, tri.position, { x: triHome.x, z: triHome.z }, 1100, opts));
  }, { s: 'squeak' }) }, { say: 'the tricycle' });
  const bikeMesh = (p, s, col, x, z, ry) => {
    const g = K.G(p, x, 0, z, ry), fm = pl(col), v = (a, b, c = 0) => V3(a * s, b * s, c * s);
    for (const wx of [-0.5, 0.5]) { K.T(g, 0.31 * s, 0.022 * s, tyreM, wx * s, 0.33 * s, 0); rod(g, 0.03 * s, 0.07 * s, steelM, wx * s, 0.33 * s, 0, 'z', 8); for (let k = 0; k < 4; k++) rod(g, 0.003, 0.6 * s, steelM, wx * s, 0.33 * s, 0, 'x', 4).rotation.z = PI / 2 + k * PI / 4; }
    const BB = v(-0.05, 0.3), ST = v(-0.2, 0.82), HT = v(0.36, 0.8), HB = v(0.4, 0.66), RW = v(-0.5, 0.33), FW = v(0.5, 0.33);
    for (const [a, b] of [[RW, BB], [BB, ST], [ST, RW], [ST, HT], [BB, HB], [HT, HB], [HB, FW]]) link(g, a, b, 0.018 * s, fm);
    link(g, HT, v(0.33, 0.93), 0.016 * s, steelM); rod(g, 0.013 * s, 0.5 * s, steelM, 0.33 * s, 0.93 * s, 0, 'z');
    K.RB(g, 0.22 * s, 0.04 * s, 0.1 * s, 0.02 * s, blackM, -0.22 * s, 0.84 * s, 0);
    K.T(g, 0.08 * s, 0.01 * s, steelM, -0.05 * s, 0.3 * s, 0.03 * s);
    for (const sz of [-1, 1]) K.Bs(g, 0.08 * s, 0.015 * s, 0.05 * s, blackM, -0.05 * s, 0.22 * s, sz * 0.09 * s);
    return g;
  };
  const bikes = K.G(r);
  bikeMesh(bikes, 1.0, '#2f6fb0', -3.22, 6.55, PI / 2);
  const kid = bikeMesh(bikes, 0.62, '#e94f8a', -1.95, 6.15, 0.4);
  K.C(kid, 0.022, 0.022, 0.03, M('#d6d9dc', { mt: 0.8, r: 0.3 }), 0.33 * 0.62, 0.93 * 0.62 + 0.012, 0.1, 10);
  const tw2 = K.G(kid, -0.5 * 0.62, 0, 0);
  for (const sz of [-1, 1]) { rod(tw2, 0.08, 0.025, tyreM, -0.05, 0.08, sz * 0.17, 'z', 12); rod(tw2, 0.03, 0.03, steelM, -0.05, 0.08, sz * 0.17, 'z', 8); link(tw2, V3(0, 0.205, 0), V3(-0.05, 0.08, sz * 0.17), 0.009, steelM); }
  done(tw2);
  R.add('pk_wheels', 'training-wheels', tw2, {}, { say: 'the training wheels' });
  nest(kid);
  done(bikes);
  R.add('pk_bike', 'bike', bikes, { ring: A.once('Ring the bike bell', (o, eng) => wiggle(eng, kid, 'x', 0.02, 2, 80), { s: 'ring' }) }, { say: 'the bikes', focus: kid, whole: kid });
  const rack = K.G(r, -2.8, 0, 6.55);
  for (let k = 0; k < 4; k++) { const x = -0.9 + k * 0.6; K.T(rack, 0.3, 0.025, steelM, x, 0.62, 0, PI, 0, PI / 2); for (const z of [-0.3, 0.3]) K.C(rack, 0.025, 0.025, 0.62, steelM, x, 0, z, 8); }
  done(rack);
  R.add('pk_bikerack', 'bike-rack', rack, {}, { say: 'the bike rack' });
  const hm = K.G(r, -1.5, 0, 5.6, 0.5);
  const hmM = pl('#2f9bd6');
  K.S(hm, 0.14, hmM, 0, 0.02, 0, 1, 0.8, 1.2, 16);
  for (const x of [-0.05, 0, 0.05]) K.S(hm, 0.13, blackM, x, 0.025, 0, 0.08, 0.8, 1.15, 8);
  K.Bs(hm, 0.16, 0.012, 0.05, hmM, 0, 0.06, 0.17);
  for (const s of [-1, 1]) link(hm, V3(s * 0.12, 0.05, 0.02), V3(s * 0.05, 0.012, 0.16), 0.006, blackM, 4);
  done(hm);
  R.add('pk_helmet', 'helmet', hm, {}, { say: 'the helmet' });
  const kp = K.G(r, -2.05, 0, 5.85, -0.4);
  for (const s of [-1, 1]) { K.RB(kp, 0.11, 0.03, 0.15, 0.012, blackM, s * 0.08, 0, 0); K.S(kp, 0.05, M('#9aa0a6', { r: 0.4 }), s * 0.08, 0.03, 0.01, 1, 0.45, 1.2, 10); for (const z of [-0.05, 0.05]) K.Bs(kp, 0.13, 0.008, 0.015, M('#f6c544'), s * 0.08, 0.03, z); }
  done(kp);
  R.add('pk_kneepads', 'knee-pads', kp, {}, { say: 'the knee pads' });
  const sk = K.G(r, 3.35, 0.475, 6.8, 0.25);
  for (const s of [-1, 1]) {
    const k = K.G(sk, s * 0.08, 0, 0);
    K.Bs(k, 0.08, 0.02, 0.24, M('#cfd3d6', { mt: 0.6 }), 0, 0.05, 0);
    for (const x of [-0.045, 0.045]) for (const z of [-0.085, 0.085]) rod(k, 0.03, 0.025, pl('#f6c544'), x, 0.03, z, 'x', 10);
    K.RB(k, 0.1, 0.12, 0.24, 0.04, pl('#f7f4ee'), 0, 0.07, 0); K.RB(k, 0.1, 0.13, 0.12, 0.04, pl('#f7f4ee'), 0, 0.17, -0.05);
    K.C(k, 0.02, 0.022, 0.03, pl('#e94f8a'), 0, 0.03, 0.13, 8);
    for (let i = 0; i < 4; i++) K.Bs(k, 0.102, 0.006, 0.012, pl('#e94f8a'), 0, 0.12 + i * 0.03, 0.03 - i * 0.03);
  }
  done(sk);
  R.add('pk_skates', 'roller-skates', sk, {}, { say: 'the roller skates' });
  const sc = K.G(r, 2.35, 0, 5.55, 0.3);
  const scM = pl('#7ac143');
  K.RB(sc, 0.52, 0.035, 0.12, 0.012, scM, 0, 0.07, 0); K.Bs(sc, 0.48, 0.006, 0.1, blackM, 0, 0.106, 0);
  for (const x of [-0.27, 0.27]) { rod(sc, 0.06, 0.025, M('#f4f1ea', { r: 0.4 }), x, 0.06, 0, 'z', 12); }
  link(sc, V3(0.27, 0.08, 0), V3(0.22, 0.82, 0), 0.016, steelM); rod(sc, 0.014, 0.38, steelM, 0.22, 0.82, 0, 'z');
  for (const s of [-1, 1]) rod(sc, 0.02, 0.08, blackM, 0.22, 0.82, s * 0.16, 'z');
  link(sc, V3(-0.1, 0.07, 0.05), V3(-0.14, 0.0, 0.14), 0.006, steelM, 4);
  done(sc);
  R.add('pk_scooter', 'scooter', sc, {}, { say: 'the scooter' });
  const sb = K.G(r, 3.15, 0, 5.95, -0.25);
  K.RB(sb, 0.62, 0.018, 0.2, 0.008, K.m('#ffffff', { map: ctex('board', 128, 48, (g, w, h) => { rect(g, 0, 0, w, h, '#2b2d31'); g.fillStyle = '#f6c544'; g.beginPath(); g.moveTo(20, 40); g.lineTo(56, 8); g.lineTo(76, 8); g.lineTo(40, 40); g.closePath(); g.fill(); g.fillStyle = '#e94f37'; g.beginPath(); g.moveTo(56, 40); g.lineTo(92, 8); g.lineTo(108, 8); g.lineTo(72, 40); g.closePath(); g.fill(); }), r: 0.6 }), 0, 0.075, 0);
  for (const s of [-1, 1]) { const tl2 = K.RB(sb, 0.14, 0.018, 0.2, 0.008, pl('#2b2d31'), s * 0.37, 0.09, 0); tl2.rotation.z = s * 0.28; }
  for (const x of [-0.22, 0.22]) { K.Bs(sb, 0.04, 0.03, 0.14, steelM, x, 0.045, 0); for (const z of [-0.075, 0.075]) rod(sb, 0.028, 0.03, M('#f4f1ea', { r: 0.4 }), x, 0.03, z, 'z', 10); }
  done(sb);
  R.add('pk_skateboard', 'skateboard', sb, { roll: A.once('Roll the skateboard', (o, eng, opts) => { if (quiet(eng, opts)) return; const h = sb.position.clone(); tw(eng, sb.position, { x: h.x + 0.9 }, 700, opts, () => tw(eng, sb.position, { x: h.x }, 900, opts)); }, { s: 'whoosh' }) }, { say: 'the skateboard' });
  const frG = K.G(r, 5.0, 0.0, 6.3);
  const frisbee = K.G(frG);
  K.C(frisbee, 0.13, 0.12, 0.025, pl('#f2c230'), 0, 0, 0, 24); K.T(frisbee, 0.125, 0.008, pl('#e0a81e'), 0, 0.022, 0, PI * 2, PI / 2, 0);
  nest(frisbee);
  let frT = -1;
  R.add('pk_frisbee', 'frisbee', frG, { throw: A.once('Throw and catch the frisbee', (o, eng, opts) => { if (!quiet(eng, opts)) frT = 0; }, { s: 'whoosh', reset: () => { frT = -1; frisbee.position.set(0, 0, 0); } }) }, { say: 'the frisbee' });
  R.tick(dt => {
    if (frT < 0) return;
    frT += dt / 2.6; const k = Math.min(1, frT), a = Math.sin(PI * k);
    frisbee.position.set(-a * 4.2, a * 1.6, -a * 2.4 + Math.sin(PI * 2 * k) * 0.6); frisbee.rotation.y += dt * 18;
    if (frT >= 1) { frT = -1; frisbee.position.set(0, 0, 0); }
  });
  const stroller = K.G(r, 3.5, 0, -2.0, -1.05);
  const strM = pl('#2f5d8a');
  for (const x of [-0.25, 0.25]) for (const z of [-0.22, 0.22]) { rod(stroller, 0.09, 0.035, tyreM, x, 0.09, z, 'z', 12); }
  for (const z of [-0.22, 0.22]) { link(stroller, V3(-0.25, 0.09, z), V3(0.05, 0.42, z), 0.012, steelM); link(stroller, V3(0.25, 0.09, z), V3(-0.05, 0.42, z), 0.012, steelM); link(stroller, V3(-0.05, 0.42, z), V3(-0.42, 1.0, z), 0.013, steelM); }
  rod(stroller, 0.016, 0.5, M('#2b2d31', { r: 0.8 }), -0.42, 1.0, 0, 'z');
  K.RB(stroller, 0.5, 0.2, 0.4, 0.05, strM, 0.02, 0.42, 0);
  K.RB(stroller, 0.12, 0.34, 0.4, 0.04, strM, -0.2, 0.55, 0).rotation.z = 0.35;
  mesh(stroller, new THREE.SphereGeometry(0.3, 14, 8, 0, PI, 0, PI / 2), K.m('#3a6f9e', { r: 0.8, side: true }), -0.1, 0.6, 0).rotation.set(0, -PI / 2, 0.25);
  done(stroller);
  const strHome = stroller.position.clone();
  R.add('pk_stroller', 'stroller', stroller, { push: A.once('Push the stroller', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    const ry = stroller.rotation.y, d = V3(Math.cos(ry), 0, -Math.sin(ry));
    tw(eng, stroller.position, { x: strHome.x + d.x * 0.8, z: strHome.z + d.z * 0.8 }, 900, opts, () => tw(eng, stroller.position, { x: strHome.x, z: strHome.z }, 900, opts));
  }, { s: 'squeak' }) }, { say: 'the stroller' });

  // ---------- pigeons on the plaza
  const pigeons = K.G(r), birds = [];
  const pgGrey = M('#8d929a', { r: 0.8 }), pgDark = M('#5b6068', { r: 0.8 }), pgNeck = M('#5f7d6e', { mt: 0.3, r: 0.4 });
  for (const [x, z, ry] of [[0.9, 2.3, 0.4], [1.4, 2.0, 2.2], [0.4, 2.55, -1.0], [1.75, 2.6, 3.6]]) {
    const g = K.G(pigeons, x, 0.016, z, ry);
    K.S(g, 0.07, pgGrey, 0, 0.12, 0, 1.45, 0.9, 0.9, 10); K.S(g, 0.045, pgNeck, 0.08, 0.17, 0, 1, 1.1, 0.95, 8); K.S(g, 0.035, pgDark, 0.11, 0.22, 0, 1, 1, 0.9, 8);
    K.C(g, 0.003, 0.009, 0.025, M('#c7a58a'), 0, 0, 0, 6).rotation.z = -PI / 2; g.children[g.children.length - 1].position.set(0.155, 0.215, 0);
    const tl3 = K.Bs(g, 0.09, 0.015, 0.06, pgDark, -0.13, 0.1, 0); tl3.rotation.z = 0.3;
    for (const s of [-1, 1]) { K.Bs(g, 0.06, 0.008, 0.004, pgDark, -0.01, 0.12, s * 0.063); K.C(g, 0.005, 0.005, 0.075, M('#d47a7a'), 0.01, 0, s * 0.022, 4); K.S(g, 0.008, M('#e8862a'), 0.125, 0.23, s * 0.022, 1, 1, 1, 6); }
    nest(g); birds.push({ g, home: g.position.clone(), ph: x * 3.1 });
  }
  const crumbs = K.G(pigeons, 1.05, 0.02, 2.95);
  for (let i = 0; i < 10; i++) K.Bs(crumbs, 0.012, 0.008, 0.012, M('#e3c690'), (K.rnd() - 0.5) * 0.3, 0, (K.rnd() - 0.5) * 0.3);
  done(crumbs); crumbs.userData.keep = true; crumbs.visible = false;
  let feedT = 0;
  R.add('pk_pigeon', 'pigeon', pigeons, { feed: A.once('Feed the pigeons', (o, eng, opts) => {
    crumbs.visible = true; feedT = 6;
    birds.forEach((b, i) => { const a = i * PI / 2 + 0.4, to = V3(1.05 + Math.cos(a) * 0.22, 0.016, 2.95 + Math.sin(a) * 0.22); tw(eng, b.g.position, { x: to.x, z: to.z }, 700, opts); tw(eng, b.g.rotation, { y: Math.atan2(-(2.95 - to.z), 1.05 - to.x) }, 300, opts); });
  }, { s: 'pop', reset: () => { crumbs.visible = false; feedT = 0; birds.forEach(b => b.g.position.copy(b.home)); } }) }, { say: 'the pigeons', whole: birds[0].g });
  R.tick((dt, t) => { feedT = Math.max(0, feedT - dt); for (const b of birds) { const rate = feedT > 0 ? 7 : 2.2; b.g.rotation.z = -Math.max(0, Math.sin(t * rate + b.ph)) * (feedT > 0 ? 0.55 : 0.35); } });

  // ---------- trees (a marmoset on a branch, a squirrel on a trunk), bushes, a hula hoop and a jump rope on the lawn
  const treeAt = (p, x, z, s = 1) => { const g = K.G(p, x, 0, z); K.C(g, 0.17 * s, 0.27 * s, 2.6 * s, barkM, 0, 0, 0, 10); for (let i = 0; i < 7; i++) { const a = i * 0.9; K.S(g, (1.0 + (i % 3) * 0.25) * s, leafM[i % 3], Math.cos(a) * 0.85 * s, (2.9 + (i % 3) * 0.45) * s, Math.sin(a) * 0.85 * s, 1, 0.9, 1, 12); } return g; };
  const trees = K.G(r);
  const tree0 = treeAt(trees, 1.0, -6.4, 1.05);
  link(tree0, V3(0.1, 1.55, 0), V3(1.55, 1.95, 0.05), 0.07, barkM, 8);
  nest(tree0);
  for (const [x, z, s] of [[-2.0, -9.2, 1.1], [3.0, -9.5, 0.95], [8.6, 6.7, 1.05], [10.6, 5.0, 0.9]]) treeAt(trees, x, z, s);
  done(trees);
  R.add('pk_tree', 'tree', trees, {}, { say: 'the trees', focus: tree0, whole: tree0 });
  const mk = K.G(r, 2.15, 1.96, -6.36, -0.2);
  const mkM = M('#7d7368', { r: 0.95 }), mkD = M('#3b3530', { r: 0.95 });
  K.S(mk, 0.08, mkM, 0, 0.08, 0, 1.1, 1, 0.9, 10); K.S(mk, 0.055, mkM, 0.07, 0.17, 0, 1, 1, 1, 10); K.S(mk, 0.035, M('#d9c2a6', { r: 0.9 }), 0.11, 0.165, 0, 0.6, 0.9, 0.9, 8);
  for (const s of [-1, 1]) { K.S(mk, 0.03, whiteM, 0.06, 0.2, s * 0.06, 0.6, 1, 0.5, 8); K.S(mk, 0.008, blackM, 0.12, 0.18, s * 0.018, 1, 1, 1, 6); link(mk, V3(0.04, 0.05, s * 0.05), V3(0.06, -0.06, s * 0.06), 0.018, mkM); }
  for (let i = 0; i < 9; i++) K.S(mk, 0.022 - i * 0.0012, i % 2 ? mkD : mkM, -0.07 - i * 0.012, 0.02 - i * 0.035, 0, 1, 1, 1, 6);
  done(mk);
  R.add('pk_monkey', 'monkey', mk, { watch: A.once('Watch the monkey', (o, eng, opts) => { if (quiet(eng, opts)) return; const h = mk.position.clone(); tw(eng, mk.position, { x: h.x - 0.6, y: h.y - 0.17 }, 500, opts, () => tw(eng, mk.position, { x: h.x, y: h.y }, 700, opts)); wiggle(eng, mk, 'y', 0.5, 4, 140); }, { s: 'squeak' }) }, { say: 'the monkey' });
  const sq2 = K.G(r, 8.35, 1.25, 6.7);
  const sqM = M('#9c5a2c', { r: 0.95 });
  K.S(sq2, 0.06, sqM, 0, 0, 0, 0.8, 1.5, 0.8, 10); K.S(sq2, 0.045, sqM, -0.01, 0.12, 0, 1, 1, 1, 10);
  for (const s of [-1, 1]) K.C(sq2, 0.001, 0.015, 0.03, sqM, -0.01, 0.15, s * 0.025, 4);
  K.S(sq2, 0.07, M('#b06a36', { r: 1 }), -0.06, -0.08, 0, 0.7, 1.6, 0.8, 10);
  done(sq2);
  R.add('pk_squirrel', 'squirrel', sq2, { watch: A.once('Watch the squirrel', (o, eng) => bob(eng, sq2, 0.35, 2, 260), { s: 'squeak' }) }, { say: 'the squirrel' });
  const bushG = K.G(r);
  for (const [x, z, s] of [[-0.9, -7.3, 1], [-0.1, -7.75, 1.15], [0.65, -7.45, 0.9]]) { K.S(bushG, 0.55 * s, leafM[1], x, 0.42 * s, z, 1.2, 0.85, 1, 12); for (let i = 0; i < 7; i++) { const a = i * 0.9; K.S(bushG, 0.05, M('#f08bb0', { r: 0.8 }), x + Math.cos(a) * 0.5 * s, (0.45 + (i % 3) * 0.12) * s, z + Math.sin(a) * 0.42 * s, 1, 1, 1, 6); } }
  done(bushG);
  R.add('pk_bush', 'bush', bushG, {}, { say: 'the bushes' });
  const hoopG = K.G(r, -1.4, 0, -4.6);
  const hoop = K.G(hoopG);
  K.T(hoop, 0.42, 0.018, K.m('#ffffff', { map: K.tex.stripes('#e84a8a', '#8a4ae8', [8, 1]), r: 0.4 }), 0, 0.02, 0, PI * 2, PI / 2, 0);
  nest(hoop);
  let hoopT = 0;
  R.add('pk_hoop', 'hula-hoop', hoopG, { spin: A.once('Spin the hula hoop', (o, eng, opts) => { if (!quiet(eng, opts)) hoopT = 2.6; }, { s: 'whoosh', reset: () => { hoopT = 0; hoop.position.set(0, 0, 0); hoop.rotation.set(0, 0, 0); } }) }, { say: 'the hula hoop' });
  R.tick((dt, t) => { if (hoopT <= 0) return; hoopT -= dt; if (hoopT <= 0) { hoop.position.set(0, 0, 0); hoop.rotation.set(0, 0, 0); return; } hoop.position.set(Math.cos(t * 12) * 0.08, 0.85, Math.sin(t * 12) * 0.08); hoop.rotation.set(0.22 * Math.sin(t * 12), t * 12, 0.22 * Math.cos(t * 12)); });
  const rp = K.G(r, -0.2, 0, -4.9);
  for (const s of [-1, 1]) rod(rp, 0.026, 0.15, pl('#f2c230'), -0.56, 0.026, s * 0.07, 'x', 10);
  const ropeCurve = new THREE.CatmullRomCurve3([V3(-0.48, 0.016, -0.07), V3(-0.22, 0.016, -0.34), V3(0.22, 0.016, -0.38), V3(0.5, 0.016, -0.06), V3(0.32, 0.016, 0.3), V3(-0.12, 0.016, 0.36), V3(-0.48, 0.016, 0.07)]);
  mesh(rp, new THREE.TubeGeometry(ropeCurve, 40, 0.016, 6, false), M('#e94f37', { r: 0.8 }));
  done(rp);
  R.add('pk_rope', 'jump-rope', rp, { jump: A.once('Jump rope', (o, eng) => bob(eng, rp, 0.1, 3, 150), { s: 'swing' }) }, { say: 'the jump rope', front: V3(0.2, 1.2, 0.6) });

  // ---------- the lake: water, shore, lily pads and reeds, an island with a gazebo, a bridge to it
  const lakeTex = ctex('lake', 128, 128, waterDraw('#4f9fb8', '#3b8098'), [5, 5]);
  const lakeG = K.G(r);
  disc(lakeG, 1, K.m('#ffffff', { map: lakeTex, r: 0.1, mt: 0.15 }), 7.2, 0.03, -6.4, 64).scale.set(3.6, 1, 3.3);
  const shoreGeo = new THREE.RingGeometry(0.985, 1.08, 64, 1); shoreGeo.rotateX(-PI / 2);
  const shore = mesh(lakeG, shoreGeo, K.m('#ffffff', { map: K.tex.noise('#b9a47e', [8, 1], 0.1), r: 0.95 }), 7.2, 0.033, -6.4); shore.scale.set(3.6, 1, 3.3); shore.castShadow = false;
  const rockM = M('#8f8a80', { r: 0.9 });
  for (let i = 0; i < 34; i++) { const a = i / 34 * PI * 2 + K.rnd() * 0.1, k = 1.06 + K.rnd() * 0.04, sx = 7.2 + Math.cos(a) * 3.6 * k, sz = -6.4 + Math.sin(a) * 3.3 * k; if (Math.hypot(sx - 4.0, sz + 4.55) < 0.75 || Math.hypot(sx - 10.25, sz + 4.65) < 0.65) continue; K.S(lakeG, 0.12 + K.rnd() * 0.1, rockM, sx, 0.03, sz, 1.3, 0.55, 1, 8); }
  const padM = M('#4f8f3a', { r: 0.7 });
  for (const [x, z, f] of [[5.2, -8.4, 1], [5.55, -8.85, 0], [9.6, -7.8, 1], [10.0, -7.2, 0], [8.4, -9.3, 0], [4.7, -7.6, 0]]) { disc(lakeG, 0.16, padM, x, 0.036, z, 12); if (f) { K.S(lakeG, 0.04, M('#f7b6c8', { r: 0.7 }), x + 0.03, 0.06, z, 1, 0.6, 1, 8); K.S(lakeG, 0.015, M('#f9ca24'), x + 0.03, 0.08, z, 1, 1, 1, 6); } }
  for (let i = 0; i < 16; i++) { const a = 3.4 + i * 0.06, k = 1.0 + (i % 3) * 0.03, x = 7.2 + Math.cos(a) * 3.6 * k, z = -6.4 + Math.sin(a) * 3.3 * k, hh = 0.8 + (i % 4) * 0.15; K.C(lakeG, 0.008, 0.01, hh, M('#6f8f3a'), x, 0.03, z, 4); if (i % 2) K.C(lakeG, 0.025, 0.025, 0.14, M('#6b4a2f', { r: 1 }), x, 0.03 + hh - 0.2, z, 6); }
  done(lakeG);
  R.add('pk_lake', 'lake', lakeG, {}, { say: 'the lake', labelAt: V3(6.2, 0.25, -4.4) });
  const island = K.G(r);
  disc(island, 1.25, K.m('#ffffff', { map: K.tex.noise('#5f9a3c', [3, 3], 0.08), r: 1 }), 6.2, 0.05, -7.6, 32);
  for (let i = 0; i < 16; i++) { const a = i / 16 * PI * 2; K.S(island, 0.12 + (i % 3) * 0.03, rockM, 6.2 + Math.cos(a) * 1.25, 0.04, -7.6 + Math.sin(a) * 1.25, 1.3, 0.6, 1, 8); }
  done(island); walkable(island);
  const gz = K.G(r, 6.2, 0, -7.6);
  K.C(gz, 1.0, 1.05, 0.15, plankM, 0, 0.05, 0, 6);
  for (let k = 0; k < 6; k++) { const a = k * PI / 3 + PI / 6; K.C(gz, 0.045, 0.05, 2.0, whiteM, Math.cos(a) * 0.9, 0.2, Math.sin(a) * 0.9, 8); }
  for (let k = 0; k < 6; k++) { if (k === 1) continue; const a = k * PI / 3 + PI / 6, b = a + PI / 3; for (const y of [0.55, 0.85]) link(gz, V3(Math.cos(a) * 0.9, y, Math.sin(a) * 0.9), V3(Math.cos(b) * 0.9, y, Math.sin(b) * 0.9), 0.025, whiteM); }
  K.C(gz, 0.05, 1.25, 0.75, pl('#3f6f8f'), 0, 2.2, 0, 6); K.C(gz, 1.18, 1.18, 0.06, whiteM, 0, 2.15, 0, 6); K.S(gz, 0.06, goldM, 0, 3.0, 0, 1, 1, 1, 10);
  done(gz);
  R.add('pk_gazebo', 'gazebo', gz, {}, { say: 'the gazebo' });
  const brG = K.G(r, 3.9, 0, -4.4, 0.948), BL = 2.75, BN = 13;
  const deckY = t => 0.1 + 0.45 * Math.sin(PI * t);
  for (let i = 0; i < BN; i++) { const t = (i + 0.5) / BN; K.Bs(brG, BL / BN + 0.012, 0.05, 1.1, plankM, t * BL, deckY(t) - 0.025, 0).rotation.z = Math.atan(0.45 * PI / BL * Math.cos(PI * t)); }
  for (const z of [-0.52, 0.52]) {
    for (let i = 0; i < 8; i++) { const t0 = i / 8, t1 = (i + 1) / 8; link(brG, V3(t0 * BL, deckY(t0) - 0.07, z), V3(t1 * BL, deckY(t1) - 0.07, z), 0.045, woodM, 6); link(brG, V3(t0 * BL, deckY(t0) + 0.8, z), V3(t1 * BL, deckY(t1) + 0.8, z), 0.03, woodM, 6); }
    for (let i = 0; i <= 8; i++) { const t = i / 8; K.C(brG, i % 4 ? 0.014 : 0.035, i % 4 ? 0.014 : 0.035, 0.8, woodM, t * BL, deckY(t), z, 6); }
  }
  done(brG);
  R.add('pk_bridge', 'bridge', brG, { cross: A.once('Cross the bridge', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    const P = t => brG.localToWorld(V3(t * BL, 0, 0)), a = P(-0.18), m = P(0.5), b = P(1.12);
    eng.walkTo(a.x, a.z, 900); eng.lookAtPoint(V3(b.x, 1.4, b.z), 900, undefined, V3(a.x, 1.6, a.z));
    setTimeout(() => eng.tween(eng.camProxy, { x: m.x, z: m.z, y: 2.15 }, 1300, () => eng.tween(eng.camProxy, { x: b.x, z: b.z, y: 1.65 }, 1300)), 950);
  }, { s: 'step' }) }, { say: 'the bridge' });

  // ---------- animals by the lake: swans, a goose, a turtle on a rock, a family of capybaras
  const swanM = M('#fbfbf8', { r: 0.6 });
  const neckGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V3(0.12, 0.08, 0), V3(0.2, 0.2, 0), V3(0.17, 0.36, 0), V3(0.22, 0.46, 0), V3(0.27, 0.47, 0)]), 16, 0.028, 6, false);
  const swans = K.G(r), swanList = [];
  for (let i = 0; i < 2; i++) {
    const g = K.G(swans); g.scale.setScalar(0.85);
    K.S(g, 0.2, swanM, 0, 0.08, 0, 1.45, 0.62, 0.9, 14); K.S(g, 0.1, swanM, -0.22, 0.14, 0, 1.2, 0.7, 0.8, 10);
    for (const s of [-1, 1]) K.S(g, 0.15, swanM, -0.04, 0.14, s * 0.07, 1.4, 0.45, 0.55, 10);
    mesh(g, neckGeo.clone(), swanM);
    K.S(g, 0.045, swanM, 0.27, 0.475, 0, 1.3, 0.9, 0.9, 10); K.S(g, 0.014, blackM, 0.3, 0.485, 0, 1, 1, 1, 6);
    const bk2 = K.C(g, 0.006, 0.018, 0.07, M('#e8862a', { r: 0.5 }), 0, 0, 0, 8); bk2.rotation.z = -PI / 2; bk2.position.set(0.34, 0.468, 0);
    nest(g); swanList.push({ g, ph: i * PI });
  }
  done(swans);
  R.add('pk_swan', 'swan', swans, {}, { say: 'the swans' });
  R.tick((dt, t) => { for (const s of swanList) { const a = t * 0.22 + s.ph; s.g.position.set(7.9 + Math.cos(a) * 0.9, 0.03, -8.8 + Math.sin(a) * 0.5); s.g.rotation.y = Math.atan2(-Math.cos(a) * 0.5, -Math.sin(a) * 0.9); } });
  const gs = K.G(r, 3.0, 0, -5.6, 0.8);
  const gsM = M('#8a7a66', { r: 0.9 });
  K.S(gs, 0.17, gsM, 0, 0.32, 0, 1.4, 0.75, 0.85, 12); K.S(gs, 0.11, M('#d8cfc0', { r: 0.9 }), 0.12, 0.3, 0, 1, 1, 0.9, 10); K.S(gs, 0.08, M('#3b3530'), -0.22, 0.36, 0, 1.2, 0.5, 0.8, 8);
  link(gs, V3(0.16, 0.38, 0), V3(0.25, 0.64, 0), 0.03, blackM); K.S(gs, 0.05, blackM, 0.27, 0.67, 0, 1.25, 0.9, 0.85, 10); K.S(gs, 0.03, whiteM, 0.27, 0.64, 0, 1, 1.2, 1.1, 8);
  const gBill = K.C(gs, 0.008, 0.02, 0.06, blackM, 0, 0, 0, 6); gBill.rotation.z = -PI / 2; gBill.position.set(0.34, 0.66, 0);
  for (const s of [-1, 1]) { K.C(gs, 0.012, 0.012, 0.2, M('#4a4e54'), 0, 0, s * 0.05, 6); K.Bs(gs, 0.07, 0.01, 0.04, M('#4a4e54'), 0.02, 0, s * 0.05); }
  done(gs);
  R.add('pk_goose', 'goose', gs, { listen: A.once('Listen to the goose', (o, eng) => wiggle(eng, gs, 'y', 0.25, 4, 120), { s: 'honk' }) }, { say: 'the goose' });
  const rk = K.G(r, 4.1, 0.03, -6.6);
  K.S(rk, 0.42, M('#8a857b', { r: 0.95 }), 0, 0, 0, 1, 0.5, 0.8, 12); K.S(rk, 0.25, M('#7d786f', { r: 0.95 }), 0.25, 0, 0.15, 1, 0.55, 0.9, 10);
  done(rk);
  R.add('pk_rock', 'rock', rk, {}, { say: 'the rock' });
  const shellM = K.m('#ffffff', { map: ctex('shell', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#4d6b3a'); g.strokeStyle = '#2f4424'; g.lineWidth = 2; for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) { const x = i * 14 + (j % 2) * 7, y = j * 13; g.beginPath(); for (let k = 0; k < 6; k++) { const a = k * PI / 3; g.lineTo(x + Math.cos(a) * 7, y + Math.sin(a) * 7); } g.closePath(); g.stroke(); } }), r: 0.6 });
  const tt = K.G(r, 4.05, 0.25, -6.62, 0.6);
  const ttM = M('#6f8a4a', { r: 0.8 });
  K.S(tt, 0.13, shellM, 0, 0.03, 0, 1.25, 0.5, 1, 14); K.S(tt, 0.125, M('#c9b77a', { r: 0.8 }), 0, 0.0, 0, 1.25, 0.2, 1, 12);
  K.S(tt, 0.04, ttM, 0.19, 0.03, 0, 1.3, 1, 1, 8); K.S(tt, 0.008, blackM, 0.22, 0.045, 0.022, 1, 1, 1, 6);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.S(tt, 0.04, ttM, sx * 0.1, 0.0, sz * 0.1, 1.3, 0.35, 0.8, 8);
  done(tt);
  R.add('pk_turtle', 'turtle', tt, { swim: A.take(tt, V3(4.6, -0.02, -6.95), { labels: ['Watch the turtle swim', 'Watch the turtle climb back'], s: 'splash' }) }, { say: 'the turtle' });
  const cap = K.G(r);
  const cM = M('#8b6a48', { r: 1 }), cD = M('#6e5236', { r: 1 });
  for (const [x, z, ry, s] of [[6.6, -2.45, 0.4, 1], [7.45, -2.2, 2.6, 0.95], [7.0, -2.85, -0.3, 0.55]]) {
    const g = K.G(cap, x, 0, z, ry); g.scale.setScalar(s);
    K.S(g, 0.3, cM, 0, 0.36, 0, 1.45, 0.88, 0.85, 14); K.RB(g, 0.28, 0.21, 0.21, 0.08, cM, 0.42, 0.34, 0); K.RB(g, 0.11, 0.14, 0.17, 0.05, cD, 0.6, 0.33, 0);
    for (const sz of [-1, 1]) { K.S(g, 0.03, cD, 0.38, 0.56, sz * 0.07, 1, 1, 0.7, 6); K.S(g, 0.015, blackM, 0.52, 0.5, sz * 0.095, 1, 1, 1, 6); for (const sx of [-1, 1]) K.C(g, 0.045, 0.04, 0.2, cD, sx * 0.22, 0, sz * 0.12, 8); }
  }
  done(cap);
  R.add('pk_capybara', 'capybara', cap, { watch: A.once('Watch the capybaras', (o, eng) => bob(eng, cap, 0.03, 2, 220), { s: 'click' }) }, { say: 'the capybaras' });

  // ---------- pedal boat at a small dock; it needs a life jacket
  const dock = K.G(r, 10.25, 0, -4.4);
  for (let i = 0; i < 8; i++) K.Bs(dock, 0.7, 0.04, 0.18, plankM, 0, 0.14, 0.75 - i * 0.2);
  for (const x of [-0.32, 0.32]) for (const z of [0.75, 0, -0.75]) K.C(dock, 0.04, 0.04, 0.32, plankM, x, -0.14, z, 8);
  done(dock); walkable(dock);
  let vestOn = false;
  const vs = K.G(r, 10.95, 0, -3.2);
  K.C(vs, 0.035, 0.04, 1.45, woodM, 0, 0, 0, 8); rod(vs, 0.02, 0.6, woodM, 0, 1.38, 0, 'z');
  const vest = K.G(vs, 0, 1.36, 0.16);
  const vestM = pl('#f26a1b');
  K.RB(vest, 0.36, 0.44, 0.09, 0.04, vestM, 0, -0.47, 0); K.RB(vest, 0.22, 0.12, 0.1, 0.04, vestM, 0, -0.06, -0.005);
  for (const y of [-0.38, -0.2]) K.Bs(vest, 0.38, 0.03, 0.095, blackM, 0, y, 0);
  for (const y of [-0.37, -0.19]) K.Bs(vest, 0.05, 0.04, 0.02, M('#cfd3d6', { mt: 0.5 }), 0, y, 0.05);
  nest(vest);
  const vest2 = K.G(vs, 0, 1.36, -0.16); K.RB(vest2, 0.36, 0.44, 0.09, 0.04, vestM, 0, -0.47, 0); K.RB(vest2, 0.22, 0.12, 0.1, 0.04, vestM, 0, -0.06, 0.005);
  done(vs);
  R.add('pk_vest', 'life-jacket', vs, { take: A.take(vest, V3(0, 1.7, 0.9), { labels: ['Put on a life jacket', 'Take off the life jacket'], hide: true, s: 'zip', after: v => { vestOn = v; } }) }, { say: 'the life jackets' });
  const boat = K.G(r, 8.8, 0.03, -4.8, PI);
  const hullM = M('#f4f3ef', { r: 0.4 }), boatB = pl('#2f6fb0'), boatY = pl('#f2c230');
  for (const z of [-0.33, 0.33]) K.RB(boat, 1.5, 0.28, 0.32, 0.12, hullM, 0, -0.08, z);
  K.RB(boat, 1.2, 0.08, 0.95, 0.03, boatB, -0.05, 0.2, 0);
  K.RB(boat, 0.38, 0.12, 0.82, 0.04, boatY, -0.22, 0.28, 0); K.RB(boat, 0.08, 0.36, 0.82, 0.03, boatY, -0.42, 0.36, 0);
  for (const z of [-0.2, 0.2]) { K.Bs(boat, 0.06, 0.02, 0.1, blackM, 0.3, 0.32, z); }
  link(boat, V3(0.1, 0.28, 0), V3(0.18, 0.62, 0), 0.015, steelM); K.S(boat, 0.03, blackM, 0.18, 0.64, 0, 1, 1, 1, 8);
  const paddle = K.G(boat, -0.72, 0.16, 0);
  rod(paddle, 0.03, 0.5, steelM, 0, 0, 0, 'z');
  for (let k = 0; k < 4; k++) { const b = K.Bs(paddle, 0.36, 0.02, 0.34, boatB, 0, -0.01, 0); b.rotation.z = k * PI / 4; }
  nest(paddle);
  done(boat);
  let rideT = -1;
  R.add('pk_boat', 'pedal-boat', boat, { ride: A.once('Ride the pedal boat', (o, eng, opts) => { if (!quiet(eng, opts)) rideT = 0; }, { s: 'splash', needs: () => vestOn, needsMsg: 'vest', reset: () => { rideT = -1; boat.position.set(8.8, 0.03, -4.8); boat.rotation.y = PI; } }) }, { say: 'the pedal boat' });
  R.tick((dt, t) => {
    if (rideT < 0) { boat.position.y = 0.03 + Math.sin(t * 1.6) * 0.01; return; }
    rideT += dt / 10; const a = PI * 2 * Math.min(rideT, 1);
    boat.position.set(8.8 - 1.3 * Math.sin(a), 0.03 + Math.sin(t * 3) * 0.012, -6.0 + 1.2 * Math.cos(a));
    boat.rotation.y = Math.atan2(1.2 * Math.sin(a), -1.3 * Math.cos(a)); paddle.rotation.z -= dt * 5;
    if (rideT >= 1) { rideT = -1; boat.position.set(8.8, 0.03, -4.8); boat.rotation.y = PI; }
  });

  // ---------- playground
  const pgS = K.G(r);
  const rubberM = tm('rubber', 128, 128, (g, w, h) => { rect(g, 0, 0, w, h, '#c4503e'); for (let i = 0; i < 2200; i++) { g.fillStyle = i % 9 === 0 ? '#3f7fb0' : ['#d8664f', '#a8402f', '#e0a050'][i % 3]; g.fillRect(K.rnd() * w, K.rnd() * h, 1.6, 1.6); } }, { r: 0.95 });
  flat(pgS, 7.2, 9.0, rubberM, -7.2, 0.012, -5.8, 0, 2);
  const timberM = pl('#3a8f5a');
  K.RB(pgS, 5.9, 0.14, 0.12, 0.03, timberM, -7.95, 0, -1.25); K.RB(pgS, 0.12, 0.14, 9.1, 0.03, timberM, -3.55, 0, -5.8);
  K.RB(pgS, 7.4, 0.14, 0.12, 0.03, timberM, -7.2, 0, -10.35); K.RB(pgS, 0.12, 0.14, 9.1, 0.03, timberM, -10.85, 0, -5.8);
  K.C(pgS, 0.03, 0.035, 1.3, woodM, -5.3, 0, -1.15, 8);
  K.Bs(pgS, 0.5, 0.34, 0.03, sign('ages', 200, 136, '#f2c230', '#24282c', [['AGES', 30, 38], ['2 – 12', 40, 92]]), -5.3, 1.0, -1.12);
  done(pgS); walkable(pgS);
  R.add('pk_playground', 'playground', pgS, {}, { say: 'the playground', labelAt: V3(-6.45, 0.05, -1.55) });
  // spring rider (a pony on a big spring)
  const sr = K.G(r, -9.9, 0, -2.6);
  K.C(sr, 0.2, 0.22, 0.03, steelM, 0, 0.012, 0, 16);
  for (let i = 0; i < 8; i++) K.T(sr, 0.1, 0.018, pl('#e94f37'), 0, 0.06 + i * 0.045, 0, PI * 2, PI / 2, 0);
  const pony = K.G(sr, 0, 0.42, 0), ponyM = pl('#f2c230');
  K.RB(pony, 0.62, 0.26, 0.24, 0.1, ponyM, 0, 0.05, 0);
  const ph2 = K.RB(pony, 0.18, 0.3, 0.16, 0.07, ponyM, 0.3, 0.2, 0); ph2.rotation.z = -0.35;
  K.RB(pony, 0.16, 0.11, 0.14, 0.05, ponyM, 0.42, 0.36, 0);
  for (const s of [-1, 1]) { K.C(pony, 0.001, 0.025, 0.08, ponyM, 0.38, 0.46, s * 0.045, 6); K.S(pony, 0.016, blackM, 0.43, 0.43, s * 0.07, 1, 1, 1, 6); }
  K.Bs(pony, 0.24, 0.1, 0.04, pl('#e94f37'), 0.2, 0.42, 0).rotation.z = -0.6;
  K.Bs(pony, 0.18, 0.1, 0.04, pl('#e94f37'), -0.33, 0.12, 0).rotation.z = 0.7;
  K.RB(pony, 0.22, 0.04, 0.2, 0.02, pl('#e94f37'), -0.03, 0.31, 0);
  rod(pony, 0.015, 0.3, steelM, 0.22, 0.42, 0, 'z'); rod(pony, 0.015, 0.4, steelM, 0.05, 0.04, 0, 'z');
  nest(pony); done(sr);
  R.add('pk_rider', 'spring-rider', sr, { ride: A.once('Ride the spring rider', (o, eng) => wiggle(eng, pony, 'z', 0.22, 6, 180), { s: 'squeak' }) }, { say: 'the spring rider' });
  // merry-go-round
  const mg = K.G(r, -7.8, 0, -2.6);
  K.C(mg, 0.12, 0.16, 0.1, steelM, 0, 0, 0, 12);
  const spin = K.G(mg, 0, 0.1, 0);
  const mgM = tm('merry', 128, 128, (g, w, h) => { const cols = ['#f2c230', '#2f78c4', '#e94f37', '#3a8f5a']; for (let i = 0; i < 8; i++) { g.fillStyle = cols[i % 4]; g.beginPath(); g.moveTo(64, 64); g.arc(64, 64, 92, i * PI / 4, (i + 1) * PI / 4); g.closePath(); g.fill(); } circ(g, 64, 64, 14, '#cfd3d6'); }, { r: 0.5 });
  K.C(spin, 0.95, 0.95, 0.07, mgM, 0, 0, 0, 32);
  K.C(spin, 0.05, 0.05, 0.9, steelM, 0, 0.07, 0, 10); K.T(spin, 0.12, 0.02, steelM, 0, 0.97, 0, PI * 2, PI / 2, 0);
  for (let k = 0; k < 4; k++) { const a = k * PI / 2, c = Math.cos(a), s = Math.sin(a); link(spin, V3(c * 0.1, 0.95, s * 0.1), V3(c * 0.8, 0.62, s * 0.8), 0.02, pl('#e94f37')); link(spin, V3(c * 0.8, 0.62, s * 0.8), V3(c * 0.85, 0.07, s * 0.85), 0.02, pl('#e94f37')); }
  nest(spin); done(mg);
  let mgV = 0;
  R.add('pk_merry', 'merry-go-round', mg, { spin: A.once('Spin the merry-go-round', () => { mgV = 4.5; }, { s: 'whoosh' }) }, { say: 'the merry-go-round' });
  R.tick(dt => { if (mgV < 0.01) return; mgV *= Math.pow(0.78, dt); spin.rotation.y += mgV * dt; });
  // sandbox with a pail and shovel (and a sandcastle you can build)
  const sandM = K.m('#ffffff', { map: K.tex.noise('#e3cf9a', [1, 1], 0.08), r: 1 });
  const sbx = K.G(r, -5.2, 0, -2.6);
  for (const s of [-1, 1]) { K.Bs(sbx, 1.7, 0.25, 0.1, woodM, 0, 0, s * 0.8); K.Bs(sbx, 0.1, 0.25, 1.5, woodM, s * 0.8, 0, 0); }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.Bs(sbx, 0.26, 0.04, 0.26, woodM, sx * 0.75, 0.25, sz * 0.75);
  flat(sbx, 1.5, 1.5, sandM, 0, 0.16, 0, 0, 0.75);
  done(sbx);
  R.add('pk_sandbox', 'sandbox', sbx, {}, { say: 'the sandbox' });
  const pail = K.G(r, -4.95, 0.16, -2.35);
  K.C(pail, 0.08, 0.065, 0.15, K.m('#e94f37', { r: 0.4, side: true }), 0, 0, 0, 14, true); K.C(pail, 0.065, 0.065, 0.005, pl('#c43a2c'), 0, 0.002, 0, 14);
  K.T(pail, 0.08, 0.006, pl('#f2c230'), 0, 0.15, 0, PI, 0, 0);
  const shovel = K.G(pail, 0.2, 0.02, 0.06, 0.6); rod(shovel, 0.012, 0.26, pl('#2f78c4'), -0.08, 0.0, 0, 'x'); K.RB(shovel, 0.11, 0.015, 0.09, 0.01, pl('#2f78c4'), 0.1, -0.008, 0);
  const castle = K.G(pail, -0.45, 0, -0.45), csM = M('#d9c08a', { r: 1 });
  K.C(castle, 0.12, 0.14, 0.16, csM, 0, 0, 0, 12);
  for (let k = 0; k < 4; k++) { const a = k * PI / 2 + 0.4; K.C(castle, 0.05, 0.06, 0.22, csM, Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16, 10); K.C(castle, 0.0, 0.055, 0.07, csM, Math.cos(a) * 0.16, 0.22, Math.sin(a) * 0.16, 10); }
  K.C(castle, 0.002, 0.002, 0.12, M('#24282c'), 0, 0.16, 0, 4); K.Bs(castle, 0.06, 0.035, 0.003, pl('#e94f37'), 0.03, 0.24, 0);
  done(castle); castle.userData.keep = true; castle.visible = false; castle.scale.setScalar(0.001);
  done(pail);
  R.add('pk_pail', 'pail-and-shovel', pail, { build: A.once('Build a sandcastle', (o, eng, opts) => { castle.visible = true; tw(eng, castle.scale, { x: 1, y: 1, z: 1 }, 900, opts); }, { s: 'sweep', reset: () => { castle.visible = false; castle.scale.setScalar(0.001); } }) }, { say: 'the pail and shovel' });
  // jungle gym: a climbing dome
  const jg = K.G(r, -9.7, 0, -5.0), JR = 1.0, nAz = 10, els = [0, 0.42, 0.84, 1.2];
  const jM = [pl('#e94f37'), pl('#f2c230')];
  const PD = (e, k) => V3(Math.cos(k * PI * 2 / nAz) * Math.cos(e) * JR, Math.sin(e) * JR + 0.02, Math.sin(k * PI * 2 / nAz) * Math.cos(e) * JR);
  els.forEach((e, i) => { for (let k = 0; k < nAz; k++) { link(jg, PD(e, k), PD(e, k + 1), 0.024, jM[i % 2]); if (i < els.length - 1) link(jg, PD(e, k), PD(els[i + 1], k), 0.024, jM[(i + 1) % 2]); else link(jg, PD(e, k), V3(0, JR + 0.02, 0), 0.024, jM[0]); } });
  for (let k = 0; k < nAz; k++) { const p = PD(0, k); K.S(jg, 0.04, steelM, p.x, 0.02, p.z, 1, 0.6, 1, 8); }
  done(jg);
  R.add('pk_jungle', 'jungle-gym', jg, { climb: A.once('Climb the jungle gym', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    eng.walkTo(-9.7, -3.4, 1200); eng.lookAtPoint(V3(-9.7, 0.8, -5.0), 1200, undefined, V3(-9.7, 1.6, -3.4));
    setTimeout(() => eng.tween(eng.camProxy, { x: -9.7, z: -4.3, y: 2.5 }, 1600, () => setTimeout(() => eng.tween(eng.camProxy, { z: -3.4, y: 1.6 }, 1400), 1500)), 1250);
  }, { s: 'step' }) }, { say: 'the jungle gym' });
  // seesaw
  const ss = K.G(r, -7.25, 0, -5.0);
  for (const z of [-0.18, 0.18]) { K.Bs(ss, 0.08, 0.5, 0.06, steelM, 0, 0, z); }
  K.Bs(ss, 0.4, 0.04, 0.5, steelM, 0, 0, 0); rod(ss, 0.04, 0.45, steelM, 0, 0.5, 0, 'z');
  for (const s of [-1, 1]) K.S(ss, 0.12, tyreM, s * 1.1, 0, 0, 1, 0.45, 1, 10);
  const beam = K.G(ss, 0, 0.5, 0);
  K.RB(beam, 2.6, 0.07, 0.24, 0.02, pl('#2f78c4'), 0, -0.035, 0);
  for (const s of [-1, 1]) { K.RB(beam, 0.36, 0.05, 0.3, 0.02, pl('#f2c230'), s * 1.1, 0.035, 0); for (const z of [-0.1, 0.1]) link(beam, V3(s * 0.86, 0.035, z), V3(s * 0.86, 0.3, z), 0.016, steelM); rod(beam, 0.016, 0.24, steelM, s * 0.86, 0.3, 0, 'z'); }
  beam.rotation.z = 0.24;
  nest(beam); done(ss);
  R.add('pk_seesaw', 'seesaw', ss, { ride: A.once('Ride the seesaw', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    let i = 0; const go = () => { if (i >= 6) return; eng.tween(beam.rotation, { z: i % 2 ? 0.24 : -0.24 }, 620, go); i++; }; go();
  }, { s: 'squeak' }) }, { say: 'the seesaw' });
  // swing set
  const swG = K.G(r, -4.7, 0, -5.0), swM = pl('#2f9bd6');
  rod(swG, 0.045, 1.95, swM, 0, 2.2, 0, 'x', 10);
  for (const s of [-1, 1]) for (const z of [-0.75, 0.75]) link(swG, V3(s * 0.92, 2.2, 0), V3(s * 1.05, 0, z), 0.04, swM, 8);
  const seats = [-0.45, 0.45].map(x => { const g = K.G(swG, x, 2.15, 0); for (const sx of [-0.19, 0.19]) link(g, V3(sx, 0, 0), V3(sx, -1.72, 0), 0.007, steelM, 4); K.RB(g, 0.44, 0.03, 0.2, 0.012, tyreM, 0, -1.76, 0); nest(g); return g; });
  done(swG);
  let swAmp = 0.06;
  R.add('pk_swings', 'swing', swG, { push: A.once('Push the swing', () => { swAmp = 0.55; }, { s: 'swing' }) }, { say: 'the swings' });
  R.tick((dt, t) => { swAmp = Math.max(0.04, swAmp * Math.pow(0.85, dt)); seats[0].rotation.x = Math.sin(t * 2.4) * swAmp; seats[1].rotation.x = Math.sin(t * 2.4 + 1.2) * 0.05; });
  // play structure: two towers joined by a bridge, a slide, a tunnel and a climbing wall
  const ps = K.G(r);
  for (const [x, roofC] of [[-8.4, '#e94f37'], [-6.4, '#3a8f5a']]) {
    for (const dx of [-0.6, 0.6]) for (const dz of [-0.6, 0.6]) K.C(ps, 0.05, 0.05, 2.4, pl('#2f78c4'), x + dx, 0, -8.0 + dz, 10);
    K.RB(ps, 1.3, 0.08, 1.3, 0.02, plankM, x, 1.21, -8.0);
    K.C(ps, 0.02, 1.0, 0.6, pl(roofC), x, 2.4, -8.0, 4).rotation.y = PI / 4;
    K.RB(ps, 1.2, 0.6, 0.04, 0.02, pl('#f2c230'), x, 1.3, -8.6);
  }
  for (let i = 0; i < 5; i++) K.Bs(ps, 0.15, 0.04, 0.7, plankM, -7.7 + i * 0.16, 1.21 + Math.sin(PI * (i + 0.5) / 5) * -0.05, -8.0);
  for (const z of [-0.36, 0.36]) link(ps, V3(-7.8, 1.85, -8.0 + z), V3(-7.0, 1.85, -8.0 + z), 0.018, pl('#e94f37'));
  for (const sx of [-0.25, 0.25]) K.C(ps, 0.025, 0.025, 1.25, steelM, -6.4 + sx, 0, -7.32, 8);
  for (let i = 0; i < 4; i++) rod(ps, 0.02, 0.5, steelM, -6.4, 0.25 + i * 0.3, -7.32, 'x');
  done(ps);
  R.add('pk_structure', 'play-structure', ps, {}, { say: 'the play structure' });
  const sl = K.G(r, -5.8, 0, -8.0), slM = pl('#f2c230');
  const s0 = V3(0, 1.29, 0), s1 = V3(1.7, 0.32, 0), sLen = s1.distanceTo(s0), sAng = Math.atan2(s1.y - s0.y, s1.x - s0.x);
  const chute = K.G(sl, 0, s0.y, 0); chute.rotation.z = sAng;
  K.Bs(chute, sLen, 0.03, 0.46, slM, sLen / 2, -0.03, 0);
  for (const s of [-1, 1]) K.Bs(chute, sLen, 0.14, 0.03, slM, sLen / 2, -0.03, s * 0.245);
  K.Bs(sl, 0.45, 0.03, 0.46, slM, s1.x + 0.22, s1.y - 0.03, 0);
  for (const s of [-1, 1]) { K.Bs(sl, 0.45, 0.14, 0.03, slM, s1.x + 0.22, s1.y - 0.03, s * 0.245); K.C(sl, 0.025, 0.025, 0.3, steelM, s1.x + 0.3, 0, s * 0.2, 8); }
  done(sl);
  R.add('pk_slide', 'slide', sl, { slide: A.once('Slide down the slide', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    eng.walkTo(-5.2, -6.6, 1000);
    setTimeout(() => { eng.tween(eng.camProxy, { x: -6.0, z: -8.0, y: 2.35 }, 1300); eng.lookAtPoint(V3(-3.2, 0.6, -8.0), 1300, undefined, V3(-6.0, 2.35, -8.0)); }, 1050);
    setTimeout(() => { sound.one('whoosh'); eng.tween(eng.camProxy, { x: -3.75, y: 1.15 }, 1000, () => eng.tween(eng.camProxy, { y: 1.6 }, 600)); }, 2500);
  }, { s: 'step' }) }, { say: 'the slide' });
  const tn = K.G(r, -7.4, 0.34, -8.0);
  const tube = K.C(tn, 0.32, 0.32, 1.6, K.m('#3a8f5a', { r: 0.4, side: true }), 0, 0, 0, 18, true); tube.rotation.x = PI / 2; tube.position.set(0, 0, 0);
  for (const z of [-0.8, 0.8]) K.T(tn, 0.32, 0.035, pl('#f2c230'), 0, 0, z, PI * 2, 0, 0);
  done(tn);
  R.add('pk_tunnel', 'tunnel', tn, {}, { say: 'the tunnel' });
  const cwl = K.G(r, -8.4, 0, -7.33);
  const wallP = K.G(cwl); wallP.rotation.x = -0.1;
  K.RB(wallP, 1.1, 1.25, 0.06, 0.02, pl('#f4f1ea'), 0, 0, 0);
  const holdC = ['#e94f37', '#2f78c4', '#3a8f5a', '#f2c230', '#8a4ae8'];
  for (let i = 0; i < 14; i++) K.S(wallP, 0.035 + (i % 3) * 0.008, pl(holdC[i % 5]), -0.42 + ((i * 37) % 9) * 0.105, 0.12 + i * 0.075, 0.04, 1.3, 1, 0.6, 8);
  done(cwl);
  R.add('pk_wall', 'climbing-wall', cwl, {}, { say: 'the climbing wall' });
  // playhouse, its door opens
  const phs = K.G(r, -10.1, 0, -7.6, PI / 2), phM = pl('#f7d6a8'), trimM = pl('#e94f37');
  K.Bs(phs, 1.1, 1.0, 0.05, phM, 0, 0, -0.55);
  for (const s of [-1, 1]) K.Bs(phs, 0.05, 1.0, 1.1, phM, s * 0.55, 0, 0);
  K.Bs(phs, 0.3, 1.0, 0.05, phM, -0.4, 0, 0.55); K.Bs(phs, 0.3, 1.0, 0.05, phM, 0.4, 0, 0.55); K.Bs(phs, 0.5, 0.25, 0.05, phM, 0, 0.75, 0.55);
  const gable = new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-0.58, 0), new THREE.Vector2(0.58, 0), new THREE.Vector2(0, 0.42)]));
  for (const s of [-1, 1]) mesh(phs, gable, K.m('#f7d6a8', { r: 0.38, side: true }), s * 0.555, 1.0, 0).rotation.y = PI / 2;
  for (const s of [-1, 1]) K.Bs(phs, 1.25, 0.05, 0.86, trimM, 0, 1.17, s * 0.35).rotation.x = s * 0.56;
  for (const s of [-1, 1]) { mesh(phs, new THREE.PlaneGeometry(0.3, 0.26), M('#9fd0ea', { r: 0.1 }), s * 0.58, 0.55, 0).rotation.y = s * PI / 2; }
  const phDoor = K.G(phs, -0.25, 0, 0.57);
  K.Bs(phDoor, 0.5, 0.74, 0.03, trimM, 0.25, 0.01, 0); K.S(phDoor, 0.025, goldM, 0.43, 0.38, 0.02, 1, 1, 1, 8);
  nest(phDoor); done(phs);
  R.add('pk_playhouse', 'playhouse', phs, { open: A.hinge(phDoor, 'y', -1.4, { labels: ['Open the playhouse door', 'Close the playhouse door'], s: 'door', sc: 'doorClose' }) }, { say: 'the playhouse' });
  // zip line: a cable between two posts, a seat that runs along it
  const zl = K.G(r), zA = V3(-10.3, 2.65, -9.8), zB = V3(-5.0, 1.95, -9.8);
  for (const [p, hh] of [[zA, 2.75], [zB, 2.05]]) for (const z of [-0.45, 0.45]) link(zl, V3(p.x, hh, p.z), V3(p.x, 0, p.z + z), 0.085, pl('#3a8f5a'), 8);
  const cable = link(zl, zA, zB, 0.014, steelM, 4); cable.castShadow = false;
  const cableY = x => zA.y + (x - zA.x) / (zB.x - zA.x) * (zB.y - zA.y);
  const trolley = K.G(zl, -10.0, cableY(-10.0) - 0.02, -9.8);
  K.RB(trolley, 0.16, 0.08, 0.06, 0.02, steelM, 0, -0.04, 0); link(trolley, V3(0, -0.04, 0), V3(0, -1.15, 0), 0.014, M('#c8a26a'), 4); K.C(trolley, 0.21, 0.21, 0.06, pl('#e94f37'), 0, -1.2, 0, 16);
  nest(trolley); done(zl);
  R.add('pk_zip', 'zip-line', zl, { ride: A.once('Ride the zip line', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    const go = x => ({ x, y: cableY(x) - 0.02 });
    tw(eng, trolley.position, go(-5.5), 2100, opts, () => setTimeout(() => tw(eng, trolley.position, go(-10.0), 4200, opts), 600));
  }, { s: 'whoosh' }) }, { say: 'the zip line', front: V3(0.35, 0.3, 1) });

  // ---------- soccer court: goal and net, a ball to kick, a racket and a bat on the bench
  const court = K.G(r);
  flat(court, 6.8, 5.0, tm('court', 340, 250, (g, w, h) => {
    rect(g, 0, 0, w, h, '#2f7a52'); rect(g, 10, 10, w - 20, h - 20, '#3f7fb5');
    g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.strokeRect(10, 10, w - 20, h - 20);
    g.beginPath(); g.moveTo(w / 2, 10); g.lineTo(w / 2, h - 10); g.stroke();
    g.beginPath(); g.arc(w / 2, h / 2, 45, 0, PI * 2); g.stroke(); circ(g, w / 2, h / 2, 3, '#ffffff');
    for (const [x, a0, a1, d] of [[10, -PI / 2, PI / 2, 60], [w - 10, PI / 2, PI * 1.5, -60]]) { g.beginPath(); g.arc(x, h / 2, 60, a0, a1); g.stroke(); circ(g, x + d, h / 2, 3, '#ffffff'); }
  }, { r: 0.8 }), -7.0, 0.013, 3.9);
  done(court); walkable(court);
  R.add('pk_court', 'court', court, {}, { say: 'the court' });
  const goal = K.G(r, -10.2, 0, 3.9), gM = M('#bcc3cb', { r: 0.4 });
  for (const s of [-1, 1]) { K.C(goal, 0.04, 0.04, 1.3, gM, 0, 0, s, 10); link(goal, V3(0, 1.28, s), V3(-0.7, 1.0, s), 0.025, gM); K.C(goal, 0.025, 0.025, 1.0, gM, -0.7, 0, s, 8); rod(goal, 0.025, 0.7, gM, -0.35, 0.02, s, 'x'); }
  rod(goal, 0.04, 2.08, gM, 0, 1.3, 0, 'z', 10); rod(goal, 0.025, 2.0, gM, -0.7, 1.0, 0, 'z'); rod(goal, 0.025, 2.0, gM, -0.7, 0.02, 0, 'z');
  const netM = cutout(K.m('#ffffff', { map: ctex('net', 64, 64, g => { g.strokeStyle = 'rgba(176,186,198,0.95)'; g.lineWidth = 1.8; for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * 8, 0); g.lineTo(i * 8, 64); g.stroke(); g.beginPath(); g.moveTo(0, i * 8); g.lineTo(64, i * 8); g.stroke(); } }), side: true, r: 0.8 }), 0.4);
  const netG = K.G(goal);
  const netP = (w, h, x, y, z, ry, rx) => { const me = uvScale(mesh(netG, new THREE.PlaneGeometry(w, h), netM, x, y, z), w / 0.8, h / 0.8); me.rotation.set(rx || 0, ry || 0, 0, 'YXZ'); me.castShadow = false; return me; };
  netP(2.0, 1.0, -0.7, 0.5, 0, PI / 2);
  netP(2.0, 0.76, -0.35, 1.15, 0, PI / 2, -1.17);
  for (const s of [-1, 1]) netP(0.7, 1.15, -0.35, 0.58, s * 1.0, 0);
  done(netG);
  R.add('pk_net', 'net', netG, {}, { say: 'the net' });
  done(goal);
  R.add('pk_goal', 'goal', goal, {}, { say: 'the goal' });
  const ballG = K.G(r, -6.2, 0, 4.2);
  const ball = K.S(ballG, 0.11, K.m('#ffffff', { map: ctex('ball', 128, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#f7f7f4'); for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { const x = i * 26 + (j % 2) * 13 + 6, y = 8 + j * 22; g.fillStyle = '#1d1e21'; g.beginPath(); for (let k = 0; k < 5; k++) { const a = k * PI * 2 / 5 - PI / 2; g.lineTo(x + Math.cos(a) * 7, y + Math.sin(a) * 7); } g.closePath(); g.fill(); } }), r: 0.45 }), 0, 0.11, 0, 1, 1, 1, 18);
  R.add('pk_ball', 'soccer-ball', ballG, { kick: A.once('Kick the ball', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    tw(eng, ball.position, { x: -4.4, y: 0.3, z: -0.3 }, 750, opts, () => { tw(eng, ball.position, { y: 0.11 }, 200, opts); wiggle(eng, netG, 'z', 0.04, 4, 90); setTimeout(() => tw(eng, ball.position, { x: 0, z: 0 }, 1600, {}), 1400); });
    tw(eng, ball.rotation, { z: ball.rotation.z + 14 }, 2200, opts);
  }, { s: 'kick', reset: () => { ball.position.set(0, 0.11, 0); } }) }, { say: 'the soccer ball' });
  const rq = K.G(r, -6.55, 0.478, 6.92, 0.3);
  const rqHead = K.T(rq, 0.13, 0.012, pl('#2f78c4'), 0.2, 0.012, 0, PI * 2, PI / 2, 0); rqHead.scale.set(1.3, 1, 1);
  disc(rq, 0.125, cutout(K.m('#ffffff', { map: ctex('strings', 64, 64, g => { g.strokeStyle = 'rgba(245,245,240,0.95)'; g.lineWidth = 1.4; for (let i = 0; i <= 12; i++) { g.beginPath(); g.moveTo(i * 5.3, 0); g.lineTo(i * 5.3, 64); g.stroke(); g.beginPath(); g.moveTo(0, i * 5.3); g.lineTo(64, i * 5.3); g.stroke(); } }), side: true }), 0.4), 0.2, 0.012, 0, 20).scale.set(1.3, 1, 1);
  for (const s of [-1, 1]) link(rq, V3(0.035, 0.012, s * 0.06), V3(-0.06, 0.012, 0), 0.01, pl('#2f78c4'));
  rod(rq, 0.016, 0.24, M('#24282c', { r: 0.9 }), -0.18, 0.016, 0, 'x');
  K.S(rq, 0.033, M('#d4e157', { r: 0.9 }), -0.05, 0.033, 0.16, 1, 1, 1, 12);
  done(rq);
  R.add('pk_racket', 'racket', rq, {}, { say: 'the racket' });
  const bat = K.G(r, -7.45, 0.478, 6.95, -0.15);
  const batBody = K.C(bat, 0.014, 0.035, 0.8, woodM, 0, 0, 0, 12); batBody.rotation.z = PI / 2; batBody.position.set(0, 0.035, 0);
  K.S(bat, 0.022, woodM, -0.41, 0.035, 0, 0.5, 1, 1, 8);
  done(bat);
  R.add('pk_bat', 'bat', bat, { swing: A.once('Swing the bat', (o, eng) => wiggle(eng, bat, 'y', 0.4, 2, 150), { s: 'swing' }) }, { say: 'the bat' });

  // ---------- outdoor gym
  const gym = K.G(r, 9.6, 0, 2.3), gymG = pl('#3a8f5a'), gymY = pl('#f2c230');
  flat(gym, 2.4, 1.8, tm('gymmat', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#3b3f45'); speck(g, w, h, 500, 0.08); }), 0, 0.012, 0, 0, 1);
  for (const z of [-0.45, 0.45]) K.C(gym, 0.05, 0.05, 2.2, gymG, -0.9, 0, z, 10);
  rod(gym, 0.025, 1.0, steelM, -0.9, 2.15, 0, 'z');
  const board = K.RB(gym, 1.2, 0.06, 0.35, 0.02, gymY, 0.15, 0.3, 0.25); board.rotation.z = 0.25;
  for (const x of [-0.35, 0.6]) K.C(gym, 0.03, 0.03, x < 0 ? 0.2 : 0.45, gymG, x, 0, 0.25, 8);
  K.C(gym, 0.04, 0.04, 1.05, gymG, 1.12, 0, -0.45, 8); rod(gym, 0.018, 0.5, steelM, 1.12, 1.05, -0.45, 'z'); K.C(gym, 0.1, 0.12, 0.06, gymG, 0.8, 0, -0.45, 12); K.C(gym, 0.3, 0.3, 0.04, gymY, 0.8, 0.06, -0.45, 20);
  done(gym);
  R.add('pk_gym', 'outdoor-gym', gym, { exercise: A.once('Exercise at the outdoor gym', (o, eng, opts) => {
    if (quiet(eng, opts)) return;
    eng.walkTo(8.7, 3.4, 1200); eng.lookAtPoint(V3(8.7, 2.1, 2.3), 1200, undefined, V3(8.7, 1.6, 3.4));
  }, { s: 'step' }) }, { say: 'the outdoor gym' });

  // ---------- picnic on the lawn
  const gingTex = ctex('ging', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#ffffff'); g.fillStyle = 'rgba(214,52,52,0.55)'; for (let i = 0; i < 4; i++) { g.fillRect(i * 16, 0, 8, h); g.fillRect(0, i * 16, w, 8); } }, [5, 4]);
  const blG = K.G(r, 6.2, 0, 4.7, 0.15);
  const blanket = flat(blG, 2.0, 1.6, K.m('#ffffff', { map: gingTex, r: 1, side: true }), 0, 0.02, 0); blanket.userData.keep = true;
  const folded = K.G(blG, -0.6, 0, 0.45); K.RB(folded, 0.5, 0.1, 0.4, 0.03, K.m('#ffffff', { map: ctex('ging2', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#ffffff'); g.fillStyle = 'rgba(214,52,52,0.55)'; for (let i = 0; i < 4; i++) { g.fillRect(i * 16, 0, 8, h); g.fillRect(0, i * 16, w, 8); } }, [1, 1]), r: 1 }), 0, 0.01, 0); nest(folded);
  done(blG);
  R.add('pk_blanket', 'picnic-blanket', blG, { spread: A.power((v, ob, eng, opts) => { blanket.visible = v; folded.visible = !v; if (v && !quiet(eng, opts)) { blanket.scale.set(0.2, 1, 0.2); tw(eng, blanket.scale, { x: 1, z: 1 }, 600, opts); } }, { labels: ['Spread out the picnic blanket', 'Fold the picnic blanket'], s: 'whoosh' }) }, { say: 'the picnic blanket' });
  const wickM = K.m('#ffffff', { map: ctex('wicker', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#8f6534'); for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) rect(g, i * 8 + (j % 2) * 4, j * 8 + 1, 6, 6, (i + j) % 2 ? '#c99a5a' : '#a77a40'); }, [3, 2]), r: 0.9 });
  const bsk = K.G(r, 5.6, 0.022, 4.3, 0.3);
  K.RB(bsk, 0.46, 0.26, 0.32, 0.03, wickM, 0, 0, 0);
  const lid = K.G(bsk, 0, 0.26, -0.16); K.RB(lid, 0.47, 0.04, 0.33, 0.015, wickM, 0, 0, 0.165); nest(lid);
  K.T(bsk, 0.15, 0.012, M('#7d5539'), 0, 0.3, 0, PI, 0, 0);
  done(bsk);
  R.add('pk_basket', 'picnic-basket', bsk, { open: A.hinge(lid, 'x', -1.3, { labels: ['Open the picnic basket', 'Close the picnic basket'], s: 'drawer', sc: 'drawer' }) }, { say: 'the picnic basket' });
  const sw2 = K.G(r, 6.3, 0.022, 4.9, 0.5), breadM = M('#e3b778', { r: 0.9 });
  K.C(sw2, 0.13, 0.11, 0.015, whiteM, 0, 0, 0, 20);
  K.RB(sw2, 0.15, 0.025, 0.14, 0.02, breadM, 0, 0.015, 0); K.S(sw2, 0.085, M('#7ac143', { r: 0.8 }), 0, 0.045, 0, 1, 0.12, 0.95, 10);
  K.C(sw2, 0.045, 0.045, 0.012, M('#e94f37', { r: 0.6 }), 0.03, 0.045, 0.02, 12); K.Bs(sw2, 0.13, 0.008, 0.12, M('#f6c544', { r: 0.6 }), 0, 0.058, 0); K.RB(sw2, 0.15, 0.025, 0.14, 0.02, breadM, 0, 0.066, 0);
  done(sw2);
  R.add('pk_sandwich', 'sandwich', sw2, { eat: A.once('Eat the sandwich', (o, eng) => bob(eng, sw2, 0.04, 1, 180), { s: 'pop' }) }, { say: 'the sandwich' });
  const btl = K.G(r, 6.8, 0.022, 4.3);
  K.C(btl, 0.035, 0.035, 0.2, K.m('#3f88c5', { mt: 0.6, r: 0.3 }), 0, 0, 0, 14); K.C(btl, 0.025, 0.03, 0.02, steelM, 0, 0.2, 0, 12); K.C(btl, 0.026, 0.026, 0.035, M('#24282c', { r: 0.6 }), 0, 0.22, 0, 12);
  done(btl);
  R.add('pk_bottle', 'water-bottle', btl, {}, { say: 'the water bottle' });
  const dr = K.G(r, 6.95, 0.022, 4.62);
  K.C(dr, 0.033, 0.03, 0.19, M('#38c6e8', { r: 0.2 }), 0, 0, 0, 14);
  K.C(dr, 0.034, 0.034, 0.08, K.m('#ffffff', { map: ctex('sport', 64, 32, (g, w, h) => { rect(g, 0, 0, w, h, '#1f3b57'); g.fillStyle = '#f6c544'; g.beginPath(); g.moveTo(30, 2); g.lineTo(20, 18); g.lineTo(30, 17); g.lineTo(26, 30); g.lineTo(40, 12); g.lineTo(31, 13); g.lineTo(36, 2); g.closePath(); g.fill(); }), r: 0.5 }), 0, 0.06, 0, 14);
  K.C(dr, 0.022, 0.028, 0.02, M('#2fa84f'), 0, 0.19, 0, 10); K.C(dr, 0.012, 0.016, 0.03, M('#2fa84f'), 0, 0.21, 0, 8);
  done(dr);
  R.add('pk_drink', 'sports-drink', dr, {}, { say: 'the sports drink' });
  const sun2 = K.G(r, 5.85, 0.022, 5.2, 0.4);
  const tubeL = K.C(sun2, 0.035, 0.03, 0.14, K.m('#ffffff', { map: ctex('sunscr', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#f7f4ee'); rect(g, 0, 0, w, 18, '#f08a2c'); circ(g, 32, 40, 10, '#f6c544'); g.strokeStyle = '#f6c544'; g.lineWidth = 2.5; for (let i = 0; i < 8; i++) { const a = i * PI / 4; g.beginPath(); g.moveTo(32 + Math.cos(a) * 13, 40 + Math.sin(a) * 13); g.lineTo(32 + Math.cos(a) * 18, 40 + Math.sin(a) * 18); g.stroke(); } }), r: 0.4 }), 0, 0.03, 0, 14);
  tubeL.scale.z = 0.6; K.C(sun2, 0.03, 0.03, 0.03, M('#f08a2c', { r: 0.4 }), 0, 0, 0, 12);
  done(sun2);
  R.add('pk_sunscreen', 'sunscreen', sun2, { apply: A.once('Put on sunscreen', (o, eng) => bob(eng, sun2, 0.08, 1, 200), { s: 'squeak' }) }, { say: 'the sunscreen' });
  const bug = K.G(r, 6.08, 0.022, 5.36);
  K.C(bug, 0.03, 0.03, 0.17, K.m('#ffffff', { map: ctex('bugspray', 64, 64, (g, w, h) => { rect(g, 0, 0, w, h, '#2f7a52'); circ(g, 32, 34, 15, '#ffffff'); g.strokeStyle = '#24282c'; g.lineWidth = 2; g.beginPath(); g.ellipse(32, 34, 4, 8, 0, 0, PI * 2); g.stroke(); for (const s of [-1, 1]) { g.beginPath(); g.moveTo(32, 30); g.lineTo(32 + s * 9, 26); g.stroke(); g.beginPath(); g.moveTo(32, 36); g.lineTo(32 + s * 9, 42); g.stroke(); } g.strokeStyle = '#d8261c'; g.lineWidth = 3; g.beginPath(); g.arc(32, 34, 15, 0, PI * 2); g.moveTo(21, 23); g.lineTo(43, 45); g.stroke(); }), r: 0.4 }), 0, 0, 0, 14);
  K.C(bug, 0.022, 0.028, 0.04, M('#f4f1ea', { r: 0.4 }), 0, 0.17, 0, 12);
  done(bug);
  R.add('pk_spray', 'bug-spray', bug, { spray: A.once('Spray the bug spray', (o, eng) => wiggle(eng, bug, 'z', 0.12, 2, 90), { s: 'spray' }) }, { say: 'the bug spray' });
  const sgl = K.G(r, 6.6, 0.03, 5.2, -0.3), lensM = K.m('#1f2a33', { r: 0.1, mt: 0.4 }), frM = M('#24282c', { r: 0.4 });
  for (const s of [-1, 1]) { K.S(sgl, 0.04, lensM, s * 0.05, 0.035, 0, 1.2, 1, 0.25, 12); }
  rod(sgl, 0.006, 0.03, frM, 0, 0.05, 0, 'x');
  for (const s of [-1, 1]) { link(sgl, V3(s * 0.095, 0.04, -0.005), V3(s * 0.08, 0.02, -0.12), 0.005, frM, 4); }
  done(sgl);
  R.add('pk_sunglasses', 'sunglasses', sgl, {}, { say: 'the sunglasses' });
  const cp = K.G(r, 7.0, 0.022, 5.05, 1.2), cpM = pl('#d8261c');
  mesh(cp, new THREE.SphereGeometry(0.1, 14, 8, 0, PI * 2, 0, PI / 2), cpM, 0, 0, 0).scale.set(1, 0.75, 1.05);
  K.C(cp, 0.1, 0.1, 0.008, cpM, 0, 0, 0.1, 18).scale.set(0.9, 1, 0.6); K.S(cp, 0.012, cpM, 0, 0.076, 0, 1, 1, 1, 6);
  done(cp);
  R.add('pk_cap', 'cap', cp, {}, { say: 'the cap' });
  const cl = K.G(r, 7.6, 0.022, 4.15, -0.2);
  K.RB(cl, 0.6, 0.32, 0.38, 0.04, pl('#2f78c4'), 0, 0, 0);
  const clLid = K.G(cl, 0, 0.32, -0.19); K.RB(clLid, 0.62, 0.07, 0.4, 0.03, whiteM, 0, 0, 0.19); nest(clLid);
  for (const s of [-1, 1]) K.Bs(cl, 0.03, 0.06, 0.18, M('#cfd3d6', { mt: 0.5 }), s * 0.31, 0.22, 0);
  done(cl);
  R.add('pk_cooler', 'cooler', cl, { open: A.hinge(clLid, 'x', -1.4, { labels: ['Open the cooler', 'Close the cooler'], s: 'drawer', sc: 'drawer' }) }, { say: 'the cooler' });
  // the kite flies high above the lawn; its string runs down to a spool on the blanket
  const spool = K.G(r, 7.05, 0.022, 3.95);
  K.C(spool, 0.06, 0.06, 0.04, M('#c9a27a'), 0, 0, 0, 14); K.C(spool, 0.035, 0.035, 0.05, M('#f4f1ea', { r: 1 }), 0, 0.0, 0, 12);
  done(spool);
  const kState = { h: 0 };
  const kiteG = K.G(r), kite = K.G(kiteG);
  mesh(kite, new THREE.PlaneGeometry(0.8, 1.0), cutout(K.m('#ffffff', { map: ctex('kite', 64, 64, g => {
    g.fillStyle = '#e94f37'; g.beginPath(); g.moveTo(32, 0); g.lineTo(64, 24); g.lineTo(32, 64); g.lineTo(0, 24); g.closePath(); g.fill();
    g.fillStyle = '#f6c544'; g.beginPath(); g.moveTo(32, 0); g.lineTo(64, 24); g.lineTo(32, 24); g.closePath(); g.fill(); g.beginPath(); g.moveTo(0, 24); g.lineTo(32, 24); g.lineTo(32, 64); g.closePath(); g.fill();
    g.strokeStyle = '#5b3a26'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(32, 0); g.lineTo(32, 64); g.moveTo(0, 24); g.lineTo(64, 24); g.stroke();
  }), side: true, r: 0.7 }), 0.5), 0, 0, 0);
  const kTail = link(kite, V3(0, -0.5, 0), V3(0.05, -1.7, 0), 0.006, M('#f4f1ea'), 4); kTail.castShadow = false;
  for (let i = 0; i < 6; i++) mesh(kite, new THREE.PlaneGeometry(0.14, 0.07), K.m(i % 2 ? '#2f78c4' : '#f6c544', { side: true, r: 0.7 }), 0.01 * i, -0.68 - i * 0.19, 0);
  nest(kite); done(kiteG);
  R.add('pk_kite', 'kite', kiteG, { fly: A.power((v, ob, eng, opts) => tw(eng, kState, { h: v ? 1 : 0 }, 2600, opts), { labels: ['Fly the kite higher', 'Bring the kite down'], s: 'whoosh' }) }, { say: 'the kite' });
  const kString = K.C(r, 0.004, 0.004, 1, M('#f4f1ea', { r: 1 }), 0, 0, 0, 4); kString.castShadow = false; kString.userData.keep = true;
  const spoolTop = V3(7.05, 0.07, 3.95), kitePos = V3();
  R.tick((dt, t) => {
    kitePos.set(8.6 + Math.sin(t * 0.5) * 0.5, 5.2 + kState.h * 2.4 + Math.sin(t * 0.9) * 0.25, -0.6 - kState.h * 1.6);
    kite.position.copy(kitePos); kite.rotation.set(0.35 + Math.sin(t) * 0.05, -0.5, Math.sin(t * 0.7) * 0.25);
    setLink(kString, spoolTop, kitePos);
  });

  // ---------- moving water, and where you can walk
  R.tick((dt, t) => { lakeTex.offset.set(t * 0.004, t * 0.003); poolTex.offset.set(t * 0.02, -t * 0.015); fallTex.offset.x = Math.sin(t * 9) * 0.01; });
  R.startStates = { pk_fountain: { on: true }, pk_blanket: { spread: true } };
  R.bounds = { minX: -11.2, maxX: 11.2, minZ: -10.5, maxZ: 18.2 };
}

// ================================================================ PLAYROOM
// A bright playroom at home. Back wall: a dollhouse, a rocking horse, a toy shelf with cubbies and fabric bins,
// a sticker chart and a puppet theater. Left wall: an art table by the window, an easel, and a little stage
// with a microphone and instruments. Right wall: a play kitchen, a toy shop, a tea party, dress-up clothes,
// a treasure chest and a pirate ship. Middle: a foam play mat with a train track, a block tower, dominoes
// and vehicles, a water table, a pillow fort, a beanbag, a wagon and a play tent.
// Signs and pictures show other words or pictures, never the word they stand for.
function playroom(K0, R) {
  const K = liteKit(K0);
  // Many small toys: plain colours share four finishes (gloss, plastic, wood, fabric) and two metal levels,
  // so each toy merges into one or two meshes instead of one per finish.
  const qr = v => (v <= 0.27 ? 0.22 : v <= 0.47 ? 0.4 : v <= 0.72 ? 0.6 : 0.9);
  K.m = (c, o = {}) => K0.m(c, o.basic ? o : { ...o, r: qr(o.r ?? 0.75), mt: o.mt == null ? undefined : o.mt < 0.4 ? 0 : 0.85 });
  K.rmMerge = true;   // and a toy's plain parts become one mesh whatever their finish
  const { THREE } = K, V3 = (x, y, z) => new THREE.Vector3(x, y, z), PI = Math.PI;
  const { flatten, done, M, font, rect, circ, art, sign, mesh } = placeKit(K, 'pr');
  R.lights('day', [-6, 7, 2.5]);
  R.cfg.p = 'pr';
  const r = R.root, W = 10, D = 9, H = 3.0, DOOR = 2.6;
  R.shell({ w: W, d: D, h: H, door: DOOR, doorColor: '#fdf6e3',
    floor: K.m('#ffffff', { map: K.tex.wood('#e6cfa4', '#dcc293', [1, 1]), r: 0.5 }),
    wall: K.m('#e2f0e8', { r: 0.9 }), ceil: K.m('#fbfaf6', { r: 0.95 }), base: '#ffffff',
    windows: [{ side: 'left', c: -1.0, w: 2.2, y: 0.95, h: 1.35, view: 'garden' }] });
  R.start = { pos: [2.45, 1.6, 3.4], from: [2.6, 1.6, 5.8], yaw: 0.42 };
  R.ambient = [];
  R.ceilingLight(0.2, -0.2, { i: 12, dist: 15, color: '#fff2dc' });
  R.lightSwitch(DOOR - 0.78, 1.25, D / 2 - 0.012, PI);
  R.outlet(0.75, 0.3, D / 2 - 0.012, PI);

  // ---------- materials and small helpers
  const deco = K.G(r);   // static pieces, merged at the end
  const P = (c, o = {}) => M(c, { r: 0.38, ...o });   // glossy plastic
  const red = P('#e53935'), blue = P('#1e88e5'), yellow = P('#fdd835'), green = P('#43a047'), orange = P('#fb8c00'),
    purple = P('#8e24aa'), pink = P('#f06292'), teal = P('#26a69a'), white = P('#fafafa'), grey = P('#9ea4ab'), black = M('#26272b', { r: 0.45 });
  const woodM = K.m('#ffffff', { map: K.tex.wood('#e2c28f', '#d6b47e', [1, 1]), r: 0.6 });
  const woodD = K.m('#ffffff', { map: K.tex.wood('#b98a5c', '#a87a4e', [1, 1]), r: 0.6 });
  const lacq = M('#fbfbf7', { r: 0.45 });
  const chromeM = K.m('#d3d6d9', { mt: 0.85, r: 0.22 });
  const goldM = K.m('#f2c23c', { mt: 0.85, r: 0.25 });
  const silverM = K.m('#e3e6e9', { mt: 0.9, r: 0.2 });
  const skinM = M('#f3c9a5', { r: 0.6 });
  const fabric = c => M(c, { r: 0.95 });
  const nest = g => { done(g); g.userData.keep = true; return g; };
  const keep = me => { me.userData.keep = true; return me; };
  const byId = id => R.objects.find(o => o.id === id);
  // a rod centred on (x, y, z) along an axis ('x', 'y' or 'z')
  const rod = (p, rr, len, mat, x, y, z, ax = 'x', seg = 8) => { const me = K.C(p, rr, rr, len, mat, 0, 0, 0, seg); me.position.set(x, y, z); if (ax === 'x') me.rotation.z = PI / 2; else if (ax === 'z') me.rotation.x = PI / 2; return me; };
  // a wheel on an axle along z (vehicles drive along their x)
  const wheel = (p, x, y, z, rr, w, tire = black, hub = grey) => { rod(p, rr, w, tire, x, y, z, 'z', 14); rod(p, rr * 0.48, w + 0.006, hub, x, y, z, 'z', 10); };
  // a flat cut-out shape (x, y points in meters), lying in the x-y plane, a little thick
  const shapeGeo = (pts, dep = 0.01, bev = 0.003) => { const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]); for (const q of pts.slice(1)) s.lineTo(q[0], q[1]); const g = new THREE.ExtrudeGeometry(s, { depth: dep, bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev, bevelSegments: 1, curveSegments: 6, steps: 1 }); g.translate(0, 0, -dep / 2); return g; };
  const flat = (p, pts, mat, x = 0, y = 0, z = 0, dep, bev) => mesh(p, shapeGeo(pts, dep, bev), mat, x, y, z);
  const star5 = (ro, ri, n = 5) => { const pts = []; for (let i = 0; i < n * 2; i++) { const a = PI / 2 + i * PI / n, rr = i % 2 ? ri : ro; pts.push([Math.cos(a) * rr, Math.sin(a) * rr]); } return pts; };
  // play a little path of tweens one after the other: steps = [[target, props, ms], ...]
  const seq = (eng, steps, k = 0) => { if (!eng || k >= steps.length) return; const [tg, pr, ms] = steps[k]; eng.tween(tg, pr, ms, () => seq(eng, steps, k + 1)); };
  const later = (eng, ms, fn) => { if (eng) setTimeout(fn, ms); };

  // ---------- decoration: bunting across the back wall, a rainbow, clouds and stars on the walls
  const flagCols = ['#e53935', '#fdd835', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa'];
  const tri = [[-0.11, 0], [0.11, 0], [0, -0.21]];
  for (const [x0, x1] of [[-4.7, -0.05], [0.05, 4.7]]) {
    const pts = [];
    for (let i = 0; i <= 12; i++) { const u = i / 12, x = x0 + (x1 - x0) * u; pts.push(V3(x, 2.72 - Math.sin(u * PI) * 0.2, -D / 2 + 0.03)); }
    mesh(deco, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.005, 4), M('#ffffff'));
    for (let i = 1; i < 12; i++) { const p0 = pts[i]; flat(deco, tri, P(flagCols[i % 6], { r: 0.8 }), p0.x, p0.y, p0.z + 0.004, 0.003, 0); }
  }
  // rainbow above the dollhouse
  [['#e53935', 0.5], ['#fb8c00', 0.44], ['#fdd835', 0.38], ['#43a047', 0.32], ['#1e88e5', 0.26]].forEach(([c, rr]) => K.T(deco, rr, 0.028, P(c, { r: 0.7 }), -3.75, 1.72, -D / 2 + 0.03, PI));
  for (const s of [-1, 1]) for (const [dx, dy, rr] of [[0, 0, 0.1], [s * 0.1, -0.02, 0.08], [-s * 0.09, -0.03, 0.07]]) K.S(deco, rr, P('#ffffff', { r: 0.9 }), -3.75 + s * 0.42 + dx, 1.69 + dy, -D / 2 + 0.05, 1, 1, 0.4, 12);
  // stars on the right wall, clouds on the front wall
  for (const [z, y, s] of [[-3.9, 2.35, 0.09], [-2.6, 2.55, 0.07], [-1.2, 2.3, 0.1], [0.4, 2.5, 0.08], [1.9, 2.32, 0.09], [3.2, 2.55, 0.07]]) {
    const st = flat(deco, star5(s, s * 0.45), P(['#fdd835', '#f06292', '#26a69a'][Math.round(z + 4) % 3], { r: 0.7 }), W / 2 - 0.006, y, z, 0.004, 0); st.rotation.y = -PI / 2;
  }

  // ---------- the playroom sign (pictures, not the word) above the shelf
  const sgn = K.G(r, 1.25, 1.88, -D / 2 + 0.02);
  K.RB(sgn, 0.92, 0.34, 0.03, 0.012, woodM, 0, 0, 0);
  K.Bs(sgn, 0.84, 0.27, 0.004, sign('fun', 336, 108, '#fff7e6', '#c0392b', [["Let's have fun!", 34, 34]], (g, w) => {
    const bl = [['#e53935', 30], ['#1e88e5', 64], ['#fdd835', 98]];
    for (const [c, x] of bl) { rect(g, x, 62, 30, 30, c); g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 2; g.strokeRect(x, 62, 30, 30); }
    g.fillStyle = '#43a047'; g.beginPath(); g.moveTo(140, 92); g.lineTo(160, 58); g.lineTo(180, 92); g.closePath(); g.fill();
    circ(g, 220, 76, 16, '#fb8c00'); g.fillStyle = '#8e24aa'; g.fillRect(250, 60, 10, 34); g.beginPath(); g.moveTo(250, 60); g.lineTo(255, 48); g.lineTo(260, 60); g.fill();
    g.fillStyle = '#fdd835'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -PI / 2 + i * PI / 5, rr = i % 2 ? 7 : 16; g.lineTo(300 + Math.cos(a) * rr, 76 + Math.sin(a) * rr); } g.closePath(); g.fill();
  }), 0, 0.035, 0.017);
  for (const s of [-1, 1]) K.C(sgn, 0.003, 0.003, 0.5, M('#8a7a66'), s * 0.36, 0.34, -0.005, 4);
  done(sgn);
  R.add('pr_sign', 'playroom', sgn, {}, { say: 'the playroom sign', front: V3(0, 0, 1) });

  // ---------- dollhouse (back left): the front swings open; the doll sits in front of it
  const dh = K.G(r, -3.75, 0, -4.12);
  const dhWall = M('#f8e3ec', { r: 0.7 }), roofM = M('#d9534f', { r: 0.6 }), dhIn = M('#fdf3df', { r: 0.8 });
  K.B(dh, 1.2, 0.08, 0.54, woodD, 0, 0, 0);
  K.Bs(dh, 1.1, 0.95, 0.03, dhIn, 0, 0.08, -0.22);
  for (const s of [-1, 1]) K.Bs(dh, 0.03, 0.95, 0.46, dhWall, s * 0.535, 0.08, 0);
  for (const y of [0.08, 0.55, 1.0]) K.Bs(dh, 1.06, 0.025, 0.44, woodM, 0, y, 0);
  K.Bs(dh, 0.025, 0.45, 0.44, dhIn, 0.08, 0.105, 0); K.Bs(dh, 0.025, 0.45, 0.44, dhIn, -0.12, 0.575, 0);
  for (const s of [-1, 1]) { const rf = K.Bs(dh, 0.7, 0.035, 0.52, roofM, 0, 0, 0); rf.position.set(s * 0.29, 1.21, 0); rf.rotation.z = -s * 0.62; }
  flat(dh, [[-0.55, 1.025], [0.55, 1.025], [0, 1.4]], dhWall, 0, 0, -0.215, 0.02, 0);
  K.C(dh, 0.07, 0.07, 0.01, M('#bfe3f7', { r: 0.2 }), 0, 1.13, -0.2, 14).rotation.x = PI / 2;
  // tiny furniture: sofa and lamp downstairs, a kitchen corner, a bed and a dresser upstairs
  K.RB(dh, 0.26, 0.08, 0.11, 0.02, M('#5c8fd6'), -0.3, 0.105, -0.13); K.RB(dh, 0.26, 0.1, 0.03, 0.015, M('#5c8fd6'), -0.3, 0.12, -0.19);
  K.C(dh, 0.012, 0.012, 0.16, M('#555'), -0.05, 0.105, -0.14, 6); K.C(dh, 0.035, 0.05, 0.05, M('#ffe08a'), -0.05, 0.265, -0.14, 10);
  K.B(dh, 0.15, 0.12, 0.1, M('#ffffff'), 0.3, 0.105, -0.15); K.C(dh, 0.02, 0.02, 0.005, black, 0.27, 0.225, -0.15, 8); K.C(dh, 0.02, 0.02, 0.005, black, 0.33, 0.225, -0.15, 8);
  K.B(dh, 0.12, 0.07, 0.08, M('#e9c46a'), 0.33, 0.105, 0.05);
  K.B(dh, 0.3, 0.05, 0.16, woodD, 0.25, 0.575, -0.1); K.B(dh, 0.28, 0.025, 0.15, M('#f4a7b9', { r: 0.95 }), 0.26, 0.625, -0.1); K.B(dh, 0.08, 0.025, 0.1, white, 0.14, 0.645, -0.1);
  K.B(dh, 0.16, 0.18, 0.08, M('#c98b5a'), -0.35, 0.575, -0.15);
  // the front: a pink facade with windows and a door, hinged on the right
  const dhFront = K.G(dh, 0.55, 0.08, 0.235);
  const facade = art('dhfront', '#f8d5e3', (g, w, h) => {
    for (const [x, y] of [[14, 14], [58, 14], [14, 66]]) { rect(g, x, y, 26, 26, '#ffffff'); rect(g, x + 3, y + 3, 20, 20, '#9fd3f0'); rect(g, x + 12, y + 3, 2, 20, '#ffffff'); rect(g, x + 3, y + 12, 20, 2, '#ffffff'); }
    rect(g, 60, 66, 22, 40, '#ffffff'); rect(g, 63, 69, 16, 37, '#8e5a3a'); circ(g, 76, 88, 2, '#f2c23c');
    for (let i = 0; i < 6; i++) circ(g, 10 + i * 15, 112, 5, '#7cc47f');
  }, { w: 96, h: 120 });
  K.Bs(dhFront, 1.1, 0.95, 0.022, facade, -0.55, 0, 0);
  K.Bs(dhFront, 0.04, 0.04, 0.03, goldM, -1.02, 0.48, 0.02);
  nest(dhFront);
  done(dh);
  R.add('pr_dollhouse', 'dollhouse', dh, { open: A.hinge(dhFront, 'y', 1.55, { labels: ['Open the dollhouse', 'Close the dollhouse'], s: 'drawer', sc: 'drawer' }) }, { say: 'the dollhouse', labelY: 1.52 });
  // the doll: dress, arms, legs, a round face and pigtails
  const doll = K.G(r, -2.95, 0, -3.55, -0.3);
  const dressM = M('#ef6aa0', { r: 0.85 }), hairM = M('#7a4a2a', { r: 0.9 });
  for (const s of [-1, 1]) { K.C(doll, 0.017, 0.015, 0.09, skinM, s * 0.03, 0.0, 0, 8); K.RB(doll, 0.035, 0.025, 0.05, 0.01, M('#c0392b'), s * 0.03, 0, 0.01); }
  K.C(doll, 0.045, 0.075, 0.12, dressM, 0, 0.085, 0, 14);
  for (const s of [-1, 1]) { const a = K.C(doll, 0.014, 0.012, 0.09, skinM, 0, 0, 0, 8); a.position.set(s * 0.06, 0.16, 0.01); a.rotation.z = s * 0.45; }
  K.S(doll, 0.065, skinM, 0, 0.27, 0, 1, 1, 0.95, 16);
  K.S(doll, 0.069, hairM, 0, 0.29, -0.012, 1, 0.9, 0.92, 16);
  for (const s of [-1, 1]) { K.S(doll, 0.028, hairM, s * 0.075, 0.25, -0.01, 0.8, 1.2, 0.8, 10); K.S(doll, 0.009, black, s * 0.022, 0.275, 0.059, 1, 1, 0.5, 6); K.S(doll, 0.01, M('#ff9aa8'), s * 0.038, 0.252, 0.054, 1, 0.6, 0.4, 6); }
  K.T(doll, 0.016, 0.003, M('#b03a48'), 0, 0.245, 0.062, PI, PI, 0);
  done(doll);
  R.add('pr_doll', 'doll', doll, { take: A.take(doll, V3(-4.02, 0.578, -4.1), { labels: ['Put the doll in the dollhouse', 'Take the doll out'], rot: { x: 0, y: 0, z: 0 },
    needs: () => byId('pr_dollhouse').st.open, needsMsg: 'dollhouse' }) }, { say: 'the doll' });

  // ---------- rocking horse: it rocks on its runners (pivot at the centre of the curve)
  const hg = K.G(r, -2.2, 0, -2.75, 0.4);
  const rk = K.G(hg, 0, 0.62, 0), hb = K.G(rk, 0, -0.62, 0);
  const horseM = M('#f4ead8', { r: 0.55 }), maneM = M('#6b4226', { r: 0.9 });
  for (const s of [-1, 1]) { const rn = K.T(hb, 0.6, 0.018, woodD, 0, 0.62, s * 0.13, 1.2); rn.rotation.z = -PI / 2 - 0.6; }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const lg = K.C(hb, 0.016, 0.016, 0.34, woodD, 0, 0, 0, 8); lg.position.set(sx * 0.19, 0.24, sz * 0.105); lg.rotation.set(sz * 0.12, 0, sx * 0.18); }
  K.S(hb, 0.13, horseM, 0, 0.45, 0, 1.75, 0.85, 0.78, 18);
  const nk = K.C(hb, 0.055, 0.07, 0.24, horseM, 0, 0, 0, 12); nk.position.set(0.2, 0.56, 0); nk.rotation.z = -0.55;
  K.S(hb, 0.075, horseM, 0.3, 0.68, 0, 1.45, 0.82, 0.82, 14);
  K.S(hb, 0.04, M('#e8d6bc'), 0.4, 0.66, 0, 1, 0.9, 1, 10);
  for (const s of [-1, 1]) { K.S(hb, 0.012, black, 0.31, 0.71, s * 0.055, 1, 1, 1, 6); const ear = K.C(hb, 0.001, 0.016, 0.05, horseM, 0, 0, 0, 6); ear.position.set(0.25, 0.76, s * 0.03); ear.rotation.z = -0.3; }
  const mane = K.RB(hb, 0.2, 0.05, 0.03, 0.012, maneM, 0, 0, 0); mane.position.set(0.17, 0.66, 0); mane.rotation.z = -0.95;
  const tail = K.C(hb, 0.02, 0.035, 0.18, maneM, 0, 0, 0, 8); tail.position.set(-0.25, 0.42, 0); tail.rotation.z = -0.5;
  K.RB(hb, 0.15, 0.03, 0.2, 0.012, M('#d9534f', { r: 0.6 }), 0.01, 0.55, 0);
  rod(hb, 0.012, 0.2, woodD, 0.27, 0.72, 0, 'z');
  nest(rk);
  done(hg);
  R.add('pr_horse', 'rocking-horse', hg, { rock: A.once('Rock the horse', (o, eng) => wiggle(eng, rk, 'z', 0.2, 6, 260), { s: 'swing' }) }, { say: 'the rocking horse' });

  // ---------- toy shelf with cubbies (back wall, centre): fabric bins below, toys on the shelves and on top
  const SX = 0, SZ = -4.27, SW = 3.4, SD = 0.36, CW = SW / 4;
  const sh = K.G(deco, SX, 0, SZ);
  K.Bs(sh, SW, 0.03, SD, lacq, 0, 0, 0); K.Bs(sh, SW, 0.03, SD, lacq, 0, 1.19, 0);
  for (const y of [0.4, 0.8]) K.Bs(sh, SW, 0.025, SD, lacq, 0, y, 0);
  for (let i = 0; i <= 4; i++) K.Bs(sh, 0.025, 1.22, SD, lacq, -SW / 2 + i * CW, 0, 0);
  K.Bs(sh, SW, 1.22, 0.012, M('#dfeefa', { r: 0.8 }), 0, 0, -SD / 2 + 0.006);
  const cell = i => SX - SW / 2 + CW / 2 + i * CW;   // centre x of cubby column i
  const binCols = ['#26a69a', '#ef6f6c', '#f2b134', '#9b7fd1'];
  const binOne = (p, c) => {
    const bm = fabric(c), bd = fabric(new THREE.Color(c).multiplyScalar(0.8).getStyle());
    K.Bs(p, 0.76, 0.012, 0.31, bd, 0, 0, 0);
    K.Bs(p, 0.76, 0.33, 0.012, bm, 0, 0, 0.15); K.Bs(p, 0.76, 0.33, 0.012, bd, 0, 0, -0.15);
    for (const s of [-1, 1]) K.Bs(p, 0.012, 0.33, 0.31, bd, s * 0.375, 0, 0);
    K.RB(p, 0.14, 0.035, 0.006, 0.012, black, 0, 0.25, 0.157);
  };
  for (let i = 0; i < 4; i++) if (i !== 1) binOne(K.G(sh, cell(i), 0.035, 0.02), binCols[i]);
  const bin = K.G(r, cell(1), 0.035, SZ + 0.02);
  binOne(bin, binCols[1]);
  done(bin);
  R.add('pr_bin', 'storage-bin', bin, { pull: A.slide(bin, 'z', 0.24, { labels: ['Pull out the bin', 'Push the bin back'], s: 'drawer' }) }, { say: 'the storage bin' });

  // middle row: jack-in-the-box clown, stacking rings, helicopter, spaceship
  const ROW1 = 0.425, ROW2 = 0.825, TOP = 1.22, FZ = SZ + 0.02;
  // jack-in-the-box: turn the handle and the clown pops out of the box
  const jb = K.G(r, cell(0) - 0.12, ROW1, FZ, 0.3);
  const boxArt = art('jbox', '#1e88e5', (g, w, h) => { for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) rect(g, i * w / 4, j * h / 4, w / 4, h / 4, '#fdd835'); circ(g, w / 2, h / 2, w * 0.22, '#e53935'); }, { w: 64, h: 64 });
  K.Bs(jb, 0.18, 0.18, 0.18, boxArt, 0, 0, 0);
  const crank = K.G(jb, 0.095, 0.09, 0); rod(crank, 0.006, 0.03, chromeM, 0.015, 0, 0, 'x'); rod(crank, 0.005, 0.06, chromeM, 0.03, -0.03, 0, 'y'); K.S(crank, 0.012, red, 0.03, -0.06, 0, 1, 1, 1, 8); nest(crank);
  const lid = K.G(jb, 0, 0.18, -0.09); K.Bs(lid, 0.185, 0.015, 0.185, boxArt, 0, 0, 0.09); nest(lid);
  const clown = K.G(jb, 0, 0.02, 0);
  for (let i = 0; i < 5; i++) K.T(clown, 0.04, 0.008, chromeM, 0, 0.03 + i * 0.022, 0, PI * 2, PI / 2, 0);
  K.C(clown, 0.05, 0.035, 0.06, M('#8e24aa', { r: 0.8 }), 0, 0.12, 0, 12);
  K.T(clown, 0.05, 0.016, M('#ffffff', { r: 0.9 }), 0, 0.185, 0, PI * 2, PI / 2, 0);
  K.S(clown, 0.045, M('#ffffff', { r: 0.5 }), 0, 0.225, 0, 1, 1, 1, 14);
  K.S(clown, 0.012, red, 0, 0.222, 0.045, 1, 1, 1, 8);
  for (const s of [-1, 1]) { K.S(clown, 0.006, black, s * 0.016, 0.238, 0.04, 1, 1, 0.5, 6); K.S(clown, 0.026, M('#fb8c00', { r: 0.95 }), s * 0.045, 0.24, -0.005, 1, 1, 1, 10); }
  K.T(clown, 0.016, 0.004, red, 0, 0.205, 0.04, PI, PI, 0);
  const hatC = K.C(clown, 0.002, 0.032, 0.07, yellow, 0, 0.265, 0, 10); K.S(clown, 0.01, red, 0, 0.34, 0, 1, 1, 1, 6);
  clown.scale.set(1, 0.05, 1); clown.visible = true;
  nest(clown);
  done(jb);
  const jbOpen = (v, eng, opts) => {
    tw(eng, lid.rotation, { x: v ? -1.9 : 0 }, 250, opts);
    tw(eng, clown.scale, { y: v ? 1 : 0.05 }, v ? 260 : 220, opts);
  };
  R.add('pr_clown', 'clown', jb, { turn: { type: 'toggle', labels: ['Turn the handle', 'Push the clown back in'], full: true,
    apply(v, ob, eng, opts) {
      if (!v) { snd(eng, opts, 'click'); jbOpen(false, eng, opts); return; }
      if (!eng || opts.instant) { jbOpen(true, eng, opts); return; }
      sound.one('tick'); eng.tween(crank.rotation, { x: crank.rotation.x + PI * 4 }, 900, () => { sound.one('boing'); jbOpen(true, eng, opts); wiggle(eng, clown, 'z', 0.25, 4, 90); });
    } } }, { say: 'the clown', labelY: ROW1 + 0.42 });

  // stacking rings: big to small on a pole; take them off and put them back
  const sr = K.G(r, cell(1), ROW1, FZ);
  K.C(sr, 0.075, 0.08, 0.03, woodM, 0, 0, 0, 16); K.C(sr, 0.012, 0.012, 0.27, woodM, 0, 0.03, 0, 8); K.S(sr, 0.025, red, 0, 0.3, 0, 1, 1, 1, 10);
  const ringCols = [red, orange, yellow, green, blue];
  const rings = ringCols.map((m, i) => { const t = K.T(sr, 0.064 - i * 0.008, 0.022 - i * 0.002, m, 0, 0.055 + i * 0.044, 0, PI * 2, PI / 2, 0); return keep(t); });
  const ringHome = rings.map(t => t.position.clone());
  const ringOff = [[-0.3, 0.05], [0.3, 0.05], [-0.17, -0.06], [0.17, -0.06], [0.16, 0.09]].map(([x, z], i) => V3(x, 0.022 - i * 0.002, z));
  done(sr);
  R.add('pr_rings', 'stacking-rings', sr, { stack: { type: 'toggle', labels: ['Take the rings off', 'Stack the rings'], full: true,
    apply(v, ob, eng, opts) { snd(eng, opts, 'pop'); rings.forEach((t, i) => { const q = v ? ringOff[i] : ringHome[i]; if (!eng || opts.instant) t.position.copy(q); else setTimeout(() => eng.tween(t.position, { x: q.x, y: q.y, z: q.z }, 260), (v ? 4 - i : i) * 110); }); } } }, { say: 'the stacking rings' });

  // helicopter: the blades spin and it lifts off
  const hl = K.G(r, cell(2), ROW1, FZ, 0.35);
  const heliM = P('#f4511e');
  K.S(hl, 0.075, heliM, 0, 0.1, 0, 1.25, 0.9, 0.85, 16);
  K.S(hl, 0.05, P('#bfe6ff', { r: 0.15 }), 0.055, 0.115, 0, 0.9, 0.8, 0.85, 12);
  const boom = K.C(hl, 0.025, 0.012, 0.16, heliM, 0, 0, 0, 10); boom.position.set(-0.15, 0.115, 0); boom.rotation.z = PI / 2;
  K.Bs(hl, 0.012, 0.06, 0.04, heliM, -0.23, 0.1, 0);
  for (const s of [-1, 1]) { rod(hl, 0.006, 0.17, black, 0, 0.018, s * 0.05, 'x'); for (const x of [-0.04, 0.04]) K.C(hl, 0.004, 0.004, 0.03, black, x, 0.018, s * 0.05, 6); }
  K.C(hl, 0.012, 0.012, 0.04, black, 0, 0.165, 0, 8);
  const blades = K.G(hl, 0, 0.205, 0); for (const a of [0, PI / 2]) { const b = K.Bs(blades, 0.3, 0.004, 0.025, black, 0, 0, 0); b.rotation.y = a; } nest(blades);
  const tailR = K.G(hl, -0.235, 0.13, 0.025); K.Bs(tailR, 0.07, 0.006, 0.004, black, 0, 0, 0); nest(tailR);
  done(hl);
  let heliSpin = 0;
  R.tick(dt => { if (heliSpin > 0) { heliSpin -= dt; blades.rotation.y += dt * 30; tailR.rotation.z += dt * 40; } });
  R.add('pr_heli', 'helicopter', hl, { fly: A.once('Fly the helicopter', (o, eng) => { if (!eng) return; heliSpin = 2.4; seq(eng, [[hl.position, { y: ROW1 + 0.12 }, 700], [hl.position, { y: ROW1 + 0.12 }, 600], [hl.position, { y: ROW1 }, 700]]); }, { s: 'buzz' }) }, { say: 'the helicopter' });

  // spaceship: a flying saucer with a dome and lights
  const ssp = K.G(r, cell(3), ROW1, FZ);
  K.C(ssp, 0.05, 0.06, 0.03, grey, 0, 0, 0, 14);
  K.S(ssp, 0.15, P('#b0bec5', { mt: 0.5, r: 0.3 }), 0, 0.075, 0, 1, 0.28, 1, 20);
  K.S(ssp, 0.07, K.m('#9be7ff', { o: 0.55, r: 0.05 }), 0, 0.105, 0, 1, 0.85, 1, 14);
  const alien = K.S(ssp, 0.03, P('#7ed957'), 0, 0.12, 0, 1, 1.1, 1, 10);
  for (let i = 0; i < 8; i++) { const a = i * PI / 4; K.S(ssp, 0.011, M(['#fdd835', '#e53935', '#26a69a'][i % 3], { e: ['#fdd835', '#e53935', '#26a69a'][i % 3], ei: 0.6 }), Math.cos(a) * 0.125, 0.07, Math.sin(a) * 0.125, 1, 1, 1, 6); }
  done(ssp);
  R.add('pr_spaceship', 'spaceship', ssp, { fly: A.once('Fly the spaceship', (o, eng) => { if (!eng) return; seq(eng, [[ssp.position, { y: ROW1 + 0.1 }, 500], [ssp.rotation, { y: ssp.rotation.y + PI * 2 }, 700], [ssp.position, { y: ROW1 }, 500]]); }, { s: 'zip' }) }, { say: 'the spaceship' });

  // top row: a jar of marbles, a kaleidoscope and a yo-yo, a spinning top and a rattle, goody bags
  const mj = K.G(r, cell(0) - 0.05, ROW2, FZ);
  K.C(mj, 0.075, 0.075, 0.17, K.m('#e8f6ff', { o: 0.3, r: 0.05 }), 0, 0, 0, 16);
  K.C(mj, 0.078, 0.078, 0.03, red, 0, 0.17, 0, 16);
  const mCols = ['#1e88e5', '#e53935', '#43a047', '#fdd835', '#8e24aa', '#26a69a', '#fb8c00'].map(c => P(c, { r: 0.12 }));
  for (let i = 0; i < 26; i++) { const a = i * 2.4, rr = 0.025 + (i % 3) * 0.017, y = 0.018 + Math.floor(i / 6) * 0.03; K.S(mj, 0.016, mCols[i % 7], Math.cos(a) * rr, y, Math.sin(a) * rr, 1, 1, 1, 8); }
  for (const [x, z, k] of [[0.17, 0.02, 1], [0.12, -0.04, 2]]) K.S(mj, 0.016, mCols[k], x, 0.016, z, 1, 1, 1, 8);
  const loose = keep(K.S(mj, 0.016, mCols[0], 0.13, 0.016, 0.07, 1, 1, 1, 8));
  done(mj);
  R.add('pr_marbles', 'marbles', mj, { roll: A.once('Roll a marble', (o, eng) => { if (eng) seq(eng, [[loose.position, { x: 0.3 }, 450], [loose.position, { x: 0.13 }, 600]]); }, { s: 'tick' }) }, { say: 'the marbles' });
  const kl = K.G(r, cell(1) - 0.12, ROW2, FZ + 0.02, 0.25);
  const klM = art('kaleido', '#7b3fa0', (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = ['#fdd835', '#26a69a', '#f06292', '#1e88e5'][i % 4]; g.beginPath(); g.moveTo(i * 8, 0); g.lineTo(i * 8 + 4, h); g.lineTo(i * 8 + 8, 0); g.fill(); } }, { w: 64, h: 32 });
  const klT = K.G(kl, 0, 0.04, 0);
  rod(klT, 0.035, 0.26, klM, 0, 0, 0, 'x', 14); rod(klT, 0.04, 0.03, goldM, 0.13, 0, 0, 'x', 14); rod(klT, 0.03, 0.02, black, -0.135, 0, 0, 'x', 12);
  rod(klT, 0.036, 0.005, K.m('#d6f0ff', { o: 0.6 }), 0.147, 0, 0, 'x', 12);
  nest(klT);
  K.Bs(kl, 0.04, 0.006, 0.05, woodD, -0.08, 0, 0); K.Bs(kl, 0.04, 0.006, 0.05, woodD, 0.08, 0, 0);
  done(kl);
  R.add('pr_kaleido', 'kaleidoscope', kl, { turn: A.once('Turn the kaleidoscope', (o, eng) => { if (eng) eng.tween(klT.rotation, { x: klT.rotation.x + PI * 2 }, 1200); }, { s: 'chime' }) }, { say: 'the kaleidoscope' });
  const yy = K.G(r, cell(1) + 0.2, ROW2 + 0.36, FZ + 0.06);
  K.C(yy, 0.012, 0.012, 0.01, chromeM, 0, -0.008, 0, 8);
  const ys = K.G(yy); K.C(ys, 0.0025, 0.0025, 1, M('#ffffff'), 0, -1, 0, 4); ys.scale.y = 0.06; nest(ys);
  const yb = K.G(yy, 0, -0.1, 0);
  for (const s of [-1, 1]) rod(yb, 0.045, 0.016, s < 0 ? red : P('#ff7043'), 0, 0, s * 0.012, 'z', 18);
  rod(yb, 0.012, 0.012, white, 0, 0, 0, 'z', 8);
  nest(yb);
  done(yy);
  const yoyo = (eng, y, ms) => { eng.tween(yb.position, { y }, ms); eng.tween(ys.scale, { y: -y - 0.04 }, ms); };
  R.add('pr_yoyo', 'yo-yo', yy, { play: A.once('Play with the yo-yo', (o, eng) => {
    if (!eng) return; let k = 0;
    const go = () => { if (k++ >= 4) return; yoyo(eng, k % 2 ? -0.3 : -0.1, 380); setTimeout(go, 400); };
    go(); eng.tween(yb.rotation, { z: yb.rotation.z + PI * 8 }, 1600);
  }, { s: 'whoosh' }) }, { say: 'the yo-yo' });
  const tp = K.G(r, cell(2) - 0.14, ROW2, FZ + 0.02);
  const tpB = K.G(tp, 0, 0, 0);
  const topM = art('top', '#ffffff', (g, w, h) => { for (let i = 0; i < 6; i++) { g.fillStyle = ['#e53935', '#fdd835', '#1e88e5'][i % 3]; g.fillRect(i * w / 6, 0, w / 6, h); } }, { w: 96, h: 16 });
  K.C(tpB, 0.002, 0.07, 0.07, topM, 0, 0.005, 0, 18);
  K.C(tpB, 0.07, 0.05, 0.03, topM, 0, 0.075, 0, 18);
  K.C(tpB, 0.008, 0.008, 0.05, woodD, 0, 0.105, 0, 8);
  nest(tpB);
  done(tp);
  R.add('pr_top', 'spinning-top', tp, { spin: A.once('Spin the top', (o, eng) => { if (!eng) return; eng.tween(tpB.rotation, { y: tpB.rotation.y + PI * 16 }, 2400); wiggle(eng, tpB, 'x', 0.08, 8, 150); }, { s: 'zip' }) }, { say: 'the spinning top' });
  const rt = K.G(r, cell(2) + 0.16, ROW2, FZ + 0.03, -0.6);
  const rtB = K.G(rt, 0, 0.0, 0);
  const hd = K.C(rtB, 0.014, 0.014, 0.12, P('#f8bbd0'), 0, 0, 0, 10); hd.position.set(0, 0.022, 0); hd.rotation.z = PI / 2;
  K.S(rtB, 0.05, P('#ffd54f'), 0.1, 0.05, 0, 1, 1, 1, 14); K.T(rtB, 0.035, 0.009, P('#4fc3f7'), 0.1, 0.05, 0, PI * 2, PI / 2, 0);
  K.S(rtB, 0.02, P('#f06292'), -0.065, 0.022, 0, 1, 1, 1, 10);
  nest(rtB);
  done(rt);
  R.add('pr_rattle', 'rattle', rt, { shake: A.once('Shake the rattle', (o, eng) => wiggle(eng, rtB, 'y', 0.35, 6, 80), { s: 'rattle' }) }, { say: 'the rattle' });
  const gb = K.G(r, cell(3), ROW2, FZ);
  const goody = (x, c, ry, picCol) => {
    const g = K.G(gb, x, 0, 0, ry);
    K.Bs(g, 0.14, 0.18, 0.08, art('goody' + c, c, (gg, w, h) => { for (let i = 0; i < 9; i++) circ(gg, (i * 23) % w, (i * 37) % h, 5, '#ffffff'); circ(gg, w / 2, h * 0.55, 13, picCol); }, { w: 48, h: 64 }), 0, 0, 0);
    for (const s of [-1, 1]) { const tie = K.T(g, 0.025, 0.004, picCol === '#fdd835' ? red : yellow, s * 0.03, 0.18, 0, PI, 0, 0); tie.rotation.z = s * 0.2; }
    K.S(g, 0.016, P(picCol), 0.02, 0.2, 0.01, 1, 1, 1, 8); K.S(g, 0.014, P('#ff7043'), -0.03, 0.195, -0.01, 1, 1, 1, 8);
  };
  goody(-0.16, '#7e57c2', 0.1, '#fdd835'); goody(0.02, '#26a69a', -0.15, '#f06292'); goody(0.2, '#ef5350', 0.2, '#fdd835');
  done(gb);
  R.add('pr_goody', 'goody-bag', gb, {}, { say: 'the goody bags' });

  // on top of the shelf: a trophy, a medal on its stand, a dragon and a rocket
  const tr = K.G(r, cell(0) - 0.1, TOP, FZ);
  K.B(tr, 0.12, 0.05, 0.12, woodD, 0, 0, 0); K.B(tr, 0.09, 0.04, 0.09, M('#3e3e44'), 0, 0.05, 0);
  K.Bs(tr, 0.07, 0.02, 0.002, M('#d8c28a', { mt: 0.6 }), 0, 0.012, 0.061);
  K.C(tr, 0.012, 0.02, 0.07, goldM, 0, 0.09, 0, 10);
  mesh(tr, new THREE.LatheGeometry([[0.0, 0], [0.02, 0.005], [0.05, 0.04], [0.065, 0.1], [0.068, 0.12], [0.06, 0.12]].map(([x, y]) => new THREE.Vector2(x, y)), 18), goldM, 0, 0.16, 0);
  for (const s of [-1, 1]) { const hnd = K.T(tr, 0.028, 0.006, goldM, s * 0.07, 0.235, 0, PI, 0, 0); hnd.rotation.z = -s * PI / 2; }
  done(tr);
  R.add('pr_trophy', 'trophy', tr, { lift: A.once('Hold up the trophy', (o, eng) => bob(eng, tr, 0.08, 2, 220), { s: 'fanfare' }) }, { say: 'the trophy' });
  const md = K.G(r, cell(0) + 0.22, TOP, FZ + 0.02);
  K.Bs(md, 0.12, 0.012, 0.07, woodD, 0, 0, 0); rod(md, 0.004, 0.2, woodD, -0.045, 0.1, -0.02, 'y'); rod(md, 0.004, 0.2, woodD, 0.045, 0.1, -0.02, 'y'); rod(md, 0.004, 0.1, woodD, 0, 0.2, -0.02, 'x');
  for (const s of [-1, 1]) { const rb = K.Bs(md, 0.022, 0.12, 0.003, M(s < 0 ? '#1e88e5' : '#e53935', { r: 0.9 }), 0, 0, 0); rb.position.set(s * 0.014, 0.14, -0.012); rb.rotation.z = s * 0.28; }
  rod(md, 0.034, 0.008, goldM, 0, 0.085, -0.008, 'z', 18); K.Bs(md, 0.022, 0.022, 0.003, M('#c99a2e', { mt: 0.8 }), 0, 0.074, -0.003);
  done(md);
  R.add('pr_medal', 'medal', md, {}, { say: 'the medal' });
  const dr = K.G(r, cell(2) - 0.15, TOP, FZ + 0.04, 0.4);
  const dragM = P('#7cb342'), bellyM = P('#ffe082'), wingM = M('#ab47bc', { r: 0.6, side: true });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.C(dr, 0.02, 0.022, 0.07, dragM, sx * 0.06, 0, sz * 0.04, 8);
  K.S(dr, 0.075, dragM, 0, 0.1, 0, 1.4, 0.9, 0.85, 14); K.S(dr, 0.055, bellyM, 0.04, 0.09, 0, 1.2, 0.8, 0.7, 12);
  const dn = K.C(dr, 0.03, 0.04, 0.1, dragM, 0, 0, 0, 10); dn.position.set(0.1, 0.16, 0); dn.rotation.z = -0.6;
  K.S(dr, 0.045, dragM, 0.15, 0.22, 0, 1.4, 0.9, 0.9, 12);
  for (const s of [-1, 1]) { K.S(dr, 0.01, black, 0.17, 0.24, s * 0.03, 1, 1, 1, 6); const hn = K.C(dr, 0.001, 0.01, 0.035, bellyM, 0, 0, 0, 6); hn.position.set(0.13, 0.27, s * 0.02); hn.rotation.z = 0.5; }
  const dtl = K.C(dr, 0.035, 0.004, 0.17, dragM, 0, 0, 0, 8); dtl.position.set(-0.14, 0.08, 0); dtl.rotation.z = PI / 2 - 0.35;
  for (let i = 0; i < 4; i++) { const sp = K.C(dr, 0.001, 0.012, 0.025, P('#fb8c00'), 0, 0, 0, 4); sp.position.set(-0.04 + i * 0.035, 0.165 - Math.abs(i - 1.5) * 0.005, 0); }
  const wings = [];
  for (const s of [-1, 1]) { const wg = K.G(dr, -0.01, 0.14, s * 0.04); flat(wg, [[0, 0], [-0.04, 0.12], [-0.08, 0.06], [-0.1, 0.1], [-0.12, 0.02]], wingM, 0, 0, 0, 0.006, 0).rotation.y = s * PI / 2; wg.rotation.x = s * -0.5; nest(wg); wings.push(wg); }
  done(dr);
  R.add('pr_dragon', 'dragon', dr, { flap: A.once("Flap the dragon's wings", (o, eng) => { for (const wg of wings) wiggle(eng, wg, 'x', 0.35, 6, 140); }, { s: 'whoosh' }) }, { say: 'the dragon' });
  const rkt = K.G(r, cell(3) + 0.05, TOP, FZ);
  const rktB = K.G(rkt);
  for (let i = 0; i < 3; i++) { const fn = K.Bs(rktB, 0.005, 0.1, 0.07, red, 0, 0, 0); const a = i * PI * 2 / 3; fn.position.set(Math.cos(a) * 0.05, 0.05, Math.sin(a) * 0.05); fn.rotation.y = -a; }
  K.C(rktB, 0.035, 0.042, 0.05, grey, 0, 0, 0, 12);
  K.C(rktB, 0.045, 0.045, 0.22, white, 0, 0.04, 0, 16);
  K.C(rktB, 0.001, 0.045, 0.12, red, 0, 0.26, 0, 16);
  rod(rktB, 0.022, 0.006, P('#4fc3f7', { r: 0.1 }), 0, 0.19, 0.043, 'z', 12); K.T(rktB, 0.022, 0.005, grey, 0, 0.19, 0.045, PI * 2, 0, 0);
  const flame = K.C(rktB, 0.03, 0.001, 0.09, K.m('#ffb74d', { e: '#ff7043', ei: 1.2 }), 0, -0.09, 0, 10); flame.rotation.x = PI; flame.position.y = -0.045; keep(flame); flame.visible = false;
  nest(rktB);
  done(rkt);
  R.add('pr_rocket', 'rocket', rkt, { launch: A.once('Launch the rocket', (o, eng) => {
    if (!eng) return; flame.visible = true;
    seq(eng, [[rktB.position, { y: 0.02 }, 400], [rktB.position, { y: 0.9 }, 900], [rktB.position, { y: 0 }, 900]]);
    setTimeout(() => { flame.visible = false; }, 2200);
  }, { s: 'whoosh' }) }, { say: 'the rocket' });

  // ---------- sticker chart and the whistle on its hook (back wall, above the shelf)
  const ch = K.G(r, -0.95, 1.45, -D / 2 + 0.012);
  const chartM = art('chart', '#ffffff', (g, w, h) => {
    rect(g, 0, 0, w, 26, '#26a69a');
    for (let i = 0; i < 5; i++) { circ(g, 64 + i * 34, 13, 8, '#ffffff'); }
    const icon = (k, y) => {
      if (k === 0) { rect(g, 14, y - 2, 30, 5, '#1e88e5'); rect(g, 38, y - 7, 8, 8, '#ffffff'); g.strokeStyle = '#bbb'; g.lineWidth = 1; g.strokeRect(38, y - 7, 8, 8); }
      if (k === 1) { rect(g, 12, y - 4, 34, 10, '#f06292'); rect(g, 12, y - 10, 10, 8, '#ffffff'); }
      if (k === 2) { rect(g, 14, y - 8, 28, 16, '#f2b134'); rect(g, 20, y - 12, 8, 6, '#e53935'); circ(g, 34, y - 10, 4, '#1e88e5'); }
      if (k === 3) { circ(g, 29, y, 10, '#ffffff'); g.strokeStyle = '#999'; g.lineWidth = 2; g.beginPath(); g.arc(29, y, 10, 0, PI * 2); g.stroke(); circ(g, 29, y, 5, '#fb8c00'); }
    };
    g.strokeStyle = '#d0d7de'; g.lineWidth = 2;
    for (let j = 0; j < 4; j++) { const y = 46 + j * 30; icon(j, y); for (let i = 0; i < 5; i++) g.strokeRect(50 + i * 34, y - 13, 28, 26); }
    const st = (x, y) => { g.fillStyle = '#fdd835'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -PI / 2 + i * PI / 5, rr = i % 2 ? 5 : 11; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.closePath(); g.fill(); };
    for (const [i, j] of [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [0, 2], [2, 2], [3, 2], [0, 3]]) st(64 + i * 34, 46 + j * 30);
  }, { w: 224, h: 160 });
  K.RB(ch, 0.74, 0.54, 0.012, 0.01, M('#f2b134'), 0, 0, 0);
  K.Bs(ch, 0.7, 0.5, 0.004, chartM, 0, 0.02, 0.008);
  const newStar = flat(ch, star5(0.026, 0.012), P('#fdd835', { r: 0.5 }), -0.35 + (50 + 1 * 34 + 14) / 224 * 0.7, 0.52 - (46 + 3 * 30) / 160 * 0.5, 0.013, 0.004, 0);
  keep(newStar); newStar.visible = false;
  done(ch);
  R.add('pr_chart', 'sticker-chart', ch, {}, { say: 'the sticker chart', front: V3(0, 0, 1) });
  const ws = K.G(r, -0.32, 1.5, -D / 2 + 0.02);
  K.C(ws, 0.008, 0.008, 0.03, chromeM, 0, 0, 0, 6).rotation.x = PI / 2;
  K.T(ws, 0.09, 0.004, M('#e53935', { r: 0.9 }), 0, -0.09, 0.02, PI * 2, 0, 0);
  const wb = K.G(ws, 0, -0.2, 0.035);
  K.C(wb, 0.028, 0.028, 0.04, silverM, 0, 0, 0, 14).rotation.x = PI / 2;
  K.Bs(wb, 0.05, 0.018, 0.04, silverM, 0.035, 0.006, 0);
  K.T(wb, 0.012, 0.003, silverM, -0.028, 0.03, 0, PI * 2, 0, 0);
  nest(wb);
  done(ws);
  R.add('pr_whistle', 'whistle', ws, { blow: A.once('Blow the whistle', (o, eng) => wiggle(eng, wb, 'z', 0.2, 3, 90), { s: 'whistle' }) }, { say: 'the whistle', front: V3(0.2, 0.2, 1) });

  // ---------- puppet theater (back right) with a frog puppet in the window
  const pt = K.G(deco, 3.35, 0, -4.1);
  const ptM = M('#4e7fc4', { r: 0.6 }), curtM = M('#c62828', { r: 0.95 });
  K.Bs(pt, 1.15, 0.92, 0.3, ptM, 0, 0, 0);
  for (const s of [-1, 1]) K.Bs(pt, 0.16, 0.55, 0.3, ptM, s * 0.495, 0.92, 0);
  K.Bs(pt, 1.15, 0.24, 0.3, ptM, 0, 1.47, 0);
  K.Bs(pt, 0.85, 0.55, 0.02, M('#1c2a44', { r: 0.9 }), 0, 0.92, -0.13);
  K.Bs(pt, 1.19, 0.05, 0.34, M('#f2c23c', { r: 0.5 }), 0, 0.9, 0);
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) K.RB(pt, 0.07, 0.5, 0.03, 0.012, curtM, s * (0.39 - i * 0.055), 0.95, 0.12 + (i % 2) * 0.012);
  for (let i = 0; i < 7; i++) K.S(pt, 0.065, curtM, -0.39 + i * 0.13, 1.47, 0.13, 1, 0.75, 0.4, 10);
  K.Bs(pt, 0.9, 0.18, 0.006, art('ptsign', '#fdf6e3', (g, w, h) => { for (let i = 0; i < 5; i++) { g.fillStyle = ['#e53935', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'][i]; g.beginPath(); for (let k = 0; k < 10; k++) { const a = -PI / 2 + k * PI / 5, rr = k % 2 ? 6 : 13; g.lineTo(18 + i * 31 + Math.cos(a) * rr, h / 2 + Math.sin(a) * rr); } g.closePath(); g.fill(); } }, { w: 160, h: 32 }), 0, 1.5, 0.152);
  for (let i = 0; i < 4; i++) K.S(pt, 0.045, P(['#fdd835', '#43a047', '#e53935', '#1e88e5'][i], { r: 0.8 }), -0.42 + i * 0.28, 0.45, 0.16, 1, 1, 0.3, 10);
  const pp = K.G(r, 3.35, 0.9, -4.02);
  const frogM = M('#66bb6a', { r: 0.9 });
  K.C(pp, 0.07, 0.085, 0.16, frogM, 0, -0.02, 0, 14);
  K.S(pp, 0.085, frogM, 0, 0.2, 0, 1.15, 0.8, 0.95, 16);
  for (const s of [-1, 1]) { K.S(pp, 0.035, M('#ffffff', { r: 0.5 }), s * 0.045, 0.27, 0.035, 1, 1, 1, 10); K.S(pp, 0.016, black, s * 0.045, 0.272, 0.064, 1, 1, 0.6, 8); const arm = K.C(pp, 0.018, 0.018, 0.09, frogM, 0, 0, 0, 8); arm.position.set(s * 0.085, 0.09, 0.02); arm.rotation.z = s * 0.9; }
  K.T(pp, 0.05, 0.008, M('#ad1457'), 0, 0.185, 0.07, PI, PI, 0);
  K.T(pp, 0.04, 0.01, M('#f06292', { r: 0.9 }), 0, 0.16, 0.0, PI * 2, PI / 2, 0);
  done(pp);
  R.add('pr_puppet', 'puppet', pp, { hello: A.once('Make the puppet say hello', (o, eng) => { bob(eng, pp, 0.08, 2, 160); wiggle(eng, pp, 'z', 0.2, 4, 120); }, { s: 'squeak' }) }, { say: 'the puppet' });

  // ---------- robot and dinosaur on the floor in front of the shelf
  const rb = K.G(r, -0.85, 0, -3.45, 0.25);
  const rbB = K.G(rb);
  const robM = P('#90a4ae', { mt: 0.4, r: 0.35 }), robD = P('#546e7a', { mt: 0.4, r: 0.4 });
  for (const s of [-1, 1]) { K.RB(rbB, 0.06, 0.03, 0.09, 0.01, robD, s * 0.045, 0, 0.01); K.Bs(rbB, 0.035, 0.09, 0.035, robM, s * 0.045, 0.03, 0); }
  K.RB(rbB, 0.16, 0.14, 0.1, 0.02, robM, 0, 0.12, 0);
  K.Bs(rbB, 0.1, 0.07, 0.004, art('robot', '#37474f', (g, w, h) => { circ(g, 14, 14, 6, '#e53935'); circ(g, 34, 14, 6, '#fdd835'); rect(g, 8, 26, 36, 4, '#4fc3f7'); rect(g, 8, 34, 24, 4, '#4fc3f7'); }, { w: 48, h: 44 }), 0, 0.155, 0.051);
  for (const s of [-1, 1]) { const ar = K.C(rbB, 0.016, 0.016, 0.11, robD, 0, 0, 0, 8); ar.position.set(s * 0.1, 0.19, 0); ar.rotation.z = s * 0.25; K.T(rbB, 0.018, 0.006, robD, s * 0.115, 0.13, 0.0, PI * 1.4, 0, PI / 2); }
  K.C(rbB, 0.022, 0.022, 0.02, robD, 0, 0.26, 0, 10);
  K.RB(rbB, 0.13, 0.1, 0.1, 0.02, robM, 0, 0.28, 0);
  const eyeM = K.m('#7ff3ff', { e: '#46e6ff', ei: 0.35, r: 0.2 });
  for (const s of [-1, 1]) K.C(rbB, 0.017, 0.017, 0.01, eyeM, s * 0.03, 0.33, 0.051, 12).rotation.x = PI / 2;
  K.Bs(rbB, 0.06, 0.012, 0.004, M('#263238'), 0, 0.3, 0.051);
  K.C(rbB, 0.004, 0.004, 0.06, chromeM, 0, 0.38, 0, 6); K.S(rbB, 0.013, red, 0, 0.445, 0, 1, 1, 1, 8);
  const key = K.G(rbB, 0, 0.18, -0.055);
  rod(key, 0.005, 0.03, goldM, 0, 0, -0.015, 'z'); K.T(key, 0.022, 0.006, goldM, 0, 0.0, -0.035, PI * 2, 0, PI / 2);
  nest(key);
  nest(rbB);
  done(rb);
  R.add('pr_robot', 'robot', rb, { wind: A.once('Wind up the robot', (o, eng) => {
    if (!eng) return;
    eng.tween(key.rotation, { z: key.rotation.z + PI * 6 }, 900);
    eyeM.emissiveIntensity = 1.6;
    setTimeout(() => {
      seq(eng, [[rbB.position, { z: 0.35 }, 1300], [rbB.rotation, { y: PI }, 400], [rbB.position, { z: 0 }, 1300], [rbB.rotation, { y: 0 }, 400]]);
      wiggle(eng, rbB, 'z', 0.08, 16, 105);
      setTimeout(() => { eyeM.emissiveIntensity = 0.35; }, 3500);
    }, 900);
  }, { s: 'key' }) }, { say: 'the robot' });

  const dn0 = K.G(r, 1.05, 0, -3.5, -0.45);
  const dinoM = P('#4caf50', { r: 0.5 }), dinoB = P('#c5e1a5', { r: 0.6 });
  for (const s of [-1, 1]) { K.C(dn0, 0.04, 0.035, 0.12, dinoM, -0.02, 0, s * 0.055, 10); K.RB(dn0, 0.08, 0.025, 0.06, 0.01, dinoM, 0.0, 0, s * 0.055); }
  K.S(dn0, 0.11, dinoM, -0.02, 0.18, 0, 1.25, 0.95, 0.78, 16);
  K.S(dn0, 0.08, dinoB, 0.03, 0.17, 0, 1.05, 0.95, 0.6, 12);
  const dtail = K.C(dn0, 0.07, 0.008, 0.28, dinoM, 0, 0, 0, 12); dtail.position.set(-0.2, 0.13, 0); dtail.rotation.z = PI / 2 + 0.35;
  for (const s of [-1, 1]) { const arm = K.C(dn0, 0.012, 0.01, 0.06, dinoM, 0, 0, 0, 6); arm.position.set(0.1, 0.2, s * 0.05); arm.rotation.z = -1.1; }
  const dneck = K.C(dn0, 0.055, 0.065, 0.1, dinoM, 0, 0, 0, 12); dneck.position.set(0.07, 0.28, 0); dneck.rotation.z = -0.4;
  const head = K.G(dn0, 0.12, 0.33, 0);
  K.RB(head, 0.15, 0.07, 0.1, 0.03, dinoM, 0.03, 0, 0);
  for (const s of [-1, 1]) { K.S(head, 0.014, M('#ffffff'), 0.03, 0.06, s * 0.045, 1, 1, 1, 8); K.S(head, 0.008, black, 0.036, 0.062, s * 0.052, 1, 1, 1, 6); }
  for (let i = 0; i < 4; i++) K.C(head, 0.001, 0.007, 0.014, M('#ffffff'), 0.06 + i * 0.022, -0.012, 0.03, 4).rotation.x = PI;
  const jaw = K.G(head, -0.03, 0.0, 0); K.RB(jaw, 0.12, 0.03, 0.085, 0.012, dinoM, 0.07, -0.025, 0); nest(jaw);
  for (let i = 0; i < 5; i++) { const pl = K.C(dn0, 0.001, 0.02, 0.04, P('#fb8c00'), 0, 0, 0, 4); pl.position.set(-0.14 + i * 0.05, 0.27 - Math.abs(i - 1.5) * 0.02, 0); }
  nest(head);
  done(dn0);
  R.add('pr_dino', 'dinosaur', dn0, { roar: A.once('Make the dinosaur roar', (o, eng) => {
    if (!eng) return; seq(eng, [[jaw.rotation, { z: -0.6 }, 200], [jaw.rotation, { z: -0.6 }, 700], [jaw.rotation, { z: 0 }, 250]]); wiggle(eng, head, 'y', 0.25, 4, 140);
  }, { s: 'roar' }) }, { say: 'the dinosaur' });

  // ================= left wall: art table under the window, easel, pinwheel on the windowsill
  // Things against the left wall are built facing +z and turned a quarter (ry = PI/2), so they face the room.
  const LW = PI / 2;
  const TX = -4.0, TZ = -1.2, TH = 0.52;
  const tb = K.G(r, TX, 0, TZ);
  K.RB(tb, 0.8, 0.035, 1.6, 0.015, M('#fbfbf7', { r: 0.4 }), 0, TH - 0.035, 0);
  K.Bs(tb, 0.78, 0.04, 1.58, M('#f2b134'), 0, TH - 0.075, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.C(tb, 0.026, 0.026, TH - 0.075, [red, blue, green, yellow][(sx + 1) + (sz + 1) / 2], sx * 0.33, 0, sz * 0.72, 10);
  done(tb);
  R.add('pr_table', 'table', tb, {}, { say: 'the table', labelY: TH + 0.04 });
  const kidChair = (p, mat) => {
    K.RB(p, 0.3, 0.03, 0.3, 0.01, mat, 0, 0.27, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.C(p, 0.014, 0.014, 0.27, mat, sx * 0.12, 0, sz * 0.12, 8);
    K.RB(p, 0.03, 0.28, 0.3, 0.012, mat, 0.135, 0.3, 0);
  };
  const chA = K.G(r, -3.42, 0, -1.65); kidChair(chA, blue); done(chA);
  R.add('pr_chair', 'chair', chA, {}, { say: 'the chair' });
  kidChair(K.G(deco, -3.42, 0, -0.75), red);

  // paper: a stack of coloured sheets
  const pa = K.G(r, TX - 0.18, TH, TZ - 0.6, LW + 0.15);
  ['#ffffff', '#fff59d', '#90caf9', '#f48fb1', '#a5d6a7'].forEach((c, i) => { const s = K.Bs(pa, 0.2, 0.003, 0.28, M(c, { r: 0.9 }), 0, i * 0.003, 0); s.rotation.y = (i - 2) * 0.07; });
  done(pa);
  R.add('pr_paper', 'paper', pa, {}, { say: 'the paper' });
  // a maze to solve, with a pencil
  const mz = K.G(r, TX + 0.2, TH, TZ - 0.62, LW - 0.2);
  K.P(mz, 0.19, 0.25, art('maze', '#ffffff', (g, w, h) => {
    g.strokeStyle = '#1e3a8a'; g.lineWidth = 3; g.lineCap = 'square';
    for (let k = 0; k < 5; k++) {
      const x = 8 + k * 9, y = 10 + k * 11, ww = w - 2 * x, hh = h - 2 * y, gap = 12, s = k % 4;
      g.beginPath();
      if (s === 0) { g.moveTo(x + gap, y); g.lineTo(x + ww, y); g.lineTo(x + ww, y + hh); g.lineTo(x, y + hh); g.lineTo(x, y); }
      if (s === 1) { g.moveTo(x + ww, y + gap); g.lineTo(x + ww, y + hh); g.lineTo(x, y + hh); g.lineTo(x, y); g.lineTo(x + ww, y); }
      if (s === 2) { g.moveTo(x + ww - gap, y + hh); g.lineTo(x, y + hh); g.lineTo(x, y); g.lineTo(x + ww, y); g.lineTo(x + ww, y + hh); }
      if (s === 3) { g.moveTo(x, y + hh - gap); g.lineTo(x, y); g.lineTo(x + ww, y); g.lineTo(x + ww, y + hh); g.lineTo(x, y + hh); }
      g.stroke();
      if (k > 0) { g.beginPath(); g.moveTo(x - 9 + (k * 13) % (ww || 1), y - 11); g.lineTo(x - 9 + (k * 13) % (ww || 1), y); g.stroke(); }
    }
    circ(g, 9, 6, 4, '#43a047');
    g.fillStyle = '#fdd835'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -PI / 2 + i * PI / 5, rr = i % 2 ? 4 : 9; g.lineTo(w / 2 + Math.cos(a) * rr, h / 2 + Math.sin(a) * rr); } g.closePath(); g.fill();
    g.strokeStyle = '#e53935'; g.lineWidth = 2; g.beginPath(); g.moveTo(9, 6); g.lineTo(20, 6); g.lineTo(20, 26); g.lineTo(30, 26); g.stroke();
  }, { w: 96, h: 128 }), 0, 0.002, 0, 0, -PI / 2);
  rod(mz, 0.004, 0.15, P('#fdd835'), 0.11, 0.005, 0.02, 'z', 6);
  const ptip = K.C(mz, 0.0005, 0.004, 0.012, M('#3a3a3a'), 0.11, 0, -0.061, 6); ptip.rotation.x = -PI / 2; ptip.position.y = 0.005;
  done(mz);
  R.add('pr_maze', 'maze', mz, {}, { say: 'the maze', front: V3(0, 1, 0.5) });
  // an open colouring book: draw the outlines, or the coloured-in picture
  const cb = K.G(r, TX + 0.14, TH, TZ - 0.24, LW + 0.08);
  const page = colored => art('colorbook' + colored, '#ffffff', (g, w, h) => {
    g.lineWidth = 2.5; g.strokeStyle = '#222';
    const fill = (c, path) => { g.beginPath(); path(); if (colored) { g.fillStyle = c; g.fill(); } g.stroke(); };
    // left page: a sun and a flower
    fill('#fdd835', () => g.arc(48, 34, 16, 0, PI * 2));
    for (let i = 0; i < 8; i++) { const a = i * PI / 4; g.beginPath(); g.moveTo(48 + Math.cos(a) * 21, 34 + Math.sin(a) * 21); g.lineTo(48 + Math.cos(a) * 28, 34 + Math.sin(a) * 28); g.stroke(); }
    for (let i = 0; i < 5; i++) { const a = i * PI * 2 / 5; fill('#f06292', () => g.ellipse(48 + Math.cos(a) * 12, 92 + Math.sin(a) * 12, 9, 6, a, 0, PI * 2)); }
    fill('#fb8c00', () => g.arc(48, 92, 6, 0, PI * 2));
    g.beginPath(); g.moveTo(48, 104); g.lineTo(48, 124); g.stroke();
    // right page: a house with a door and a window
    fill('#90caf9', () => g.rect(116, 60, 56, 50));
    fill('#e53935', () => { g.moveTo(110, 60); g.lineTo(144, 30); g.lineTo(178, 60); g.closePath(); });
    fill('#8d6e63', () => g.rect(136, 82, 16, 28));
    fill('#fff59d', () => g.rect(122, 68, 12, 12));
    if (colored) { rect(g, 96, 112, 96, 16, '#a5d6a7'); }
    rect(g, w / 2 - 1, 0, 2, h, '#d8d8d8');
  }, { w: 192, h: 128 });
  K.RB(cb, 0.32, 0.012, 0.22, 0.004, M('#1e88e5'), 0, 0, 0);
  const pagePlain = keep(K.P(cb, 0.3, 0.2, page(false), 0, 0.0135, 0, 0, -PI / 2));
  const pageCol = keep(K.P(cb, 0.3, 0.2, page(true), 0, 0.0136, 0, 0, -PI / 2)); pageCol.visible = false;
  done(cb);
  R.add('pr_coloring', 'coloring-book', cb, { color: { type: 'toggle', labels: ['Color the picture', 'Turn to a new page'], full: true,
    apply(v, ob, eng, opts) { snd(eng, opts, v ? 'sweep' : 'tick'); pageCol.visible = v; pagePlain.visible = !v; } } }, { say: 'the coloring book', front: V3(0, 1, 0.45) });
  // colored pencils in a cup
  const pc = K.G(r, TX - 0.24, TH, TZ - 0.28, LW);
  K.C(pc, 0.038, 0.034, 0.09, M('#26a69a'), 0, 0, 0, 14);
  ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#3949ab', '#8e24aa', '#f06292', '#6d4c41', '#212121'].forEach((c, i) => {
    const a = i * 2.39, tilt = 0.12 + (i % 3) * 0.06, pg = K.G(pc, Math.cos(a) * 0.016, 0.01, Math.sin(a) * 0.016);
    K.C(pg, 0.0045, 0.0045, 0.16, P(c), 0, 0, 0, 6); K.C(pg, 0.0001, 0.0045, 0.018, M('#e8c99a'), 0, 0.16, 0, 6); K.C(pg, 0.0001, 0.0016, 0.007, P(c), 0, 0.171, 0, 6);
    pg.rotation.set(Math.sin(a) * tilt, 0, -Math.cos(a) * tilt);
  });
  done(pc);
  R.add('pr_pencils', 'colored-pencils', pc, {}, { say: 'the colored pencils' });
  // a box of crayons
  const cr = K.G(r, TX - 0.05, TH, TZ - 0.02, LW + 0.25);
  K.Bs(cr, 0.13, 0.075, 0.035, art('crayonbox', '#2e7d32', (g, w, h) => { rect(g, 0, 0, w, h * 0.3, '#fdd835'); for (let i = 0; i < 4; i++) rect(g, 10 + i * 20, h * 0.5, 12, h * 0.36, ['#e53935', '#1e88e5', '#fb8c00', '#8e24aa'][i]); }, { w: 96, h: 64 }), 0, 0, 0);
  ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#f06292', '#6d4c41'].forEach((c, i) => { const x = -0.052 + i * 0.015, y = 0.075 + (i % 2) * 0.008; K.C(cr, 0.0065, 0.0065, 0.022, P(c, { r: 0.7 }), x, y - 0.01, 0, 8); K.C(cr, 0.001, 0.0065, 0.012, P(c, { r: 0.7 }), x, y + 0.012, 0, 8); });
  done(cr);
  R.add('pr_crayons', 'crayons', cr, {}, { say: 'the crayons' });
  // safety scissors
  const sc = K.G(r, TX - 0.28, TH, TZ + 0.02, LW - 0.5);
  for (const s of [-1, 1]) { const bl = K.Bs(sc, 0.11, 0.004, 0.014, silverM, 0, 0.001, 0); bl.position.set(0.05, 0.002, s * 0.004); bl.rotation.y = s * 0.12; K.T(sc, 0.022, 0.006, P(s < 0 ? '#1e88e5' : '#26a69a'), -0.03, 0.006, s * 0.026, PI * 2, PI / 2, 0); }
  K.C(sc, 0.004, 0.004, 0.008, chromeM, 0.0, 0.002, 0, 8);
  done(sc);
  R.add('pr_scissors', 'scissors', sc, { cut: A.once('Cut the paper', (o, eng) => wiggle(eng, sc, 'y', 0.18, 4, 90), { s: 'tick' }) }, { say: 'the scissors', front: V3(0, 1, 0.5) });
  // play dough: two tubs, a ball of dough and a little rolling pin
  const pd = K.G(r, TX + 0.16, TH, TZ + 0.12, LW);
  for (const [x, z, c] of [[-0.09, -0.04, '#e53935'], [-0.09, 0.05, '#1e88e5']]) { K.C(pd, 0.035, 0.035, 0.06, M('#ffffff', { r: 0.5 }), x, 0, z, 14); K.C(pd, 0.038, 0.038, 0.015, P(c), x, 0.06, z, 14); }
  const blob = keep(K.S(pd, 0.04, M('#ffd54f', { r: 0.85 }), 0.05, 0.026, 0, 1.2, 0.65, 1, 12));
  const pin = K.G(pd, 0.05, 0.07, 0); rod(pin, 0.012, 0.11, M('#f8bbd0'), 0, 0, 0, 'z', 10); for (const s of [-1, 1]) rod(pin, 0.006, 0.03, woodD, 0, 0, s * 0.07, 'z', 8); nest(pin);
  done(pd);
  R.add('pr_dough', 'play-dough', pd, { roll: A.once('Roll the play dough', (o, eng) => {
    if (!eng) return;
    seq(eng, [[pin.position, { y: 0.04, x: 0.02 }, 250], [pin.position, { x: 0.09 }, 300], [pin.position, { x: 0.02 }, 300], [pin.position, { x: 0.09 }, 300], [pin.position, { y: 0.07, x: 0.05 }, 250]]);
    seq(eng, [[blob.scale, { x: 1.7, y: 0.35, z: 1.35 }, 900], [blob.scale, { x: 1.7, y: 0.35, z: 1.35 }, 700], [blob.scale, { x: 1.2, y: 0.65, z: 1 }, 500]]);
  }, { s: 'squeak' }) }, { say: 'the play dough' });
  // stickers: put one on the sticker chart
  const st = K.G(r, TX - 0.2, TH, TZ + 0.3, LW - 0.1);
  K.P(st, 0.12, 0.16, art('stickers', '#ffffff', (g, w, h) => {
    const star = (x, y, c) => { g.fillStyle = c; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -PI / 2 + i * PI / 5, rr = i % 2 ? 5 : 11; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.closePath(); g.fill(); };
    const heart = (x, y, c) => { g.fillStyle = c; g.beginPath(); g.moveTo(x, y + 8); g.bezierCurveTo(x - 14, y - 2, x - 6, y - 12, x, y - 4); g.bezierCurveTo(x + 6, y - 12, x + 14, y - 2, x, y + 8); g.fill(); };
    for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++) { const x = 16 + i * 32, y = 18 + j * 30; if ((i + j) % 2) heart(x, y, ['#f06292', '#e53935'][j % 2]); else if (!(i === 1 && j === 0)) star(x, y, ['#fdd835', '#26a69a', '#1e88e5'][i]); }
  }, { w: 96, h: 128 }), 0, 0.002, 0, 0, -PI / 2);
  done(st);
  R.add('pr_stickers', 'stickers', st, { stick: { type: 'toggle', labels: ['Put a sticker on the chart', 'Take the sticker off'], full: true,
    apply(v, ob, eng, opts) { snd(eng, opts, v ? 'pop' : 'tick'); newStar.visible = true; tw(eng, newStar.scale, v ? { x: 1, y: 1, z: 1 } : { x: 0.01, y: 0.01, z: 0.01 }, 300, opts, () => { newStar.visible = v; }); } } },
  { say: 'the stickers', front: V3(0, 1, 0.5) });
  newStar.scale.set(0.01, 0.01, 0.01);
  // glitter in a shaker tube; shake it and it sparkles
  const gl = K.G(r, TX - 0.3, TH, TZ + 0.5, LW);
  const glB = K.G(gl);
  K.C(glB, 0.02, 0.02, 0.11, K.m('#e1f5fe', { o: 0.35, r: 0.05 }), 0, 0, 0, 12);
  K.C(glB, 0.017, 0.017, 0.06, K.m('#ce93d8', { mt: 0.9, r: 0.25 }), 0, 0.004, 0, 12);
  K.C(glB, 0.022, 0.022, 0.02, P('#ab47bc'), 0, 0.11, 0, 12);
  nest(glB);
  const sparkles = K.G(gl, 0, 0.16, 0);
  const sparkM = K.m('#fff59d', { e: '#ffeb3b', ei: 1.4 });
  for (let i = 0; i < 9; i++) { const a = i * 0.7, rr = 0.03 + (i % 3) * 0.02; K.S(sparkles, 0.006, sparkM, Math.cos(a) * rr, (i % 4) * 0.02, Math.sin(a) * rr, 1, 1, 1, 6); }
  nest(sparkles); sparkles.visible = false;
  done(gl);
  R.add('pr_glitter', 'glitter', gl, { shake: A.once('Shake the glitter', (o, eng) => {
    if (!eng) return; wiggle(eng, glB, 'z', 0.4, 6, 80); sparkles.visible = true; sparkles.position.y = 0.14;
    eng.tween(sparkles.position, { y: 0.3 }, 900, () => { sparkles.visible = false; });
  }, { s: 'rattle' }) }, { say: 'the glitter' });
  // a bottle of school glue
  const gu = K.G(r, TX - 0.14, TH, TZ + 0.48, LW);
  K.C(gu, 0.022, 0.024, 0.085, art('glue', '#ffffff', (g, w, h) => { rect(g, 0, h * 0.35, w, h * 0.4, '#fb8c00'); circ(g, w * 0.25, h * 0.55, 6, '#ffffff'); circ(g, w * 0.75, h * 0.55, 6, '#ffffff'); }, { w: 96, h: 64 }), 0, 0, 0, 14);
  K.C(gu, 0.012, 0.022, 0.015, M('#ffffff', { r: 0.4 }), 0, 0.085, 0, 12);
  K.C(gu, 0.003, 0.01, 0.03, P('#fb8c00'), 0, 0.1, 0, 10);
  done(gu);
  R.add('pr_glue', 'glue', gu, { squeeze: A.once('Squeeze the glue', (o, eng) => { if (eng) seq(eng, [[gu.scale, { x: 0.85, z: 0.85 }, 180], [gu.scale, { x: 1, z: 1 }, 220]]); }, { s: 'squeak' }) }, { say: 'the glue' });
  // beads in a tray, and a necklace in progress
  const bd = K.G(r, TX + 0.16, TH, TZ + 0.55, LW);
  K.RB(bd, 0.2, 0.02, 0.13, 0.006, M('#f5f5f5', { r: 0.4 }), 0, 0, 0);
  for (let i = 0; i < 3; i++) K.Bs(bd, 0.004, 0.022, 0.12, M('#e0e0e0'), -0.033 + i * 0.033 - 0.033, 0, 0);
  const beadMs = ['#e53935', '#fdd835', '#1e88e5', '#43a047', '#8e24aa', '#fb8c00', '#f06292'].map(c => P(c, { r: 0.3 }));
  for (let i = 0; i < 28; i++) { const cl = i % 4, x = -0.08 + cl * 0.05 + ((i * 7) % 5) * 0.006, z = -0.045 + ((i * 3) % 7) * 0.014; K.C(bd, 0.006, 0.006, 0.008, beadMs[(i + cl) % 7], x, 0.014, z, 8); }
  const neck = []; for (let i = 0; i <= 14; i++) { const a = PI * 0.15 + i / 14 * PI * 1.5; neck.push(V3(0.19 + Math.cos(a) * 0.07, 0.006, Math.sin(a) * 0.07)); }
  mesh(bd, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(neck), 30, 0.0015, 4), M('#ffffff'));
  for (let i = 0; i < 9; i++) { const q = neck[i]; K.S(bd, 0.008, beadMs[i % 7], q.x, 0.008, q.z, 1, 1, 1, 8); }
  done(bd);
  R.add('pr_beads', 'beads', bd, {}, { say: 'the beads', front: V3(0, 1, 0.6) });
  // a paper airplane: throw it across the room
  const pl = K.G(r, TX + 0.02, TH + 0.005, TZ + 0.72, -PI / 4);
  const plB = K.G(pl);
  const plM = M('#4fc3f7', { r: 0.7, side: true });
  for (const s of [-1, 1]) { const wg = flat(plB, [[0, 0], [-0.22, 0], [-0.22, s * 0.1]], plM, 0, 0.03, 0, 0.002, 0); wg.rotation.x = PI / 2 - s * 0.32; }
  flat(plB, [[0, 0.03], [-0.22, 0.03], [-0.2, 0]], M('#0288d1', { r: 0.7, side: true }), 0, 0, 0, 0.002, 0);
  nest(plB);
  done(pl);
  R.add('pr_paperplane', 'paper-airplane', pl, { throw: A.once('Throw the paper airplane', (o, eng) => {
    if (!eng) return; const hp = plB.position.clone(), hr = plB.rotation.clone();
    seq(eng, [[plB.position, { x: 0.8, y: 0.5, z: 0 }, 500], [plB.position, { x: 1.8, y: 0.35, z: 0.3 }, 700], [plB.position, { x: 2.4, y: -TH + 0.01, z: 0.3 }, 500]]);
    eng.tween(plB.rotation, { z: -0.25 }, 1200, () => eng.tween(plB.rotation, { z: 0.1 }, 400));
    setTimeout(() => { eng.tween(plB.position, { x: hp.x, y: hp.y, z: hp.z }, 700); eng.tween(plB.rotation, { x: hr.x, y: hr.y, z: hr.z }, 700); }, 2600);
  }, { s: 'whoosh' }) }, { say: 'the paper airplane', front: V3(-0.75, 0.45, 0.55) });
  // yarn balls in a basket on the floor
  const yb0 = K.G(r, -4.55, 0, -0.05, LW);
  const basketM = K.m('#ffffff', { map: K.canvasTex('pr-wicker', 64, 32, (g, w, h) => { rect(g, 0, 0, w, h, '#c89b62'); g.strokeStyle = '#a77a45'; g.lineWidth = 2; for (let i = 0; i < 8; i++) { g.beginPath(); g.moveTo(0, i * 4 + 2); g.lineTo(w, i * 4 + 2); g.stroke(); } for (let i = 0; i < 8; i++) rect(g, i * 8, 0, 2, h, '#b0844e'); }, [4, 1]), r: 0.9, side: true });
  K.C(yb0, 0.17, 0.14, 0.15, basketM, 0, 0, 0, 16, true); K.C(yb0, 0.14, 0.14, 0.01, M('#a77a45'), 0, 0.005, 0, 14);
  const yarnM = c => K.m('#ffffff', { map: K.canvasTex('pr-yarn' + c, 32, 32, (g, w, h) => { rect(g, 0, 0, w, h, c); g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 1.5; for (let i = -h; i < w; i += 4) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.stroke(); } }, [3, 2]), r: 0.95 });
  for (const [x, y, z, c, rr] of [[-0.05, 0.13, 0.02, '#e53935', 0.07], [0.06, 0.14, -0.04, '#fdd835', 0.065], [0.02, 0.17, 0.07, '#26a69a', 0.06]]) K.S(yb0, rr, yarnM(c), x, y, z, 1, 1, 1, 12);
  const yarnBall = K.G(yb0, 0.22, 0.055, 0.12); K.S(yarnBall, 0.055, yarnM('#7e57c2'), 0, 0, 0, 1, 1, 1, 12); nest(yarnBall);
  const ytail = []; for (let i = 0; i <= 8; i++) ytail.push(V3(0.22 - i * 0.03, 0.006 + (i === 0 ? 0.04 : 0), 0.12 - Math.sin(i) * 0.03));
  mesh(yb0, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ytail), 16, 0.003, 4), M('#7e57c2', { r: 0.95 }));
  done(yb0);
  R.add('pr_yarn', 'yarn', yb0, { roll: A.once('Roll the ball of yarn', (o, eng) => { if (eng) seq(eng, [[yarnBall.position, { z: 0.6 }, 700], [yarnBall.position, { z: 0.12 }, 700]]); if (eng) eng.tween(yarnBall.rotation, { x: yarnBall.rotation.x + PI * 4 }, 1400); }, { s: 'whoosh' }) }, { say: 'the yarn' });

  // ---------- pinwheel in a little pot on the windowsill: blow on it and it spins
  const sillY = (R.windowSill && R.windowSill.y) || 0.925;
  const pw = K.G(r, -4.88, sillY, -0.3, LW);
  K.C(pw, 0.04, 0.032, 0.07, M('#e57373'), 0, 0, 0, 14); K.C(pw, 0.036, 0.036, 0.005, M('#5d4037', { r: 0.95 }), 0, 0.066, 0, 12);
  K.C(pw, 0.004, 0.004, 0.32, P('#43a047'), 0, 0.06, 0, 6);
  const pwH = K.G(pw, 0, 0.37, 0.012);
  ['#e53935', '#fdd835', '#1e88e5', '#43a047'].forEach((c, i) => { const bl = flat(pwH, [[0, 0], [0.075, 0.0], [0.0, 0.075]], P(c, { r: 0.6, side: true }), 0, 0, 0, 0.002, 0); bl.rotation.z = i * PI / 2; bl.rotation.x = 0.25; });
  K.S(pwH, 0.01, P('#ffffff'), 0, 0, 0.01, 1, 1, 1, 8);
  nest(pwH);
  done(pw);
  R.add('pr_pinwheel', 'pinwheel', pw, { blow: A.once('Blow on the pinwheel', (o, eng) => { if (eng) eng.tween(pwH.rotation, { z: pwH.rotation.z - PI * 8 }, 2200); }, { s: 'whoosh' }) }, { say: 'the pinwheel' });

  // ---------- easel: paint a picture (the paint and the paintbrush sit on its tray)
  const es = K.G(r, -4.25, 0, 0.95, LW - 0.25);
  for (const s of [-1, 1]) { const lg = K.Bs(es, 0.035, 1.4, 0.03, woodM, 0, 0, 0); lg.position.set(s * 0.25, 0.7, 0.13); lg.rotation.set(-0.16, 0, s * 0.13); }
  const rl = K.Bs(es, 0.035, 1.38, 0.03, woodM, 0, 0, 0); rl.position.set(0, 0.68, -0.1); rl.rotation.x = 0.3;
  K.Bs(es, 0.68, 0.03, 0.1, woodM, 0, 0.6, 0.19); K.Bs(es, 0.68, 0.04, 0.012, woodM, 0, 0.62, 0.245);
  const board = K.G(es, 0, 0.635, 0.15); board.rotation.x = -0.16;
  K.Bs(board, 0.62, 0.52, 0.02, M('#ffffff', { r: 0.6 }), 0, 0, 0);
  K.Bs(board, 0.06, 0.03, 0.05, woodM, 0, 0.52, 0.0);
  const painting = keep(K.P(board, 0.58, 0.48, art('easelpic', '#ffffff', (g, w, h) => {
    [['#e53935', 52], ['#fb8c00', 46], ['#fdd835', 40], ['#43a047', 34], ['#1e88e5', 28], ['#8e24aa', 22]].forEach(([c, rr]) => { g.strokeStyle = c; g.lineWidth = 6; g.beginPath(); g.arc(w * 0.38, h * 0.62, rr, PI, 0); g.stroke(); });
    circ(g, w * 0.82, h * 0.2, 13, '#fdd835');
    rect(g, 0, h * 0.82, w, h * 0.18, '#7cc47f');
    rect(g, w * 0.7, h * 0.55, 26, 24, '#f48fb1'); g.fillStyle = '#c62828'; g.beginPath(); g.moveTo(w * 0.7 - 4, h * 0.55); g.lineTo(w * 0.7 + 13, h * 0.42); g.lineTo(w * 0.7 + 30, h * 0.55); g.fill();
  }, { w: 128, h: 106 }), 0, 0.26, 0.0115));
  painting.visible = false;
  nest(board);
  const paint = K.G(es, -0.12, 0.63, 0.2);
  ['#e53935', '#fdd835', '#1e88e5', '#43a047'].forEach((c, i) => { K.C(paint, 0.022, 0.02, 0.035, M('#ffffff', { r: 0.3 }), -0.15 + i * 0.055, 0, 0, 12); K.C(paint, 0.019, 0.019, 0.004, M(c, { r: 0.25 }), -0.15 + i * 0.055, 0.031, 0, 12); });
  nest(paint);
  const brush = K.G(es, 0.2, 0.63, 0.2, 0.2);
  rod(brush, 0.005, 0.18, P('#e53935'), 0, 0.008, 0, 'x', 8); rod(brush, 0.006, 0.025, silverM, -0.1, 0.008, 0, 'x', 8);
  const tip = K.C(brush, 0.006, 0.002, 0.03, M('#1e88e5', { r: 0.9 }), 0, 0, 0, 8); tip.position.set(-0.126, 0.008, 0); tip.rotation.z = PI / 2;
  nest(brush);
  done(es);
  R.add('pr_easel', 'easel', es, { paint: { type: 'toggle', labels: ['Paint a picture', 'Clean the easel'], full: true,
    apply(v, ob, eng, opts) {
      snd(eng, opts, v ? 'sweep' : 'splash');
      if (!eng || opts.instant) { painting.visible = v; return; }
      if (v) { const hp = brush.position.clone(); seq(eng, [[brush.position, { y: 0.95, z: 0.22, x: 0 }, 350], [brush.position, { x: -0.15, y: 0.85 }, 250], [brush.position, { x: 0.15, y: 1.0 }, 250], [brush.position, { x: hp.x, y: hp.y, z: hp.z }, 400]]); setTimeout(() => { painting.visible = true; }, 600); }
      else painting.visible = false;
    } } }, { say: 'the easel', labelY: 1.42 });
  R.add('pr_paint', 'paint', paint, {}, { say: 'the paint', ctx: es });
  R.add('pr_brush', 'paintbrush', brush, {}, { say: 'the paintbrush', ctx: es });

  // ================= the little stage (front left) with a spotlight, a microphone and instruments
  // stage frame: x across its width (world z), +z towards the audience (world +x)
  const stg = K.G(r, -4.2, 0, 3.25, LW), SH = 0.22;
  const plank = K.m('#ffffff', { map: K.tex.wood('#c58b55', '#b57d4a', [2, 1]), r: 0.55 });
  K.Bs(stg, 2.1, SH - 0.02, 1.6, M('#7b1fa2', { r: 0.7 }), 0, 0, 0);
  K.Bs(stg, 2.12, 0.025, 1.62, plank, 0, SH - 0.025, 0);
  for (let i = 0; i < 7; i++) flat(stg, star5(0.045, 0.02), P('#fdd835', { r: 0.6 }), -0.9 + i * 0.3, 0.1, 0.801, 0.004, 0);
  K.RB(stg, 0.5, 0.11, 0.26, 0.012, plank, 0.6, 0, 0.92);
  // curtains and a starry backdrop on the wall behind
  const valM = M('#f2c23c', { r: 0.6 });
  K.Bs(stg, 1.3, 2.2, 0.02, art('backdrop', '#1a237e', (g, w, h) => { for (let i = 0; i < 26; i++) circ(g, (i * 37) % w, (i * 53) % h, 1.5 + (i % 3), '#fff9c4'); circ(g, w * 0.75, h * 0.2, 12, '#fff59d'); circ(g, w * 0.75 + 6, h * 0.2 - 4, 11, '#1a237e'); }, { w: 96, h: 160 }), 0, SH, -0.79);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) K.RB(stg, 0.11, 2.3, 0.07, 0.03, curtM, s * (1.0 - i * 0.1), SH, -0.74 + (i % 2) * 0.03);
  K.RB(stg, 2.15, 0.22, 0.09, 0.03, valM, 0, 2.42, -0.72);
  for (let i = 0; i < 9; i++) K.S(stg, 0.12, curtM, -0.96 + i * 0.24, 2.4, -0.66, 1, 0.55, 0.35, 10);
  // the spotlight hangs from a bar on two posts at the front of the stage
  const postM = M('#37474f', { r: 0.5 });
  for (const s of [-1, 1]) K.C(stg, 0.022, 0.022, 2.35 - SH, postM, s * 1.0, SH, 0.74, 8);
  rod(stg, 0.022, 2.06, postM, 0, 2.36, 0.74, 'x', 8);
  const lamp = K.G(stg, 0, 2.31, 0.74);
  rod(lamp, 0.07, 0.16, M('#263238', { r: 0.4 }), 0, -0.02, -0.02, 'z', 14); lamp.rotation.x = -0.35;
  const lensM = K.m('#fffde7', { e: '#fff59d', ei: 0 });
  const lens = rod(lamp, 0.06, 0.01, lensM, 0, -0.02, -0.1, 'z', 14);
  nest(lamp);
  const beamTo = V3(0, SH + 0.01, -0.05), beamFrom = V3(0, 2.25, 0.62), beamDir = beamFrom.clone().sub(beamTo), beamLen = beamDir.length();
  const beam = keep(K.C(stg, 0.06, 0.55, beamLen, K.m('#fff8d6', { basic: true, o: 0.13, side: true }), 0, 0, 0, 20, true));
  beam.position.copy(beamTo.clone().add(beamFrom).multiplyScalar(0.5)); beam.quaternion.setFromUnitVectors(V3(0, 1, 0), beamDir.normalize());
  beam.castShadow = false; beam.visible = false;
  const pool = keep(K.C(stg, 0.55, 0.55, 0.004, K.m('#fff59d', { basic: true, o: 0.35 }), 0, SH + 0.001, -0.05, 24)); pool.castShadow = false; pool.visible = false;
  const spot = v => { beam.visible = v; pool.visible = v; lensM.emissiveIntensity = v ? 1.6 : 0; };

  // microphone on a stand
  const mic = K.G(stg, 0.2, SH, 0.25);
  K.C(mic, 0.11, 0.12, 0.02, M('#263238', { r: 0.4 }), 0, 0, 0, 16);
  K.C(mic, 0.01, 0.01, 0.92, chromeM, 0, 0.02, 0, 8);
  const micH = K.G(mic, 0, 0.94, 0.0); micH.rotation.x = 0.55;
  K.C(micH, 0.016, 0.012, 0.12, M('#212121', { r: 0.4 }), 0, 0, 0, 10);
  K.S(micH, 0.03, K.m('#b0bec5', { mt: 0.7, r: 0.35 }), 0, 0.14, 0, 1, 1, 1, 12);
  K.T(micH, 0.031, 0.004, chromeM, 0, 0.14, 0, PI * 2, PI / 2, 0);
  nest(micH);
  const notes = K.G(mic, 0, 1.15, 0.12), noteM = P('#8e24aa', { r: 0.5, side: true });
  for (const [x, y] of [[-0.08, 0], [0.1, 0.12]]) { const n = K.G(notes, x, y, 0); flat(n, [[0, 0], [0.012, 0.012], [0.025, 0], [0.012, -0.012]].map(([a, b]) => [a - 0.012, b]), noteM, 0, 0, 0, 0.004, 0); K.Bs(n, 0.005, 0.07, 0.004, noteM, 0.01, 0, 0); K.Bs(n, 0.03, 0.006, 0.004, noteM, 0.024, 0.065, 0); }
  nest(notes); notes.visible = false;
  done(mic);
  R.add('pr_mic', 'microphone', mic, { sing: A.once('Sing into the microphone', (o, eng) => {
    if (!eng) return; wiggle(eng, micH, 'z', 0.12, 4, 160);
    notes.visible = true; notes.position.y = 1.1; eng.tween(notes.position, { y: 1.45 }, 1300, () => { notes.visible = false; });
  }, { s: 'sing' }) }, { say: 'the microphone', ctx: stg });

  // a drum with two sticks
  const drm = K.G(stg, -0.4, SH, -0.3);
  const drumShell = art('drum', '#d32f2f', (g, w, h) => { g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.beginPath(); for (let i = 0; i <= 12; i++) g.lineTo(i * w / 12, i % 2 ? h * 0.2 : h * 0.8); g.stroke(); rect(g, 0, 0, w, 5, '#f2c23c'); rect(g, 0, h - 5, w, 5, '#f2c23c'); }, { w: 128, h: 40 });
  K.C(drm, 0.18, 0.18, 0.22, drumShell, 0, 0, 0, 20);
  const drumHead = keep(K.C(drm, 0.176, 0.176, 0.004, M('#fafafa', { r: 0.7 }), 0, 0.22, 0, 20));
  const sticks = [];
  for (const s of [-1, 1]) { const sg = K.G(drm, s * 0.07, 0.23, 0.16); const sk = K.C(sg, 0.007, 0.006, 0.3, woodM, 0, 0, 0, 8); sk.rotation.x = -1.35; sk.position.set(0, 0.01, -0.12); K.S(sg, 0.011, woodM, 0, 0.043, -0.27, 1, 1, 1, 8); sg.rotation.y = s * 0.25; nest(sg); sticks.push(sg); }
  done(drm);
  R.add('pr_drum', 'drum', drm, { bang: A.once('Bang the drum', (o, eng) => {
    if (!eng) return; sticks.forEach((sg, i) => setTimeout(() => seq(eng, [[sg.rotation, { x: 0.5 }, 110], [sg.rotation, { x: 0 }, 90], [sg.rotation, { x: 0.5 }, 110], [sg.rotation, { x: 0 }, 90]]), i * 200));
    setTimeout(() => sound.one('drum'), 400); bob(eng, drumHead, -0.004, 3, 80);
  }, { s: 'drum' }) }, { say: 'the drum', ctx: stg });

  // a toy piano: its keys go down when you play it
  const pia = K.G(stg, 0.62, SH, -0.38, -0.2);
  const piaM = P('#e91e63', { r: 0.35 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.C(pia, 0.018, 0.015, 0.28, piaM, sx * 0.2, 0, sz * 0.1, 8);
  K.RB(pia, 0.5, 0.2, 0.3, 0.03, piaM, 0, 0.28, 0);
  K.RB(pia, 0.48, 0.16, 0.02, 0.008, piaM, 0, 0.48, -0.13);
  K.Bs(pia, 0.36, 0.06, 0.004, art('pianosheet', '#ffffff', (g, w, h) => { for (let i = 0; i < 5; i++) rect(g, 4, 6 + i * 6, w - 8, 1, '#888'); for (let i = 0; i < 6; i++) circ(g, 14 + i * 18, 10 + (i * 7) % 20, 3.5, '#222'); }, { w: 128, h: 40 }), 0, 0.53, -0.115);
  K.Bs(pia, 0.46, 0.02, 0.1, M('#fafafa'), 0, 0.48, 0.1);
  const keys = [];
  // only the keys of the little tune move; the others merge with the piano
  for (let i = 0; i < 12; i++) { const kk = K.Bs(pia, 0.034, 0.02, 0.09, M('#ffffff', { r: 0.3 }), -0.205 + i * 0.0373, 0.5, 0.105); if ([0, 4, 7, 11].includes(i)) keep(kk); keys.push(kk); }
  for (let i = 0; i < 11; i++) if (![2, 6, 9].includes(i)) K.Bs(pia, 0.02, 0.02, 0.055, M('#212121', { r: 0.3 }), -0.186 + i * 0.0373, 0.52, 0.083);
  done(pia);
  R.add('pr_piano', 'piano', pia, { play: A.once('Play the piano', (o, eng) => {
    if (!eng) return; [0, 4, 7, 11, 7].forEach((k, i) => setTimeout(() => { const kk = keys[k]; seq(eng, [[kk.position, { y: 0.505 }, 80], [kk.position, { y: 0.51 }, 120]]); }, i * 180));
  }, { s: 'piano' }) }, { say: 'the piano', ctx: stg });

  // the guitar, on a stand in the corner of the stage
  const gt = K.G(stg, -0.85, SH, -0.45, 0.35);
  K.C(gt, 0.012, 0.012, 0.05, postM, -0.12, 0, 0.05, 6); K.C(gt, 0.012, 0.012, 0.05, postM, 0.12, 0, 0.05, 6);
  rod(gt, 0.012, 0.3, postM, 0, 0.05, 0.05, 'x', 6); K.C(gt, 0.01, 0.01, 0.7, postM, 0, 0.05, -0.05, 6).rotation.x = -0.1;
  const gtB = K.G(gt, 0, 0.06, 0.04); gtB.rotation.x = -0.18;
  const ell = (yy, c, ry, rx) => { const q = (yy - c) / ry; return Math.abs(q) < 1 ? rx * Math.sqrt(1 - q * q) : 0; };
  const half = []; for (let i = 0; i <= 24; i++) { const yy = i / 24 * 0.36; half.push([Math.max(ell(yy, 0.12, 0.12, 0.19), ell(yy, 0.27, 0.09, 0.145), 0.002), yy + 0.02]); }
  flat(gtB, [...half, ...half.slice(1, -1).reverse().map(([x, y]) => [-x, y])], M('#d08b45', { r: 0.4 }), 0, 0, 0, 0.08, 0.008);
  const hole = K.C(gtB, 0.045, 0.045, 0.004, M('#3e2723'), 0, 0, 0, 18); hole.rotation.x = PI / 2; hole.position.set(0, 0.27, 0.049);
  K.Bs(gtB, 0.045, 0.38, 0.025, M('#5d4037'), 0, 0.4, 0.02);
  K.Bs(gtB, 0.07, 0.11, 0.025, M('#4e342e'), 0, 0.78, 0.02);
  K.Bs(gtB, 0.09, 0.015, 0.012, M('#3e2723'), 0, 0.1, 0.046);
  for (let i = 0; i < 6; i++) K.Bs(gtB, 0.0015, 0.68, 0.002, silverM, -0.016 + i * 0.0064, 0.1, 0.05);
  nest(gtB);
  done(gt);
  R.add('pr_guitar', 'guitar', gt, { strum: A.once('Strum the guitar', (o, eng) => wiggle(eng, gtB, 'z', 0.04, 4, 90), { s: 'strum' }) }, { say: 'the guitar', ctx: stg });

  // balloons: a bunch tied to the front post, and a hand pump with a balloon to blow up
  const bal = K.G(stg, 0.82, SH, 0.5);
  const balloonOne = (p, x, y, z, c, rr = 0.12) => { K.S(p, rr, P(c, { r: 0.25 }), x, y, z, 1, 1.18, 1, 16); K.C(p, 0.012, 0.004, 0.025, P(c, { r: 0.25 }), x, y - rr * 1.18 - 0.02, z, 8); };
  const anchor = V3(0.18, 0.0, 0.24);
  for (const [x, y, z, c] of [[0.05, 1.62, 0.2, '#e53935'], [0.3, 1.52, 0.3, '#1e88e5'], [0.18, 1.78, 0.4, '#fdd835']]) {
    balloonOne(bal, x, y, z, c);
    const pts = [anchor, V3((x + anchor.x) / 2 + 0.03, (y - 0.15) / 2, (z + anchor.z) / 2), V3(x, y - 0.165, z)];
    mesh(bal, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.0015, 3), M('#eeeeee'));
  }
  K.C(bal, 0.03, 0.035, 0.05, P('#9e9e9e'), anchor.x, 0, anchor.z, 10);
  K.C(bal, 0.035, 0.04, 0.24, P('#1e88e5'), -0.12, 0, 0.0, 12);
  const plunger = K.G(bal, -0.12, 0.24, 0); K.C(plunger, 0.008, 0.008, 0.12, chromeM, 0, 0, 0, 6); rod(plunger, 0.012, 0.12, P('#fdd835'), 0, 0.12, 0, 'x', 8); nest(plunger);
  const hose = [V3(-0.1, 0.05, 0.03), V3(-0.02, 0.04, 0.1), V3(0.05, 0.07, 0.08), V3(0.06, 0.12, 0.05)];
  mesh(bal, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hose), 12, 0.008, 6), P('#26a69a'));
  const pumpB = K.G(bal, 0.06, 0.13, 0.05); K.S(pumpB, 0.12, P('#f06292', { r: 0.25 }), 0, 0.14, 0, 1, 1.18, 1, 16); K.C(pumpB, 0.012, 0.006, 0.03, P('#f06292', { r: 0.25 }), 0, -0.02, 0, 8);
  pumpB.scale.setScalar(0.22); nest(pumpB);
  done(bal);
  R.add('pr_balloon', 'balloon', bal, { blow: { type: 'toggle', labels: ['Blow up the balloon', 'Let the air out'], full: true,
    apply(v, ob, eng, opts) {
      snd(eng, opts, v ? 'pump' : 'whoosh');
      if (v && eng && !opts.instant) seq(eng, [[plunger.position, { y: 0.14 }, 220], [plunger.position, { y: 0.24 }, 220], [plunger.position, { y: 0.14 }, 220], [plunger.position, { y: 0.24 }, 220]]);
      tw(eng, pumpB.scale, v ? { x: 1, y: 1, z: 1 } : { x: 0.22, y: 0.22, z: 0.22 }, v ? 900 : 500, opts);
    } } }, { say: 'the balloon', ctx: stg, labelY: 1.0 });
  done(stg);
  R.add('pr_stage', 'stage', stg, { light: A.power(v => spot(v), { labels: ['Turn on the spotlight', 'Turn off the spotlight'] }) }, { say: 'the stage', labelY: 0.5, front: V3(0, 0.45, 1) });

  // ---------- in front of the stage: a xylophone on the floor, a bench with maracas, a trumpet and a flute, a violin
  const xy = K.G(r, -2.75, 0, 2.75, LW + 0.35);
  for (const s of [-1, 1]) { const rl2 = K.Bs(xy, 0.5, 0.04, 0.03, woodD, 0, 0, 0); rl2.position.set(0, 0.02, s * 0.07); rl2.rotation.y = -s * 0.1; }
  ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#26a69a', '#1e88e5', '#5e35b1', '#d81b60'].forEach((c, i) => { const x = -0.2 + i * 0.057, L = 0.2 - i * 0.012; K.RB(xy, 0.045, 0.014, L, 0.004, K.m(c, { mt: 0.5, r: 0.3 }), x, 0.06, 0); K.S(xy, 0.004, silverM, x, 0.075, L / 2 - 0.02, 1, 1, 1, 6); K.S(xy, 0.004, silverM, x, 0.075, -L / 2 + 0.02, 1, 1, 1, 6); });
  const mallets = [];
  for (const s of [-1, 1]) { const mg = K.G(xy, s * 0.06, 0.08, 0.17); rod(mg, 0.004, 0.2, woodM, 0, 0, 0.02, 'z', 6); K.S(mg, 0.014, P(s < 0 ? '#e53935' : '#1e88e5'), 0, 0, -0.08, 1, 1, 1, 8); nest(mg); mallets.push(mg); }
  done(xy);
  R.add('pr_xylo', 'xylophone', xy, { play: A.once('Play the xylophone', (o, eng) => {
    if (!eng) return; mallets.forEach((mg, i) => { const hx = mg.position.x; setTimeout(() => seq(eng, [[mg.position, { x: hx + 0.08 * (i ? 1 : -1) }, 200], [mg.rotation, { x: -0.3 }, 90], [mg.rotation, { x: 0 }, 90], [mg.position, { x: hx }, 200]]), i * 300); });
  }, { s: 'xylo' }) }, { say: 'the xylophone' });
  const bench = K.G(deco, -2.6, 0, 3.75);
  K.RB(bench, 0.95, 0.04, 0.3, 0.012, M('#4db6ac'), 0, 0.28, 0);
  for (const s of [-1, 1]) K.RB(bench, 0.04, 0.28, 0.26, 0.01, M('#26a69a'), s * 0.42, 0, 0);
  const BY = 0.32;
  const mar = K.G(r, -2.88, BY, 3.72, 0.3);
  const marB = [];
  for (const [s, c] of [[-1, '#fdd835'], [1, '#e53935']]) { const mg = K.G(mar, s * 0.05, 0.047, 0, 0); mg.rotation.set(0, s * 0.3, PI / 2 - 0.05); K.S(mg, 0.045, art('maraca' + c, c, (g, w, h) => { for (let i = 0; i < 6; i++) rect(g, i * w / 6, h * 0.45, w / 12, h * 0.1, '#ffffff'); }, { w: 64, h: 32 }), 0, 0.12, 0, 1, 1.12, 1, 12); K.C(mg, 0.011, 0.014, 0.1, woodM, 0, 0, 0, 8); nest(mg); marB.push(mg); }
  done(mar);
  R.add('pr_maracas', 'maracas', mar, { shake: A.once('Shake the maracas', (o, eng) => { for (const mg of marB) wiggle(eng, mg, 'x', 0.4, 6, 90); }, { s: 'rattle' }) }, { say: 'the maracas' });
  const tru = K.G(r, -2.58, BY + 0.02, 3.74, -0.5);
  const brass = K.m('#f2c23c', { mt: 0.85, r: 0.28 });
  rod(tru, 0.008, 0.26, brass, 0, 0.03, 0, 'x', 8);
  mesh(tru, new THREE.LatheGeometry([[0.008, 0], [0.012, 0.03], [0.025, 0.07], [0.05, 0.1]].map(([x, y]) => new THREE.Vector2(x, y)), 16), brass, 0.13, 0.03, 0).rotation.z = -PI / 2;
  K.T(tru, 0.03, 0.007, brass, -0.02, 0.06, 0, PI, 0, 0);
  for (let i = 0; i < 3; i++) { K.C(tru, 0.006, 0.006, 0.04, brass, -0.04 + i * 0.022, 0.035, 0, 8); K.C(tru, 0.009, 0.009, 0.006, M('#fafafa'), -0.04 + i * 0.022, 0.075, 0, 8); }
  const mpc = K.C(tru, 0.008, 0.012, 0.025, brass, -0.14, 0, 0, 8); mpc.rotation.z = PI / 2; mpc.position.y = 0.03;
  done(tru);
  R.add('pr_trumpet', 'trumpet', tru, { toot: A.once('Toot the trumpet', (o, eng) => bob(eng, tru, 0.03, 2, 120), { s: 'toot' }) }, { say: 'the trumpet' });
  const flu = K.G(r, -2.3, BY, 3.7, 0.25);
  rod(flu, 0.011, 0.34, P('#81d4fa', { r: 0.3 }), 0, 0.013, 0, 'x', 12);
  rod(flu, 0.013, 0.05, P('#0288d1', { r: 0.3 }), -0.15, 0.013, 0, 'x', 12);
  for (let i = 0; i < 6; i++) K.C(flu, 0.004, 0.004, 0.003, M('#01579b'), -0.07 + i * 0.03, 0.022, 0, 8);
  done(flu);
  R.add('pr_flute', 'flute', flu, { play: A.once('Play the flute', (o, eng) => wiggle(eng, flu, 'z', 0.06, 4, 140), { s: 'flute' }) }, { say: 'the flute' });
  const vi = K.G(r, -1.95, 0, 3.95, -0.5);
  for (let i = 0; i < 3; i++) { const a = i * PI * 2 / 3, lg = K.C(vi, 0.008, 0.008, 0.36, postM, 0, 0, 0, 6); lg.position.set(Math.cos(a) * 0.1, 0.17, Math.sin(a) * 0.1); lg.rotation.set(Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3); }
  K.C(vi, 0.01, 0.01, 0.42, postM, 0, 0.34, 0, 6);
  const viB = K.G(vi, 0, 0.76, 0.03); viB.rotation.x = -0.3;
  const viShape = []; for (let i = 0; i <= 40; i++) { const a = i / 40 * PI * 2, x = Math.cos(a), y = Math.sin(a); const waist = 1 - 0.45 * Math.exp(-Math.pow(y * 3, 2)); viShape.push([x * 0.1 * waist * (y < 0 ? 1.08 : 0.92), y * 0.18]); }
  flat(viB, viShape, M('#a0522d', { r: 0.35 }), 0, 0, 0, 0.05, 0.006);
  K.Bs(viB, 0.028, 0.24, 0.018, M('#212121', { r: 0.4 }), 0, 0.08, 0.03);
  K.Bs(viB, 0.022, 0.06, 0.02, M('#6d3a1c'), 0, 0.32, 0.02); K.S(viB, 0.016, M('#6d3a1c'), 0, 0.39, 0.02, 1, 1, 0.7, 8);
  K.Bs(viB, 0.05, 0.012, 0.012, M('#f5deb3'), 0, -0.07, 0.035);
  for (let i = 0; i < 4; i++) K.Bs(viB, 0.0012, 0.38, 0.0015, silverM, -0.006 + i * 0.004, -0.06, 0.043);
  for (const s of [-1, 1]) K.Bs(viB, 0.004, 0.05, 0.003, M('#1a1a1a'), s * 0.04, -0.03, 0.026);
  const bow = K.G(viB, 0.02, 0.0, 0.07); bow.rotation.z = 1.1;
  rod(bow, 0.004, 0.5, M('#4e342e'), 0, 0, 0, 'x', 6); K.Bs(bow, 0.46, 0.003, 0.006, M('#f5f5dc'), 0, -0.012, 0); nest(bow);
  done(vi);
  R.add('pr_violin', 'violin', vi, { play: A.once('Play the violin', (o, eng) => { if (eng) seq(eng, [[bow.position, { x: 0.14 }, 300], [bow.position, { x: -0.1 }, 400], [bow.position, { x: 0.14 }, 400], [bow.position, { x: 0.02 }, 300]]); }, { s: 'violin' }) }, { say: 'the violin', labelY: 1.2 });

  // ================= right wall: play kitchen, toy shop, tea party, doctor kit, dress-up corner, pirate corner, tent
  // Things against the right wall are built facing +z and turned to face the room (ry = -PI/2): their local +x runs to world +z.
  const RW = -PI / 2;
  const symP = half => [...half, ...half.filter(q => q[0] !== 0).reverse().map(([x, y]) => [-x, y])];
  const teePts = symP([[0, -0.075], [0.045, -0.05], [0.075, -0.005], [0.2, -0.035], [0.32, -0.15], [0.265, -0.24], [0.2, -0.19], [0.205, -0.68], [0, -0.68]]).map(([x, y]) => [x * 0.7, y * 0.75]);
  const teddy = (p, x, y, z, ry, c = '#a1734a', s = 1) => {
    const t = K.G(p, x, y, z, ry), fur = M(c, { r: 0.95 }), light = M('#e8cfae', { r: 0.95 });
    t.scale.setScalar(s);
    K.S(t, 0.1, fur, 0, 0.1, 0, 1, 1.1, 0.9, 12); K.S(t, 0.06, light, 0, 0.09, 0.06, 1, 1.1, 0.6, 10);
    K.S(t, 0.075, fur, 0, 0.27, 0, 1, 0.95, 0.95, 12); K.S(t, 0.032, light, 0, 0.255, 0.065, 1.1, 0.8, 0.8, 8);
    K.S(t, 0.012, black, 0, 0.265, 0.092, 1, 0.8, 0.8, 6);
    for (const sx of [-1, 1]) {
      K.S(t, 0.028, fur, sx * 0.06, 0.34, -0.005, 1, 1, 0.6, 8); K.S(t, 0.009, black, sx * 0.028, 0.29, 0.066, 1, 1, 0.6, 6);
      const arm = K.S(t, 0.03, fur, sx * 0.1, 0.15, 0.02, 0.8, 1.6, 0.8, 8); arm.rotation.z = sx * 0.5;
      K.S(t, 0.038, fur, sx * 0.055, 0.03, 0.07, 0.9, 0.8, 1.5, 8);
    }
    return t;
  };

  // ---------- play kitchen: turn on the stove, open the oven
  const kt = K.G(r, 4.73, 0, -3.3, RW);
  const kitM = M('#f8f4ec', { r: 0.45 }), kitA = P('#f48fb1', { r: 0.45 }), kitB = P('#80cbc4', { r: 0.45 });
  K.RB(kt, 0.9, 0.53, 0.42, 0.02, kitM, 0, 0, 0);
  K.RB(kt, 0.94, 0.03, 0.46, 0.012, kitB, 0, 0.53, 0.01);
  K.Bs(kt, 0.9, 0.62, 0.03, kitA, 0, 0.56, -0.2);
  K.Bs(kt, 0.9, 0.025, 0.12, kitM, 0, 0.98, -0.14);
  for (const [x, c] of [[-0.3, '#ffcc80'], [-0.18, '#c5e1a5'], [0.25, '#ef9a9a']]) { K.C(kt, 0.03, 0.03, 0.07, K.m('#ffffff', { o: 0.5, r: 0.1 }), x, 1.005, -0.14, 10); K.C(kt, 0.032, 0.032, 0.015, P(c), x, 1.075, -0.14, 10); }
  K.C(kt, 0.07, 0.07, 0.02, P('#ffffff'), 0.25, 0.87, -0.185, 18).rotation.x = PI / 2;
  K.Bs(kt, 0.005, 0.05, 0.004, black, 0.25, 0.88, -0.17); K.Bs(kt, 0.035, 0.005, 0.004, black, 0.265, 0.903, -0.17);
  for (const [x, c] of [[-0.1, '#90a4ae'], [0.02, '#ffb74d']]) { rod(kt, 0.004, 0.15, M(c), x, 0.85, -0.175, 'y', 6); K.RB(kt, 0.04, 0.05, 0.008, 0.004, M(c), x, 0.72, -0.175); }
  const ovenPv = K.G(kt, -0.2, 0.07, 0.212);
  K.RB(ovenPv, 0.38, 0.34, 0.025, 0.01, kitA, 0, 0, 0.0125);
  K.Bs(ovenPv, 0.26, 0.15, 0.004, K.m('#263238', { r: 0.15 }), 0, 0.1, 0.027);
  rod(ovenPv, 0.008, 0.24, chromeM, 0, 0.3, 0.045, 'x', 8);
  nest(ovenPv);
  K.Bs(kt, 0.36, 0.32, 0.004, M('#3e2723'), -0.2, 0.08, 0.209);
  K.Bs(kt, 0.38, 0.42, 0.012, kitB, 0.22, 0.07, 0.214); K.S(kt, 0.014, white, 0.08, 0.36, 0.225, 1, 1, 0.6, 8);
  const burnerM = K.m('#3a3a3a', { e: '#ff3d00', ei: 0, r: 0.5 });
  for (const x of [-0.31, -0.1]) { K.C(kt, 0.075, 0.075, 0.008, M('#212121'), x, 0.56, 0.05, 18); K.T(kt, 0.05, 0.007, burnerM, x, 0.57, 0.05, PI * 2, PI / 2, 0); K.C(kt, 0.022, 0.022, 0.03, P('#ffffff'), x, 0.44, 0.215, 12).rotation.x = PI / 2; }
  K.C(kt, 0.11, 0.1, 0.03, K.m('#cfd8dc', { mt: 0.6, r: 0.3 }), 0.24, 0.535, 0.04, 18);
  K.C(kt, 0.012, 0.012, 0.16, chromeM, 0.24, 0.56, -0.1, 8); rod(kt, 0.01, 0.1, chromeM, 0.24, 0.72, -0.05, 'z', 8);
  const pot = K.G(kt, -0.31, 0.578, 0.05);
  K.C(pot, 0.065, 0.06, 0.085, P('#e53935'), 0, 0, 0, 16); for (const s of [-1, 1]) rod(pot, 0.008, 0.03, P('#e53935'), s * 0.075, 0.07, 0, 'x', 6);
  const potLid = K.G(pot, 0, 0.085, 0); K.C(potLid, 0.068, 0.068, 0.012, P('#ef5350'), 0, 0, 0, 16); K.S(potLid, 0.013, white, 0, 0.02, 0, 1, 1, 1, 8); nest(potLid);
  nest(pot);
  const pan = K.G(kt, -0.1, 0.578, 0.05, 0.6);
  K.C(pan, 0.07, 0.062, 0.022, M('#37474f', { r: 0.4 }), 0, 0, 0, 16); rod(pan, 0.01, 0.14, woodD, 0.13, 0.016, 0, 'x', 8);
  K.C(pan, 0.04, 0.04, 0.004, M('#ffffff', { r: 0.6 }), 0, 0.022, 0, 12); K.S(pan, 0.017, M('#fbc02d', { r: 0.5 }), 0.005, 0.027, 0, 1, 0.5, 1, 8);
  done(kt);
  let stoveOn = false;
  R.tick((dt, t) => { if (stoveOn) potLid.position.y = 0.085 + Math.abs(Math.sin(t * 11)) * 0.008; });
  R.add('pr_kitchen', 'play-kitchen', kt, {
    stove: A.power(v => { stoveOn = v; burnerM.emissiveIntensity = v ? 1.3 : 0; if (!v) potLid.position.y = 0.085; }, { labels: ['Turn on the stove', 'Turn off the stove'], s: 'sizzle' }),
    oven: A.hinge(ovenPv, 'x', 1.35, { labels: ['Open the oven', 'Close the oven'], s: 'drawer', sc: 'drawer' }),
  }, { say: 'the play kitchen', labelY: 1.15 });

  // ---------- toy shop: a market stall with an awning, toy fruit and a cash register
  const shp = K.G(r, 4.62, 0, -2.08, RW);
  const awnM = K.m('#ffffff', { map: K.tex.stripes('#e53935', '#ffffff', [3, 1]), r: 0.8, side: true });
  K.RB(shp, 0.84, 0.62, 0.38, 0.02, woodM, 0, 0, 0);
  K.Bs(shp, 0.8, 0.5, 0.004, art('shopfront', '#fff3e0', (g, w, h) => { circ(g, 22, 40, 13, '#e53935'); rect(g, 21, 24, 3, 6, '#5d4037'); g.fillStyle = '#fdd835'; g.beginPath(); g.ellipse(58, 42, 18, 8, -0.4, 0, PI * 2); g.fill(); circ(g, 96, 40, 13, '#fb8c00'); g.fillStyle = '#fb8c00'; g.beginPath(); g.moveTo(122, 30); g.lineTo(150, 40); g.lineTo(122, 50); g.fill(); for (let i = 0; i < 3; i++) rect(g, 30 + i * 40, 66, 24, 18, ['#43a047', '#1e88e5', '#8e24aa'][i]); }, { w: 160, h: 100 }), 0, 0.06, 0.192);
  for (const s of [-1, 1]) K.C(shp, 0.018, 0.018, 1.15, woodD, s * 0.4, 0.62, -0.16, 8);
  const awn = K.Bs(shp, 0.9, 0.012, 0.5, awnM, 0, 0, 0); awn.position.set(0, 1.72, 0.04); awn.rotation.x = 0.32;
  for (let i = 0; i < 9; i++) K.S(shp, 0.05, P(i % 2 ? '#ffffff' : '#e53935', { r: 0.8 }), -0.4 + i * 0.1, 1.63, 0.27, 1, 0.6, 0.3, 8);
  const crate = (x, z, fruit) => {
    const c = K.G(shp, x, 0.62, z);
    for (const s of [-1, 1]) { K.Bs(c, 0.22, 0.07, 0.01, woodM, 0, 0, s * 0.075); K.Bs(c, 0.01, 0.07, 0.15, woodM, s * 0.105, 0, 0); }
    K.Bs(c, 0.22, 0.008, 0.15, woodD, 0, 0, 0);
    fruit(c);
  };
  crate(0.22, 0.07, c => { for (let i = 0; i < 6; i++) K.S(c, 0.03, P(i % 2 ? '#e53935' : '#c62828', { r: 0.45 }), -0.06 + (i % 3) * 0.06, 0.055, -0.03 + Math.floor(i / 3) * 0.06, 1, 1, 1, 8); });
  crate(0.22, -0.11, c => { for (let i = 0; i < 4; i++) { const cr = K.C(c, 0.016, 0.001, 0.12, P('#fb8c00', { r: 0.6 }), -0.07 + i * 0.045, 0.04, 0, 8); cr.rotation.z = PI / 2; cr.position.y = 0.04; } });
  K.Bs(shp, 0.06, 0.04, 0.004, sign('price', 48, 32, '#ffffff', '#1e88e5', [['$1', 22, 16]]), 0.22, 0.63, 0.153);
  // the cash register sits on the counter on the left
  const reg = K.G(shp, -0.18, 0.62, 0.02);
  K.RB(reg, 0.26, 0.1, 0.2, 0.015, P('#42a5f5'), 0, 0, -0.01);
  const keysTop = K.G(reg, 0, 0.1, 0.02); keysTop.rotation.x = 0.35;
  K.RB(keysTop, 0.24, 0.04, 0.14, 0.012, P('#42a5f5'), 0, 0, 0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) K.C(keysTop, 0.011, 0.011, 0.012, P(['#e53935', '#fdd835', '#43a047', '#ffffff'][j]), -0.08 + j * 0.05, 0.04, -0.04 + i * 0.04, 8);
  K.Bs(reg, 0.12, 0.06, 0.06, P('#1565c0'), 0, 0.12, -0.08);
  K.Bs(reg, 0.1, 0.035, 0.004, K.m('#b2ff59', { e: '#76ff03', ei: 0.35 }), 0, 0.135, -0.048);
  const rdr = K.G(reg, 0, 0.012, 0.02); K.RB(rdr, 0.22, 0.05, 0.2, 0.01, P('#fdd835'), 0, 0, 0); K.S(rdr, 0.012, P('#e53935'), 0, 0.025, 0.104, 1, 1, 0.6, 8);
  for (let i = 0; i < 4; i++) K.C(rdr, 0.012, 0.012, 0.004, goldM, -0.06 + i * 0.04, 0.05, 0.03, 10);
  nest(rdr);
  done(reg);
  R.add('pr_register', 'cash-register', reg, { open: A.slide(rdr, 'z', 0.13, { labels: ['Open the cash register', 'Close the cash register'], s: 'ding' }) }, { say: 'the cash register' });
  done(shp);

  // ---------- a tea party: a little round table, two teddy bears and a doll's chair; the tea set is on the table
  const tpG = K.G(r, 3.35, 0, -2.6);
  K.C(tpG, 0.03, 0.03, 0.42, M('#ffffff'), 0, 0, 0, 10); K.C(tpG, 0.16, 0.18, 0.02, M('#ffffff'), 0, 0, 0, 16);
  K.C(tpG, 0.36, 0.36, 0.025, M('#ffffff', { r: 0.5 }), 0, 0.42, 0, 24);
  K.C(tpG, 0.385, 0.42, 0.16, art('cloth', '#f8bbd0', (g, w, h) => { for (let i = 0; i < 12; i++) for (let j = 0; j < 3; j++) circ(g, i * 11 + (j % 2) * 5, 8 + j * 14, 2.5, '#ffffff'); }, { w: 128, h: 40, rep: [3, 1] }), 0, 0.29, 0, 24, true).material.side = THREE.DoubleSide;
  K.C(tpG, 0.385, 0.385, 0.006, M('#f8bbd0', { r: 0.9 }), 0, 0.445, 0, 24);
  const tChair = (a, c) => { const cg = K.G(tpG, Math.sin(a) * 0.52, 0, Math.cos(a) * 0.52, a + PI); const m = P(c); K.RB(cg, 0.26, 0.03, 0.26, 0.01, m, 0, 0.24, 0); for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.C(cg, 0.012, 0.012, 0.24, m, sx * 0.1, 0, sz * 0.1, 6); K.RB(cg, 0.26, 0.24, 0.025, 0.01, m, 0, 0.27, -0.12); return cg; };
  teddy(tChair(PI * 0.15, '#ffcc80'), 0, 0.27, -0.02, 0, '#a1734a', 1.05);
  teddy(tChair(PI * 0.85, '#b39ddb'), 0, 0.27, -0.02, 0, '#e8e0d0', 0.95);
  tChair(PI * 1.5, '#a5d6a7');
  // the tea set: teapot, cups and saucers, a sugar bowl and a plate of cookies
  const ts = K.G(tpG, 0, 0.452, 0);
  const china = M('#ffffff', { r: 0.25 }), dots = art('china', '#ffffff', (g, w, h) => { for (let i = 0; i < 8; i++) circ(g, 4 + i * 8, h / 2, 2.5, '#ec407a'); rect(g, 0, 0, w, 2, '#ec407a'); }, { w: 64, h: 16, r: 0.25 });
  const pot0 = K.G(ts, -0.05, 0, -0.05, 0.4);
  K.S(pot0, 0.07, dots, 0, 0.06, 0, 1, 0.85, 1, 16); K.C(pot0, 0.04, 0.04, 0.012, china, 0, 0, 0, 14);
  K.C(pot0, 0.035, 0.04, 0.018, china, 0, 0.11, 0, 14); K.S(pot0, 0.013, P('#ec407a'), 0, 0.138, 0, 1, 1, 1, 8);
  const spout = K.C(pot0, 0.008, 0.016, 0.09, china, 0, 0, 0, 8); spout.position.set(0.085, 0.08, 0); spout.rotation.z = -0.9;
  K.T(pot0, 0.035, 0.008, china, -0.075, 0.065, 0, PI * 1.3, 0, 0).rotation.z = PI * 0.35;
  nest(pot0);
  for (let i = 0; i < 3; i++) { const a = 0.8 + i * 1.9, x = Math.sin(a) * 0.24, z = Math.cos(a) * 0.24; K.C(ts, 0.045, 0.045, 0.006, china, x, 0, z, 16); K.C(ts, 0.032, 0.022, 0.04, dots, x, 0.006, z, 14); K.T(ts, 0.014, 0.004, china, x + 0.035, 0.03, z, PI * 2, 0, 0); K.C(ts, 0.029, 0.029, 0.002, M('#a1662f', { r: 0.2 }), x, 0.04, z, 12); }
  K.C(ts, 0.035, 0.03, 0.045, dots, 0.12, 0, -0.12, 14); K.C(ts, 0.037, 0.037, 0.01, china, 0.12, 0.045, -0.12, 14);
  K.C(ts, 0.08, 0.075, 0.008, china, 0.06, 0, 0.12, 18);
  for (let i = 0; i < 5; i++) K.C(ts, 0.022, 0.022, 0.008, M('#c8955c', { r: 0.8 }), 0.06 + Math.cos(i * 1.26) * 0.035, 0.008 + (i % 2) * 0.004, 0.12 + Math.sin(i * 1.26) * 0.035, 12);
  done(ts);
  R.add('pr_teaset', 'tea-set', ts, { pour: A.once('Pour the tea', (o, eng) => { if (eng) seq(eng, [[pot0.rotation, { z: -0.65 }, 450], [pot0.rotation, { z: -0.65 }, 700], [pot0.rotation, { z: 0 }, 400]]); }, { s: 'pour' }) }, { say: 'the tea set', ctx: tpG });
  done(tpG);
  R.add('pr_teaparty', 'tea-party', tpG, {}, { say: 'the tea party', labelY: 0.85 });

  // ---------- doctor kit on the floor: open it
  const dk = K.G(r, 2.55, 0, -1.85, -0.5);
  const dkM = P('#e53935', { r: 0.4 });
  K.Bs(dk, 0.32, 0.01, 0.2, dkM, 0, 0, 0);
  for (const s of [-1, 1]) { K.Bs(dk, 0.32, 0.1, 0.01, dkM, 0, 0.01, s * 0.095); K.Bs(dk, 0.01, 0.1, 0.2, dkM, s * 0.155, 0.01, 0); }
  K.Bs(dk, 0.3, 0.002, 0.18, M('#ffffff', { r: 0.9 }), 0, 0.012, 0);
  const syr = K.C(dk, 0.012, 0.012, 0.12, P('#90caf9', { r: 0.2 }), -0.07, 0, 0, 8); syr.rotation.x = PI / 2; syr.position.y = 0.026;
  K.C(dk, 0.018, 0.018, 0.04, P('#fff59d'), 0.06, 0.012, -0.03, 10); K.C(dk, 0.014, 0.014, 0.012, P('#43a047'), 0.06, 0.052, -0.03, 10);
  K.Bs(dk, 0.06, 0.018, 0.04, P('#f8bbd0'), 0.07, 0.012, 0.04);
  const dkLid = K.G(dk, 0, 0.11, -0.1);
  K.Bs(dkLid, 0.33, 0.015, 0.21, dkM, 0, 0, 0.105);
  K.Bs(dkLid, 0.08, 0.004, 0.025, M('#ffffff'), 0, 0.015, 0.105); K.Bs(dkLid, 0.025, 0.004, 0.08, M('#ffffff'), 0, 0.015, 0.105);
  rod(dkLid, 0.006, 0.1, black, 0, 0.03, 0.2, 'x', 6);
  nest(dkLid);
  // a stethoscope and a thermometer next to it
  const steth = [V3(0.2, 0.006, 0.04), V3(0.28, 0.006, 0.12), V3(0.36, 0.006, 0.05), V3(0.32, 0.006, -0.05), V3(0.24, 0.006, -0.06)];
  mesh(dk, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(steth), 20, 0.006, 6), P('#1e88e5'));
  K.C(dk, 0.022, 0.022, 0.012, silverM, 0.2, 0, 0.04, 14); K.S(dk, 0.008, black, 0.24, 0.008, -0.06, 1, 1, 1, 6);
  rod(dk, 0.005, 0.11, white, 0.0, 0.005, 0.18, 'x', 6); K.S(dk, 0.007, red, 0.055, 0.005, 0.18, 1, 1, 1, 6);
  done(dk);
  R.add('pr_doctor', 'doctor-kit', dk, { open: A.hinge(dkLid, 'x', -1.7, { labels: ['Open the doctor kit', 'Close the doctor kit'], s: 'drawer', sc: 'drawer' }) }, { say: 'the doctor kit' });

  // ---------- dress-up corner: a costume rack, a mirror, a trunk with a crown and a magic wand, a mask on a hook
  const rack = K.G(deco, 4.62, 0, -0.8, RW);
  for (const s of [-1, 1]) { K.C(rack, 0.014, 0.014, 1.18, chromeM, s * 0.62, 0, 0, 8); rod(rack, 0.012, 0.36, chromeM, s * 0.62, 0.012, 0, 'z', 8); for (const z of [-1, 1]) K.S(rack, 0.02, black, s * 0.62, 0.02, z * 0.18, 1, 1, 1, 6); }
  rod(rack, 0.012, 1.26, chromeM, 0, 1.18, 0, 'x', 8);
  const hanger = (p, x) => { K.T(p, 0.02, 0.003, chromeM, x, 1.2, 0, PI * 1.3, 0, 0); const bar = K.G(p, x, 1.14, 0); for (const s of [-1, 1]) { const b = rod(bar, 0.004, 0.2, woodM, s * 0.09, 0.0, 0, 'x', 6); b.rotation.z = PI / 2 - s * 0.35; } return bar; };
  const garment = (p, x, pts, mat, z = 0, s = 1) => { hanger(p, x); const g0 = flat(p, pts, mat, x, 1.14, z, 0.012, 0.004); g0.scale.set(s, s, 1); return g0; };
  const dressPts = [[0, -0.02], [0.07, -0.02], [0.09, -0.15], [0.07, -0.25], [0.2, -0.68], [-0.2, -0.68], [-0.07, -0.25], [-0.09, -0.15], [-0.07, -0.02]];
  const vestPts = [[0.06, -0.02], [0.16, -0.06], [0.17, -0.48], [0.02, -0.48], [0.0, -0.2], [-0.02, -0.48], [-0.17, -0.48], [-0.16, -0.06], [-0.06, -0.02], [0, -0.12]];
  const onesiePts = [[0.07, -0.02], [0.2, -0.06], [0.3, -0.3], [0.24, -0.33], [0.17, -0.2], [0.17, -0.55], [0.15, -0.85], [0.03, -0.85], [0.0, -0.6], [-0.03, -0.85], [-0.15, -0.85], [-0.17, -0.55], [-0.17, -0.2], [-0.24, -0.33], [-0.3, -0.3], [-0.2, -0.06], [-0.07, -0.02]];
  garment(rack, -0.5, dressPts, art('dress', '#ce93d8', (g, w, h) => { for (let i = 0; i < 30; i++) circ(g, (i * 29) % w, (i * 41) % h, 1.6, '#fff9c4'); rect(g, 0, h * 0.3, w, 6, '#ab47bc'); }, { w: 64, h: 96, rep: [3, 3] }), 0.02);
  garment(rack, 0.28, vestPts, M('#3e2723', { r: 0.9 }), 0.035);
  for (let i = 0; i < 3; i++) K.S(rack, 0.008, goldM, 0.31, 1.06 - i * 0.1, 0.05, 1, 1, 0.5, 6);
  garment(rack, 0.45, onesiePts, art('dino', '#66bb6a', (g, w, h) => { g.fillStyle = '#c5e1a5'; g.beginPath(); g.ellipse(w / 2, h * 0.45, w * 0.18, h * 0.22, 0, 0, PI * 2); g.fill(); for (let i = 0; i < 14; i++) circ(g, (i * 23) % w, (i * 37) % h, 3, '#388e3c'); }, { w: 64, h: 96 }), -0.035, 0.72);
  // the superhero costume (cape and suit) is the one you can put on
  const cos = K.G(r, 4.62, 0, -0.88, RW);
  hanger(cos, 0);
  flat(cos, [[-0.09, -0.02], [0.09, -0.02], [0.26, -0.8], [-0.26, -0.8]], M('#c62828', { r: 0.8, side: true }), 0, 1.14, -0.02, 0.008, 0);
  flat(cos, teePts, M('#1e88e5', { r: 0.85 }), 0, 1.14, 0.012, 0.014, 0.004);
  flat(cos, star5(0.07, 0.03), P('#fdd835'), 0, 0.93, 0.024, 0.006, 0);
  done(cos);
  R.add('pr_costume', 'costume', cos, { wear: A.take(cos, V3(3.7, 1.0, -0.88), { labels: ['Put on the costume', 'Take off the costume'], hide: true }) }, { say: 'the costume', labelY: 1.32 });
  // a mirror on the wall: look in it and it shines
  const mr = K.G(r, 4.96, 0.25, 0.3, RW);
  K.RB(mr, 0.56, 1.16, 0.03, 0.02, P('#4fc3f7'), 0, 0, 0);
  for (let i = 0; i < 6; i++) K.S(mr, 0.03, P(['#fdd835', '#f06292', '#81c784'][i % 3]), (i % 2 ? 1 : -1) * 0.27, 0.15 + Math.floor(i / 2) * 0.43, 0.02, 1, 1, 0.5, 8);
  const glassMr = keep(K.P(mr, 0.46, 1.06, K.m('#e6eef3', { mt: 1, r: 0.04 }), 0, 0.58, 0.017));
  const shine = keep(K.P(mr, 0.12, 1.06, K.m('#ffffff', { basic: true, o: 0.35 }), -0.2, 0.58, 0.019)); shine.visible = false; shine.rotation.z = 0.25; shine.scale.y = 0.95;
  done(mr);
  R.add('pr_mirror', 'mirror', mr, { look: A.once('Look in the mirror', (o, eng) => { if (!eng) return; shine.visible = true; shine.position.x = -0.18; eng.tween(shine.position, { x: 0.18 }, 650, () => { shine.visible = false; }); }, { s: 'chime' }) }, { say: 'the mirror', focus: glassMr });
  // the dress-up trunk (open), with fabric spilling out
  const trk = K.G(deco, 4.62, 0, 1.0, RW);
  const trkM = M('#8d5a3b', { r: 0.7 }), bandM = goldM;
  K.Bs(trk, 0.7, 0.02, 0.38, trkM, 0, 0, 0);
  for (const s of [-1, 1]) { K.Bs(trk, 0.7, 0.36, 0.02, trkM, 0, 0.02, s * 0.18); K.Bs(trk, 0.02, 0.36, 0.38, trkM, s * 0.34, 0.02, 0); for (const y of [0.06, 0.3]) K.Bs(trk, 0.72, 0.02, 0.005, bandM, 0, y, s * 0.193); }
  const tlid = K.G(trk, 0, 0.38, -0.19); tlid.rotation.x = -1.75; K.Bs(tlid, 0.72, 0.03, 0.39, trkM, 0, 0, 0.195); K.Bs(tlid, 0.74, 0.032, 0.02, bandM, 0, -0.001, 0.36);
  for (const [x, z, c, s] of [[-0.18, 0.02, '#ce93d8', 1.4], [0.08, -0.05, '#4fc3f7', 1.2], [0.2, 0.08, '#ef5350', 1], [-0.02, 0.1, '#fff176', 1.1]]) K.S(trk, 0.12, fabric(c), x, 0.33, z, s, 0.4, 1, 10);
  // the crown sits on the fabric
  const crn = K.G(r, 4.55, 0.4, 1.12, RW);
  const crPts = []; for (let i = 0; i <= 10; i++) crPts.push([-0.09 + i * 0.018, i % 2 ? 0.05 : 0.09]);
  for (let k = 0; k < 4; k++) { const side = K.G(crn, 0, 0, 0, k * PI / 2); flat(side, [[-0.09, 0], [0.09, 0], ...crPts.slice().reverse()], goldM, 0, 0, 0.09, 0.006, 0); }
  for (let k = 0; k < 4; k++) { const a = k * PI / 2; K.S(crn, 0.012, P(['#e53935', '#1e88e5', '#43a047', '#8e24aa'][k], { r: 0.15 }), Math.sin(a) * 0.096, 0.03, Math.cos(a) * 0.096, 1, 1, 0.5, 8); }
  done(crn);
  R.add('pr_crown', 'crown', crn, { wear: A.take(crn, V3(3.8, 1.5, 1.1), { labels: ['Put on the crown', 'Take off the crown'], hide: true }) }, { say: 'the crown' });
  // the magic wand leans out of the trunk
  const wnd = K.G(r, 4.47, 0.38, 0.78, RW);
  const wndB = K.G(wnd); wndB.rotation.z = 0.45;
  K.C(wndB, 0.006, 0.006, 0.34, P('#ec407a'), 0, -0.1, 0, 8);
  flat(wndB, star5(0.05, 0.022), P('#fdd835', { r: 0.3 }), 0, 0.27, 0, 0.012, 0.003);
  for (let i = 0; i < 2; i++) { const rb = K.Bs(wndB, 0.006, 0.12, 0.002, M(['#4fc3f7', '#b39ddb'][i], { r: 0.9 }), 0, 0, 0); rb.position.set(-0.01 + i * 0.02, 0.17, 0); rb.rotation.z = (i ? -1 : 1) * 0.25; }
  const wsp = K.G(wndB, 0, 0.27, 0); for (let i = 0; i < 6; i++) { const a = i * PI / 3; flat(wsp, star5(0.016, 0.007), K.m('#fff59d', { e: '#ffeb3b', ei: 1.2 }), Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0, 0.004, 0); } nest(wsp); wsp.visible = false;
  nest(wndB);
  done(wnd);
  R.add('pr_wand', 'magic-wand', wnd, { wave: A.once('Wave the magic wand', (o, eng) => {
    if (!eng) return; wiggle(eng, wndB, 'z', 0.35, 4, 130); wsp.visible = true; wsp.scale.setScalar(0.3); eng.tween(wsp.scale, { x: 1.3, y: 1.3, z: 1.3 }, 700, () => { wsp.visible = false; });
  }, { s: 'chime' }) }, { say: 'the magic wand' });
  // a mask on a hook above the trunk
  const msk = K.G(r, 4.975, 1.32, 1.0, RW);
  K.C(msk, 0.006, 0.006, 0.03, chromeM, 0, 0.1, -0.01, 6).rotation.x = PI / 2;
  const mskPts = []; for (let i = 0; i <= 28; i++) { const a = i / 28 * PI * 2, x = Math.cos(a) * 0.12, y = Math.sin(a) * (0.05 + 0.015 * Math.cos(2 * a)); mskPts.push([x, y + (Math.abs(x) < 0.025 && y < 0 ? 0.02 : 0)]); }
  flat(msk, mskPts, P('#7e57c2', { r: 0.5 }), 0, 0.05, 0.008, 0.01, 0.004);
  for (const s of [-1, 1]) K.S(msk, 0.025, black, s * 0.055, 0.055, 0.016, 1.3, 0.8, 0.2, 10);
  for (let i = 0; i < 5; i++) { const ft = K.S(msk, 0.02, M(['#fdd835', '#f06292', '#4fc3f7', '#f06292', '#fdd835'][i], { r: 0.8 }), (i - 2) * 0.03, 0.125, 0.005, 0.5, 1.8, 0.2, 6); ft.rotation.z = (i - 2) * -0.25; }
  for (const sd of [-1, 1]) { const el = K.C(msk, 0.0015, 0.0015, 0.122, M('#212121'), 0, 0, 0, 4); el.rotation.z = PI / 2 - sd * 0.334; el.position.set(sd * 0.0575, 0.08, -0.002); }
  done(msk);
  R.add('pr_mask', 'mask', msk, { wear: A.take(msk, V3(3.9, 1.45, 1.0), { labels: ['Put on the mask', 'Take off the mask'], hide: true }) }, { say: 'the mask' });

  // ---------- sword and shield leaning on the wall
  const swd = K.G(r, 4.86, 0, 1.55, RW);
  const swdB = K.G(swd, 0, 0, 0); swdB.rotation.x = -0.18;
  K.Bs(swdB, 0.05, 0.48, 0.012, K.m('#cfd8dc', { mt: 0.6, r: 0.3 }), 0, 0.18, 0);
  flat(swdB, [[-0.025, 0], [0.025, 0], [0, 0.06]], K.m('#cfd8dc', { mt: 0.6, r: 0.3 }), 0, 0.66, 0, 0.012, 0);
  K.Bs(swdB, 0.18, 0.025, 0.03, goldM, 0, 0.155, 0); K.C(swdB, 0.016, 0.016, 0.13, M('#5d4037', { r: 0.8 }), 0, 0.025, 0, 8); K.S(swdB, 0.022, goldM, 0, 0.02, 0, 1, 1, 1, 8);
  nest(swdB);
  done(swd);
  R.add('pr_sword', 'sword', swd, { swing: A.once('Swing the sword', (o, eng) => wiggle(eng, swdB, 'z', 0.45, 4, 150), { s: 'swing' }) }, { say: 'the sword' });
  const shd = K.G(r, 4.84, 0, 1.92, RW);
  const shdB = K.G(shd, 0, 0.27, 0); shdB.rotation.x = -0.22;
  K.C(shdB, 0.24, 0.24, 0.03, art('shield', '#1565c0', (g, w, h) => { g.fillStyle = '#fdd835'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -PI / 2 + i * PI / 5, rr = i % 2 ? 9 : 22; g.lineTo(w / 2 + Math.cos(a) * rr, h / 2 + Math.sin(a) * rr); } g.closePath(); g.fill(); }, { w: 64, h: 64 }), 0, -0.015, 0, 24).rotation.x = PI / 2;
  K.T(shdB, 0.24, 0.016, K.m('#cfd8dc', { mt: 0.7, r: 0.3 }), 0, 0, 0.0, PI * 2, 0, 0);
  K.S(shdB, 0.045, K.m('#cfd8dc', { mt: 0.7, r: 0.3 }), 0, 0, 0.02, 1, 1, 0.5, 12);
  nest(shdB);
  done(shd);
  R.add('pr_shield', 'shield', shd, { hold: A.once('Hold up the shield', (o, eng) => bob(eng, shdB, 0.12, 1, 260), { s: 'swing' }) }, { say: 'the shield' });

  // ---------- treasure chest: open it to see the gold
  const chs = K.G(r, 4.32, 0, 2.15, RW);
  const chW = K.m('#ffffff', { map: K.tex.wood('#8d5a3b', '#7a4b30', [1, 1]), r: 0.7 });
  K.Bs(chs, 0.5, 0.02, 0.32, chW, 0, 0, 0);
  for (const s of [-1, 1]) { K.Bs(chs, 0.5, 0.26, 0.02, chW, 0, 0.02, s * 0.15); K.Bs(chs, 0.02, 0.26, 0.32, chW, s * 0.24, 0.02, 0); }
  for (const x of [-0.17, 0.17]) K.Bs(chs, 0.03, 0.27, 0.33, bandM, x, 0.0, 0);
  K.Bs(chs, 0.46, 0.15, 0.28, M('#4e342e'), 0, 0.02, 0);
  const coinM = K.m('#ffd54f', { mt: 0.85, r: 0.25, e: '#ff8f00', ei: 0.12 });
  for (let i = 0; i < 26; i++) { const a = i * 2.4, rr = (i % 5) * 0.035; K.C(chs, 0.02, 0.02, 0.006, coinM, Math.cos(a) * rr * 1.4, 0.17 + (4 - (i % 5)) * 0.008, Math.sin(a) * rr * 0.8, 12); }
  for (const [x, z, c] of [[-0.1, 0.05, '#e53935'], [0.08, -0.04, '#1e88e5'], [0.14, 0.06, '#43a047'], [-0.04, -0.07, '#ab47bc']]) K.S(chs, 0.02, K.m(c, { r: 0.08, mt: 0.2 }), x, 0.215, z, 1, 0.8, 1, 8);
  const pearl = []; for (let i = 0; i <= 10; i++) { const a = i / 10 * PI; pearl.push(V3(-0.15 + i * 0.03, 0.22 + Math.sin(a) * 0.05, 0.13)); }
  for (const q of pearl) K.S(chs, 0.009, M('#fafafa', { r: 0.2 }), q.x, q.y, q.z, 1, 1, 1, 6);
  const chLid = K.G(chs, 0, 0.28, -0.16);
  mesh(chLid, new THREE.CylinderGeometry(0.16, 0.16, 0.5, 14, 1, false, 0, PI), chW, 0, 0, 0.16).rotation.z = PI / 2;
  for (const x of [-0.17, 0.17]) mesh(chLid, new THREE.CylinderGeometry(0.168, 0.168, 0.03, 14, 1, false, 0, PI), bandM, x, 0, 0.16).rotation.z = PI / 2;
  K.Bs(chLid, 0.06, 0.07, 0.02, bandM, 0, -0.04, 0.325);
  nest(chLid);
  done(chs);
  R.add('pr_chest', 'treasure-chest', chs, { open: A.hinge(chLid, 'x', -1.85, { labels: ['Open the treasure chest', 'Close the treasure chest'], s: 'door', sc: 'doorClose' }) }, { say: 'the treasure chest' });

  // ---------- pirate ship on the floor: it rocks on the waves
  const shpG = K.G(r, 3.55, 0, 1.4, -0.9);
  const shipB = K.G(shpG);
  const hullPts = [[-0.32, 0.2], [0.36, 0.2], [0.3, 0.08], [0.2, 0.0], [-0.24, 0.0], [-0.3, 0.07]];
  flat(shipB, hullPts, M('#6d4c41', { r: 0.6 }), 0, 0, 0, 0.2, 0.02);
  K.Bs(shipB, 0.66, 0.02, 0.2, M('#a1887f'), 0, 0.19, 0);
  K.Bs(shipB, 0.66, 0.03, 0.004, M('#fdd835'), 0, 0.15, 0.121); K.Bs(shipB, 0.66, 0.03, 0.004, M('#fdd835'), 0, 0.15, -0.121);
  for (const x of [-0.14, 0.02, 0.18]) for (const s of [-1, 1]) { K.C(shipB, 0.018, 0.018, 0.006, black, x, 0.1, s * 0.122, 10).rotation.x = PI / 2; rod(shipB, 0.012, 0.05, M('#263238'), x, 0.1, s * 0.13, 'z', 8); }
  K.Bs(shipB, 0.16, 0.12, 0.18, M('#8d6e63'), -0.22, 0.21, 0);
  K.C(shipB, 0.012, 0.014, 0.62, woodD, 0.04, 0.21, 0, 8);
  const sailM = M('#fffde7', { r: 0.9, side: true });
  for (const [y, w, h] of [[0.33, 0.3, 0.2], [0.56, 0.22, 0.15]]) { const sl = K.Bs(shipB, w, h, 0.006, sailM, 0.04, y, 0.015); sl.scale.z = 1; rod(shipB, 0.006, w + 0.04, woodD, 0.04, y + h, 0.0, 'x', 6); }
  K.Bs(shipB, 0.1, 0.06, 0.003, art('jolly', '#1a1a1a', (g, w, h) => { circ(g, w / 2, h * 0.42, 8, '#ffffff'); circ(g, w / 2 - 3, h * 0.38, 2, '#1a1a1a'); circ(g, w / 2 + 3, h * 0.38, 2, '#1a1a1a'); g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.beginPath(); g.moveTo(w / 2 - 12, h * 0.7); g.lineTo(w / 2 + 12, h * 0.9); g.moveTo(w / 2 + 12, h * 0.7); g.lineTo(w / 2 - 12, h * 0.9); g.stroke(); }, { w: 48, h: 32 }), 0.1, 0.77, 0);
  rod(shipB, 0.008, 0.2, woodD, 0.42, 0.22, 0, 'x', 6);
  nest(shipB);
  done(shpG);
  R.add('pr_ship', 'ship', shpG, { rock: A.once('Rock the ship', (o, eng) => wiggle(eng, shipB, 'x', 0.18, 6, 260), { s: 'splash' }) }, { say: 'the ship', front: V3(0, 0.35, 1) });

  // ---------- water table with a boat and a submarine
  const wt = K.G(deco, 2.8, 0, 0.42);
  const wtM = P('#4fc3f7', { r: 0.35 }), wtD = P('#0288d1', { r: 0.4 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.C(wt, 0.022, 0.022, 0.38, P('#fdd835'), sx * 0.36, 0, sz * 0.2, 8);
  K.Bs(wt, 0.82, 0.015, 0.52, wtD, 0, 0.37, 0);
  for (const s of [-1, 1]) { K.RB(wt, 0.82, 0.17, 0.025, 0.01, wtM, 0, 0.385, s * 0.25); K.RB(wt, 0.025, 0.17, 0.52, 0.01, wtM, s * 0.4, 0.385, 0); }
  const water = K.Bs(wt, 0.78, 0.004, 0.48, K.m('#4fc3f7', { o: 0.45, r: 0.05 }), 0, 0.5, 0); water.castShadow = false;
  K.S(wt, 0.03, P('#fdd835'), 0.28, 0.505, 0.14, 1, 0.8, 1, 8); K.S(wt, 0.015, P('#fdd835'), 0.31, 0.53, 0.14, 1, 1, 1, 6);
  const bt = K.G(r, 2.62, 0.495, 0.32, 0.2);
  K.RB(bt, 0.18, 0.05, 0.08, 0.02, P('#e53935'), 0, 0, 0); flat(bt, [[0.09, 0], [0.13, 0.05], [0.09, 0.05]], P('#e53935'), 0, 0, 0, 0.08, 0.005);
  K.RB(bt, 0.07, 0.05, 0.06, 0.01, white, -0.02, 0.05, 0); K.C(bt, 0.003, 0.003, 0.12, woodD, 0.04, 0.05, 0, 6);
  flat(bt, [[0, 0], [0.06, 0.03], [0, 0.06]], P('#fdd835', { side: true }), 0.04, 0.1, 0, 0.002, 0);
  done(bt);
  R.add('pr_boat', 'boat', bt, { sail: A.once('Sail the boat', (o, eng) => { if (eng) seq(eng, [[bt.position, { x: 2.78, z: 0.55 }, 1100], [bt.position, { x: 2.62, z: 0.32 }, 1100]]); wiggle(eng, bt, 'x', 0.1, 6, 180); }, { s: 'splash' }) }, { say: 'the boat' });
  const sb = K.G(r, 2.98, 0.47, 0.32, 2.4);
  const subM = P('#fdd835', { r: 0.35 });
  K.S(sb, 0.05, subM, 0, 0.0, 0, 2, 1, 1, 12); K.RB(sb, 0.06, 0.04, 0.035, 0.012, subM, 0.0, 0.035, 0);
  K.C(sb, 0.005, 0.005, 0.06, grey, 0.015, 0.07, 0, 6); rod(sb, 0.005, 0.02, grey, 0.025, 0.13, 0, 'x', 6);
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) K.C(sb, 0.012, 0.012, 0.004, P('#4fc3f7', { r: 0.1 }), -0.05 + i * 0.04, 0.005, s * 0.049, 10).rotation.x = PI / 2;
  const prop = K.G(sb, -0.105, 0, 0); for (let i = 0; i < 3; i++) { const b = K.Bs(prop, 0.004, 0.035, 0.012, P('#e53935'), 0, -0.017, 0); b.rotation.x = i * PI * 2 / 3; } nest(prop);
  done(sb);
  R.add('pr_sub', 'submarine', sb, { dive: A.once('Dive the submarine', (o, eng) => { if (!eng) return; seq(eng, [[sb.position, { y: 0.44 }, 700], [sb.position, { y: 0.44 }, 600], [sb.position, { y: 0.47 }, 700]]); eng.tween(prop.rotation, { x: prop.rotation.x + PI * 10 }, 2000); }, { s: 'splash' }) }, { say: 'the submarine' });

  // ---------- play tent (a teepee) in the front right corner: open the door flap
  const tnt = K.G(r, 4.05, 0, 3.45, RW - 0.25);
  const tentM = K.m('#ffffff', { map: K.canvasTex('pr-tent', 128, 128, (g, w, h) => { rect(g, 0, 0, w, h, '#fff8e1'); for (let i = 0; i < 4; i++) rect(g, 0, 18 + i * 30, w, 8, ['#26a69a', '#ef6f6c', '#f2b134', '#7e57c2'][i]); for (let i = 0; i < 16; i++) { g.fillStyle = '#ef6f6c'; g.beginPath(); g.moveTo(i * 8, 120); g.lineTo(i * 8 + 4, 112); g.lineTo(i * 8 + 8, 120); g.fill(); } }, [3, 1]), r: 0.95, side: true });
  K.C(tnt, 0.06, 0.62, 1.5, tentM, 0, 0, 0, 24, true);
  for (let i = 0; i < 5; i++) { const a = i * PI * 2 / 5 + 0.3, pole = K.C(tnt, 0.008, 0.008, 1.9, woodM, 0, 0, 0, 6); pole.position.set(Math.sin(a) * 0.3, 0.95, Math.cos(a) * 0.3); pole.rotation.set(-Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36); }
  const DOOR_W = 0.2, DOOR_H = 0.9, slope = Math.atan(0.56 / 1.5);
  const doorway = K.G(tnt, 0, DOOR_H, 0.62 - DOOR_H * Math.tan(slope) + 0.008); doorway.rotation.x = -slope;
  flat(doorway, [[-DOOR_W, -DOOR_H / Math.cos(slope)], [DOOR_W, -DOOR_H / Math.cos(slope)], [0, 0]], M('#3e2f2a', { r: 1 }), 0, 0, -0.004, 0.002, 0);
  const flap = K.G(doorway, 0, 0, 0.004);
  flat(flap, [[-DOOR_W - 0.02, -DOOR_H / Math.cos(slope)], [DOOR_W + 0.02, -DOOR_H / Math.cos(slope)], [0, 0]], M('#26a69a', { r: 0.95, side: true }), 0, 0, 0, 0.004, 0);
  K.T(flap, 0.02, 0.004, P('#fdd835'), 0, -0.25, 0.006, PI * 2, 0, 0);
  nest(flap);
  nest(doorway);
  K.S(tnt, 0.1, M('#ffcc80', { r: 0.95 }), 0.0, 0.08, 0.1, 2.2, 0.5, 2.2, 12);
  done(tnt);
  R.add('pr_tent', 'play-tent', tnt, { open: { type: 'toggle', labels: ['Open the tent', 'Close the tent'], full: true,
    apply(v, ob, eng, opts) { snd(eng, opts, 'zip'); tw(eng, flap.scale, { y: v ? 0.12 : 1 }, 500, opts); } } }, { say: 'the play tent', labelY: 1.6 });

  // ================= middle of the room: the play mat, a wooden train set, a block tower, games and vehicles
  const mat = K.G(r, 0.2, 0, 0);
  K.Bs(mat, 3.4, 0.012, 3.4, K.m('#ffffff', { map: K.canvasTex('pr-mat', 256, 256, (g, w, h) => {
    const cols = ['#ef9a9a', '#fff59d', '#90caf9', '#a5d6a7', '#ffcc80', '#ce93d8'], n = 6, s = w / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) rect(g, i * s, j * s, s, s, cols[(i + j * 2) % 6]);
    g.strokeStyle = 'rgba(0,0,0,0.12)'; g.lineWidth = 1.5;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { g.strokeRect(i * s, j * s, s, s); g.beginPath(); g.arc(i * s + s, j * s + s / 2, 4, 0, PI * 2); g.stroke(); }
  }), r: 0.85 }), 0, 0, 0);
  done(mat);
  R.add('pr_mat', 'play-mat', mat, {}, { say: 'the play mat', aim: R.aimFloor(0.01) });
  const MT = 0.012;   // top of the mat

  // the wooden train set: an oval track and a train you can start and stop
  const TRX = 0.95, TRZ = 0.62;
  const trn = K.G(r, 0.15, MT, 0.05);
  const ring = (ro, ri, dep, mat_, y) => { const s = new THREE.Shape(); s.absellipse(0, 0, TRX + ro, TRZ + ro, 0, PI * 2, false, 0); const hole = new THREE.Path(); hole.absellipse(0, 0, TRX + ri, TRZ + ri, 0, PI * 2, true, 0); s.holes.push(hole); const geo = new THREE.ExtrudeGeometry(s, { depth: dep, bevelEnabled: false, curveSegments: 48 }); geo.rotateX(-PI / 2); return mesh(trn, geo, mat_, 0, y, 0); };
  ring(0.045, -0.045, 0.014, K.m('#ffffff', { map: K.tex.wood('#e5c48f', '#d9b67f', [4, 1]), r: 0.6 }), 0);
  for (const off of [-0.02, 0.02]) ring(off + 0.004, off - 0.004, 0.001, M('#a1764b', { r: 0.8 }), 0.014);
  // tunnel over one end of the track
  const tun = K.G(trn, -TRX, 0, 0);
  mesh(tun, new THREE.CylinderGeometry(0.17, 0.17, 0.22, 16, 1, true, -PI / 2, PI), M('#66bb6a', { r: 0.8, side: true }), 0, 0, 0).rotation.x = -PI / 2;
  for (const s of [-1, 1]) mesh(tun, new THREE.CylinderGeometry(0.185, 0.185, 0.02, 16, 1, false, -PI / 2, PI), M('#8d6e63'), 0, 0, s * 0.11).rotation.x = -PI / 2;
  // the train: an engine, a coal car and a wagon with blocks, all following the track
  const NS = 360, eTh = [], eS = [0];
  for (let i = 0; i <= NS; i++) eTh.push(i / NS * PI * 2);
  for (let i = 1; i <= NS; i++) { const a = eTh[i - 1], b = eTh[i]; eS.push(eS[i - 1] + Math.hypot(TRX * (Math.cos(b) - Math.cos(a)), TRZ * (Math.sin(b) - Math.sin(a)))); }
  const eL = eS[NS];
  const thAt = s => { s = ((s % eL) + eL) % eL; let lo = 0, hi = NS; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (eS[mid] <= s) lo = mid; else hi = mid; } return eTh[lo] + (eTh[hi] - eTh[lo]) * (s - eS[lo]) / (eS[hi] - eS[lo]); };
  const cars = [], carsG = K.G(trn);
  const car = (build) => { const g = K.G(carsG); build(g); for (const x of [-0.05, 0.05]) for (const s of [-1, 1]) wheel(g, x, 0.022, s * 0.036, 0.02, 0.01, black, P('#fdd835')); nest(g); cars.push(g); return g; };
  car(g => { K.RB(g, 0.17, 0.03, 0.07, 0.008, P('#1e88e5'), 0, 0.02, 0); rod(g, 0.03, 0.1, P('#e53935'), 0.03, 0.08, 0, 'x', 14); K.RB(g, 0.06, 0.08, 0.075, 0.01, P('#e53935'), -0.05, 0.05, 0); K.RB(g, 0.075, 0.015, 0.085, 0.006, P('#1e88e5'), -0.05, 0.13, 0); K.C(g, 0.014, 0.02, 0.05, black, 0.06, 0.1, 0, 10); K.S(g, 0.012, P('#fdd835'), 0.085, 0.08, 0, 1, 1, 1, 8); });
  car(g => { K.RB(g, 0.13, 0.03, 0.07, 0.008, P('#43a047'), 0, 0.02, 0); K.RB(g, 0.11, 0.05, 0.065, 0.008, P('#43a047'), 0, 0.05, 0); for (let i = 0; i < 6; i++) K.S(g, 0.016, M('#263238', { r: 0.9 }), -0.035 + (i % 3) * 0.035, 0.105, (i > 2 ? 1 : -1) * 0.012, 1, 0.8, 1, 6); });
  car(g => { K.RB(g, 0.13, 0.03, 0.07, 0.008, P('#fdd835'), 0, 0.02, 0); K.Bs(g, 0.12, 0.04, 0.005, P('#fb8c00'), 0, 0.05, 0.03); K.Bs(g, 0.12, 0.04, 0.005, P('#fb8c00'), 0, 0.05, -0.03); for (const [x, c] of [[-0.03, red], [0.0, blue], [0.03, purple]]) K.Bs(g, 0.028, 0.028, 0.028, c, x, 0.05, 0); });
  let trainS = 0.6, trainOn = false;
  const placeTrain = () => cars.forEach((g, k) => { const th = thAt(trainS - k * 0.2); g.position.set(TRX * Math.cos(th), 0.014, TRZ * Math.sin(th)); g.rotation.y = Math.atan2(-TRZ * Math.cos(th), -TRX * Math.sin(th)); });
  placeTrain(); nest(carsG);
  R.tick(dt => { if (trainOn) { trainS += dt * 0.34; placeTrain(); } });
  done(trn);
  R.add('pr_train', 'train', trn, { go: A.power(v => { trainOn = v; }, { labels: ['Start the train', 'Stop the train'], s: 'choo' }) }, { say: 'the train', whole: carsG, front: V3(0.2, 0.5, 1) });

  // the block tower: knock it down and build it again
  const tw0 = K.G(r, -1.05, MT, -1.2, 0.3);
  const tBlocks = [], tCols = [red, yellow, blue, green, orange, purple, teal, pink];
  const tHome = [], tDown = [];
  for (let i = 0; i < 8; i++) {
    const bl = keep(K.RB(tw0, 0.09, 0.09, 0.09, 0.01, tCols[i], 0, i * 0.09, 0)); bl.rotation.y = (i % 2) * 0.25; tBlocks.push(bl);
    tHome.push([bl.position.clone(), bl.rotation.clone()]);
    const a = i * 0.8 + 0.3, d = 0.14 + i * 0.045;
    tDown.push([V3(Math.cos(a) * d, 0.045, Math.sin(a) * d + 0.05), new THREE.Euler((i % 3) * PI / 2, a, (i % 2) * PI / 2)]);
  }
  done(tw0);
  R.add('pr_tower', 'tower', tw0, { fall: { type: 'toggle', labels: ['Knock down the tower', 'Build the tower'], full: true,
    apply(v, ob, eng, opts) {
      snd(eng, opts, v ? 'tumble' : 'pop');
      tBlocks.forEach((bl, i) => {
        const [p, e] = v ? tDown[i] : tHome[i];
        const go = () => { tw(eng, bl.position, { x: p.x, y: p.y, z: p.z }, 450, opts); tw(eng, bl.rotation, { x: e.x, y: e.y, z: e.z }, 450, opts); };
        if (!eng || opts.instant) go(); else setTimeout(go, v ? (7 - i) * 40 : i * 110);
      });
    } } }, { say: 'the tower', labelY: 0.8 });
  // building blocks in a little pile
  const bp = K.G(r, -1.1, MT, -0.5, -0.4);
  for (const [x, y, z, c, w, h, d, ry] of [[0, 0, 0, red, 0.18, 0.045, 0.09, 0], [0.12, 0, 0.08, blue, 0.09, 0.09, 0.09, 0.4], [-0.1, 0, 0.12, yellow, 0.09, 0.09, 0.09, -0.2], [0.02, 0.045, 0, green, 0.09, 0.09, 0.09, 0.15], [0.16, 0, -0.08, orange, 0.18, 0.045, 0.09, 1.1], [-0.12, 0, -0.06, purple, 0.09, 0.045, 0.09, 0.7]]) K.RB(bp, w, h, d, 0.008, c, x, y, z).rotation.y = ry;
  const arch = K.G(bp, -0.02, 0, 0.22, 0.3); for (const s of [-1, 1]) K.RB(arch, 0.04, 0.08, 0.06, 0.006, teal, s * 0.05, 0, 0); K.RB(arch, 0.16, 0.04, 0.06, 0.006, pink, 0, 0.08, 0);
  flat(bp, [[-0.045, 0], [0.045, 0], [0, 0.06]], red, 0.02, 0.135, 0, 0.09, 0.004);
  // one cube waits on the floor: build, and it goes up on the arch
  const topB = keep(K.RB(bp, 0.06, 0.06, 0.06, 0.008, purple, 0.2, 0, 0.27)); topB.rotation.y = 0.3;
  done(bp);
  R.add('pr_blocks', 'building-blocks', bp, { build: { type: 'toggle', labels: ['Build a house with the blocks', 'Take the top block off'], full: true,
    apply(v, ob, eng, opts) {
      snd(eng, opts, v ? 'pop' : 'click');
      const to = v ? { x: -0.02, y: 0.15, z: 0.22 } : { x: 0.2, y: 0.03, z: 0.27 };
      if (eng && !opts.instant) seq(eng, [[topB.position, { y: 0.24 }, 260], [topB.position, to, 320]]); else topB.position.set(to.x, to.y, to.z);
    } } }, { say: 'the building blocks' });
  // a board game with counters, and the dice
  const bg = K.G(r, 1.45, MT, -1.15, -0.2);
  K.RB(bg, 0.44, 0.012, 0.44, 0.004, M('#ffffff'), 0, 0, 0);
  K.P(bg, 0.42, 0.42, art('boardgame', '#fffde7', (g, w, h) => {
    const n = 8, s = w / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) rect(g, i * s + 1, j * s + 1, s - 2, s - 2, (i + j) % 2 ? '#c5e1a5' : '#fff59d');
    g.strokeStyle = '#43a047'; g.lineWidth = 5; g.beginPath(); g.moveTo(s * 1.5, s * 6.5); g.lineTo(s * 3.5, s * 2.5); g.stroke();
    g.strokeStyle = '#e53935'; g.lineWidth = 4; g.beginPath(); g.moveTo(s * 6.5, s * 1.5); g.bezierCurveTo(s * 4, s * 3, s * 7, s * 4, s * 5.5, s * 6.5); g.stroke();
    g.strokeStyle = '#8d6e63'; g.lineWidth = 2; for (let k = 0; k < 6; k++) { g.beginPath(); g.moveTo(s * 5 + k * 4, s * 4.2 - k * 6); g.lineTo(s * 5.8 + k * 4, s * 4.4 - k * 6); g.stroke(); }
    circ(g, s * 0.5, s * 7.5, s * 0.3, '#1e88e5'); g.fillStyle = '#fdd835'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -PI / 2 + i * PI / 5, rr = i % 2 ? s * 0.15 : s * 0.35; g.lineTo(s * 7.5 + Math.cos(a) * rr, s * 0.5 + Math.sin(a) * rr); } g.closePath(); g.fill();
  }, { w: 128, h: 128 }), 0, 0.0125, 0, 0, -PI / 2);
  for (const [x, z, c] of [[-0.12, 0.1, red], [-0.04, 0.03, blue], [0.08, -0.1, green]]) { K.C(bg, 0.014, 0.018, 0.03, c, x, 0.012, z, 10); K.S(bg, 0.013, c, x, 0.05, z, 1, 1, 1, 8); }
  done(bg);
  R.add('pr_boardgame', 'board-game', bg, {}, { say: 'the board game', front: V3(0, 1, 0.5) });
  const dice = [];
  const dc = K.G(r, 1.15, MT, -0.82);
  const dieM = art('die', '#ffffff', (g, w, h) => { const d = (x, y) => circ(g, x, y, 5, '#212121'); d(16, 16); d(48, 48); d(32, 32); }, { w: 64, h: 64 });
  for (const [x, z, ry] of [[0, 0, 0.3], [0.07, 0.04, -0.4]]) { const dg = K.G(dc, x, 0.02, z, ry); K.RB(dg, 0.04, 0.04, 0.04, 0.008, dieM, 0, -0.02, 0); nest(dg); dice.push(dg); }
  done(dc);
  R.add('pr_dice', 'dice', dc, { roll: A.once('Roll the dice', (o, eng) => {
    if (!eng) return; dice.forEach((dg, i) => { const k = 1 + Math.floor(Math.random() * 3); seq(eng, [[dg.position, { y: 0.14, x: dg.position.x + 0.05 }, 220], [dg.position, { y: 0.02, x: dg.position.x + 0.1 }, 260], [dg.position, { x: dg.position.x }, 300]]); eng.tween(dg.rotation, { x: dg.rotation.x + k * PI / 2, z: dg.rotation.z + (i + 1) * PI / 2 }, 480); });
  }, { s: 'tumble' }) }, { say: 'the dice' });
  // playing cards: a deck to shuffle, some cards spread out and a little house of cards
  const cd = K.G(r, 0.88, MT, -1.38, 0.25);
  const cardBack = art('cardback', '#c62828', (g, w, h) => { g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.strokeRect(4, 4, w - 8, h - 8); for (let i = 0; i < 6; i++) for (let j = 0; j < 9; j++) circ(g, 10 + i * 9, 10 + j * 9, 2, '#ffcdd2'); }, { w: 64, h: 96 });
  const cardFace = (k, c, sym) => art('cardface' + k, '#ffffff', (g, w, h) => {
    g.fillStyle = c; const sh = (x, y, s) => { g.beginPath(); if (sym === 0) { g.moveTo(x, y - s); g.lineTo(x + s * 0.8, y); g.lineTo(x, y + s); g.lineTo(x - s * 0.8, y); } else { g.moveTo(x, y + s); g.bezierCurveTo(x - s * 1.6, y - s * 0.2, x - s * 0.6, y - s * 1.4, x, y - s * 0.4); g.bezierCurveTo(x + s * 0.6, y - s * 1.4, x + s * 1.6, y - s * 0.2, x, y + s); } g.fill(); };
    sh(w / 2, h / 2, 16); sh(12, 14, 6); sh(w - 12, h - 14, 6);
  }, { w: 64, h: 96 });
  const deck = K.G(cd, 0, 0, 0);
  const deckA = K.G(deck); K.Bs(deckA, 0.063, 0.012, 0.088, M('#fafafa'), 0, 0, 0); K.P(deckA, 0.063, 0.088, cardBack, 0, 0.0125, 0, 0, -PI / 2); nest(deckA);
  const deckB = K.G(deck, 0, 0.0125, 0); K.Bs(deckB, 0.063, 0.01, 0.088, M('#fafafa'), 0, 0, 0); K.P(deckB, 0.063, 0.088, cardBack, 0, 0.0105, 0, 0, -PI / 2); nest(deckB);
  [['h', '#e53935', 1], ['d', '#e53935', 0], ['h2', '#212121', 1]].forEach(([k, c, sym], i) => { const cg = K.G(cd, 0.1 + i * 0.045, 0.001 + i * 0.0006, 0.02 + i * 0.012, -0.3 + i * 0.25); K.P(cg, 0.063, 0.088, cardFace(k, c, sym), 0, 0, 0, 0, -PI / 2); });
  const hoc = K.G(cd, -0.13, 0, 0.05, 0.4);
  for (const x of [-0.035, 0.035]) for (const s of [-1, 1]) { const c0 = K.Bs(hoc, 0.001, 0.088, 0.063, M('#fafafa'), 0, 0, 0); c0.position.set(x + s * 0.017, 0.041, 0); c0.rotation.z = s * 0.37; }
  K.Bs(hoc, 0.14, 0.001, 0.063, cardBack, 0, 0.084, 0);
  for (const s of [-1, 1]) { const c0 = K.Bs(hoc, 0.001, 0.088, 0.063, M('#fafafa'), 0, 0, 0); c0.position.set(s * 0.017, 0.126, 0); c0.rotation.z = s * 0.37; }
  done(cd);
  R.add('pr_cards', 'cards', cd, { shuffle: A.once('Shuffle the cards', (o, eng) => {
    if (!eng) return; seq(eng, [[deckB.position, { x: 0.07, y: 0.002 }, 250], [deckB.position, { x: 0.07, y: 0.002 }, 150], [deckB.position, { x: 0, y: 0.0125 }, 300]]); wiggle(eng, deckA, 'z', 0.15, 3, 100);
  }, { s: 'sweep' }) }, { say: 'the cards', front: V3(0, 0.9, 0.6) });

  // dominoes standing in a line on the floor: knock them over, one after another
  const dmn = K.G(r, -1.55, 0, -2.25, 0.08);
  const domM = art('domino', '#fafafa', (g, w, h) => { rect(g, 4, h / 2 - 1, w - 8, 2, '#212121'); for (const [x, y] of [[w / 2, h * 0.25], [w * 0.3, h * 0.65], [w * 0.7, h * 0.85]]) circ(g, x, y, 5, '#212121'); }, { w: 32, h: 64 });
  const doms = [];
  const domA = K.G(dmn);   // the first four: the review picture shows them, the rest as an outline
  for (let i = 0; i < 10; i++) { const pv = K.G(i < 4 ? domA : dmn, -0.45 + i * 0.1, 0, Math.sin(i * 0.7) * 0.05); K.RB(pv, 0.022, 0.1, 0.05, 0.004, domM, -0.011, 0, 0); pv.rotation.y = Math.cos(i * 0.7) * 0.25; nest(pv); doms.push(pv); }
  nest(domA);
  done(dmn);
  R.add('pr_dominoes', 'dominoes', dmn, { fall: { type: 'toggle', labels: ['Knock over the dominoes', 'Stand the dominoes up'], full: true,
    apply(v, ob, eng, opts) {
      snd(eng, opts, v ? 'tick' : 'pop');
      doms.forEach((pv, i) => { const go = () => { tw(eng, pv.rotation, { z: v ? (i === 9 ? -1.45 : -0.9) : 0 }, 160, opts); if (v && eng && !opts.instant) sound.one('tick'); }; if (!eng || opts.instant) go(); else setTimeout(go, v ? i * 110 : (9 - i) * 60); });
    } } }, { say: 'the dominoes', whole: domA, front: V3(-0.5, 0.45, 1) });

  // the toys on the floor: clean them up and they fly into the storage bin
  const ty = K.G(r, 0.35, 0, -2.35);
  const toyPieces = [];
  const toy = (x, z, ry, build) => { const g = K.G(ty, x, 0, z, ry); build(g); nest(g); toyPieces.push([g, g.position.clone()]); return g; };
  toy(0, 0, 0, g => { K.S(g, 0.08, art('beachball', '#ffffff', (gg, w, h) => { ['#e53935', '#fdd835', '#1e88e5', '#ffffff', '#43a047', '#ffffff'].forEach((c, i) => rect(gg, i * w / 6, 0, w / 6, h, c)); }, { w: 96, h: 16 }), 0, 0.08, 0, 1, 1, 1, 14); });
  toy(0.2, 0.12, 0.5, g => { K.RB(g, 0.14, 0.05, 0.07, 0.015, P('#ff7043'), 0, 0.02, 0); K.RB(g, 0.07, 0.04, 0.06, 0.012, P('#4fc3f7', { r: 0.2 }), -0.01, 0.07, 0); for (const x of [-0.045, 0.045]) for (const s of [-1, 1]) wheel(g, x, 0.02, s * 0.038, 0.02, 0.012); });
  toy(-0.2, 0.1, 0.3, g => { K.S(g, 0.05, P('#fdd835'), 0, 0.045, 0, 1.25, 0.9, 1, 12); K.S(g, 0.035, P('#fdd835'), 0.045, 0.1, 0, 1, 1, 1, 10); K.S(g, 0.016, P('#fb8c00'), 0.085, 0.095, 0, 1.4, 0.5, 1, 8); for (const s of [-1, 1]) K.S(g, 0.006, black, 0.065, 0.112, s * 0.018, 1, 1, 1, 6); });
  toy(-0.12, -0.15, 0.8, g => { flat(g, star5(0.08, 0.04), M('#f06292', { r: 0.95 }), 0, 0.03, 0, 0.05, 0.015).rotation.x = -PI / 2; g.children[g.children.length - 1].position.y = 0.04; });
  toy(0.22, -0.12, -0.3, g => { K.RB(g, 0.08, 0.08, 0.08, 0.01, P('#43a047'), 0, 0, 0); K.RB(g, 0.08, 0.08, 0.08, 0.01, P('#1e88e5'), 0.09, 0, 0.02); });
  toy(0.05, 0.22, 0, g => { K.T(g, 0.05, 0.015, P('#8e24aa'), 0, 0.015, 0, PI * 2, PI / 2, 0); });
  toy(-0.3, -0.05, 1.2, g => { K.C(g, 0.012, 0.012, 0.22, P('#e53935'), 0, 0.012, 0, 8).rotation.z = PI / 2; g.children[0].position.set(0, 0.012, 0); K.S(g, 0.03, P('#fdd835'), 0.12, 0.03, 0, 1, 1, 1, 10); });
  done(ty);
  const binTo = V3(cell(1) - 0.35, 0.32, SZ + 0.05 - ty.position.z);
  R.add('pr_toys', 'toy', ty, { clean: { type: 'toggle', labels: ['Clean up the toys', 'Take the toys out'], full: true,
    apply(v, ob, eng, opts) {
      snd(eng, opts, v ? 'whoosh' : 'pop');
      toyPieces.forEach(([g, home], i) => {
        if (v) {
          const to = V3(binTo.x + ((i % 3) - 1) * 0.15, binTo.y, binTo.z + ((i % 2) - 0.5) * 0.08);
          const go = () => { tw(eng, g.position, { x: (to.x + home.x) / 2, y: 0.9, z: (to.z + home.z) / 2 }, 300, opts, () => tw(eng, g.position, { x: to.x, y: to.y, z: to.z }, 300, opts, () => { g.visible = false; })); };
          if (!eng || opts.instant) { g.position.copy(to); g.visible = false; } else setTimeout(go, i * 120);
        } else { g.visible = true; tw(eng, g.position, { x: home.x, y: home.y, z: home.z }, 500, opts); }
      });
    } } }, { say: 'the toys', labelY: 0.4 });

  // the dump truck has lost a wheel: put it back on, then the truck can drive and dump its load
  const trk0 = K.G(r, -1.05, MT, 0.62, 0.25);
  const trkB = K.G(trk0);
  const truckM = P('#fdd835'), cabM = P('#e53935');
  K.RB(trkB, 0.4, 0.04, 0.16, 0.01, M('#424242'), 0, 0.045, 0);
  K.RB(trkB, 0.13, 0.13, 0.16, 0.02, cabM, 0.13, 0.08, 0);
  K.Bs(trkB, 0.004, 0.06, 0.12, P('#bbdefb', { r: 0.1 }), 0.196, 0.13, 0);
  for (const s of [-1, 1]) K.Bs(trkB, 0.06, 0.05, 0.004, P('#bbdefb', { r: 0.1 }), 0.14, 0.135, s * 0.081);
  const bedPv = K.G(trkB, -0.2, 0.085, 0);
  K.Bs(bedPv, 0.27, 0.012, 0.17, truckM, 0.135, 0, 0);
  for (const s of [-1, 1]) K.Bs(bedPv, 0.27, 0.08, 0.012, truckM, 0.135, 0.012, s * 0.08);
  K.Bs(bedPv, 0.012, 0.09, 0.17, truckM, 0.27, 0.012, 0); K.Bs(bedPv, 0.012, 0.07, 0.17, truckM, 0.0, 0.012, 0);
  for (const [x, z, c] of [[0.07, -0.04, red], [0.14, 0.03, blue], [0.2, -0.03, green], [0.1, 0.04, yellow]]) K.RB(bedPv, 0.05, 0.05, 0.05, 0.006, c, x, 0.012, z);
  nest(bedPv);
  const tWheels = [];
  // the wheels are plain discs, so they don't need to turn; only the one that comes off is its own piece
  for (const [x, s] of [[-0.12, -1], [-0.12, 1], [0.13, -1], [0.13, 1]]) { const wg = K.G(trkB, x, 0.045, s * 0.095); wheel(wg, 0, 0, 0, 0.045, 0.03); tWheels.push(wg); }
  nest(tWheels[3]);
  const missing = tWheels[3]; missing.visible = false;
  nest(trkB);
  done(trk0);
  const wheelTo = V3(0.13, 0.045, 0.095).applyAxisAngle(V3(0, 1, 0), 0.25).add(trk0.position);
  const lw = K.G(r, -0.55, 0.0, 1.08, 0.6);
  wheel(lw, 0, 0, 0, 0.045, 0.03); lw.rotation.x = PI / 2; lw.position.y = 0.015 + MT;
  done(lw);
  R.add('pr_wheel', 'wheel', lw, { fix: A.take(lw, wheelTo, { labels: ['Put the wheel back on', 'Take the wheel off'], rot: { x: 0, y: 0.25, z: 0 },
    after: (v, ob, eng, opts) => { const sw = () => { missing.visible = v; lw.visible = !v; }; if (!eng || opts.instant || !v) sw(); else setTimeout(sw, 620); } }) }, { say: 'the wheel' });
  R.add('pr_truck', 'truck', trk0, {
    drive: A.once('Drive the truck', (o, eng) => {
      if (!eng) return; seq(eng, [[trkB.position, { x: 0.45 }, 900], [trkB.position, { x: 0 }, 900]]);
    }, { s: 'honk', needs: () => byId('pr_wheel').st.fix, needsMsg: 'wheel' }),
    dump: A.hinge(bedPv, 'z', 0.7, { labels: ['Dump the blocks', 'Put the bed down'], s: 'tumble', sc: 'click' }),
  }, { say: 'the truck' });

  // a race car on a ramp: let it go and it races down
  const rmp = K.G(r, 0.68, MT, 1.3);
  const rampAng = Math.atan(0.24 / 0.95);
  const rp = K.G(rmp, -0.5, 0.24, 0); rp.rotation.z = -rampAng;
  K.Bs(rp, 0.98, 0.012, 0.14, P('#ff7043', { r: 0.5 }), 0.49, -0.012, 0);
  for (const s of [-1, 1]) K.Bs(rp, 0.98, 0.025, 0.008, P('#fdd835'), 0.49, -0.012, s * 0.072);
  K.Bs(rp, 0.98, 0.0015, 0.008, M('#ffffff'), 0.49, 0.0, 0);
  for (const x of [-0.5, -0.38]) for (const s of [-1, 1]) K.C(rmp, 0.012, 0.012, 0.24 - (x + 0.5) * 0.25, P('#ff7043'), x + 0.02, 0, s * 0.06, 8);
  K.RB(rmp, 0.12, 0.25, 0.16, 0.01, P('#1e88e5'), -0.53, 0, 0);
  flat(rmp, [[0, 0], [0.09, 0.03], [0, 0.06]], P('#43a047', { side: true }), -0.53, 0.3, 0, 0.002, 0);
  K.C(rmp, 0.003, 0.003, 0.12, M('#eeeeee'), -0.53, 0.25, 0, 6);
  const rc = K.G(r, 0.27, MT + 0.217, 1.3);
  const rcB = K.G(rc); rcB.rotation.z = -rampAng;
  K.RB(rcB, 0.15, 0.03, 0.065, 0.012, P('#d50000'), 0, 0.012, 0);
  K.S(rcB, 0.03, P('#263238', { r: 0.2 }), -0.01, 0.042, 0, 1.3, 0.6, 0.9, 10);
  K.Bs(rcB, 0.03, 0.035, 0.075, P('#d50000'), -0.065, 0.03, 0); K.Bs(rcB, 0.04, 0.006, 0.08, P('#212121'), -0.07, 0.065, 0);
  K.Bs(rcB, 0.004, 0.025, 0.04, M('#ffffff'), 0.03, 0.035, 0.0335); K.Bs(rcB, 0.004, 0.025, 0.04, M('#ffffff'), 0.03, 0.035, -0.0335);
  for (const x of [-0.05, 0.05]) for (const s of [-1, 1]) wheel(rcB, x, 0.016, s * 0.035, 0.016, 0.014);
  nest(rcB);
  done(rmp); done(rc);
  R.add('pr_racecar', 'race-car', rc, { race: A.once('Race the car', (o, eng) => {
    if (!eng) return; const hp = rcB.position.clone();
    seq(eng, [[rcB.position, { x: 0.86, y: -0.217 }, 600], [rcB.rotation, { z: 0 }, 80], [rcB.position, { x: 1.45 }, 450], [rcB.position, { x: 1.45 }, 500], [rcB.position, { x: hp.x, y: hp.y }, 700], [rcB.rotation, { z: -rampAng }, 100]]);
  }, { s: 'zip' }) }, { say: 'the race car' });

  // fire truck with a ladder you can raise
  const ft = K.G(r, 1.62, MT, 0.38, -1.25);
  K.RB(ft, 0.38, 0.1, 0.15, 0.015, P('#e53935'), 0, 0.03, 0);
  K.RB(ft, 0.12, 0.08, 0.15, 0.015, P('#e53935'), 0.12, 0.13, 0);
  K.Bs(ft, 0.004, 0.05, 0.12, P('#bbdefb', { r: 0.1 }), 0.182, 0.15, 0);
  K.Bs(ft, 0.04, 0.02, 0.06, K.m('#2979ff', { e: '#2979ff', ei: 0.6 }), 0.12, 0.21, 0);
  K.Bs(ft, 0.2, 0.025, 0.152, M('#eeeeee'), -0.07, 0.07, 0);
  for (const x of [-0.12, 0.12]) for (const s of [-1, 1]) wheel(ft, x, 0.035, s * 0.08, 0.035, 0.025);
  rod(ft, 0.006, 0.36, chromeM, -0.0, 0.13, 0, 'x', 6);
  const lad = K.G(ft, -0.16, 0.15, 0);
  for (const s of [-1, 1]) K.Bs(lad, 0.34, 0.012, 0.012, silverM, 0.17, 0, s * 0.03);
  for (let i = 0; i < 8; i++) K.Bs(lad, 0.006, 0.008, 0.06, silverM, 0.02 + i * 0.042, 0, 0);
  K.C(lad, 0.02, 0.02, 0.03, M('#9e9e9e'), 0, -0.015, 0, 10);
  nest(lad);
  done(ft);
  R.add('pr_firetruck', 'fire-truck', ft, { ladder: A.hinge(lad, 'z', 0.85, { labels: ['Raise the ladder', 'Lower the ladder'], s: 'squeak', sc: 'click' }) }, { say: 'the fire truck' });
  // police car with a siren
  const pc0 = K.G(r, -0.45, MT, 1.45, 0.4);
  K.RB(pc0, 0.24, 0.05, 0.11, 0.015, P('#fafafa'), 0, 0.02, 0);
  K.RB(pc0, 0.12, 0.045, 0.1, 0.015, P('#263238', { r: 0.25 }), -0.01, 0.065, 0);
  K.Bs(pc0, 0.24, 0.02, 0.112, P('#1565c0'), 0, 0.04, 0);
  for (const x of [-0.075, 0.075]) for (const s of [-1, 1]) wheel(pc0, x, 0.024, s * 0.056, 0.024, 0.016);
  const sirR = K.m('#ff1744', { e: '#ff1744', ei: 0.1 }), sirB = K.m('#2979ff', { e: '#2979ff', ei: 0.1 });
  K.Bs(pc0, 0.03, 0.02, 0.03, sirR, -0.01, 0.11, -0.025); K.Bs(pc0, 0.03, 0.02, 0.03, sirB, -0.01, 0.11, 0.025);
  done(pc0);
  let sirenOn = false;
  R.tick((dt, t) => { if (sirenOn) { const a = Math.floor(t * 6) % 2; sirR.emissiveIntensity = a ? 1.8 : 0.1; sirB.emissiveIntensity = a ? 0.1 : 1.8; } });
  R.add('pr_police', 'police-car', pc0, { siren: A.power(v => { sirenOn = v; if (!v) { sirR.emissiveIntensity = 0.1; sirB.emissiveIntensity = 0.1; } }, { labels: ['Turn on the siren', 'Turn off the siren'], s: 'siren' }) }, { say: 'the police car' });
  // a van
  const vn = K.G(r, 1.65, MT, -0.45, -1.5);
  const vnB = K.G(vn);
  K.RB(vnB, 0.26, 0.14, 0.12, 0.025, P('#26a69a'), 0, 0.02, 0);
  K.Bs(vnB, 0.004, 0.05, 0.1, P('#bbdefb', { r: 0.1 }), 0.131, 0.1, 0);
  for (const s of [-1, 1]) { K.Bs(vnB, 0.14, 0.045, 0.004, P('#bbdefb', { r: 0.1 }), -0.02, 0.1, s * 0.061); K.Bs(vnB, 0.004, 0.08, 0.004, M('#37474f'), 0.02, 0.05, s * 0.0615); }
  for (const x of [-0.08, 0.08]) for (const s of [-1, 1]) wheel(vnB, x, 0.025, s * 0.06, 0.025, 0.018);
  nest(vnB);
  done(vn);
  R.add('pr_van', 'van', vn, { drive: A.once('Drive the van', (o, eng) => { if (eng) seq(eng, [[vnB.position, { x: 0.35 }, 800], [vnB.position, { x: 0 }, 800]]); }, { s: 'honk' }) }, { say: 'the van' });
  // a tractor with big back wheels
  const tr0 = K.G(r, -1.3, MT, 0.0, 1.35);
  const trB = K.G(tr0);
  K.RB(trB, 0.22, 0.07, 0.09, 0.012, P('#43a047'), 0.03, 0.05, 0);
  K.RB(trB, 0.09, 0.11, 0.1, 0.012, P('#43a047'), -0.05, 0.1, 0); K.RB(trB, 0.1, 0.012, 0.11, 0.004, P('#fdd835'), -0.05, 0.21, 0);
  for (const s of [-1, 1]) K.C(trB, 0.004, 0.004, 0.1, black, -0.05 + s * 0.04, 0.12, 0.045, 4);
  K.C(trB, 0.008, 0.008, 0.07, black, 0.1, 0.12, 0, 6);
  for (const s of [-1, 1]) { const bw = K.G(trB, -0.06, 0.06, s * 0.065); wheel(bw, 0, 0, 0, 0.06, 0.035, black, P('#fdd835')); const fw = K.G(trB, 0.1, 0.035, s * 0.055); wheel(fw, 0, 0, 0, 0.035, 0.025, black, P('#fdd835')); }
  nest(trB);
  done(tr0);
  R.add('pr_tractor', 'tractor', tr0, { drive: A.once('Drive the tractor', (o, eng) => { if (eng) seq(eng, [[trB.position, { x: 0.3 }, 1000], [trB.position, { x: 0 }, 1000]]); }, { s: 'honk' }) }, { say: 'the tractor' });
  // an action figure (a superhero) inside the train track
  const af = K.G(r, 0.55, MT, 0.12, 0.3);
  const afB = K.G(af);
  const suit = P('#1e88e5', { r: 0.4 }), capeM = P('#e53935', { r: 0.6, side: true });
  for (const s of [-1, 1]) { K.C(afB, 0.012, 0.011, 0.08, suit, s * 0.016, 0.0, 0, 8); K.RB(afB, 0.022, 0.015, 0.03, 0.005, P('#e53935'), s * 0.016, 0, 0.005); }
  K.RB(afB, 0.06, 0.07, 0.035, 0.012, suit, 0, 0.08, 0);
  flat(afB, star5(0.014, 0.006), P('#fdd835'), 0, 0.12, 0.019, 0.003, 0);
  const afArms = [];
  for (const s of [-1, 1]) { const ag = K.G(afB, s * 0.037, 0.145, 0); K.C(ag, 0.009, 0.009, 0.07, suit, 0, -0.07, 0, 8); nest(ag); ag.rotation.z = s * 0.2; afArms.push(ag); }
  K.S(afB, 0.022, skinM, 0, 0.175, 0, 1, 1.1, 1, 10); K.S(afB, 0.023, M('#3e2723'), 0, 0.185, -0.004, 1, 0.8, 1, 10);
  flat(afB, [[-0.03, 0.15], [0.03, 0.15], [0.045, 0.02], [-0.045, 0.02]], capeM, 0, 0, -0.022, 0.003, 0);
  K.C(af, 0.04, 0.04, 0.01, P('#fdd835'), 0, -0.01, 0, 14);
  afB.position.y = 0.0;
  nest(afB);
  done(af);
  R.add('pr_figure', 'action-figure', af, { fly: A.once('Make the action figure fly', (o, eng) => {
    if (!eng) return; afArms.forEach((ag, i) => seq(eng, [[ag.rotation, { z: (i ? 1 : -1) * 2.8 }, 250], [ag.rotation, { z: (i ? 1 : -1) * 2.8 }, 1100], [ag.rotation, { z: (i ? 1 : -1) * 0.2 }, 250]]));
    seq(eng, [[afB.position, { y: 0.3 }, 500], [afB.rotation, { y: PI * 2 }, 700], [afB.position, { y: 0 }, 500], [afB.rotation, { y: 0 }, 1]]);
  }, { s: 'whoosh' }) }, { say: 'the action figure' });
  // a toy airplane hangs from the ceiling and flies in a circle
  const apv = K.G(r, 1.55, H - 0.02, 1.75);
  K.C(apv, 0.02, 0.02, 0.02, M('#ffffff'), 0, -0.02, 0, 8);
  const apArm = K.G(apv);
  K.C(apArm, 0.0012, 0.0012, 0.62, M('#eeeeee'), 0.4, -0.64, 0, 4);
  const ap = K.G(apArm, 0.4, -0.68, 0, 0);
  rod(ap, 0.028, 0.3, P('#ffffff', { r: 0.35 }), 0, 0, 0, 'z', 12); K.S(ap, 0.028, P('#ffffff', { r: 0.35 }), 0, 0, 0.15, 1, 1, 1.4, 10);
  K.S(ap, 0.02, P('#1e88e5', { r: 0.2 }), 0, 0.012, 0.12, 1, 0.7, 1.4, 8);
  K.RB(ap, 0.42, 0.012, 0.08, 0.005, P('#1e88e5'), 0, -0.006, 0.02);
  K.RB(ap, 0.15, 0.008, 0.045, 0.003, P('#1e88e5'), 0, 0, -0.13); K.RB(ap, 0.008, 0.07, 0.05, 0.003, P('#e53935'), 0, 0.0, -0.13);
  const prp = K.G(ap, 0, 0, 0.19); for (const a of [0, PI / 2]) { const b = K.Bs(prp, 0.09, 0.008, 0.003, black, 0, -0.004, 0); b.rotation.z = a; } nest(prp);
  ap.rotation.z = 0.25;
  nest(ap); nest(apArm);
  done(apv);
  let planeFly = 0;
  R.tick(dt => { if (planeFly > 0) { planeFly -= dt; apArm.rotation.y -= dt * 2.6; prp.rotation.z += dt * 40; } });
  R.add('pr_plane', 'airplane', apv, { fly: A.once('Fly the airplane', (o, eng) => { if (eng) planeFly = 2.42; }, { s: 'buzz' }) }, { say: 'the airplane', labelY: 2.5, focus: ap, whole: ap });

  // ================= front of the room: a blanket fort, a beanbag, books and a puzzle, a wagon with a teddy bear, a rope
  const frt = K.G(r, -1.6, 0, 2.55, 0.05);
  const fc1 = K.G(frt, 0, 0, -0.55, PI / 2); kidChair(fc1, P('#ffb74d'));
  const fc2 = K.G(frt, 0, 0, 0.55, -PI / 2); kidChair(fc2, P('#4db6ac'));
  const quilt = K.m('#ffffff', { map: K.canvasTex('pr-quilt', 128, 128, (g, w, h) => { const c = ['#90caf9', '#fff59d', '#f48fb1', '#a5d6a7']; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { rect(g, i * 32, j * 32, 32, 32, c[(i + j) % 4]); g.fillStyle = '#ffffff'; g.beginPath(); for (let k = 0; k < 10; k++) { const a = -PI / 2 + k * PI / 5, rr = k % 2 ? 4 : 9; g.lineTo(i * 32 + 16 + Math.cos(a) * rr, j * 32 + 16 + Math.sin(a) * rr); } g.closePath(); g.fill(); } g.strokeStyle = 'rgba(0,0,0,0.15)'; for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32, h); g.moveTo(0, i * 32); g.lineTo(w, i * 32); g.stroke(); } }, [2, 1]), r: 0.95, side: true });
  const RIDGE = 0.62, SLOPE = Math.atan(0.52 / RIDGE), PLEN = Math.hypot(0.52, RIDGE);
  const backP = K.G(frt, 0, RIDGE, 0); backP.rotation.z = -SLOPE; K.Bs(backP, 0.012, PLEN, 1.4, quilt, 0, -PLEN, 0);
  const frontP = K.G(frt, 0, RIDGE, 0); frontP.rotation.z = SLOPE; K.Bs(frontP, 0.012, PLEN, 1.4, quilt, 0, -PLEN, 0);
  nest(frontP);
  K.RB(frt, 0.5, 0.12, 0.42, 0.05, M('#9575cd', { r: 0.95 }), -0.1, 0, -0.2); K.RB(frt, 0.38, 0.1, 0.3, 0.04, M('#fff176', { r: 0.95 }), 0.05, 0, 0.25);
  const torch = K.G(frt, 0.05, 0.12, 0.2, 0.6); rod(torch, 0.02, 0.12, P('#ffb300'), 0, 0, 0, 'x', 10); const torchM = K.m('#fffde7', { e: '#fff59d', ei: 0 }); rod(torch, 0.024, 0.012, torchM, 0.065, 0, 0, 'x', 12); nest(torch);
  done(frt);
  R.add('pr_fort', 'fort', frt, { open: { type: 'toggle', labels: ['Open the fort', 'Close the fort'], full: true,
    apply(v, ob, eng, opts) { snd(eng, opts, 'whoosh'); tw(eng, frontP.rotation, { z: v ? 2.0 : SLOPE }, 600, opts); torchM.emissiveIntensity = v ? 1.5 : 0; } } }, { say: 'the fort', labelY: 0.85 });
  // the beanbag: jump on it
  const bb = K.G(r, 0.15, 0, 3.0);
  const bbB = K.G(bb);
  K.S(bbB, 0.42, K.m('#ffffff', { map: K.tex.noise('#ef6f6c', [3, 3], 0.08), r: 0.95 }), 0, 0.26, 0, 1, 0.62, 1, 18);
  K.S(bbB, 0.26, K.m('#ffffff', { map: K.tex.noise('#ef6f6c', [3, 3], 0.08), r: 0.95 }), -0.1, 0.42, -0.14, 1.1, 0.7, 0.8, 14);
  nest(bbB);
  done(bb);
  R.add('pr_beanbag', 'beanbag', bb, { jump: A.once('Jump on the beanbag', (o, eng) => { if (eng) seq(eng, [[bbB.scale, { y: 0.7, x: 1.08, z: 1.08 }, 180], [bbB.scale, { y: 1.06, x: 0.98, z: 0.98 }, 200], [bbB.scale, { y: 1, x: 1, z: 1 }, 160]]); }, { s: 'squeak' }) }, { say: 'the beanbag' });
  // a stack of picture books
  const bk = K.G(r, -0.55, 0, 3.6, 0.3);
  [['#1e88e5', 0.24, 0.3], ['#fdd835', 0.22, 0.27], ['#e53935', 0.26, 0.2], ['#43a047', 0.2, 0.26]].forEach(([c, w, d], i) => { const b = K.RB(bk, w, 0.025, d, 0.004, P(c, { r: 0.5 }), 0, i * 0.025, 0); b.rotation.y = (i % 2 ? 1 : -1) * 0.12 * i; });
  const top = K.G(bk, 0.02, 0.1, 0.0, -0.3);
  K.RB(top, 0.22, 0.018, 0.28, 0.004, P('#8e24aa'), 0, 0, 0);
  K.P(top, 0.2, 0.26, art('bookcover', '#8e24aa', (g, w, h) => { circ(g, w / 2, h * 0.42, 22, '#fdd835'); for (let i = 0; i < 8; i++) { const a = i * PI / 4; rect(g, w / 2 + Math.cos(a) * 30 - 3, h * 0.42 + Math.sin(a) * 30 - 3, 6, 6, '#fdd835'); } rect(g, 14, h * 0.78, w - 28, 8, '#ffffff'); }, { w: 96, h: 128 }), 0, 0.0185, 0, 0, -PI / 2);
  done(bk);
  R.add('pr_book', 'book', bk, { read: A.once('Read a book', (o, eng) => { if (eng) seq(eng, [[top.position, { y: 0.3 }, 300], [top.rotation, { x: -1.2 }, 300], [top.rotation, { x: -1.2 }, 800], [top.rotation, { x: 0 }, 300], [top.position, { y: 0.1 }, 300]]); }, { s: 'sweep' }) }, { say: 'the book' });
  // a jigsaw puzzle on the floor, nearly finished
  const pz = K.G(r, 0.6, 0, 3.85, -0.15);
  const pzM = art('puzzle', '#ffffff', (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#81d4fa'); gr.addColorStop(0.6, '#e1f5fe'); gr.addColorStop(0.61, '#9ccc65'); gr.addColorStop(1, '#7cb342'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    circ(g, w * 0.78, h * 0.2, 12, '#fff176'); rect(g, w * 0.2, h * 0.42, 34, 30, '#ef5350'); g.fillStyle = '#6d4c41'; g.beginPath(); g.moveTo(w * 0.2 - 4, h * 0.42); g.lineTo(w * 0.2 + 17, h * 0.26); g.lineTo(w * 0.2 + 38, h * 0.42); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1; for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo(i * w / 6, 0); g.lineTo(i * w / 6, h); g.stroke(); } for (let j = 1; j < 4; j++) { g.beginPath(); g.moveTo(0, j * h / 4); g.lineTo(w, j * h / 4); g.stroke(); }
    rect(g, w * 4 / 6, h * 2 / 4, w / 6, h / 4, '#d7ccc8'); rect(g, w * 5 / 6, h * 3 / 4, w / 6, h / 4, '#d7ccc8');
  }, { w: 128, h: 96 });
  K.Bs(pz, 0.48, 0.006, 0.36, M('#d7ccc8'), 0, 0, 0);
  K.P(pz, 0.48, 0.36, pzM, 0, 0.0065, 0, 0, -PI / 2);
  const piece = K.G(pz, 0.3, 0.0, 0.12, 0.5); K.Bs(piece, 0.08, 0.006, 0.09, P('#9ccc65', { r: 0.6 }), 0, 0, 0); K.S(piece, 0.016, P('#9ccc65', { r: 0.6 }), 0.04, 0.003, 0, 1, 0.2, 1, 8); nest(piece);
  K.Bs(pz, 0.08, 0.006, 0.09, P('#81d4fa', { r: 0.6 }), -0.32, 0, -0.06).rotation.y = -0.4;
  done(pz);
  R.add('pr_puzzle', 'puzzle', pz, { fit: A.once('Put a piece in the puzzle', (o, eng) => { if (!eng) return; const hp = piece.position.clone(), hr = piece.rotation.y; seq(eng, [[piece.position, { y: 0.08 }, 250], [piece.position, { x: 0.2, z: 0.135 }, 400], [piece.position, { y: 0.0 }, 200], [piece.position, { y: 0.0 }, 900], [piece.position, { x: hp.x, z: hp.z }, 500]]); eng.tween(piece.rotation, { y: 0 }, 400, () => setTimeout(() => eng.tween(piece.rotation, { y: hr }, 400), 1100)); }, { s: 'click' }) }, { say: 'the puzzle', front: V3(0, 1, 0.5) });
  // a red wagon with a teddy bear in it: pull it
  const wg0 = K.G(r, 1.35, 0, 2.6, -0.35);
  const wgB = K.G(wg0);
  const wagM = P('#d32f2f', { r: 0.4 });
  K.Bs(wgB, 0.56, 0.015, 0.32, wagM, 0, 0.1, 0);
  for (const s of [-1, 1]) { K.Bs(wgB, 0.56, 0.11, 0.015, wagM, 0, 0.1, s * 0.155); K.Bs(wgB, 0.015, 0.11, 0.32, wagM, s * 0.275, 0.1, 0); }
  for (const x of [-0.2, 0.2]) for (const s of [-1, 1]) wheel(wgB, x, 0.06, s * 0.17, 0.06, 0.025, black, P('#fafafa'));
  for (const x of [-0.2, 0.2]) rod(wgB, 0.006, 0.36, grey, x, 0.06, 0, 'z', 6);
  const hdl = K.G(wgB, 0.29, 0.08, 0); const hs = K.C(hdl, 0.008, 0.008, 0.5, P('#212121'), 0, 0, 0, 6); hs.rotation.z = -1.2; hs.position.set(0.23, 0.1, 0); K.T(hdl, 0.035, 0.008, P('#212121'), 0.47, 0.19, 0, PI * 2, 0, 0); nest(hdl);
  const ted = teddy(wgB, -0.02, 0.115, 0, PI / 2, '#c68a52', 0.95);
  nest(ted);
  nest(wgB);
  done(wg0);
  R.add('pr_wagon', 'wagon', wg0, { pull: A.once('Pull the wagon', (o, eng) => { if (eng) seq(eng, [[wgB.position, { x: 0.45 }, 1000], [wgB.position, { x: 0 }, 1000]]); }, { s: 'squeak' }) }, { say: 'the wagon' });
  R.add('pr_teddy', 'teddy-bear', ted, { hug: A.once('Hug the teddy bear', (o, eng) => bob(eng, ted, 0.06, 2), { s: 'pop' }) }, { say: 'the teddy bear', ctx: wg0 });
  // a coil of rope on the floor: pull the end
  const rpG = K.G(r, 1.1, 0, 3.55);
  const ropeM = K.m('#ffffff', { map: K.canvasTex('pr-rope', 32, 32, (g, w, h) => { rect(g, 0, 0, w, h, '#d7b98e'); g.strokeStyle = '#b08d5c'; g.lineWidth = 3; for (let i = -h; i < w; i += 7) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.stroke(); } }, [12, 1]), r: 0.95 });
  for (let i = 0; i < 4; i++) K.T(rpG, 0.15 - i * 0.004, 0.017, ropeM, 0, 0.017 + i * 0.03, 0, PI * 2, PI / 2, 0);
  const ropeEnd = K.G(rpG, 0.15, 0.017, 0);
  const ropeTail = [V3(0, 0, 0), V3(0.12, 0, 0.08), V3(0.25, 0, 0.05), V3(0.36, 0, 0.12)];
  mesh(ropeEnd, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ropeTail), 16, 0.017, 6), ropeM); nest(ropeEnd);
  done(rpG);
  R.add('pr_rope', 'rope', rpG, { pull: A.once('Pull the rope', (o, eng) => { if (eng) seq(eng, [[ropeEnd.position, { x: 0.32 }, 400], [ropeEnd.position, { x: 0.15 }, 500]]); }, { s: 'whoosh' }) }, { say: 'the rope' });

  // ---------- finish
  done(deco);
  // a room full of small toys: only pieces bigger than ~35 cm cast sun shadows (the ambient occlusion still grounds the rest)
  r.updateMatrixWorld(true);
  const wsc = V3(0, 0, 0);
  r.traverse(me => { if (!me.isMesh || !me.castShadow) return; me.geometry.computeBoundingSphere(); me.getWorldScale(wsc); if (me.geometry.boundingSphere.radius * Math.max(wsc.x, wsc.y, wsc.z) < 0.18) me.castShadow = false; });
  R.startStates = { pr_light: { on: true } };
}

const BUILDERS = { bedroom, kitchen, bathroom, living, office, laundry, garage, garden, supermarket, restaurant, clothing, park, playroom };
export const ROOM_IDS = Object.keys(BUILDERS);

export function buildRoom(id, env) {
  const K = kit(env);
  const prefix = { bedroom: 'b', kitchen: 'k', bathroom: 'ba', living: 'l', office: 'o', laundry: 'la', garage: 'g', garden: 'ga', supermarket: 'sm', restaurant: 'rs', clothing: 'cs', park: 'pk', playroom: 'pr' }[id];
  const R = new Room(K, env, { p: prefix, id });
  R.engine = env.engine;
  BUILDERS[id](K, R);
  const out = R.finish();
  out.ready = Promise.all(K.pending);   // photo textures still on their way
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
