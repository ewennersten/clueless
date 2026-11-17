# Mic prompt Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When another app starts using the microphone and Clueless is idle, a
banner at the top of the screen asks whether to record.

**Architecture:** A pure state machine (`MicWatch`) in the app crate turns
once-a-second snapshots of mic users into show/hide actions. A macOS-only sampler
fills the snapshots from CoreAudio via `cidre`. A small Tauri window (`/mic-prompt`)
shows the banner without taking focus, and its answer comes back via one desktop
command. Preferences go in `MeetingPrefs` (`ui.json`).

**Tech Stack:** Rust (Tauri 2.6, cidre, objc), Next.js static export, React,
react-i18next, Playwright against the browser mock.

**Spec:** `docs/superpowers/specs/2026-11-17-mic-prompt-design.md`

## Global Constraints

- House controls only (`frontend/src/features/ui`), never native macOS controls (no native select, date input or checkbox).
- Token-only styling. i18n for every string, en and sv (`frontend/src/i18n/locales/{en,sv}.json`). No literal strings in `src/features/**`.
- No network, no telemetry, no new dependency, no new permission prompt.
- Platform code goes behind `#[cfg(target_os = "macos")]`. Other targets compile and never show the banner.
- `cargo fmt -p clueless-core` only (never `--all`). `clueless-core` is clippy `-D warnings`.
- The commit trailer is exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Work happens directly on main, with small commits in English.
- Before anything that writes `frontend/.next` (build, e2e), check `lsof -nP -iTCP:3118 -sTCP:LISTEN`. If a server is there, do not stop it. Ask instead.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&`/`;` chains, no pipes into head/tail.
- Never delete model files in the app data dir. Never commit the untracked `temp/` folder.
- Values from the spec:
  - 2 s before asking (`START_AFTER`);
  - 5 s before a call ends (`END_AFTER`);
  - 20 s before an unanswered banner hides (`PROMPT_FOR`);
  - a 1 s poll;
  - a window of about 380 × 76, 8 pt below the menu bar.

## Review Focus

1. Focus theft. Showing the banner must not make Clueless the active app. Only the real app can check this, so it is manual check 1 in the spec. Task 4's code must not call `set_focus`.
2. Recording that starts by other means while the banner shows must hide it. Test: `recording_hides_the_banner` (Task 2).
3. Flapping. An app that drops the mic for under 5 s must not get a second banner. Test: `a_short_gap_is_the_same_call` (Task 2).
4. Two apps at once. A second app must not replace a visible banner, and if its call is still going after the first banner is answered, it is not asked either. Test: `one_banner_at_a_time` (Task 2).
5. Old `ui.json` files without the new keys read the defaults. Test: `mic_prompt_defaults_on_with_no_ignored_apps` (Task 1).

---

### Task 1: Preferences

**Files:**
- Modify: `crates/clueless-core/src/model.rs` (`MeetingPrefs`, around L1177-L1209, plus its tests)
- Regenerate: `frontend/src/bindings/` (`MeetingPrefs.ts`, new `IgnoredApp.ts`)
- Modify: `frontend/src/mocks/meeting-prefs.ts` (mirror of the defaults)

**Interfaces:**
- Produces:
  - `MeetingPrefs.mic_prompt: bool` (default `true`, TS `micPrompt`);
  - `MeetingPrefs.mic_prompt_ignored: Vec<IgnoredApp>` (default empty, TS `micPromptIgnored`);
  - `IgnoredApp { bundle_id: String, name: String }` (camelCase, `#[ts(export)]`);
  - `MeetingPrefs::ignore_app(&mut self, bundle_id: &str, name: &str)`, which adds it unless the bundle id is already there.

- [ ] **Step 1: Write the failing tests** in `model.rs`'s test module:

