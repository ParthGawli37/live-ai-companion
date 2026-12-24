# Live AI companion

A live AI companion that replies fast, switches between free APIs and a model on your own computer, and can take on configurable personalities.

**Now:** a messenger-style chat with personalities that text like people, and automatic switching between APIs. **Next:** live voice calls, then long-term memory.

Chats are saved in your browser, on your computer. The bin at the top of a chat clears it. The person you are chatting with may text first, at most once until you answer; turn that off in Settings.

## Start it with one word (Windows)

Set it up once, in PowerShell:

```powershell
uvx --refresh-package live-ai-companion --from git+https://github.com/ParthGawli37/live-ai-companion@live companion --install
```

Then open a new terminal, whenever you like, and type:

```
companion
```

That gets the newest version, finds your API keys, starts Ollama if you have it and opens the chat. Without internet it starts the version you already have. `companion --no-update` skips the update.

Setup needs [uv](https://docs.astral.sh/uv/) (`winget install astral-sh.uv`), [Git](https://git-scm.com/downloads), and a computer signed in to GitHub, because the repository is private. It adds `companion.cmd` in `%LOCALAPPDATA%\Microsoft\WindowsApps`, where Sentinel puts its command too, and a small version file in `%LOCALAPPDATA%\live-ai-companion`. Delete both to undo it. uv keeps a cached copy of the code and packages; `uv cache clean` removes everything uv has cached.

The command follows the `live` branch.

To change settings, put your own `config.toml` or `.env` in a folder called `.companion` in your home folder. If you use a copy of the project instead, edit the files there.

## Or work from a copy of the project

```powershell
git clone -b live https://github.com/ParthGawli37/live-ai-companion
cd live-ai-companion
uv run companion
```

The chat opens at <http://127.0.0.1:8420>. Only your own computer can reach it.

## API keys

Keys you saved in Sentinel for NVIDIA, Groq or OpenRouter are found automatically, whether you used `sentinel keys set` or `setx`. The companion prints which ones it found when it starts, never the keys themselves.

To add Gemini, or to use a different key here, create a `.env` file (see `.env.example`) in the project folder, or in `.companion` if you use the one-word start. Keys in `.env` win over Sentinel's.

## Personalities

Each personality is a contact with a chat of its own.

Each one is a small text file in [`personalities`](personalities): how they think, how they talk, their accent, how they text and an example. Edits apply to your next message; reload the page to see a new file. To add your own, copy `_template.toml`, rename it and fill it in. There is no limit. With the one-word start, put your files in `.companion\personalities` in your home folder.

Personalities based on real people (`inspired_by`) are AI impressions, not the person. The app always tells the model to say so if asked and not to invent quotes or private details. Fictional characters are labelled as characters. The example lines in the files were written for this project.

The rules for good company and for texting that everyone shares are `system_prompt` and `texting` in `config.toml`.

## What it runs on

Routes in `config.toml` are tried from top to bottom. If one is out of quota, down or slow to start, the next answers and the failed one rests for a while. Reorder or edit them freely.

| Route | Reported free limit (24 Dec 2026) | Key |
| --- | --- | --- |
| Groq | about 100 requests a day | <https://console.groq.com/keys> |
| Gemini | about 500 requests a day | <https://aistudio.google.com/apikey> |
| NVIDIA | varies | <https://build.nvidia.com> |
| OpenRouter | 50 requests a day | <https://openrouter.ai/keys> |
| This computer | none | none |

Limits change often and depend on your account. Free services may keep what you send: Google says it uses free-tier Gemini chats to improve its products. For anything private, choose **This computer** in Settings. That choice never falls back to an online service.

### The model on your computer

Install [Ollama](https://ollama.com/download), then run `ollama pull qwen3.5:4b` (about 3.5 GB). For a smaller or larger model, pull it and change `model` in the last block of `config.toml`.

## Development

```powershell
uv run pytest
uv run ruff check .
```
