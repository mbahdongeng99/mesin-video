// Mbah Dongeng 3D studio: simple low-poly toon scenes drawn in code (three.js).
// window.setupShot(shot, cast) builds one shot; window.renderAt(t) draws time t (seconds) and returns a JPEG data URL.
import * as THREE from "./three.module.js";

const W = window.STUDIO_W || 1080, H = window.STUDIO_H || 1920;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

// ink outlines on EVERYTHING (not only characters): edges found in the depth buffer, drawn as dark lines
const RT = new THREE.WebGLRenderTarget(W, H, { samples: 0, depthTexture: new THREE.DepthTexture(W, H) });
RT.texture.colorSpace = THREE.SRGBColorSpace;
const INK = new THREE.ShaderMaterial({
  uniforms: { tColor: { value: RT.texture }, tDepth: { value: RT.depthTexture }, near: { value: 0.1 }, far: { value: 500 },
    px: { value: new THREE.Vector2(1 / W, 1 / H) }, ink: { value: new THREE.Color(0x1f2333) }, thick: { value: W / 300 } },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  fragmentShader: `
    uniform sampler2D tColor, tDepth; uniform float near, far, thick; uniform vec2 px; uniform vec3 ink; varying vec2 vUv;
    float viewZ(vec2 uv){ float d = texture2D(tDepth, uv).x; return (near * far) / ((far - near) * d - far) * -1.0; }
    void main(){
      vec4 c = texture2D(tColor, vUv);
      float z = viewZ(vUv); float iz = 1.0 / z; float e = 0.0;
      for (int k = 1; k <= 3; k++) {
        vec2 o = px * thick * float(k) * 0.5;
        float l = 1.0/viewZ(vUv - vec2(o.x,0.)), r = 1.0/viewZ(vUv + vec2(o.x,0.));
        float u = 1.0/viewZ(vUv + vec2(0.,o.y)), d = 1.0/viewZ(vUv - vec2(0.,o.y));
        float lap = abs(l + r + u + d - 4.0 * iz) / iz;
        float jump = max(max(abs(l - iz), abs(r - iz)), max(abs(u - iz), abs(d - iz))) / iz;
        e = max(e, max(smoothstep(0.05, 0.12, lap), smoothstep(0.12, 0.25, jump)));
      }
      e *= 1.0 - smoothstep(30.0, 90.0, z);          // far things: no lines, like the fog
      gl_FragColor = vec4(mix(c.rgb, ink, e * 0.92), 1.0);
      #include <colorspace_fragment>
    }`,
  depthTest: false, depthWrite: false,
});
const inkScene = new THREE.Scene(); inkScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), INK));
const inkCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
function renderInked() {
  renderer.setRenderTarget(RT); renderer.render(scene, camera);
  renderer.setRenderTarget(null); INK.uniforms.near.value = camera.near; INK.uniforms.far.value = camera.far;
  renderer.render(inkScene, inkCam);
}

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

const batikTex = (base) => canvasTex(128, 128, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 32) for (let x = 0; x < w; x += 32) {
    const cx = x + 16, cy = y + 16; g.fillStyle = "#f3c26b";
    for (let k = 0; k < 4; k++) { g.save(); g.translate(cx, cy); g.rotate(k * Math.PI / 2); g.beginPath(); g.ellipse(0, -7, 3.5, 6, 0, 0, 7); g.fill(); g.restore(); }
    g.fillStyle = "#3b1f0e"; g.beginPath(); g.arc(cx, cy, 2.5, 0, 7); g.fill();
  }
}, [3, 2]);

// ------------------------------------------------------------------ face texture
function drawFace(g, w, h, f, mouthOpen) {
  g.clearRect(0, 0, w, h);
  g.fillStyle = f.skin; g.fillRect(0, 0, w, h);
  const cx = w * 0.25, cy = h * 0.52;  // front of sphere is at u=0.25 in three.js sphere mapping
  const S = w / 1024;                   // scale: canvas is 1024 wide (full wrap)
  if (f.mask) { g.fillStyle = f.mask; g.beginPath(); g.ellipse(cx, cy - 10 * S, 135 * S, 34 * S, 0, 0, 7); g.fill(); }
  if (f.muzzle) { g.fillStyle = f.muzzle; g.beginPath(); g.ellipse(cx, cy + 70 * S, 95 * S, 62 * S, 0, 0, 7); g.fill(); }
  const ex = 70 * S, ey = cy - 10 * S, line = "#1f2333";
  g.lineCap = "round"; g.strokeStyle = line; g.fillStyle = line;
  const e = f.expression || "neutral";
  // eyes
  for (const s of [-1, 1]) {
    const x = cx + s * ex;
    if (f.blink && !["happy", "laugh", "sleep"].includes(e)) { g.lineWidth = 7 * S; g.beginPath(); g.moveTo(x - 13 * S, ey + 2 * S); g.lineTo(x + 13 * S, ey + 2 * S); g.stroke(); }
    else if (e === "happy" || e === "laugh") { g.lineWidth = 9 * S; g.beginPath(); g.arc(x, ey + 8 * S, 16 * S, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); }
    else if (e === "calm") { g.lineWidth = 8 * S; g.beginPath(); g.arc(x, ey - 6 * S, 15 * S, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke(); }
    else if (e === "sleep") { g.lineWidth = 8 * S; g.beginPath(); g.moveTo(x - 15 * S, ey); g.lineTo(x + 15 * S, ey); g.stroke(); }
    else { g.beginPath(); g.ellipse(x, ey, (e === "surprised" ? 13 : 11) * S, (e === "surprised" ? 17 : 14) * S, 0, 0, 7); g.fill();
      g.fillStyle = "#fff"; g.beginPath(); g.arc(x + 4 * S, ey - 5 * S, 4 * S, 0, 7); g.fill(); g.fillStyle = line;
      if (e === "determined") { g.fillStyle = f.skin; g.fillRect(x - 16 * S, ey - 20 * S, 32 * S, 13 * S); g.fillStyle = line;
        g.lineWidth = 6 * S; g.beginPath(); g.moveTo(x - 15 * S, ey - 7 * S); g.lineTo(x + 15 * S, ey - 7 * S); g.stroke(); } }
  }
  // brows: inner end up = sad/worried, inner end down = angry
  g.lineWidth = 8 * S;
  const lift = { sad: 12, crying: 14, worried: 10, nervous: 12, angry: -12, determined: -7 }[e] || 0;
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
  else if (e === "nervous") { g.lineWidth = 6 * S; g.beginPath(); for (let i = 0; i <= 6; i++) g.lineTo(cx - 24 * S + i * 8 * S, my + (i % 2 ? -5 : 5) * S); g.stroke(); }
  else if (e === "calm") { g.beginPath(); g.arc(cx, my - 8 * S, 16 * S, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke(); }
  else if (e === "determined") { g.beginPath(); g.moveTo(cx - 18 * S, my + 2 * S); g.quadraticCurveTo(cx + 4 * S, my + 6 * S, cx + 20 * S, my - 6 * S); g.stroke(); }
  else if (e === "angry") { g.beginPath(); g.moveTo(cx - 22 * S, my + 4 * S); g.lineTo(cx + 22 * S, my - 2 * S); g.stroke(); }
  else if (e === "surprised") { g.beginPath(); g.arc(cx, my, 12 * S, 0, 7); g.stroke(); }
  else { g.beginPath(); g.moveTo(cx - 16 * S, my); g.lineTo(cx + 16 * S, my); g.stroke(); }
  if (f.fangs) { g.fillStyle = "#ffffff"; g.strokeStyle = line; g.lineWidth = 3 * S; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(cx + s * 14 * S, my + 2 * S); g.lineTo(cx + s * 24 * S, my + 2 * S); g.lineTo(cx + s * 19 * S, my + 22 * S); g.closePath(); g.fill(); g.stroke(); } }
  // tears / sweat / blush
  if (e === "crying" || e === "sad") { g.fillStyle = "#5bb7ff"; for (const s of [-1, 1]) { const x = cx + s * (ex + 8 * S); g.beginPath(); g.moveTo(x, ey + 22 * S); g.quadraticCurveTo(x + 12 * S, ey + 50 * S, x, ey + 56 * S); g.quadraticCurveTo(x - 12 * S, ey + 50 * S, x, ey + 22 * S); g.fill(); if (e === "sad") break; } }
  if (e === "worried" || e === "nervous") {   // big outlined sweat drop, comic style
    const x = cx + 120 * S, y = ey - 70 * S; g.fillStyle = "#7cc6ff"; g.strokeStyle = line; g.lineWidth = 5 * S;
    g.beginPath(); g.moveTo(x, y - 26 * S); g.quadraticCurveTo(x + 20 * S, y + 6 * S, x, y + 16 * S); g.quadraticCurveTo(x - 20 * S, y + 6 * S, x, y - 26 * S); g.fill(); g.stroke();
    g.fillStyle = "rgba(255,255,255,0.8)"; g.beginPath(); g.ellipse(x - 5 * S, y + 2 * S, 3 * S, 6 * S, 0.3, 0, 7); g.fill(); }
  if (e === "happy" || e === "laugh" || e === "shy") { g.fillStyle = "rgba(255,110,110,0.35)"; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(cx + s * 110 * S, cy + 40 * S, 24 * S, 13 * S, 0, 0, 7); g.fill(); } }
  if (f.age === "old") { g.strokeStyle = "rgba(60,40,30,0.35)"; g.lineWidth = 3 * S; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * (ex + 30 * S), ey, 14 * S, s > 0 ? -0.6 : Math.PI - 0.6, s > 0 ? 0.6 : Math.PI + 0.6); g.stroke(); } }
}

// ------------------------------------------------------------------ character
// profession outfits: colours + extra pieces, so a doctor, police officer or student reads at a glance
const OUTFITS = {
  seragam_sd: { shirt: "#f7f7f2", pants: "#c62828", hat: "none", tie: "#c62828" },
  seragam_smp: { shirt: "#f7f7f2", pants: "#1e3a8a", tie: "#1e3a8a" },
  seragam_sma: { shirt: "#f7f7f2", pants: "#7b8494", tie: "#7b8494" },
  dokter: { coat: "#fbfbfb", shirt: "#7fb3d5", pants: "#34495e", stetoskop: true },
  perawat: { shirt: "#e8f4fb", pants: "#e8f4fb", hat: "topi_perawat" },
  ilmuwan: { coat: "#fbfbfb", shirt: "#5d6d7e", pants: "#2c3e50", glasses: true },
  polisi: { shirt: "#7a5c3a", pants: "#4b3a28", hat: "topi_polisi", belt: "#1c1c1c" },
  satpam: { shirt: "#f2f2f2", pants: "#1f2a44", hat: "topi_polisi", hatColor: "#1f2a44", belt: "#1c1c1c" },
  koki: { shirt: "#fdfdfd", pants: "#2b2b2b", hat: "topi_koki", apron: "#fdfdfd" },
  pekerja_proyek: { shirt: "#5d6d7e", pants: "#34495e", hat: "helm_proyek", vest: "#ff7a1a" },
  ojol: { shirt: "#1faa59", pants: "#2b2b2b", hat: "helm", hatColor: "#1faa59" },
  kantor: { shirt: "#dfe9f5", pants: "#2c3e50", tie: "#8e2c2c" },
  astronot: { shirt: "#f4f6f7", pants: "#f4f6f7", sleeve: "#f4f6f7", hat: "helm_astronot", belt: "#9aa7b0" },
  nelayan: { shirt: "#e67e22", pants: "#2e4053", hat: "caping" },
  petani: { shirt: "#6e8b3d", pants: "#3e2f22", hat: "caping" },
  pedagang: { apron: "#c0392b" },
  guru: { batik: true, shirt: "#7b3f1d", pants: "#2c2c2c" },
  atlet: { shirt: "#e74c3c", pants: "#1a1a1a", shorts: true },
  pilot: { shirt: "#f7f7f2", pants: "#1f2a44", coat: "#1f2a44", hat: "topi_polisi", hatColor: "#1f2a44", tie: "#1f2a44" },
  pramugari: { shirt: "#c0392b", pants: "#c0392b", skirt: true, scarf: "#f4d03f" },
  pemadam: { shirt: "#d9a21b", pants: "#d9a21b", sleeve: "#d9a21b", hat: "helm_pemadam", belt: "#ececec", vest: "#d9a21b" },
  tentara: { shirt: "#4e5b31", pants: "#4e5b31", hat: "baret", hatColor: "#2e5e2e", belt: "#2b2b2b" },
  montir: { shirt: "#1f4e79", pants: "#1f4e79", sleeve: "#1f4e79", belt: "#2b2b2b" },
  santri: { shirt: "#fdfdfd", sarong: "#2e6b4f", hat: "peci" },
  pemain_bola: { shirt: "#e53935", pants: "#fafafa", shorts: true, number: true },
  pengusaha: { shirt: "#f7f7f2", pants: "#2b2b33", coat: "#2b2b33", tie: "#7b241c" },
  petugas_kebersihan: { shirt: "#ff7a1a", pants: "#ff7a1a", hat: "topi", hatColor: "#ff7a1a" },
  tukang_kayu: { shirt: "#8d6e63", pants: "#4e342e", apron: "#a1887f", hat: "topi", hatColor: "#5d4037" },
  raja: { shirt: "#8e1b1b", pants: "#3b0f0f", cape: "#b71c1c", hat: "mahkota", belt: "#f1c40f" },
  ratu: { shirt: "#7d3c98", pants: "#7d3c98", skirt: true, cape: "#6c3483", hat: "mahkota" },
  pahlawan_super: { shirt: "#1e88e5", pants: "#1e88e5", sleeve: "#1e88e5", cape: "#e53935", belt: "#f1c40f", mask: "#e53935", emblem: "#f1c40f" },
  penyelam: { shirt: "#263238", pants: "#263238", sleeve: "#263238", glasses: true, tank: true },
  pendekar: { shirt: "#1b1b1b", pants: "#1b1b1b", sarong: "#8a5a2b", hat: "iket", scarf: "#8a5a2b" },
};

