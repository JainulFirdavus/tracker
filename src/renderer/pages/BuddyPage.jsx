import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bluetooth, BluetoothOff, Camera, CloudSun, Cpu, ImageUp, Play, RotateCw, Send, Trash2, Upload, Video } from "lucide-react";
import { request } from "../lib/api";
import { BuddyFacePreview } from "../components/BuddyFacePreview";

// Everything for the JS Buddy desk gadget in one place.
// WiFi: calls go through this dashboard's server (/api/buddy/*), which talks to the buddy with its token.
// Bluetooth: the browser talks to the buddy directly (Web Bluetooth - Chrome/Edge on a laptop or Android).

const BLE_SERVICE = "8f1d0001-6b7a-4d9e-9a2a-5f3b9c1e0a01";
const BLE_COMMAND = "8f1d0002-6b7a-4d9e-9a2a-5f3b9c1e0a01";
const BLE_STATUS = "8f1d0003-6b7a-4d9e-9a2a-5f3b9c1e0a01";

const MOODS = [
  ["neutral", "😐"], ["happy", "😄"], ["laugh", "😆"], ["love", "😍"], ["excited", "🤩"], ["cool", "😎"],
  ["wink", "😉"], ["shy", "😊"], ["surprised", "😮"], ["thinking", "🤔"], ["suspicious", "🤨"], ["sleepy", "😴"],
  ["sad", "😢"], ["cry", "😭"], ["angry", "😠"], ["dizzy", "😵‍💫"], ["gift", "🎁"], ["spooky", "🎃"],
];
const EMOJI = Object.fromEntries(MOODS);
const SCREENS = [
  ["analog", "Clock", "🕐"], ["custom", "Watch face", "⌚"], ["face", "Face", "🙂"],
  ["reminders", "Reminders", "⏱️"], ["weather", "Weather", "⛅"], ["stats", "Stats", "📊"],
];
const DURATIONS = [[10, "10 s"], [30, "30 s"], [60, "1 min"], [120, "2 min"], [300, "5 min"], [600, "10 min"]];
const LAYOUTS = [["analog", "Analog hands"], ["digital", "Big digital"], ["digital-top", "Digital on top"], ["minimal", "Minimal"], ["flip", "Flip clock"]];

const store = {
  get(key, fallback) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* optional */ } },
};

function uptime(seconds) {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

function since(iso) {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : new Date(iso).toLocaleDateString();
}

function rgbOf(hex, scale = 1) {
  const n = parseInt(hex.slice(1), 16);
  return { r: Math.round(((n >> 16) & 255) * scale), g: Math.round(((n >> 8) & 255) * scale), b: Math.round((n & 255) * scale) };
}

function Group({ kicker, title, hint, children }) {
  return (
    <section className="settings-group buddy-group" aria-label={title}>
      <header className="settings-group-heading">
        <div>
          <p className="kicker">{kicker}</p>
          <h2>{title}</h2>
        </div>
        {hint && <p className="muted">{hint}</p>}
      </header>
      <div className="dashboard-appearance buddy-panel">{children}</div>
    </section>
  );
}

async function postBinary(url, file) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}

