<p align="center"><img src="assets/icon.png" width="88" alt="Jot icon"></p>

# Jot - Minimal ToDo Agent

<p align="center">A minimal Todo agent that turns everyday progress into a journal with AI.</p>

<p align="center"><a href="https://github.com/cenzihan/Jot/releases"><img src="https://img.shields.io/badge/platform-Windows-0078D4?logo=windows&logoColor=white" alt="Windows"></a> <a href="https://github.com/cenzihan/Jot/releases"><img src="https://img.shields.io/github/v/release/cenzihan/Jot?include_prereleases&label=version" alt="Latest version"></a> <a href="https://github.com/cenzihan/Jot/actions/workflows/test.yml"><img src="https://github.com/cenzihan/Jot/actions/workflows/test.yml/badge.svg?branch=main" alt="Build status"></a> <a href="LICENSE"><img src="https://img.shields.io/github/license/cenzihan/Jot" alt="MIT License"></a></p>

<p align="center"><a href="README_CN.md">中文</a> · <a href="https://github.com/cenzihan/Jot/releases">Download</a> · <a href="docs/API.md">API docs</a></p>

Jot is a minimal Windows desktop Todo agent. It stays as a small, draggable capsule until you need it. Open it to plan your day, keep longer-term Todos, or talk to an AI that can help organize both. **The journal grows from completed actions**, so you can look back on your work without maintaining a separate log by hand.

![Jot Today view with focused actions, progress, a collapsed completed section, and the AI conversation](docs/images/chat.png)

## ✨ Why Jot?

Most Todo apps ask you to spend time organizing the list itself. Jot keeps the structure light: **Today** is for the next small step, **Todo** is for work that takes longer, and the **journal** remembers what you finished.

You can add and check off items yourself, or simply tell Jot what happened. With a model connected, Jot can turn a conversation into Today actions, Todos, and completion records, then **show you what changed with an undo option**. A Today action can relate to a Todo without making the long-term goal disappear when one step is done.

## What you can do

- 📅 **Today and Todo, each in its place.** Keep short-term actions away from longer-term plans. Today puts unfinished actions first, folds completed ones away, and keeps quick notes separate. See your plans and records in the day, week, or month calendar.
- 📓 **A journal that follows your work.** Completed actions appear in the journal with simple counts. Add a completion note when you want more context. Ordinary quick notes remain separate from completed work.
- ✨ **AI that helps with the organizing.** Save multiple OpenAI-compatible or Anthropic model profiles, test each connection, and switch in one click. Manage records through a streaming conversation; Jot can suggest linking a new Today action to an existing Todo, with your confirmation. It can also summarize selected local Codex, Claude, or other supported agent records.
- 🧠 **A small, useful memory.** Keep stable preferences in your own words while Jot automatically refreshes a short summary of recent conversations. The summary does not change your tasks or journal.
- 🎙️ **Voice when typing is inconvenient.** Speech recognition has its own configuration. Review and edit the transcript before sending it to chat.
- 🖤 **A calm desktop presence.** The Black Default capsule is small and still. Open it with a click or shortcut, switch to a white capsule, or import a compatible Codex Pet skin.

![Black Default capsule](docs/images/default-black.png)

## 🚀 Get started

1. Download the Windows package from [Releases](https://github.com/cenzihan/Jot/releases), extract it, and run `Jot.exe`.
2. Start using Today and Todo immediately. To use the agent, add your API address, key, and model in Settings. Speech recognition is configured separately.
3. Press `Ctrl + Shift + J` to open Jot, or `Ctrl + Shift + Space` to start or stop voice input.

## Development

Running from source requires Windows and Node.js 24 or later. Download the **Windows x64 Installer (.msi)** for **Node.js 24 LTS** from the [Node.js website](https://nodejs.org/en/download/) and keep the default PATH options. To install the current LTS from PowerShell, use WinGet.

```powershell
winget install --id OpenJS.NodeJS.LTS --exact --source winget --silent --accept-package-agreements --accept-source-agreements
```

After installation, close the old PowerShell window and open a new one in the directory containing `package.json`. Check that both version commands succeed, install the dependencies, and then start Jot.

```powershell
node --version
npm.cmd --version
npm.cmd ci
npm.cmd start
```

`src/` contains the app, `assets/` its visual assets, `docs/` the API guide and screenshots, and `test/` the tests. Run `npm.cmd test` and `npm.cmd run test:ui` to verify changes. See [API docs](docs/API.md) for the record and agent interfaces and [AGENTS.md](AGENTS.md) for contributor guidance.

Jot stores records locally and uses the provider you configure for AI features. Source code is available under the [MIT License](LICENSE).
