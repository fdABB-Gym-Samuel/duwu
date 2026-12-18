# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Mandarin learners who already study vocabulary in Anki and want to read real Chinese at their own level. Primary: the owner, then friends; designed so it can open to public sign-up later, which means a stranger must understand it without help. They read on phones (in bed, on the bus, one thumb) and on desktops (at a desk, Anki open beside it) equally.

## Product Purpose

Writes short Chinese texts for the person who asks, from their own Anki vocabulary: 95–98% known or seen words plus a few new words from a "learn next" list they choose. They read with a dictionary on tap, an AI explainer for words and sentences, and a vocabulary list per text, and can turn looked-up words into Anki cards. Every text then becomes available, anonymously, in a shared library others can read from. Success: people read more Chinese at the edge of their level, retain their Anki words better, and pick up new words and natural grammar without drilling grammar.

## Positioning

Unlike graded-reader apps with a fixed catalogue by HSK level, each text here is planned from one person's actual vocabulary and their own next-words list (HSK, frequency lists, or their own), checked by code for coverage, and written by any model the reader chooses (local or their own key). The library is a by-product of personal use, not an editorial catalogue.

## Operating Context

- Users point duwu at their own Anki: an AnkiConnect address (local or one they expose) or their own Anki sync server; or upload an export, or use no Anki. A snapshot of word states is kept on the server. AnkiWeb addresses are allowed with a clear warning that AnkiWeb's terms only allow the official clients.
- Models called from the browser (local models or the user's own API key); the host pays only for a cheap quality review before library publishing.
- Hosted like the owner's other app qify: SvelteKit, SQLite, Nix, systemd behind nginx. Passkey login.
- Architecture and data design: docs/architecture.md.

## Capabilities and Constraints

- Mandarin only at first (simplified characters, pinyin, CC-CEDICT).
- No grammar targets in texts; grammar is explained on request.
- Anonymity: no one can see who generated which text.
- Library texts carry tags: genre, topics, content flags (sexual content, violence, strong language, drugs and alcohol, self-harm, disturbing themes) with none/mild/strong levels; "strong" hidden until a reader turns it on.
- Highlights of new words are computed for the person reading, never from someone else's plan.
- Open source, all of it, under the Unlicense. The sync-server helper uses Anki's AGPL-3.0 library, so that combination follows the AGPL (see LICENSE).
- Undecided: auth library, exact submission limits and quality bar, which frequency lists can ship.

## Brand Commitments

Working name "duwu" (读物, reading material); not final. No visual commitments.

## Evidence on Hand

None yet: no users, texts, screenshots or testimonials. Sketches must use authored sample Chinese texts and clearly synthetic data.

## Product Principles

- Reading comes first: the text is the product; every aid appears on request and gets out of the way.
- Personal before shared: every text is written for the person who asked; the library is a bonus.
- Honest numbers: coverage, word counts and levels come from code checks, never model claims.
- Natural Chinese: texts read the way Chinese people write, not textbook drills.
- Private by default: nothing reveals who wrote or asked for what.