// ------------------------------------------------------------------ animal and creature characters (fables, pets, legends)
// Cartoon style: they stand and talk like the people, with their own head, ears, snout, tail and fur colour.
const SPECIES = {
  kucing: { fur: "#e8a25a", ears: "cat", nose: "#e57373", whisk: true, tail: "long" },
  anjing: { fur: "#c8945c", ears: "floppy", muzzle: "#f1dcc0", nose: "#2b2b2b", tail: "short" },
  kancil: { fur: "#b9783f", ears: "deer", muzzle: "#f3e2c8", nose: "#2b2b2b", tail: "puff", belly: "#f3e2c8", slim: true },
  kelinci: { fur: "#f2f2f2", ears: "rabbit", nose: "#f48fb1", tail: "puff", whisk: true },
  tikus: { fur: "#9e9e9e", ears: "mouse", nose: "#f48fb1", tail: "thin", whisk: true },
  monyet: { fur: "#7b5230", ears: "monkey", muzzle: "#e9c9a0", tail: "curl" },
  beruang: { fur: "#7a4e2d", ears: "round", muzzle: "#d9b38c", nose: "#2b2b2b", tail: "puff", big: 1.15 },
  harimau: { fur: "#f28c28", ears: "round", muzzle: "#fff3e0", nose: "#2b2b2b", tail: "long", stripes: true, whisk: true },
  gajah: { fur: "#9aa3ab", ears: "elephant", trunk: true, tail: "thin", big: 1.25 },
  sapi: { fur: "#f5f5f5", ears: "side", horns: "#f0e0c0", muzzle: "#f8bbd0", spots: true, tail: "thin" },
  kambing: { fur: "#e8e0d0", ears: "side", horns: "#a1887f", beard: true, tail: "puff" },
  ayam: { fur: "#fafafa", beak: "#f5a623", comb: true, tail: "feather", wings: true },
  burung: { fur: "#4fc3f7", beak: "#f5a623", tail: "feather", wings: true, small: true },
  bebek: { fur: "#fff59d", beak: "#ff9800", flatBeak: true, tail: "feather", wings: true },
  kura_kura: { fur: "#8bc34a", shell: "#6d4c41", tail: "nub", slow: true },
  buaya: { fur: "#4e8a3a", snout: "croc", tail: "croc", belly: "#c5e1a5" },
  katak: { fur: "#66bb6a", ears: "frog", belly: "#dcedc8", small: true },
  ikan: { fur: "#ff8a65", fins: true, tail: "fish", small: true, float: true },
  lebah: { fur: "#f9c80e", stripes: true, antenna: true, bugWings: "#e3f2fd", tail: "sting", small: true, float: true },
  semut: { fur: "#7b2d1f", antenna: true, slim: true, small: true },
  kupu_kupu: { fur: "#5d4037", antenna: true, butterfly: true, small: true, float: true },
  gurita: { fur: "#ec6aa0", tentacles: true, float: true },
  kepiting: { fur: "#e64a19", claws: true, eyeStalks: true, small: true },
  hiu: { fur: "#78909c", fin: true, tail: "fish", belly: "#eceff1", big: 1.1 },
  kuda_nil: { fur: "#8e7f9e", ears: "round", muzzle: "#c9b8d6", nose: "#5e4b6e", big: 1.3, tail: "nub" },
  kuda: { fur: "#8d5a33", ears: "deer", muzzle: "#c49a74", mane: "#3b2416", tail: "horse" },
  dinosaurus: { fur: "#7cb342", spikes: "#f9a825", tail: "croc", belly: "#dcedc8", big: 1.2 },
  boneka: { fur: "#b9874f", ears: "round", muzzle: "#f1d9b5", nose: "#3b2416", bow: "#e53935", stitch: true, small: true },
  robot_mainan: { fur: "#b0bec5", antenna: true, robot: true, pale: true },
  pensil: { fur: "#f9d84a", pencil: true, slim: true },
  // friendly creatures for legends and light mystery (never gory)
  hantu: { fur: "#f4f6f7", sheet: true, float: true, pale: true },
  genderuwo: { fur: "#3e2b20", hairy: true, fangs: true, big: 1.45 },
  raksasa: { fur: "#6aa86a", horns: "#f5f0e1", fangs: true, big: 1.6, keepHair: true },
  jin: { fur: "#5c9ded", float: true, smoke: true, horns: undefined },
  peri: { fur: "#ffe0f0", fairy: true, float: true, small: true, keepHair: true },
};
function dressAnimal(def, parts) {
  const sp = SPECIES[def.species]; if (!sp) return;
  const { body, headG, arms, legs, front, build } = parts; const fur = def.skin || sp.fur;
  const furM = toon(fur), dark = toon("#2b2b2b");
  const add = (m, x, y, z, p = headG) => { m.position.set(x, y, z); p.add(m); return m; };
  if (sp.ears === "cat") for (const s of [-1, 1]) { const e = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.32, 4), furM), 0.01); add(e, 0.3 * s, 0.48, -0.02).rotation.z = -0.35 * s;
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 4), toon("#f8bbd0")); add(inner, 0.3 * s, 0.46, 0.06).rotation.z = -0.35 * s; }
  if (sp.ears === "deer") for (const s of [-1, 1]) { const e = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.25, 4, 8), furM), 0.01); add(e, 0.42 * s, 0.32, -0.05).rotation.z = -1.0 * s; }
  if (sp.ears === "rabbit") for (const s of [-1, 1]) { const e = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.6, 4, 10), furM), 0.01); add(e, 0.18 * s, 0.85, -0.05).rotation.z = -0.15 * s;
    const inner = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.45, 4, 8), toon("#f8bbd0")); add(inner, 0.18 * s, 0.85, 0.04).rotation.z = -0.15 * s; }
  if (sp.ears === "floppy") for (const s of [-1, 1]) { const e = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.35, 4, 10), toon(def.earColor || "#7a5230")), 0.01); add(e, 0.5 * s, 0.05, -0.02).rotation.z = 0.25 * s; }
  if (sp.ears === "mouse") for (const s of [-1, 1]) { const e = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.05, 20), furM), 0.01); add(e, 0.36 * s, 0.45, -0.05).rotation.x = Math.PI / 2;
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 20), toon("#f8bbd0")); add(inner, 0.36 * s, 0.45, -0.02).rotation.x = Math.PI / 2; }
  if (sp.ears === "round" || sp.ears === "monkey") for (const s of [-1, 1]) { const e = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), sp.ears === "monkey" ? toon(sp.muzzle) : furM), 0.01);
    if (sp.ears === "monkey") add(e, 0.53 * s, 0.02, -0.02).scale.set(0.5, 1, 1); else add(e, 0.33 * s, 0.42, -0.05).scale.set(1, 1, 0.5); }
  if (sp.ears === "elephant") for (const s of [-1, 1]) { const e = withOutline(new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), toon(fur, { side: THREE.DoubleSide })), 0.01); add(e, 0.55 * s, 0.0, -0.12).rotation.y = 0.9 * s; }
  if (sp.ears === "side") for (const s of [-1, 1]) { const e = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.2, 4, 8), furM), 0.01); add(e, 0.55 * s, 0.15, -0.05).rotation.z = 1.3 * s; }
  if (sp.ears === "frog") for (const s of [-1, 1]) { const e = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), furM), 0.01); add(e, 0.22 * s, 0.42, 0.2);
    const w = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 8), toon("#ffffff")); add(w, 0.22 * s, 0.45, 0.3); const p = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), dark); add(p, 0.22 * s, 0.46, 0.4); }
  if (sp.horns) for (const s of [-1, 1]) { const h = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.3, 10), toon(sp.horns)), 0.01); add(h, 0.25 * s, 0.5, -0.05).rotation.z = -0.4 * s; }
  if (sp.nose) add(new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), toon(sp.nose)), 0, -0.1, 0.52);
  if (sp.whisk) for (const s of [-1, 1]) for (const k of [-1, 1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.3, 4), dark); add(w, 0.22 * s, -0.13 + k * 0.03, 0.47).rotation.z = Math.PI / 2 + k * 0.15 * s; }
  if (sp.beak) { const b = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.26, 12), toon(sp.beak)), 0.01); add(b, 0, -0.08, 0.58).rotation.x = Math.PI / 2; if (sp.flatBeak) b.scale.set(1.6, 1, 0.5); }
  if (sp.comb) for (let i = 0; i < 3; i++) add(withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), toon("#e53935")), 0.01), 0, 0.55 + (i === 1 ? 0.05 : 0), -0.12 + i * 0.12);
  if (sp.trunk) { const t = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.5, 4, 10), furM), 0.01); add(t, 0, -0.32, 0.58).rotation.x = -0.35; }
  if (sp.snout === "croc") { const s = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.7), furM), 0.015); add(s, 0, -0.18, 0.62);
    for (let i = 0; i < 5; i++) for (const sd of [-1, 1]) add(new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.06, 4), toon("#ffffff")), 0.19 * sd, -0.28, 0.4 + i * 0.12).rotation.x = Math.PI;
    for (const sd of [-1, 1]) add(new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), dark), 0.1 * sd, -0.08, 0.95); }
  if (sp.beard) add(withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.22, 8), toon("#d7ccc8")), 0.01), 0, -0.5, 0.35).rotation.x = Math.PI;
  if (sp.stripes) { for (let i = 0; i < 4; i++) { const st = new THREE.Mesh(new THREE.TorusGeometry(0.305 * build, 0.025, 4, 24, Math.PI * 0.8), dark); st.rotation.set(Math.PI / 2, 0, Math.PI * 0.1); st.position.y = 0.95 + i * 0.16; body.add(st); }
    for (const s of [-1, 1]) add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.02), dark), 0.12 * s, 0.38, 0.33).rotation.z = 0.3 * s; }
  if (sp.spots) for (let i = 0; i < 4; i++) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), dark); s.position.set(Math.cos(i * 2.3) * 0.3 * build, 1.0 + (i % 2) * 0.3, Math.sin(i * 2.3) * 0.3 * build); s.scale.set(1, 0.7, 0.3); body.add(s); }
  if (sp.belly) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), toon(sp.belly)); b.position.set(0, 1.12, front - 0.06); b.scale.set(0.9, 1.3, 0.3); body.add(b); }
  if (sp.shell) { const sh = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), toon(sp.shell)), 0.02); sh.rotation.x = -Math.PI / 2; sh.position.set(0, 1.15, -0.18); sh.scale.set(1, 1.1, 0.75); body.add(sh);
    for (let i = 0; i < 5; i++) { const h = new THREE.Mesh(new THREE.CircleGeometry(0.1, 6), toon("#a1887f")); const a = i / 5 * Math.PI * 2; h.position.set(Math.cos(a) * 0.2, 1.15 + Math.sin(a) * 0.25, -0.55); h.rotation.y = Math.PI; body.add(h); } }
  const tail = (geo, x, y, z, rx, mat = furM) => { const t = withOutline(new THREE.Mesh(geo, mat), 0.01); t.position.set(x, y, z); t.rotation.x = rx; body.add(t); return t; };
  if (sp.tail === "long") tail(new THREE.CapsuleGeometry(0.06, 0.7, 4, 8), 0, 0.95, -0.5, -0.9);
  if (sp.tail === "thin") tail(new THREE.CapsuleGeometry(0.03, 0.6, 4, 6), 0, 0.85, -0.45, -0.7);
  if (sp.tail === "short") tail(new THREE.CapsuleGeometry(0.06, 0.3, 4, 8), 0, 1.0, -0.38, -0.6);
  if (sp.tail === "puff") tail(new THREE.SphereGeometry(0.12, 12, 8), 0, 0.85, -0.33, 0, toon(sp.belly || "#ffffff"));
  if (sp.tail === "curl") { const t = tail(new THREE.TorusGeometry(0.2, 0.04, 6, 16, Math.PI * 1.5), 0, 1.0, -0.45, 0); t.rotation.y = Math.PI / 2; }
  if (sp.tail === "feather") for (let i = -1; i <= 1; i++) { const f = tail(new THREE.ConeGeometry(0.08, 0.4, 8), i * 0.1, 1.1, -0.35, -0.9, toon(def.tailColor || (def.species === "ayam" ? "#d84315" : fur))); f.rotation.z = i * 0.3; }
  if (sp.tail === "croc") tail(new THREE.ConeGeometry(0.2, 1.1, 10), 0, 0.5, -0.7, -1.3);
  if (sp.tail === "nub") tail(new THREE.ConeGeometry(0.06, 0.15, 8), 0, 0.75, -0.42, -1.3);
  if (sp.tail === "fish") tail(new THREE.ConeGeometry(0.3, 0.5, 4), 0, 0.6, -0.4, -1.2);
  if (sp.fins || sp.wings) for (const s of [-1, 1]) { const w = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), toon(fur)), 0.01); w.scale.set(0.3, 1, 0.8); w.position.set(0, -0.3, 0); arms[s > 0 ? 1 : 0].add(w); }
  if (sp.sheet) {   // classic cartoon bedsheet ghost: no legs or arms, wavy hem
    legs.forEach(l => l.visible = false); arms.forEach(a => a.children.forEach(m => m.visible = false));
    const sh = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.75, 1.6, 24, 1, true), toon("#f4f6f7", { side: THREE.DoubleSide })), 0.02); sh.position.y = 1.15; body.add(sh);
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; const b = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), toon("#f4f6f7")), 0.01); b.position.set(Math.cos(a) * 0.68, 0.38, Math.sin(a) * 0.68); body.add(b); }
    for (const s of [-1, 1]) { const h = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.3, 4, 8), toon("#f4f6f7")), 0.01); h.position.set(0, -0.2, 0); arms[s > 0 ? 1 : 0].add(h); h.visible = true; } }
  if (sp.smoke) { legs.forEach(l => l.visible = false); const sm = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.0, 20), toon(fur, { transparent: true, opacity: 0.85 })), 0.01); sm.rotation.x = Math.PI; sm.position.y = 0.55; body.add(sm); }
  if (sp.hairy) for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2; const h = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.25, 6), furM), 0.005); h.position.set(Math.cos(a) * 0.32 * build, 0.9 + (i % 3) * 0.25, Math.sin(a) * 0.32 * build); h.rotation.set(Math.sin(a) * 1.2, 0, -Math.cos(a) * 1.2); body.add(h); }
  if (sp.antenna) for (const s of [-1, 1]) { const a = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.45, 6), dark); add(a, 0.15 * s, 0.68, 0).rotation.z = -0.3 * s;
    add(new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), sp.robot ? toon("#e53935", { emissive: "#e53935", emissiveIntensity: 0.6 }) : dark), 0.22 * s, 0.9, 0); }
  if (sp.bugWings) for (const s of [-1, 1]) { const w = new THREE.Mesh(new THREE.CircleGeometry(0.35, 20), toon(sp.bugWings, { transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
    w.scale.set(0.6, 1, 1); w.position.set(0.25 * s, 1.55, -0.3); w.rotation.set(0, 0.6 * s, 0.6 * s); w.userData.wing = s; body.add(w); }
  if (sp.butterfly) for (const s of [-1, 1]) for (const [y, r, c] of [[1.55, 0.5, def.wingColor || "#ff7043"], [1.05, 0.35, def.wingColor2 || "#ab47bc"]]) {
    const w = withOutline(new THREE.Mesh(new THREE.CircleGeometry(r, 24), toon(c, { side: THREE.DoubleSide })), 0.01); w.position.set(0.4 * s, y, -0.3); w.rotation.set(0, 0.5 * s, 0); w.userData.wing = s; body.add(w);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(r * 0.35, 16), toon("#fff59d", { side: THREE.DoubleSide })); dot.position.set(0.45 * s, y + 0.05, -0.28); dot.rotation.set(0, 0.5 * s, 0); dot.userData.wing = s; body.add(dot); }
  if (sp.tail === "sting") tail(new THREE.ConeGeometry(0.07, 0.25, 8), 0, 0.85, -0.35, -1.9, dark);
  if (sp.tail === "horse") { const t = tail(new THREE.ConeGeometry(0.12, 0.7, 8), 0, 0.85, -0.45, -2.6, toon(sp.mane)); }
  if (sp.mane) for (let i = 0; i < 5; i++) add(withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), toon(sp.mane)), 0.01), 0, 0.5 - i * 0.12, -0.35 - i * 0.06);
  if (sp.tentacles) { legs.forEach(l => l.visible = false); for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; const t = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.55, 4, 8), furM), 0.01);
    t.position.set(Math.cos(a) * 0.25, 0.45, Math.sin(a) * 0.25); t.rotation.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6); t.userData.tentacle = a; body.add(t); } }
  if (sp.claws) for (const s of [-1, 1]) { const c = new THREE.Group(); for (const k of [-1, 1]) { const p = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.28, 8), furM), 0.01); p.position.set(0, -0.12, 0.05 * k); p.rotation.x = Math.PI + k * 0.35; c.add(p); }
    c.position.set(0, -0.7, 0); arms[s > 0 ? 1 : 0].add(c); }
  if (sp.eyeStalks) for (const s of [-1, 1]) { add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.25, 6), furM), 0.15 * s, 0.6, 0.1); add(withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), toon("#ffffff")), 0.01), 0.15 * s, 0.75, 0.1); add(new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), dark), 0.15 * s, 0.76, 0.17); }
  if (sp.fin) { const f = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.55, 4), furM), 0.01); add(f, 0, 0.6, -0.25).scale.set(0.3, 1, 1); }
  if (sp.spikes) for (let i = 0; i < 6; i++) { const sk = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 6), toon(sp.spikes)), 0.01); sk.position.set(0, 1.55 - i * 0.18, -0.3 - (i > 2 ? 0.02 : 0)); sk.rotation.x = -0.6; body.add(sk); }
  if (sp.bow) { for (const s of [-1, 1]) { const b = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.18, 8), toon(sp.bow)), 0.01); b.position.set(0.1 * s, 1.58, front + 0.02); b.rotation.z = s * Math.PI / 2; body.add(b); } }
  if (sp.stitch) { for (let i = 0; i < 4; i++) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.01), dark); st.position.set(-0.12, 1.25 - i * 0.1, front + 0.01); body.add(st); }
    const patch = new THREE.Mesh(new THREE.CircleGeometry(0.1, 12), toon("#e57373")); patch.position.set(0.12, 1.0, front + 0.01); body.add(patch); }
  if (sp.robot) { const panel = box(0.32, 0.26, 0.04, toon("#37474f"), 0.005); panel.position.set(0, 1.25, front + 0.02); body.add(panel);
    for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), toon(["#e53935", "#43a047", "#fdd835"][i], { emissive: ["#e53935", "#43a047", "#fdd835"][i], emissiveIntensity: 0.7 })); l.position.set(-0.08 + i * 0.08, 1.28, front + 0.05); body.add(l); }
    for (const s of [-1, 1]) add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 10), toon("#78909c")), 0.52 * s, 0, 0).rotation.z = Math.PI / 2; }
  if (sp.pencil) { const er = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 20), toon("#f48fb1"))); add(er, 0, 0.55, 0); const band = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.1, 20), toon("#bdbdbd")); add(band, 0, 0.38, 0);
    for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.7, 0.02), toon("#e0b820")); l.position.set(-0.1 + i * 0.1, 1.15, front + 0.005); body.add(l); } }
  if (sp.fairy) for (const s of [-1, 1]) { const w = new THREE.Mesh(new THREE.CircleGeometry(0.45, 20), toon("#e1f5fe", { transparent: true, opacity: 0.7, side: THREE.DoubleSide, emissive: "#b3e5fc", emissiveIntensity: 0.6, depthWrite: false }));
    w.scale.set(0.6, 1, 1); w.position.set(0.32 * s, 1.5, -0.32); w.rotation.set(0, 0.6 * s, 0.5 * s); w.userData.wing = s; body.add(w); }
}

function makeCharacter(def0) {
  const SP = SPECIES[def0.species];
  if (SP) {   // animals wear their fur unless the story dresses them (outfit), and have no human hair
    def0 = { ...def0, hair: SP.keepHair ? def0.hair : "none", skin: def0.fur || SP.fur, mustache: false, beard: false, batik: false, buttons: false };
    if (!def0.outfit || def0.outfit === "none") Object.assign(def0, { shirt: def0.fur || SP.fur, pants: def0.fur || SP.fur, sleeve: def0.fur || SP.fur, sarong: undefined, scarf: def0.scarf, coat: undefined, tie: undefined });
    if (SP.sheet) def0.hat = "none";
  }
  const def = { ...(OUTFITS[def0.outfit] || {}), ...def0 };
  if (OUTFITS[def0.outfit]) for (const k of ["shirt", "pants", "hat", "hatColor", "sleeve"]) if (OUTFITS[def0.outfit][k] && (k !== "hat" || !def0.hat || def0.hat === "none")) def[k] = OUTFITS[def0.outfit][k];
  const root = new THREE.Group();
  const scale = ({ balita: 0.58, child: 0.72, teen: 0.86 }[def.age] || 1) * (SP ? (SP.big || (SP.small ? 0.72 : 1)) : 1);
  const body = new THREE.Group(); root.add(body); body.scale.setScalar(scale);
  const skin = def.skin || "#f2c9a0";

  // legs
  const legMat = toon(def.pants || "#3a3a46");
  const legs = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(0.14 * s, 0.75, 0);
    const m = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.75, 12), legMat)); m.position.y = -0.37; leg.add(m);
    body.add(leg); legs.push(leg);
  }
  // torso (pill)
  const build = { kurus: 0.85, gemuk: 1.22 }[def.build] || 1;
  const torso = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.42, 6, 16), def.batik ? toon("#ffffff", { map: batikTex(def.shirt || "#8a4b1e") }) : toon(def.shirt || "#5f7a3a")));
  if (def.buttons !== false && def.age !== "child") for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 4), toon("#f5e6c8")); b.position.set(0, 1.42 - i * 0.16, 0.3); body.add(b); }
  torso.position.y = 1.18; torso.scale.set(build, 1, build); body.add(torso);
  const front = 0.3 * build;
  if (def.coat) { for (const s of [-1, 1]) { const f = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.95, 0.06), toon(def.coat)), 0.01); f.position.set(0.13 * s, 1.12, front + 0.01); f.rotation.y = -0.25 * s; body.add(f); } }
  if (def.tie) { const t = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.42, 0.03), toon(def.tie)), 0.01); t.position.set(0, 1.4, front + 0.03); body.add(t); }
  if (def.vest) { const v = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.315, 0.3, 6, 16), toon(def.vest))); v.position.y = 1.26; v.scale.set(build, 1, build); body.add(v);
    const st = new THREE.Mesh(new THREE.TorusGeometry(0.31 * build, 0.025, 6, 24), toon("#f9e79f")); st.rotation.x = Math.PI / 2; st.position.y = 1.22; body.add(st); }
  if (def.apron) { const a = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.6, 0.04), toon(def.apron)), 0.01); a.position.set(0, 1.0, front + 0.02); body.add(a); }
  if (def.belt) { const b = new THREE.Mesh(new THREE.TorusGeometry(0.29 * build, 0.035, 6, 24), toon(def.belt)); b.rotation.x = Math.PI / 2; b.position.y = 0.92; body.add(b); }
  if (def.stetoskop) { const st = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.015, 6, 20, Math.PI), toon("#2c3e50")); st.position.set(0, 1.5, front + 0.02); st.rotation.z = Math.PI; body.add(st); }
  if (def.skirt || (def.gender === "female" && def.outfit === "seragam_sd")) { const sk = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.3 * build, 0.42 * build, 0.5, 18), toon(def.skirtColor || def.pants || "#7a3b5e"))); sk.position.y = 0.72; body.add(sk); }
  if (def.sarong) { const sr = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.36, 0.42, 16), toon(def.sarong))); sr.position.y = 0.92; body.add(sr); }
  if (def.emblem) { const e = new THREE.Mesh(new THREE.CircleGeometry(0.12, 5), toon(def.emblem, { emissive: def.emblem, emissiveIntensity: 0.3 })); e.position.set(0, 1.35, front + 0.02); body.add(e); }
  if (def.tank) { const tk = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.5, 4, 12), toon("#f9a825")), 0.01); tk.position.set(0, 1.25, -0.38); body.add(tk); }
  if (def.cape) { const cp = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.34 * build, 0.55 * build, 1.35, 20, 1, true, Math.PI * 0.55, Math.PI * 0.9), toon(def.cape, { side: THREE.DoubleSide })), 0.01); cp.position.y = 0.95; cp.rotation.y = Math.PI; body.add(cp); }
  if (def.number) { const cv = document.createElement("canvas"); cv.width = cv.height = 128; const x = cv.getContext("2d"); x.fillStyle = "#fff"; x.font = "bold 96px sans-serif"; x.textAlign = "center"; x.fillText(String(def.number === true ? 10 : def.number), 64, 100);
    const tx = new THREE.CanvasTexture(cv); const n = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), new THREE.MeshBasicMaterial({ map: tx, transparent: true })); n.position.set(0, 1.25, front + 0.02); body.add(n); }
  if (def.scarf) { const sc = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.06, 8, 20), toon(def.scarf))); sc.rotation.x = Math.PI / 2; sc.position.y = 1.55; body.add(sc); }
  // arms
  const arms = [];
  for (const s of [-1, 1]) {
    const arm = new THREE.Group(); arm.position.set(0.3 * s, 1.45, 0);
    const m = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.06, 0.62, 12), toon(def.sleeve || def.shirt || "#5f7a3a"))); m.position.y = -0.31; arm.add(m);
    const hand = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), toon(skin))); hand.position.y = -0.66; arm.add(hand);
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
  const capOf = (k = 0.42) => { const cap = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.545, 32, 16, 0, Math.PI * 2, 0, Math.PI * k), hairMat), 0.02); cap.rotation.x = -0.25; headG.add(cap); return cap; };
  if (hs === "pigtails") { capOf(); for (const sd of [-1, 1]) { const t = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.32, 4, 10), hairMat)); t.position.set(0.5 * sd, -0.05, -0.15); t.rotation.z = 0.5 * sd; headG.add(t);
      const tie = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), toon(def.hairTie || "#e74c3c")); tie.position.set(0.44 * sd, 0.12, -0.15); headG.add(tie); } }
  if (hs === "braid") { capOf(); for (let i = 0; i < 5; i++) { const b = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.11 - i * 0.008, 10, 8), hairMat), 0.01); b.position.set(0, -0.1 - i * 0.17, -0.5 - i * 0.02); headG.add(b); } }
  if (hs === "bob") { capOf(0.5); const l = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.58, 28, 16, Math.PI * 0.75, Math.PI * 1.5, Math.PI * 0.3, Math.PI * 0.42), hairMat), 0.02); headG.add(l); }
  if (hs === "afro") { const hatted = def.hat && def.hat !== "none"; const a2 = withOutline(new THREE.Mesh(new THREE.SphereGeometry(hatted ? 0.56 : 0.66, 24, 18), hairMat), 0.03); a2.position.set(0, hatted ? 0.05 : 0.2, -0.16); headG.add(a2); }
  if (hs === "mohawk") { for (let i = 0; i < 6; i++) { const c = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.34, 8), hairMat), 0.01); const a3 = -0.3 + i * 0.32; c.position.set(0, Math.cos(a3) * 0.56, Math.sin(a3) * -0.56 + 0.15); c.rotation.x = -a3 * 0.9; headG.add(c); } }
  if (hs === "wavy") { capOf(0.45); for (let i = 0; i < 9; i++) { const a4 = Math.PI * 0.55 + i / 8 * Math.PI * 0.9; const w = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.55, 4, 10), hairMat), 0.01);
      w.position.set(Math.cos(a4) * 0.48, -0.25, Math.sin(a4) * 0.48 - 0.05); w.rotation.z = Math.sin(i * 2.1) * 0.2; if (w.position.z < 0.22) headG.add(w); } }
  if (hs === "side_part") { const cap = capOf(0.44); cap.rotation.z = 0.12; const f = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), hairMat), 0.01); f.position.set(-0.22, 0.42, 0.28); f.scale.set(1.4, 0.5, 0.8); headG.add(f); }
  if (hs === "ponytail" || hs === "curly" || hs === "spiky") {
    const cap = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.545, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), hairMat), 0.02); cap.rotation.x = -0.25; headG.add(cap);
    if (hs === "ponytail") { const t = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.45, 4, 10), hairMat)); t.position.set(0, -0.05, -0.55); t.rotation.x = 0.5; headG.add(t); }
    if (hs === "curly") for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; const c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), hairMat), 0.01); c.position.set(Math.cos(a) * 0.45, 0.28 + Math.sin(i * 1.7) * 0.06, Math.sin(a) * 0.45 - 0.05); if (c.position.z < 0.3) headG.add(c); }
    if (hs === "spiky") for (let i = 0; i < 9; i++) { const c = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 8), hairMat), 0.01); c.position.set(-0.3 + (i % 5) * 0.15, 0.48, -0.1 + Math.floor(i / 5) * -0.2); c.rotation.x = -0.3; headG.add(c); }
  }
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
  if (def.hat === "topi") { const c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.56, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.4), toon(def.hatColor || "#2e86c1"))); c.rotation.x = -0.15; headG.add(c);
    const b = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.03, 20, 1, false, -Math.PI / 2, Math.PI), toon(def.hatColor || "#2e86c1")), 0.01); b.position.set(0, 0.3, 0.38); headG.add(b); }
  if (def.hat === "topi_polisi") { const c = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.44, 0.24, 24), toon(def.hatColor || "#4b3a28"))); c.position.y = 0.45; c.rotation.x = -0.12; headG.add(c);
    const b = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.03, 20, 1, false, -Math.PI / 2, Math.PI), toon("#1c1c1c")), 0.01); b.position.set(0, 0.36, 0.4); headG.add(b);
    const badge = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), toon("#f1c40f")); badge.position.set(0, 0.48, 0.47); headG.add(badge); }
  if (def.hat === "topi_koki") { const c = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.38, 0.4, 20), toon("#fdfdfd"))); c.position.y = 0.55; headG.add(c);
    const t = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.46, 16, 10), toon("#fdfdfd"))); t.position.y = 0.82; t.scale.y = 0.6; headG.add(t); }
  if (def.hat === "topi_perawat") { const c = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 0.3), toon("#fdfdfd"))); c.position.set(0, 0.52, 0.05); headG.add(c); }
  if (def.hat === "helm_proyek" || def.hat === "helm") { const c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.6, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.5), toon(def.hat === "helm" ? (def.hatColor || "#1faa59") : "#f4d03f"))); c.position.y = 0.06; headG.add(c);
    const r = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.04, 6, 28), toon(def.hat === "helm" ? "#222" : "#f4d03f")), 0.01); r.rotation.x = Math.PI / 2; r.position.y = 0.06; headG.add(r); }
  if (def.hat === "helm_astronot") { const c = new THREE.Mesh(new THREE.SphereGeometry(0.72, 28, 20), toon("#dfe8ee", { transparent: true, opacity: 0.35, depthWrite: false })); headG.add(c);
    const r = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.08, 8, 24), toon("#c3ccd3"))); r.rotation.x = Math.PI / 2; r.position.y = -0.5; headG.add(r); }
  if (def.hat === "helm_pemadam") { const c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.62, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.5), toon("#c62828"))); c.position.y = 0.06; headG.add(c);
    const br = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.05, 28), toon("#c62828")), 0.01); br.position.y = 0.04; br.scale.z = 1.15; headG.add(br);
    const bd = new THREE.Mesh(new THREE.CircleGeometry(0.12, 12), toon("#f1c40f")); bd.position.set(0, 0.42, 0.45); headG.add(bd); }
  if (def.hat === "baret") { const c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.58, 24, 12), toon(def.hatColor || "#2e5e2e"))); c.position.set(0.08, 0.35, -0.02); c.scale.set(1, 0.35, 1); c.rotation.z = -0.2; headG.add(c); }
  if (def.hat === "mahkota") { const c = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.4, 0.22, 20, 1, true), toon("#f1c40f", { side: THREE.DoubleSide, emissive: "#a67c00", emissiveIntensity: 0.3 })), 0.01); c.position.y = 0.5; headG.add(c);
    for (let i = 0; i < 8; i++) { const a5 = i / 8 * Math.PI * 2; const sp = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 6), toon("#f1c40f")); sp.position.set(Math.cos(a5) * 0.41, 0.7, Math.sin(a5) * 0.41); headG.add(sp); }
    const gem = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), toon("#e53935", { emissive: "#e53935", emissiveIntensity: 0.5 })); gem.position.set(0, 0.5, 0.42); headG.add(gem); }
  if (def.hat === "sorban") { const c = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.16, 10, 24), toon(def.hatColor || "#fdfdfd"))); c.rotation.x = Math.PI / 2; c.position.y = 0.38; headG.add(c);
    const t = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 12), toon(def.hatColor || "#fdfdfd"))); t.position.y = 0.45; t.scale.y = 0.55; headG.add(t); }
  if (def.hat === "iket") { const c = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.07, 8, 24), toon(def.hatColor || "#8a5a2b"))); c.rotation.x = Math.PI / 2 - 0.2; c.position.y = 0.3; headG.add(c);
    const k = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.25, 6), toon(def.hatColor || "#8a5a2b")), 0.01); k.position.set(0, 0.36, -0.55); k.rotation.x = -1.2; headG.add(k); }
  if (def.hat === "topi_ultah") { const c = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.6, 16), toon(def.hatColor || "#ec407a")), 0.01); c.position.y = 0.75; headG.add(c); }
  if (def.glasses) { for (const s of [-1, 1]) { const g = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.018, 6, 18), toon("#1f2333")); g.position.set(0.14 * s, 0.0, 0.5); headG.add(g); }
    const br = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.02), toon("#1f2333")); br.position.set(0, 0.02, 0.52); headG.add(br); }
  if (def.hat === "kerudung") { const c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.6, 28, 20, Math.PI * 0.8, Math.PI * 1.4), toon(def.hatColor || "#c96b8f", { side: THREE.DoubleSide }))); headG.add(c);
    const drape = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.55, 24, 1, true), toon(def.hatColor || "#c96b8f", { side: THREE.DoubleSide }))); drape.position.y = -0.55; drape.rotation.x = Math.PI; drape.scale.y = -1; headG.add(drape); }

  if (SP) dressAnimal(def, { body, headG, arms, legs, front, build });
  // extra parts the story adds to make any character (horns, wings, crown, armour, tool, robot arm...):
  // "kepala" = relative to the head centre (radius 0.52), "badan" = relative to the feet (height ~2.6), "tangan" = in the right hand
  for (const p of (def.tambahan || []).slice(0, 16)) { const m = shapeMesh(p, 0.01); (p.on === "kepala" ? headG : p.on === "tangan" ? arms[1] : body).add(m);
    if (p.on === "tangan" && !Array.isArray(p.p)) m.position.set(0, -0.72, 0.05); }
  const face = { ...def, skin, hairColor: def.age === "old" ? "#e8e8e8" : hairColor, muzzle: SP?.muzzle, fangs: SP?.fangs, animal: !!SP };
  let lastKey = "";
  const setFace = (expression, mouthOpen, blink = false) => {
    const key = expression + mouthOpen + blink; if (key === lastKey) return; lastKey = key;
    drawFace(faceCanvas.getContext("2d"), 1024, 512, { ...face, expression, blink }, mouthOpen); faceTex.needsUpdate = true;
  };
  setFace("neutral", false);
  return { root, body, legs, arms, headG, setFace, def, float: !!SP?.float };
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

