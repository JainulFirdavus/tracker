import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Cloud,
  Droplets,
  LogOut,
  Menu,
  Wind,
} from "lucide-react";
import { request } from "../lib/api";
import { IconButton } from "../components/IconButton";
import { MusicPlayer } from "../components/MusicPlayer";

export function SiteHeader({
  authentication,
  label,
  tracker,
  music,
  onMusicVolumeChange,
  onToggleSidebar,
  toggleLabel,
  mobileLayout,
  mobileDrawerOpen,
  sidebarCollapsed,
}) {
  const [logoutError, setLogoutError] = useState("");
  const [weather, setWeather] = useState(null);
  const [weatherError, setWeatherError] = useState("");
  const [weatherLoading, setWeatherLoading] = useState(false);

  // Weather for the place chosen in Settings -> Connected services (fetched by the app, no location access)
  async function loadWeather() {
    setWeatherLoading(true);
    setWeatherError("");
    try {
      const result = await request("/api/weather");
      setWeather(result.weather);
      if (!result.weather) setWeatherError(result.error || "Weather unavailable.");
    } catch (failure) {
      setWeatherError(failure.message);
    } finally {
      setWeatherLoading(false);
    }
  }

  useEffect(() => {
    loadWeather();
    const timer = setInterval(loadWeather, 10 * 60 * 1000);
    window.addEventListener("weather:changed", loadWeather);
    return () => {
      clearInterval(timer);
      window.removeEventListener("weather:changed", loadWeather);
    };
  }, []);

  async function logout() {
    try {
      await request("/api/auth/logout", { method: "POST", body: "{}" });
      window.dispatchEvent(new Event("auth:changed"));
    } catch (failure) {
      setLogoutError(failure.message);
    }
  }

  return (
    <header className="site-header">
      <button
        className="sidebar-toggle"
        type="button"
        aria-label={toggleLabel}
        aria-expanded={mobileLayout ? mobileDrawerOpen : !sidebarCollapsed}
        aria-controls="main-sidebar"
        onClick={onToggleSidebar}
      >
        <Menu size={19} aria-hidden="true" />
      </button>
      <div className="page-location">
        <span className="kicker">YOUR WORKDAY COMPANION</span>
        <strong id="page-label">{label}</strong>
      </div>
      <MusicPlayer music={music} onVolumeChange={onMusicVolumeChange} />
      <button
        className="weather-widget"
        type="button"
        onClick={loadWeather}
        disabled={weatherLoading}
        aria-label={
          weatherError ||
          (weather
            ? `Refresh weather for ${weather.city}. ${weather.temperature}${weather.temperatureUnit}, ${weather.description}, humidity ${weather.humidity} percent, wind ${weather.windSpeed} ${weather.windSpeedUnit}.`
            : "Refresh weather.")
        }
        title={
          weatherError || (weather ? `${weather.city} - ${weather.description}. Change the place in Settings.` : "Weather")
        }
      >
        <Cloud className="weather-symbol" size={24} aria-hidden="true" />
        <span>
          <strong>
            {weather
              ? `${Math.round(weather.temperature)}${weather.temperatureUnit} ${weather.city}`
              : "Weather"}
          </strong>
          <small>
            {weatherLoading && !weather ? (
              "Getting weather..."
            ) : weather ? (
              <>
                <span>
                  <Droplets size={11} aria-hidden="true" /> {weather.humidity}%
                </span>
                {" · "}
                <span>
                  <Wind size={11} aria-hidden="true" /> {weather.windSpeed}{" "}
                  {weather.windSpeedUnit}
                </span>
              </>
            ) : (
              weatherError || "Weather unavailable"
            )}
          </small>
        </span>
      </button>
      <span className="connection" id="connection">
        {tracker.error && (
          <AlertTriangle
            size={17}
            className="connection-warning"
            role="img"
            aria-label={`Tracker unavailable: ${tracker.error}`}
            title={`Tracker unavailable: ${tracker.error}`}
          />
        )}
      </span>
      {authentication.enabled && (
        <div className="account-controls">
          <span>{authentication.username}</span>
          <IconButton icon={LogOut} label="Sign out" onClick={logout} />
          {logoutError && <span role="alert">{logoutError}</span>}
        </div>
      )}
    </header>
  );
}
