# Ask to record when the microphone is in use — design

## Why

A meeting is only useful in Clueless if it was recorded, and today the user has to
remember to press ⌥⌘R or the tray when Teams or Zoom starts. Missed starts are the
most common way a meeting is lost. Clueless can see when another app opens the
microphone and offer to record, so remembering is no longer needed.

## What the maintainer asked for

"Kan vi göra så att clueless ser när mikrofonen används av datorn och då kommer en
liten ruta upp från toppen av skärmen och frågar om vi ska starta inspelning?"

Answers given on 2026-11-17:

- **Which apps:** every app except Clueless itself. The banner has "Don't ask for
  <app>", so dictation, Voice Memos and the like can be silenced once.
- **When the call ends** (the other app releases the mic): do nothing. The user
  stops the recording as today.
- **Unanswered banner:** it hides after 20 s and does not ask again during the same
  call. It never takes focus from the meeting app. The setting is on by default
  and lives in Settings → Recording.
- **Order:** built before the phase-3 calendar view.

## Goals

- When another app starts using the microphone and Clueless is not recording, a
  small banner slides in at the top center of the screen and asks whether to
  record.
- Starting from the banner is as reliable as starting from the shortcut or the
  tray.
- Being asked is never in the way. The banner never steals focus, asks once per
  call, and can be silenced per app or turned off altogether.

## Non-goals

- Stopping, or offering to stop, when the call ends (the maintainer chose "do
  nothing").
- Recognizing meetings from calendar events, window titles or the camera.
- Telling Google Meet apart from other mic use in a browser. The browser is one
  app.
- Windows. The watcher sits behind `#[cfg(target_os = "macos")]`. Other platforms
  never show the banner.

## Anti-goals

- A banner that keystrokes from the meeting app land in, or that pulls Teams out of
  focus. Either one makes the feature worse than none.
- Asking again and again during one call, for example when the user mutes, changes
  device or the app briefly reopens the mic.
- Any network use, any new permission prompt, or any recording before the user
  says yes.

## Design

### Behavior

1. **Detect.** About once a second, Rust lists the audio client processes
   (CoreAudio `kAudioHardwarePropertyProcessObjectList`, via `cidre`'s
   `core_audio::System::processes()`). It keeps those whose
   `is_running_input()` is true and drops Clueless's own pid. Each such process is
   a *mic user* with its bundle id and a display name. Reading this needs no
   permission.
2. **Start of use.** A mic user that is seen continuously for **2 s** starts a
   *call* for that bundle id. The 2 s filter keeps an app that opens the mic for a
   moment from triggering anything.
3. **Ask.** When a call starts, the banner shows if all of these hold:
   - the setting is on;
   - Clueless is not recording;
   - the bundle id is not on the ignore list;
   - no banner is showing already.

   One call gets at most one banner.
4. **End of use.** A call ends when its app has been absent from the mic for **5 s**.
   The next use starts a new call that can ask again. The 5 s grace rides through
   device switches and brief reopenings. (Muting in Teams or Zoom normally keeps
   the mic open, so it does not end the call. Check this in the real app.)
5. **The banner hides** when:
   - the user answers;
   - 20 s pass;
   - the asking app's call ends;
   - a recording starts in any other way (shortcut, tray, Meetings page).

### The banner

- A separate small window (label `mic-prompt`, route `/mic-prompt`). It has no
  decorations, a transparent background with a rounded `surface` card, stays on
  top, has no Dock or taskbar entry and is about 380 × 76 pt. It sits centered
  8 pt below the menu bar on the screen with the mouse pointer, or on the main
  screen if the pointer can't be read. It is also visible over full-screen apps
  and on every Space.
- It is shown without taking focus. The meeting app stays the key window.
- Content, all text in i18n:
  - Title: "**Teams** använder mikrofonen" / "**Teams** is using the microphone".
    When no name is known: "Mikrofonen används" / "The microphone is in use".
  - Line: "Spela in mötet?" / "Record the meeting?"
  - Buttons: **Spela in** / **Record** (primary), **Inte nu** / **Not now**, and a
    quiet text button **Fråga inte för Teams** / **Don't ask for Teams**.
- It uses house controls only (`features/ui` Button) and tokens only. A short
  slide-down on show is allowed, and none under `prefers-reduced-motion`.

### Answers

- **Record:** hide, then start a recording exactly as the tray does
  (`recorder::start` with the default language; the meeting type is Remote, the
  existing default). On success the main window is **not** brought up (Claude's
  call). The meeting app keeps focus, and the tray shows that recording is on. On
  failure, the same path as a failed tray start applies: a missing model opens
  Settings → Models, any other error focuses the main window with its toast.
- **Not now:** hide. This call is not asked again.
- **Don't ask for <app>:** add `{ bundleId, name }` to the ignore list (no
  duplicates) and hide.
