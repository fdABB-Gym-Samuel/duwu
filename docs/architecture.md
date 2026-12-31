# duwu: personalised Mandarin reading, written by AI

A web app that writes short Chinese texts for one learner at a time. It uses the
words they know from Anki, stretches them a little with words they want to learn
next, and lets them read with a dictionary and an AI explainer at hand. Every
text is then shared, anonymously, in a library anyone can read from.

Working name; easy to change.

## Goals

- **For the person who asks.** A text is planned from its requester's own words:
  95–98% of it known or seen, the rest new words from their own "learn next"
  list. Different learners are at different points of an HSK band, or past HSK
  on frequency lists, so nothing is planned per band.
- **Natural Chinese.** The model writes the way Chinese people write. There are
  no grammar targets; grammar is explained on request, never forced into a text.
- **Consolidate and extend.** Texts reuse words Anki is drilling and bring in a
  few new ones. Looked-up words become Anki cards with the text's sentence.
- **Shared, anonymously.** Every text goes into a public library. Nobody can see
  who generated what. Tags (genre, topics, content flags) let readers filter.
- **Any model, the user's own.** People run their own models locally or bring
  their own API keys. Model calls happen in the user's browser and the host
  holds no keys; the host pays only for a cheap quality review of texts going
  into the library.

## Non-goals (for now)

- Languages other than Mandarin (keep the code language-agnostic where cheap).
- Changing Anki's scheduling. Reading is evidence inside duwu (it can make a
  word known there), never a review in Anki.
- Per-user content settings that change what others see. The library is one
  library; filters are the reader's own choice at the time of reading.

## Stack and hosting

Same shape as qify: SvelteKit (adapter-node), SQLite (`node:sqlite`), packaged
with Nix and run as a systemd service behind nginx.

**Accounts** use an auth library inside the app (Auth.js or better-auth, to be
picked when building), not a separate identity service such as Ory Kratos,
which would be more moving parts than a small self-hosted app needs. Login with
passkeys or email and password (scrypt, no mail sent, the address unverified),
plus a printed recovery code; email magic links later if wanted
(needs SMTP).

## Reaching the learner's words

