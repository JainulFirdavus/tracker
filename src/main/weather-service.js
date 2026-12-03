// Weather for the dashboard header and the JS Buddy clock/weather faces, from Open-Meteo
// (free, no API key). The location is chosen in Settings -> Connected services.
const LOCATIONS = [
  { id: "kuala-lumpur", name: "Kuala Lumpur", country: "MY", latitude: 3.139, longitude: 101.6869 },
  { id: "chennai", name: "Chennai", country: "IN", latitude: 13.0827, longitude: 80.2707 },
  { id: "bengaluru", name: "Bengaluru", country: "IN", latitude: 12.9716, longitude: 77.5946 },
  { id: "mumbai", name: "Mumbai", country: "IN", latitude: 19.076, longitude: 72.8777 },
  { id: "new-delhi", name: "New Delhi", country: "IN", latitude: 28.6139, longitude: 77.209 },
  { id: "singapore", name: "Singapore", country: "SG", latitude: 1.3521, longitude: 103.8198 },
  { id: "dubai", name: "Dubai", country: "AE", latitude: 25.2048, longitude: 55.2708 },
  { id: "london", name: "London", country: "GB", latitude: 51.5072, longitude: -0.1276 },
  { id: "new-york", name: "New York", country: "US", latitude: 40.7128, longitude: -74.006 },
];
const DEFAULT_LOCATION = "kuala-lumpur";
const REFRESH_MS = 10 * 60 * 1000;

// WMO weather code -> [description, icon code used by the buddy's weather icons]
function describe(code) {
  if (code === 0) return ["clear sky", "01"];
  if (code === 1) return ["mainly clear", "02"];
  if (code === 2) return ["partly cloudy", "02"];
  if (code === 3) return ["overcast", "04"];
  if (code === 45 || code === 48) return ["fog", "50"];
  if (code >= 51 && code <= 57) return ["drizzle", "09"];
  if (code >= 61 && code <= 67) return [code >= 65 ? "heavy rain" : code === 61 ? "light rain" : "rain", "10"];
  if (code >= 71 && code <= 77) return ["snow", "13"];
  if (code >= 80 && code <= 82) return [code === 82 ? "violent showers" : "rain showers", "10"];
  if (code === 85 || code === 86) return ["snow showers", "13"];
  if (code >= 95) return ["thunderstorm", "11"];
  return ["cloudy", "03"];
}

// UTC offset in seconds -> POSIX TZ for the ESP32, e.g. 19800 -> "<+0530>-5:30"
function posixTimezone(offsetSeconds) {
  const sign = offsetSeconds >= 0 ? "+" : "-";
  const abs = Math.abs(offsetSeconds);
  const hours = Math.floor(abs / 3600);
  const minutes = Math.floor((abs % 3600) / 60);
  const name = `<${sign}${String(hours).padStart(2, "0")}${String(minutes).padStart(2, "0")}>`;
  return `${name}${sign === "+" ? "-" : "+"}${hours}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`;
}

function findLocation(id) {
  return LOCATIONS.find((location) => location.id === id) ?? LOCATIONS.find((l) => l.id === DEFAULT_LOCATION);
}

async function fetchWeather(location) {
  const query = new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    current: "temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m",
    daily: "temperature_2m_max,temperature_2m_min,sunrise,sunset",
    forecast_days: "1",
    timezone: "auto",
    timeformat: "unixtime",
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}.`);
  const data = await response.json();
  const current = data.current ?? {};
  if (!Number.isFinite(current.temperature_2m)) throw new Error("Open-Meteo returned incomplete weather.");
  const [description, icon] = describe(current.weather_code);
  return {
    location: location.id,
    city: location.name,
    country: location.country,
    temperature: current.temperature_2m,
    temperatureUnit: data.current_units?.temperature_2m ?? "°C",
    humidity: current.relative_humidity_2m,
    windSpeed: current.wind_speed_10m,
    windSpeedUnit: data.current_units?.wind_speed_10m ?? "km/h",
    temperatureMin: data.daily?.temperature_2m_min?.[0] ?? current.temperature_2m,
    temperatureMax: data.daily?.temperature_2m_max?.[0] ?? current.temperature_2m,
    description,
    icon: `${icon}${current.is_day === 0 ? "n" : "d"}`,
    sunrise: data.daily?.sunrise?.[0] ?? null,
    sunset: data.daily?.sunset?.[0] ?? null,
    timezone: data.timezone,
    utcOffsetSeconds: data.utc_offset_seconds ?? 0,
    posixTimezone: posixTimezone(data.utc_offset_seconds ?? 0),
    updatedAt: new Date().toISOString(),
  };
}

// getLocationId(): the saved setting; onUpdate(weather): e.g. push it to JS Buddy
function createWeatherService({ getLocationId, onUpdate }) {
  let latest = null;
  let error = "";
  let timer;
  let inFlight = null;

  async function refresh() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        latest = await fetchWeather(findLocation(getLocationId()));
        error = "";
        onUpdate?.(latest);
      } catch (failure) {
        error = failure.name === "TimeoutError" ? "Open-Meteo did not answer. Check the internet connection." : failure.message;
      } finally {
        inFlight = null;
      }
      return latest;
    })();
    return inFlight;
  }

  return {
    start() {
      refresh();
      timer = setInterval(refresh, REFRESH_MS);
    },
    stop() { clearInterval(timer); },
    refresh,
    // For the dashboard: current weather, the chosen place and the list to choose from
    async current() {
      const wanted = findLocation(getLocationId()).id;
      if (!latest || latest.location !== wanted) await refresh();
      return { weather: latest, error, location: wanted, locations: LOCATIONS.map(({ id, name, country }) => ({ id, name, country })) };
    },
  };
}

module.exports = { createWeatherService, LOCATIONS, DEFAULT_LOCATION, posixTimezone, describe, findLocation };
