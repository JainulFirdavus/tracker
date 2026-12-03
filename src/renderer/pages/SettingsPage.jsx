import { ArrowRight, Bot, Cloud, Type } from "lucide-react";
import { request } from "../lib/api";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { NotificationPreview } from "../components/NotificationPreview";

const themes = [
  ["forest", "Forest"],
  ["paper", "Paper"],
  ["ocean", "Ocean"],
  ["rose", "Rose"],
  ["graphite", "Graphite"],
  ["gradient", "Gradient"],
  ["glass", "Glass"],
];
const dashboardFonts = [
  ["system", "System UI", "Native to this device"],
  ["dm-sans", "DM Sans", "Compact and clear at UI sizes"],
  ["manrope", "Manrope", "Crisp numerals and metrics"],
  ["plus-jakarta-sans", "Plus Jakarta Sans", "Friendly product interface"],
  ["space-grotesk", "Space Grotesk", "Distinctive technical character"],
  ["lexend", "Lexend", "Comfortable long-form reading"],
];

function NotificationAppearanceSettings({ preferences, activityReminders }) {
  const savedAppearance = {
    theme: preferences.saved?.theme ?? preferences.draft.theme,
    notificationSize:
      preferences.saved?.notificationSize ?? preferences.draft.notificationSize,
    notificationOpacity:
      preferences.saved?.notificationOpacity ??
      preferences.draft.notificationOpacity,
  };
  const [appearance, setAppearance] = useState(savedAppearance);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setAppearance(savedAppearance);
  }, [
    savedAppearance.theme,
    savedAppearance.notificationSize,
    savedAppearance.notificationOpacity,
  ]);

  const changed =
    appearance.theme !== savedAppearance.theme ||
    appearance.notificationSize !== savedAppearance.notificationSize ||
    appearance.notificationOpacity !== savedAppearance.notificationOpacity;

  return (
    <form
      id="settings-form"
      className="notification-settings-form"
      onSubmit={async (event) => {
        event.preventDefault();
        setMessage("Saving notification style...");
        setMessage(await preferences.setNotificationAppearance(appearance));
      }}
    >
      <NotificationPreview
        draft={{ ...preferences.draft, ...appearance }}
        reminders={activityReminders}
        update={(patch) =>
          setAppearance((current) => ({ ...current, ...patch }))
        }
        saving={preferences.saving}
      />
      <footer className="notification-settings-footer">
        <p
          className={preferences.error ? "error" : "muted"}
          role="status"
          aria-live="polite"
        >
          {preferences.error || message}
        </p>
        <button
          id="save-notification-style"
          className="planner-primary"
          type="submit"
          disabled={preferences.saving || !changed}
        >
          Save notification style
        </button>
      </footer>
    </form>
  );
}