```rust
#[test]
fn mic_prompt_defaults_on_with_no_ignored_apps() {
    let prefs: MeetingPrefs = serde_json::from_str(r#"{"neverKeepAudio":true}"#).unwrap();
    assert!(prefs.mic_prompt);
    assert!(prefs.mic_prompt_ignored.is_empty());
}

#[test]
fn ignoring_an_app_twice_keeps_one_entry() {
    let mut prefs = MeetingPrefs::default();
    prefs.ignore_app("com.apple.VoiceMemos", "Voice Memos");
    prefs.ignore_app("com.apple.VoiceMemos", "Röstmemon");
    assert_eq!(prefs.mic_prompt_ignored, vec![IgnoredApp { bundle_id: "com.apple.VoiceMemos".into(), name: "Voice Memos".into() }]);
}
```

- [ ] **Step 2:** Run `cargo test -p clueless-core mic_prompt` and `cargo test -p clueless-core ignoring_an_app`. Both should fail to compile.
- [ ] **Step 3: Implement** the fields, `IgnoredApp` and `ignore_app`, and add the defaults to `impl Default`.
- [ ] **Step 4:** Run `cargo test -p clueless-core`. Expect PASS. Then run `cargo clippy -p clueless-core --all-targets -- -D warnings` and `cargo fmt -p clueless-core`.
- [ ] **Step 5:** Run `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings`. Add `micPrompt: true, micPromptIgnored: []` to `mocks/meeting-prefs.ts`. Then run `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit`, which should be clean.
- [ ] **Step 6: Commit:** "Mic prompt: preferences".

### Task 2: The watcher state machine

**Files:**
- Create: `frontend/src-tauri/src/mic_prompt/mod.rs` (module root: `pub mod watch;`, with platform code from Tasks 3-4)
- Create: `frontend/src-tauri/src/mic_prompt/watch.rs` (pure logic and `#[cfg(test)] mod tests`)
- Modify: `frontend/src-tauri/src/lib.rs` (`pub mod mic_prompt;`)

**Interfaces:**
- Produces:

```rust
pub const START_AFTER: Duration = Duration::from_secs(2);
pub const END_AFTER: Duration = Duration::from_secs(5);
pub const PROMPT_FOR: Duration = Duration::from_secs(20);

#[derive(Clone, Debug, PartialEq)]
pub struct MicUser { pub bundle_id: String, pub name: Option<String> }

pub struct Context<'a> { pub enabled: bool, pub recording: bool, pub ignored: &'a [String] }

#[derive(Debug, PartialEq)]
pub enum Action { Show(MicUser), Hide }

pub struct MicWatch { /* calls by bundle id: first_seen, last_seen, asked; shown: Option<(bundle_id, shown_at)> */ }
impl MicWatch {
    pub fn new() -> Self;
    /// One poll. `users` are the apps using the mic right now (Clueless excluded, one per bundle id).
    pub fn tick(&mut self, now: Instant, users: &[MicUser], cx: &Context) -> Vec<Action>;
    /// The user answered (any answer) or the banner was closed: hide without asking again this call.
    pub fn answered(&mut self) -> Option<String>; // the bundle id that was showing
}
```

Rules, in the spec's words:
- A call starts after its app has been seen continuously for `START_AFTER`.
- A call ends when the app has been absent for `END_AFTER`.
- Each call is asked at most once. Showing it marks it asked. A call that starts while another app's banner shows is also marked asked. It is not queued.
- Show only when `enabled`, `!recording`, the app is not in `ignored`, and nothing is showing.
- Hide when any of these happens:
  - `recording` becomes true;
  - the shown app's call ends;
  - `PROMPT_FOR` has passed since the banner was shown.

- [ ] **Step 1: Write the failing tests.** Drive `tick` with a fake `Instant` base plus offsets.
  - `asks_after_two_seconds_of_use`: at t=0 and t=1 s there is no action. At t=2 s the result is `[Show(teams)]`.
  - `a_blip_never_asks`: the app is seen at t=0, absent at t=1 s, and there is no action through t=10 s.
  - `asks_once_per_call`: after `Show`, the 20 s timeout gives `[Hide]` at t=22 s. The app is still present at t=60 s and there is no action.
  - `a_short_gap_is_the_same_call`: the app is shown, then `answered()`, then absent for t=3-6 s (under 5 s) and present again. Nothing is shown through t=30 s.
  - `a_new_call_asks_again`: the app is absent for 6 s after a call. When it returns, `Show` comes 2 s later.
  - `call_end_hides_the_banner`: while the banner shows, the app is absent for 5 s, which gives `[Hide]`.
  - `recording_hides_the_banner`: while the banner shows, a tick with `recording: true` gives `[Hide]`. While `recording` is true, a new app never gets a `Show`.
  - `disabled_or_ignored_never_asks`: `enabled: false` gives no `Show`. `ignored: ["com.microsoft.teams2"]` gives no `Show` for Teams, while Zoom is still asked.
  - `one_banner_at_a_time`: Teams is shown. Zoom starts at t=3 s and gets no `Show` while Teams shows. After `answered()`, Zoom (still in its call, which was marked asked when it started during the banner) is not asked.
