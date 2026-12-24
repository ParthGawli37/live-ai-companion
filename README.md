# Live AI companion

A live AI companion that replies fast, switches between free APIs and a model on your own computer, and can take on configurable personalities.

**Now:** streaming text chat with automatic switching. **Next:** personalities as config files, then live voice, then memory. Chats are not saved yet, so reloading the page starts a new one.

## Start it (Windows, PowerShell)

```powershell
winget install astral-sh.uv        # once, then open a new terminal
git clone -b fast-text-chat https://github.com/ParthGawli37/live-ai-companion
cd live-ai-companion
uv run companion
```

The chat opens at <http://127.0.0.1:8420>. Only your own computer can reach it.

## API keys

Keys you saved in Sentinel for NVIDIA, Groq or OpenRouter are found automatically, whether you used `sentinel keys set` or `setx`. The companion prints which ones it found when it starts, never the keys themselves.

To add Gemini, or to use a different key here, run `copy .env.example .env` and paste the key into `.env`. Keys in `.env` win over Sentinel's.

## Who answers

Routes in `config.toml` are tried from top to bottom. If one is out of quota, down or slow to start, the next answers and the failed one rests for a while. Reorder or edit them freely.

| Route | Reported free limit (24 Dec 2026) | Key |
| --- | --- | --- |
| Groq | about 100 requests a day | <https://console.groq.com/keys> |
| Gemini | about 500 requests a day | <https://aistudio.google.com/apikey> |
| NVIDIA | varies | <https://build.nvidia.com> |
| OpenRouter | 50 requests a day | <https://openrouter.ai/keys> |
| This computer | none | none |

Limits change often and depend on your account. Free services may keep what you send: Google says it uses free-tier Gemini chats to improve its products. For anything private, choose **This computer**. That choice never falls back to an online service.

### The model on your computer

Install [Ollama](https://ollama.com/download), then run `ollama pull qwen3.5:4b` (about 3.5 GB). For a smaller or larger model, pull it and change `model` in the last block of `config.toml`.

## Development

```powershell
uv run pytest
uv run ruff check .
```
