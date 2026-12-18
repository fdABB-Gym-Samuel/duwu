# Data sources

Snapshots are vendored so builds are reproducible and offline.

| File | Source | Version | Licence |
|------|--------|---------|---------|
| `cedict_ts.u8.gz` | CC-CEDICT, https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz | `#! date=2026-12-14T02:06:03Z` | CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/) |
| `jieba-dict.txt.gz` | jieba `jieba/dict.txt`, https://github.com/fxsjy/jieba | commit `67fa2e36e72f69d9134b8a1037b83fbb070b9775` (gzipped here) | MIT |
| `hsk.tsv.gz` | complete-hsk-vocabulary, https://github.com/drkameleon/complete-hsk-vocabulary (`complete.min.json`, converted by `scripts/build-hsk.mjs`) | commit `7ac65bf1a6387d35f1ade478906172a19311c7f9` | MIT |

To update, download the new files to these names and update this table.