- [ ] **Step 2:** Run `cargo test -p clueless --lib mic_prompt::watch`. Expect FAIL.
- [ ] **Step 3: Implement** `MicWatch`.
- [ ] **Step 4:** Run `cargo test -p clueless --lib mic_prompt::watch`. Expect PASS. Then run `cargo clippy -p clueless --all-targets` and check for no new warnings in `mic_prompt`.
- [ ] **Step 5: Commit:** "Mic prompt: watcher state machine".

### Task 3: macOS sampler

**Files:**
- Create: `frontend/src-tauri/src/mic_prompt/macos.rs` (`#[cfg(target_os = "macos")]`)

**Interfaces:**
- Produces: `pub fn mic_users(own_pid: i32) -> Result<Vec<MicUser>, String>`.

Steps:
- Use `cidre::core_audio::System::processes()` and keep `p.is_running_input() == Ok(true)` where `p.pid() != own_pid`.
- Get the bundle id from `p.bundle_id()`. A process without one is skipped.
- Dedupe by bundle id.
- Get `name` from `NSRunningApplication runningApplicationWithProcessIdentifier:` → `localizedName` via `objc`, or `None`.
- For a helper process, try the owning app. If the bundle id ends in `.helper` or contains `.helper.`, strip that part and look up a running app with the stripped bundle id. Otherwise use `None`. Never derive a name from the bundle id text itself.
- An `Err` from `processes()` (macOS < 14) becomes `Err(String)`.

- [ ] **Step 1:** Implement it. No unit test is possible, because this is hardware state. Add a `#[test] #[ignore]` `lists_mic_users_without_panicking` that calls `mic_users(std::process::id() as i32)` and prints the result. It is used by Task 5's manual check.
- [ ] **Step 2:** Run `cargo build -p clueless`. It should compile with no new warnings.
- [ ] **Step 3: Commit:** "Mic prompt: list apps using the microphone on macOS".

### Task 4: Banner window, poll loop and answer command

**Files:**
- Modify: `frontend/src-tauri/src/mic_prompt/mod.rs`
- Modify: `frontend/src-tauri/src/lib.rs` (call `mic_prompt::setup(&app_handle)` next to `quick_add::setup`, and register `mic_prompt::mic_prompt_answer` in the invoke handler)

**Interfaces:**
- Consumes:
  - `MicWatch` and `Action` (Task 2);
  - `mic_users` (Task 3);
  - `meetings::prefs::{load, save}`;
  - `MeetingPrefs::ignore_app` (Task 1);
  - `meetings::recorder::status(app)`;
  - `meetings::recorder::start(app, None)`;
  - the private `start_failure_page` path. Expose a `pub(crate) async fn start_quietly<R: Runtime>(app: &AppHandle<R>)` in `recorder.rs` that behaves like `start_and_show` except that on success it does not open the main window.
- Produces:
  - `pub const WINDOW_LABEL: &str = "mic-prompt";`
  - `pub const SHOWN_EVENT: &str = "clueless://mic-prompt";` with the payload `{ bundleId, name }` (camelCase `serde`);
  - `#[tauri::command] pub async fn mic_prompt_answer<R: Runtime>(app: AppHandle<R>, answer: String) -> Result<(), String>`, where `answer` ∈ `record | later | ignore` and anything else is `Err`;
  - `pub fn setup<R: Runtime>(app: &AppHandle<R>)`. On macOS it spawns the 1 s loop. Elsewhere it does nothing.

