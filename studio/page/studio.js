// Mbah Dongeng 3D studio: simple low-poly toon scenes drawn in code (three.js).
// window.setupShot(shot, cast) builds one shot; window.renderAt(t) draws time t (seconds) and returns a JPEG data URL.
import * as THREE from "./three.module.js";

const W = window.STUDIO_W || 1080, H = window.STUDIO_H || 1920;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

let scene, camera, shot, actors = {}, updaters = [];

// ------------------------------------------------------------------ helpers
const rnd = (seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647)(12345);
const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: GRAD, ...extra });
const GRAD = (() => {
  const t = new THREE.DataTexture(new Uint8Array([150, 215, 255]), 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
})();
const OUTLINE = new THREE.MeshBasicMaterial({ color: 0x1f2333, side: THREE.BackSide });

function withOutline(mesh, thickness = 0.035) {
  const o = new THREE.Mesh(mesh.geometry, OUTLINE);
  o.scale.setScalar(1 + thickness / Math.max(0.15, mesh.geometry.boundingSphere?.radius || 0.5));
  mesh.geometry.computeBoundingSphere();
  o.scale.setScalar(1 + thickness / mesh.geometry.boundingSphere.radius);
  mesh.add(o);
  return mesh;
}

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.anisotropy = 4; return t;
}