Four ways in; each produces the same **snapshot** on the server: for every
note in the decks the user picks, the word (and reading), card state (new /
learning / review / suspended), interval, stability or ease, lapses, and due
date. Only the latest snapshot per user is kept, so planning and library
matching work whatever the source and whenever Anki is closed. The user
chooses which field holds the word (like anki-bar's field mappings), with
presets for common decks and the Wordfinch note type.

The user points duwu at **their own Anki**, by address:

1. **AnkiConnect.** Either local (`http://localhost:8765`, called from the
   user's browser while Anki desktop is open; they add the site's origin to
   AnkiConnect's `webCorsOriginList` once), or remote: an AnkiConnect the user
   exposes themselves (e.g. Anki desktop on an always-on home machine behind an
   HTTPS reverse proxy), which duwu's server calls directly. A remote
   AnkiConnect must have its API key set, since it gives full control of the
   collection; duwu stores the key encrypted.
2. **Their own sync server** (Anki's official `anki-sync-server`, which Anki
   desktop, AnkiDroid and AnkiMobile can sync with instead of AnkiWeb). The
   user gives its address and login; duwu becomes one more, read-only sync
   client: it keeps its own copy of the collection, syncs incrementally,
   downloads in full when the user's apps do a full upload, never uploads,
   and skips media. The protocol is handled by Anki's `anki` Python package in
   a small helper beside the Node app, kept in step with the server version.
   The login can also write, and sync servers have no read-only users, so it
   is stored encrypted, used only to download, and the user is told so.
   (The `anki` package is AGPL-3.0; duwu is Unlicense, and the helper combined with that package follows the AGPL, chiefly offering the source; see LICENSE.)

**AnkiWeb: allowed, with a warning.** If the address is on `ankiweb.net`
(including its sync hosts), duwu warns before connecting that AnkiWeb's terms
allow access only from the approved clients (Anki, AnkiMobile, AnkiDroid,
AnkiUniversal), quoting "AnkiWeb does not currently allow access from browser
extensions or other third-party clients. Instead, please use AnkiConnect",
and that AnkiWeb may suspend accounts that break them. The user decides; the
warning stays visible on their connection settings.

3. **Upload an export** (any Anki app: desktop, AnkiDroid, AnkiMobile). The
   user exports a deck or collection package and uploads it; the server reads
   the card states and discards the file. Manual, and stale until the next
   upload, but needs no login and no add-on.
4. **No Anki.** Start from a list ("I know HSK 1–3") and mark words known or
   unknown while reading. Also for people who don't use Anki.

Sources can be combined (e.g. AnkiConnect at the desk, an upload from the
phone); the newest data for a word wins. Because the snapshot persists, a user
who syncs through AnkiConnect at their desk can keep reading on their phone
with up-to-date planning until their words change much.

## The learner model

Per user and word, a **knowledge level**:

| Level | From Anki | Adjusted by reading |
|---|---|---|
| solid | review, long interval, few lapses | lookups pull it down |
| known | review | read in 10 texts without looking it up |
| learning | learning or relearning, short interval | met while reading in duwu |
| seen | studied, then suspended; or met in an earlier chapter | |
| unknown | not in any deck, or in a deck but never studied (a deck kept for later) | |

- "Known or seen" counts towards the 95–98% target; "unknown" does not.
- **Characters too.** A word made of characters the user knows well counts as
  easier than one with new characters (used when choosing new words and when
  scoring difficulty).
- **Learning by reading.** Duwu keeps its own count next to Anki, so a word
  isn't stuck as "new" when Anki and the learn-next list disagree. A word met
  in a text (in the sections the reader got to, or tapped) becomes learning;
  read in N texts without looking it up or asking about it, it becomes known
  (N is a reading setting, 10 by default, 0 turns it off). It only ever
  raises a level; "I don't know this" wins until the word is read again.
- **Reading evidence.** Lookups, re-reads, skipped explanations and reading
  speed are logged per word and per text. A "known" word looked up repeatedly
  is treated as weaker than Anki says.

## "Learn next" lists

Where new words come from, in the user's order of preference:

1. **The user's own lists.** Pasted text, an uploaded file (one word per line, or
   CSV with optional pinyin/gloss/rank), or a list built while reading.
2. **Built-in lists.** HSK 3.0 levels, and frequency lists that go past HSK.
3. **Their Anki decks.** New, not-yet-started cards, in deck order.

The planner takes the next words in the chosen list that the user does not
know yet as a pool (see Plan), skipping words they have marked "not
interested"; the user can remove words from the pool before writing.

## Writing a text

### Request

The user picks: genre (or "surprise me"), optional topic or a sentence of
premise, length (defaults from their level, editable), and which "learn next"
list to draw from. Optionally a model.

### Plan

From the requester's learner model:

- **Coverage target:** 95–98%, adjusted by the difficulty controller.
- **New-word pool, not fixed words:** the next 10–12 words in their "learn
  next" list that they don't know yet (more for longer texts), with a target
  of how many to use, about 3–5. The model uses the ones that fit the story
  naturally and skips awkward ones; the check accepts any number of pool
  words in the target range. Unused pool words stay first in line next
  time. The reader shows the words that were actually used.
- **Consolidation:** several learning and recently lapsed words, preferring ones
  due soon.
- **Allowed vocabulary:** their known and seen words, sent to the model.
- **Length:** from their level and recent reading speed.

### Generate, check, repair

The **server** plans, splits, checks and stores; the **browser** calls the model.
The loop: server sends the plan, browser asks the model, browser posts the
result, server checks it and either accepts it or returns repair instructions
for the browser to send back to the model.

1. **Generate.** The model gets the plan and the allowed words, and is told to
   write naturally. It returns, as structured output:
   - **sections:** the text divided into units of meaning, decided by the
     model, not fixed to sentences: part of a long sentence, a sentence, a
     line of dialogue with its "she asked", or two short sentences that only
     make sense together. Guidance, not a rule: usually one or two sentences;
     keep speech with its speaker;
   - **translations:** one per section, in the requester's language, written
     with the whole text in view (so pronouns, tone and references are right
     even for a short section);
   - **names** marked inline as 【小林】 (two characters per name, close to
     free), and optionally a short list of words it used on purpose that may
     not be in the dictionary;
   - optionally pinyin for the whole text (for characters with several
     readings, and later for text-to-speech).
2. **Split into words.** jieba is the source of truth for word boundaries.
   Its word list is shared by the whole server (jieba's dictionary, CC-CEDICT
   words it lacks at a low frequency, and accepted model-declared words), never
   per reader, so a text splits the same way for everyone. Its guesser (HMM)
   is off: every multi-character token is a dictionary word, and anything
   unknown falls apart into characters. jieba lists number-and-measure phrases
   as words (一碗, 一个五十多岁); coverage treats a word as readable when it
   splits completely into words the reader knows. The model's names are accepted after checking they occur in the
   text and become single tokens marked as names, counting as free; its list
   of deliberate words only overrides jieba where the word is in the
   dictionary. The model does not split the whole text: its splits would vary
   between texts and models (breaking shared vocabulary lists), would not line
   up with Anki's dictionary units (breaking coverage), would cost about a
   third to a half more output, and the server has to split the text itself
   anyway because submitted texts are untrusted. A full model split may be
   added later as a hint only if tests show jieba failing beyond names.
   **Integrity:** with the 【】 marks and section breaks removed, the result
   must equal the text exactly; the number of translations must equal the
   number of sections; very long sections are flagged.
3. **Check.** Coverage for the requester (names excluded), the number of
   pool words used within the target range, no unplanned unknown words beyond
   the budget, and a length check.
4. **Repair.** Send back only the failing sentences with the words to avoid
   ("rewrite these without 措施 and 顺利"). Up to two or three rounds; if it
   still fails, keep the best attempt if it is within 1–2 points of the target,
   otherwise report a failure.
5. **Tag** (see below), build the vocabulary list, and save.

The splitter is the single source of truth for word boundaries, so vocabulary
lists and coverage numbers are the same for every reader.

### Difficulty controller

After each reading: lookups per 100 characters, reading speed, sentence
translations opened, and an optional "too easy / right / too hard" tap. The
target coverage and the new-word count move a step at a time towards "right".

## The library

### From your reading to the library

A new text goes straight into its **requester's own reading**: they asked for
it. It enters the **shared library** only after three layers of checks. Who or
what wrote it is not checked (it can't be proved, and a good human-written text
is fine); its quality and tags are.

1. **Free checks, on the server, for every text:** mostly Chinese characters,
   no Latin spam or links, words that exist in the dictionary, no repetition
   loops or copied sentences, not a near-duplicate of a library text, sensible
   sentence lengths, and the vocabulary checks above.
2. **A quality and tagging review, on the host's key**, before publishing: a
   small model grades naturalness, grammar, coherence and errors, and sets the
   tags and content flags itself (the submitter's tags are only a suggestion).
   Texts below the bar stay private. Cost is tiny: on Claude Haiku 5.5
   ($0.10 / $0.50 per million tokens in / out), about 1,500 tokens in and 200
   out is roughly $0.0003 per text, about $3 per 10,000 texts.
3. **Readers, after publishing:** ratings, how often a text is finished, and
   reports. Texts that do badly sink in suggestions; reported ones are
   re-reviewed or pulled.

A per-user daily limit on library submissions keeps spam down.

### In the library

- **Every text is public** once it passes the review, with an anonymous id.
- **Who generated what is secret.** The `texts` table has no user column; the
  link lives only in a private `generations` table, used for "my texts" and
  quotas, and never sent to any other user. No author name, avatar or profile
  appears anywhere. Timestamps shown publicly are coarse (day) so a reader
  can't match a text to someone they watched generate one.
- **Finding texts.** For each reader, the server computes coverage of library
  texts from their snapshot and suggests texts in their 95–98% window, filtered
  by tags. Generating stays the main path; the library is the bonus.

## Tags

Every library text gets tags from the **host's review** (a small model with
structured output), not from the submitter's model:

- **Genre:** slice of life, fairy tale, mystery, romance, science fiction,
  fantasy, horror, humour, dialogue, letter or diary, news-style, essay, poem.
- **Topics:** free tags (food, school, travel, work, family, nature, ...), from a
  growing vocabulary the tagger is shown so tags stay consistent.
- **Content flags,** each with a level (none / mild / strong):
  - sexual content
  - violence
  - strong language
  - drugs and alcohol
  - self-harm and suicide
  - horror and disturbing themes
- **Measured, not guessed:** length, unique words, HSK level spread, share of
  words beyond HSK, and the model that wrote it.

Readers filter the library by any of these. By default, texts with a "strong"
content flag are hidden until the reader turns that filter on (a choice made
while browsing, not a setting that changes what anyone else sees). A "report"
button lets readers flag a wrong tag.

Note: Claude models decline sexually explicit writing; other models may not.
The flags exist so the library stays usable whatever the models write.

## Reading

- **Tap a word:** dictionary entry first (CC-CEDICT: pinyin, glosses), its
  knowledge level for this reader, then "explain in context" (AI: this word in
  this sentence, nuance, alternatives). AI output is labelled as AI.
- **Explain a sentence:** structure, grammar and meaning, on request.
- **Translations, like Du Chinese.** Tapping a word also lights up its
  section and shows that section's translation in a reserved strip at the
  top of the page (pinned while scrolling, so the text never shifts); one tap
  widens it to the whole paragraph's translation. A 译 switch shows every
  translation under its section. Translations come from
  generation (requester's language); a reader in another language gets one
  made by their own model on first request, stored for everyone. Their use is
  logged for the difficulty controller.
- **Pinyin** per section or for the whole text, hidden by default.
- **Highlights:** words new to *this reader*, worked out from their own
  learner model (for the requester, these are the planned new words). A
  text's plan is never shown to anyone else.
- **Vocabulary list** beside the text: every word with pinyin, gloss and HSK
  level, sorted for this reader (new to them, learning, known), with names
  and solid words filterable.
- **Make a card:** any word, with this text's sentence, as a Wordfinch-style
  note through AnkiConnect.
- **Audio** (later): generated once per text with a cloud or self-hosted voice,
  using the pinyin to get multi-reading characters right, stored and shared.

## Models

- **In the browser.** A provider layer with one interface: generate
  (structured output), explain, tag. Implementations for Anthropic,
  OpenAI-compatible APIs (also covers Ollama, llama.cpp, Qwen, DeepSeek) and
  maybe others. Keys are stored only in the browser.
- **Local models** need cross-origin requests allowed (Ollama:
  `OLLAMA_ORIGINS`). Cloud providers that refuse browser calls can go through
  a small pass-through proxy on the server that never stores the key.
- **Trust.** The server can't prove a model wrote a submitted text, and
  doesn't try: it re-splits and re-checks everything itself, and the host's
  review (see "From your reading to the library") grades quality and sets the
  tags. That review is the only model call the host pays for.
- Defaults chosen by measurement, not guess: a small test set of real plans run
  through Haiku 5.5, Sonnet 5.5 and a Chinese-first model, comparing pass rate
  on the first try, repair rounds, cost, and naturalness (judged by a native-
  level reader).
- Prompt caching for the stable parts (instructions, word lists); refusals
  (`stop_reason: "refusal"` on Claude) reported to the user as "couldn't write
  this one", not as an error.

## Data (SQLite, sketch)

- `users`; `anki_snapshots` (user, taken_at, word, reading, state, interval,
  stability, lapses, due); `word_events` (user, word, text, kind: lookup,
  explain, card, ...); `reading_sessions` (user, text, speed, lookups, rating).
- `lists` (owner or built-in, name, public?), `list_words` (list, rank, word,
  pinyin, gloss).
- `texts` (id, body, pinyin, model, created_day, length, metrics);
  `text_sections` (text, position, start, end); `section_translations`
  (text, position, language, translation);
  `text_tokens` (text, position, word, is_name); `text_vocab` (text, word,
  pinyin, gloss, hsk, frequency); `text_tags` (text, kind, value, level).
- `generations` (private: user, text, plan, attempts, model) — never exposed.
- `dictionary` (CC-CEDICT), `builtin_lists` (HSK 3.0, frequency).

## Build order

1. Dictionary, splitter and coverage checker, with tests on real text. (Done:
   src/lib/server/text/.)
2. Learner model from an AnkiConnect snapshot.
3. Generate–check–repair loop behind the provider layer, plus the model test
   set (spends a little API money; agree the budget first).
4. Reader page: text, tap-to-look-up, vocabulary list, AI explain.
5. Library: free checks, host review and tagging, anonymity, coverage-based
   suggestions, filters, ratings and reports.
6. "Learn next" lists, card creation, difficulty controller.
7. Audio.

## Open questions

- Auth library: Auth.js or better-auth.
- The exact library submission limit per user, and the quality bar.
- Which frequency lists to ship (licences).