Steps:
- The watcher sits in managed state as `Mutex<(MicWatch, Option<MicUser>)>` (the user currently shown).
- In the loop, `Show` positions the window and shows it, then emits `SHOWN_EVENT`. `Hide` hides it.
- Window builder: copy `quick_add::show` with these changes:
  - `inner_size(380.0, 76.0)`;
  - `transparent(true)`;
  - `focused(false)`;
  - `visible_on_all_workspaces(true)`;
  - `always_on_top(true)`;
  - `skip_taskbar(true)`;
  - `decorations(false)`;
  - `resizable(false)`;
  - no `center()`.
- Position: the monitor under `app.cursor_position()`, falling back to `primary_monitor()`. Center x, with y = monitor top + menu-bar height + 8 (use the work area if Tauri gives it).
- Show it without activating the app. The spec's "Left to the builder" names the `orderFrontRegardless` fallback. Never call `set_focus`.
- `answer`:
  - every answer first calls `watch.answered()` and hides the window;
  - `record` then calls `start_quietly`;
  - `ignore` loads prefs, calls `ignore_app` and saves.

- [ ] **Step 1: Write the failing test** in `mod.rs`: `parse_answer_accepts_the_three_answers_only`, which tests a small `fn parse_answer(&str) -> Option<Answer>`.
- [ ] **Step 2:** Run `cargo test -p clueless --lib mic_prompt`. Expect FAIL, then implement it. Expect PASS.
- [ ] **Step 3:** Implement the loop, the window and the command. Run `cargo build -p clueless`. Then run the drift test, `cargo test -p clueless --lib clueless_commands::tests`, which should still pass. This command is desktop-only, like `quick_add_show`, not in `commands!`.
- [ ] **Step 4: Commit:** "Mic prompt: banner window and answers".

### Task 5: Banner page

**Files:**
- Create: `frontend/src/app/mic-prompt/page.tsx` (renders `MicPromptWindow`, like `app/quick-add/page.tsx`)
- Create: `frontend/src/features/micprompt/MicPrompt.tsx`
- Modify: `frontend/src/components/shell/AppShell.tsx` (`/mic-prompt` renders alone, like `/quick-add`)
- Modify: `frontend/src/lib/desktop.ts` (`MIC_PROMPT_EVENT`, `MicPromptShown`, `micPrompt.answer(answer: 'record' | 'later' | 'ignore')`)
- Modify: `frontend/src/mocks/tauri/core.ts` (the handler `mic_prompt_answer` records the last answer on `window.__micPromptAnswers` for e2e)
- Modify: `frontend/src/i18n/locales/en.json`, `sv.json`
- Test: `frontend/tests/e2e/mic-prompt.spec.ts`

**Interfaces:**
- Consumes: `SHOWN_EVENT` and its payload, and `mic_prompt_answer` (Task 4).

i18n keys under `micPrompt`:

| key | en | sv |
|---|---|---|
| `title` | `{{app}} is using the microphone` | `{{app}} använder mikrofonen` |
| `titleUnknown` | `The microphone is in use` | `Mikrofonen används` |
| `question` | `Record the meeting?` | `Spela in mötet?` |
| `record` | `Record` | `Spela in` |
| `later` | `Not now` | `Inte nu` |
| `ignore` | `Don't ask for {{app}}` | `Fråga inte för {{app}}` |

- Show the ignore button only when a name is known.
- The page body is transparent. The card uses `bg-surface`, a border token and a rounded corner.
- The slide-down uses `motion-safe:`.

- [ ] **Step 1: Write the failing e2e test.** Use the event helper that `mocks/tauri/event.ts` exposes to emit from the page (see how other specs trigger Tauri events, and add a small `emitMock(name, payload)` to `tests/e2e/helpers.ts` if none exists).
  - `the banner names the app and records on click`: go to `/mic-prompt?mock=reset` and emit `clueless://mic-prompt` with `{ bundleId: 'com.microsoft.teams2', name: 'Microsoft Teams' }`.
    - Expect the text `Microsoft Teams is using the microphone`.
    - Click `Record` and expect `__micPromptAnswers` to equal `['record']`.
  - `without a name it hides the ignore button`: emit `{ bundleId: 'com.apple.WebKit.GPU', name: null }`.
    - Expect `The microphone is in use`.
    - Expect no button matching `/Don't ask/`.
    - Click `Not now` and expect `['later']`.
