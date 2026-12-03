// Three alarms and birthday reminders, saved in alarms.json next to config.json.
//   alarms:    [{ id: "alarm-1", enabled, time: "07:00", days: [1..5] (0 = Sunday; empty = every day), label }]
//   birthdays: [{ id, name, month: 1-12, day: 1-31, year (optional, for the age), time: "09:00", daysBefore: 0-14 }]
const fs = require("node:fs");

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function defaults() {
  return {
    alarms: [1, 2, 3].map((n) => ({ id: `alarm-${n}`, enabled: false, time: ["07:00", "13:00", "18:00"][n - 1], days: [], label: `Alarm ${n}` })),
    birthdays: [],
  };
}

function validate(input) {
  if (!input || typeof input !== "object") throw new Error("Send alarms and birthdays.");
  const alarms = (Array.isArray(input.alarms) ? input.alarms : []).slice(0, 3).map((alarm, i) => {
    if (!TIME.test(alarm?.time ?? "")) throw new Error(`Alarm ${i + 1}: choose a time.`);
    const days = Array.isArray(alarm.days) ? [...new Set(alarm.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
    return {
      id: `alarm-${i + 1}`,
      enabled: alarm.enabled === true,
      time: alarm.time,
      days,
      label: String(alarm.label ?? "").trim().slice(0, 40) || `Alarm ${i + 1}`,
    };
  });
  while (alarms.length < 3) alarms.push(defaults().alarms[alarms.length]);
  const birthdays = (Array.isArray(input.birthdays) ? input.birthdays : []).slice(0, 100).map((b, i) => {
    const name = String(b?.name ?? "").trim().slice(0, 40);
    if (!name) throw new Error(`Birthday ${i + 1}: enter a name.`);
    const month = Number(b.month), day = Number(b.day);
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > 31)
      throw new Error(`${name}: choose a valid date.`);
    const year = b.year === null || b.year === "" || b.year === undefined ? null : Number(b.year);
    if (year !== null && (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear())) throw new Error(`${name}: birth year looks wrong.`);
    const daysBefore = Number(b.daysBefore ?? 0);
    if (!Number.isInteger(daysBefore) || daysBefore < 0 || daysBefore > 14) throw new Error(`${name}: early reminder is 0-14 days.`);
    if (!TIME.test(b.time ?? "")) throw new Error(`${name}: choose a reminder time.`);
    const id = /^[a-z0-9-]{1,40}$/.test(b.id ?? "") ? b.id : `bday-${Date.now().toString(36)}-${i}`;
    return { id, name, month, day, year, time: b.time, daysBefore };
  });
  return { alarms, birthdays };
}

function createAlarms(file) {
  let data;
  try {
    data = validate(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    data = defaults();
  }
  const fired = new Set();  // "<id>:<yyyy-mm-dd>:<kind>" so each fires once a day

  function save(input) {
    const next = validate(input);
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, file);
    data = next;
    return data;
  }

  // What should go off now: [{ kind: "alarm" | "birthday" | "birthday-soon", ... }]
  function due(nowMs) {
    const now = new Date(nowMs);
    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const today = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    const out = [];
    const once = (key, item) => {
      if (fired.has(key)) return;
      fired.add(key);
      out.push(item);
    };
    for (const alarm of data.alarms) {
      if (!alarm.enabled || alarm.time !== hhmm) continue;
      if (alarm.days.length && !alarm.days.includes(now.getDay())) continue;
      once(`${alarm.id}:${today}`, { kind: "alarm", id: alarm.id, label: alarm.label, time: alarm.time });
    }
    for (const b of data.birthdays) {
      if (b.time !== hhmm) continue;
      const age = b.year ? now.getFullYear() - b.year : null;
      if (now.getMonth() + 1 === b.month && now.getDate() === b.day) {
        once(`${b.id}:${today}:day`, { kind: "birthday", id: b.id, name: b.name, age });
      } else if (b.daysBefore) {
        const soon = new Date(now.getFullYear(), b.month - 1, b.day);
        if (soon < now) soon.setFullYear(now.getFullYear() + 1);
        const days = Math.round((soon - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
        if (days === b.daysBefore) once(`${b.id}:${today}:soon`, { kind: "birthday-soon", id: b.id, name: b.name, days, age: age !== null ? age + 1 : null });
      }
    }
    return out;
  }

  // Next birthdays, soonest first (for the dashboard)
  function upcomingBirthdays(nowMs = Date.now()) {
    const now = new Date(nowMs);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return data.birthdays.map((b) => {
      const next = new Date(now.getFullYear(), b.month - 1, b.day);
      if (next < start) next.setFullYear(now.getFullYear() + 1);
      return { ...b, inDays: Math.round((next - start) / 86400000), turns: b.year ? next.getFullYear() - b.year : null };
    }).sort((a, b) => a.inDays - b.inDays);
  }

  return { get: () => data, save, due, upcomingBirthdays };
}

module.exports = { createAlarms, validateAlarms: validate };
