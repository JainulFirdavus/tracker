// Watch faces and the welcome logo for JS Buddy.
// Built-in faces live in assets/watchfaces (faces.json + 240x240 PNGs, made by
// deskbot/firmware/tools/make_watchfaces.py). You can also upload any PNG/JPEG picture.
//
// Device formats (see firmware include/watchfaces.h):
//   face "BWF1": "BWF1", u16 jsonLength, json, 240*240 RGB565 (little endian)
//   logo "BLG1": "BLG1", u16 width, u16 height, width*height RGB565
const fs = require("node:fs");
const path = require("node:path");

const FACE_SIZE = 240;
const LOGO_MAX = 120;
const LAYOUTS = ["analog", "digital", "digital-top", "minimal", "flip"];

function electronImage() {
  try {
    return require("electron").nativeImage ?? null;
  } catch {
    return null;
  }
}

function loadImage(buffer) {
  const nativeImage = electronImage();
  if (!nativeImage) throw new Error("Image conversion needs the MJ Pluse app (Electron).");
  if (buffer.subarray(0, 4).toString("latin1") === "GIF8") {  // GIF: use its first frame
    const { GifReader } = require("omggif");
    const reader = new GifReader(new Uint8Array(buffer));
    const rgba = new Uint8Array(reader.width * reader.height * 4);
    reader.decodeAndBlitFrameRGBA(0, rgba);
    const bgra = Buffer.alloc(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      bgra[i] = rgba[i + 2]; bgra[i + 1] = rgba[i + 1]; bgra[i + 2] = rgba[i]; bgra[i + 3] = rgba[i + 3];
    }
    return nativeImage.createFromBitmap(bgra, { width: reader.width, height: reader.height });
  }
  const image = nativeImage.createFromBuffer(buffer);
  if (image.isEmpty()) throw new Error("That file isn't a PNG, JPEG or GIF picture.");
  return image;
}

// BGRA bitmap -> RGB565 little endian, composited over a background colour
function toRgb565(bitmap, width, height, background = [0, 0, 0]) {
  const out = Buffer.alloc(width * height * 2);
  for (let i = 0; i < width * height; i++) {
    const a = bitmap[i * 4 + 3] / 255;
    const r = Math.round(bitmap[i * 4 + 2] * a + background[0] * (1 - a));
    const g = Math.round(bitmap[i * 4 + 1] * a + background[1] * (1 - a));
    const b = Math.round(bitmap[i * 4] * a + background[2] * (1 - a));
    out.writeUInt16LE(((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3), i * 2);
  }
  return out;
}

function hexColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(value ?? "") ? value.toLowerCase() : fallback;
}

function faceSettings(input) {
  const name = String(input.name ?? "").trim().slice(0, 30) || "My face";
  return {
    name,
    layout: LAYOUTS.includes(input.layout) ? input.layout : "analog",
    accent: hexColor(input.accent, "#ff9500"),
    text: hexColor(input.text, "#ffffff"),
    weather: input.weather !== false && input.weather !== "false",
    reminder: input.reminder !== false && input.reminder !== "false",
    seconds: input.seconds !== false && input.seconds !== "false",
  };
}

function faceId(name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20);
  return slug || `face-${Date.now().toString(36)}`;
}

// Any picture -> centre square crop -> 240x240 -> BWF1
function encodeFace(imageBuffer, settings) {
  let image = loadImage(imageBuffer);
  const { width, height } = image.getSize();
  const side = Math.min(width, height);
  image = image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side })
    .resize({ width: FACE_SIZE, height: FACE_SIZE, quality: "best" });
  const pixels = toRgb565(image.toBitmap(), FACE_SIZE, FACE_SIZE);
  const json = Buffer.from(JSON.stringify(settings));
  const header = Buffer.alloc(6);
  header.write("BWF1", 0, "ascii");
  header.writeUInt16LE(json.length, 4);
  return Buffer.concat([header, json, pixels]);
}

// Any picture -> fits in 120x120 (aspect kept) -> BLG1
function encodeLogo(imageBuffer) {
  let image = loadImage(imageBuffer);
  const { width, height } = image.getSize();
  const scale = Math.min(LOGO_MAX / width, LOGO_MAX / height, 1);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  image = image.resize({ width: w, height: h, quality: "best" });
  const header = Buffer.alloc(8);
  header.write("BLG1", 0, "ascii");
  header.writeUInt16LE(w, 4);
  header.writeUInt16LE(h, 6);
  return Buffer.concat([header, toRgb565(image.toBitmap(), w, h)]);
}

function createWatchfaces(assetDir) {
  const manifestFile = path.join(assetDir, "faces.json");
  function builtins() {
    try {
      return JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    } catch {
      return [];
    }
  }
  function previewFile(id) {
    const face = builtins().find((item) => item.id === id);
    return face ? path.join(assetDir, path.basename(face.file)) : null;
  }
  function builtinPackage(id) {
    const face = builtins().find((item) => item.id === id);
    if (!face) throw new Error("Unknown watch face.");
    return { id: face.id, data: encodeFace(fs.readFileSync(previewFile(id)), faceSettings(face)) };
  }
  function uploadPackage(imageBuffer, input) {
    const settings = faceSettings(input);
    return { id: faceId(settings.name), data: encodeFace(imageBuffer, settings) };
  }
  return { builtins, previewFile, builtinPackage, uploadPackage, logoPackage: encodeLogo };
}

module.exports = { createWatchfaces, faceSettings, faceId, toRgb565, LAYOUTS };
