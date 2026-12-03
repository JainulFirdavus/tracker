import { useEffect, useState } from "react";
import { AlarmClock, Cake, Play, Plus, Trash2 } from "lucide-react";
import { request } from "../lib/api";

// Three alarms + birthday reminders. Each one pops up on the laptop and on JS Buddy
// (ringing bell / birthday cake). Saved in alarms.json.

// Alarms are hidden for now; set to true to show the three alarm cards again.
const SHOW_ALARMS = false;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayText(days) {
  if (!days.length || days.length === 7) return "Every day";
  if (days.join() === "1,2,3,4,5") return "Weekdays";
  if (days.join() === "0,6") return "Weekends";
  return days.map((d) => DAYS[d]).join(", ");
}

// embedded: shown inside the Calendar page (no page title of its own)
// onBirthdays: told about the saved birthdays (the Calendar page puts them on the grid)
export default function AlarmsPage({ active, embedded = false, onBirthdays }) {
  const [data, setData] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState({ name: "", month: 1, day: 1, year: "", time: "09:00", daysBefore: 1 });

  useEffect(() => {
    if (!active || data) return;
    request("/api/alarms").then((loaded) => { setData(loaded); onBirthdays?.(loaded.birthdays ?? []); })
      .catch((error) => setNotice(error.message));
  }, [active, data]);

  function change(next) {
    setData(next);
    setDirty(true);
  }

  function updateAlarm(i, patch) {
    change({ ...data, alarms: data.alarms.map((alarm, k) => (k === i ? { ...alarm, ...patch } : alarm)) });
  }

  function toggleDay(i, day) {
    const days = data.alarms[i].days.includes(day) ? data.alarms[i].days.filter((d) => d !== day) : [...data.alarms[i].days, day];
    updateAlarm(i, { days: days.sort() });
  }

  function addBirthday(event) {
    event.preventDefault();
    if (!draft.name.trim()) return setNotice("Enter a name.");
    change({
      ...data,
      birthdays: [...data.birthdays, { ...draft, name: draft.name.trim(), month: Number(draft.month), day: Number(draft.day),
        year: draft.year ? Number(draft.year) : null, daysBefore: Number(draft.daysBefore) }],
    });
    setDraft({ ...draft, name: "", year: "" });
  }

  async function save() {
    try {
      const saved = await request("/api/alarms", { method: "PUT", body: JSON.stringify({ alarms: data.alarms, birthdays: data.birthdays }) });
      setData(saved);
      onBirthdays?.(saved.birthdays ?? []);
      setDirty(false);
      setNotice(SHOW_ALARMS ? "Saved. Alarms and birthdays pop up on the laptop and on JS Buddy." : "Saved. Birthdays pop up on the laptop and on JS Buddy.");
    } catch (error) {
      setNotice(error.message);
    }
  }

  async function test(kind) {
    try {
      await request("/api/alarms/test", { method: "POST", body: JSON.stringify({ kind }) });
      setNotice(kind === "birthday" ? "Showing a test birthday." : "Showing a test alarm - tap IO0 on JS Buddy to stop it.");
    } catch (error) {
      setNotice(error.message);
    }
  }

  if (!data) return <p className="muted">{notice || "Loading birthdays..."}</p>;
  return (
    <>
      {!embedded && <div className="intro">
        <p className="kicker">YOUR DAY</p>
        <h1 tabIndex={-1}>{SHOW_ALARMS ? <>Alarms &amp; birthdays</> : "Birthdays"}</h1>
      </div>}
      {notice && <p className="buddy-notice" role="status">{notice}</p>}

      {SHOW_ALARMS && <section className="settings-group" aria-label="Alarms">
        <header className="settings-group-heading">
          <div>
            <p className="kicker">WAKE &amp; FOCUS</p>
            <h2>Alarms</h2>
          </div>
          <button type="button" className="secondary-button" onClick={() => test("alarm")}>
            <Play size={14} aria-hidden="true" /> Test alarm
          </button>
        </header>
        <div className="alarm-grid">
          {data.alarms.map((alarm, i) => (
            <div key={alarm.id} className={`alarm-card ${alarm.enabled ? "is-on" : ""}`}>
              <div className="alarm-top">
                <AlarmClock size={18} aria-hidden="true" />
                <input type="time" value={alarm.time} aria-label={`Alarm ${i + 1} time`}
                  onChange={(event) => updateAlarm(i, { time: event.target.value })} />
                <label className="alarm-switch">
                  <input type="checkbox" checked={alarm.enabled} onChange={(event) => updateAlarm(i, { enabled: event.target.checked })} />
                  <span aria-hidden="true" />
                  <span className="sr-only">Alarm {i + 1} on</span>
                </label>
              </div>
              <input className="alarm-label" value={alarm.label} maxLength={40} aria-label={`Alarm ${i + 1} label`}
                onChange={(event) => updateAlarm(i, { label: event.target.value })} />
              <div className="alarm-days" role="group" aria-label={`Alarm ${i + 1} days`}>
                {DAYS.map((name, day) => (
                  <button key={name} type="button" className={alarm.days.includes(day) ? "is-on" : ""} onClick={() => toggleDay(i, day)}>
                    {name.slice(0, 2)}
                  </button>
                ))}
              </div>
              <p className="muted">{dayText(alarm.days)}</p>
            </div>
          ))}
        </div>
      </section>}

      <section className="settings-group" aria-label="Birthdays">
        <header className="settings-group-heading">
          <div>
            <p className="kicker">CELEBRATIONS</p>
            <h2>Birthdays</h2>
          </div>
          <button type="button" className="secondary-button" onClick={() => test("birthday")}>
            <Cake size={14} aria-hidden="true" /> Test birthday
          </button>
        </header>
        <div className="dashboard-appearance buddy-panel">
          <form className="buddy-form" onSubmit={addBirthday}>
            <label>Name
              <input value={draft.name} maxLength={40} placeholder="Amma" onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
            <label>Day
              <select value={draft.day} onChange={(event) => setDraft({ ...draft, day: event.target.value })}>
                {Array.from({ length: 31 }, (_, k) => <option key={k + 1} value={k + 1}>{k + 1}</option>)}
              </select>
            </label>
            <label>Month
              <select value={draft.month} onChange={(event) => setDraft({ ...draft, month: event.target.value })}>
                {MONTHS.map((month, k) => <option key={month} value={k + 1}>{month}</option>)}
              </select>
            </label>
            <label>Birth year (optional)
              <input type="number" min="1900" max={new Date().getFullYear()} value={draft.year} placeholder="for the age"
                onChange={(event) => setDraft({ ...draft, year: event.target.value })} />
            </label>
            <label>Remind at
              <input type="time" value={draft.time} onChange={(event) => setDraft({ ...draft, time: event.target.value })} />
            </label>
            <label>Early reminder
              <select value={draft.daysBefore} onChange={(event) => setDraft({ ...draft, daysBefore: event.target.value })}>
                <option value="0">Only on the day</option><option value="1">1 day before</option>
                <option value="3">3 days before</option><option value="7">1 week before</option>
              </select>
            </label>
            <button type="submit" className="secondary-button"><Plus size={14} aria-hidden="true" /> Add birthday</button>
          </form>
          <ul className="birthday-list">
            {(data.upcoming ?? data.birthdays).map((b) => (
              <li key={b.id}>
                <span className="birthday-date">{b.day} {MONTHS[b.month - 1]}</span>
                <strong>{b.name}</strong>
                <span className="muted">
                  {b.inDays === 0 ? "today! 🎂" : b.inDays !== undefined ? `in ${b.inDays} day${b.inDays === 1 ? "" : "s"}` : ""}
                  {b.turns ? ` · turns ${b.turns}` : ""} · {b.time}{b.daysBefore ? ` · ${b.daysBefore} day early reminder` : ""}
                </span>
                <button type="button" aria-label={`Delete ${b.name}`} onClick={() => change({ ...data, birthdays: data.birthdays.filter((x) => x.id !== b.id) })}>
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
            {!data.birthdays.length && <li className="muted">No birthdays yet.</li>}
          </ul>
        </div>
      </section>

      <div className="alarm-save">
        <button type="button" className="planner-primary" disabled={!dirty} onClick={save}>{SHOW_ALARMS ? "Save alarms & birthdays" : "Save birthdays"}</button>
      </div>
    </>
  );
}
