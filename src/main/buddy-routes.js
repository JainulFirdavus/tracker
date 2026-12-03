// Dashboard API for the JS Buddy page: /api/buddy/*
// The browser only talks to this local server; the server talks to the buddy with its token,
// so the token never reaches the browser and there are no cross-origin problems.
const fs = require("node:fs");
const { Readable } = require("node:stream");

const MOODS = ["neutral", "happy", "sad", "angry", "surprised", "sleepy", "thinking", "love", "laugh", "cry", "wink", "dizzy", "cool", "shy", "suspicious", "excited", "gift", "spooky"];
const SCREENS = ["face", "analog", "reminders", "weather", "stats"];

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Request is too large."), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  try {
    return JSON.parse((await readBody(req, 16384)).toString("utf8") || "{}");
  } catch (error) {
    if (error.status) throw error;
    throw Object.assign(new Error("Send valid JSON."), { status: 400 });
  }
}

function offline(error) {
  const reason = error?.name === "TimeoutError" ? "it didn't answer in time" : error?.message || "unknown error";
  return Object.assign(new Error(`Can't reach JS Buddy (${reason}). Check it's powered on and on the same WiFi.`), { status: 502 });
}

// Forward a request to the buddy and relay its JSON answer.
async function relay(buddy, json, pathname, options = {}) {
  let response;
  try {
    response = await buddy.device(pathname, options);
  } catch (error) {
    throw offline(error);
  }
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { error: text || `HTTP ${response.status}` }; }
  if (response.status === 401) data = { error: "JS Buddy rejected the token. Set the same token as DEVICE_TOKEN in the firmware." };
  if (response.status === 404) data = { error: "This buddy firmware doesn't support that yet. Install the latest firmware below." };
  return json(response.ok ? 200 : response.status === 401 ? 401 : 502, data);
}

/**
 * Handles /api/buddy/* requests. Returns true when the route was handled.
 * sameOrigin: the request came from the dashboard page itself (CSRF protection for writes).
 */
