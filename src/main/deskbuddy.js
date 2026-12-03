// JS Buddy bridge: mirrors every reminder MJ Pluse shows onto the JS Buddy desk gadget
// (ESP32 with a round screen) over the local network, and keeps its watch faces updated
// with the upcoming reminders (POST /upcoming every 20 s).
//
// Settings live in deskbuddy.json next to config.json (created on first run) and are re-read
// whenever the file changes, so no restart is needed:
//   enabled      true/false
//   url          the buddy's address, e.g. http://192.168.100.181
//   token        DEVICE_TOKEN from the buddy firmware (include/secrets.h)
//   showSeconds  how long the reminder stays on the buddy's screen (tap IO0 = done)
//   types        optional per-reminder icon override, e.g. { "my-reminder-id": "water" }
//                icons: water, eye, move, task, generic
//   faceCycleMoods / faceCycleSeconds  rotate the chosen expressions with the clock
//   firmwareFile path of the buddy's firmware.bin for "Install latest build" in the dashboard
// All of these can be edited on the dashboard's JS Buddy page.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encodeIcon } = require('./buddy-icons');

const DEFAULTS = {
  enabled: true,
  url: 'http://192.168.100.181',
  token: 'change-me-123',
  showSeconds: 60,
  types: {},
  firmwareFile: '',
  weatherShowMinutes: 15,  // play the animated weather on the buddy every N minutes (0 = off)
  weatherShowSeconds: 12,
  faceCycleMoods: [],      // expressions to rotate with the clock (empty = off)
  faceCycleSeconds: 30,    // face for N s, then the clock for N s, then the next face... (0 = off)
  reminderStyles: {}  // per reminder: { look: 'artwork'|'face', mood, seconds, led: '' | '#rrggbb' }
};
const MOODS = ['neutral', 'happy', 'sad', 'angry', 'surprised', 'sleepy', 'thinking', 'love', 'laugh', 'cry', 'wink', 'dizzy', 'cool', 'shy', 'suspicious', 'excited', 'gift', 'spooky'];
const DEFAULT_MOOD = { water: 'happy', eye: 'surprised', move: 'happy', task: 'thinking', generic: 'surprised' };

// How a reminder looks on the buddy (saved choice, or a sensible default)
function styleFor(reminder, kind, saved = {}, showSeconds = 60) {
  const style = saved[reminder.id] ?? (reminder.id?.startsWith('event-') ? saved.events : undefined) ?? {};
  return {
    look: style.look === 'face' || style.look === 'artwork' ? style.look : (reminder.icon ? 'artwork' : 'face'),
    mood: MOODS.includes(style.mood) ? style.mood : DEFAULT_MOOD[kind] ?? 'happy',
    seconds: Number.isInteger(style.seconds) ? style.seconds : showSeconds,
    led: /^#[0-9a-f]{6}$/i.test(style.led ?? '') ? style.led : ''  // LED blink is off unless chosen
  };
}

function validateStyles(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Reminder styles must be an object.');
  const out = {};
  for (const [id, style] of Object.entries(input).slice(0, 50)) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || !style || typeof style !== 'object') throw new Error('Invalid reminder style.');
    if (!['artwork', 'face'].includes(style.look)) throw new Error('Look must be artwork or face.');
    if (!MOODS.includes(style.mood)) throw new Error('Choose a face for every reminder.');
    if (!Number.isInteger(style.seconds) || style.seconds < 3 || style.seconds > 3600) throw new Error('Show reminders for 3-3600 seconds.');
    if (style.led && !/^#[0-9a-f]{6}$/i.test(style.led)) throw new Error('Choose an LED colour or leave it off.');
    out[id] = { look: style.look, mood: style.mood, seconds: style.seconds, led: style.led || '' };
  }
  return out;
}

