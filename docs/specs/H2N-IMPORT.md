# Import original hands from Hand2Note 4

## Supported sources

Choose **Import → Hand2Note 4** and select your own database or enter its folder path.
Check the [room restrictions](../../README.md#using-mimir-poker-with-ggpoker)
and [import limits](LOCAL-DATA.md#limits) before importing.
Mimir Poker looks for databases in the default Hand2Note folder. Hand2Note can be closed.
The reader accepts version 4 databases that retain the original hand histories. It passes
those texts through the same poker room parsers as file imports and skips duplicate hands.
Databases without original texts, vendor databases and Hand2Note 3 are unsupported.

Only original hand histories are imported. For tournament summaries, use **Import → Files**
with the poker room’s supported `.txt` files or a `.zip` containing them. Auto import can
also read supported summary files in watched folders. Importing a Hand2Note database leaves
summaries already stored in the workspace intact.

For PokerTracker 4 and Holdem Manager 3, export original hand histories as `.txt` files and
choose **Import → Files** or **Import → Folder**. Direct access to these databases is
disabled. The legacy POST endpoints `/api/import/tracker/databases` and `/api/import/tracker`
return HTTP 410 with export instructions and never connect to a database.

GGPoker files sometimes contain a NUL byte in place of a decimal point. In the text a Hand2Note
database holds, that spot is a line break in the middle of an amount (`($15` / `96 in chips)`);
the reader joins those back (`$15.96`).

## Code

- `backend/app/parsers/h2n_db.py`: format reader (`list_databases`, `iter_hand_texts`).
- `backend/app/api/import_h2n.py`: `GET /api/import/h2n/databases`, `POST /api/import/h2n`
  (`{"path": ...}`, NDJSON progress like `/import/files/stream`).
- `frontend/src/components/import/H2NSource.tsx`: the Hand2Note 4 source of the Import dialog
  (`components/import/ImportDialog.tsx`).
- `backend/tests/test_h2n_import.py`: fixture databases are written from Mimir Poker's own fixture
  hands; checks round trip, mixed sites, duplicates, bad versions/paths, and
  that a hand imported from H2N gives exactly the same rows as the same hand from a file.

## Historical import check

In one earlier run, all 75,865 GGPoker Rush & Cash hands imported in about 37 seconds
with no parse errors. Of the 13,402 hands with original files available, 13,395 texts
matched exactly. The other seven differed only by byte corruption in the file or
the stored text. A successful parse does not guarantee inclusion in Stats.
The [separate statistics comparison](H2N-COMPATIBLE-STATS.md#92-historical-comparison-with-hand2note)
reports the sample after exclusions.

## Rules

The importer reads the user's own data. It extracts only the original hand texts.
It requires no Hand2Note code, assets or stat definitions. Mimir Poker calculates
the results using its own [counting rules](H2N-COMPATIBLE-STATS.md).