export default function BuddyPage({ active }) {
  const [status, setStatus] = useState(null);
  const [offline, setOffline] = useState("");
  const [config, setConfig] = useState(null);
  const [connection, setConnection] = useState({ url: "", token: "", showSeconds: 60, enabled: true });
  const [device, setDevice] = useState(null);
  const [weather, setWeather] = useState(null);
  const [firmware, setFirmware] = useState(null);
  const [firmwarePath, setFirmwarePath] = useState("");
  const [installing, setInstalling] = useState(false);
  const [notice, setNotice] = useState("");
  const [hold, setHold] = useState("0");
  const [message, setMessage] = useState("");
  const [messageSeconds, setMessageSeconds] = useState("20");
  const [ledColor, setLedColor] = useState("#00ff66");
  const [camera, setCamera] = useState({ src: "", live: false });
  const [rotation, setRotation] = useState(() => Number(store.get("buddy-rotation", "-90")));
  const [styles, setStyles] = useState([]);
  const [stylesDirty, setStylesDirty] = useState(false);
  const [faces, setFaces] = useState({ builtins: [], device: null, deviceError: "" });
  const [busyFace, setBusyFace] = useState("");
  const [upload, setUpload] = useState({ file: null, preview: "", name: "", layout: "digital", accent: "#ff9500", text: "#ffffff" });
  const [welcome, setWelcome] = useState({ title: "", name: "" });
  const [ble, setBle] = useState({ connected: false, name: "", state: null, error: "" });
  const [bleToken, setBleToken] = useState(() => store.get("buddy-ble-token", ""));
  const [previewMood, setPreviewMood] = useState("");
  const [pickedMood, setPickedMood] = useState("");
  const bleRef = useRef(null);
  const picker = useRef(null);
  const facePicker = useRef(null);
  const logoPicker = useRef(null);

  const say = (text) => setNotice(text);
  const wifiOn = config?.enabled !== false;

  // ---------------------------------------------------------------- loading
  const refreshStatus = useCallback(async () => {
    if (!wifiOn) return;
    try {
      setStatus(await request("/api/buddy/status"));
      setOffline("");
    } catch (error) {
      setOffline(error.message);
    }
  }, [wifiOn]);

  const loadFaces = useCallback(async () => {
    try { setFaces(await request("/api/buddy/watchfaces")); } catch { /* shown in the section */ }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const saved = await request("/api/buddy/config");
      setConfig(saved);
      setConnection({ url: saved.url, token: "", showSeconds: saved.showSeconds, enabled: saved.enabled });
      setFirmwarePath(saved.firmwareFile);
      setFirmware(await request("/api/buddy/firmware-file"));
      setStyles(await request("/api/buddy/styles"));
      setStylesDirty(false);
    } catch (error) {
      say(error.message);
    }
    loadFaces();
    try {
      const settings = await request("/api/buddy/settings");
      setDevice(settings);
      setWelcome({ title: settings.welcome_title ?? "", name: settings.welcome_name ?? "" });
    } catch { /* offline */ }
    try { setWeather((await request("/api/weather")).weather); } catch { /* optional */ }
  }, [loadFaces]);

  useEffect(() => {
    if (!active) return undefined;
    loadAll();
    refreshStatus();
    const timer = setInterval(refreshStatus, 5000);
    return () => clearInterval(timer);
  }, [active, loadAll, refreshStatus]);

  useEffect(() => {
    if (!active) setCamera((current) => (current.live ? { src: "", live: false } : current));  // stop streaming when hidden
  }, [active]);

  // ---------------------------------------------------------------- Bluetooth
  async function connectBluetooth() {
    if (!navigator.bluetooth) {
      say("This browser has no Bluetooth. Use Chrome or Edge on a laptop or Android phone (on iPhone, the Bluefy app).");
      return;
    }
    if (!bleToken.trim()) {
      say("Enter the device token first (DEVICE_TOKEN from secrets.h).");
      return;
    }
    try {
      const gadget = await navigator.bluetooth.requestDevice({ filters: [{ services: [BLE_SERVICE] }] });
      const server = await gadget.gatt.connect();
      const service = await server.getPrimaryService(BLE_SERVICE);
      const command = await service.getCharacteristic(BLE_COMMAND);
      const statusChar = await service.getCharacteristic(BLE_STATUS);
      await statusChar.startNotifications();
      statusChar.addEventListener("characteristicvaluechanged", (event) => {
        try {
          const reply = JSON.parse(new TextDecoder().decode(event.target.value));
          setBle((current) => ({ ...current, state: reply, error: reply.ok ? "" : reply.error }));
          if (!reply.ok) say(`Bluetooth: ${reply.error}`);
        } catch { /* partial packet */ }
      });
      gadget.addEventListener("gattserverdisconnected", () => {
        bleRef.current = null;
        setBle((current) => ({ ...current, connected: false }));
        say("Bluetooth disconnected.");
      });
      bleRef.current = { gadget, command };
      store.set("buddy-ble-token", bleToken.trim());
      setBle({ connected: true, name: gadget.name || "JS Buddy", state: null, error: "" });
      say(`Connected to ${gadget.name || "JS Buddy"} over Bluetooth.`);
      await bleSend({ c: "status" });
    } catch (error) {
      if (error.name !== "NotFoundError") say(`Bluetooth: ${error.message}`);
    }
  }

  function disconnectBluetooth() {
    bleRef.current?.gadget.gatt.disconnect();
  }

  async function bleSend(payload) {
    const data = new TextEncoder().encode(JSON.stringify({ t: bleToken.trim(), ...payload }));
    await bleRef.current.command.writeValueWithResponse(data);
  }

  // Send a command over Bluetooth when connected, otherwise over WiFi (dashboard server)
  async function act(kind, body, done) {
    try {
      if (bleRef.current) {
        const map = { face: "face", say: "say", screen: "screen", led: "led" };
        await bleSend({ c: map[kind], ...body });
      } else {
        await request(`/api/buddy/${kind}`, { method: "POST", body: JSON.stringify(body) });
        refreshStatus();
      }
      if (done) say(done);
    } catch (error) {
      say(error.message);
    }
  }

  // ---------------------------------------------------------------- settings
  async function saveConnection(event) {
    event.preventDefault();
    try {
      const body = { url: connection.url, showSeconds: Number(connection.showSeconds), enabled: connection.enabled };
      if (connection.token.trim()) body.token = connection.token.trim();
      const saved = await request("/api/buddy/config", { method: "PUT", body: JSON.stringify(body) });
      setConfig(saved);
      setConnection((current) => ({ ...current, token: "" }));
      say(saved.enabled ? "WiFi connection saved." : "WiFi connection switched off. Use Bluetooth, or switch it back on here.");
      if (saved.enabled) refreshStatus();
    } catch (error) {
      say(error.message);
    }
  }

  function updateStyle(id, change) {
    setStyles((current) => current.map((style) => (style.id === id ? { ...style, ...change } : style)));
    setStylesDirty(true);
  }

  async function saveStyles() {
    try {
      const reminderStyles = Object.fromEntries(styles.map(({ id, look, mood, seconds, led }) => [id, { look, mood, seconds, led }]));
      await request("/api/buddy/config", { method: "PUT", body: JSON.stringify({ reminderStyles }) });
      setStylesDirty(false);
      say("Notification styles saved.");
    } catch (error) {
      say(error.message);
    }
  }

  async function testStyle(style) {
    try {
      if (bleRef.current) {
        await bleSend({
          c: "remind", title: style.name, text: "Test from MJ Pluse", type: "generic",
          mood: style.mood, look: "face", seconds: Math.min(style.seconds, 15), led: style.led.replace("#", ""),
        });
      } else {
        if (stylesDirty) await saveStyles();
        await request("/api/buddy/test-reminder", { method: "POST", body: JSON.stringify({ id: style.id }) });
      }
      say(`Showing "${style.name}" on JS Buddy.`);
    } catch (error) {
      say(error.message);
    }
  }

  async function setLight(on) {
    await act("led", { on, ...rgbOf(ledColor, 0.35) }, on ? "Light on." : "Light off.");
  }

  async function saveWeatherShow(changes) {
    try {
      const saved = await request("/api/buddy/config", { method: "PUT", body: JSON.stringify(changes) });
      setConfig(saved);
      say(saved.weatherShowMinutes ? `Weather show every ${saved.weatherShowMinutes} min.` : "Weather show switched off.");
    } catch (error) {
      say(error.message);
    }
  }

  // Face rotation: the chosen expressions take turns with the clock (runs in MJ Pluse, over WiFi)
  async function saveFaceCycle(changes) {
    try {
      const saved = await request("/api/buddy/config", { method: "PUT", body: JSON.stringify(changes) });
      setConfig(saved);
      const count = saved.faceCycleMoods.length;
      say(!saved.faceCycleSeconds ? "Face rotation switched off."
        : !count ? "Choose the faces to rotate with the clock."
        : `Rotating ${count} face${count === 1 ? "" : "s"} with the clock every ${saved.faceCycleSeconds} s.`);
    } catch (error) {
      say(error.message);
    }
  }

  function toggleCycleMood(mood) {
    const current = config?.faceCycleMoods ?? [];
    saveFaceCycle({ faceCycleMoods: current.includes(mood) ? current.filter((item) => item !== mood) : [...current, mood] });
  }

  async function danceTest() {
    try {
      const send = (playing) => (bleRef.current
        ? bleSend({ c: "music", playing, title: "Dance test" })
        : request("/api/buddy/music", { method: "POST", body: JSON.stringify({ playing, title: "Dance test" }) }));
      await send(true);
      say("JS Buddy is dancing for 10 seconds.");
      setTimeout(() => send(false).catch(() => {}), 10000);
    } catch (error) {
      say(error.message);
    }
  }

  async function alarmTest(kind) {
    try {
      await request("/api/alarms/test", { method: "POST", body: JSON.stringify({ kind }) });
      say(kind === "birthday" ? "Birthday celebration on the laptop and JS Buddy." : "Test alarm - tap IO0 on JS Buddy to stop it.");
    } catch (error) {
      say(error.message);
    }
  }

  async function showWeatherNow() {
    try {
      if (bleRef.current) await bleSend({ c: "weathershow", seconds: config?.weatherShowSeconds ?? 12 });
      else await request("/api/buddy/weather-show", { method: "POST", body: "{}" });
      say("Playing the weather on JS Buddy.");
    } catch (error) {
      say(error.message);
    }
  }

  // ---------------------------------------------------------------- watch faces + welcome
  async function installBuiltin(id) {
    setBusyFace(id);
    try {
      await request("/api/buddy/watchfaces/install", { method: "POST", body: JSON.stringify({ id }) });
      say("Watch face installed and shown on JS Buddy.");
      loadFaces();
      refreshStatus();
    } catch (error) {
      say(error.message);
    } finally {
      setBusyFace("");
    }
  }

  async function faceAction(action, id) {
    try {
      await request(`/api/buddy/watchfaces/${action}`, { method: "POST", body: JSON.stringify({ id }) });
      say(action === "select" ? "Watch face shown on JS Buddy." : "Watch face deleted.");
      loadFaces();
      refreshStatus();
    } catch (error) {
      say(error.message);
    }
  }

  function chooseFaceFile(file) {
    if (!file) return;
    if (upload.preview) URL.revokeObjectURL(upload.preview);
    setUpload((current) => ({ ...current, file, preview: URL.createObjectURL(file), name: current.name || file.name.replace(/\.[^.]+$/, "") }));
  }

  async function uploadFace(event) {
    event.preventDefault();
    if (!upload.file) return say("Choose a picture first.");
    setBusyFace("upload");
    try {
      const query = new URLSearchParams({ name: upload.name, layout: upload.layout, accent: upload.accent, text: upload.text });
      await postBinary(`/api/buddy/watchfaces/upload?${query}`, upload.file);
      say(`"${upload.name}" installed and shown on JS Buddy.`);
      loadFaces();
    } catch (error) {
      say(error.message);
    } finally {
      setBusyFace("");
    }
  }

  async function saveWelcome(event) {
    event.preventDefault();
    try {
      await request("/api/buddy/welcome", { method: "POST", body: JSON.stringify(welcome) });
      say("Welcome screen saved - JS Buddy is showing it now.");
    } catch (error) {
      say(error.message);
    }
  }

  async function uploadLogo(file) {
    if (!file) return;
    try {
      await postBinary("/api/buddy/logo", file);
      say("Logo saved - JS Buddy is showing the welcome screen.");
      loadFaces();
    } catch (error) {
      say(error.message);
    } finally {
      if (logoPicker.current) logoPicker.current.value = "";
    }
  }

  async function removeLogo() {
    try {
      await request("/api/buddy/logo", { method: "DELETE" });
      say("Logo removed - the welcome screen shows the face again.");
      loadFaces();
    } catch (error) {
      say(error.message);
    }
  }

  // ---------------------------------------------------------------- firmware
  async function saveFirmwarePath() {
    try {
      const saved = await request("/api/buddy/config", { method: "PUT", body: JSON.stringify({ firmwareFile: firmwarePath }) });
      setConfig(saved);
      setFirmware(await request("/api/buddy/firmware-file"));
      say("Firmware location saved.");
    } catch (error) {
      say(error.message);
    }
  }

  async function install(file) {
    setInstalling(true);
    const before = status?.firmware;
    say("Installing... keep JS Buddy powered on. This takes about 30 seconds.");
    try {
      const result = file
        ? await postBinary("/api/buddy/firmware", file)
        : await request("/api/buddy/firmware", { method: "POST", body: JSON.stringify({ source: "build" }) });
      say(`Installed ${Math.round(result.bytes / 1024)} KB. JS Buddy is restarting...`);
      for (let i = 0; i < 20; i++) {  // wait for it to come back with the new version
        await new Promise((resolve) => setTimeout(resolve, 3000));
        try {
          const next = await request("/api/buddy/status");
          setStatus(next);
          setOffline("");
          if (next.firmware !== before) { say(`Updated! Now running firmware ${next.firmware}.`); break; }
        } catch { /* still restarting */ }
      }
    } catch (error) {
      say(error.message);
    } finally {
      setInstalling(false);
      if (picker.current) picker.current.value = "";
    }
  }

  function rotate() {
    const next = ((rotation + 90 + 180) % 360) - 180;
    setRotation(next);
    store.set("buddy-rotation", String(next));
  }

  const ledOn = ble.connected ? ble.state?.led : status?.led_on;
  const currentMood = ble.connected ? ble.state?.mood : status?.mood;
  const currentScreen = ble.connected ? ble.state?.screen : status?.screen;
  const shownMood = currentMood || pickedMood || "neutral";
  const buildNewer = firmware?.exists && status?.firmware &&
    Date.parse(firmware.modified) - Date.parse(status.firmware) > 60000;
  const installed = faces.device?.faces ?? [];

  return (
    <>
      <div className="intro">
        <p className="kicker">DESK BUDDY</p>
        <h1 tabIndex={-1}>{status?.name || "JS Buddy"}</h1>
      </div>

      <section className={`buddy-status ${offline && !ble.connected ? "is-offline" : ""}`} aria-live="polite">
        <span className="buddy-dot" aria-hidden="true" />
        {ble.connected ? (
          <p><strong>Bluetooth</strong> · {ble.name} · mood <b>{currentMood ?? "?"}</b> · showing <b>{currentScreen ?? "?"}</b> · LED {ledOn ? "on" : "off"}</p>
        ) : !wifiOn ? (
          <p><strong>WiFi connection is off.</strong> Connect with Bluetooth below, or switch WiFi on in Connection.</p>
        ) : offline ? (
          <p><strong>Offline.</strong> {offline}</p>
        ) : status ? (
          <p>
            <strong>Online (WiFi)</strong> · WiFi {status.wifi_rssi_dbm} dBm · chip {Math.round(status.chip_temp_c)}°C ·
            up {uptime(status.uptime_s)} · {status.done_today ?? 0} done today · showing <b>{status.screen}</b>
          </p>
        ) : (
          <p>Connecting...</p>
        )}
      </section>
      {notice && <p className="buddy-notice" role="status">{notice}</p>}

      <section className="buddy-control" aria-label="Control centre">
        <div className="buddy-control-main">
          <div className="buddy-control-head">
            <div>
              <p className="kicker">CONTROL CENTRE</p>
              <h2>Expressions</h2>
            </div>
            <label className="buddy-inline">Keep for
              <select value={hold} onChange={(event) => setHold(event.target.value)}>
                <option value="10">10 s</option><option value="60">1 min</option><option value="0">until changed</option>
              </select>
            </label>
          </div>
          <div className="buddy-expressions">
            {MOODS.map(([mood, emoji]) => (
              <button key={mood} type="button" className={`buddy-chip-tile ${shownMood === mood ? "is-on" : ""}`}
                onMouseEnter={() => setPreviewMood(mood)} onMouseLeave={() => setPreviewMood("")}
                onClick={() => { setPickedMood(mood); act("face", { mood, seconds: Number(hold) }); }}>
                <span aria-hidden="true">{emoji}</span>{mood}
              </button>
            ))}
          </div>
          <div className="buddy-control-head">
            <h2 className="buddy-control-sub">Face rotation</h2>
            <label className="buddy-inline">Face ↔ clock every
              <select value={config?.faceCycleSeconds ?? 30} disabled={!config}
                onChange={(event) => saveFaceCycle({ faceCycleSeconds: Number(event.target.value) })}>
                <option value="0">Off</option><option value="15">15 s</option><option value="30">30 s</option>
                <option value="60">1 min</option><option value="120">2 min</option><option value="300">5 min</option>
              </select>
            </label>
          </div>
          <div className="buddy-cycle-picks" role="group" aria-label="Faces to rotate with the clock">
            {MOODS.map(([mood, emoji]) => {
              const picked = config?.faceCycleMoods?.includes(mood) ?? false;
              return (
                <button key={mood} type="button" title={mood} aria-label={mood} aria-pressed={picked} disabled={!config}
                  className={`buddy-cycle-pick ${picked ? "is-on" : ""}`} onClick={() => toggleCycleMood(mood)}>
                  <span aria-hidden="true">{emoji}</span>
                </button>
              );
            })}
          </div>
          <p className="muted">Pick a few faces: JS Buddy shows the next one, switches back to the clock, and repeats.
            Reminders, alarms and the weather show still come first.</p>
          <h2 className="buddy-control-sub">Screens &amp; actions</h2>
          <div className="buddy-expressions buddy-actions">
            {SCREENS.map(([screen, label, emoji]) => (
              <button key={screen} type="button" className={`buddy-chip-tile ${currentScreen === screen ? "is-on" : ""}`}
                onClick={() => act("screen", { screen }, label === "Watch face" && !faces.device?.active ? "Install a watch face below first." : undefined)}>
                <span aria-hidden="true">{emoji}</span>{label}
              </button>
            ))}
            <button type="button" className="buddy-chip-tile" onClick={showWeatherNow}><span aria-hidden="true">🌦️</span>Weather show</button>
            <button type="button" className="buddy-chip-tile" onClick={danceTest}><span aria-hidden="true">🕺</span>Dance</button>
            <button type="button" className="buddy-chip-tile" onClick={() => alarmTest("birthday")}><span aria-hidden="true">🎂</span>Birthday</button>
            <button type="button" className="buddy-chip-tile" onClick={() => setCamera({ src: `/api/buddy/capture?t=${Date.now()}`, live: false })}>
              <span aria-hidden="true">📷</span>Photo
            </button>
          </div>
          <label className="buddy-inline">After restart show
            <select value={device?.home ?? "analog"} disabled={!device}
              onChange={async (event) => {
                try {
                  setDevice(await request("/api/buddy/settings", { method: "PUT", body: JSON.stringify({ home: event.target.value }) }));
                  say("Home screen saved.");
                } catch (error) { say(error.message); }
              }}>
              {SCREENS.map(([screen, label]) => <option key={screen} value={screen}>{label}</option>)}
            </select>
          </label>
        </div>
        <aside className="buddy-control-preview">
          <BuddyFacePreview mood={previewMood || shownMood} size={210}
            label={previewMood ? `preview: ${previewMood}` : `showing: ${shownMood}${currentScreen && currentScreen !== "face" ? ` · screen ${currentScreen}` : ""}`} />
          <p className="muted">Hover an expression to preview it, click to send it to JS Buddy.
            Weather and the clock's time zone follow <Link to="/settings">Settings → Connected services</Link>.</p>
        </aside>
      </section>

      <Group kicker="BLUETOOTH" title="Connect without WiFi"
        hint="Chrome or Edge on a laptop or Android phone. Works from a hosted dashboard too.">
        <div className="buddy-row">
          <input type="password" className="buddy-path" autoComplete="off" value={bleToken} disabled={ble.connected}
            placeholder="Device token (DEVICE_TOKEN in secrets.h)" aria-label="Device token for Bluetooth"
            onChange={(event) => setBleToken(event.target.value)} />
          {ble.connected ? (
            <button type="button" className="secondary-button" onClick={disconnectBluetooth}>
              <BluetoothOff size={15} aria-hidden="true" /> Disconnect
            </button>
          ) : (
            <button type="button" className="planner-primary" onClick={connectBluetooth}>
              <Bluetooth size={15} aria-hidden="true" /> Connect via Bluetooth
            </button>
          )}
        </div>
        <p className="muted">While connected, mood, screen, message, light and notification tests go over Bluetooth.
          Watch faces, logo and firmware need the WiFi connection (they are big files).</p>
      </Group>

      <Group kicker="WEATHER SHOW" title="Animated weather"
        hint="Sunny, cloudy, rainy, stormy, snowy, windy or a starry night - full screen on JS Buddy.">
        <div className="buddy-row">
          <label className="buddy-inline">Show every
            <select value={config?.weatherShowMinutes ?? 15} disabled={!config}
              onChange={(event) => saveWeatherShow({ weatherShowMinutes: Number(event.target.value) })}>
              <option value="0">Off</option><option value="5">5 min</option><option value="10">10 min</option>
              <option value="15">15 min</option><option value="30">30 min</option><option value="60">1 hour</option>
            </select>
          </label>
          <label className="buddy-inline">for
            <select value={config?.weatherShowSeconds ?? 12} disabled={!config}
              onChange={(event) => saveWeatherShow({ weatherShowSeconds: Number(event.target.value) })}>
              <option value="8">8 s</option><option value="12">12 s</option><option value="20">20 s</option><option value="30">30 s</option>
            </select>
          </label>
          <button type="button" className="planner-primary" onClick={showWeatherNow}>
            <CloudSun size={15} aria-hidden="true" /> Show now
          </button>
        </div>
        <p className="muted">Each time, MJ Pluse fetches fresh weather for {weather?.city ?? "your place"} and the buddy plays it. Tap IO0 to skip.</p>
      </Group>

      <div className="buddy-columns">
        <Group kicker="SPEECH BUBBLE" title="Message">
          <textarea value={message} maxLength={300} placeholder="Drink some water!"
            onChange={(event) => setMessage(event.target.value)} />
          <div className="buddy-row">
            <select value={messageSeconds} onChange={(event) => setMessageSeconds(event.target.value)}>
              <option value="10">10 s</option><option value="20">20 s</option><option value="60">1 min</option>
            </select>
            <button type="button" className="planner-primary" disabled={!message.trim()}
              onClick={() => act("say", { text: message, seconds: Number(messageSeconds) }, "Message sent.")}>
              <Send size={15} aria-hidden="true" /> Send
            </button>
          </div>
        </Group>

        <Group kicker="RGB LED" title="Light" hint="Off unless you switch it on. Remembered after restart.">
          <div className="buddy-row">
            <label className="login-toggle">
              <input type="checkbox" checked={Boolean(ledOn)} onChange={(event) => setLight(event.target.checked)} />
              {ledOn ? "On" : "Off"}
            </label>
            <input type="color" value={ledColor} aria-label="Light colour" onChange={(event) => setLedColor(event.target.value)} />
            <button type="button" className="secondary-button" onClick={() => setLight(true)}>Use this colour</button>
          </div>
        </Group>
      </div>

      <Group kicker="NOTIFICATIONS" title="How each reminder looks on JS Buddy"
        hint="Pick a face emoji or the reminder's own artwork, how long it stays, and an LED blink.">
        <div className="buddy-styles">
          {styles.map((style) => (
            <div className="buddy-style" key={style.id}>
              <strong>{style.name}</strong>
              <div className="buddy-row">
                <select value={style.look} aria-label={`${style.name}: look`} onChange={(event) => updateStyle(style.id, { look: event.target.value })}>
                  <option value="face">Face emoji</option>
                  <option value="artwork" disabled={!style.hasArtwork}>Animated artwork</option>
                </select>
                <select value={style.seconds} aria-label={`${style.name}: time on screen`}
                  onChange={(event) => updateStyle(style.id, { seconds: Number(event.target.value) })}>
                  {DURATIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <label className="login-toggle">
                  <input type="checkbox" checked={Boolean(style.led)}
                    onChange={(event) => updateStyle(style.id, { led: event.target.checked ? "#33aaff" : "" })} />
                  LED
                </label>
                {style.led && (
                  <input type="color" value={style.led} aria-label={`${style.name}: LED colour`}
                    onChange={(event) => updateStyle(style.id, { led: event.target.value })} />
                )}
                <button type="button" className="secondary-button" onClick={() => testStyle(style)}>
                  <Play size={14} aria-hidden="true" /> Test
                </button>
              </div>
              <div className="buddy-emoji-row" role="radiogroup" aria-label={`${style.name}: face`}>
                {MOODS.map(([mood, emoji]) => (
                  <button key={mood} type="button" role="radio" aria-checked={style.mood === mood} title={mood}
                    className={`buddy-emoji ${style.mood === mood ? "is-on" : ""}`}
                    onClick={() => updateStyle(style.id, { mood })}>{emoji}</button>
                ))}
                <span className="muted">{style.look === "face" ? `shows ${EMOJI[style.mood]} with the reminder` : "face after the artwork"}</span>
              </div>
            </div>
          ))}
        </div>
        <div className="buddy-row">
          <button type="button" className="planner-primary" disabled={!stylesDirty} onClick={saveStyles}>Save notification styles</button>
        </div>
      </Group>

      <Group kicker="WATCH FACES" title="Faces" hint="Install one of these, or upload your own picture. JS Buddy keeps up to 10.">
        {faces.deviceError && <p className="muted">{faces.deviceError}</p>}
        <div className="buddy-face-grid">
          {faces.builtins.map((face) => {
            const onDevice = installed.some((item) => item.id === face.id);
            const isActive = faces.device?.active === face.id;
            return (
              <figure key={face.id} className={`buddy-face ${isActive ? "is-on" : ""}`}>
                <img src={face.preview} alt={`${face.name} watch face`} />
                <figcaption>
                  <strong>{face.name}</strong><span className="muted">{face.layout}</span>
                </figcaption>
                <button type="button" className={isActive ? "secondary-button" : "planner-primary"} disabled={busyFace === face.id}
                  onClick={() => (onDevice ? faceAction("select", face.id) : installBuiltin(face.id))}>
                  {busyFace === face.id ? "Installing..." : isActive ? "Showing" : onDevice ? "Show" : "Install"}
                </button>
              </figure>
            );
          })}
        </div>

        <form className="buddy-upload" onSubmit={uploadFace}>
          <div className="buddy-upload-preview">
            {upload.preview ? <img src={upload.preview} alt="Your picture" /> : <span className="muted">240 × 240 round</span>}
          </div>
          <div className="buddy-form">
            <label>Picture (PNG, JPEG or GIF)
              <button type="button" className="secondary-button" onClick={() => facePicker.current?.click()}>
                <ImageUp size={15} aria-hidden="true" /> {upload.file ? upload.file.name : "Choose picture"}
              </button>
              <input ref={facePicker} type="file" accept="image/png,image/jpeg,image/gif" hidden
                onChange={(event) => chooseFaceFile(event.target.files?.[0])} />
            </label>
            <label>Name
              <input value={upload.name} maxLength={30} placeholder="My face" onChange={(event) => setUpload({ ...upload, name: event.target.value })} />
            </label>
            <label>Layout
              <select value={upload.layout} onChange={(event) => setUpload({ ...upload, layout: event.target.value })}>
                {LAYOUTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>Text colour
              <input type="color" value={upload.text} onChange={(event) => setUpload({ ...upload, text: event.target.value })} />
            </label>
            <label>Accent colour
              <input type="color" value={upload.accent} onChange={(event) => setUpload({ ...upload, accent: event.target.value })} />
            </label>
            <button type="submit" className="planner-primary" disabled={!upload.file || busyFace === "upload"}>
              <Upload size={15} aria-hidden="true" /> {busyFace === "upload" ? "Installing..." : "Install my face"}
            </button>
          </div>
        </form>

        {installed.length > 0 && (
          <div className="buddy-installed">
            <span className="muted">On JS Buddy ({faces.device?.free_kb ?? "?"} KB free):</span>
            {installed.map((face) => (
              <span key={face.id} className={`buddy-chip ${faces.device?.active === face.id ? "is-on" : ""}`}>
                <button type="button" onClick={() => faceAction("select", face.id)}>{face.id}</button>
                <button type="button" aria-label={`Delete ${face.id}`} onClick={() => faceAction("delete", face.id)}>
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
      </Group>

      <Group kicker="STARTUP" title="Welcome screen" hint="Shown for a few seconds when JS Buddy starts.">
        <form className="buddy-form" onSubmit={saveWelcome}>
          <label>Message
            <input value={welcome.title} maxLength={24} placeholder="Welcome!" onChange={(event) => setWelcome({ ...welcome, title: event.target.value })} />
          </label>
          <label>Name under the logo
            <input value={welcome.name} maxLength={24} placeholder="JS Buddy" onChange={(event) => setWelcome({ ...welcome, name: event.target.value })} />
          </label>
          <button type="submit" className="planner-primary" disabled={!device}>Save &amp; preview</button>
        </form>
        <div className="buddy-row">
          <button type="button" className="secondary-button" onClick={() => logoPicker.current?.click()}>
            <ImageUp size={15} aria-hidden="true" /> {faces.device?.logo ? "Replace logo" : "Upload brand logo"}
          </button>
          <input ref={logoPicker} type="file" accept="image/png,image/jpeg,image/gif" hidden
            onChange={(event) => uploadLogo(event.target.files?.[0])} />
          {faces.device?.logo && (
            <button type="button" className="secondary-button" onClick={removeLogo}><Trash2 size={14} aria-hidden="true" /> Remove logo</button>
          )}
          <span className="muted">Square PNG works best; it is shown up to 120 × 120. Without a logo the animated face is shown.</span>
        </div>
      </Group>

      <Group kicker="OV CAMERA" title="Camera" hint="The camera switches off by itself 10 s after use to stay cool.">
        <div className="buddy-row">
          <button type="button" className="planner-primary"
            onClick={() => setCamera({ src: `/api/buddy/capture?t=${Date.now()}`, live: false })}>
            <Camera size={15} aria-hidden="true" /> Photo
          </button>
          <button type="button" className={`secondary-button ${camera.live ? "is-on" : ""}`}
            onClick={() => setCamera(camera.live ? { src: "", live: false } : { src: `/api/buddy/stream?t=${Date.now()}`, live: true })}>
            <Video size={15} aria-hidden="true" /> {camera.live ? "Stop live" : "Live"}
          </button>
          <button type="button" className="secondary-button" onClick={rotate}><RotateCw size={15} aria-hidden="true" /> Rotate</button>
        </div>
        {camera.src && (
          <div className="buddy-camera">
            <img src={camera.src} alt="JS Buddy camera" style={{ transform: `rotate(${rotation}deg)` }}
              onError={() => { say("Camera unavailable."); setCamera({ src: "", live: false }); }} />
          </div>
        )}
      </Group>

      <Group kicker="CONNECTION" title="Buddy address & reminders"
        hint="WiFi connection for reminders, weather, watch faces and updates. Switch it on when you need it.">
        <form className="buddy-form" onSubmit={saveConnection}>
          <label>Address
            <input value={connection.url} placeholder="http://192.168.100.181"
              onChange={(event) => setConnection({ ...connection, url: event.target.value })} />
          </label>
          <label>Device token
            <input type="password" autoComplete="off" value={connection.token}
              placeholder={config?.tokenSet ? "saved - type to replace" : "DEVICE_TOKEN from secrets.h"}
              onChange={(event) => setConnection({ ...connection, token: event.target.value })} />
          </label>
          <label>Default time on screen (seconds)
            <input type="number" min="3" max="3600" value={connection.showSeconds}
              onChange={(event) => setConnection({ ...connection, showSeconds: event.target.value })} />
          </label>
          <label className="login-toggle">
            <input type="checkbox" checked={connection.enabled}
              onChange={(event) => setConnection({ ...connection, enabled: event.target.checked })} />
            Use the WiFi connection
          </label>
          <button type="submit" className="planner-primary">Save connection</button>
        </form>
      </Group>

      <Group kicker="WIRELESS UPDATE" title="Firmware"
        hint="Build in VS Code (PlatformIO ✓), then install here - no cable or BOOT button needed.">
        <p className="buddy-weather">
          Running: <b>{status?.firmware || (offline ? "unknown (offline)" : "older firmware without version info")}</b>
          {firmware?.exists && <> · build file from {since(firmware.modified)} ({Math.round(firmware.size / 1024)} KB)</>}
          {buildNewer && <span className="buddy-badge">new build available</span>}
        </p>
        <div className="buddy-row">
          <input className="buddy-path" value={firmwarePath} placeholder=".../firmware/.pio/build/deskbot/firmware.bin"
            aria-label="firmware.bin location" onChange={(event) => setFirmwarePath(event.target.value)} />
          <button type="button" className="secondary-button" onClick={saveFirmwarePath} disabled={firmwarePath === (config?.firmwareFile ?? "")}>Save path</button>
        </div>
        <div className="buddy-row">
          <button type="button" className="planner-primary" disabled={installing || !firmware?.exists || Boolean(offline) || !wifiOn}
            onClick={() => install(null)}>
            <Cpu size={15} aria-hidden="true" /> {installing ? "Installing..." : "Install latest build"}
          </button>
          <button type="button" className="secondary-button" disabled={installing || Boolean(offline) || !wifiOn} onClick={() => picker.current?.click()}>
            <Upload size={15} aria-hidden="true" /> Choose .bin file
          </button>
          <input ref={picker} type="file" accept=".bin" hidden
            onChange={(event) => event.target.files?.[0] && install(event.target.files[0])} />
        </div>
        <p className="muted">The first wireless update needs this firmware installed once over USB.</p>
      </Group>
    </>
  );
}
