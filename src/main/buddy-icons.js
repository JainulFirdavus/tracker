// Turns the reminder artwork MJ Pluse uses for its laptop popups (animated GIFs, or PNG/JPEG)
// into small animated icons for the JS Buddy desk gadget.
//
// Output format "BIC1" (little endian), understood by the buddy firmware (src/icons.cpp):
//   "BIC1", u16 width, u16 height, u16 frameCount, u16 delayMs[frameCount],
//   then frameCount * width * height RGB565 pixels.
const fs = require("fs");
const path = require("path");
const { GifReader } = require("omggif");

const SIZE = 68;          // pixels; shown in a round badge on the 240x240 screen
const MAX_FRAMES = 30;    // keeps each icon under ~300 KB
const BACKGROUND = [24, 32, 44];  // what transparent pixels become (dark badge)

const cache = new Map();  // file -> { mtimeMs, key, buffer }

// Box-filter a full RGBA frame down to SIZE x SIZE RGB (composited over BACKGROUND).
function downscale(rgba, width, height) {
  const out = new Uint8Array(SIZE * SIZE * 3);
  const sx = width / SIZE, sy = height / SIZE;
  for (let oy = 0; oy < SIZE; oy++) {
    const y0 = Math.floor(oy * sy), y1 = Math.max(y0 + 1, Math.floor((oy + 1) * sy));
    for (let ox = 0; ox < SIZE; ox++) {
      const x0 = Math.floor(ox * sx), x1 = Math.max(x0 + 1, Math.floor((ox + 1) * sx));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4, alpha = rgba[i + 3];
          r += rgba[i] * alpha; g += rgba[i + 1] * alpha; b += rgba[i + 2] * alpha; a += alpha; n++;
        }
      }
      const coverage = a / (n * 255);
      const o = (oy * SIZE + ox) * 3;
      for (const [k, sum] of [[0, r], [1, g], [2, b]]) {
        const colour = a ? sum / a : 0;
        out[o + k] = Math.round(colour * coverage + BACKGROUND[k] * (1 - coverage));
      }
    }
  }
  return out;
}

function decodeGif(data) {
  const reader = new GifReader(new Uint8Array(data));
  const { width, height } = reader;
  const count = reader.numFrames();
  const step = Math.max(1, Math.ceil(count / MAX_FRAMES));
  const canvas = new Uint8Array(width * height * 4);  // starts fully transparent
  const frames = [];
  let delay = 0;
  for (let i = 0; i < count; i++) {
    const info = reader.frameInfo(i);
    const saved = info.disposal === 3 ? canvas.slice() : null;
    reader.decodeAndBlitFrameRGBA(i, canvas);
    delay += (info.delay < 2 ? 10 : info.delay) * 10;  // centiseconds -> ms (browsers treat 0/1 as 10)
    if (i % step === step - 1 || i === count - 1) {
      frames.push({ rgb: downscale(canvas, width, height), delay });
      delay = 0;
    }
    if (info.disposal === 2) {  // restore to background: clear this frame's area
      for (let y = info.y; y < info.y + info.height; y++) canvas.fill(0, (y * width + info.x) * 4, (y * width + info.x + info.width) * 4);
    } else if (saved) {
      canvas.set(saved);
    }
  }
  return frames;
}

function decodeStill(file) {
  let nativeImage;
  try {
    ({ nativeImage } = require("electron"));
  } catch {
    return null;
  }
  if (!nativeImage) return null;
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();  // BGRA
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = bitmap[i * 4 + 2];
    rgba[i * 4 + 1] = bitmap[i * 4 + 1];
    rgba[i * 4 + 2] = bitmap[i * 4];
    rgba[i * 4 + 3] = bitmap[i * 4 + 3];
  }
  return [{ rgb: downscale(rgba, width, height), delay: 1000 }];
}

function pack(frames) {
  const header = 10 + frames.length * 2;
  const buffer = Buffer.alloc(header + frames.length * SIZE * SIZE * 2);
  buffer.write("BIC1", 0, "ascii");
  buffer.writeUInt16LE(SIZE, 4);
  buffer.writeUInt16LE(SIZE, 6);
  buffer.writeUInt16LE(frames.length, 8);
  frames.forEach((frame, i) => buffer.writeUInt16LE(Math.min(65535, Math.max(20, frame.delay)), 10 + i * 2));
  let offset = header;
  for (const { rgb } of frames) {
    for (let p = 0; p < SIZE * SIZE; p++) {
      const r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2];
      buffer.writeUInt16LE(((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3), offset);
      offset += 2;
    }
  }
  return buffer;
}

// Returns { key, buffer } for an artwork file, or null if it can't be read. Cached until the file changes.
function encodeIcon(file) {
  if (!file || !fs.existsSync(file)) return null;
  const { mtimeMs } = fs.statSync(file);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === mtimeMs) return hit;
  const frames = /\.gif$/i.test(file) ? decodeGif(fs.readFileSync(file)) : decodeStill(file);
  if (!frames?.length) return null;
  const key = `${path.basename(file).slice(0, 28)}-${Math.round(mtimeMs % 1e9).toString(36)}`;
  const entry = { mtimeMs, key, buffer: pack(frames) };
  cache.set(file, entry);
  return entry;
}

module.exports = { encodeIcon, SIZE, MAX_FRAMES };