// ------------------------------------------------------------------ city & crowd kit
const pick = arr => arr[Math.floor(rnd() * arr.length)];
const SHIRTS = ["#c0392b", "#2e86c1", "#27ae60", "#f1c40f", "#8e44ad", "#e67e22", "#16a085", "#d35400", "#7f8c8d", "#ecf0f1", "#34495e", "#e84393", "#00b894", "#6c5ce7", "#fdcb6e", "#b33939"];
const PANTS = ["#2d3436", "#34495e", "#3b3b98", "#5d4037", "#1e272e", "#4b6584", "#6d4c41"];
const SKINS = ["#f2c9a0", "#e2b38a", "#d99f6e", "#c48a58", "#a86f45", "#f0c8a0"];
const HAIRC = ["#1a1a1a", "#2a1d14", "#3b2a1a", "#4a3020"];

function randomPerson() {
  const female = rnd() < 0.5, age = rnd() < 0.15 ? "child" : rnd() < 0.2 ? "old" : "adult";
  const d = { skin: pick(SKINS), shirt: pick(SHIRTS), pants: pick(PANTS), hairColor: pick(HAIRC), age, batik: rnd() < 0.2 };
  if (female) { if (rnd() < 0.55) { d.hat = "kerudung"; d.hatColor = pick(SHIRTS); } else d.hair = rnd() < 0.5 ? "bun" : "long"; if (rnd() < 0.4) d.sarong = pick(SHIRTS); }
  else { d.hair = "short"; const r = rnd(); if (r < 0.15) d.hat = "peci"; else if (r < 0.25) d.hat = "caping"; if (age === "old" && rnd() < 0.5) d.mustache = true; }
  return d;
}

// extras: background people. spots = [[x, z, kind]] kind: "stand" | "walk" | "sit"
const extrasList = [];
function crowd(s, n, { x0 = -7, x1 = 7, z0 = -9, z1 = -2, walkers = 0.5 } = {}) {
  for (let i = 0; i < n; i++) {
    const a = makeCharacter(randomPerson());
    const walk = rnd() < walkers, x = x0 + rnd() * (x1 - x0), z = z0 + rnd() * (z1 - z0);
    a.root.position.set(x, 0, z);
    a.extra = { walk, dir: rnd() < 0.5 ? 1 : -1, speed: 0.6 + rnd() * 0.6, x0, x1, phase: rnd() * 10, face: (rnd() - 0.5) * 120,
                act: walk ? (rnd() < 0.2 ? "carry" : rnd() < 0.2 ? "phone" : "walk") : pick(["chat", "chat", "phone", "look", "wave", "idle"]) };
    if (a.extra.act === "carry") { const bx = box(0.5, 0.4, 0.35, toon(pick(["#c8a165", "#e0c48c", "#8d6e63"])), 0.02); bx.position.set(0, 1.35, 0.5); a.body.add(bx); }
    a.setFace(pick(["neutral", "neutral", "happy", "neutral"]), false);
    a.root.rotation.y = walk ? a.extra.dir * Math.PI / 2 : a.extra.face * Math.PI / 180;
    s.add(a.root); extrasList.push(a);
  }
}
function animateExtras(t) {
  for (const a of extrasList) {
    const e = a.extra;
    if (e.walk) {
      const span = e.x1 - e.x0, p = ((a.root.userData.start ??= a.root.position.x) - e.x0 + e.dir * e.speed * t) % span;
      a.root.position.x = e.x0 + ((p + span) % span);
      const sw = Math.sin(t * 7 * e.speed + e.phase) * 0.5;
      a.legs[0].rotation.x = sw; a.legs[1].rotation.x = -sw; a.arms[0].rotation.x = -sw * 0.6; a.arms[1].rotation.x = sw * 0.6;
      a.body.position.y = Math.abs(Math.sin(t * 7 * e.speed + e.phase)) * 0.05;
      if (e.act === "carry") a.arms.forEach(ar => ar.rotation.x = -1.2);
      if (e.act === "phone") { a.arms[1].rotation.x = -2.4; a.arms[1].rotation.z = -0.6; }
    } else {
      a.body.position.y = Math.sin(t * 2 + e.phase) * 0.015 + (e.act === "sit" ? -0.22 : 0);
      a.body.rotation.z = Math.sin(t * 0.6 + e.phase) * 0.03;
      if (e.act === "sit") { a.legs.forEach(l => l.rotation.x = -1.45); a.arms.forEach(ar => { ar.rotation.x = -0.9; }); }
      a.headG.rotation.y = Math.sin(t * 0.7 + e.phase) * 0.3;
      const blink = ((t + e.phase) % 3.9) < 0.12;
      if (e.act === "chat") { const talk = Math.sin(t * 0.8 + e.phase) > 0; a.setFace(talk ? "happy" : "neutral", talk && Math.floor(t * 8) % 2 === 0, blink);
        if (talk) { a.arms[1].rotation.x = -0.5 - Math.max(0, Math.sin(t * 2.6 + e.phase)) * 0.6; a.headG.rotation.x = Math.sin(t * 4 + e.phase) * 0.06; } }
      else if (e.act === "phone") { a.arms[1].rotation.x = -2.4; a.arms[1].rotation.z = -0.6; a.setFace("neutral", Math.floor(t * 6 + e.phase) % 3 === 0, blink); }
      else if (e.act === "look") a.headG.rotation.y = Math.sin(t * 1.2 + e.phase) * 0.9;
      else if (e.act === "wave") { a.arms[1].rotation.z = -2.4 + Math.sin(t * 8) * 0.3; a.setFace("happy", false, blink); }
      else a.setFace("neutral", false, blink);
    }
  }
}

const plasterTex = (base) => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(0,0,0,${0.04 * rnd()})`; g.fillRect(rnd() * w, rnd() * h, 3 + rnd() * 6, 2 + rnd() * 4); }
  g.fillStyle = "rgba(0,0,0,0.12)"; g.fillRect(0, h - 18, w, 18);
}, [1, 1]);
const brickTex = () => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = "#c9c2b8"; g.fillRect(0, 0, w, h);
  for (let y = 0, r = 0; y < h; y += 16, r++) for (let x = (r % 2) * -16; x < w; x += 32) { g.fillStyle = `hsl(${8 + rnd() * 8},${45 + rnd() * 15}%,${38 + rnd() * 10}%)`; g.fillRect(x + 1, y + 1, 30, 14); }
}, [2, 2]);
const tileTex = (a = "#e9e4da", b = "#d9d2c4", n = 8) => canvasTex(256, 256, (g, w, h) => {
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { g.fillStyle = (x + y) % 2 ? a : b; g.fillRect(x * w / n, y * h / n, w / n, h / n); }
  g.strokeStyle = "rgba(0,0,0,0.12)"; for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(i * w / n, 0); g.lineTo(i * w / n, h); g.moveTo(0, i * h / n); g.lineTo(w, i * h / n); g.stroke(); }
}, [20, 20]);
const signTex = (text, bg = "#c0392b", fg = "#ffffff") => canvasTex(512, 128, (g, w, h) => {
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.strokeStyle = "rgba(0,0,0,0.35)"; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8);
  g.fillStyle = fg; g.font = `800 ${text.length > 12 ? 46 : 60}px "DejaVu Sans",sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, w / 2, h / 2 + 4);
});
const box = (w, h, d, mat, o = 0.025) => withOutline(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat), o);

function windowPane(w, h, lit) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: lit ? 0xffd98a : 0x2f3d4c }));
  const f = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.12, h + 0.12), new THREE.MeshBasicMaterial({ color: 0xf0ece4 })); f.position.z = -0.005; m.add(f); return m;
}

function concreteHouse({ w = 4.5, d = 4, h = 2.8, wall, roof, lit = false, brick = false } = {}) {
  const g = new THREE.Group();
  const walls = box(w, h, d, toon("#ffffff", { map: brick ? brickTex() : plasterTex(wall || pick(["#f3e3c3", "#d6eadf", "#f6d6d6", "#dfe6f3", "#f7efc9", "#e8e0f3"])) }));
  walls.position.y = h / 2; g.add(walls);
  const rs = new THREE.Shape(); rs.moveTo(-w / 2 - 0.4, 0); rs.lineTo(0, 1.3); rs.lineTo(w / 2 + 0.4, 0);
  const r = withOutline(new THREE.Mesh(new THREE.ExtrudeGeometry(rs, { depth: d + 0.8, bevelEnabled: false }), toon(roof || pick(["#b5523b", "#8e3b2e", "#6d4c41", "#a0522d", "#5d6d7e"]))), 0.03);
  r.position.set(0, h, -d / 2 - 0.4); g.add(r);
  const dr = box(0.9, 1.9, 0.06, toon(pick(["#6d4c41", "#2e86c1", "#27ae60", "#7f5539"]))); dr.position.set(-w / 4, 0.95, d / 2 + 0.03); g.add(dr);
  const win = windowPane(1.0, 0.8, lit); win.position.set(w / 4, 1.6, d / 2 + 0.02); g.add(win);
  const step = box(1.3, 0.15, 0.5, toon("#9e9e9e")); step.position.set(-w / 4, 0.07, d / 2 + 0.25); g.add(step);
  return g;
}

function shop(name, { w = 4, h = 3.2, d = 3.5, color, lit = false } = {}) {
  const g = new THREE.Group(); const c = color || pick(["#f3e3c3", "#e0e0e0", "#fce4b8", "#d6eadf"]);
  const back = box(w, h, d, toon("#ffffff", { map: plasterTex(c) })); back.position.y = h / 2; g.add(back);
  const open = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.8, 2.1), new THREE.MeshBasicMaterial({ color: lit ? 0xfff1c9 : 0x3d3328 })); open.position.set(0, 1.1, d / 2 + 0.01); g.add(open);
  for (let i = 0; i < 3; i++) { const sh = box(w - 1.0, 0.06, 0.4, toon("#8d6e63"), 0.01); sh.position.set(0, 0.6 + i * 0.6, d / 2 - 0.15); g.add(sh);
    for (let k = 0; k < 6; k++) { const it = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, 0.2), toon(pick(SHIRTS))); it.position.set(-w / 2 + 0.75 + k * (w - 1.5) / 5, 0.8 + i * 0.6, d / 2 - 0.15); g.add(it); } }
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.4, 0.6), new THREE.MeshBasicMaterial({ map: signTex(name, pick(["#c0392b", "#2e86c1", "#27ae60", "#8e44ad", "#d35400"])) }));
  sign.position.set(0, h - 0.5, d / 2 + 0.02); g.add(sign);
  const aw = box(w, 0.08, 1.2, toon(pick(["#e74c3c", "#3498db", "#2ecc71", "#f39c12"])), 0.02); aw.position.set(0, 2.45, d / 2 + 0.6); aw.rotation.x = 0.18; g.add(aw);
  return g;
}

function stall({ color } = {}) {
  const g = new THREE.Group(); const c = color || pick(["#e74c3c", "#3498db", "#27ae60", "#f39c12", "#9b59b6"]);
  const tbl = box(2, 0.1, 1, toon("#a1887f")); tbl.position.y = 0.85; g.add(tbl);
  for (const x of [-0.9, 0.9]) for (const z of [-0.4, 0.4]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.2, 6), toon("#6d4c41")); p.position.set(x, 1.1, z); g.add(p); }
  const roofTex = canvasTex(128, 64, (gg, w, h) => { for (let i = 0; i < 8; i++) { gg.fillStyle = i % 2 ? "#ffffff" : c; gg.fillRect(i * w / 8, 0, w / 8, h); } });
  const rf = withOutline(new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.06, 1.4), toon("#ffffff", { map: roofTex })), 0.02); rf.position.y = 2.2; rf.rotation.x = 0.12; g.add(rf);
  for (let i = 0; i < 9; i++) { const f = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), toon(pick(["#e74c3c", "#f1c40f", "#27ae60", "#e67e22", "#8e44ad"]))); f.position.set(-0.8 + (i % 5) * 0.4, 0.98, -0.2 + Math.floor(i / 5) * 0.35); g.add(f); }
  return g;
}

function car(color, kind = "car") {
  const g = new THREE.Group(); const m = toon(color || pick(["#c0392b", "#2980b9", "#f5f5f5", "#2c3e50", "#7f8c8d", "#f1c40f"]));
  if (kind === "angkot") { const b = box(3.6, 1.6, 1.6, toon("#2ecc71")); b.position.y = 1.15; g.add(b); const w = windowPane(2.6, 0.55, false); w.position.set(0, 1.55, 0.81); g.add(w); }
  else if (kind === "bus") { const b = box(7, 2.4, 2, toon(color || "#2e86c1")); b.position.y = 1.55; g.add(b); for (let i = 0; i < 5; i++) { const w = windowPane(1.0, 0.7, false); w.position.set(-2.8 + i * 1.3, 2.0, 1.01); g.add(w); } }
  else { const b = box(3.4, 0.7, 1.6, m); b.position.y = 0.7; g.add(b); const top = box(1.9, 0.6, 1.4, m); top.position.set(-0.2, 1.3, 0); g.add(top);
    const w = windowPane(1.6, 0.4, false); w.position.set(-0.2, 1.32, 0.71); g.add(w); }
  const len = kind === "bus" ? 2.6 : 1.2;
  for (const x of [-len, len]) for (const z of [-0.8, 0.8]) { const wh = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.2, 14), toon("#222")), 0.02); wh.rotation.x = Math.PI / 2; wh.position.set(x, 0.35, z * (kind === "bus" ? 1.2 : 1)); g.add(wh); }
  return g;
}
function motorbike() {
  const g = new THREE.Group(); const b = box(1.4, 0.35, 0.3, toon(pick(["#c0392b", "#2c3e50", "#2980b9", "#111"]))); b.position.y = 0.6; g.add(b);
  for (const x of [-0.6, 0.6]) { const wh = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.08, 6, 14), toon("#222")), 0.01); wh.position.set(x, 0.32, 0); g.add(wh); }
  const rider = makeCharacter(randomPerson()); rider.root.position.set(-0.1, -0.15, 0); rider.root.rotation.y = Math.PI / 2;
  rider.legs.forEach(l => l.rotation.x = -1.3); rider.arms.forEach(a => a.rotation.x = -1.2); g.add(rider.root);
  if (rnd() < 0.7) { const helm = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.56, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), toon(pick(SHIRTS)))); helm.position.y = 2.1; rider.body.add(helm); }
  return g;
}
function traffic(s, { z = -6, lanes = [-0.8, 0.8], n = 5, span = 40 } = {}) {
  for (let i = 0; i < n; i++) {
    const lane = lanes[i % lanes.length], dir = lane < 0 ? 1 : -1;
    const r = rnd(); const v = r < 0.45 ? motorbike() : car(null, r < 0.6 ? "angkot" : r < 0.68 ? "bus" : "car");
    v.rotation.y = dir > 0 ? 0 : Math.PI; s.add(v);
    const x0 = (rnd() - 0.5) * span, sp = 3 + rnd() * 4;
    updaters.push(t => { let x = x0 + dir * sp * t; x = ((x + span / 2) % span + span) % span - span / 2; v.position.set(x, 0, z + lane); });
  }
}
function road(s, z = -6, width = 5) {
  const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(200, width), toon("#4a4d52")); asphalt.rotation.x = -Math.PI / 2; asphalt.position.set(0, 0.02, z); s.add(asphalt);
  for (let x = -100; x < 100; x += 3) { const dash = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.15), new THREE.MeshBasicMaterial({ color: 0xf5f5f5 })); dash.rotation.x = -Math.PI / 2; dash.position.set(x, 0.03, z); s.add(dash); }
  for (const sgn of [-1, 1]) { const curb = box(200, 0.18, 1.6, toon("#bdbdbd"), 0.0); curb.position.set(0, 0.09, z + sgn * (width / 2 + 0.8)); s.add(curb); }
}
function tree(h = 3.2) {
  const g = new THREE.Group(); const tr = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, h, 8), toon("#6d4c41")), 0.02); tr.position.y = h / 2; g.add(tr);
  for (let i = 0; i < 3; i++) { const c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(1.0 + rnd() * 0.4, 12, 10), toon(pick(["#3f8a3a", "#4caf50", "#2e7d32"]))), 0.03); c.position.set((rnd() - 0.5) * 0.9, h + 0.3 + rnd() * 0.5, (rnd() - 0.5) * 0.9); g.add(c); }
  return g;
}
function lamp() { const g = new THREE.Group(); const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 4.5, 6), toon("#555")); p.position.y = 2.25; g.add(p); const h = box(0.9, 0.12, 0.25, toon("#555"), 0.01); h.position.set(0.4, 4.5, 0); g.add(h); return g; }
function building(w, h, d, color, litFrac = 0) {
  const g = new THREE.Group(); const b = box(w, h, d, toon(color || pick(["#b0bec5", "#cfd8dc", "#d7ccc8", "#90a4ae", "#f5f5f5", "#c5cae9"])), 0.03); b.position.y = h / 2; g.add(b);
  for (let y = 1.6; y < h - 0.8; y += 1.5) for (let x = -w / 2 + 0.9; x < w / 2 - 0.5; x += 1.4) { const wp = windowPane(0.8, 0.9, rnd() < litFrac); wp.position.set(x, y, d / 2 + 0.02); g.add(wp); }
  return g;
}
function clothesline(x, z) {
  const g = new THREE.Group(); for (const s of [-1.5, 1.5]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2, 6), toon("#6d4c41")); p.position.set(s, 1, 0); g.add(p); }
  for (let i = 0; i < 5; i++) { const c = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.6), toon(pick(SHIRTS), { side: THREE.DoubleSide })); c.position.set(-1.1 + i * 0.55, 1.6, 0); g.add(c); }
  g.position.set(x, 0, z); return g;
}

