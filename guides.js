// How to use Lajur from other programs. Every entry follows that program's own documentation (`docs`).
// {URL} = http://127.0.0.1:20128/v1, {HOST} = the same without /v1, {KEY}, {MODEL}: filled in by the page.
// `auto` names the tool in apps.js that Lajur can set up by itself; `file` and `code` show what that writes and
// `run` starts it. The others have steps: `code` is the same everywhere, `win` / `unix` differ per system.
// `where` says which versions of the program follow along. `list` says how the model names get there: "auto" = Lajur supplies them, "manual" = typed in.
module.exports = [
  {
    "id": "codex",
    "name": "Codex",
    "group": "Terminal",
    "about": "Agen koding dari OpenAI",
    "list": "auto",
    "docs": "https://developers.openai.com/codex/config-advanced",
    "auto": "codex",
    "run": "codex",
    "file": "~/.codex/config.toml",
    "code": "model = \"{MODEL}\"\nmodel_provider = \"lajur\"\n\n[model_providers.lajur]\nname = \"Lajur\"\nbase_url = \"{URL}\"\nwire_api = \"responses\"\nexperimental_bearer_token = \"{KEY}\"",
    "where": "CLI, aplikasi desktop, dan ekstensi editor",
    "then": "Pakai aplikasi desktopnya? Nggak perlu buka CLI. Tutup dulu sampai benar-benar mati, terus buka lagi."
  },
  {
    "id": "opencode",
    "name": "OpenCode",
    "group": "Terminal",
    "about": "Agen koding open source",
    "list": "auto",
    "docs": "https://opencode.ai/docs/providers/",
    "auto": "opencode",
    "run": "opencode",
    "file": "~/.config/opencode/opencode.json",
    "code": "{\n  \"model\": \"lajur/{MODEL}\",\n  \"providers\": {\n    \"lajur\": {\n      \"name\": \"Lajur\",\n      \"package\": \"@opencode/ai/providers/openai-compatible\",\n      \"settings\": {\n        \"baseURL\": \"{URL}\",\n        \"apiKey\": \"{KEY}\"\n      },\n      \"models\": {\n        \"{MODEL}\": {\n          \"name\": \"{MODEL}\"\n        }\n      },\n      \"discovery\": {\n        \"format\": \"openai\"\n      }\n    }\n  }\n}",
    "where": "CLI dan aplikasi desktop",
    "then": "Pakai aplikasi desktopnya? Nggak perlu buka CLI. Tutup, buka lagi, modelnya langsung ada di daftar."
  },
  {
    "id": "claude",
    "name": "Claude Code",
    "group": "Terminal",
    "about": "Agen koding dari Anthropic",
    "list": "auto",
    "docs": "https://code.claude.com/docs/en/llm-gateway",
    "limit": "Claude Code dibuat buat model Claude. Model lain bisa jalan, tapi kadang tingkahnya aneh.",
    "auto": "claude",
    "run": "claude --settings \"$HOME/.claude/lajur.json\"",
    "file": "~/.claude/lajur.json",
    "code": "{\n  \"env\": {\n    \"ANTHROPIC_BASE_URL\": \"{HOST}\",\n    \"ANTHROPIC_AUTH_TOKEN\": \"{KEY}\",\n    \"ANTHROPIC_MODEL\": \"{MODEL}\",\n    \"ANTHROPIC_DEFAULT_HAIKU_MODEL\": \"{MODEL}\"\n  }\n}",
    "where": "CLI saja",
    "then": "Cuma jalan di CLI. Aplikasi Claude selalu nyambung ke Anthropic, jadi setelannya kupisah dan aplikasinya nggak keganggu."
  },
  {
    "id": "kilo-cli",
    "name": "Kilo CLI",
    "group": "Terminal",
    "about": "Kilo Code versi terminal",
    "list": "auto",
    "docs": "https://kilo.ai/docs/code-with-ai/agents/custom-models",
    "auto": "kilo",
    "run": "kilo",
    "file": "~/.config/kilo/kilo.json",
    "code": "{\n  \"model\": \"lajur/{MODEL}\",\n  \"provider\": {\n    \"lajur\": {\n      \"name\": \"Lajur\",\n      \"npm\": \"@ai-sdk/openai-compatible\",\n      \"options\": {\n        \"baseURL\": \"{URL}\",\n        \"apiKey\": \"{KEY}\"\n      },\n      \"models\": {\n        \"{MODEL}\": {\n          \"name\": \"{MODEL}\"\n        }\n      }\n    }\n  }\n}",
    "where": "CLI"
  },
  {
    "id": "qwen",
    "name": "Qwen Code",
    "group": "Terminal",
    "about": "Agen koding dari tim Qwen",
    "list": "auto",
    "docs": "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/",
    "auto": "qwen",
    "run": "qwen",
    "file": "~/.qwen/settings.json",
    "code": "{\n  \"security\": {\n    \"auth\": {\n      \"selectedType\": \"openai\"\n    }\n  },\n  \"model\": {\n    \"name\": \"{MODEL}\"\n  },\n  \"env\": {\n    \"LAJUR_API_KEY\": \"{KEY}\"\n  },\n  \"modelProviders\": {\n    \"openai\": [\n      {\n        \"id\": \"{MODEL}\",\n        \"name\": \"{MODEL}\",\n        \"baseUrl\": \"{URL}\",\n        \"envKey\": \"LAJUR_API_KEY\"\n      }\n    ]\n  }\n}",
    "where": "CLI"
  },
  {
    "id": "copilot-cli",
    "name": "Copilot CLI",
    "group": "Terminal",
    "about": "GitHub Copilot di terminal",
    "list": "auto",
    "docs": "https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/use-byok-models",
    "auto": "copilot",
    "run": "copilot --model lajur/{MODEL}",
    "file": "~/.copilot/providers.json",
    "code": "{\n  \"providers\": [\n    {\n      \"name\": \"lajur\",\n      \"type\": \"openai\",\n      \"baseUrl\": \"{URL}\",\n      \"apiKey\": \"{KEY}\"\n    }\n  ],\n  \"models\": [\n    {\n      \"id\": \"{MODEL}\",\n      \"provider\": \"lajur\"\n    }\n  ]\n}",
    "where": "CLI"
  },
  {
    "id": "droid",
    "name": "Factory Droid",
    "group": "Terminal",
    "about": "Agen koding dari Factory",
    "list": "auto",
    "docs": "https://docs.factory.com/cli/byok/overview",
    "auto": "droid",
    "run": "droid",
    "then": "Ketik /model di dalam Droid untuk memilih modelnya.",
    "file": "~/.factory/settings.json",
    "code": "{\n  \"customModels\": [\n    {\n      \"model\": \"{MODEL}\",\n      \"displayName\": \"Lajur {MODEL}\",\n      \"baseUrl\": \"{URL}\",\n      \"apiKey\": \"{KEY}\",\n      \"provider\": \"generic-chat-completion-api\",\n      \"maxOutputTokens\": 16384\n    }\n  ]\n}",
    "where": "CLI"
  },
  {
    "id": "aider",
    "name": "Aider",
    "group": "Terminal",
    "about": "Teman ngoding yang langsung nyimpen ke Git",
    "list": "auto",
    "docs": "https://aider.chat/docs/llms/openai-compat.html",
    "auto": "aider",
    "run": "aider",
    "file": "~/.aider.conf.yml",
    "code": "model: openai/{MODEL}\nopenai-api-base: {URL}\nopenai-api-key: {KEY}",
    "where": "CLI"
  },
  {
    "id": "crush",
    "name": "Crush",
    "group": "Terminal",
    "about": "Agen koding dari Charm",
    "list": "auto",
    "docs": "https://crush.charm.land/providers/custom",
    "auto": "crush",
    "run": "crush",
    "file": "~/.config/crush/crush.json",
    "code": "{\n  \"providers\": {\n    \"lajur\": {\n      \"name\": \"Lajur\",\n      \"type\": \"openai-compat\",\n      \"base_url\": \"{URL}\",\n      \"api_key\": \"{KEY}\",\n      \"models\": [\n        {\n          \"id\": \"{MODEL}\",\n          \"name\": \"{MODEL}\",\n          \"context_window\": 128000,\n          \"default_max_tokens\": 8192\n        }\n      ]\n    }\n  },\n  \"models\": {\n    \"large\": {\n      \"provider\": \"lajur\",\n      \"model\": \"{MODEL}\"\n    },\n    \"small\": {\n      \"provider\": \"lajur\",\n      \"model\": \"{MODEL}\"\n    }\n  }\n}",
    "where": "CLI"
  },
  {
    "id": "llm",
    "name": "llm",
    "group": "Terminal",
    "about": "Tanya AI langsung dari terminal",
    "list": "auto",
    "docs": "https://llm.datasette.io/en/stable/other-models.html",
    "steps": [
      {
        "t": "Masukkan API key dan model dari Lajur.",
        "code": "llm keys set lajur --value \"{KEY}\"\nllm openai endpoint add {URL} -m {MODEL} --id lajur --key lajur"
      },
      {
        "t": "Coba.",
        "code": "llm -m lajur \"Halo\""
      }
    ]
  },
  {
    "id": "vscode",
    "name": "VS Code Chat",
    "group": "Editor",
    "about": "Chat bawaan VS Code",
    "list": "manual",
    "docs": "https://code.visualstudio.com/docs/agent-customization/model-providers",
    "steps": [
      {
        "t": "Tekan Ctrl+Shift+P, lalu jalankan Chat: Manage Language Models."
      },
      {
        "t": "Pilih Add Models, lalu Custom Endpoint. Isi nama, tempel API key ini, dan pilih Chat Completions.",
        "code": "{KEY}"
      },
      {
        "t": "VS Code membuka berkas setelannya. Isi bagian models seperti ini. Alamatnya harus lengkap.",
        "file": "chatLanguageModels.json",
        "code": "\"models\": [\n  {\n    \"id\": \"{MODEL}\",\n    \"name\": \"Lajur {MODEL}\",\n    \"url\": \"{URL}/chat/completions\",\n    \"toolCalling\": true,\n    \"maxInputTokens\": 128000,\n    \"maxOutputTokens\": 8192\n  }\n]"
      }
    ]
  },
  {
    "id": "cline",
    "name": "Cline",
    "group": "Editor",
    "about": "Agen koding di VS Code",
    "list": "manual",
    "docs": "https://docs.cline.bot/provider-config/openai-compatible",
    "steps": [
      {
        "t": "Buka panel Cline, klik ikon gerigi, lalu pada API Provider pilih OpenAI Compatible."
      },
      {
        "t": "Isi Base URL.",
        "code": "{URL}"
      },
      {
        "t": "Isi API Key.",
        "code": "{KEY}"
      },
      {
        "t": "Isi Model.",
        "code": "{MODEL}"
      }
    ]
  },
  {
    "id": "roo",
    "name": "Roo Code",
    "group": "Editor",
    "about": "Agen koding di VS Code",
    "list": "manual",
    "docs": "https://roocodeinc.github.io/Roo-Code/providers/openai-compatible",
    "limit": "Pilih model yang bisa tool calling.",
    "steps": [
      {
        "t": "Buka setelan Roo Code, lalu pada API Provider pilih OpenAI Compatible."
      },
      {
        "t": "Isi Base URL.",
        "code": "{URL}"
      },
      {
        "t": "Isi API Key.",
        "code": "{KEY}"
      },
      {
        "t": "Isi Model.",
        "code": "{MODEL}"
      }
    ]
  },
  {
    "id": "kilo",
    "name": "Kilo Code",
    "group": "Editor",
    "about": "Agen koding di VS Code dan JetBrains",
    "list": "auto",
    "docs": "https://kilo.ai/docs/ai-providers/openai-compatible",
    "steps": [
      {
        "t": "Buka Settings, tab Providers, gulir ke bawah, lalu klik Custom provider."
      },
      {
        "t": "Pada Provider API pilih OpenAI Compatible, lalu isi Base URL.",
        "code": "{URL}"
      },
      {
        "t": "Isi API key.",
        "code": "{KEY}"
      },
      {
        "t": "Daftar modelnya muncul sendiri. Pilih yang kamu mau, terus klik Submit."
      }
    ]
  },
  {
    "id": "continue",
    "name": "Continue",
    "group": "Editor",
    "about": "Asisten kode di VS Code dan JetBrains",
    "list": "auto",
    "docs": "https://docs.continue.dev/customize/deep-dives/configuration",
    "auto": "continue",
    "then": "Pilih modelnya di panel Continue.",
    "file": "~/.continue/config.yaml",
    "code": "models:\n  - name: \"Lajur {MODEL}\"\n    provider: openai\n    model: \"{MODEL}\"\n    apiBase: {URL}\n    apiKey: {KEY}\n    roles: [chat, edit]",
    "where": "VS Code dan JetBrains"
  },
  {
    "id": "zed",
    "name": "Zed",
    "group": "Editor",
    "about": "Editor ngebut yang sudah ada agennya",
    "list": "manual",
    "docs": "https://zed.dev/docs/ai/use-api-access#openai-compatible",
    "steps": [
      {
        "t": "Buka palet perintah, lalu jalankan agent: open settings."
      },
      {
        "t": "Klik Add Provider dan pilih yang OpenAI-compatible. Isi nama Lajur dan API URL ini.",
        "code": "{URL}"
      },
      {
        "t": "Isi API key.",
        "code": "{KEY}"
      },
      {
        "t": "Isi model.",
        "code": "{MODEL}"
      }
    ]
  },
  {
    "id": "openwebui",
    "name": "Open WebUI",
    "group": "Chat",
    "about": "Chat di browser, jalan di laptop sendiri",
    "list": "auto",
    "docs": "https://docs.openwebui.com/getting-started/quick-start/connect-a-provider",
    "limit": "Pasang Open WebUI lewat pip, jangan Docker. Dari dalam Docker, Lajur nggak kebaca.",
    "steps": [
      {
        "t": "Buka Open WebUI, masuk ke Settings admin, Connections, klik +, lalu pilih OpenAI-Compatible (Chat Completions)."
      },
      {
        "t": "Isi URL.",
        "code": "{URL}"
      },
      {
        "t": "Isi API key.",
        "code": "{KEY}"
      },
      {
        "t": "Biarkan Model IDs kosong. Semua model yang ON di Lajur akan muncul."
      }
    ]
  },
  {
    "id": "jan",
    "name": "Jan",
    "group": "Chat",
    "about": "Aplikasi chat di desktop",
    "list": "auto",
    "docs": "https://docs.jan.ai/desktop/remote-models/custom-endpoint",
    "steps": [
      {
        "t": "Buka Settings, Model Providers, Add Provider. Format API biarkan OpenAI-compatible."
      },
      {
        "t": "Isi Base URL.",
        "code": "{URL}"
      },
      {
        "t": "Isi API key, lalu klik Create.",
        "code": "{KEY}"
      },
      {
        "t": "Selesai. Daftar modelnya diambil sendiri dari Lajur."
      }
    ]
  },
  {
    "id": "cherry",
    "name": "Cherry Studio",
    "group": "Chat",
    "about": "Aplikasi chat dengan banyak provider",
    "list": "auto",
    "docs": "https://cherryai.com.cn/docs/zh-cn/pre-basic/providers/zi-ding-yi-fu-wu-shang/",
    "steps": [
      {
        "t": "Buka setelan, bagian layanan model, lalu tambah penyedia sendiri dengan tipe OpenAI."
      },
      {
        "t": "Isi alamatnya.",
        "code": "{HOST}/"
      },
      {
        "t": "Isi API key.",
        "code": "{KEY}"
      },
      {
        "t": "Nyalakan penyedianya, lalu tekan tombol ambil daftar model."
      }
    ]
  },
  {
    "id": "chatbox",
    "name": "Chatbox",
    "group": "Chat",
    "about": "Aplikasi chat ringan di desktop",
    "list": "manual",
    "docs": "https://docs.chatboxai.app/en/guides/providers",
    "steps": [
      {
        "t": "Buka setelan, Model Provider, klik Add di bawah, lalu pilih OpenAI API compatible."
      },
      {
        "t": "Isi API Host. API Path biarkan kosong.",
        "code": "{HOST}"
      },
      {
        "t": "Isi API Key.",
        "code": "{KEY}"
      },
      {
        "t": "Tambahkan model, simpan, lalu klik Check.",
        "code": "{MODEL}"
      }
    ]
  },
  {
    "id": "librechat",
    "name": "LibreChat",
    "group": "Chat",
    "about": "Chat di browser, jalan di laptop sendiri",
    "list": "auto",
    "docs": "https://www.librechat.ai/docs/quick_start/custom_endpoints",
    "limit": "Jalankan langsung, jangan lewat Docker. Dari dalam Docker, Lajur nggak kebaca.",
    "steps": [
      {
        "t": "Tambahkan ini ke setelan LibreChat. Daftar modelnya nanti diambil dari Lajur.",
        "file": "librechat.yaml",
        "code": "endpoints:\n  custom:\n    - name: \"Lajur\"\n      apiKey: \"${LAJUR_API_KEY}\"\n      baseURL: \"{URL}\"\n      models:\n        default: [\"{MODEL}\"]\n        fetch: true"
      },
      {
        "t": "Simpan API key.",
        "file": ".env",
        "code": "LAJUR_API_KEY={KEY}"
      },
      {
        "t": "Jalankan ulang.",
        "code": "npm run backend"
      }
    ]
  },
  {
    "id": "goose",
    "name": "Goose",
    "group": "Chat",
    "about": "Agen serba bisa di desktop",
    "list": "manual",
    "docs": "https://goose-docs.ai/docs/getting-started/providers",
    "steps": [
      {
        "t": "Buka Settings, Models, Configure providers, lalu Add Custom Provider di paling bawah. Provider Type: OpenAI Compatible."
      },
      {
        "t": "Isi API URL.",
        "code": "{URL}"
      },
      {
        "t": "Isi API key.",
        "code": "{KEY}"
      },
      {
        "t": "Isi Available Models, lalu klik Create Provider.",
        "code": "{MODEL}"
      }
    ]
  },
  {
    "id": "python",
    "name": "Python",
    "group": "Kode",
    "about": "Paket resmi OpenAI",
    "list": "auto",
    "docs": "https://github.com/openai/openai-python",
    "steps": [
      {
        "t": "Kirim pesan pertama.",
        "file": "coba.py",
        "code": "from openai import OpenAI\n\nclient = OpenAI(base_url=\"{URL}\", api_key=\"{KEY}\")\n\njawab = client.chat.completions.create(\n    model=\"{MODEL}\",\n    messages=[{\"role\": \"user\", \"content\": \"Halo\"}],\n)\nprint(jawab.choices[0].message.content)"
      },
      {
        "t": "Lihat semua model yang ON.",
        "code": "for m in client.models.list():\n    print(m.id)"
      }
    ]
  },
  {
    "id": "javascript",
    "name": "JavaScript",
    "group": "Kode",
    "about": "Node.js, tanpa paket tambahan",
    "list": "auto",
    "docs": "https://nodejs.org/api/globals.html#fetch",
    "steps": [
      {
        "t": "Kirim pesan pertama.",
        "file": "coba.mjs",
        "code": "const r = await fetch(\"{URL}/chat/completions\", {\n  method: \"POST\",\n  headers: {\n    \"Content-Type\": \"application/json\",\n    Authorization: \"Bearer {KEY}\",\n  },\n  body: JSON.stringify({\n    model: \"{MODEL}\",\n    messages: [{ role: \"user\", content: \"Halo\" }],\n  }),\n});\nconsole.log((await r.json()).choices[0].message.content);"
      },
      {
        "t": "Jalankan.",
        "code": "node coba.mjs"
      }
    ]
  },
  {
    "id": "terminal",
    "name": "Terminal",
    "group": "Kode",
    "about": "PowerShell atau curl, nggak perlu pasang apa-apa",
    "list": "auto",
    "docs": "https://platform.openai.com/docs/api-reference/chat",
    "steps": [
      {
        "t": "Lihat semua model yang ON.",
        "win": "(Invoke-RestMethod \"{URL}/models\" -Headers @{ Authorization = \"Bearer {KEY}\" }).data.id",
        "unix": "curl {URL}/models -H \"Authorization: Bearer {KEY}\""
      },
      {
        "t": "Kirim pesan pertama.",
        "win": "$isi = @{\n  model = \"{MODEL}\"\n  messages = @(@{ role = \"user\"; content = \"Halo\" })\n} | ConvertTo-Json -Depth 5\n\n$kirim = @{\n  Uri = \"{URL}/chat/completions\"\n  Method = \"Post\"\n  ContentType = \"application/json\"\n  Headers = @{ Authorization = \"Bearer {KEY}\" }\n  Body = $isi\n}\n(Invoke-RestMethod @kirim).choices[0].message.content",
        "unix": "curl {URL}/chat/completions \\\n  -H \"Authorization: Bearer {KEY}\" \\\n  -H \"Content-Type: application/json\" \\\n  -d '{\"model\": \"{MODEL}\", \"messages\": [{\"role\": \"user\", \"content\": \"Halo\"}]}'"
      }
    ]
  },
  {
    "id": "n8n",
    "name": "n8n",
    "group": "Kode",
    "about": "Bikin otomatisasi",
    "list": "auto",
    "docs": "https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.lmchatcustomendpoint/",
    "limit": "Harus jalan langsung di laptop ini. Lewat Docker atau n8n Cloud nggak bisa.",
    "steps": [
      {
        "t": "Tambahkan node Custom Endpoint Chat Model, lalu buat kredensial Custom Model Endpoint."
      },
      {
        "t": "Isi Base URL.",
        "code": "{URL}"
      },
      {
        "t": "Isi API key.",
        "code": "{KEY}"
      },
      {
        "t": "Pada Model pilih From List. Model yang ON di Lajur akan muncul."
      }
    ]
  }
];
