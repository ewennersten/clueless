# Privacy

Clueless is a desktop app that runs entirely on your computer. This document describes
what it stores and what, if anything, ever leaves your machine. It applies to the
source code in this repository; if you run a modified build, check its changes.

## The short version

- **Nothing you create leaves your computer.** Tasks, boards, people, meeting
  transcripts, summaries and notes are stored in a local SQLite database.
- **No telemetry.** No analytics, crash reports, usage statistics or identifiers are
  collected or sent anywhere.
- **No accounts, no server, no sync, no auto-updater, no license checks.**
- **Audio is not kept.** By default recordings are not saved to disk; audio is
  processed in memory for transcription. (A later version adds a short-lived
  temporary audio file for a higher-accuracy pass, deleted as soon as that pass
  finishes.)

## What is stored, and where

All data lives in the app's data directory
(`~/Library/Application Support/io.github.ewennersten.clueless/` on macOS):

| Data | Where |
|---|---|
| Boards, tasks, properties, people, comments, activity history | `clueless.sqlite` |
| Meeting transcripts, summaries and notes | `clueless.sqlite` |
| Preferences (language, devices, shortcuts) | small JSON files next to the database |
| Downloaded models (speech recognition, language models) | the `models` folders in the data directory |

You can delete any of it at any time; removing the data directory removes everything.

## Network access

The app itself contacts the network **only** when you explicitly download a model.
Those downloads come from Hugging Face (`huggingface.co`), are pinned to fixed
revisions and, where available, verified with checksums. No information about you or
your data is sent with these requests beyond what any HTTPS download involves (your IP
address and a standard user agent).

If you choose Ollama as the summary provider, Clueless sends meeting text to the
Ollama server you configure. By default that is `localhost` — your own computer. If
you point it at another machine, the app warns you, because meeting text would then
leave this computer.

The complete list of hosts, including those used only when building from source, is in
[docs/NETWORK.md](docs/NETWORK.md).

## Permissions

On macOS, Clueless asks for microphone access and for system-audio / screen-recording
access, which are needed to transcribe meetings. They are only used while you record.

## Changes

Changes to this document are tracked in the repository history.