// multipart/form-data body with one file field (what the ESP32 WebServer streams to flash/PSRAM)
function multipart(buffer, filename) {
  const boundary = `----jsbuddy${crypto.randomBytes(8).toString('hex')}`;
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
    'Content-Type: application/octet-stream\r\n\r\n');
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, buffer, tail]), type: `multipart/form-data; boundary=${boundary}` };
}
const KINDS = ['water', 'eye', 'move', 'task', 'generic'];

// Pick the buddy icon from the reminder's id / name / icon file.
function kindFor(reminder, isEvent, overrides = {}) {
  if (KINDS.includes(overrides[reminder.id])) return overrides[reminder.id];
  if (isEvent) return 'task';
  const text = `${reminder.id} ${reminder.name} ${reminder.icon ?? ''}`.toLowerCase();
  if (/water|hydrat|drink/.test(text)) return 'water';
  if (/eye|20-20/.test(text)) return 'eye';
  if (/stand|stretch|walk|move|activity|exercise|posture/.test(text)) return 'move';
  if (/task|meeting|todo|checklist|calendar/.test(text)) return 'task';
  return 'generic';
}

// Seconds until the next "HH:MM" slot of a daily reminder (local time).
function nextDailySeconds(times, now) {
  let best = null;
  for (const time of times ?? []) {
    const [h, m] = time.split(':').map(Number);
    const at = new Date(now);
    at.setHours(h, m, 0, 0);
    if (at.getTime() <= now) at.setDate(at.getDate() + 1);
    const seconds = Math.round((at.getTime() - now) / 1000);
    if (best === null || seconds < best) best = seconds;
  }
  return best;
}

// What the buddy's watch faces count down to: activity reminders, daily reminders and
// planner tasks/meetings due in the next 24 h. Soonest first, at most 6.
function upcomingReminders(scheduler, planner, now, overrides = {}) {
  const items = [];
  for (const state of scheduler?.states ?? []) {
    const reminder = state.reminder;
    if (reminder.enabled === false) continue;
    const base = { id: reminder.id, title: reminder.name || reminder.title, type: kindFor(reminder, false, overrides) };
    if (reminder.schedule === 'daily') {
      const seconds = nextDailySeconds(reminder.times, now);
      if (seconds === null) continue;
      items.push({ ...base, in: seconds, every: Math.round(86400 / reminder.times.length), paused: false });
    } else {
      const every = Math.round(reminder.intervalMinutes * 60);
      items.push({
        ...base,
        in: Math.max(0, Math.ceil((every * 1000 - state.activeMs) / 1000)),
        every,
        paused: !scheduler.canNotify(reminder)  // activity timers only run while you're at the computer
      });
    }
  }
  for (const event of planner?.events ?? []) {
    if (event.completed || event.notifiedAt) continue;
    const at = Date.parse(event.start) - event.remindMinutes * 60000;
    if (at <= now || at - now > 86400000) continue;
    const seconds = Math.round((at - now) / 1000);
    items.push({ id: `event-${event.id}`, title: event.title, type: 'task', in: seconds, every: Math.max(3600, seconds), paused: false });
  }
  return items.sort((a, b) => a.in - b.in).slice(0, 6);
}