export function SettingsPage({ preferences, activityReminders }) {
  const selectedFont =
    dashboardFonts.find(
      ([value]) => value === (preferences.draft.dashboardFont ?? "system"),
    ) ?? dashboardFonts[0];
  return (
    <>
      <div className="intro">
        <p className="kicker">YOUR PREFERENCES</p>
        <h1 tabIndex={-1}>Settings</h1>
      </div>
      <section
        className="settings-group"
        aria-labelledby="appearance-group-title"
      >
        <header className="settings-group-heading">
          <div>
            <p className="kicker">DISPLAY</p>
            <h2 id="appearance-group-title">Appearance</h2>
          </div>
          <p className="muted">Make the dashboard comfortable to read.</p>
        </header>
        <section
          className="dashboard-appearance typography-appearance"
          aria-labelledby="typography-title"
        >
          <div className="typography-heading">
            <div>
              <h3 id="typography-title">Typography</h3>
              <p className="muted">
                Choose one readable typeface for the whole interface.
              </p>
            </div>
            <Type size={19} aria-hidden="true" />
          </div>
          <label className="font-family-select">
            Interface font
            <select
              aria-label="Interface font"
              value={selectedFont[0]}
              disabled={preferences.saving}
              onChange={(event) => preferences.setFont(event.target.value)}
            >
              {dashboardFonts.map(([value, name]) => (
                <option value={value} key={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="font-specimen" aria-live="polite">
            <span aria-hidden="true">Aa</span>
            <div>
              <strong>{selectedFont[1]}</strong>
              <p>The quick reset makes room for a clearer day.</p>
              <small>{selectedFont[2]}</small>
            </div>
          </div>
          <p className="typography-status" role="status" aria-live="polite">
            {preferences.fontMessage}
          </p>
        </section>
        <section
          className="dashboard-appearance"
          aria-labelledby="dashboard-appearance-title"
        >
          <h3 id="dashboard-appearance-title">Dashboard theme</h3>
          <fieldset
            id="dashboard-theme-options"
            className="dashboard-theme-options"
            disabled={preferences.saving}
          >
            <legend className="sr-only">Dashboard theme</legend>
            {themes.map(([theme, name]) => (
              <label
                className="dashboard-theme-option"
                data-palette={theme}
                key={theme}
              >
                <input
                  type="radio"
                  name="dashboard-theme"
                  value={theme}
                  checked={preferences.draft.dashboardTheme === theme}
                  onChange={() => preferences.setTheme(theme)}
                />
                <span className="dashboard-palette" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <strong>{name}</strong>
              </label>
            ))}
          </fieldset>
          <div className="dashboard-theme-intensities">
            <label className="dashboard-theme-intensity">
              <span>
                <strong>Gradient intensity</strong>
                <output>
                  {preferences.draft.dashboardGradientIntensity ?? 72}%
                </output>
              </span>
              <input
                type="range"
                aria-label="Gradient intensity"
                min="20"
                max="100"
                step="1"
                value={preferences.draft.dashboardGradientIntensity ?? 72}
                disabled={preferences.saving}
                onChange={(event) =>
                  preferences.setThemeIntensity(
                    "dashboardGradientIntensity",
                    event.target.value,
                  )
                }
              />
            </label>
            <label className="dashboard-theme-intensity">
              <span>
                <strong>Glass opacity</strong>
                <output>
                  {preferences.draft.dashboardGlassIntensity ?? 72}%
                </output>
              </span>
              <input
                type="range"
                aria-label="Glass opacity"
                min="20"
                max="100"
                step="1"
                value={preferences.draft.dashboardGlassIntensity ?? 72}
                disabled={preferences.saving}
                onChange={(event) =>
                  preferences.setThemeIntensity(
                    "dashboardGlassIntensity",
                    event.target.value,
                  )
                }
              />
            </label>
          </div>
          <p id="dashboard-theme-status" role="status" aria-live="polite">
            {preferences.themeMessage}
          </p>
        </section>
      </section>
      <section className="settings-group" aria-labelledby="access-group-title">
        <header className="settings-group-heading">
          <div>
            <p className="kicker">PRIVACY</p>
            <h2 id="access-group-title">Access</h2>
          </div>
          <p className="muted">Control who can open your dashboard.</p>
        </header>
        <section
          className="dashboard-appearance"
          aria-labelledby="dashboard-login-title"
        >
          <h3 id="dashboard-login-title">Dashboard access</h3>
          <label className="login-toggle">
            <input
              type="checkbox"
              checked={preferences.draft.loginEnabled === true}
              disabled={preferences.saving || preferences.dirty}
              onChange={(event) => preferences.setLogin(event.target.checked)}
            />
            Require login
          </label>
          <p className="muted">Authentication provider: Local</p>
          <p role="status" aria-live="polite">
            {preferences.loginMessage}
          </p>
        </section>
      </section>
      <section
        className="settings-group"
        aria-labelledby="notification-style-group-title"
      >
        <header className="settings-group-heading">
          <div>
            <p className="kicker">NOTIFICATIONS</p>
            <h2 id="notification-style-group-title">Notification style</h2>
          </div>
          <p className="muted">Choose how reminder notifications look.</p>
        </header>
        <NotificationAppearanceSettings
          preferences={preferences}
          activityReminders={activityReminders}
        />
      </section>
      <section
        className="settings-group"
        aria-labelledby="integrations-group-title"
      >
        <header className="settings-group-heading">
          <div>
            <p className="kicker">CONNECTED SERVICES</p>
            <h2 id="integrations-group-title">Integrations</h2>
          </div>
          <p className="muted">Optional services and future connections.</p>
        </header>
        <div className="integration-grid">
          <WeatherService />
          <section className="panel integration-card">
            <div className="integration-heading">
              <span className="integration-symbol">
                <Bot aria-hidden="true" />
              </span>
              <span className="pill">DEVICE</span>
            </div>
            <h3>JS Buddy</h3>
            <p className="muted">
              Reminders, weather and the clock on your desk gadget.
            </p>
            <Link className="section-link command-button" to="/buddy">
              Open JS Buddy
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </section>
        </div>
      </section>
      <section className="settings-group reminder-settings-group">
        <header className="settings-group-heading">
          <div>
            <p className="kicker">ROUTINES</p>
            <h2>Reminder settings</h2>
          </div>
          <Link className="section-link command-button" to="/activity">
            Go to Activity
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </header>
      </section>
    </>
  );
}

// Settings -> Connected services: the place used for the header weather and the JS Buddy
// clock (time zone) and weather faces. Weather comes from Open-Meteo - no API key.
function WeatherService() {
  const [state, setState] = useState(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    request("/api/weather").then(setState).catch((failure) => setMessage(failure.message));
  }, []);

  async function choose(location) {
    setSaving(true);
    setMessage("");
    try {
      const result = await request("/api/weather-location", {
        method: "PUT",
        body: JSON.stringify({ weatherLocation: location }),
      });
      setState(result);
      setMessage("Saved. JS Buddy's clock and weather will follow this place.");
      window.dispatchEvent(new Event("weather:changed"));
    } catch (failure) {
      setMessage(failure.message);
    } finally {
      setSaving(false);
    }
  }

  const weather = state?.weather;
  return (
    <section className="panel integration-card">
      <div className="integration-heading">
        <span className="integration-symbol">
          <Cloud aria-hidden="true" />
        </span>
        <span className="pill">{weather ? "CONNECTED" : "OPEN-METEO"}</span>
      </div>
      <h3>Weather &amp; clock</h3>
      <label className="font-family-select">
        <span className="muted">Location</span>
        <select
          value={state?.location ?? ""}
          disabled={!state || saving}
          onChange={(event) => choose(event.target.value)}
        >
          {(state?.locations ?? []).map((location) => (
            <option key={location.id} value={location.id}>
              {location.name}, {location.country}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">
        {weather
          ? `${Math.round(weather.temperature)}${weather.temperatureUnit} ${weather.description} · humidity ${weather.humidity}% · ${weather.timezone}`
          : state?.error || "Loading weather..."}
      </p>
      <p className="privacy-tag">Free Open-Meteo data. No API key, no location access.</p>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
