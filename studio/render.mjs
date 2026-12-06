// Render shots to an mp4 (no audio): node render.mjs shots.json cast.json out.mp4 [fps] [width] [height] [subs.json]
import { chromium } from "playwright-core";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [shotsFile, castFile, out, fpsArg, wArg, hArg] = process.argv.slice(2);
const shots = JSON.parse(fs.readFileSync(shotsFile, "utf8"));
const cast = JSON.parse(fs.readFileSync(castFile, "utf8"));
const FPS = Number(fpsArg || 24), W = Number(wArg || 1080), H = Number(hArg || 1920);

const files = {
  "/index.html": [path.join(here, "page/index.html"), "text/html"],
  "/studio.js": [path.join(here, "page/studio.js"), "text/javascript"],
  "/three.module.js": [path.join(here, "node_modules/three/build/three.module.js"), "text/javascript"],
  "/three.core.js": [path.join(here, "node_modules/three/build/three.core.js"), "text/javascript"],
};
const server = http.createServer((req, res) => {
  const f = files[req.url.split("?")[0]];
  if (!f || !fs.existsSync(f[0])) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": f[1] }); fs.createReadStream(f[0]).pipe(res);
}).listen(0);
const port = server.address().port;

const exe = process.env.CHROME_PATH || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on("console", m => { if (m.type() === "error") console.error("[page]", m.text()); });
page.on("pageerror", e => console.error("[page]", e.message));
await page.addInitScript(([w, h]) => { window.STUDIO_W = w; window.STUDIO_H = h; }, [W, H]);
await page.goto(`http://127.0.0.1:${port}/index.html`);
await page.waitForFunction(() => window.STUDIO_READY === true, null, { timeout: 60000 });

const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", out], { stdio: ["pipe", "inherit", "inherit"] });

const subsFile = process.argv[8];
if (subsFile) await page.evaluate(w => window.setSubs(w), JSON.parse(fs.readFileSync(subsFile, "utf8")));
const t0 = Date.now(); let frames = 0; let abs = 0;
// optional split: PART_I of PART_N, contiguous shot ranges with about equal frame counts
const PI = Number(process.env.PART_I ?? -1), PN = Number(process.env.PART_N ?? 0);
const counts = shots.map(s => Math.round((s.duration || 4) * FPS)), totalF = counts.reduce((a, b) => a + b, 0);
let acc = 0; const owner = counts.map(c => { const mid = acc + c / 2; acc += c; return PN ? Math.min(PN - 1, Math.floor(mid / totalF * PN)) : 0; });
for (const [si, shot] of shots.entries()) {
  if (PN && owner[si] !== PI) { abs += counts[si] / FPS; continue; }
  await page.evaluate(([s, c]) => window.setupShot(s, c), [shot, cast]);
  const n = Math.round((shot.duration || 4) * FPS);
  for (let i = 0; i < n; i++) {
    const url = await page.evaluate(([t, a]) => window.renderAt(t, a), [i / FPS, abs + i / FPS]);
    const buf = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once("drain", r));
    frames++;
  }
  abs += n / FPS;
}
ff.stdin.end();
await new Promise(r => ff.on("close", r));
await browser.close(); server.close();
console.log(`${frames} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