function bush() { const g = new THREE.Group(); for (let i = 0; i < 3; i++) { const b = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.4 + rnd() * 0.3, 10, 8), toon(pick(["#4caf50", "#3f8a3a", "#66bb6a"]))), 0.025); b.position.set((rnd() - 0.5) * 0.8, 0.3, (rnd() - 0.5) * 0.5); g.add(b); } return g; }
function birds() {
  const g = new THREE.Group(); const m = new THREE.LineBasicMaterial({ color: 0x2b2b2b });
  for (let i = 0; i < 5; i++) { const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.35, 0.12, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.35, 0.12, 0)]);
    const b = new THREE.Line(geo, m); b.position.set(-10 + i * 2.5 + rnd(), 9 + rnd() * 3, -20 - rnd() * 6); g.add(b);
    const x0 = b.position.x, ph = rnd() * 6; updaters.push(t => { b.position.x = x0 + t * 1.2; b.scale.y = 1 + Math.sin(t * 8 + ph) * 0.8; }); }
  return g;
}
const plankTex = (base = "#9c6b3c") => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 32) { g.fillStyle = "rgba(60,30,10,0.35)"; g.fillRect(0, y, w, 3); for (let i = 0; i < 8; i++) { g.fillStyle = "rgba(60,30,10,0.12)"; g.fillRect(rnd() * w, y + 6 + rnd() * 20, 30 + rnd() * 60, 2); } }
}, [2, 2]);
function warungStall() {
  const g = new THREE.Group();
  const back = box(5, 3, 3, toon("#ffffff", { map: plankTex() })); back.position.y = 1.5; g.add(back);
  const open = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 1.9), new THREE.MeshBasicMaterial({ color: 0x4a3322 })); open.position.set(0, 1.55, 1.51); g.add(open);
  for (let r = 0; r < 2; r++) { const sh = box(4, 0.06, 0.35, toon("#6d4c41"), 0.01); sh.position.set(0, 1.25 + r * 0.6, 1.35); g.add(sh);
    for (let k = 0; k < 9; k++) { const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.3, 10), toon(pick(["#f5cba7", "#a9dfbf", "#f9e79f", "#d7bde2", "#aed6f1"]))); jar.position.set(-1.8 + k * 0.45, 1.43 + r * 0.6, 1.35); g.add(jar);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.06, 10), toon("#c0392b")); lid.position.set(-1.8 + k * 0.45, 1.61 + r * 0.6, 1.35); g.add(lid); } }
  const counter = box(4.6, 1.0, 0.7, toon("#ffffff", { map: plankTex("#8d5a2b") })); counter.position.set(0, 0.5, 2.0); g.add(counter);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.7), new THREE.MeshBasicMaterial({ map: signTex("WARUNG", "#1565c0") })); sign.position.set(0, 3.25, 1.6); g.add(sign);
  const roof = box(5.6, 0.12, 4, toon("#b5523b")); roof.position.set(0, 3.05, 0.4); roof.rotation.x = 0.12; g.add(roof);
  for (let i = 0; i < 6; i++) { const sachet = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.3), toon(pick(SHIRTS), { side: THREE.DoubleSide })); sachet.position.set(-2.2 + i * 0.12, 2.6 - (i % 2) * 0.32, 2.2); g.add(sachet); }
  const bucket = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.2, 0.35, 12), toon("#2e86c1")), 0.02); bucket.position.set(-2.8, 0.18, 2.3); g.add(bucket);
  return g;
}

// ------------------------------------------------------------------ settings
const SETTINGS = {
  village: (s) => { const h = bambooHouse(); h.position.set(0, 0, -3); s.add(h);
    [[-7, -10], [7, -11], [-1, -14]].forEach(([x, z]) => { const o = bambooHouse(); o.position.set(x, 0, z); s.add(o); }); crowd(s, 4, { x0: -7, x1: 7, z0: -7, z1: -5.5 });
    [[-5.5, -4, 5.5, 0.3], [5.8, -5, 6, -0.25], [-8, -9, 5, 0.2], [9, -10, 6.5, -0.2]].forEach(([x, z, ht, l]) => { const p = palm(ht, l); p.position.set(x, 0, z); s.add(p); });
    const f = fence(14); f.position.set(0, 0, 3.5); s.add(f); const b = bench(); b.position.set(2.2, 0, -0.6); s.add(b); return { house: h }; },
  house_front: (s) => { const h = bambooHouse(); h.position.set(0, 0, -2.2); s.add(h); const p = palm(5, 0.2); p.position.set(-4, 0, -3); s.add(p); return { house: h }; },
  seaside: (s) => { const sea = new THREE.Mesh(new THREE.PlaneGeometry(400, 120), toon("#2f7fb5")); sea.rotation.x = -Math.PI / 2; sea.position.set(0, 0.02, -70); s.add(sea);
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(400, 12), toon("#e3cd94")); sand.rotation.x = -Math.PI / 2; sand.position.set(0, 0.015, -8); s.add(sand);
    [[-6, -4, 5.5, 0.35], [7, -6, 6, -0.3]].forEach(([x, z, ht, l]) => { const p = palm(ht, l); p.position.set(x, 0, z); s.add(p); });
    const bt = boat(); bt.position.set(4, 0, -16); bt.rotation.y = 0.4; s.add(bt); crowd(s, 3, { x0: -7, x1: 7, z0: -7, z1: -4 }); updaters.push(t => { bt.position.y = Math.sin(t * 1.5) * 0.08; bt.rotation.z = Math.sin(t * 1.2) * 0.04; }); return {}; },
  harbor: (s) => { const r = SETTINGS.seaside(s); const dock = withOutline(new THREE.Mesh(new THREE.BoxGeometry(3, 0.3, 14), toon("#8a6a45"))); dock.position.set(0, 0.15, -12); s.add(dock); return r; },
  field: (s) => { crowd(s, 3, { x0: -8, x1: 8, z0: -9, z1: -6, walkers: 0.3 }); const f = fence(20); f.position.set(0, 0, -4); s.add(f); for (let i = 0; i < 5; i++) { const p = palm(5 + rnd() * 2, (rnd() - 0.5) * 0.5); p.position.set(-12 + i * 6, 0, -10 - rnd() * 6); s.add(p); } return {}; },
  room: (s) => { s.add(room()); return { indoor: true }; },
  kamar_anak: (s) => {   // a child's bedroom: bed, desk, toy shelf, rug, starry window (toys come alive at night)
    const wall = toon("#ffffff", { map: canvasTex(256, 256, (g, w, h) => { g.fillStyle = "#bfe3f7"; g.fillRect(0, 0, w, h); g.fillStyle = "#fff59d"; for (let i = 0; i < 12; i++) { g.beginPath(); g.arc((i * 73) % w, (i * 41) % h, 6, 0, 7); g.fill(); } }) });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(12, 9), wall); back.position.set(0, 4.5, -3); s.add(back);
    for (const sd of [-1, 1]) { const side = new THREE.Mesh(new THREE.PlaneGeometry(7, 9), wall); side.position.set(6 * sd, 4.5, 0.5); side.rotation.y = -sd * Math.PI / 2; s.add(side); }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 8), toon("#c8a27a")); floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0.01, 0.5); s.add(floor);
    const rug = new THREE.Mesh(new THREE.CircleGeometry(1.8, 32), toon("#f48fb1")); rug.rotation.x = -Math.PI / 2; rug.position.set(0, 0.02, 0.4); s.add(rug);
    const bed = new THREE.Group(); const fr = box(2.4, 0.5, 1.4, toon("#8d6e63")); fr.position.y = 0.35; bed.add(fr); const mat = box(2.3, 0.25, 1.3, toon("#fafafa"), 0.01); mat.position.y = 0.72; bed.add(mat);
    const blanket = box(1.5, 0.1, 1.35, toon("#5c6bc0"), 0.01); blanket.position.set(0.4, 0.88, 0); bed.add(blanket); const pil = box(0.6, 0.18, 0.9, toon("#fff9c4"), 0.01); pil.position.set(-0.8, 0.92, 0); bed.add(pil);
    const hb = box(0.12, 1.2, 1.4, toon("#8d6e63")); hb.position.set(-1.2, 0.8, 0); bed.add(hb); bed.position.set(-3.6, 0, -2); s.add(bed);
    const desk = box(1.6, 0.08, 0.8, toon("#a1887f")); desk.position.set(3.4, 0.9, -2.4); s.add(desk); for (const x of [2.7, 4.1]) { const l = box(0.08, 0.9, 0.7, toon("#8d6e63"), 0.005); l.position.set(x, 0.45, -2.4); s.add(l); }
    const lampD = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.3, 14, 1, true), toon("#ffd54f", { emissive: "#ffb300", emissiveIntensity: 0.5, side: THREE.DoubleSide })), 0.01); lampD.position.set(3.9, 1.35, -2.5); s.add(lampD);
    const shelf = box(1.8, 0.08, 0.4, toon("#8d6e63"), 0.005); shelf.position.set(0, 1.9, -2.85); s.add(shelf);
    for (let i = 0; i < 5; i++) { const toy = i % 2 ? box(0.25, 0.25, 0.25, toon(pick(["#e53935", "#43a047", "#1e88e5", "#fdd835"])), 0.005) : withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), toon(pick(["#ff7043", "#ab47bc", "#26c6da"]))), 0.005); toy.position.set(-0.7 + i * 0.35, 2.08, -2.8); s.add(toy); }
    const win = windowPane(1.4, 1.1, false); win.material.color.set(0x1a2350); win.position.set(1.2, 2.8, -2.98); s.add(win);
    const pl = new THREE.PointLight(0xffd59a, 5, 10); pl.position.set(3.9, 2, -1.5); s.add(pl);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(12, 8), toon("#fafafa", { side: THREE.DoubleSide })); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, 9, 0.5); s.add(ceil);
    return { indoor: true }; },
  kelas: (s) => {   // classroom: blackboard, teacher's desk, clock, windows, pupils seated at desks on both sides
    const wall = toon("#ffffff", { map: canvasTex(256, 256, (g, w, h) => { g.fillStyle = "#fff3d6"; g.fillRect(0, 0, w, h); g.fillStyle = "#8fc1a9"; g.fillRect(0, h * 0.8, w, h * 0.2); }) });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(14, 9), wall); back.position.set(0, 4.5, -3); s.add(back);
    for (const sd of [-1, 1]) { const side = new THREE.Mesh(new THREE.PlaneGeometry(26, 9), wall); side.position.set(7 * sd, 4.5, 10); side.rotation.y = -sd * Math.PI / 2; s.add(side);
      for (const z of [-1.2, 1.8]) { const win = windowPane(1.4, 1.2, false); win.position.set(6.97 * sd, 2.6, z); win.rotation.y = -sd * Math.PI / 2; s.add(win); } }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 26), toon("#ffffff", { map: tileTex("#eeeeee", "#d7ccc8", 8) })); floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0.01, 10); s.add(floor);
    const frame = box(4.6, 1.9, 0.06, toon("#8d6e63"), 0.01); frame.position.set(-0.6, 2.45, -2.97); s.add(frame);
    const board = new THREE.Mesh(new THREE.PlaneGeometry(4.3, 1.6), toon("#ffffff", { map: canvasTex(512, 192, (g, w, h) => {
      g.fillStyle = "#2f5e46"; g.fillRect(0, 0, w, h); g.strokeStyle = "rgba(255,255,255,0.85)"; g.fillStyle = "rgba(255,255,255,0.9)"; g.lineWidth = 3;
      g.font = "bold 34px sans-serif"; g.fillText("KUIS HARI INI", 24, 48); g.font = "28px sans-serif"; g.fillText("1 + 1 = 2", 24, 100); g.fillText("A  B  C", 24, 150);
      g.beginPath(); g.arc(380, 110, 46, 0, 7); g.stroke(); g.beginPath(); g.moveTo(300, 60); g.lineTo(470, 160); g.stroke(); }) }));
    board.position.set(-0.6, 2.45, -2.93); s.add(board);
    const tray = box(4.3, 0.05, 0.12, toon("#8d6e63"), 0.005); tray.position.set(-0.6, 1.5, -2.9); s.add(tray);
    const td = box(1.7, 0.08, 0.8, toon("#a1887f")); td.position.set(2.5, 0.9, -2.2); s.add(td);
    const tfront = box(1.7, 0.8, 0.06, toon("#8d6e63"), 0.005); tfront.position.set(2.5, 0.46, -1.82); s.add(tfront);
    const bk = box(0.4, 0.08, 0.3, toon("#1e88e5"), 0.005); bk.position.set(2.1, 0.98, -2.2); s.add(bk);
    const clock = new THREE.Mesh(new THREE.CircleGeometry(0.35, 28), toon("#ffffff", { map: canvasTex(64, 64, (g, w, h) => { g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.strokeStyle = "#333"; g.lineWidth = 4; g.beginPath(); g.arc(32, 32, 28, 0, 7); g.stroke(); g.beginPath(); g.moveTo(32, 32); g.lineTo(32, 12); g.moveTo(32, 32); g.lineTo(46, 36); g.stroke(); }) }));
    clock.position.set(3.4, 3.9, -2.97); s.add(clock);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.6), new THREE.MeshBasicMaterial({ map: canvasTex(4, 4, (g, w, h) => { g.fillStyle = "#e53935"; g.fillRect(0, 0, w, h / 2); g.fillStyle = "#fff"; g.fillRect(0, h / 2, w, h / 2); }) }));
    flag.position.set(-4.6, 3.6, -2.97); s.add(flag);
    [[-3.2, -1.4, 1], [-3.6, 0.6, 1], [-3.9, 2.6, 1], [3.4, -0.2, -1], [3.7, 1.8, -1]].forEach(([x, z, sd]) => {
      const desk = box(0.6, 0.06, 1.0, toon("#c8a165"), 0.01); desk.position.set(x + sd * 0.55, 0.72, z); s.add(desk);
      for (const dz of [-0.42, 0.42]) { const l = box(0.06, 0.72, 0.06, toon("#6d4c41"), 0.003); l.position.set(x + sd * 0.55, 0.36, z + dz); s.add(l); }
      const kid = makeCharacter({ ...randomPerson(), age: "child", shirt: "#ffffff", pants: "#b71c1c", hat: undefined, hair: rnd() < 0.5 ? "short" : "long", sarong: undefined });
      kid.root.position.set(x, 0, z); kid.root.rotation.y = sd * Math.PI / 2 * 0.8;
      kid.extra = { walk: false, act: "sit", phase: rnd() * 10, face: 0 }; kid.setFace(pick(["happy", "neutral", "laugh"]), false); s.add(kid.root); extrasList.push(kid); });
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(14, 26), toon("#fafafa", { side: THREE.DoubleSide })); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, 9, 10); s.add(ceil);
    return { indoor: true, bright: true }; },
  dapur: (s) => {   // home kitchen: counter, stove, sink, fridge, washing machine
    const tiles = toon("#ffffff", { map: tileTex("#f5f5f5", "#e0f2f1", 12) });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(12, 9), tiles); back.position.set(0, 4.5, -3); s.add(back);
    for (const sd of [-1, 1]) { const side = new THREE.Mesh(new THREE.PlaneGeometry(7, 9), tiles); side.position.set(6 * sd, 4.5, 0.5); side.rotation.y = -sd * Math.PI / 2; s.add(side); }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 8), toon("#ffffff", { map: tileTex("#d7ccc8", "#bcaaa4", 6) })); floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0.01, 0.5); s.add(floor);
    const counter = box(5, 0.95, 0.9, toon("#8d6e63")); counter.position.set(-1, 0.48, -2.5); s.add(counter); const top = box(5.05, 0.08, 0.95, toon("#eceff1"), 0.005); top.position.set(-1, 0.98, -2.5); s.add(top);
    for (let i = 0; i < 4; i++) { const k = box(0.08, 0.08, 0.02, toon("#cfd8dc"), 0); k.position.set(-3 + i * 1.3, 0.75, -2.04); s.add(k); }
    for (const x of [-2.6, -2.0]) for (const z of [-2.65, -2.35]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.03, 16), toon("#263238")); b.position.set(x, 1.03, z); s.add(b); }
    const pan = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.15, 18), toon("#455a64")), 0.01); pan.position.set(-2.6, 1.12, -2.35); s.add(pan);
    const sink = box(0.8, 0.05, 0.5, toon("#b0bec5"), 0.005); sink.position.set(0.2, 1.01, -2.5); s.add(sink); const tap = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.025, 6, 12, Math.PI), toon("#90a4ae")); tap.position.set(0.2, 1.15, -2.8); s.add(tap);
    const fridge = box(1.0, 2.3, 0.8, toon("#eceff1")); fridge.position.set(2.4, 1.15, -2.5); s.add(fridge); const line = box(1.0, 0.03, 0.02, toon("#90a4ae"), 0); line.position.set(2.4, 1.5, -2.09); s.add(line);
    for (const y of [1.9, 1.1]) { const h = box(0.05, 0.35, 0.05, toon("#90a4ae"), 0); h.position.set(2.0, y, -2.07); s.add(h); }
    const wm = box(0.9, 1.0, 0.8, toon("#fafafa")); wm.position.set(3.8, 0.5, -2.5); s.add(wm); const door = new THREE.Mesh(new THREE.CircleGeometry(0.3, 24), toon("#90caf9", { emissive: "#1e88e5", emissiveIntensity: 0.2 })); door.position.set(3.8, 0.45, -2.09); s.add(door);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.04, 6, 24), toon("#b0bec5")); ring.position.set(3.8, 0.45, -2.08); s.add(ring);
    const cab = box(3.5, 0.9, 0.5, toon("#a1887f")); cab.position.set(-1.6, 2.6, -2.7); s.add(cab);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(12, 8), toon("#fafafa", { side: THREE.DoubleSide })); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, 9, 0.5); s.add(ceil);
    return { indoor: true, bright: true }; },
  warung: (s) => { const w = warungStall(); w.position.set(0, 0, -3.2); s.add(w);
    const bh = bench(); bh.position.set(-1.6, 0, -0.4); s.add(bh);
    [[-6, -5], [6.5, -6]].forEach(([x, z]) => { const t = tree(); t.position.set(x, 0, z); s.add(t); });
    const h = bambooHouse(); h.position.set(8, 0, -10); s.add(h); crowd(s, 4, { x0: -7, x1: 7, z0: -9, z1: -6 }); return {}; },
  dense_village: (s) => {
    [[-5, -3], [0, -3.5], [5, -3], [-7.5, -9], [-2.5, -9.5], [2.5, -9], [7.5, -9.5], [-5, -15], [0, -15.5], [5, -15]].forEach(([x, z], i) => { const h = concreteHouse({ w: 4.2, lit: i % 3 === 0, brick: i % 4 === 1 }); h.position.set(x, 0, z); s.add(h); });
    s.add(clothesline(-2.5, -0.6)); [[-8, -1], [8.5, -1.5]].forEach(([x, z]) => { const t = tree(); t.position.set(x, 0, z); s.add(t); });
    const m = motorbike(); m.position.set(3.2, 0, -0.6); s.add(m);
    crowd(s, 7, { x0: -7, x1: 7, z0: -6.5, z1: -0.8, walkers: 0.5 }); return {}; },
  road: (s) => {
    road(s, -5.5, 5); traffic(s, { z: -5.5, n: 7 });
    ["WARUNG MAKAN", "TOKO BAROKAH", "APOTEK", "BENGKEL", "FOTOKOPI", "KONTER HP"].forEach((n, i) => { const b = shop(n, { w: 4 }); b.position.set(-10 + i * 4.2, 0, -11.5); s.add(b); });
    [-6, 0, 6].forEach(x => { const l = lamp(); l.position.set(x, 0, -2.4); s.add(l); });
    for (let i = 0; i < 3; i++) { const b = building(6, 8 + rnd() * 6, 4); b.position.set(-12 + i * 12, 0, -20); s.add(b); }
    crowd(s, 5, { x0: -8, x1: 8, z0: -2.6, z1: -1.6, walkers: 0.8 }); crowd(s, 4, { x0: -9, x1: 9, z0: -9.4, z1: -9, walkers: 0.6 }); return {}; },
  market: (s) => {
    for (let r = 0; r < 2; r++) for (let i = 0; i < 4; i++) { const st = stall(); st.position.set(-6 + i * 4, 0, -3 - r * 5); s.add(st); }
    ["PASAR RAKYAT"].forEach(n => { const b = shop(n, { w: 9, h: 4 }); b.position.set(0, 0, -15); s.add(b); });
    crowd(s, 12, { x0: -8, x1: 8, z0: -9, z1: -0.8, walkers: 0.55 }); return {}; },
  mall: (s) => {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), toon("#ffffff", { map: tileTex("#f4f1ea", "#e7e1d6", 8) })); floor.rotation.x = -Math.PI / 2; floor.position.y = 0.01; s.add(floor);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(60, 12), toon("#f5f5f5")); back.position.set(0, 6, -12); s.add(back);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), toon("#fafafa", { side: THREE.DoubleSide })); ceil.rotation.x = Math.PI / 2; ceil.position.y = 9; s.add(ceil);
    ["FASHION", "SEPATU", "KOPI", "BOOKSTORE", "GADGET", "BAKERY"].forEach((n, i) => { const b = shop(n, { w: 4.4, h: 3.4, lit: true, color: "#ffffff" }); b.position.set(-11 + i * 4.5, 0, -10); s.add(b);
      const b2 = shop(["BUSANA", "MAINAN", "SALON", "OPTIK", "JAM", "TAS"][i], { w: 4.4, h: 3.4, lit: true, color: "#ffffff" }); b2.position.set(-11 + i * 4.5, 4.4, -10); s.add(b2); });
    const rail = box(30, 0.9, 0.1, toon("#90caf9", { transparent: true, opacity: 0.5 }), 0); rail.position.set(0, 4.85, -7.9); s.add(rail);
    const slab = box(30, 0.3, 2.2, toon("#e0e0e0"), 0.01); slab.position.set(0, 4.25, -9); s.add(slab);
    for (const x of [-7, 7]) { const pl = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 9, 16), toon("#eeeeee")), 0.02); pl.position.set(x, 4.5, -5); s.add(pl); }
    for (const x of [-4, 4]) { const pot = box(0.8, 0.7, 0.8, toon("#8d6e63")); pot.position.set(x, 0.35, -3); s.add(pot); const t = tree(1.2); t.scale.setScalar(0.6); t.position.set(x, 0.6, -3); s.add(t); }
    crowd(s, 12, { x0: -9, x1: 9, z0: -7.5, z1: -1, walkers: 0.7 }); return { indoor: true, bright: true }; },
  school: (s) => {
    const b = building(18, 4, 4, "#f5f5f5"); b.position.set(0, 0, -9); s.add(b);
    const rf = box(19, 0.3, 5, toon("#c0392b")); rf.position.set(0, 4.15, -9); s.add(rf);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.8), new THREE.MeshBasicMaterial({ map: signTex("SD NEGERI 1", "#1565c0") })); sign.position.set(0, 3.5, -6.95); s.add(sign);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 6, 6), toon("#ddd")); pole.position.set(-6, 3, -3); s.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.8), new THREE.MeshBasicMaterial({ map: canvasTex(4, 4, (g, w, h) => { g.fillStyle = "#e53935"; g.fillRect(0, 0, w, h / 2); g.fillStyle = "#fff"; g.fillRect(0, h / 2, w, h / 2); }), side: THREE.DoubleSide }));
    flag.position.set(-5.4, 5.5, -3); s.add(flag); updaters.push(t => { flag.rotation.y = Math.sin(t * 3) * 0.2; });
    [[-9, -4], [9, -4]].forEach(([x, z]) => { const t = tree(); t.position.set(x, 0, z); s.add(t); });
    for (let i = 0; i < 10; i++) { const a = makeCharacter({ ...randomPerson(), age: "child", shirt: "#ffffff", pants: "#b71c1c", hat: undefined, hair: "short" });
      a.root.position.set(-7 + rnd() * 14, 0, -6 + rnd() * 4.5); a.extra = { walk: rnd() < 0.5, dir: rnd() < 0.5 ? 1 : -1, speed: 0.8 + rnd(), x0: -8, x1: 8, phase: rnd() * 10, face: (rnd() - 0.5) * 90 };
      a.root.rotation.y = a.extra.walk ? a.extra.dir * Math.PI / 2 : a.extra.face * Math.PI / 180; a.setFace(pick(["happy", "laugh", "neutral"]), false); s.add(a.root); extrasList.push(a); }
    return {}; },
  office: (s) => {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 30), toon("#ffffff", { map: tileTex("#cfd8dc", "#c5ced3", 6) })); floor.rotation.x = -Math.PI / 2; floor.position.y = 0.01; s.add(floor);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(40, 6), toon("#eceff1")); back.position.set(0, 3, -8); s.add(back);
    for (let i = 0; i < 5; i++) { const w = windowPane(3, 2.2, false); w.material.color.set(0x9fd3f5); w.position.set(-10 + i * 5, 2.6, -7.98); s.add(w);
      const bb = building(2.2, 2 + rnd() * 1.5, 0.1, "#78909c"); bb.scale.setScalar(0.5); bb.position.set(-10 + i * 5, 1.6, -7.97); s.add(bb); }
    for (let r = 0; r < 2; r++) for (let i = 0; i < 4; i++) { const dsk = box(1.8, 0.08, 0.9, toon("#8d6e63")); dsk.position.set(-6 + i * 4, 0.78, -2.5 - r * 3); s.add(dsk);
      const leg = box(1.7, 0.7, 0.05, toon("#6d4c41"), 0.01); leg.position.set(-6 + i * 4, 0.4, -2.9 - r * 3); s.add(leg);
      const mon = box(0.7, 0.45, 0.06, toon("#263238")); mon.position.set(-6 + i * 4, 1.1, -2.75 - r * 3); s.add(mon); }
    crowd(s, 7, { x0: -8, x1: 8, z0: -6.5, z1: -1.2, walkers: 0.4 }); return { indoor: true, bright: true }; },
  city: (s) => {
    road(s, -4.5, 6); traffic(s, { z: -4.5, lanes: [-1.5, -0.5, 0.5, 1.5], n: 10 });
    for (let i = 0; i < 6; i++) { const b = building(5 + rnd() * 2, 10 + rnd() * 14, 5, null, 0.15); b.position.set(-15 + i * 6.2, 0, -14); s.add(b); }
    [-8, -2, 4, 10].forEach(x => { const l = lamp(); l.position.set(x, 0, -1.2); s.add(l); const t = tree(2.5); t.position.set(x + 3, 0, -8.5); s.add(t); });
    crowd(s, 6, { x0: -8, x1: 8, z0: -1.4, z1: -0.6, walkers: 0.8 }); return {}; },
  harbor_busy: (s) => {
    const r = SETTINGS.harbor(s);
    for (let i = 0; i < 4; i++) { const b = boat(); b.position.set(-12 + i * 7, 0, -20 - rnd() * 6); b.rotation.y = rnd(); s.add(b); }
    for (let i = 0; i < 6; i++) { const c = box(0.8, 0.6, 0.6, toon(pick(["#1565c0", "#e65100", "#2e7d32"]))); c.position.set(-6 + i * 1.1, 0.3, -5 - (i % 2)); s.add(c); }
    crowd(s, 9, { x0: -8, x1: 8, z0: -8, z1: -1, walkers: 0.5 }); return r; },

  hutan: (s) => {   // forest: tall trees all around, bushes, flowers, fallen log (fables)
    for (let i = 0; i < 26; i++) { const t = tree(3 + rnd() * 3); const x = -16 + rnd() * 32, z = -3 - rnd() * 22; if (Math.abs(x) < 2.5 && z > -6) continue; t.position.set(x, 0, z); t.scale.setScalar(1 + rnd() * 0.6); s.add(t); }
    for (const x of [-5, 5.5]) { const t = tree(5); t.position.set(x, 0, -1.5); t.scale.setScalar(1.4); s.add(t); }
    for (let i = 0; i < 18; i++) { const f = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), toon(pick(["#f06292", "#fff176", "#ba68c8", "#ffffff"]))); f.position.set(-7 + rnd() * 14, 0.15, -1 - rnd() * 6); if (Math.abs(f.position.x) > 1.2) s.add(f); }
    const log = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 2.4, 12), toon("#6d4c41"))); log.rotation.z = Math.PI / 2; log.position.set(3, 0.3, -2.5); s.add(log);
    for (let i = 0; i < 4; i++) { const r = withOutline(new THREE.Mesh(new THREE.DodecahedronGeometry(0.3 + rnd() * 0.3), toon("#9e9e9e")), 0.02); r.position.set(-4 + rnd() * 8, 0.2, -3 - rnd() * 4); if (Math.abs(r.position.x) > 1.5) s.add(r); }
    return {}; },
  sungai: (s) => {   // riverside: a river across the back with stones and trees on both banks
    const river = new THREE.Mesh(new THREE.PlaneGeometry(200, 6), toon("#3d8fc4")); river.rotation.x = -Math.PI / 2; river.position.set(0, 0.03, -5.5); s.add(river);
    for (let x = -30; x < 30; x += 1.4) { const w = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.06), new THREE.MeshBasicMaterial({ color: 0xbfe6ff })); w.rotation.x = -Math.PI / 2; w.position.set(x, 0.04, -5.5 + Math.sin(x) * 2); s.add(w); updaters.push(t => { w.position.x = x + (t * 0.8) % 1.4; }); }
    for (let i = 0; i < 10; i++) { const r = withOutline(new THREE.Mesh(new THREE.DodecahedronGeometry(0.25 + rnd() * 0.35), toon("#8d8d8d")), 0.02); r.position.set(-10 + i * 2.2, 0.15, i % 2 ? -2.4 : -8.6); s.add(r); }
    for (let i = 0; i < 12; i++) { const t = tree(3 + rnd() * 2); t.position.set(-18 + i * 3.3, 0, -10 - rnd() * 8); s.add(t); }
    for (const x of [-6, 6]) { const t = tree(4); t.position.set(x, 0, -1.2); s.add(t); }
    return {}; },
  candi: (s) => {   // ancient stone temple with stepped terraces and stupas (old kingdoms, history)
    const stone = toon("#8f8a7e"), dark = toon("#76705f"), g = new THREE.Group();
    for (let i = 0; i < 5; i++) { const w = 16 - i * 3; const b = box(w, 1.1, w, i % 2 ? dark : stone, 0.03); b.position.y = 0.55 + i * 1.1; g.add(b); }
    for (let i = 0; i < 4; i++) for (let k = 0; k < 6; k++) { const st = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), stone), 0.02); const a = k / 6 * Math.PI * 2; st.position.set(Math.cos(a) * (6 - i * 1.4), 1.1 + i * 1.1, Math.sin(a) * (6 - i * 1.4)); g.add(st); }
    const top = withOutline(new THREE.Mesh(new THREE.SphereGeometry(1.4, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), stone)); top.position.y = 5.5; g.add(top); const sp = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.4, 1.8, 10), stone)); sp.position.y = 7.4; g.add(sp);
    const stair = box(2.4, 5.5, 3, dark, 0.02); stair.position.set(0, 2.2, 7.8); stair.rotation.x = -0.75; g.add(stair);
    g.position.set(0, 0, -18); s.add(g);
    for (let i = 0; i < 6; i++) { const p = palm(5 + rnd() * 2, (rnd() - 0.5) * 0.4); p.position.set(i < 3 ? -12 + i * 2.5 : 7 + (i - 3) * 2.5, 0, -8 - rnd() * 6); s.add(p); }
    crowd(s, 4, { x0: -8, x1: 8, z0: -8, z1: -4, walkers: 0.5 }); return {}; },
  piramida: (s) => {   // desert with pyramids and a few palms (ancient Egypt, geography)
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), toon("#e8c98a")); sand.rotation.x = -Math.PI / 2; sand.position.y = 0.015; s.add(sand);
    [[-10, -40, 22], [14, -55, 28], [32, -35, 14]].forEach(([x, z, h]) => { const p = withOutline(new THREE.Mesh(new THREE.ConeGeometry(h * 0.8, h, 4), toon("#d4a95f")), 0.05); p.position.set(x, h / 2, z); p.rotation.y = Math.PI / 4; s.add(p); });
    for (let i = 0; i < 5; i++) { const d = new THREE.Mesh(new THREE.SphereGeometry(4 + rnd() * 4, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), toon("#e2bf7d")); d.scale.y = 0.25; d.position.set(-25 + i * 12, 0, -15 - rnd() * 6); s.add(d); }
    for (const x of [-6, 7]) { const p = palm(5, 0.3); p.position.set(x, 0, -4); s.add(p); }
    return {}; },
  istana: (s) => {   // royal palace hall: pillars, red carpet, throne, gold (kings and queens, folk tales)
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), toon("#ffffff", { map: tileTex("#efe6d2", "#e0d3b8", 10) })); floor.rotation.x = -Math.PI / 2; floor.position.y = 0.01; s.add(floor);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(40, 12), toon("#8e2c2c")); back.position.set(0, 6, -10); s.add(back);
    const carpet = new THREE.Mesh(new THREE.PlaneGeometry(3, 30), toon("#c62828")); carpet.rotation.x = -Math.PI / 2; carpet.position.set(0, 0.02, -2); s.add(carpet);
    for (const x of [-6, -3.5, 3.5, 6]) { const c = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.45, 8, 18), toon("#f5ecd7")), 0.02); c.position.set(x, 4, -5 + Math.abs(x) * 0.2); s.add(c);
      const cap = box(1.2, 0.3, 1.2, toon("#d4af37"), 0.01); cap.position.set(x, 8, c.position.z); s.add(cap); }
    const throne = new THREE.Group(); const seat = box(1.6, 0.6, 1.2, toon("#d4af37")); seat.position.y = 0.9; throne.add(seat); const bk = box(1.6, 2.4, 0.3, toon("#d4af37")); bk.position.set(0, 2.0, -0.5); throne.add(bk);
    const cush = box(1.3, 0.15, 1.0, toon("#b71c1c"), 0.01); cush.position.y = 1.27; throne.add(cush); const step = box(3, 0.4, 2.4, toon("#c9b27c")); step.position.y = 0.2; throne.add(step);
    throne.position.set(0, 0, -8); s.add(throne);
    for (const x of [-9, 9]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 5), toon("#d4af37")); b.position.set(x, 5, -9.9); s.add(b); }
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), toon("#6d1f1f", { side: THREE.DoubleSide })); ceil.rotation.x = Math.PI / 2; ceil.position.y = 10; s.add(ceil);
    crowd(s, 4, { x0: -7, x1: 7, z0: -7, z1: -4, walkers: 0.2 }); return { indoor: true, bright: true }; },
  under_window: (s) => { const h = bambooHouse(); h.position.set(0, 0, -2.6); s.add(h); const f = fence(10); f.position.set(0, 0, -6.5); return { house: h, windowLight: true }; },
};