- [ ] **Step 2:** Check port 3118 first, then run `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- mic-prompt`. Expect FAIL.
- [ ] **Step 3:** Implement the page, the component, the desktop wrapper, the mock and the i18n keys.
- [ ] **Step 4:** Run the e2e test again, then `lint`, `check:i18n`, `check:style` and `exec tsc --noEmit`. All should be clean.
- [ ] **Step 5: Commit:** "Mic prompt: banner page".

### Task 6: Settings and docs

**Files:**
- Modify: `frontend/src/features/settings/RecordingSettings.tsx` (a `CheckRow` after `notifyReady`, plus the ignored list)
- Modify: `frontend/src/i18n/locales/en.json`, `sv.json`
- Test: `frontend/tests/e2e/settings.spec.ts`
- Modify: `docs/SPEC.md` (§4 Flow step 1), `docs/ROADMAP.md`, `docs/HANDOVER.md`

i18n keys under `settings.recording`:

| key | en | sv |
|---|---|---|
| `micPrompt` | `Ask to record when the microphone is in use` | `Fråga om inspelning när mikrofonen används` |
| `micPromptHint` | `A banner at the top of the screen when another app starts using the microphone.` | `En ruta högst upp på skärmen när en annan app börjar använda mikrofonen.` |
| `micPromptIgnored` | `Not asking for` | `Frågar inte för` |
| `micPromptRemove` | `Remove` | `Ta bort` |

- The list is hidden when it is empty. Each row shows the name and a house `Button` labelled `Remove` with `aria-label` "Remove <name>" (add the key `micPromptRemoveLabel`: `Remove {{app}}` / `Ta bort {{app}}`).

- [ ] **Step 1: Write the failing e2e test** `mic prompt setting and ignored apps`. Seed the mock prefs with `micPromptIgnored: [{ bundleId: 'com.apple.VoiceMemos', name: 'Voice Memos' }]` through `mockMeetingPrefs` (via `page.evaluate` on the mock `meeting_prefs_set`).
  - Open Settings and see the check row checked.
  - Uncheck it and expect `meeting_prefs_get().micPrompt === false`.
  - Click `Remove Voice Memos` and expect the list to be gone and `micPromptIgnored` to equal `[]`.
- [ ] **Step 2:** Run it. Expect FAIL. Implement it, then run it again. Expect PASS.
- [ ] **Step 3: Docs.**
  - SPEC §4 step 1 gets a bullet: "**Ask to record:** when another app (not Clueless) has used the microphone for 2 s and nothing is recording, a banner at the top of the screen asks to record (Record / Not now / Don't ask for <app>); it never takes focus, hides after 20 s, asks once per call (a call ends 5 s after the app releases the mic) and can be turned off or un-ignored in Settings → Recording (decided 2026-11-17)."
  - ROADMAP gets the item under phase 2 follow-ups, ticked.
  - HANDOVER gets the spec's seven manual checks and the known limits.
- [ ] **Step 4:** Run the full verification:
  - `cargo test -p clueless-core`;
  - `cargo test -p clueless --lib`;
  - `cargo clippy -p clueless-core --all-targets -- -D warnings`;
  - the full `test:e2e` (check port 3118 first);
  - `lint`, `check:i18n` and `check:style`.

  All should pass, except the known load-flaky test `controls.spec.ts` "an open calendar swallows single-key shortcuts". If it fails, rerun it alone.
- [ ] **Step 5: Commit:** "Mic prompt: setting, ignored apps and docs".

### After the tasks (controller, with the maintainer)

- Build a release, install it in /Applications as in earlier releases, and go through the spec's manual checks together with the maintainer. Run `cargo test -p clueless --lib lists_mic_users -- --ignored --nocapture` during a Teams call to see the real bundle ids and names.
- Ask before pushing.
