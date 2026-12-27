# Local data import and recovery

## Restoring a backup

Back up the current folder before replacing a database. Close other copies
of the application. A database contains hand histories, results, settings
and potentially identifying names and local paths. Restore only a trusted
file. Keep enough space for the current database, the incoming copy and
any format conversion.

The backend stages the replacement on the database volume. A checkpointed
copy of the original stays available as `poker.duckdb.restore-pending`
through initialization and reset of the file watchers. A failed or interrupted
replacement rolls back to that copy. After a successful replacement the
original is retained as `poker.duckdb.bak`. Keep a separate backup before
the next restore. This protection covers opening the database. The background
statistics rebuild has its own transaction and retry controls.

Restored folder paths are suggestions. Review them in Data before allowing
the watcher to read files. Enable archiving separately to allow processed
files to move. Use ordinary directories and files. Symlinks and junctions
can be skipped.

## Limits

| Input | Limit |
| --- | --- |
| TXT and ZIP uploads in one request | 512 MiB before unpacking, plus 1 MiB for multipart framing |
| Combined uncompressed text | 500 MiB per request |
| Archive members | 20,000 per request, including ignored entries |
| ZIP directory | 8 MiB per archive |
| Compression | At most 200 to 1 for entries over 1 MiB |
| JSON with marked hands | 64 MiB per request |
| Alias CSV | 32 MiB |
| Database backup | 64 GiB by default. Set `OHM_MAX_BACKUP_GIB` before starting the backend to adjust it. |
| Hand2Note 4 | 10 million index entries, 256 KiB per hand and 8 GiB of temporary hand text storage |

Split oversized imports into separate requests. Repack highly compressed
archives as smaller text files. Uploads reserve 128 MiB of free space while
writing temporary files. The reserve does not predict the final database
size. Free more disk space if a write fails. The Hand2Note reader processes
indexed hands in batches and groups them in temporary files instead of
retaining the full collection in memory. The source database is read only.