// ------------------------------------------------------------------ build a shot
window.setupShot = (sh, cast) => {
  shot = sh; updaters = []; actors = {}; extrasList.length = 0; sceneObjs = {};
  OBJDEFS = (cast && cast.__objects) || {};
  scene = new THREE.Scene();
  if (sh.setting === "space") return setupSpace(sh, cast);
  if (sh.setting === "bawah_laut") return setupSea(sh, cast);
  if (sh.setting === "khusus" && (cast?.__latar || {})[sh.latar]) return setupCustom(sh, cast, cast.__latar[sh.latar]);
  const time = SKY[sh.time] ? sh.time : "day"; const T = SKY[time];
  const rainy = sh.weather === "rain";
  scene.add(skyDome(rainy && time === "day" ? { ...T, top: "#7d8796", bottom: "#c8ced6" } : T));
  scene.fog = new THREE.Fog(rainy ? "#8a94a6" : T.fog, 25, 120);
  if (time === "night") scene.add(stars());
  scene.add(new THREE.AmbientLight(0xffffff, T.amb * 0.55 * (rainy ? 0.8 : 1)));
  scene.add(new THREE.HemisphereLight(time === "night" ? 0x8090c0 : 0xdfefff, time === "night" ? 0x30281f : 0x8a7050, T.amb * 0.7));
  const sun = new THREE.DirectionalLight(time === "dusk" ? 0xffc28a : 0xffffff, T.sun * (rainy ? 0.6 : 1)); sun.position.set(6, 12, 8); scene.add(sun);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0008; sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 }); sun.shadow.radius = 3;
  const paved = ["road", "city", "mall", "office", "school", "istana"].includes(sh.setting);
  const grassy = ["village", "field", "house_front", "under_window", "warung", "hutan", "sungai", "candi"].includes(sh.setting) && !rainy;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), toon("#ffffff", { map: paved ? tileTex(time === "night" ? "#5f6266" : "#c9c6bf", time === "night" ? "#56595d" : "#bcb8b0", 8) : dirtTex(grassy ? (time === "night" ? "#2f4a2c" : "#7fae4e") : T.ground) }));
  if (grassy) { for (let i = 0; i < 14; i++) { const b = bush(); b.position.set(-12 + rnd() * 24, 0, -2 - rnd() * 14); if (Math.abs(b.position.x) > 2.2 || b.position.z < -6) scene.add(b); }
    const path = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 40), toon("#ffffff", { map: dirtTex(T.ground) })); path.rotation.x = -Math.PI / 2; path.position.set(0, 0.012, -6); scene.add(path); }
  if (!["mall", "office", "room", "istana"].includes(sh.setting) && time !== "night" && !rainy) scene.add(birds());
  if (paved) ground.material.map.repeat.set(60, 60); ground.rotation.x = -Math.PI / 2; scene.add(ground);
  scene.add(hills(time === "night" ? "#2c4a3a" : "#5f9a55"));
  const setting = (SETTINGS[sh.setting] || SETTINGS.village)(scene) || {};
  if (setting.house && (time === "night" || sh.setting === "under_window")) {
    setting.house.userData.window.material = new THREE.MeshBasicMaterial({ color: 0xffd98a });
    const pl = new THREE.PointLight(0xffc870, 6, 9); pl.position.set(1.3, 1.6, -0.2 + (setting.house.position.z + 2)); scene.add(pl);
  }
  if (!setting.indoor && time !== "night") for (let i = 0; i < 3; i++) { const c = cloud(); c.position.set(-14 + i * 14, 11 + rnd() * 3, -25); scene.add(c); updaters.push(t => { c.position.x = -14 + i * 14 + t * 0.3; }); }
  if (rainy) scene.add(rain());
  placeObjects(sh);

  (sh.characters || []).forEach((c, i) => {
    const def = cast[c.id] || {}; const a = makeCharacter(def);
    a.root.position.set(c.x ?? (i - ((sh.characters.length - 1) / 2)) * 1.6, 0, c.z ?? 0.8);
    a.root.rotation.y = (c.facing ?? 0) * Math.PI / 180;
    a.spec = c; scene.add(a.root); actors[c.id] = a;
    const blob = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2; blob.position.y = 0.02; a.root.add(blob);
  });

  // two people with no facing given: turn them toward each other a bit
  const acts = Object.values(actors);
  if (acts.length >= 2) { const sorted = [...acts].sort((p, q) => p.root.position.x - q.root.position.x);
    sorted[0].autoFacing = 28; sorted[sorted.length - 1].autoFacing = -28; }
  // keep people apart: at least 1.5 m between standing characters, centred
  const still = Object.values(actors).filter(a => (a.spec.action || "stand") !== "walk").sort((p, q) => p.root.position.x - q.root.position.x);
  for (let i = 1; i < still.length; i++) {
    const prev = still[i - 1].root.position, cur = still[i].root.position;
    if (cur.x - prev.x < 1.5 && Math.abs(cur.z - prev.z) < 1.2) cur.x = prev.x + 1.5;
  }
  if (still.length > 1) { const mid = (still[0].root.position.x + still[still.length - 1].root.position.x) / 2;
    if (Math.abs(mid) > 1.5) still.forEach(a => a.root.position.x -= mid - Math.sign(mid) * 1.5); }
  scene.traverse(o => { if ((o.isLine || o.isPoints) && o.material) o.material.depthWrite = false;   // rain/birds/stars: no ink outlines
    if (o.isMesh && o.material && !o.material.isMeshBasicMaterial) {
    o.receiveShadow = true; o.castShadow = o !== ground && !(o.geometry?.type || "").startsWith("Plane"); } });
  const aspect = W / H;
  camera = new THREE.PerspectiveCamera(sh.camera?.fov || 50, aspect, 0.1, 500);
};

function placeObjects(sh) {
  (sh.objects || []).forEach((o, i) => {
    const d = OBJDEFS[o.id]; if (!d) return;
    const m = buildObject(o.id); const big = ["besar", "raksasa"].includes(d.skala);
    const veh = VEHICLES[d.model], ridden = (sh.characters || []).some(c => c.naik === o.id);
    const huge = ["bus", "truk", "pemadam", "kereta", "kapal", "pesawat", "roket", "helikopter"].includes(d.model);
    const sky = d.posisi === "langit" && sh.setting !== "space";   // moon, sun, planet, plane: up in the sky, far away
    const room = sh.setting === "kelas";   // classroom: pupils sit at x 3-4, keep small objects in the open space up front
    let x = o.x ?? (veh ? (ridden ? -0.5 : i % 2 ? 4 : -4) : big ? (i % 2 ? 5 : -5) : (i % 2 ? (room ? 1.6 : 2.4) : (room ? -1.6 : -2.4)));
    let z = o.z ?? (veh ? (ridden ? -0.3 : huge ? -9 : -3.5) : d.skala === "raksasa" ? -45 : big ? -6 : room ? -0.6 : 0.2);
    let y = o.y ?? (d.gerak === "melayang" ? 1.2 : 0);
    if (sky && o.z == null) { z = veh ? -22 : -60; y = veh ? 10 : 22; x = o.x ?? (i % 2 ? 9 : -9); if (!veh) m.scale.setScalar(d.skala === "raksasa" ? 0.4 : 3); }
    if (d.skala === "kecil" && !veh && !sky && o.y == null) {   // a small thing set down: on a little wooden table, not half in the ground
      const tb = new THREE.Group(), wood = toon("#8b5a2b");
      const top = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.07, 0.6), wood), 0.015); top.position.y = 0.82; tb.add(top);
      for (const [lx, lz] of [[-0.38, -0.24], [0.38, -0.24], [-0.38, 0.24], [0.38, 0.24]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.8, 0.06), wood); leg.position.set(lx, 0.4, lz); tb.add(leg); }
      tb.position.set(x, 0, z); tb.traverse(q => { if (q.isMesh) { q.castShadow = true; q.receiveShadow = true; } }); scene.add(tb);
      y += 0.86 + (OBJ_SIZE.kecil * 0.5);
    }
    m.position.set(x, y, z); m.rotation.y = (o.ry || 0) * Math.PI / 180;
    m.userData.baseY = m.position.y; m.userData.baseX = x; m.userData.baseZ = z;
    m.traverse(q => { if (q.isMesh) { q.castShadow = true; q.receiveShadow = true; } });
    scene.add(m); sceneObjs[o.id] = m; updaters.push(t => animateObj(m, t));
  });
}

