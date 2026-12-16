#!/usr/bin/env node
// Records docs/images/demo.gif, the short clip at the top of the README: the real app, built and served
// locally, being typed into by a headless browser. The frames are encoded into a GIF in plain JavaScript,
// so no ffmpeg is needed. Needs a local Chrome or Chromium (see test/browser.mjs).
//   npm run demo
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import gifenc from "gifenc";
const { GIFEncoder, quantize, applyPalette } = gifenc;
import { build } from "./build.mjs";
import { serve } from "./serve.mjs";
import { launch } from "../test/browser.mjs";

const root = path.dirname(import.meta.dirname);
const out = path.join(root, "docs", "images");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await build();
const { server, url } = await serve({ port: 0 });
const browser = await launch();
try {
  const frames = fs.mkdtempSync(path.join(os.tmpdir(), "mde-gif-"));
  const page = await browser.newPage();
  await page.setViewport({ width: 880, height: 560, deviceScaleFactor: 1 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await page.evaluateOnNewDocument(() => localStorage.setItem("mde:settings", JSON.stringify({ theme: "light", headingFont: "serif", textFont: "sans", wide: false, spellcheck: false })));
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => document.body.classList.contains("is-ready"));
  await page.evaluate(() => window.__editor.app.openText("", "launch-notes.md"));
  await sleep(500);
  await page.addStyleTag({ content: ".ProseMirror{caret-color:#2a78d6 !important}" });
  await page.evaluate(() => window.__editor.view.focus());
  let n = 0;
  const frame = async (hold = 1) => { const buf = await page.screenshot(); for (let i = 0; i < hold; i++) fs.writeFileSync(path.join(frames, String(n++).padStart(4, "0") + ".png"), buf); };
  const type = async (text, every = 2) => { let i = 0; for (const ch of text) { await page.keyboard.type(ch, { delay: 10 }); if (++i % every === 0) await frame(); } await frame(); };
  const enter = () => page.keyboard.press("Enter");
  const click = (text, sel = "button, [role=menuitem]") => page.evaluate((t, s) => { const el = [...document.querySelectorAll(s)].find((b) => b.offsetParent && b.textContent.trim().startsWith(t)); if (el) el.click(); }, text, sel);

  await frame(8);
  await type("# Launch notes"); await enter(); await frame(5);
  await type("Type Markdown and it formats as you go. ", 3);
  await type("**Bold**", 3); await type(" and "); await type("*italic*", 3); await type(" just work."); await enter(); await frame(5);
  await type("- [ ] Write the draft", 3); await enter(); await type("Add the equation", 3); await enter(); await enter(); await frame(4);
  await type("Energy: $E = mc^2$ ", 2); await frame(10); await enter();
  await type("/", 1); await frame(5); await type("dia", 1); await frame(10); await enter();
  await sleep(1200); await frame(14);
  await click("", "[aria-label=Theme], [data-tip=Theme]"); await sleep(300); await frame(5);
  await click("Dark"); await sleep(600); await frame(12);
  await click("Export", ".tb-export"); await sleep(400); await frame(14);

  // Encode in plain JavaScript (no ffmpeg needed): identical neighbouring frames are merged into one frame
  // with a longer delay, and one palette is shared by all frames to keep the file small.
  const files = fs.readdirSync(frames).sort().map((n) => PNG.sync.read(fs.readFileSync(path.join(frames, n))));
  const sample = Buffer.concat(files.filter((_, i) => i % 12 === 0).map((p) => p.data));
  const palette = quantize(sample, 128);
  const gifFile = new GIFEncoder();
  let last = null, run = 0, wrote = false;
  const flush = () => {
    if (!last) return;
    // the first frame carries the shared palette; later frames reuse it
    gifFile.writeFrame(applyPalette(last.data, palette), last.width, last.height, { palette: wrote ? undefined : palette, delay: run * 83 });
    wrote = true;
  };
  for (const p of files) {
    if (last && Buffer.compare(last.data, p.data) === 0) { run++; continue; }
    flush(); last = p; run = 1;
  }
  flush();
  gifFile.finish();
  const gif = path.join(out, "demo.gif");
  fs.writeFileSync(gif, gifFile.bytes());
  fs.rmSync(frames, { recursive: true, force: true });
  console.log("wrote docs/images/demo.gif:", (fs.statSync(gif).size / 1048576).toFixed(1) + " MB,", n, "frames");
} finally {
  await browser.close();
  server.close();
}
