# 读物 duwu

Chinese texts written for the words you know, with a few new ones each time.

duwu reads which Mandarin words you know from your Anki collection. It plans a short text that is 95–98% known words, then has a model write it. The model is yours: your own API key, or a model running on your computer. The server checks every word and asks the model to fix any that are off. You read the result like a lesson in an old school reader:

- tap a word for its dictionary entry, an explanation in its sentence, or an Anki card;
- see each sentence's translation, or switch all translations on;
- use the vocabulary and grammar tabs;
- rate the text, which tunes how hard the next one is.

You can share texts to a library, with no name attached. Others then find them sorted by how well they fit their own words.

## How it fits together

- **Your words.** duwu connects to your Anki in one of four ways:
  - Anki on this computer, through AnkiConnect (the browser reads it).
  - An AnkiConnect you expose at an address (the server reads it).
  - Your own Anki sync server (the server keeps a read-only copy; it never uploads).
  - An uploaded `.apkg` or `.colpkg` export.

  Without Anki, mark word lists (HSK 2.0, HSK 3.0, frequency, or your own) as known.
- **New words.** Choose a learn-next list. Each text may use about N of the next 12 unknown words in it; the model picks the ones that fit.
- **Models.** Models are called from the browser. Keys are stored only in the browser and sent only to the model's own server. Anthropic models use the official SDK. Ollama, llama.cpp, LM Studio and other OpenAI-style servers work too.
- **The library.** A shared text gets the host's review first (natural, grammatical, coherent) and is tagged with genre, topics and content flags. Without a review key, the admin approves texts by hand. Texts flagged "strong" are hidden unless a reader turns them on.

The full design is in [docs/architecture.md](docs/architecture.md).

### AnkiWeb

AnkiWeb's terms allow only the official Anki apps, so duwu doesn't recommend pointing it at AnkiWeb. It will warn you, but won't stop you. Use AnkiConnect, or run your own sync server: `anki --syncserver`, `python -m anki.syncserver`, or `services.anki-sync-server` on NixOS.

## Self-hosting on NixOS

```nix
{
  inputs.duwu.url = "github:…/duwu";

  outputs = { nixpkgs, duwu, ... }: {
    nixosConfigurations.host = nixpkgs.lib.nixosSystem {
      modules = [
        duwu.nixosModules.default
        {
          services.duwu = {
            enable = true;
            origin = "https://duwu.example.com";
            environmentFile = "/run/secrets/duwu.env"; # DUWU_SECRET_KEY=…, optionally ANTHROPIC_API_KEY=…
            # reviewModel = "claude-haiku-5-5";       # cheaper library review
            # openSignup = true;                      # default: invite-only
          };
        }
      ];
    };
  };
}
```

The first account to sign up becomes the admin. The admin creates invite links under Settings.

Passkeys are bound to the origin's host name. Choose the origin before people sign up.

Other environment variables (for running `nix run` or the built package by hand):

| Variable | Meaning |
|---|---|
| `ORIGIN` | Public origin, e.g. `https://duwu.example.com` (required) |
| `DUWU_SECRET_KEY` | Seals stored sync-server and AnkiConnect keys (required) |
| `DUWU_STATE_DIR` | Where the database and sync-server copies live (default `.`) |
| `ANTHROPIC_API_KEY` | Turns on the host's automatic review of shared texts |
| `DUWU_REVIEW_MODEL` | Review model (default `claude-opus-5-5`) |
| `DUWU_OPEN_SIGNUP` | `1` lets anyone sign up |
| `DUWU_ALLOW_PRIVATE_ADDRESSES` | `1` lets the server reach LAN and loopback addresses |
| `BODY_SIZE_LIMIT` | Largest upload, e.g. `300M` (the module sets this) |

## Development

```sh
nix develop
npm install
cp .env.example .env   # then edit
npm run dev            # http://localhost:5173
npm test               # unit tests
npm run check          # types
nix flake check        # tests, types, the sync helper against a real anki-sync-server, and a NixOS VM test
```

With `DUWU_DEV_SEED=1` in `.env`, the dev server seeds an admin account and some sample texts. Open `/dev/login` to sign in without a passkey. Neither works in a production build.

## Licence

duwu is released into the public domain under the [Unlicense](LICENSE). The bundled data keeps its own licences:

- CC-CEDICT: CC BY-SA 4.0
- jieba's dictionary and complete-hsk-vocabulary: MIT

See [data/SOURCES.md](data/SOURCES.md). The sync-server helper loads Anki's own library (AGPL-3.0-or-later) at run time.