// iconDir: folder with the reminder artwork (the same files the laptop popups show)
function createDeskBuddy(file, { iconDir } = {}) {
  let config = DEFAULTS;
  let loadedMtime = 0;
  let lastError = '';

  if (!fs.existsSync(file)) {
    try {
      fs.writeFileSync(file, `${JSON.stringify(DEFAULTS, null, 2)}\n`, { flag: 'wx' });
      console.log(`JS Buddy: created ${file} - set your buddy's url and token there.`);
    } catch (error) {
      console.error('JS Buddy: could not create settings file:', error);
    }
  }

  function load() {
    try {
      const mtime = fs.statSync(file).mtimeMs;
      if (mtime === loadedMtime) return config;
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      config = { ...DEFAULTS, ...parsed, types: { ...(parsed.types ?? {}) } };
      loadedMtime = mtime;
    } catch (error) {
      if (lastError !== `config:${error.message}`) console.error('JS Buddy: invalid deskbuddy.json, using defaults:', error.message);
      lastError = `config:${error.message}`;
    }
    return config;
  }

  function logOnce(message) {
    if (message === lastError) return;  // don't spam the log every reminder while the buddy is unplugged
    lastError = message;
    console.error(message);
  }

  // Fire-and-forget: never blocks or breaks the laptop notification.
  async function notify(reminder, { event, isTest } = {}) {
    const settings = load();
    if (!settings.enabled || !reminder) return false;
    const kind = kindFor(reminder, Boolean(event), settings.types);
    const style = styleFor(reminder, kind, settings.reminderStyles, Math.round(Number(settings.showSeconds) || 60));
    const seconds = Math.min(3600, Math.max(3, style.seconds));
    let icon = null;
    try {
      icon = style.look === 'artwork' && iconDir && reminder.icon
        ? encodeIcon(path.join(iconDir, path.basename(reminder.icon))) : null;
    } catch (error) {
      logOnce(`JS Buddy: could not convert icon ${reminder.icon}: ${error.message}`);
    }
    const query = new URLSearchParams({
      type: kind,
      title: reminder.title || reminder.name || 'Reminder',
      seconds: String(isTest ? Math.min(seconds, 15) : seconds),
      id: reminder.id ?? '',
      icon: icon?.key ?? '',
      mood: style.mood,
      look: style.look,
      led: style.led.replace('#', '')
    });
    const send = () => fetch(`${baseUrl(settings)}/remind?${query}`, {
      method: 'POST',
      headers: { 'X-Token': String(settings.token), 'Content-Type': 'text/plain' },
      body: reminder.message ?? '',
      signal: AbortSignal.timeout(3000)
    });
    try {
      let response = await send();
      if (response.ok && icon) {
        const result = await response.json().catch(() => ({}));
        if (result.icon_cached === false && await uploadIcon(icon)) response = await send();  // first time: send the artwork
      }
      if (!response.ok) {
        logOnce(response.status === 401
          ? 'JS Buddy: token rejected - make "token" in deskbuddy.json match DEVICE_TOKEN in the buddy firmware.'
          : `JS Buddy: reminder failed (HTTP ${response.status}).`);
        return false;
      }
      if (lastError) console.log('JS Buddy: connected again.');
      lastError = '';
      return true;
    } catch (error) {
      logOnce(`JS Buddy: can't reach ${settings.url} (${error.name === 'TimeoutError' ? 'timeout' : error.message}). Is it on the same WiFi?`);
      return false;
    }
  }

  function baseUrl(settings = load()) {
    return String(settings.url).replace(/\/+$/, '');
  }

  async function uploadIcon(icon) {
    const settings = load();
    const { body, type } = multipart(icon.buffer, `${icon.key}.bic`);
    try {
      const response = await fetch(`${baseUrl(settings)}/icon?id=${encodeURIComponent(icon.key)}&size=${icon.buffer.length}`, {
        method: 'POST',
        headers: { 'X-Token': String(settings.token), 'Content-Type': type },
        body,
        signal: AbortSignal.timeout(20000)
      });
      if (!response.ok) logOnce(`JS Buddy: icon upload failed (HTTP ${response.status}) - update the buddy firmware.`);
      return response.ok;
    } catch (error) {
      logOnce(`JS Buddy: icon upload failed (${error.message}).`);
      return false;
    }
  }

  // Any request to the buddy, with its token (used by the dashboard's JS Buddy page).
  function device(pathname, { method = 'GET', headers = {}, body, timeoutMs = 5000, signal } = {}) {
    const settings = load();
    return fetch(`${baseUrl(settings)}${pathname}`, {
      method,
      headers: { 'X-Token': String(settings.token), ...headers },
      body,
      signal: signal ?? AbortSignal.timeout(timeoutMs)
    });
  }

  function streamUrl() {
    const settings = load();
    const url = new URL(baseUrl(settings));
    return `${url.protocol}//${url.hostname}:81/stream?token=${encodeURIComponent(String(settings.token))}`;
  }

  // Settings for the dashboard (the token itself never leaves the main process).
  function publicConfig() {
    const settings = load();
    return {
      enabled: settings.enabled !== false,
      url: settings.url,
      tokenSet: Boolean(settings.token),
      showSeconds: settings.showSeconds,
      firmwareFile: settings.firmwareFile || '',
      weatherShowMinutes: Number.isInteger(settings.weatherShowMinutes) ? settings.weatherShowMinutes : 15,
      weatherShowSeconds: Number.isInteger(settings.weatherShowSeconds) ? settings.weatherShowSeconds : 12,
      faceCycleMoods: Array.isArray(settings.faceCycleMoods) ? settings.faceCycleMoods.filter((mood) => MOODS.includes(mood)) : [],
      faceCycleSeconds: Number.isInteger(settings.faceCycleSeconds) ? settings.faceCycleSeconds : 30,
      types: settings.types,
      reminderStyles: settings.reminderStyles ?? {}
    };
  }

  // The look of each reminder, for the dashboard's Notifications list
  function stylesFor(reminders) {
    const settings = load();
    const showSeconds = Math.round(Number(settings.showSeconds) || 60);
    const list = (reminders ?? []).map((reminder) => ({
      id: reminder.id, name: reminder.name, hasArtwork: Boolean(reminder.icon),
      ...styleFor(reminder, kindFor(reminder, false, settings.types), settings.reminderStyles, showSeconds)
    }));
    list.push({ id: 'events', name: 'Tasks & meetings (planner)', hasArtwork: false,
      ...styleFor({ id: 'events' }, 'task', settings.reminderStyles, showSeconds) });
    return list;
  }

  // Weather + time zone from Open-Meteo (weather-service.js) -> the buddy's clock and weather faces
  async function pushWeather(weather, { show = 0 } = {}) {
    const settings = load();
    if (!settings.enabled || !weather) return false;
    try {
      const response = await device('/weather', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          city: weather.city, temp: weather.temperature, temp_min: weather.temperatureMin, temp_max: weather.temperatureMax,
          humidity: weather.humidity, wind: weather.windSpeed, description: weather.description, icon: weather.icon,
          sunrise: weather.sunrise, sunset: weather.sunset, tz: weather.posixTimezone, show
        })
      });
      if (!response.ok) logOnce(`JS Buddy: weather update failed (HTTP ${response.status}) - update the buddy firmware.`);
      return response.ok;
    } catch (error) {
      logOnce(`JS Buddy: can't reach ${settings.url} (${error.message}).`);
      return false;
    }
  }

  function saveConfig(input) {
    const next = { ...load() };
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') throw new Error('Enabled must be true or false.');
      next.enabled = input.enabled;
    }
    if (input.url !== undefined) {
      let url;
      try { url = new URL(String(input.url).trim()); } catch { throw new Error('Enter the buddy address, e.g. http://192.168.100.181'); }
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('The buddy address must start with http://');
      next.url = url.origin;
    }
    if (typeof input.token === 'string' && input.token.trim()) {
      if (input.token.trim().length > 64) throw new Error('The token is too long.');
      next.token = input.token.trim();
    }
    if (input.showSeconds !== undefined) {
      const seconds = Number(input.showSeconds);
      if (!Number.isInteger(seconds) || seconds < 3 || seconds > 3600) throw new Error('Show reminders for 3-3600 seconds.');
      next.showSeconds = seconds;
    }
    if (input.reminderStyles !== undefined) next.reminderStyles = validateStyles(input.reminderStyles);
    if (input.weatherShowMinutes !== undefined) {
      const minutes = Number(input.weatherShowMinutes);
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 240) throw new Error('Weather show: 0 (off) to 240 minutes.');
      next.weatherShowMinutes = minutes;
    }
    if (input.weatherShowSeconds !== undefined) {
      const seconds = Number(input.weatherShowSeconds);
      if (!Number.isInteger(seconds) || seconds < 3 || seconds > 120) throw new Error('Weather show length: 3-120 seconds.');
      next.weatherShowSeconds = seconds;
    }
    if (input.faceCycleMoods !== undefined) {
      if (!Array.isArray(input.faceCycleMoods) || input.faceCycleMoods.some((mood) => !MOODS.includes(mood))) {
        throw new Error('Choose expressions from the list.');
      }
      next.faceCycleMoods = [...new Set(input.faceCycleMoods)];
    }
    if (input.faceCycleSeconds !== undefined) {
      const seconds = Number(input.faceCycleSeconds);
      if (!Number.isInteger(seconds) || (seconds !== 0 && (seconds < 10 || seconds > 600))) throw new Error('Face rotation: 0 (off) or 10-600 seconds.');
      next.faceCycleSeconds = seconds;
    }
    if (input.firmwareFile !== undefined) {
      if (typeof input.firmwareFile !== 'string' || input.firmwareFile.length > 400) throw new Error('Enter a valid firmware file path.');
      next.firmwareFile = input.firmwareFile.trim();
    }
    fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
    loadedMtime = 0;  // re-read on next use
    return publicConfig();
  }

  function firmwareInfo() {
    const settings = load();
    const target = settings.firmwareFile;
    if (!target) return { path: '', exists: false };
    try {
      const stat = fs.statSync(target);
      return { path: target, exists: stat.isFile(), size: stat.size, modified: stat.mtime.toISOString() };
    } catch {
      return { path: target, exists: false };
    }
  }

  // Upload a file (watch face / logo) to the buddy's flash storage
  async function uploadFile(pathname, buffer, filename) {
    const { body, type } = multipart(buffer, filename);
    let response;
    try {
      response = await device(pathname, { method: 'POST', headers: { 'Content-Type': type }, body, timeoutMs: 60000 });
    } catch (error) {
      throw Object.assign(new Error(`Can't reach JS Buddy (${error.message}).`), { status: 502 });
    }
    const result = await response.json().catch(() => ({}));
    if (response.status === 404) throw Object.assign(new Error('Install the latest buddy firmware first (watch faces need it).'), { status: 502 });
    if (!response.ok) throw Object.assign(new Error(result.error || `Upload failed (HTTP ${response.status}).`), { status: 502 });
    return result;
  }

  async function installFace({ id, data }) {
    await uploadFile(`/watchface?id=${encodeURIComponent(id)}&size=${data.length}`, data, `${id}.bwf`);
    return faceAction('select', id);
  }

  async function uploadLogo(data) {
    return uploadFile(`/logo?size=${data.length}`, data, 'logo.blg');
  }

  async function faceAction(action, id = '') {
    let response;
    try {
      response = await device(`/watchfaces?action=${action}&id=${encodeURIComponent(id)}`, { method: 'POST' });
    } catch (error) {
      throw Object.assign(new Error(`Can't reach JS Buddy (${error.message}).`), { status: 502 });
    }
    const result = await response.json().catch(() => ({}));
    if (response.status === 404 && action === 'list') throw Object.assign(new Error('Install the latest JS Buddy firmware (Firmware section below) to use watch faces.'), { status: 502 });
    if (response.status === 404 && !result.error) throw Object.assign(new Error('Install the latest buddy firmware first.'), { status: 502 });
    if (!response.ok) throw Object.assign(new Error(result.error || `HTTP ${response.status}`), { status: 400 });
    return result;
  }

  // Over-the-air update: send firmware.bin to the buddy, which flashes it and restarts.
  async function installFirmware(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 100000 || buffer.length > 6 * 1024 * 1024 || buffer[0] !== 0xe9) {
      throw new Error('That is not an ESP32 firmware .bin file.');
    }
    const { body, type } = multipart(buffer, 'firmware.bin');
    const response = await device(`/ota?size=${buffer.length}`, {
      method: 'POST', headers: { 'Content-Type': type }, body, timeoutMs: 180000
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 404) throw new Error('This buddy firmware has no wireless update yet - flash this build once over USB.');
    if (!response.ok) throw new Error(result.error ? `Update failed: ${result.error}` : `Update failed (HTTP ${response.status}).`);
    return result;
  }

  // Alarm ringing / birthday celebration on the buddy (best effort - the laptop popup always shows)
  async function special(pathname) {
    if (!load().enabled) return false;
    try {
      const response = await device(pathname, { method: 'POST' });
      return response.ok;
    } catch (error) {
      logOnce(`JS Buddy: can't reach ${load().url} (${error.message}).`);
      return false;
    }
  }
  const alarm = (label) => special(`/alarm?label=${encodeURIComponent(label ?? 'Alarm')}&seconds=60`);
  const birthday = (name) => special(`/birthday?name=${encodeURIComponent(name ?? '')}&seconds=30`);

  // Face rotation: alternate the next chosen expression and the clock. Only steps while the buddy
  // is on the face or clock screen, so reminders, alarms, weather and watch faces aren't interrupted.
  let cycleIndex = 0;
  let cycleShowingFace = false;
  async function faceCycleStep() {
    const { enabled, faceCycleMoods: moods, faceCycleSeconds: seconds } = publicConfig();
    if (!enabled || !moods.length || !seconds) return false;
    try {
      const status = await (await device('/status', { timeoutMs: 3000 })).json();
      if (status.screen && !['face', 'analog'].includes(status.screen)) return false;
      if (cycleShowingFace) {
        cycleShowingFace = false;
        return (await device('/screen?name=analog', { method: 'POST', timeoutMs: 3000 })).ok;
      }
      const mood = moods[cycleIndex++ % moods.length];
      cycleShowingFace = true;
      return (await device(`/face?mood=${mood}&seconds=${seconds}&peek=1`, { method: 'POST', timeoutMs: 3000 })).ok;
    } catch (error) {
      logOnce(`JS Buddy: can't reach ${load().url} (${error.message}).`);
      return false;
    }
  }

  // Keep the buddy's "Reminders" and "Weather" watch faces counting down.
  async function pushUpcoming(scheduler, planner) {
    const settings = load();
    if (!settings.enabled) return false;
    const items = upcomingReminders(scheduler, planner, Date.now(), settings.types);
    try {
      const response = await fetch(`${String(settings.url).replace(/\/+$/, '')}/upcoming`, {
        method: 'POST',
        headers: { 'X-Token': String(settings.token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
        signal: AbortSignal.timeout(3000)
      });
      if (!response.ok) {
        logOnce(response.status === 401
          ? 'JS Buddy: token rejected - make "token" in deskbuddy.json match DEVICE_TOKEN in the buddy firmware.'
          : response.status === 404
            ? 'JS Buddy: the buddy firmware is too old for watch faces - upload the latest firmware.'
            : `JS Buddy: upcoming update failed (HTTP ${response.status}).`);
        return false;
      }
      if (lastError) console.log('JS Buddy: connected again.');
      lastError = '';
      return true;
    } catch (error) {
      logOnce(`JS Buddy: can't reach ${settings.url} (${error.name === 'TimeoutError' ? 'timeout' : error.message}). Is it on the same WiFi?`);
      return false;
    }
  }

  return {
    notify, pushUpcoming, pushWeather, device, streamUrl, publicConfig, saveConfig, firmwareInfo, installFirmware, stylesFor,
    installFace, uploadLogo, faceAction, alarm, birthday, faceCycleStep,
    kindFor: (reminder, isEvent) => kindFor(reminder, isEvent, load().types)
  };
}

module.exports = { createDeskBuddy, kindFor, upcomingReminders, styleFor, MOODS };
