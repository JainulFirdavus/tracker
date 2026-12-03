const { app, BrowserWindow, ipcMain, powerMonitor, screen, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { ReminderScheduler } = require('./reminder-scheduler');
const { validateSettings, saveSettings } = require('./settings');
const { startDashboard } = require('./dashboard-server');
const { Planner, eventReminder } = require('./planner');
const { validateNotes } = require('./notes');
const { createAuthentication } = require('./auth');
const { createDeskBuddy } = require('./deskbuddy');
const { createWeatherService } = require('./weather-service');
const { createWatchfaces } = require('./buddy-watchfaces');
const { createAlarms } = require('./alarms');

app.setAppUserModelId("com.health.reminder");
const isPrimaryInstance = app.requestSingleInstanceLock();
if (!isPrimaryInstance) {
  console.log('Health reminders are already running. Dashboard: http://127.0.0.1:4387');
  app.quit();
}
app.on('second-instance', () => {
  console.log('Health reminders are already running. Dashboard: http://127.0.0.1:4387');
  if (dashboardServer && app.isPackaged) openDashboard();
});

const rootPath = path.resolve(__dirname, '../..');
const configPath = path.join(app.isPackaged ? app.getPath('userData') : path.join(rootPath, 'data'), 'config.json');
const eventsPath = path.join(path.dirname(configPath), 'reminder-events.json');
const notesPath = path.join(path.dirname(configPath), 'notes.json');
const activityPath = path.join(path.dirname(configPath), 'activity.json');
const devServerUrl = !app.isPackaged && process.env.VITE_DEV_SERVER_URL === 'http://127.0.0.1:5173'
  ? process.env.VITE_DEV_SERVER_URL : undefined;
let settings;
let planner;
let notes;
let dashboardServer;
let scheduler;
let trackingTimer;
let notificationWindow;
let currentReminder;
let currentIsTest = false;
let currentEventId;
let closeTimer;
let quitting = false;
let suspended = false;
let locked = false;
let lastActivitySave = 0;
let deskBuddy;  // mirrors reminders onto the JS Buddy desk gadget (see deskbuddy.js)
let buddyTimer;
let weatherService;  // Open-Meteo for the dashboard header and JS Buddy (Settings -> Connected services)
let weatherShowTimer;
let faceCycleTimer;  // JS Buddy face rotation (chosen expressions <-> clock)
let alarms;                 // 3 alarms + birthday reminders (alarms.json)
const specialQueue = [];    // alarm / birthday popups waiting to be shown
let currentSpecial = null;

// Alarms and birthdays: laptop popup + JS Buddy (ringing alarm / birthday celebration)
function checkAlarms() {
  if (!alarms) return;
  for (const item of alarms.due(Date.now())) {
    if (item.kind === 'alarm') {
      specialQueue.push({ reminder: { id: item.id, name: 'Alarm', title: item.label, message: `It's ${item.time}`, symbol: 'alarm-clock' },
        onShown: () => deskBuddy?.alarm(item.label) });
    } else if (item.kind === 'birthday') {
      specialQueue.push({ reminder: { id: `${item.id}-day`, name: 'Birthday',
        title: `Happy birthday, ${item.name}!`, message: item.age ? `${item.name} turns ${item.age} today. Send your wishes!` : 'Send your wishes today!', symbol: 'cake' },
        onShown: () => deskBuddy?.birthday(item.name) });
    } else {
      specialQueue.push({ reminder: { id: `${item.id}-soon`, name: 'Birthday soon',
        title: `${item.name}'s birthday in ${item.days} day${item.days === 1 ? '' : 's'}`,
        message: item.age ? `Turning ${item.age}. Time to plan a gift!` : 'Time to plan a gift!', symbol: 'cake' } });
    }
  }
}

// Every N minutes (JS Buddy page): fresh weather + the full-screen animated weather on the buddy
function scheduleWeatherShow() {
  clearInterval(weatherShowTimer);
  const { weatherShowMinutes, weatherShowSeconds } = deskBuddy.publicConfig();
  if (!weatherShowMinutes) return;
  weatherShowTimer = setInterval(async () => {
    const weather = await weatherService.refresh();
    if (weather) deskBuddy.pushWeather(weather, { show: weatherShowSeconds });
  }, weatherShowMinutes * 60000);
}

// Every N seconds (JS Buddy page): the next chosen expression, then back to the clock
function scheduleFaceCycle() {
  clearInterval(faceCycleTimer);
  const { faceCycleMoods, faceCycleSeconds } = deskBuddy.publicConfig();
  if (!faceCycleMoods.length || !faceCycleSeconds) return;
  faceCycleTimer = setInterval(() => { if (!quitting) deskBuddy.faceCycleStep(); }, faceCycleSeconds * 1000);
}

function pushUpcomingToBuddy() {
  if (deskBuddy && scheduler && planner && !quitting) deskBuddy.pushUpcoming(scheduler, planner);
}

function persistActivity(force = false) {
  if (!scheduler || (!force && Date.now() - lastActivitySave < 10000)) return;
  try {
    saveSettings(activityPath, scheduler.snapshot());
    lastActivitySave = Date.now();
  } catch (error) {
    console.error('Could not save activity progress:', error);
  }
}

function openDashboard() {
  shell.openExternal(devServerUrl ?? 'http://127.0.0.1:4387').catch(error => {
    console.error('Could not open the settings dashboard:', error);
  });
}

function trackActivity() {
  if (quitting) return;
  scheduler.update(Date.now(), powerMonitor.getSystemIdleTime(), !suspended && !locked);
  checkAlarms();
  if (notificationWindow && (currentIsTest || currentEventId || currentSpecial ? suspended || locked : !scheduler.canNotify(currentReminder))) {
    notificationWindow.close();
  }
  showNextReminder();
  persistActivity();
}

function showNextReminder(testReminder, previewSettings) {
  if (quitting || notificationWindow || !scheduler) return false;

  const special = !testReminder && !suspended && !locked && specialQueue.length ? specialQueue.shift() : null;
  const event = !testReminder && !special && planner?.due(Date.now(), !suspended && !locked)[0];
  const reminder = testReminder ?? special?.reminder ?? (event ? eventReminder(event) : scheduler.dueReminders()[0]);
  if (!reminder) return false;
  let resolveDisplay;
  const displayResult = new Promise(resolve => { resolveDisplay = resolve; });
  let displayed = false;
  const isTest = Boolean(testReminder);
  const appearance = previewSettings ?? settings;
  const notificationDuration = appearance.notificationDurationSeconds * 1000;
  const theme = appearance.theme;
  const size = appearance.notificationSize ?? 'medium';
  const dimensions = { small: [388, 230], medium: [456, 270], large: [548, 324] }[size];
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const scale = Math.min(1, workArea.width / dimensions[0], workArea.height / dimensions[1]);
  const width = Math.floor(dimensions[0] * scale);
  const height = Math.floor(dimensions[1] * scale);
  const win = new BrowserWindow({
    width,
    height,
    x: workArea.x + workArea.width - width,
    y: workArea.y,
    show: false,
    frame: false,
    roundedCorners: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  notificationWindow = win;
  currentReminder = reminder;
  currentIsTest = isTest;
  currentEventId = event?.id;
  currentSpecial = special;
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.once('ready-to-show', () => {
    if (quitting || win.isDestroyed()) {
      resolveDisplay(false);
      return;
    }
    if (isTest || event || special ? suspended || locked : !scheduler.canNotify(reminder)) {
      win.close();
      resolveDisplay(false);
      return;
    }
    if (isTest) win.show();
    else win.showInactive();
    displayed = win.isVisible();
    resolveDisplay(displayed);
    if (displayed && special) special.onShown?.();
    else if (displayed) deskBuddy?.notify(reminder, { event, isTest });
    if (special) {
      // alarms and birthdays are not activity reminders - nothing to reset
    } else if (event) {
      planner.shown(event.id, Date.now());
      try {
        saveSettings(eventsPath, planner.events);
      } catch (error) {
        console.error('Could not persist planner notification delivery:', error);
      }
    } else if (!isTest) {
      scheduler.shown(reminder.id);
      persistActivity(true);
    }
    if (!isTest && !special) pushUpcomingToBuddy();  // the shown reminder restarts its countdown
    win.webContents.send('reminder:shown', notificationDuration);
    closeTimer = setTimeout(() => win.close(), notificationDuration);
  });
  win.once('closed', () => {
    if (!displayed) resolveDisplay(false);
    clearTimeout(closeTimer);
    closeTimer = undefined;
    notificationWindow = undefined;
    currentReminder = undefined;
    currentIsTest = false;
    currentEventId = undefined;
    currentSpecial = null;
    showNextReminder();
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`Reminder renderer stopped for "${reminder.name}":`, details.reason);
    if (!displayed) resolveDisplay(false);
    if (event) planner.failed(event.id, Date.now());
    else if (!isTest && !special) scheduler.failed(reminder.id);
    if (!win.isDestroyed()) win.close();
  });

  console.log(`Firing reminder: "${reminder.name}"`);
  const query = {
      name: reminder.name,
      title: reminder.title,
      message: reminder.message,
      icon: reminder.icon ? devServerUrl ? `/${reminder.icon}` : pathToFileURL(path.join(rootPath, 'assets', 'img', path.basename(reminder.icon))).href : '',
      id: reminder.id,
      symbol: reminder.symbol ?? '',
      opacity: String(appearance.notificationOpacity ?? 100),
      theme
  };
  const loading = devServerUrl
    ? win.loadURL(`${devServerUrl}/notification.html?${new URLSearchParams(query)}`)
    : win.loadFile(path.join(rootPath, 'renderer-dist', 'notification.html'), { query });
  loading.catch((error) => {
    console.error(`Failed to show reminder "${reminder.name}":`, error);
    if (!displayed) resolveDisplay(false);
    if (event) planner.failed(event.id, Date.now());
    else if (!isTest && !special) scheduler.failed(reminder.id);
    if (!win.isDestroyed()) win.close();
  });
  return displayResult;
}

ipcMain.on('reminder:dismiss', (event) => {
  if (notificationWindow && event.sender === notificationWindow.webContents) {
    notificationWindow.close();
  }
});

app.on('before-quit', () => {
  persistActivity(true);
  quitting = true;
  clearTimeout(closeTimer);
  clearInterval(trackingTimer);
  clearInterval(buddyTimer);
  weatherService?.stop();
  clearInterval(weatherShowTimer);
  clearInterval(faceCycleTimer);
  if (dashboardServer) dashboardServer.close();
});

async function startApplication() {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  alarms = createAlarms(path.join(path.dirname(configPath), 'alarms.json'));
  deskBuddy = createDeskBuddy(path.join(path.dirname(configPath), 'deskbuddy.json'), {
    iconDir: path.join(rootPath, 'assets', 'img')  // same artwork as the laptop popups
  });
  weatherService = createWeatherService({
    getLocationId: () => settings?.weatherLocation,
    onUpdate: (weather) => deskBuddy.pushWeather(weather)  // buddy clock + weather faces follow it
  });
  if (!fs.existsSync(configPath)) {
    const defaults = validateSettings(JSON.parse(fs.readFileSync(path.join(rootPath, 'assets', 'config.json'), 'utf8')));
    saveSettings(configPath, defaults);
  }
  if (!app.isPackaged) {
    for (const file of ['reminder-events.json', 'notes.json', 'activity.json']) {
      const destination = path.join(path.dirname(configPath), file);
      if (fs.existsSync(destination)) continue;
      const source = [path.join(rootPath, file), path.join(rootPath, 'assets', file)].find(candidate => fs.existsSync(candidate));
      if (source) fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
    }
  }
  settings = validateSettings(JSON.parse(fs.readFileSync(configPath, 'utf8')));
  planner = new Planner(fs.existsSync(eventsPath) ? JSON.parse(fs.readFileSync(eventsPath, 'utf8')) : []);
  notes = validateNotes(fs.existsSync(notesPath) ? JSON.parse(fs.readFileSync(notesPath, 'utf8')) : []);
  scheduler = new ReminderScheduler(settings, Date.now());
  if (fs.existsSync(activityPath)) {
    try {
      scheduler.restore(JSON.parse(fs.readFileSync(activityPath, 'utf8')));
    } catch (error) {
      console.error('Could not restore activity progress; starting fresh:', error);
    }
  }
  persistActivity(true);
  locked = powerMonitor.getSystemIdleState(settings.idleAfterSeconds) === 'locked';
  for (const event of ['suspend', 'resume', 'lock-screen', 'unlock-screen']) {
    powerMonitor.on(event, () => {
      if (event === 'suspend') suspended = true;
      if (event === 'resume') suspended = false;
      if (event === 'lock-screen') locked = true;
      if (event === 'unlock-screen') locked = false;
      trackActivity();
    });
  }
  if (app.dock) app.dock.hide(); 
  dashboardServer = await startDashboard({
    authentication: createAuthentication({ file: path.join(path.dirname(configPath), 'auth.json') }),
    getSettings: () => settings,
    getNotes: () => notes,
    onSaveNotes: updated => {
      saveSettings(notesPath, updated);
      notes = updated;
    },
    onSaveDashboardTheme: (updated) => {
      saveSettings(configPath, updated);
      settings = updated;
    },
    getEvents: () => planner.events,
    onSaveEvents: (events) => {
      const updated = new Planner(planner.events);
      updated.configure(events);
      saveSettings(eventsPath, updated.events);
      planner = updated;
      if (currentEventId && notificationWindow) notificationWindow.close();
      trackActivity();
      pushUpcomingToBuddy();
    },
    onTestEvent: (event) => {
      if (quitting || notificationWindow || suspended || locked) return false;
      showNextReminder(eventReminder(event), settings);
      return true;
    },
    onTestNotification: (draft, reminderId) => {
      if (quitting || notificationWindow || suspended || locked) return false;
      return showNextReminder(draft.reminders.find(reminder => reminder.id === reminderId), draft);
    },
    onSave: (updated) => {
      saveSettings(configPath, updated);
      scheduler.configure(updated, Date.now());
      settings = updated;
      if (notificationWindow) notificationWindow.close();
      trackActivity();
      pushUpcomingToBuddy();
    },
    buddy: deskBuddy,
    alarms: {
      get: () => ({ ...alarms.get(), upcoming: alarms.upcomingBirthdays() }),
      save: (input) => ({ ...alarms.save(input), upcoming: alarms.upcomingBirthdays() }),
      test: (kind) => {
        specialQueue.push(kind === 'birthday'
          ? { reminder: { id: 'bday-test', name: 'Birthday', title: 'Happy birthday!', message: 'This is how birthdays look.', symbol: 'cake' }, onShown: () => deskBuddy?.birthday('Test') }
          : { reminder: { id: 'alarm-test', name: 'Alarm', title: 'Test alarm', message: 'This is how alarms look.', symbol: 'alarm-clock' }, onShown: () => deskBuddy?.alarm('Test alarm') });
        showNextReminder();
        return true;
      }
    },
    buddyReminders: () => settings.reminders,
    watchfaces: createWatchfaces(path.join(rootPath, 'assets', 'watchfaces')),
    weather: weatherService,
    onWeatherLocation: () => weatherService.refresh(),
    onBuddyConfig: () => { scheduleWeatherShow(); scheduleFaceCycle(); },
    getStatus: () => ({
      available: !suspended && !locked,
      idleSeconds: powerMonitor.getSystemIdleTime(),
      reminders: scheduler.states.map(state => ({
        id: state.reminder.id,
        name: state.reminder.name,
        title: state.reminder.title,
        message: state.reminder.message,
        icon: state.reminder.icon,
        enabled: state.reminder.enabled !== false,
        activeSeconds: Math.floor(state.activeMs / 1000),
        targetSeconds: state.reminder.intervalMinutes * 60,
        remainingSeconds: Math.max(0, Math.ceil((state.reminder.intervalMinutes * 60000 - state.activeMs) / 1000)),
        paused: !scheduler.canNotify(state.reminder),
        pending: state.pending
      }))
    })
  });
  trackActivity();
  trackingTimer = setInterval(trackActivity, 1000);
  pushUpcomingToBuddy();
  buddyTimer = setInterval(pushUpcomingToBuddy, 20000);
  weatherService.start();
  scheduleWeatherShow();
  scheduleFaceCycle();
  console.log('Settings dashboard: http://127.0.0.1:4387');
  if (app.isPackaged || devServerUrl) openDashboard();
}

if (isPrimaryInstance) {
  app.whenReady().then(startApplication).catch((error) => {
    if (error.code === 'EADDRINUSE') {
      console.error('Cannot start the dashboard: port 4387 is already in use. ' +
        'Stop the older health-tracker instance or the program using 127.0.0.1:4387, then run npm start again.');
    } else {
      console.error("Failed to start health reminders:", error);
    }
    app.exit(1);
  });
}

// Closing a reminder must not stop the background scheduler.
app.on('window-all-closed', (e) => {
  e.preventDefault();
});