function setupCustom(sh, cast, L) {   // a place the story describes itself: sky, ground, walls, and its own scenery objects scattered
  const hex = (v, d) => /^#[0-9a-f]{6}$/i.test(v || "") ? v : d;
  const night = sh.time === "night", sky = hex(L.langit, night ? "#1a2350" : "#8fd0f5");
  scene.add(skyDome({ top: sky, bottom: hex(L.langit2, "#eaf6ff") })); scene.fog = new THREE.Fog(hex(L.kabut, sky), 25, 120);
  if (night && !L.dalam_ruangan) scene.add(stars());
  scene.add(new THREE.AmbientLight(0xffffff, night ? 0.35 : 0.55)); scene.add(new THREE.HemisphereLight(0xdfefff, 0x8a7050, night ? 0.35 : 0.65));
  const sun = new THREE.DirectionalLight(0xffffff, night ? 0.5 : 1.2); sun.position.set(6, 12, 8); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 }); scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), toon("#ffffff", { map: dirtTex(hex(L.tanah, "#7fae4e")) })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  if (L.dalam_ruangan) { const wm = toon(hex(L.dinding, "#f3e5d0")); const back = new THREE.Mesh(new THREE.PlaneGeometry(14, 5), wm); back.position.set(0, 2.5, -3.2); scene.add(back);
    for (const sd of [-1, 1]) { const side = new THREE.Mesh(new THREE.PlaneGeometry(8, 5), wm); side.position.set(7 * sd, 2.5, 0.5); side.rotation.y = -sd * Math.PI / 2; scene.add(side); } }
  const ids = (L.benda || []).filter(id => OBJDEFS[id]); const n = Math.min(24, L.jumlah || 10);
  for (let i = 0; ids.length && i < n; i++) { const m = buildObject(ids[i % ids.length]); const x = -12 + rnd() * 24, z = L.dalam_ruangan ? -2.6 + rnd() * 0.5 : -3 - rnd() * 16;
    if (!L.dalam_ruangan && Math.abs(x) < 3 && z > -6) continue; m.position.set(L.dalam_ruangan ? -6 + (i / n) * 12 : x, 0, z); m.rotation.y = rnd() * Math.PI * 2; scene.add(m); }
  placeObjects(sh); placeActors(sh, cast);
  scene.traverse(o => { if ((o.isLine || o.isPoints) && o.material) o.material.depthWrite = false; if (o.isMesh && o !== ground && !(o.geometry?.type || "").startsWith("Plane")) o.castShadow = true; });
  camera = new THREE.PerspectiveCamera(sh.camera?.fov || 50, W / H, 0.1, 500);
}
function placeActors(sh, cast, float = false) {
  (sh.characters || []).forEach((c, i) => { const a = makeCharacter(cast[c.id] || {}); a.root.position.set(c.x ?? (i - ((sh.characters.length - 1) / 2)) * 1.7, 0, c.z ?? 0.8);
    a.root.rotation.y = (c.facing ?? 0) * Math.PI / 180; a.spec = c; if (float) a.float = true; scene.add(a.root); actors[c.id] = a; });
  const acts = Object.values(actors); if (acts.length >= 2) { const so = [...acts].sort((p, q) => p.root.position.x - q.root.position.x); so[0].autoFacing = 28; so[so.length - 1].autoFacing = -28; }
}
function setupSea(sh, cast) {   // under the sea: blue water, sand, coral, swaying seaweed, rising bubbles, fish passing
  scene.background = new THREE.Color("#1c6fa8"); scene.fog = new THREE.Fog("#1f78b4", 10, 60);
  scene.add(new THREE.AmbientLight(0xbfe8ff, 0.9)); scene.add(new THREE.HemisphereLight(0x9fe3ff, 0x2a4a5a, 0.8));
  const sun = new THREE.DirectionalLight(0xdff6ff, 1.4); sun.position.set(3, 12, 6); scene.add(sun);
  const sand = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), toon("#ffffff", { map: dirtTex("#e6d3a3") })); sand.rotation.x = -Math.PI / 2; scene.add(sand);
  for (let i = 0; i < 16; i++) { const x = -14 + rnd() * 28, z = -2 - rnd() * 16; if (Math.abs(x) < 2.5 && z > -5) continue;
    const kind = i % 3; let c;
    if (kind === 0) { c = new THREE.Group(); for (let k = 0; k < 5; k++) { const b = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.6 + rnd() * 0.6, 4, 8), toon(pick(["#ff7043", "#ec407a", "#ffca28"]))), 0.01); b.position.set((rnd() - 0.5) * 0.6, 0.5, (rnd() - 0.5) * 0.6); b.rotation.set((rnd() - 0.5) * 0.8, 0, (rnd() - 0.5) * 0.8); c.add(b); } }
    else if (kind === 1) { c = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.5 + rnd() * 0.4, 14, 10), toon(pick(["#ab47bc", "#26a69a", "#ef5350"]))), 0.02); c.scale.y = 0.7; c.position.y = 0.3; const g2 = new THREE.Group(); g2.add(c); c = g2; }
    else { c = new THREE.Group(); for (let k = 0; k < 4; k++) { const w = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 1.6 + rnd(), 4, 8), toon("#43a047")), 0.01); w.position.set(k * 0.18 - 0.3, 1.0, 0); c.add(w); }
      const ph = rnd() * 6; updaters.push(t => { c.children.forEach((w, k) => { w.rotation.z = Math.sin(t * 1.3 + ph + k) * 0.25; }); }); }
    c.position.set(x, 0, z); scene.add(c); }
  for (let i = 0; i < 8; i++) { const r = withOutline(new THREE.Mesh(new THREE.DodecahedronGeometry(0.4 + rnd() * 0.6), toon("#78909c")), 0.02); r.position.set(-12 + rnd() * 24, 0.2, -4 - rnd() * 12); scene.add(r); }
  const n = 80, pos = new Float32Array(n * 3); for (let i = 0; i < n; i++) { pos[i * 3] = (rnd() - 0.5) * 20; pos[i * 3 + 1] = rnd() * 10; pos[i * 3 + 2] = -rnd() * 12; }
  const bg = new THREE.BufferGeometry(); bg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const bubbles = new THREE.Points(bg, new THREE.PointsMaterial({ color: 0xe1f5fe, size: 0.12, transparent: true, opacity: 0.8, depthWrite: false })); scene.add(bubbles);
  updaters.push(t => { bubbles.position.y = (t * 0.8) % 10 - 5; });
  for (let i = 0; i < 7; i++) { const f = new THREE.Group(); const col = pick(["#ffb300", "#ff7043", "#4fc3f7", "#f06292"]);
    const b = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), toon(col)), 0.01); b.scale.set(1.5, 1, 0.5); f.add(b);
    const tl = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.25, 4), toon(col)), 0.01); tl.rotation.z = Math.PI / 2; tl.position.x = -0.42; f.add(tl);
    const y0 = 1.5 + rnd() * 4, z0 = -3 - rnd() * 10, sp = 0.8 + rnd(), x0 = rnd() * 30; scene.add(f);
    updaters.push(t => { f.position.set(((x0 + t * sp) % 30) - 15, y0 + Math.sin(t * 2 + x0) * 0.2, z0); }); }
  (sh.objects || []).forEach((o, i) => { o.y = o.y ?? 0.8 + (i % 2) * 1.2; });
  placeObjects(sh);
  (sh.characters || []).forEach((c, i) => { const a = makeCharacter(cast[c.id] || {}); a.root.position.set(c.x ?? (i - ((sh.characters.length - 1) / 2)) * 1.7, 0.3, c.z ?? 0.8);
    a.root.rotation.y = (c.facing ?? 0) * Math.PI / 180; a.spec = c; a.float = true; scene.add(a.root); actors[c.id] = a; });
  const acts = Object.values(actors); if (acts.length >= 2) { const so = [...acts].sort((p, q) => p.root.position.x - q.root.position.x); so[0].autoFacing = 28; so[so.length - 1].autoFacing = -28; }
  camera = new THREE.PerspectiveCamera(sh.camera?.fov || 50, W / H, 0.1, 300);
}

function setupSpace(sh, cast) {   // outer space: black sky full of stars, sun light from the side, objects float
  scene.background = new THREE.Color("#05060f");
  for (let k = 0; k < 3; k++) { const st = stars(); st.material.depthWrite = false; st.rotation.y = k * 2.1; st.rotation.x = k * 0.9; scene.add(st); }
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));
  const sun = new THREE.DirectionalLight(0xfff2d8, 2.2); sun.position.set(-10, 6, 8); scene.add(sun);
  (sh.objects || []).forEach((o, i) => { o.y = o.y ?? 1.5 + (i % 2) * 1.2; });
  placeObjects(sh);
  (sh.characters || []).forEach((c, i) => { const a = makeCharacter(cast[c.id] || {}); a.root.position.set(c.x ?? (i - 0.5) * 1.8, 0.3, c.z ?? 1); a.spec = c;
    scene.add(a.root); actors[c.id] = a; updaters.push(t => { a.root.position.y = 0.3 + Math.sin(t * 1.3 + i) * 0.12; }); });
  camera = new THREE.PerspectiveCamera(sh.camera?.fov || 50, W / H, 0.1, 800);
}

// ------------------------------------------------------------------ animate + render
function camTarget() {
  const id = shot.camera?.target; const a = id && actors[id];
  if (a) { const p = a.root.position.clone(); return p; }
  const all = Object.values(actors);
  if (!all.length) { const os = Object.values(sceneObjs); if (!os.length) return new THREE.Vector3(0, 0, -1.5);
    const p = new THREE.Vector3(); os.forEach(o => p.add(o.position)); p.multiplyScalar(1 / os.length); p.y = 0; return p; }
  const p = new THREE.Vector3(); all.forEach(x => p.add(x.root.position)); return p.multiplyScalar(1 / all.length);
}
const ease = x => x * x * (3 - 2 * x);
const lerp = (a, b, k) => a + (b - a) * k;

function resetPose(a) {
  a.legs.forEach(l => l.rotation.set(0, 0, 0)); a.arms.forEach((ar, i) => ar.rotation.set(0, 0, (i ? 1 : -1) * 0.18));
  a.body.rotation.set(0, 0, 0); a.headG.rotation.set(0, 0, 0); a.body.position.y = 0;
}

function animateActor(a, t, k, others) {
  const c = a.spec, act = c.action || "stand", ph = a.phase ??= rnd() * 10;
  const speaking = (shot.talk || []).some(w => w.id === c.id && t >= w.s && t <= w.e);
  const other = (shot.talk || []).find(w => w.id !== c.id && t >= w.s && t <= w.e);
  const listener = other && actors[other.id];
  const blink = ((t + ph) % 3.7) < 0.12;
  a.setFace(c.expression || "neutral", speaking && Math.floor(t * 8 + ph) % 2 === 0, blink);
  resetPose(a);
  // idle life: breathing, weight shift, glance around
  a.body.position.y = Math.sin(t * 2.1 + ph) * 0.015;
  a.body.rotation.z = Math.sin(t * 0.6 + ph) * 0.025;
  a.headG.rotation.y = Math.sin(t * 0.45 + ph) * 0.25 + Math.sin(t * 1.7 + ph) * 0.05;
  a.headG.rotation.z = Math.sin(t * 1.3 + ph) * 0.04;
  a.arms[0].rotation.x = Math.sin(t * 1.1 + ph) * 0.06; a.arms[1].rotation.x = Math.sin(t * 1.1 + ph + 1) * 0.06;
  // face the person you talk with
  const baseRot = (c.facing ?? (a.autoFacing || 0)) * Math.PI / 180;
  a.root.rotation.y = baseRot;
  if (listener) {   // listening: turn head to the speaker, small nods
    const dx = listener.root.position.x - a.root.position.x; a.headG.rotation.y = Math.max(-0.7, Math.min(0.7, dx * 0.35)) - baseRot * 0.5;
    a.headG.rotation.x = Math.max(0, Math.sin(t * 2.4 + ph)) * 0.08;
  }
  if (speaking || act === "talk") {   // talking: alternate hand gestures, head emphasis, slight lean
    const g1 = Math.sin(t * 2.6 + ph), g2 = Math.sin(t * 2.1 + ph + 2);
    a.arms[1].rotation.x = -0.5 - Math.max(0, g1) * 0.7; a.arms[1].rotation.z = -0.35 - g1 * 0.15;
    if (speaking) { a.arms[0].rotation.x = -0.3 - Math.max(0, g2) * 0.6; a.arms[0].rotation.z = 0.3 + g2 * 0.12;
      a.headG.rotation.x = Math.sin(t * 4.2 + ph) * 0.07; a.body.rotation.x = 0.05; }
  }
  if (act === "walk") {
    const from = c.x ?? a.root.position.x, to = c.to_x ?? from + 3; a.root.position.x = from + (to - from) * k;
    a.root.rotation.y = (to > from ? 70 : -70) * Math.PI / 180;
    const sw = Math.sin(t * 7.5 + ph) * 0.55; a.legs[0].rotation.x = sw; a.legs[1].rotation.x = -sw; a.arms[0].rotation.x = -sw * 0.7; a.arms[1].rotation.x = sw * 0.7;
    a.body.position.y = Math.abs(Math.sin(t * 7.5 + ph)) * 0.06; a.body.rotation.x = 0.06;
  }
  if (act === "sit") { a.body.position.y = -0.22; a.legs.forEach(l => l.rotation.x = -1.45); a.arms.forEach(ar => { ar.rotation.x = -0.5; }); }
  if (act === "cry") { a.headG.rotation.x = 0.3; a.body.position.y += Math.abs(Math.sin(t * 6)) * 0.02; a.arms.forEach((ar, i) => {   // a hand that holds something stays down: no object pushed into the face
    const holds = i ? (c.prop && c.prop !== "none") : (c.prop2 && c.prop2 !== "none"); if (holds) return;
    ar.rotation.x = -1.9; ar.rotation.z = (i ? -1 : 1) * 0.5; }); }
  if (act === "point") { a.arms[1].rotation.x = -1.5; a.arms[1].rotation.z = -0.2; }
  if (act === "hug") { a.arms.forEach((ar, i) => { ar.rotation.x = -1.3; ar.rotation.z = (i ? 1 : -1) * 0.6; }); }
  if (act === "wave") { a.arms[1].rotation.x = -0.3; a.arms[1].rotation.z = -2.4 + Math.sin(t * 9) * 0.35; }
  if (act === "look_around") { a.headG.rotation.y = Math.sin(t * 1.4 + ph) * 0.9; }
  if (act === "phone") { a.arms[1].rotation.x = -2.4; a.arms[1].rotation.z = -0.6; a.headG.rotation.z = -0.12; }
  if (act === "carry") { a.arms.forEach((ar, i) => { ar.rotation.x = -1.2; ar.rotation.z = (i ? 1 : -1) * 0.25; });
    if (!a.boxProp) { a.boxProp = box(0.6, 0.45, 0.4, toon("#c8a165"), 0.02); a.boxProp.position.set(0, 1.35, 0.55); a.body.add(a.boxProp); } }
  if (act === "pick_up") { const bend = Math.max(0, Math.sin(Math.min(1, k * 1.6) * Math.PI));
    a.body.rotation.x = bend * 0.8; a.legs.forEach(l => l.rotation.x = -bend * 0.3); a.arms.forEach(ar => ar.rotation.x = -bend * 1.2); a.body.position.y -= bend * 0.15; }
  if (act === "work") { a.arms.forEach((ar, i) => { ar.rotation.x = -1.1 + Math.sin(t * 9 + i * 2) * 0.12; }); a.headG.rotation.x = 0.15; }
  if (c.prop && c.prop !== "none" && c.prop !== "tongkat") {
    if (!a.propObj) { a.propObj = makeProp(c.prop); (a.propObj.userData.push ? scene : (a.arms[1])).add(a.propObj);
      if (a.propObj.userData.hand) { a.propObj.position.set(0, -0.72, 0.05); } }
    if (a.propObj.userData.push) {   // walk behind it, hands on the handle
      const dir = a.root.rotation.y; const off = a.propObj.userData.offset;
      if (act === "walk") {
        a.propObj.position.set(a.root.position.x + Math.sin(dir) * off, 0, a.root.position.z + Math.cos(dir) * off);
        a.propObj.rotation.y = dir - Math.PI / 2;
        a.arms.forEach(ar => { ar.rotation.x = -1.25; }); a.body.rotation.x = 0.12;
      } else {   // parked beside its owner, never between owner and camera
        const side = a.root.position.x > 0 ? 1 : -1;
        a.propObj.position.set(a.root.position.x + side * 1.5, 0, a.root.position.z - 0.4); a.propObj.rotation.y = 0;
      }
    }
  }
  if (c.prop2 && c.prop2 !== "none") {
    if (!a.prop2Obj) { a.prop2Obj = makeProp(c.prop2); a.arms[0].add(a.prop2Obj); a.prop2Obj.position.set(0, -0.72, 0.05); }
  }
  // exercise and play (stretching videos, sports, festivals)
  if (act === "stretch") { const k2 = Math.sin(t * 1.6 + ph); a.arms.forEach((ar, i) => { ar.rotation.z = (i ? 1 : -1) * (2.45 - Math.max(0, k2) * 0.15); }); a.body.rotation.z = k2 * 0.22; }
  if (act === "jumping_jack") { const k2 = (Math.sin(t * 6 + ph) + 1) / 2; a.arms.forEach((ar, i) => { ar.rotation.z = (i ? 1 : -1) * (0.2 + k2 * 2.25); }); a.legs.forEach((l, i) => { l.rotation.z = (i ? 1 : -1) * k2 * 0.35; }); a.body.position.y = k2 * 0.18; }
  if (act === "squat") { const k2 = (Math.sin(t * 2.4 + ph) + 1) / 2; a.body.position.y = -k2 * 0.35; a.legs.forEach(l => { l.rotation.x = -k2 * 1.1; }); a.arms.forEach(ar => { ar.rotation.x = -1.4; }); a.body.rotation.x = k2 * 0.25; }
  if (act === "run") { const from = c.x ?? a.root.position.x, to = c.to_x ?? from + 5; a.root.position.x = from + (to - from) * k; a.root.rotation.y = (to > from ? 75 : -75) * Math.PI / 180;
    const sw = Math.sin(t * 12 + ph) * 0.9; a.legs[0].rotation.x = sw; a.legs[1].rotation.x = -sw; a.arms[0].rotation.x = -sw; a.arms[1].rotation.x = sw; a.body.position.y = Math.abs(Math.sin(t * 12 + ph)) * 0.12; a.body.rotation.x = 0.15; }
  if (act === "jump") { const k2 = Math.abs(Math.sin(t * 3.2 + ph)); a.body.position.y = k2 * 0.6; a.arms.forEach((ar, i) => { ar.rotation.z = (i ? 1 : -1) * (0.5 + k2 * 1.9); }); a.legs.forEach(l => l.rotation.x = -k2 * 0.4); }
  if (act === "kick") { const k2 = Math.max(0, Math.sin(t * 3 + ph)); a.legs[1].rotation.x = -k2 * 1.3; a.arms[0].rotation.x = -k2 * 0.8; a.body.rotation.x = -k2 * 0.1; }
  if (act === "dance") { a.body.rotation.z = Math.sin(t * 4 + ph) * 0.18; a.body.position.y = Math.abs(Math.sin(t * 4 + ph)) * 0.1; a.arms.forEach((ar, i) => { ar.rotation.z = (i ? 1 : -1) * (1.6 + Math.sin(t * 4 + ph + i * 3) * 0.6); }); }
  if (act === "magic") { a.arms[1].rotation.x = -2.2 - Math.sin(t * 3) * 0.2; a.arms[1].rotation.z = -0.3; }
  if (a.float) { a.root.position.y = 0.35 + Math.sin(t * 1.5 + ph) * 0.12; a.legs.forEach(l => l.rotation.x = -0.25); }
  a.body.children.forEach(q => { if (q.userData.wing) q.rotation.y = q.userData.wing * (0.6 + Math.sin(t * (a.def.species === "kupu_kupu" ? 5 : 18)) * 0.5);
    if (q.userData.tentacle !== undefined) q.rotation.z = -Math.cos(q.userData.tentacle) * (0.6 + Math.sin(t * 3 + q.userData.tentacle) * 0.25); });
  if (c.efek && !a.fx) {   // magic sparkles / holy light / fire around the hand
    const col = { sihir: 0xd59cff, cahaya: 0xfff2a8, api: 0xff8a3d, es: 0xaee6ff }[c.efek] || 0xd59cff;
    const n = 60, pos = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) pos[i] = (rnd() - 0.5) * 0.9;
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    a.fx = new THREE.Points(geo, new THREE.PointsMaterial({ color: col, size: 0.09, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    a.fx.position.set(0, -0.8, 0.1); a.arms[1].add(a.fx);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85 })); glow.position.set(0, -0.8, 0.1); a.arms[1].add(glow); a.fxGlow = glow;
    const pl = new THREE.PointLight(col, 4, 5); pl.position.set(0, -0.8, 0.2); a.arms[1].add(pl);
    if (act !== "magic" && act !== "walk" && act !== "run") { a.arms[1].rotation.x = -0.5; a.arms[1].rotation.z = 1.3; }
  }
  if (a.fx) { a.fx.rotation.y = t * 2.5; a.fx.rotation.x = t * 1.3; a.fx.scale.setScalar(1 + Math.sin(t * 5) * 0.15); a.fxGlow.scale.setScalar(1 + Math.sin(t * 9) * 0.2);
    if (act !== "magic" && act !== "walk" && act !== "run") { a.arms[1].rotation.x = -0.5; a.arms[1].rotation.z = 1.3; } }
  if (c.naik && sceneObjs[c.naik]) {   // riding: sit in a seat of the vehicle and move with it
    const v = sceneObjs[c.naik], seats = v.userData.seats || [], idx = Object.values(actors).filter(o => o.spec.naik === c.naik).indexOf(a);
    const st = seats[Math.max(0, idx) % Math.max(1, seats.length)] || [0, 0.5, 0];
    const off = new THREE.Vector3(...st).applyAxisAngle(new THREE.Vector3(0, 1, 0), v.rotation.y);
    resetPose(a); a.root.position.copy(v.position).add(off); a.root.rotation.y = v.rotation.y + Math.PI / 2;
    a.body.position.y = -0.22; a.legs.forEach(l => l.rotation.x = -1.45);
    if (v.userData.vehicle === "motor" || v.userData.vehicle === "sepeda") { a.legs.forEach((l, i) => { l.rotation.x = -1.2; l.rotation.z = (i ? 1 : -1) * 0.25; }); }
    a.arms.forEach(ar => { ar.rotation.x = idx === 0 ? -1.2 : -0.5; });
    if (speaking) a.headG.rotation.y = -0.9;   // turn the face toward the camera to talk
    a.root.children.forEach(q => { if (q.geometry?.type === "CircleGeometry") q.visible = false; });
  }
  if (act === "grip_stick" || c.prop === "stick" || c.prop === "tongkat") { if (!a.stick) { a.stick = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.5, 6), toon("#7a5a35"))); a.stick.position.set(0, -0.6, 0.1); a.arms[1].add(a.stick); } a.arms[1].rotation.x = -0.5; }
}