async function handleBuddyRoute({ req, res, route, json, buddy, sameOrigin, reminders, watchfaces, weather, onConfig }) {
  if (!route.startsWith("/api/buddy/")) return false;
  if (!buddy) return json(503, { error: "JS Buddy integration is unavailable." }), true;
  const name = route.slice("/api/buddy/".length);
  const isJson = req.headers["content-type"]?.split(";")[0].trim() === "application/json";
  const write = req.method !== "GET";
  const binaryUpload = ["firmware", "watchfaces/upload", "logo"].includes(name);
  if (write && !(sameOrigin && (isJson || binaryUpload))) {
    json(403, { error: "Changes must come from the local dashboard." });
    return true;
  }

  try {
    if (req.method === "GET" && name === "config") return json(200, buddy.publicConfig()), true;
    if (req.method === "PUT" && name === "config") {
      const saved = buddy.saveConfig(await readJson(req));
      onConfig?.(saved);  // e.g. restart the weather-show timer
      return json(200, saved), true;
    }
    if (req.method === "POST" && name === "weather-show") {
      const current = weather ? (await weather.refresh()) ?? (await weather.current()).weather : null;
      if (!current) return json(502, { error: "No weather yet - check Settings → Connected services." }), true;
      const shown = await buddy.pushWeather(current, { show: buddy.publicConfig().weatherShowSeconds });
      return json(shown ? 200 : 502, shown ? { ok: true, scene: current.description } : { error: "JS Buddy didn't answer. Is the WiFi connection on and the firmware up to date?" }), true;
    }
    if (req.method === "GET" && name === "firmware-file") return json(200, buddy.firmwareInfo()), true;
    // ---- watch faces + welcome screen
    if (req.method === "GET" && name === "watchfaces") {
      const builtins = (watchfaces?.builtins() ?? []).map(({ file, ...face }) => ({ ...face, preview: `/api/buddy/watchface-preview?id=${face.id}` }));
      let device = null, deviceError = "";
      try { device = await buddy.faceAction("list"); } catch (error) { deviceError = error.message; }
      return json(200, { builtins, device, deviceError }), true;
    }
    if (req.method === "GET" && name === "watchface-preview") {
      const id = new URL(req.url, "http://x").searchParams.get("id") ?? "";
      const file = /^[a-z0-9-]{1,30}$/.test(id) ? watchfaces?.previewFile(id) : null;
      if (!file) return json(404, { error: "No such watch face." }), true;
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(await fs.promises.readFile(file));
      return true;
    }
    if (req.method === "POST" && name === "watchfaces/install") {
      const { id } = await readJson(req);
      return json(200, await buddy.installFace(watchfaces.builtinPackage(id))), true;
    }
    if (req.method === "POST" && name === "watchfaces/upload") {
      const params = Object.fromEntries(new URL(req.url, "http://x").searchParams);
      const image = await readBody(req, 8 * 1024 * 1024);
      let pkg;
      try { pkg = watchfaces.uploadPackage(image, params); } catch (error) { return json(400, { error: error.message }), true; }
      return json(200, await buddy.installFace(pkg)), true;
    }
    if (req.method === "POST" && (name === "watchfaces/select" || name === "watchfaces/delete")) {
      const { id } = await readJson(req);
      return json(200, await buddy.faceAction(name.split("/")[1], String(id ?? ""))), true;
    }
    if (req.method === "POST" && name === "logo") {
      const image = await readBody(req, 8 * 1024 * 1024);
      let logo;
      try { logo = watchfaces.logoPackage(image); } catch (error) { return json(400, { error: error.message }), true; }
      await buddy.uploadLogo(logo);
      return json(200, await buddy.faceAction("preview-welcome")), true;
    }
    if (req.method === "DELETE" && name === "logo") return json(200, await buddy.faceAction("delete-logo")), true;
    if (req.method === "POST" && name === "welcome") {
      const { title, name: buddyName } = await readJson(req);
      const clean = (v) => String(v ?? "").trim().slice(0, 24);
      await relay(buddy, () => {}, "/settings", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ welcome_title: clean(title), welcome_name: clean(buddyName) }),
      });
      return json(200, await buddy.faceAction("preview-welcome")), true;
    }
    if (req.method === "GET" && name === "styles") return json(200, buddy.stylesFor(reminders?.() ?? [])), true;
    if (req.method === "POST" && name === "test-reminder") {
      const { id } = await readJson(req);
      const reminder = id === "events"
        ? { id: "event-test", name: "Task reminder", title: "Team sync", message: "This is how tasks and meetings look." }
        : (reminders?.() ?? []).find((item) => item.id === id);
      if (!reminder) return json(400, { error: "Choose a reminder to test." }), true;
      const sent = await buddy.notify(reminder, { event: id === "events", isTest: true });
      return json(sent ? 200 : 502, sent ? { ok: true } : { error: "JS Buddy didn't take the reminder. Is it online, with WiFi connection enabled?" }), true;
    }

    if (req.method === "GET" && name === "status") return await relay(buddy, json, "/status"), true;
    if (req.method === "GET" && name === "weather") return await relay(buddy, json, "/weather"), true;
    if (req.method === "GET" && name === "settings") return await relay(buddy, json, "/settings"), true;
    if (req.method === "PUT" && name === "settings") {
      const input = await readJson(req);
      return await relay(buddy, json, "/settings", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      }), true;
    }

    if (req.method === "POST" && name === "face") {
      const { mood, seconds = 0 } = await readJson(req);
      if (!MOODS.includes(mood)) return json(400, { error: "Choose a mood." }), true;
      const secs = Math.max(0, Math.min(3600, Math.round(Number(seconds) || 0)));
      return await relay(buddy, json, `/face?mood=${mood}&seconds=${secs}&peek=1`, { method: "POST" }), true;
    }
    if (req.method === "POST" && name === "say") {
      const { text, seconds = 20 } = await readJson(req);
      if (typeof text !== "string" || !text.trim() || text.length > 300) return json(400, { error: "Type a message (up to 300 characters)." }), true;
      const secs = Math.max(1, Math.min(600, Math.round(Number(seconds) || 20)));
      return await relay(buddy, json, `/say?seconds=${secs}`, {
        method: "POST", headers: { "Content-Type": "text/plain" }, body: text.trim(),
      }), true;
    }
    if (req.method === "POST" && name === "music") {
      const { playing, title = "" } = await readJson(req);
      if (buddy.publicConfig().enabled === false) return json(200, { ok: false, skipped: "WiFi connection is off" }), true;
      const query = new URLSearchParams({ state: playing ? "play" : "stop", title: String(title).slice(0, 60) });
      return await relay(buddy, json, `/music?${query}`, { method: "POST", timeoutMs: 3000 }), true;
    }
    if (req.method === "POST" && name === "screen") {
      const { screen } = await readJson(req);
      if (!SCREENS.includes(screen)) return json(400, { error: "Choose a screen." }), true;
      return await relay(buddy, json, `/screen?name=${screen}`, { method: "POST" }), true;
    }
    if (req.method === "POST" && name === "led") {
      const { on = true, r, g, b } = await readJson(req);
      const c = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
      return await relay(buddy, json, `/led?on=${on ? 1 : 0}&r=${c(r)}&g=${c(g)}&b=${c(b)}`, { method: "POST" }), true;
    }

    if (req.method === "GET" && name === "capture") {
      let response;
      try {
        response = await buddy.device("/capture", { timeoutMs: 15000 });
      } catch (error) {
        throw offline(error);
      }
      if (!response.ok) return json(502, { error: `Camera error (HTTP ${response.status}).` }), true;
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      res.end(Buffer.from(await response.arrayBuffer()));
      return true;
    }
    if (req.method === "GET" && name === "stream") {
      const controller = new AbortController();
      req.on("close", () => controller.abort());  // viewer left: stop pulling from the buddy
      let response;
      try {
        response = await fetch(buddy.streamUrl(), { signal: controller.signal });
      } catch (error) {
        throw offline(error);
      }
      if (!response.ok || !response.body) return json(502, { error: `Live view unavailable (HTTP ${response.status}).` }), true;
      res.writeHead(200, { "Content-Type": response.headers.get("content-type") || "multipart/x-mixed-replace;boundary=frame" });
      Readable.fromWeb(response.body).on("error", () => res.destroy()).pipe(res);
      return true;
    }

    if (req.method === "POST" && name === "firmware") {
      let firmware;
      if (isJson) {  // {"source":"build"}: the configured firmware.bin
        const { source } = await readJson(req);
        const info = buddy.firmwareInfo();
        if (source !== "build" || !info.exists) return json(400, { error: "Set the firmware.bin path first, and build the firmware." }), true;
        firmware = await fs.promises.readFile(info.path);
      } else if (req.headers["content-type"]?.split(";")[0].trim() === "application/octet-stream") {
        firmware = await readBody(req, 7 * 1024 * 1024);
      } else {
        return json(400, { error: "Upload a .bin file." }), true;
      }
      try {
        const result = await buddy.installFirmware(firmware);
        return json(200, { ...result, bytes: firmware.length }), true;
      } catch (error) {
        if (error.name === "TimeoutError" || error.cause) throw offline(error);
        return json(400, { error: error.message }), true;
      }
    }
    return json(404, { error: "Unknown JS Buddy action." }), true;
  } catch (error) {
    if (!res.headersSent) json(error.status ?? 500, { error: error.message });
    return true;
  }
}

module.exports = { handleBuddyRoute, MOODS, SCREENS };