- **20 s without an answer:** like Not now.

### Settings → Recording

- A check row: **Fråga om inspelning när mikrofonen används** / **Ask to record
  when the microphone is in use**. Hint: "En ruta högst upp på skärmen när en annan
  app börjar använda mikrofonen." / "A banner at the top of the screen when
  another app starts using the microphone." The row is on by default.
- Below it, when the list is not empty: **Frågar inte för** / **Not asking for**.
  It is a list of the ignored apps by name, each with a **Ta bort** / **Remove**
  button.

### Data model

All of this is preferences, not domain data: it goes in `MeetingPrefs` (`ui.json`),
so there is no migration and no activity log.

```rust
pub struct MeetingPrefs {
    // …existing fields…
    /// Ask to record when another app starts using the microphone.
    pub mic_prompt: bool,               // default true
    /// Apps the mic prompt never asks for.
    pub mic_prompt_ignored: Vec<IgnoredApp>, // default empty
}

pub struct IgnoredApp { pub bundle_id: String, pub name: String }
```

`#[serde(default)]` already makes old `ui.json` files read the new defaults.

### Commands and events (desktop-only, like quick add; not `clueless_commands.rs`)

- `mic_prompt_answer(answer: "record" | "later" | "ignore")`: acts on the
  banner that is currently showing. If none is showing, it does nothing.
- Event `clueless://mic-prompt` → banner window, payload
  `{ bundleId: string, name: string | null }`, emitted each time it is shown.
- The typed wrapper `micPrompt.answer(answer)` lives in `frontend/src/lib/desktop.ts`.
  The browser mock handles `mic_prompt_answer` in `mocks/tauri/core.ts`.

### Docs

- SPEC §4 Flow, step 1: one bullet for the mic prompt with the rules above.
- ROADMAP: a phase-2 follow-up item, ticked when it lands.
- HANDOVER: the manual checks below and the known limits (a browser counts as one
  app; helper process names).

## Constraints

- Local only. No network, no telemetry and no new permission. The process list is
  public CoreAudio state.
- There are no new dependencies. `cidre` (already pinned at rev `a9587fa`) and `objc`
  are in the app crate.
- It needs macOS 14 or later for the process object list. On an older system,
  `processes()` returns an error. The watcher logs it once and stops, and the app
  keeps working.
- Strings go through i18n in en and sv, styling uses tokens only, and the controls
  are house controls.

## Left to the builder

- How to show the window without activating the app. Tauri's `show()` may call
  `makeKeyAndOrderFront`. The fallback is `orderFrontRegardless` on the `NSWindow`
  via `objc`, with `canBecomeKey` left alone. Verify in the real app (see the
  manual checks).
- The display name: `NSRunningApplication.localizedName` for the pid (via `objc`).
  Helper processes need care, because a browser's audio may come from a
  "…Helper" or `com.apple.WebKit.GPU` process. Prefer the name of the app the
  helper belongs to if it can be found cheaply; otherwise show no name (the
  "Mikrofonen används" title). Do not guess names from bundle ids.
- Polling against a CoreAudio property listener. Polling at 1 s is the plan
  (simple and robust). A listener is fine if it stays as small.

## Manual checks (real app, before calling it done)

1. Start a Teams or Zoom call while typing in its chat. The banner shows within
   about 3 s, and keystrokes keep going to Teams.
2. Click Spela in. Recording starts, the tray shows it, and Teams keeps focus.
3. Mute and unmute in Teams. No second banner appears.
4. Use a full-screen Zoom window. The banner is visible.
5. Use Google Meet in Chrome and in Safari. Check which name shows, if any, and that
   "Don't ask" silences only that browser.
6. Use dictation (fn fn). The banner shows. "Don't ask" silences it next time.
7. Start recording with ⌥⌘R while the banner shows. The banner hides.

## Calls made by Claude (not the maintainer)

- 2 s before asking, 5 s before a call counts as ended, a 1 s poll.
- At most one banner at a time. A call that starts while another app's banner shows
  is not asked later (not queued).
- Record does not bring up the main window.
- The banner shows on the screen with the pointer.
- The ignore list stores the name next to the bundle id so Settings can show it.
- The settings live in `MeetingPrefs`/`ui.json`, not the database.

## Questions for the maintainer

1. When you click Spela in, should the main window stay in the background, so Teams
   keeps focus and the tray shows recording? *(Assumed: yes. The alternative is
   to open the recording view, as the shortcut does.)*
2. Should the banner show on the screen with the mouse pointer? *(Assumed: yes.
   The alternative is always the main screen.)*