// ------------------------------------------------------------------ vehicles a story can use (built-in, detailed, at character scale)
// Front points to +x. userData.seats = [[x, y, z], ...] where a rider's feet-root goes (sitting); closed cabins get see-through windows.
const glassMat = () => toon("#bfe3f2", { transparent: true, opacity: 0.3, depthWrite: false });
function wheel(r, w, x, z, g, rim = "#c9ccd1") {
  const t = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 20), toon("#1e1e22")), 0.02); t.rotation.x = Math.PI / 2; t.position.set(x, r, z); g.add(t);
  const h = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.5, w + 0.02, 14), toon(rim)); h.rotation.x = Math.PI / 2; h.position.set(x, r, z); g.add(h);
  t.userData.spin = h.userData.spin = true; return t;
}
function lights(g, x, y, z, front = "#fff6c8", back = "#e53935") {
  for (const s of [-1, 1]) { const f = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), toon(front, { emissive: front, emissiveIntensity: 0.5 })); f.position.set(x, y, z * s); g.add(f);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.22), toon(back, { emissive: back, emissiveIntensity: 0.4 })); b.position.set(-x, y, z * s); g.add(b); }
}
function cabinCar(g, len, color, { roofFrom = -0.9, roofTo = 0.7, roofY = 2.9, base = 1.3, width = 1.9 } = {}) {
  const m = toon(color);
  const lower = box(len, base - 0.35, width, m); lower.position.y = (base + 0.35) / 2; g.add(lower);
  const cl = roofTo - roofFrom, cx = (roofFrom + roofTo) / 2;
  for (const s of [-1, 1]) { const gl = new THREE.Mesh(new THREE.BoxGeometry(cl - 0.2, roofY - base - 0.25, 0.04), glassMat()); gl.position.set(cx, (roofY + base) / 2 - 0.05, s * (width / 2 - 0.02)); g.add(gl); }
  const ws = new THREE.Mesh(new THREE.BoxGeometry(0.04, roofY - base - 0.25, width - 0.2), glassMat()); ws.position.set(roofTo - 0.02, (roofY + base) / 2 - 0.05, 0); g.add(ws);
  for (const x of [roofFrom, roofTo]) for (const s of [-1, 1]) { const p = box(0.12, roofY - base, 0.12, m, 0.01); p.position.set(x, (roofY + base) / 2, s * (width / 2 - 0.06)); g.add(p); }
  const roof = box(cl + 0.1, 0.14, width, m); roof.position.set(cx, roofY, 0); g.add(roof);
  return m;
}
// coarse continent outlines [lon, lat] for the globe and world map (geography stories)
const CONTINENTS = [
  [[-168, 66], [-140, 70], [-95, 72], [-75, 62], [-55, 50], [-80, 25], [-97, 18], [-80, 8], [-105, 22], [-118, 33], [-125, 48], [-150, 60]],   // North America
  [[-80, 9], [-50, 0], [-35, -7], [-40, -22], [-58, -38], [-68, -55], [-75, -45], [-72, -18], [-81, -4]],                                 // South America
  [[-10, 36], [10, 37], [32, 31], [43, 12], [51, 11], [40, -15], [32, -28], [20, -35], [12, -18], [9, 4], [-8, 4], [-17, 15]],             // Africa
  [[-10, 36], [-9, 43], [-5, 48], [5, 52], [10, 58], [25, 70], [60, 70], [100, 77], [140, 72], [180, 66], [160, 58], [140, 45], [122, 30], [110, 20], [100, 8], [80, 8], [72, 20], [57, 25], [48, 30], [35, 36], [27, 40], [15, 38]],   // Eurasia
  [[95, 5], [105, -6], [115, -8], [125, -9], [120, 0], [110, 2]],                                                                          // Indonesia (Sumatra-Java-Nusa)
  [[109, 1], [119, 7], [118, -3], [110, -3]], [[120, 1], [125, 1], [122, -5]], [[131, -1], [150, -6], [141, -9]],                           // Borneo, Sulawesi, Papua
  [[114, -22], [130, -12], [142, -11], [153, -27], [146, -39], [131, -32], [115, -34]],                                                    // Australia
  [[-50, 60], [-20, 70], [-30, 83], [-70, 80]],                                                                                            // Greenland
];
const worldTex = (sea = "#2e86c1", land = "#4caf50", grid = false) => canvasTex(1024, 512, (g, w, h) => {
  g.fillStyle = sea; g.fillRect(0, 0, w, h);
  if (grid) { g.strokeStyle = "rgba(255,255,255,0.25)"; g.lineWidth = 2; for (let x = 0; x < w; x += w / 12) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } for (let y = 0; y < h; y += h / 6) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); } }
  g.fillStyle = land; g.strokeStyle = "#1b5e20"; g.lineWidth = 4;
  for (const c of CONTINENTS) { g.beginPath(); c.forEach(([lo, la], i) => { const x = (lo + 180) / 360 * w, y = (90 - la) / 180 * h; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); g.fill(); g.stroke(); }
  g.fillStyle = "#f5f5f5"; g.fillRect(0, h * 0.93, w, h * 0.07);
});
const VEHICLES = {
  globe: () => { const g = new THREE.Group(); const ball = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.55, 40, 28), toon("#ffffff", { map: worldTex() })), 0.02); ball.position.y = 1.35; ball.rotation.z = 0.4; ball.userData.globe = true; g.add(ball);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.025, 6, 40, Math.PI), toon("#b8860b")); ring.position.y = 1.35; ring.rotation.z = 0.4 + Math.PI / 2; g.add(ring);
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.6, 8), toon("#6d4c41")); st.position.y = 0.6; g.add(st); const base = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.35, 0.12, 20), toon("#6d4c41")), 0.01); base.position.y = 0.3; g.add(base);
    const tb = box(1.0, 0.08, 0.7, toon("#8d6e63"), 0.01); tb.position.y = 0.24; g.add(tb); g.userData.seats = []; return g; },
  peta: () => { const g = new THREE.Group(); const board = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.6), toon("#ffffff", { map: worldTex("#9fd3f5", "#f6d68b", true) })); board.position.set(0, 2.0, 0.04); g.add(board);
    const frame = box(3.4, 1.8, 0.06, toon("#6d4c41"), 0.01); frame.position.y = 2.0; g.add(frame); for (const x of [-1.3, 1.3]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.2, 6), toon("#6d4c41")); l.position.set(x, 0.6, 0); g.add(l); }
    g.userData.seats = []; return g; },
  papan_tulis: () => { const g = new THREE.Group(); const b = box(3.2, 1.6, 0.08, toon("#1f4d3a"), 0.01); b.position.y = 2.0; g.add(b); const fr = box(3.4, 1.8, 0.05, toon("#8d6e63"), 0.0); fr.position.set(0, 2.0, -0.04); g.add(fr);
    for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(new THREE.PlaneGeometry(1.6 - i * 0.3, 0.05), new THREE.MeshBasicMaterial({ color: 0xf0f0f0 })); l.position.set(-0.4, 2.4 - i * 0.35, 0.05); g.add(l); }
    for (const x of [-1.3, 1.3]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.2, 6), toon("#6d4c41")); l.position.set(x, 0.6, 0); g.add(l); }
    g.userData.seats = []; return g; },
  mobil: (c = "#c0392b") => { const g = new THREE.Group(); cabinCar(g, 4.6, c, { roofFrom: -1.5, roofTo: 0.9 });
    for (const x of [-1.5, 1.5]) for (const z of [-0.95, 0.95]) wheel(0.45, 0.3, x, z, g); lights(g, 2.31, 0.95, 0.65);
    g.userData.seats = [[0.2, 0.25, 0.45], [-0.9, 0.25, -0.45]]; return g; },
  taksi: (c = "#2e86c1") => { const g = VEHICLES.mobil(c); const s = box(0.7, 0.22, 0.4, toon("#f9e79f", { emissive: "#f9e79f", emissiveIntensity: 0.4 }), 0.01); s.position.set(-0.3, 3.08, 0); g.add(s); return g; },
  mobil_polisi: () => { const g = VEHICLES.mobil("#f4f6f7"); const st = box(4.62, 0.25, 1.92, toon("#1f3a93"), 0.0); st.position.y = 0.95; g.add(st);
    for (const [s, col] of [[-1, "#e53935"], [1, "#1e88e5"]]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.18, 0.3), toon(col, { emissive: col, emissiveIntensity: 0.8 })); l.position.set(-0.3, 3.06, s * 0.25); g.add(l); } return g; },
  ambulans: () => { const g = new THREE.Group(); const m = toon("#fafafa"); const b = box(5.4, 2.6, 2.0, m); b.position.set(-0.4, 1.65, 0); g.add(b);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.0, 1.7), glassMat()); cab.position.set(2.32, 2.2, 0); g.add(cab);
    const red = box(5.42, 0.3, 2.02, toon("#e53935"), 0.0); red.position.set(-0.4, 1.3, 0); g.add(red);
    for (const s of [-1, 1]) { const cr = new THREE.Group(); const a = box(0.7, 0.2, 0.02, toon("#e53935"), 0); const b2 = box(0.2, 0.7, 0.02, toon("#e53935"), 0); cr.add(a, b2); cr.position.set(-1.2, 2.2, s * 1.02); g.add(cr); }
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 0.8), toon("#e53935", { emissive: "#e53935", emissiveIntensity: 0.9 })); l.position.set(1.5, 3.05, 0); g.add(l);
    for (const x of [-2.0, 1.4]) for (const z of [-1.0, 1.0]) wheel(0.45, 0.3, x, z, g); lights(g, 2.31, 1.0, 0.7); g.userData.seats = [[1.4, 0.3, 0.45]]; return g; },
  angkot: (c = "#2ecc71") => { const g = new THREE.Group(); cabinCar(g, 5.0, c, { roofFrom: -2.4, roofTo: 1.2, roofY: 3.0, base: 1.25 });
    const stripe = box(5.02, 0.2, 1.92, toon("#f4d03f"), 0); stripe.position.y = 1.1; g.add(stripe);
    for (const x of [-1.7, 1.7]) for (const z of [-0.95, 0.95]) wheel(0.45, 0.3, x, z, g); lights(g, 2.51, 0.95, 0.65);
    g.userData.seats = [[0.6, 0.25, 0.45], [-0.8, 0.25, -0.4], [-1.7, 0.25, 0.4]]; return g; },
  bus: (c = "#2e86c1") => { const g = new THREE.Group(); const m = toon(c); const low = box(9, 1.0, 2.3, m); low.position.y = 0.95; g.add(low);
    for (const s of [-1, 1]) { const gl = new THREE.Mesh(new THREE.BoxGeometry(8.4, 1.3, 0.04), glassMat()); gl.position.set(0, 2.15, s * 1.13); g.add(gl); }
    for (let x = -4.4; x <= 4.4; x += 1.1) for (const s of [-1, 1]) { const p = box(0.1, 1.4, 0.1, m, 0.005); p.position.set(x, 2.15, s * 1.12); g.add(p); }
    const roof = box(9, 0.3, 2.3, m); roof.position.y = 2.95; g.add(roof); const ws = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.3, 2.1), glassMat()); ws.position.set(4.5, 2.15, 0); g.add(ws);
    for (const x of [-3, 3]) for (const z of [-1.1, 1.1]) wheel(0.5, 0.35, x, z, g); lights(g, 4.51, 0.95, 0.85);
    g.userData.seats = [[3.4, 0.3, 0.5], [1.5, 0.3, -0.5], [0, 0.3, 0.5], [-1.5, 0.3, -0.5]]; return g; },
  truk: (c = "#f39c12") => { const g = new THREE.Group(); const m = toon(c); const cab = box(1.8, 2.2, 2.1, m); cab.position.set(2.6, 1.6, 0); g.add(cab);
    const ws = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.9, 1.8), glassMat()); ws.position.set(3.52, 2.1, 0); g.add(ws);
    const bed = box(4.4, 0.3, 2.2, toon("#6d4c41")); bed.position.set(-0.6, 0.95, 0); g.add(bed);
    for (const s of [-1, 1]) { const w = box(4.4, 0.9, 0.1, toon("#8d6e63"), 0.01); w.position.set(-0.6, 1.55, s * 1.05); g.add(w); }
    const back = box(0.1, 0.9, 2.2, toon("#8d6e63"), 0.01); back.position.set(-2.8, 1.55, 0); g.add(back);
    for (const x of [-2, -0.9, 2.6]) for (const z of [-1, 1]) wheel(0.5, 0.35, x, z, g); lights(g, 3.51, 0.9, 0.8);
    g.userData.seats = [[2.6, 0.45, 0.4]]; return g; },
  pemadam: () => { const g = VEHICLES.truk("#d32f2f"); const tank = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 4.2, 20), toon("#c62828"))); tank.rotation.z = Math.PI / 2; tank.position.set(-0.6, 1.95, 0); g.add(tank);
    const lad = box(4.6, 0.12, 0.6, toon("#cfd8dc"), 0.01); lad.position.set(-0.5, 2.9, 0); g.add(lad);
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 1.2), toon("#ff5252", { emissive: "#ff5252", emissiveIntensity: 0.9 })); l.position.set(2.6, 2.8, 0); g.add(l); return g; },
  motor: (c = "#c0392b") => { const g = new THREE.Group(); wheel(0.42, 0.16, -0.85, 0, g); wheel(0.42, 0.16, 0.95, 0, g);
    const body = box(1.3, 0.45, 0.42, toon(c)); body.position.set(-0.05, 0.85, 0); g.add(body);
    const seat = box(1.0, 0.16, 0.42, toon("#222"), 0.01); seat.position.set(-0.3, 1.15, 0); g.add(seat);
    const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 8), toon("#888")); fork.position.set(0.85, 1.0, 0); fork.rotation.z = 0.3; g.add(fork);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.9, 8), toon("#222")); bar.rotation.x = Math.PI / 2; bar.position.set(0.72, 1.55, 0); g.add(bar);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8), toon("#fff6c8", { emissive: "#fff6c8", emissiveIntensity: 0.5 })); head.position.set(1.05, 1.3, 0); g.add(head);
    g.userData.seats = [[-0.1, 0.6, 0], [-0.75, 0.62, 0]]; g.userData.ride = "straddle"; return g; },
  sepeda: (c = "#2980b9") => { const g = new THREE.Group(); for (const x of [-0.75, 0.75]) { const w = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.05, 8, 24), toon("#222")), 0.01); w.position.set(x, 0.5, 0); g.add(w); }
    const fr = (x1, y1, x2, y2) => { const l = Math.hypot(x2 - x1, y2 - y1); const b = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, l, 8), toon(c)); b.position.set((x1 + x2) / 2, (y1 + y2) / 2, 0); b.rotation.z = Math.atan2(y2 - y1, x2 - x1) - Math.PI / 2; g.add(b); };
    fr(-0.75, 0.5, -0.1, 0.5); fr(-0.1, 0.5, -0.25, 1.15); fr(-0.25, 1.1, 0.6, 1.1); fr(-0.1, 0.5, 0.6, 1.1); fr(0.75, 0.5, 0.6, 1.4); fr(-0.75, 0.5, -0.25, 1.1);
    const seat = box(0.3, 0.08, 0.18, toon("#222"), 0.01); seat.position.set(-0.27, 1.2, 0); g.add(seat);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 8), toon("#222")); bar.rotation.x = Math.PI / 2; bar.position.set(0.6, 1.42, 0); g.add(bar);
    g.userData.seats = [[-0.3, 0.62, 0]]; g.userData.ride = "straddle"; return g; },
  becak: (c = "#1565c0") => { const g = new THREE.Group(); const m = toon(c);
    const seatB = box(1.2, 0.5, 1.4, m); seatB.position.set(0.7, 0.9, 0); g.add(seatB); const back = box(0.15, 1.0, 1.4, m); back.position.set(0.15, 1.4, 0); g.add(back);
    const hood = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.9, 20, 10, -Math.PI / 2, Math.PI, 0, Math.PI / 2), toon("#e53935", { side: THREE.DoubleSide })), 0.01); hood.position.set(0.55, 1.75, 0); hood.scale.set(0.8, 0.9, 0.85); g.add(hood);
    for (const z of [-0.75, 0.75]) { const w = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.05, 8, 24), toon("#222")), 0.01); w.position.set(0.7, 0.45, z); g.add(w); }
    const w3 = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.05, 8, 24), toon("#222")), 0.01); w3.position.set(-1.0, 0.45, 0); g.add(w3);
    const fr = box(1.6, 0.08, 0.08, toon("#333"), 0.005); fr.position.set(-0.3, 0.7, 0); g.add(fr); const ss = box(0.3, 0.08, 0.2, toon("#222"), 0.005); ss.position.set(-1.0, 1.35, 0); g.add(ss);
    g.userData.seats = [[0.75, 0.6, 0], [-1.0, 0.82, 0]]; return g; },
  bajaj: (c = "#e53935") => { const g = new THREE.Group(); const m = toon(c); const b = box(2.4, 1.0, 1.5, m); b.position.set(0, 0.9, 0); g.add(b);
    const top = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 2.4, 16, 1, false, 0, Math.PI), m)); top.rotation.z = Math.PI / 2; top.rotation.y = 0; top.rotation.x = 0; top.position.set(0, 2.2, 0); top.rotation.set(0, 0, Math.PI / 2); g.add(top);
    const roof = box(2.4, 0.12, 1.5, m); roof.position.y = 2.6; g.add(roof); for (const x of [-1.15, 1.15]) for (const z of [-0.7, 0.7]) { const p = box(0.08, 1.2, 0.08, m, 0.005); p.position.set(x, 2.0, z); g.add(p); }
    wheel(0.32, 0.2, 1.0, 0, g); for (const z of [-0.65, 0.65]) wheel(0.32, 0.2, -0.8, z, g);
    g.userData.seats = [[0.5, 0.3, 0], [-0.6, 0.3, 0]]; return g; },
  perahu: (c = "#8a3b2b") => { const g = new THREE.Group(); const hull = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(1.0, 0.6, 5.5, 14, 1, false, 0, Math.PI), toon(c, { side: THREE.DoubleSide })));
    hull.rotation.z = Math.PI / 2; hull.rotation.y = 0; hull.rotation.x = Math.PI; hull.position.y = 0.9; g.add(hull);
    const rim = box(5.5, 0.12, 0.12, toon("#f1c40f"), 0.005); for (const s of [-1, 1]) { const r = rim.clone(); r.position.set(0, 0.92, s * 0.95); g.add(r); }
    const bench = box(0.4, 0.1, 1.8, toon("#6d4c41"), 0.005); bench.position.set(0.5, 0.6, 0); g.add(bench);
    g.userData.seats = [[0.5, 0.15, 0], [-1.3, 0.15, 0]]; g.userData.water = true; return g; },
  kapal: (c = "#fafafa") => { const g = new THREE.Group(); const hull = box(14, 2.2, 4, toon("#c62828")); hull.position.y = 1.1; g.add(hull);
    const deck = box(10, 2.4, 3.4, toon(c)); deck.position.set(-1, 3.4, 0); g.add(deck); for (let x = -5.2; x < 3.5; x += 1.2) for (const s of [-1, 1]) { const w = new THREE.Mesh(new THREE.CircleGeometry(0.25, 14), new THREE.MeshBasicMaterial({ color: 0x2f3d4c })); w.position.set(x, 3.5, s * 1.71); if (s < 0) w.rotation.y = Math.PI; g.add(w); }
    const bridge = box(3, 1.6, 3, toon(c)); bridge.position.set(1.5, 5.4, 0); g.add(bridge); const ch = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.7, 2.2, 16), toon("#f1c40f"))); ch.position.set(-2.5, 5.7, 0); g.add(ch);
    const bow = withOutline(new THREE.Mesh(new THREE.ConeGeometry(2.0, 3, 4), toon("#c62828"))); bow.rotation.z = -Math.PI / 2; bow.rotation.x = Math.PI / 4; bow.position.set(8.4, 1.15, 0); bow.scale.set(1, 1, 0.7); g.add(bow);
    g.userData.seats = []; g.userData.water = true; return g; },
  pesawat: (c = "#f5f5f5") => { const g = new THREE.Group(); const m = toon(c); const f = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(1.1, 10, 8, 20), m)); f.rotation.z = Math.PI / 2; f.position.y = 2.2; g.add(f);
    const wing = box(2.6, 0.18, 12, m); wing.position.set(0, 1.9, 0); g.add(wing); const tail = box(1.8, 2.4, 0.18, toon("#1e88e5")); tail.position.set(-5.4, 3.8, 0); g.add(tail);
    const hs = box(1.4, 0.14, 4.2, m); hs.position.set(-5.4, 2.6, 0); g.add(hs);
    for (const s of [-1, 1]) { const en = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.45, 1.6, 16), toon("#b0bec5"))); en.rotation.z = Math.PI / 2; en.position.set(0.4, 1.3, s * 3); g.add(en); }
    for (let x = -4; x < 4.6; x += 0.8) { const w = new THREE.Mesh(new THREE.CircleGeometry(0.18, 12), new THREE.MeshBasicMaterial({ color: 0x2f3d4c })); w.position.set(x, 2.5, 1.09); g.add(w); }
    const st = box(11, 0.25, 0.02, toon("#1e88e5"), 0); st.position.set(0, 2.0, 1.1); g.add(st);
    for (const x of [-1, 4]) { const lg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.0, 6), toon("#555")); lg.position.set(x, 0.75, 0); g.add(lg); wheel(0.28, 0.2, x, 0, g); }
    g.userData.seats = []; return g; },
  kereta: (c = "#e0e0e0") => { const g = new THREE.Group(); for (let k = 0; k < 2; k++) { const car = new THREE.Group(); const m = toon(c);
      const b = box(9, 2.6, 2.4, m); b.position.y = 1.9; car.add(b); const st = box(9.02, 0.35, 2.42, toon(k ? "#1e88e5" : "#e53935"), 0); st.position.y = 1.4; car.add(st);
      for (let x = -3.8; x < 4; x += 1.4) { const w = windowPane(1.0, 0.8, false); w.position.set(x, 2.5, 1.21); car.add(w); }
      for (const x of [-3.2, 3.2]) for (const z of [-0.9, 0.9]) wheel(0.4, 0.2, x, z, car, "#555"); car.position.x = -k * 9.3; g.add(car); }
    const nose = withOutline(new THREE.Mesh(new THREE.SphereGeometry(1.3, 20, 14, 0, Math.PI), toon(c))); nose.rotation.y = Math.PI / 2; nose.position.set(4.5, 1.9, 0); nose.scale.set(1, 1, 0.9); g.add(nose);
    for (const s of [-1, 1]) { const r = box(30, 0.12, 0.12, toon("#777"), 0); r.position.set(-5, 0.06, s * 0.75); g.add(r); }
    g.userData.seats = []; return g; },
  traktor: (c = "#2e7d32") => { const g = new THREE.Group(); const m = toon(c); const b = box(2.0, 0.9, 1.1, m); b.position.set(0.5, 1.2, 0); g.add(b);
    for (const z of [-0.85, 0.85]) wheel(0.8, 0.4, -0.6, z, g, "#f1c40f"); for (const z of [-0.65, 0.65]) wheel(0.42, 0.25, 1.3, z, g, "#f1c40f");
    const seat = box(0.5, 0.15, 0.5, toon("#222"), 0.01); seat.position.set(-0.6, 1.7, 0); g.add(seat); const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.9, 8), toon("#333")); pipe.position.set(1.1, 2.0, 0.3); g.add(pipe);
    g.userData.seats = [[-0.6, 1.17, 0]]; return g; },
  helikopter: (c = "#f39c12") => { const g = new THREE.Group(); const m = toon(c); const b = withOutline(new THREE.Mesh(new THREE.SphereGeometry(1.4, 20, 14), m)); b.scale.set(1.4, 1, 1); b.position.y = 2.2; g.add(b);
    const gl = new THREE.Mesh(new THREE.SphereGeometry(1.0, 16, 12), glassMat()); gl.position.set(1.0, 2.4, 0); g.add(gl);
    const tl = box(4, 0.3, 0.3, m); tl.position.set(-3.2, 2.6, 0); g.add(tl); const rot = box(7, 0.06, 0.35, toon("#333"), 0.005); rot.position.y = 3.6; rot.userData.rotor = true; g.add(rot);
    for (const s of [-1, 1]) { const sk = box(3.2, 0.1, 0.1, toon("#333"), 0.005); sk.position.set(0, 0.6, s * 0.9); g.add(sk); }
    g.userData.seats = [[0.6, 1.0, 0]]; return g; },
  roket: (c = "#fafafa") => { const g = new THREE.Group(); const b = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 8, 20), toon(c))); b.position.y = 5; g.add(b);
    const nose = withOutline(new THREE.Mesh(new THREE.ConeGeometry(1.0, 2.6, 20), toon("#e53935"))); nose.position.y = 10.3; g.add(nose);
    for (let k = 0; k < 4; k++) { const f = box(0.12, 2.2, 1.4, toon("#e53935")); const a = k * Math.PI / 2; f.position.set(Math.cos(a) * 1.0, 1.8, Math.sin(a) * 1.0); f.rotation.y = -a; g.add(f); }
    const w = new THREE.Mesh(new THREE.CircleGeometry(0.4, 16), toon("#7fb3d5")); w.position.set(0, 7, 1.01); g.add(w);
    const fl = new THREE.Mesh(new THREE.ConeGeometry(0.8, 2.4, 16), toon("#ffb74d", { emissive: "#ff9800", emissiveIntensity: 0.9, transparent: true, opacity: 0.85 })); fl.rotation.x = Math.PI; fl.position.y = 0.0; fl.userData.flame = true; g.add(fl);
    g.userData.seats = []; g.userData.upright = true; return g; },
  delman: (c = "#6d4c41") => { const g = VEHICLES.becak("#f4d03f"); g.rotation.y = Math.PI;   // a cart pulled by a horse in front
    const h = new THREE.Group(); const hm = toon(c); const tb = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.45, 1.3, 6, 14), hm)); tb.rotation.z = Math.PI / 2; tb.position.y = 1.6; h.add(tb);
    const neck = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.7, 6, 10), hm)); neck.position.set(0.95, 2.2, 0); neck.rotation.z = -0.6; h.add(neck);
    const hd = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.45, 6, 10), hm)); hd.position.set(1.35, 2.55, 0); hd.rotation.z = Math.PI / 2 + 0.4; h.add(hd);
    for (const x of [-0.6, 0.6]) for (const z of [-0.22, 0.22]) { const l = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 1.3, 8), hm)); l.position.set(x, 0.65, z); h.add(l); }
    const mane = box(0.6, 0.25, 0.1, toon("#2b1d14"), 0.005); mane.position.set(0.95, 2.45, 0); mane.rotation.z = -0.6; h.add(mane);
    const out = new THREE.Group(); g.rotation.y = 0; const cart = g; cart.position.x = -1.2; out.add(cart); h.position.x = 1.4; out.add(h);
    out.userData.seats = cart.userData.seats.map(s => [s[0] - 1.2, s[1], s[2]]); return out; },
};

