# BEAST MODE — Study Tracker

A Pomodoro + daily-goal + distraction tracker for a serious comeback.
Dark, minimal, athletic UI. Two accent colors do all the signalling:
**teal = Goal** (are you on pace), **ember = Beast Mode** (are you
studying clean, with zero distractions). Everything is stored on the
phone (`localStorage` inside the app's WebView) — works fully offline.

## What's inside
```
beast-mode/
├── www/
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   └── lib/
│       ├── chart.min.js                    ← Chart.js, bundled offline
│       ├── capacitor-core.js                ← Capacitor web bridge (fallback)
│       └── capacitor-local-notifications.js ← for exam reminders
├── capacitor.config.json
├── package.json
└── android/    ← appears after step 2 below
```

## 0 — Before you start: Node version
This needs **Node.js 22 or newer**. Check with:
```bash
node -v
```
If it's older, install the LTS build from **https://nodejs.org**, then
fully close and reopen VS Code before continuing.

## 1 — Preview in a browser first
Open the `beast-mode` folder in VS Code. Preview without touching
Android at all:
```bash
npx serve www
```
Open the printed `localhost` URL, then shrink the browser window (or
DevTools → device toolbar) to a phone size like 390px wide. Tap around
— start a session, hit "I got distracted" a few times, let a short
test timer (set work minutes to 1) finish, check the Stats tab.

## 2 — Turn it into an Android project
Needs [Android Studio](https://developer.android.com/studio) installed
once (brings the Android SDK + Gradle). Then, in the `beast-mode`
folder:
```bash
npm install
npx cap add android
npx cap sync android
```

## 3 — Build the APK
```bash
npx cap open android
```
Opens Android Studio. Then: **Build → Build Bundle(s) / APK(s) → Build
APK(s)**. Output lands at:
`android/app/build/outputs/apk/debug/app-debug.apk`

Install it: copy the file to your phone and tap it (allow "install
unknown apps" once), or `adb install <path>` with USB debugging on.

**Whenever you edit files in `www/`**, re-run `npx cap sync android`
before rebuilding in Android Studio.

## How it works

**Today tab** — the dual-ring dial is the main signal: outer teal ring
= hours studied vs your daily goal, inner ember ring = distraction-free
hours vs your "Beast Mode" threshold. Tap **Start Focus Session**,
type a topic, pick a category, set work/break minutes for *this*
session (defaults come from Settings but you can override every time).
Completed sessions auto-file themselves into **Morning / Noon / Night**
based on the time you started — no manual entry.

**During a session** — a big countdown ring, an **"I got distracted"**
button (just taps a counter, no overthinking), pause/resume, and a
stop button. If you hit stop while a work block is still running, the
phone vibrates and throws an original, no-nonsense motivational line
at you with two choices: keep going, or end the session anyway
(it still logs the partial time, tagged "cut short" so your stats stay
honest). Switching to another app mid-session auto-pauses the timer
and quietly counts it as a distraction — no need to remember to pause.

**Ambient sound** — tap the wave icon during a session for a 40Hz
binaural-style beat or brown noise, generated live with the Web Audio
API (no audio files, works offline, volume slider included).

**Stats tab** — current streak (consecutive days you hit your goal),
a weekly bar chart (hours per day vs your goal line, with week
navigation), a category pie chart, and an 18-week GitHub-style heatmap
for long-term consistency.

**Exams tab** — add a name + date, optionally set a reminder (1 day /
3 days / 1 week before). The countdown badge is always visible in-app
(red ≤3 days, amber ≤7, teal further out) — that part always works.
The plugin also *attempts* a real Android notification at 9am on the
reminder date via `@capacitor/local-notifications`; this needs
notification permission (Android will prompt once) and only works in
the built APK, not the browser preview. If it doesn't fire on your
device, the in-app countdown is the reliable fallback — nothing else
depends on it.

**Settings** (gear icon) — daily goal hours, Beast Mode threshold
hours, default work/break minutes, and your category list.

## Customizing before you build
- **App name / package id** — `capacitor.config.json` (`appId`,
  `appName`) before running `npx cap add android`.
- **Default categories, goal, thresholds** — edit `DEFAULT_DATA` at
  the top of `www/app.js`, or just change them from in-app Settings.
- **Motivational lines** — the `QUOTES` array near the top of
  `www/app.js`. All written specifically for this app; add your own
  or personalize them further (your parents, your program, your
  friends by name — whatever actually hits).
- **App icon / splash screen** — after `npx cap add android`, replace
  images under `android/app/src/main/res/`, or use
  [`@capacitor/assets`](https://github.com/ionic-team/capacitor-assets).

All data lives in the browser's `localStorage` inside the app —
uninstalling clears it. There's no export button in this version (ask
if you want a CSV export added, like the money tracker app has).
