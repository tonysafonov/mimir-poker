"""The shared 20k-fixture databases (bench_dbs.py): every hand is imported (what the throughput
tests of test_benchmark.py, now perf-only, also asserted), and a module's copy is the whole
database, sequence positions included, independent of every other copy."""
import duckdb
import pytest

from tests import bench_dbs

pytestmark = pytest.mark.slow


@pytest.mark.parametrize("recipe", ["flushed_20k", "processed_20k"])
def test_every_fixture_hand_is_imported(bench_db_copy, recipe):
    db = bench_db_copy(recipe)
    try:
        assert db.execute("SELECT COUNT(*) FROM hands").fetchone()[0] == len(bench_dbs.bench_hands())
        assert db.execute("SELECT COUNT(DISTINCT hand_id) FROM hand_players").fetchone()[0] == \
            len(bench_dbs.bench_hands())
    finally:
        db.close()


def test_copies_are_complete_and_independent(bench_db_copy, pytestconfig):
    from tests.conftest import _bench_dbs_dir

    a = bench_db_copy("flushed_20k")
    b = bench_db_copy("flushed_20k")
    src = duckdb.connect(str(bench_dbs.template(_bench_dbs_dir(pytestconfig), "flushed_20k")),
                         read_only=True)
    try:
        def catalog(db):
            return (db.execute("SELECT table_name, estimated_size FROM duckdb_tables() "
                               "WHERE NOT temporary ORDER BY 1").fetchall(),
                    db.execute("SELECT index_name, table_name FROM duckdb_indexes() ORDER BY 1").fetchall(),
                    db.execute("SELECT sequence_name, last_value FROM duckdb_sequences() ORDER BY 1").fetchall())
        assert catalog(a) == catalog(src)
        a.execute("DELETE FROM hand_players")
        assert a.execute("SELECT nextval('seq_players')").fetchone() == \
            b.execute("SELECT nextval('seq_players')").fetchone()
        assert b.execute("SELECT COUNT(*) FROM hand_players").fetchone()[0] > 0
    finally:
        a.close()
        b.close()
        src.close()