// props a character holds or pushes (named in the script)
// ------------------------------------------------------------------ story objects
// Each story can define its own objects (volcano, planet, dinosaur, bell, robot, car...) as a list of basic shapes.
// They come in cast.__objects; a size class makes any units the writer used come out right.
let OBJDEFS = {}, sceneObjs = {};
const OBJ_SIZE = { kecil: 0.55, sedang: 1.3, besar: 3.2, raksasa: 26 };   // small things a bit larger than life: readable on a phone
function shapeMesh(p, outline = 0) {   // one basic shape from a story's own description (objects, extra character parts)
  const n = (p.d || []).map(Number); const a = n[0] || 0.5, b = n[1] || 0.5, c = n[2] || 0.5;
  let geo;
  switch (p.s) {
    case "sphere": geo = new THREE.SphereGeometry(a, 24, 16); break;
    case "cylinder": geo = new THREE.CylinderGeometry(a, n[1] ?? a, n[2] || 1, 24); break;
    case "cone": geo = new THREE.ConeGeometry(a, b, 24); break;
    case "torus": geo = new THREE.TorusGeometry(a, b, 10, 28); break;
    case "capsule": geo = new THREE.CapsuleGeometry(a, b, 6, 16); break;
    default: geo = new THREE.BoxGeometry(a, b, c);
  }
  const col = /^#[0-9a-f]{6}$/i.test(p.c || "") ? p.c : "#bbbbbb";
  let m = new THREE.Mesh(geo, toon(col, p.glow ? { emissive: col, emissiveIntensity: 0.6 } : {}));
  if (outline) m = withOutline(m, outline);
  if (Array.isArray(p.p)) m.position.set(...[0, 1, 2].map(i => Number(p.p[i]) || 0));
  if (Array.isArray(p.r)) m.rotation.set(...[0, 1, 2].map(i => (Number(p.r[i]) || 0) * Math.PI / 180));
  if (Array.isArray(p.sc)) m.scale.set(...[0, 1, 2].map(i => Number(p.sc[i]) || 1));
  return m;
}
function buildObject(id) {
  const d = OBJDEFS[id]; const g = new THREE.Group(); const wrap = new THREE.Group();
  if (!d) return wrap;
  if (VEHICLES[d.model]) {   // a built-in vehicle: real size next to people, riders sit in its seats
    const v = VEHICLES[d.model](/^#[0-9a-f]{6}$/i.test(d.warna || "") ? d.warna : undefined);
    const len = new THREE.Box3().setFromObject(v).getSize(new THREE.Vector3()).x;
    wrap.add(v); wrap.userData = { gerak: d.gerak, objId: id, size: Math.max(2, len), vehicle: d.model, seats: v.userData.seats || [], water: v.userData.water };
    return wrap;
  }
  for (const p of (d.parts || []).slice(0, 60)) g.add(shapeMesh(p));
  const box = new THREE.Box3().setFromObject(g), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const k = (OBJ_SIZE[d.skala] || 1.3) / (Math.max(size.x, size.y, size.z) || 1);
  g.scale.setScalar(k);
  const held = d.skala === "kecil";
  g.position.set(-ctr.x * k, held ? -ctr.y * k : -box.min.y * k, -ctr.z * k);   // held: centred in the hand; else standing on the ground
  wrap.add(g); wrap.userData = { hand: held, gerak: d.gerak, objId: id, size: OBJ_SIZE[d.skala] || 1.3 };
  return wrap;
}
function animateObj(o, t) {
  o.traverse(q => { if (q.userData.globe) q.rotation.y = t * 0.6; if (q.userData.rotor) q.rotation.y = t * 18; if (q.userData.flame) q.scale.y = 1 + Math.sin(t * 30) * 0.15; });
  const m = o.userData.gerak; if (!m || m === "diam") return;
  const g = o.children[0];
  if (m === "putar") g.rotation.y = t * 0.7;
  if (m === "melayang") o.position.y = (o.userData.baseY || 0) + Math.sin(t * 1.6) * 0.15 * o.userData.size;
  if (m === "denyut") o.scale.setScalar(1 + Math.sin(t * 6) * 0.05);
  if (m === "goyang") o.rotation.z = Math.sin(t * 2.2) * 0.08;
  if (m === "maju") { const sp = o.userData.vehicle ? (["pesawat", "kereta", "mobil", "bus", "taksi", "mobil_polisi", "ambulans"].includes(o.userData.vehicle) ? 3.5 : 2.2) : 1.2;
    o.position.x = (o.userData.baseX || 0) + (t - 2) * sp * Math.cos(o.rotation.y); o.position.z = (o.userData.baseZ || 0) - (t - 2) * sp * Math.sin(o.rotation.y);
    o.traverse(q => { if (q.userData.spin) q.rotation.y = -t * sp * 2; }); }
  if (m === "terbang") { o.position.y = (o.userData.baseY || 0) + Math.max(0, t - 1) * 1.4; }   // take off / lift off
}

function makeProp(kind) {
  if (typeof kind === "string" && kind.startsWith("obj:")) return buildObject(kind.slice(4));
  const g = new THREE.Group();
  if (kind === "gerobak") {   // street-food cart, pushed in front
    const body = box(1.5, 0.8, 0.8, toon("#c0392b")); body.position.y = 0.95; g.add(body);
    const glass = box(1.3, 0.55, 0.6, toon("#d6eaf8", { transparent: true, opacity: 0.6 }), 0.015); glass.position.y = 1.55; glass.scale.y = 0.75; g.add(glass);
    const roof = box(1.7, 0.08, 1.0, toon("#f1c40f")); roof.position.y = 1.85; roof.position.x = 0.15; g.add(roof);
    for (const x of [-0.7, 0.7]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.6, 6), toon("#555")); p.position.set(x + 0.15, 1.6, 0.35); g.add(p); }
    for (const z of [-0.45, 0.45]) { const w = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 16), toon("#333")), 0.02); w.rotation.x = Math.PI / 2; w.position.set(0.3, 0.32, z); g.add(w); }
    const handle = box(0.08, 0.08, 0.9, toon("#6d4c41"), 0.01); handle.position.set(-1.0, 1.05, 0); g.add(handle);
    g.userData.push = true; g.userData.offset = 1.45;
  } else if (kind === "sepeda") {
    for (const x of [-0.55, 0.55]) { const w = withOutline(new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.04, 6, 18), toon("#222")), 0.01); w.position.set(x, 0.35, 0); g.add(w); }
    const fr = box(1.1, 0.06, 0.06, toon("#2980b9"), 0.01); fr.position.y = 0.6; g.add(fr); g.userData.push = true; g.userData.offset = 0.6;
  } else {
    const m = { karung: () => {   // burlap sack: woven texture, tied neck, printed label
        const s = new THREE.Group();
        const pts = [[0, -0.3], [0.26, -0.29], [0.33, -0.15], [0.33, 0.08], [0.27, 0.22], [0.12, 0.3], [0.07, 0.33], [0, 0.33]].map(([x, y]) => new THREE.Vector2(x, y));
        const tex = canvasTex(256, 256, (g, w, h) => { g.fillStyle = "#e3d3ad"; g.fillRect(0, 0, w, h);
          for (let i = 0; i < w; i += 6) { g.fillStyle = "rgba(120,95,55,0.25)"; g.fillRect(i, 0, 2, h); g.fillRect(0, i, w, 2); }
          g.fillStyle = "#b03a2e"; g.font = "bold 26px sans-serif"; g.textAlign = "center"; g.fillText("BERAS", w * 0.25, h * 0.55); g.fillRect(w * 0.17, h * 0.59, w * 0.16, 4); });
        s.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 20), toon("#ffffff", { map: tex })));
        const tie = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.022, 6, 14), toon("#7a5a2e")); tie.rotation.x = Math.PI / 2; tie.position.y = 0.3; s.add(tie);
        const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.12, 8), toon("#d8c79e")); tuft.position.y = 0.39; s.add(tuft);
        return s; },
      keranjang: () => { const s = new THREE.Group();
        const tex = canvasTex(256, 128, (g, w, h) => { g.fillStyle = "#b07a3a"; g.fillRect(0, 0, w, h);
          for (let y = 0; y < h; y += 12) for (let x = (y / 12) % 2 * 10; x < w; x += 20) { g.fillStyle = "#8a5a24"; g.fillRect(x, y, 10, 10); } });
        s.add(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.2, 0.3, 16, 1, true), toon("#ffffff", { map: tex, side: THREE.DoubleSide })));
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.025, 6, 20), toon("#7a4f1e")); rim.rotation.x = Math.PI / 2; rim.position.y = 0.15; s.add(rim);
        const h = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.02, 6, 20, Math.PI), toon("#7a4f1e")); h.position.y = 0.15; s.add(h); return s; },
      ember: () => { const s = new THREE.Group();   // tin bucket: ribs, rim, wire handle
        s.add(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.32, 18, 1, true), toon("#9fb4c4", { side: THREE.DoubleSide })));
        const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.16, 18), toon("#7f93a3")); bottom.rotation.x = -Math.PI / 2; bottom.position.y = -0.16; s.add(bottom);
        for (const y of [-0.06, 0.06]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.18 + y * 0.12, 0.012, 6, 20), toon("#7f93a3")); r.rotation.x = Math.PI / 2; r.position.y = y; s.add(r); }
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.018, 6, 22), toon("#c9d6df")); rim.rotation.x = Math.PI / 2; rim.position.y = 0.16; s.add(rim);
        const h = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.01, 6, 20, Math.PI), toon("#555")); h.position.y = 0.16; s.add(h); return s; },
      tas: () => box(0.35, 0.3, 0.12, toon("#5d4037")), buku: () => box(0.3, 0.05, 0.4, toon("#c0392b")),
      payung: () => { const u = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.8, 0.35, 12, 1, true), toon("#8e44ad", { side: THREE.DoubleSide })), 0.02); u.position.y = 0.9; return u; },
      handphone: () => box(0.08, 0.15, 0.02, toon("#111"), 0.005), kotak: () => { const s = new THREE.Group(); s.add(box(0.55, 0.42, 0.4, toon("#c8a165")));   // cardboard box with tape
        const tape = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.425, 0.405), toon("#e8d9a8")); s.add(tape);
        const lbl = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.12), toon("#f5f0e6")); lbl.position.set(0.15, 0.05, 0.201); s.add(lbl); return s; } }[kind];
    if (m) g.add(m());
    g.userData.hand = true;
  }
  return g;
}

function frame(kind, tgt, ang, from) {
  // vertical 9:16 frame: closer than a 16:9 film so people fill the screen (wide shows the place, people about 1/4 of the height)
  const dist = { wide: 10.5, medium: 6.2, two_shot: 7.4, close: 4.0, extreme_close: 3.0 }[kind] || 10.5;
  const lookY = { wide: 2.3, medium: 1.75, two_shot: 1.75, close: 1.95, extreme_close: 2.0 }[kind] || 2.3;
  let h = { wide: 2.6, medium: 2.1, two_shot: 2.2, close: 2.1, extreme_close: 2.05 }[kind] || 2.6;
  if (from === "low") h -= 0.9; if (from === "high") h += 2.5;
  return { dist, lookY, h, ang };
}

window.renderAt = (t, absT) => {
  const dur = shot.duration || 4, k = Math.min(1, t / dur), ke = ease(k);
  updaters.forEach(u => u(t)); animateExtras(t);
  const list = Object.values(actors);
  for (const a of list) animateActor(a, t, k, list);

  const cam = shot.camera || {};
  let kind = cam.shot || "wide", tgt = camTarget(), mv = cam.move || "push_in";
  if (kind === "wide" && !cam.target) tgt.z = Math.min(tgt.z, -0.5);
  let ang = (cam.angle || 0) * Math.PI / 180;
  // dialogue coverage: while someone speaks in a 2+ person shot, cut to an over-the-shoulder on the speaker
  const live = (shot.talk || []).find(w => t >= w.s - 0.15 && t <= w.e + 0.25);
  const sp = live && actors[live.id];
  const partner = sp && list.find(x => x !== sp);
  const io = kind === "insert" && cam.target && sceneObjs[String(cam.target).replace(/^obj:/, "")];
  const ia = kind === "insert" && !io && (actors[cam.target] || list.find(x => x.propObj));
  if (io) {   // close-up of a story object standing in the scene
    const P = io.position.clone(), sz = io.userData.size; if (!io.userData.hand) P.y += sz * 0.5;
    const dd = Math.max(1.7, sz * 2.4) * (1.12 - 0.12 * ke);   // a little above, looking down: no ground-level shots of legs
    camera.position.set(P.x + Math.sin(0.35) * dd, P.y + Math.max(0.55, sz * 0.6), P.z + Math.cos(0.35) * dd); camera.lookAt(P.x, P.y - sz * 0.25, P.z);
  } else if (ia && ia.propObj) {   // close-up of the key object (bell, sack, bucket...): big in frame, slow push in
    const P = new THREE.Vector3(); ia.propObj.getWorldPosition(P);
    if (ia.propObj.userData.push) P.y += 0.9;
    const r = ia.root.rotation.y + 0.35, dd = (ia.propObj.userData.push ? 3.2 : 1.55) * (1.12 - 0.12 * ke);
    camera.position.set(P.x + Math.sin(r) * dd, P.y + 0.75, P.z + Math.cos(r) * dd);
    camera.lookAt(P.x, P.y - 0.38, P.z);   // object sits in the upper middle, clear of the subtitles
  } else if (sp && partner && kind !== "wide" && kind !== "extreme_close" && kind !== "insert" && !cam.no_ots) {
    const P = sp.root.position, Q = partner.root.position;
    const side = Math.sign(Q.x - P.x) || 1, angC = sp.root.rotation.y + side * 0.22, drift = (t - live.s) * 0.05;
    const dd = 4.3 - drift;
    camera.position.set(P.x + Math.sin(angC) * dd, 2.25, P.z + Math.cos(angC) * dd);
    camera.lookAt(P.x, 2.0, P.z);
  } else {
    if (kind === "medium" && list.length >= 2 && !cam.target) kind = "two_shot";
    const f = frame(kind, tgt, ang, cam.from);
    let d = f.dist, h = f.h;
    if (mv === "push_in") d = f.dist * (1.15 - 0.15 * ke);
    if (mv === "pull_out") d = f.dist * (1 + 0.18 * ke);
    if (mv === "orbit") ang += (ke - 0.5) * 0.45;
    if (mv === "pan") tgt.x += (ke - 0.5) * 3;
    if (mv === "dolly") { tgt.x += (ke - 0.5) * 1.2; ang += (ke - 0.5) * 0.15; }
    if (mv === "crane") h += (1 - ke) * 3.5;
    if (mv === "follow") { const w = list.find(x => (x.spec.action || "") === "walk"); if (w) tgt.x = w.root.position.x; }
    if (mv === "static") d += Math.sin(t * 0.5) * 0.08;        // a little handheld breathing
    camera.position.set(tgt.x + Math.sin(ang) * d, h, tgt.z + Math.cos(ang) * d);
    camera.lookAt(tgt.x, f.lookY, tgt.z);
  }
  if (shot.shake) camera.position.x += Math.sin(t * 40) * 0.03;
  renderInked();
  return composite(absT ?? t);
};

// ------------------------------------------------------------------ karaoke subtitles (word by word)
const out2d = document.createElement("canvas"); out2d.width = W; out2d.height = H;
const g2 = out2d.getContext("2d");
let SUBS = [];   // [{w, s, e}] absolute seconds, grouped into lines of <= 4 words
window.setSubs = (words) => {
  SUBS = []; let line = [];
  words.forEach((wd, i) => { line.push(wd); const end = /[.!?,;:]$/.test(wd.w) || line.length >= 2 || i === words.length - 1;
    if (end) { SUBS.push(line); line = []; } });
};
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function composite(T) {
  g2.drawImage(renderer.domElement, 0, 0);
  const line = SUBS.find(l => T >= l[0].s - 0.05 && T < l[l.length - 1].e + 0.15);
  if (line) {
    let fs = Math.round(W * 0.088), widths, total, gap, padX, padY;
    for (;;) {
      g2.font = `900 ${fs}px "Nunito","Poppins","DejaVu Sans",sans-serif`;
      gap = fs * 0.3; padX = fs * 0.22; padY = fs * 0.16;
      widths = line.map(l => g2.measureText(l.w).width);
      total = widths.reduce((a, b) => a + b, 0) + gap * (line.length - 1) + padX * 2;
      if (total <= W * 0.88 || fs <= W * 0.036) break;
      fs -= 2;
    }
    total -= padX * 2;
    let x = (W - total) / 2; const y = H * 0.7;
    line.forEach((wd, i) => {
      const active = T >= wd.s && T < wd.e + 0.02;
      // big white words with a thick dark edge (no box); the word being spoken turns yellow (blue for a character's line)
      g2.lineJoin = "round"; g2.lineWidth = fs * 0.24; g2.strokeStyle = "#141826"; g2.strokeText(wd.w, x, y);
      g2.fillStyle = active ? (wd.d ? "#9fdcff" : "#ffd84a") : "#ffffff"; g2.fillText(wd.w, x, y);
      x += widths[i] + gap;
    });
  }
  return out2d.toDataURL("image/jpeg", 0.95);
}
window.STUDIO_READY = true;