const bambooTex = (base = "#c9a46a") => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 16) {
    g.fillStyle = `rgba(90,60,25,${0.25 + 0.2 * rnd()})`; g.fillRect(x, 0, 2, h);
    g.fillStyle = "rgba(255,240,200,0.18)"; g.fillRect(x + 4, 0, 3, h);
    for (let y = 30 + rnd() * 40; y < h; y += 70 + rnd() * 30) { g.fillStyle = "rgba(90,60,25,0.35)"; g.fillRect(x, y, 16, 3); }
  }
}, [2, 1]);
const dirtTex = (base) => canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(0,0,0,${0.06 * rnd()})`; g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 3, 2 + rnd() * 3); }
  for (let i = 0; i < 1200; i++) { g.fillStyle = `rgba(255,255,255,${0.05 * rnd()})`; g.fillRect(rnd() * w, rnd() * h, 2, 2); }
}, [12, 12]);

// ------------------------------------------------------------------ face texture
function drawFace(g, w, h, f, mouthOpen) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = f.skin; g.fillRect(0, 0, w, h);
  const cx = w * 0.25, cy = h * 0.52;  // front of sphere is at u=0.25 in three.js sphere mapping
  const S = w / 1024;                   // scale: canvas is 1024 wide (full wrap)
  const ex = 70 * S, ey = cy - 10 * S, line = "#1f2333";
  g.lineCap = "round"; g.strokeStyle = line; g.fillStyle = line;
  const e = f.expression || "neutral";
  // eyes
  for (const s of [-1, 1]) {
    const x = cx + s * ex;
    if (e === "happy" || e === "laugh") { g.lineWidth = 9 * S; g.beginPath(); g.arc(x, ey + 8 * S, 16 * S, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); }
    else if (e === "sleep") { g.lineWidth = 8 * S; g.beginPath(); g.moveTo(x - 15 * S, ey); g.lineTo(x + 15 * S, ey); g.stroke(); }
    else { g.beginPath(); g.ellipse(x, ey, (e === "surprised" ? 13 : 11) * S, (e === "surprised" ? 17 : 14) * S, 0, 0, 7); g.fill();
      g.fillStyle = "#fff"; g.beginPath(); g.arc(x + 4 * S, ey - 5 * S, 4 * S, 0, 7); g.fill(); g.fillStyle = line; }
  }
  // brows: inner end up = sad/worried, inner end down = angry
  g.lineWidth = 8 * S;
  const lift = { sad: 12, crying: 14, worried: 10, angry: -12 }[e] || 0;
  const by = ey - ({ surprised: 52, happy: 44, laugh: 46 }[e] || 40) * S;
  for (const s of [-1, 1]) {
    const x = cx + s * ex;
    g.beginPath(); g.moveTo(x - s * 20 * S, by - lift * S); g.lineTo(x + s * 22 * S, by + lift * 0.3 * S); g.stroke();
  }
  // mustache / beard
  if (f.mustache) { g.fillStyle = f.hairColor || "#3b2a1a"; g.beginPath(); g.ellipse(cx - 22 * S, cy + 58 * S, 26 * S, 11 * S, 0.25, 0, 7); g.ellipse(cx + 22 * S, cy + 58 * S, 26 * S, 11 * S, -0.25, 0, 7); g.fill(); g.strokeStyle = line; g.lineWidth = 3 * S; g.stroke(); }
  if (f.beard) { g.fillStyle = f.hairColor || "#3b2a1a"; g.beginPath(); g.moveTo(cx - 40 * S, cy + 95 * S); g.quadraticCurveTo(cx, cy + 170 * S, cx + 40 * S, cy + 95 * S); g.fill(); }
  // mouth
  g.strokeStyle = line; g.lineWidth = 8 * S; const my = cy + 92 * S;
  if (mouthOpen) { g.fillStyle = "#6b2230"; g.beginPath(); g.ellipse(cx, my, 20 * S, (e === "surprised" ? 22 : 15) * S, 0, 0, 7); g.fill(); g.stroke(); }
  else if (e === "happy" || e === "laugh") { g.beginPath(); g.arc(cx, my - 14 * S, 26 * S, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke(); }
  else if (["sad", "crying", "worried"].includes(e)) { g.beginPath(); g.arc(cx, my + 18 * S, 22 * S, 1.15 * Math.PI, 1.85 * Math.PI); g.stroke(); }
  else if (e === "angry") { g.beginPath(); g.moveTo(cx - 22 * S, my + 4 * S); g.lineTo(cx + 22 * S, my - 2 * S); g.stroke(); }
  else if (e === "surprised") { g.beginPath(); g.arc(cx, my, 12 * S, 0, 7); g.stroke(); }
  else { g.beginPath(); g.moveTo(cx - 16 * S, my); g.lineTo(cx + 16 * S, my); g.stroke(); }
  // tears / sweat / blush
  if (e === "crying" || e === "sad") { g.fillStyle = "#5bb7ff"; for (const s of [-1, 1]) { const x = cx + s * (ex + 8 * S); g.beginPath(); g.moveTo(x, ey + 22 * S); g.quadraticCurveTo(x + 12 * S, ey + 50 * S, x, ey + 56 * S); g.quadraticCurveTo(x - 12 * S, ey + 50 * S, x, ey + 22 * S); g.fill(); if (e === "sad") break; } }
  if (e === "worried") { g.fillStyle = "#7cc6ff"; g.beginPath(); g.ellipse(cx + 125 * S, ey - 40 * S, 9 * S, 14 * S, 0, 0, 7); g.fill(); }
  if (e === "happy" || e === "laugh" || e === "shy") { g.fillStyle = "rgba(255,110,110,0.35)"; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(cx + s * 110 * S, cy + 40 * S, 24 * S, 13 * S, 0, 0, 7); g.fill(); } }
  if (f.age === "old") { g.strokeStyle = "rgba(60,40,30,0.35)"; g.lineWidth = 3 * S; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * (ex + 30 * S), ey, 14 * S, s > 0 ? -0.6 : Math.PI - 0.6, s > 0 ? 0.6 : Math.PI + 0.6); g.stroke(); } }
}

// ------------------------------------------------------------------ character
function makeCharacter(def) {
  const root = new THREE.Group();
  const scale = def.age === "child" ? 0.72 : 1;
  const body = new THREE.Group(); root.add(body); body.scale.setScalar(scale);
  const skin = def.skin || "#f2c9a0";

  // legs
  const legMat = toon(def.pants || "#3a3a46");
  const legs = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(0.14 * s, 0.75, 0);
    const m = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.75, 8), legMat)); m.position.y = -0.37; leg.add(m);
    body.add(leg); legs.push(leg);
  }
  // torso (pill)
  const torso = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.42, 6, 16), toon(def.shirt || "#5f7a3a")));
  torso.position.y = 1.18; body.add(torso);
  if (def.sarong) { const sr = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.36, 0.42, 16), toon(def.sarong))); sr.position.y = 0.92; body.add(sr); }
  if (def.scarf) { const sc = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.06, 8, 20), toon(def.scarf))); sc.rotation.x = Math.PI / 2; sc.position.y = 1.55; body.add(sc); }
  // arms
  const arms = [];
  for (const s of [-1, 1]) {
    const arm = new THREE.Group(); arm.position.set(0.3 * s, 1.45, 0);
    const m = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.62, 8), toon("#2b2b35"))); m.position.y = -0.31; arm.add(m);
    const hand = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), toon(skin))); hand.position.y = -0.64; arm.add(hand);
    arm.rotation.z = 0.18 * s; body.add(arm); arms.push(arm);
  }
  // head
  const headG = new THREE.Group(); headG.position.y = 2.05; body.add(headG);
  const faceCanvas = document.createElement("canvas"); faceCanvas.width = 1024; faceCanvas.height = 512;
  const faceTex = new THREE.CanvasTexture(faceCanvas); faceTex.colorSpace = THREE.SRGBColorSpace;
  const head = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.52, 40, 28), toon("#ffffff", { map: faceTex })), 0.03);
  // sphere UV u=0.25 already faces +z, so the face points forward
  headG.add(head);
  const hairColor = def.hairColor || "#2a1d14";
  const hairMat = toon(hairColor);
  const hs = def.hair || "short";
  if (hs === "short" || hs === "bun" || hs === "long") {
    const cap = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.545, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), hairMat), 0.02);
    cap.rotation.x = -0.25; headG.add(cap);
    if (hs === "bun") { const b = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), hairMat)); b.position.set(0, 0.25, -0.45); headG.add(b); }
    if (hs === "long") { const l = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.5, 4, 16), hairMat)); l.position.set(0, -0.25, -0.22); l.scale.set(1.1, 1, 0.5); headG.add(l); }
  }
  if (hs === "bald_sides") { for (const s of [-1, 1]) { const t = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), toon(hairColor))); t.position.set(0.47 * s, 0.05, -0.05); t.scale.set(0.6, 1, 1); headG.add(t); } }
  if (def.hat === "caping") { const c = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.42, 24, 1, true), toon("#d8b45a", { side: THREE.DoubleSide })), 0.02); c.position.y = 0.48; headG.add(c); }
  if (def.hat === "peci") { const c = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.42, 0.26, 24), toon("#1d1d24"))); c.position.y = 0.42; c.rotation.x = -0.12; headG.add(c); }
  if (def.hat === "blangkon") { const c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.56, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.45), toon("#8a5a2b"))); c.rotation.x = -0.15; headG.add(c); }
  if (def.hat === "kerudung") { const c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.6, 28, 20, Math.PI * 0.25, Math.PI * 1.5), toon(def.hatColor || "#c96b8f", { side: THREE.DoubleSide }))); c.rotation.y = Math.PI; headG.add(c); }

  const face = { ...def, skin, hairColor: def.age === "old" ? "#e8e8e8" : hairColor };
  let lastKey = "";
  const setFace = (expression, mouthOpen) => {
    const key = expression + mouthOpen; if (key === lastKey) return; lastKey = key;
    drawFace(faceCanvas.getContext("2d"), 1024, 512, { ...face, expression }, mouthOpen); faceTex.needsUpdate = true;
  };
  setFace("neutral", false);
  return { root, body, legs, arms, headG, setFace, def };
}

// ------------------------------------------------------------------ props
function bambooHouse({ w = 5, d = 4, h = 2.6, door = true } = {}) {
  const g = new THREE.Group();
  const wallMat = toon("#ffffff", { map: bambooTex() });
  const walls = withOutline(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat), 0.03); walls.position.y = h / 2; g.add(walls);
  const roofShape = new THREE.Shape(); roofShape.moveTo(-w / 2 - 0.5, 0); roofShape.lineTo(0, 1.6); roofShape.lineTo(w / 2 + 0.5, 0);
  const roof = withOutline(new THREE.Mesh(new THREE.ExtrudeGeometry(roofShape, { depth: d + 1, bevelEnabled: false }), toon("#8a6236")), 0.03);
  roof.position.set(0, h, -d / 2 - 0.5); g.add(roof);
  if (door) { const dr = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.8, 0.08), toon("#7a5a35"))); dr.position.set(-0.6, 0.9, d / 2 + 0.03); g.add(dr); }
  const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.7), new THREE.MeshBasicMaterial({ color: 0x2a2016 })); win.position.set(1.3, 1.6, d / 2 + 0.02); g.add(win);
  g.userData.window = win;
  return g;
}

function palm(height = 5, lean = 0.25) {
  const g = new THREE.Group(); const trunkMat = toon("#7a5a3a");
  let y = 0, x = 0; const seg = 6;
  for (let i = 0; i < seg; i++) {
    const s = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, height / seg + 0.05, 8), trunkMat), 0.02);
    const nx = x + Math.sin(lean) * (height / seg) * (i / seg) * 1.6;
    s.position.set((x + nx) / 2, y + height / seg / 2, 0); s.rotation.z = -lean * (i / seg) * 1.6; g.add(s); x = nx; y += height / seg;
  }
  const leafMat = toon("#3f8a3a", { side: THREE.DoubleSide });
  for (let i = 0; i < 7; i++) {
    const shape = new THREE.Shape(); shape.moveTo(0, 0); shape.quadraticCurveTo(1.2, 0.35, 2.4, -0.6); shape.quadraticCurveTo(1.2, -0.1, 0, 0);
    const leaf = withOutline(new THREE.Mesh(new THREE.ShapeGeometry(shape), leafMat), 0.02);
    leaf.position.set(x, y, 0); leaf.rotation.y = (i / 7) * Math.PI * 2; leaf.rotation.x = -0.3; g.add(leaf);
  }
  return g;
}

function fence(len = 8) {
  const g = new THREE.Group(); const m = toon("#b08a55");
  for (let x = -len / 2; x <= len / 2; x += 0.5) { const p = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1, 6), m), 0.02); p.position.set(x, 0.5, 0); g.add(p); }
  const r = withOutline(new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.06), m), 0.02); r.position.y = 0.7; g.add(r);
  return g;
}

function bench() {
  const g = new THREE.Group(); const m = toon("#b08a55");
  const top = withOutline(new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.1, 0.5), m)); top.position.y = 0.55; g.add(top);
  for (const x of [-0.8, 0.8]) for (const z of [-0.2, 0.2]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 6), m); l.position.set(x, 0.27, z); g.add(l); }
  return g;
}

function boat() {
  const g = new THREE.Group();
  const hull = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.5, 4.5, 12, 1, false, 0, Math.PI), toon("#8a3b2b", { side: THREE.DoubleSide })));
  hull.rotation.z = Math.PI / 2; hull.rotation.y = Math.PI / 2; hull.position.y = 0.6; g.add(hull);
  const mast = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 4, 6), toon("#6b4a2a"))); mast.position.y = 2.6; g.add(mast);
  const sail = withOutline(new THREE.Mesh(new THREE.PlaneGeometry(2, 2.6), toon("#f1ead8", { side: THREE.DoubleSide }))); sail.position.set(0, 2.9, 0.05); g.add(sail);
  return g;
}

function cloud() {
  const g = new THREE.Group(); const m = toon("#ffffff");
  for (let i = 0; i < 4; i++) { const s = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.8 + rnd() * 0.5, 10, 8), m), 0.04); s.position.set(i * 0.9 - 1.3, rnd() * 0.4, 0); s.scale.y = 0.7; g.add(s); }
  return g;
}

function hills(color) {
  const g = new THREE.Group();
  for (let i = 0; i < 6; i++) { const c = new THREE.Mesh(new THREE.ConeGeometry(8 + rnd() * 6, 3 + rnd() * 3, 7), toon(color)); c.position.set(-30 + i * 12, 0.8, -40 - rnd() * 8); c.scale.z = 0.4; g.add(c); }
  return g;
}

function room() {
  const g = new THREE.Group(); const wall = toon("#ffffff", { map: bambooTex("#d2b07a") });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(10, 4), wall); back.position.set(0, 2, -2.5); g.add(back);
  for (const s of [-1, 1]) { const side = new THREE.Mesh(new THREE.PlaneGeometry(6, 4), wall); side.position.set(5 * s, 2, 0.5); side.rotation.y = -s * Math.PI / 2; g.add(side); }
  const tbl = withOutline(new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.9), toon("#8a6236"))); tbl.position.set(1.8, 0.75, -1.4); g.add(tbl);
  const lamp = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.35, 10), toon("#e8c35a", { emissive: 0x553300 }))); lamp.position.set(1.8, 0.97, -1.4); g.add(lamp);
  return g;
}

// ------------------------------------------------------------------ sky, weather
const SKY = {
  day: { top: "#7fc4f0", bottom: "#eaf6ff", sun: 1.25, amb: 0.95, fog: "#d6ecfa", ground: "#a98a62" },
  dusk: { top: "#4d5aa8", bottom: "#ffb27a", sun: 0.9, amb: 0.7, fog: "#e3a27c", ground: "#9b7a58" },
  night: { top: "#141a3a", bottom: "#46508a", sun: 0.35, amb: 0.45, fog: "#2a3160", ground: "#5d5048" },
};

function skyDome(t) {
  const tex = canvasTex(4, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, t.top); gr.addColorStop(0.75, t.bottom); gr.addColorStop(1, t.bottom); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  return new THREE.Mesh(new THREE.SphereGeometry(200, 24, 16), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false }));
}

function rain(count = 2500) {
  const pos = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) { const x = (rnd() - 0.5) * 30, y = rnd() * 14, z = (rnd() - 0.5) * 24; pos.set([x, y, z, x - 0.05, y - 0.45, z], i * 6); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xbfd6ff, transparent: true, opacity: 0.55 }));
  const base = pos.slice();
  updaters.push(t => { const a = geo.attributes.position.array; for (let i = 0; i < a.length; i += 3) { let y = base[i + 1] - ((t * 14) % 14); if (y < 0) y += 14; a[i + 1] = y; } geo.attributes.position.needsUpdate = true; });
  return lines;
}

function stars() {
  const n = 400, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const th = rnd() * Math.PI * 2, ph = rnd() * 0.45; pos.set([Math.cos(th) * Math.cos(ph) * 150, Math.sin(ph) * 150 + 10, Math.sin(th) * Math.cos(ph) * 150], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.2, fog: false }));
}

// ------------------------------------------------------------------ settings
const SETTINGS = {
  village: (s) => { const h = bambooHouse(); h.position.set(0, 0, -3); s.add(h);
    [[-5.5, -4, 5.5, 0.3], [5.8, -5, 6, -0.25], [-8, -9, 5, 0.2], [9, -10, 6.5, -0.2]].forEach(([x, z, ht, l]) => { const p = palm(ht, l); p.position.set(x, 0, z); s.add(p); });
    const f = fence(14); f.position.set(0, 0, 3.5); s.add(f); const b = bench(); b.position.set(2.2, 0, -0.6); s.add(b); return { house: h }; },
  house_front: (s) => { const h = bambooHouse(); h.position.set(0, 0, -2.2); s.add(h); const p = palm(5, 0.2); p.position.set(-4, 0, -3); s.add(p); return { house: h }; },
  seaside: (s) => { const sea = new THREE.Mesh(new THREE.PlaneGeometry(400, 120), toon("#2f7fb5")); sea.rotation.x = -Math.PI / 2; sea.position.set(0, 0.02, -70); s.add(sea);
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(400, 12), toon("#e3cd94")); sand.rotation.x = -Math.PI / 2; sand.position.set(0, 0.015, -8); s.add(sand);
    [[-6, -4, 5.5, 0.35], [7, -6, 6, -0.3]].forEach(([x, z, ht, l]) => { const p = palm(ht, l); p.position.set(x, 0, z); s.add(p); });
    const bt = boat(); bt.position.set(4, 0, -16); bt.rotation.y = 0.4; s.add(bt); updaters.push(t => { bt.position.y = Math.sin(t * 1.5) * 0.08; bt.rotation.z = Math.sin(t * 1.2) * 0.04; }); return {}; },
  harbor: (s) => { const r = SETTINGS.seaside(s); const dock = withOutline(new THREE.Mesh(new THREE.BoxGeometry(3, 0.3, 14), toon("#8a6a45"))); dock.position.set(0, 0.15, -12); s.add(dock); return r; },
  field: (s) => { const f = fence(20); f.position.set(0, 0, -4); s.add(f); for (let i = 0; i < 5; i++) { const p = palm(5 + rnd() * 2, (rnd() - 0.5) * 0.5); p.position.set(-12 + i * 6, 0, -10 - rnd() * 6); s.add(p); } return {}; },
  room: (s) => { s.add(room()); return { indoor: true }; },
  under_window: (s) => { const h = bambooHouse(); h.position.set(0, 0, -2.6); s.add(h); const f = fence(10); f.position.set(0, 0, -6.5); return { house: h, windowLight: true }; },
};

// ------------------------------------------------------------------ build a shot
window.setupShot = (sh, cast) => {
  shot = sh; updaters = []; actors = {};
  scene = new THREE.Scene();
  const time = SKY[sh.time] ? sh.time : "day"; const T = SKY[time];
  const rainy = sh.weather === "rain";
  scene.add(skyDome(rainy && time === "day" ? { ...T, top: "#7d8796", bottom: "#c8ced6" } : T));
  scene.fog = new THREE.Fog(rainy ? "#8a94a6" : T.fog, 25, 120);
  if (time === "night") scene.add(stars());
  scene.add(new THREE.AmbientLight(0xffffff, T.amb * 0.55 * (rainy ? 0.8 : 1)));
  scene.add(new THREE.HemisphereLight(time === "night" ? 0x8090c0 : 0xdfefff, time === "night" ? 0x30281f : 0x8a7050, T.amb * 0.7));
  const sun = new THREE.DirectionalLight(time === "dusk" ? 0xffc28a : 0xffffff, T.sun * (rainy ? 0.6 : 1)); sun.position.set(6, 12, 8); scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), toon("#ffffff", { map: dirtTex(T.ground) })); ground.rotation.x = -Math.PI / 2; scene.add(ground);
  scene.add(hills(time === "night" ? "#2c4a3a" : "#5f9a55"));
  const setting = (SETTINGS[sh.setting] || SETTINGS.village)(scene) || {};
  if (setting.house && (time === "night" || sh.setting === "under_window")) {
    setting.house.userData.window.material = new THREE.MeshBasicMaterial({ color: 0xffd98a });
    const pl = new THREE.PointLight(0xffc870, 6, 9); pl.position.set(1.3, 1.6, -0.2 + (setting.house.position.z + 2)); scene.add(pl);
  }
  if (!setting.indoor && time !== "night") for (let i = 0; i < 3; i++) { const c = cloud(); c.position.set(-14 + i * 14, 11 + rnd() * 3, -25); scene.add(c); updaters.push(t => { c.position.x = -14 + i * 14 + t * 0.3; }); }
  if (rainy) scene.add(rain());

  (sh.characters || []).forEach((c, i) => {
    const def = cast[c.id] || {}; const a = makeCharacter(def);
    a.root.position.set(c.x ?? (i - ((sh.characters.length - 1) / 2)) * 1.6, 0, c.z ?? 0.8);
    a.root.rotation.y = (c.facing ?? 0) * Math.PI / 180;
    a.spec = c; scene.add(a.root); actors[c.id] = a;
    const blob = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2; blob.position.y = 0.02; a.root.add(blob);
  });

  // keep people apart: at least 1.5 m between standing characters, centred
  const still = Object.values(actors).filter(a => (a.spec.action || "stand") !== "walk").sort((p, q) => p.root.position.x - q.root.position.x);
  for (let i = 1; i < still.length; i++) {
    const prev = still[i - 1].root.position, cur = still[i].root.position;
    if (cur.x - prev.x < 1.5 && Math.abs(cur.z - prev.z) < 1.2) cur.x = prev.x + 1.5;
  }
  if (still.length > 1) { const mid = (still[0].root.position.x + still[still.length - 1].root.position.x) / 2;
    if (Math.abs(mid) > 1.5) still.forEach(a => a.root.position.x -= mid - Math.sign(mid) * 1.5); }
  const aspect = W / H;
  camera = new THREE.PerspectiveCamera(sh.camera?.fov || 50, aspect, 0.1, 500);
};

// ------------------------------------------------------------------ animate + render
function camTarget() {
  const id = shot.camera?.target; const a = id && actors[id];
  if (a) { const p = a.root.position.clone(); return p; }
  const all = Object.values(actors); if (!all.length) return new THREE.Vector3(0, 0, -1.5);
  const p = new THREE.Vector3(); all.forEach(x => p.add(x.root.position)); return p.multiplyScalar(1 / all.length);
}

window.renderAt = (t, absT) => {
  const dur = shot.duration || 4, k = Math.min(1, t / dur);
  updaters.forEach(u => u(t));
  for (const a of Object.values(actors)) {
    const c = a.spec, act = c.action || "stand";
    const speaking = (shot.talk || []).some(w => w.id === c.id && t >= w.s && t <= w.e);
    const talking = act === "talk" || speaking;
    a.setFace(c.expression || "neutral", speaking && Math.floor(t * 8) % 2 === 0);
    a.body.position.y = Math.sin(t * 2.2 + a.root.position.x) * 0.02;
    a.headG.rotation.z = Math.sin(t * 1.3 + a.root.position.x) * 0.04;
    if (act === "walk") {
      const from = c.x ?? a.root.position.x, to = c.to_x ?? from + 3; a.root.position.x = from + (to - from) * k;
      a.root.rotation.y = (to > from ? 55 : -55) * Math.PI / 180;
      const sw = Math.sin(t * 8) * 0.5; a.legs[0].rotation.x = sw; a.legs[1].rotation.x = -sw; a.arms[0].rotation.x = -sw * 0.6; a.arms[1].rotation.x = sw * 0.6;
      a.body.position.y = Math.abs(Math.sin(t * 8)) * 0.06;
    } else if (talking) { a.arms[1].rotation.z = -0.4 - Math.sin(t * 3) * 0.25; }
    if (act === "sit") { a.body.position.y = -0.2; a.legs.forEach(l => l.rotation.x = -1.4); }
    if (act === "cry") { a.headG.rotation.x = 0.25; a.arms.forEach((ar, i) => { ar.rotation.x = -1.9; ar.rotation.z = (i ? -1 : 1) * 0.5; }); }
    if (act === "point") { a.arms[1].rotation.x = -1.4; }
    if (act === "hug") { a.arms.forEach((ar, i) => { ar.rotation.x = -1.3; ar.rotation.z = (i ? 1 : -1) * 0.6; }); }
    if (act === "grip_stick" || c.prop === "stick") { if (!a.stick) { a.stick = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.5, 6), toon("#7a5a35"))); a.stick.position.set(0, -0.6, 0.1); a.arms[1].add(a.stick); } a.arms[1].rotation.x = -0.5; }
  }
  const cam = shot.camera || {}; const tgt = camTarget();
  if ((cam.shot || "wide") === "wide" && !cam.target) tgt.z = Math.min(tgt.z, -0.5);
  const kind = cam.shot || "wide";
  const dist = { wide: 15, medium: 9, close: 4.6, extreme_close: 3.2 }[kind] || 15;
  const lookY = { wide: 2.2, medium: 1.7, close: 1.9, extreme_close: 2.0 }[kind] || 2.2;
  let d = dist, ang = (cam.angle || 0) * Math.PI / 180, h = { wide: 3.6, medium: 2.4, close: 2.1, extreme_close: 2.05 }[kind] || 3.6;
  const mv = cam.move || "push_in";
  if (mv === "push_in") d = dist * (1.12 - 0.12 * k);
  if (mv === "pull_out") d = dist * (1 + 0.15 * k);
  if (mv === "orbit") ang += (k - 0.5) * 0.35;
  if (mv === "pan") tgt.x += (k - 0.5) * 3;
  if (cam.from === "low") h -= 0.9; if (cam.from === "high") h += 2.5;
  camera.position.set(tgt.x + Math.sin(ang) * d, h, tgt.z + Math.cos(ang) * d);
  camera.lookAt(tgt.x, lookY, tgt.z);
  if (shot.shake) camera.position.x += Math.sin(t * 40) * 0.03;
  renderer.render(scene, camera);
  return composite(absT ?? t);
};

// ------------------------------------------------------------------ karaoke subtitles (word by word)
const out2d = document.createElement("canvas"); out2d.width = W; out2d.height = H;
const g2 = out2d.getContext("2d");
let SUBS = [];   // [{w, s, e}] absolute seconds, grouped into lines of <= 4 words
window.setSubs = (words) => {
  SUBS = []; let line = [];
  words.forEach((wd, i) => { line.push(wd); const end = /[.!?,;:]$/.test(wd.w) || line.length >= 3 || i === words.length - 1;
    if (end) { SUBS.push(line); line = []; } });
};
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function composite(T) {
  g2.drawImage(renderer.domElement, 0, 0);
  const line = SUBS.find(l => T >= l[0].s - 0.05 && T < l[l.length - 1].e + 0.15);
  if (line) {
    const fs = Math.round(W * 0.064); g2.font = `800 ${fs}px "Nunito","Poppins","DejaVu Sans",sans-serif`;
    const gap = fs * 0.35, padX = fs * 0.22, padY = fs * 0.16;
    const widths = line.map(l => g2.measureText(l.w).width);
    const total = widths.reduce((a, b) => a + b, 0) + gap * (line.length - 1);
    let x = (W - total) / 2; const y = H * 0.74;
    line.forEach((wd, i) => {
      const active = T >= wd.s && T < wd.e + 0.02;
      if (active) { g2.fillStyle = wd.d ? "#8fd3ff" : "#f7c948"; g2.strokeStyle = "#1f2333"; g2.lineWidth = fs * 0.09;
        roundRect(g2, x - padX, y - fs * 0.92 - padY / 2, widths[i] + padX * 2, fs * 1.18 + padY, fs * 0.22); g2.fill(); g2.stroke(); }
      g2.lineJoin = "round"; g2.lineWidth = fs * 0.2; g2.strokeStyle = "#1f2333"; g2.strokeText(wd.w, x, y);
      g2.fillStyle = "#ffffff"; g2.fillText(wd.w, x, y);
      x += widths[i] + gap;
    });
  }
  return out2d.toDataURL("image/jpeg", 0.95);
}
window.STUDIO_READY = true;
