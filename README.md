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
- **Words you keep forgetting.** duwu reads how often you pressed Again on each card in the last 30 days (from AnkiConnect, your sync server, or the review log in an export), and which words you keep looking up while reading. These go first in every text's practice words. Tick "Write the text around the ones I keep forgetting" to make them the point of the text.
- **Tools for the model.** While it writes, the model can call duwu: `struggling_words` (the words and characters you keep forgetting), `check_text` (checks a draft exactly as the answer will be checked), `known_words_with` (your words containing a character) and `lookup_word`. Tools are on for Anthropic models and off by default for local ones; switch them per model in Settings.
- **Models.** Models are called from the browser. Keys are stored only in the browser and sent only to the model's own server. Anthropic models use the official SDK. Ollama, llama.cpp, LM Studio and other OpenAI-style servers work too.
- **The library.** A shared text goes straight onto the unreviewed shelf, which costs the host nothing. Its author can ask for the host's review (natural, grammatical, coherent; tagged with genre, topics and content flags): texts that pass move to the main shelves, the rest leave the library. Reviews are capped per reader and per day, so the host's bill has a ceiling (about $0.05–0.10 a text with Opus, review and grammar notes together). Without a review key, the admin approves texts by hand. Texts flagged "strong" are hidden unless a reader turns them on; readers can hide the unreviewed shelf.
- **Stories in chapters.** Ask for a story in up to 12 chapters: the writer plans the whole arc first, then writes one chapter at a time with the story so far in front of it. New words from earlier chapters come back in later ones.

The full design is in [docs/architecture.md](docs/architecture.md).

### AnkiWeb

AnkiWeb's terms allow only the official Anki apps, so duwu doesn't recommend pointing it at AnkiWeb. It will warn you, but won't stop you. Use AnkiConnect, or run your own sync server: `anki --syncserver`, `python -m anki.syncserver`, or `services.anki-sync-server` on NixOS.

## Self-hosting on NixOS

```nix
{
  inputs.duwu.url = "github:fdABB-Gym-Samuel/duwu";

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
            # library.reviewsPerDay = 50;             # the most the host pays for in a day
            # openSignup = true;                      # default: invite-only
          };
        }
      ];
    };
  };
}
```

The first account to sign up becomes the admin. The admin creates invite links under Settings.

People sign in with a passkey, an email and password, or both. duwu never sends mail: the email is only a login name, and a forgotten password is reset with one of the recovery codes shown at sign-up. After five wrong passwords, an email is locked for 15 minutes.

Passkeys are bound to the origin's host name. Choose the origin before people sign up.

Other environment variables (for running `nix run` or the built package by hand):

| Variable | Meaning |
|---|---|
| `ORIGIN` | Public origin, e.g. `https://duwu.example.com` (required) |
| `DUWU_SECRET_KEY` | Seals stored sync-server and AnkiConnect keys (required) |
| `DUWU_STATE_DIR` | Where the database and sync-server copies live (default `.`) |
| `ANTHROPIC_API_KEY` | Turns on the host's automatic review of shared texts |
| `DUWU_REVIEW_MODEL` | Review model (default `claude-opus-5-5`) |
| `DUWU_STARTER_TEXTS` | `0`: start with an empty library instead of the sample texts |
| `DUWU_UNREVIEWED` | `0` turns off the unreviewed shelf: every shared text waits for review |
| `DUWU_REVIEWS_PER_DAY` | Reviews in any 24 hours, for everyone (default 50) |
| `DUWU_REVIEWS_PER_USER` | Reviews one reader can ask for in 24 hours (default 3) |
| `DUWU_SHARES_PER_USER` | Texts one reader can share in 24 hours (default 20) |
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

With `DUWU_DEV_SEED=1` in `.env`, the dev server seeds an admin account (who keeps forgetting a few words) and sample texts, including the 12 from the model evaluation below. Open `/dev/login` to sign in without a passkey. Neither works in a production build.

### Model evaluation

`scripts/eval` runs the real planner and checker without the browser, so any model, or an agent standing in for one, can write texts for test learners (A2, B1, B2):

```sh
node scripts/eval/run.mjs start [--focus] b1 mystery medium 4   # writes eval/out/<id>.request.md
node scripts/eval/run.mjs tool <id> check_text '{"text":"…"}'    # the writing tools
node scripts/eval/run.mjs submit <id> <model> answer.json        # accepted, repair (with the fix list) or failed
node scripts/eval/run.mjs report                                 # eval/report.md
```

## Licence

duwu is released into the public domain under the [Unlicense](LICENSE). The bundled data keeps its own licences:

- CC-CEDICT: CC BY-SA 4.0
- jieba's dictionary and complete-hsk-vocabulary: MIT

See [data/SOURCES.md](data/SOURCES.md). The sync-server helper loads Anki's own library (AGPL-3.0-or-later) at run time.
