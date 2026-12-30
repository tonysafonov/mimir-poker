"""Disposable DuckDB worker. No connection, path or credential to the live database.

DuckDB parses the exact statement that will run. Check its syntax tree *before*
binding it, then run in a read-only transaction against only the exported Arrow
batches. No user-controlled identifier or SQL fragment is sent to the live DB.
"""
from datetime import date, time as clock_time
from decimal import Decimal
from itertools import chain
import json
import math
import os
import time

import duckdb

from .contracts import MAX_BYTES, MAX_ROWS
from .errors import Denied

# Positive list, including operators and names emitted by DuckDB's SQL parser.
# In particular no dynamic SQL, environment/settings, file or extension functions.
_FUNCTIONS = frozenset("""
    + - * / // % ** ^ ! & | ~ << >> || ~~ !~~ ~~* !~~* ~~~ !~~~ like_escape ilike_escape
    abs sign sqrt cbrt floor ceil ceiling trunc round round_even roundbankers pow power mod
    sin cos tan asin acos atan atan2 exp log log2 log10 ln pi degrees radians
    greatest least gcd lcm isfinite isinf isnan isnumeric even fmod
    coalesce if ifnull nullif nullifzero typeof
    count count_star count_if countif sum fsum avg favg mean geometric_mean
    min max min_by max_by arg_min arg_max argmax argmin arg_max_null arg_min_null
    first last any_value arbitrary mode median quantile quantile_cont quantile_disc
    approx_quantile approx_count_distinct approx_top_k mad weighted_avg stddev stddev_pop
    stddev_samp variance var_pop var_samp sem kurtosis skewness corr covar_pop covar_samp
    regr_slope regr_intercept regr_r2 bool_or bool_and bit_or bit_and bit_xor bit_count
    grouping grouping_id histogram entropy list array_agg string_agg group_concat listagg
    row_number rank dense_rank rank_dense percent_rank cume_dist ntile first_value last_value
    lead lag nth_value fill
    date date_part datepart date_diff datediff date_add date_sub datesub date_trunc datetrunc
    year month day hour minute second week quarter yearweek isoyear isodow dayofweek dayofyear
    dayofmonth weekday weekofyear monthname dayname last_day today now current_date current_timestamp
    epoch epoch_ms epoch_us epoch_ns to_timestamp make_date make_timestamp time_bucket strftime
    strptime try_strptime age to_years to_months to_days to_hours to_minutes to_seconds
    to_milliseconds to_microseconds
    len length char_length character_length octet_length left right lower upper concat concat_ws
    substring substr split_part string_split str_split starts_with ends_with prefix suffix
    strpos instr position replace regexp_extract regexp_replace regexp_matches regexp_full_match
    regexp_extract_all contains trim ltrim rtrim reverse unicode ascii
    list_value list_extract list_slice array_slice array_extract array_length list_contains
    list_distinct list_count list_sum list_avg list_min list_max list_sort list_unique list_transform
    list_filter list_position list_has_any list_has_all struct_pack struct_extract row
    array_to_string unnest generate_series range
""".split())
_TABLE_FUNCTIONS = {'unnest', 'range', 'generate_series'}


def isolated_db():
    db = duckdb.connect(':memory:', config={
        'temp_directory': '', 'threads': 1, 'memory_limit': '384MB',
        'max_expression_depth': 128, 'python_enable_replacements': False,
        'autoload_known_extensions': False, 'autoinstall_known_extensions': False,
        'allow_community_extensions': False, 'allow_unsigned_extensions': False,
        'allow_persistent_secrets': False,
    })
    # Order matters: DuckDB refuses to set even an empty temp_directory after this.
    db.execute('SET enable_external_access = false')
    db.execute('SET lock_configuration = true')
    return db


def _inspect(node, known, required, ctes=frozenset(), *, table_call=False):
    if isinstance(node, list):
        for item in node:
            _inspect(item, known, required, ctes)
        return
    if not isinstance(node, dict):
        return
    kind = node.get('type')
    if kind in ('SHOW_REF', 'PIVOT', 'PIVOT_REF', 'VALUE_PARAMETER', 'QUERY_NODE'):
        raise Denied('unsafe_sql')
    if node.get('schema_name') or node.get('catalog_name') or len(node.get('qualified_name', {}).get('path', [])) > 1:
        raise Denied('unsafe_sql')
    if kind == 'BASE_TABLE':
        table = node['table_name'].lower()
        if table in known:
            required.add(table)
        elif table not in ctes:
            raise Denied('unknown_table')
    if kind == 'TABLE_FUNCTION' and node['function'].get('function_name', '').lower() not in _TABLE_FUNCTIONS:
        raise Denied('unsafe_sql')
    if node.get('class') in ('FUNCTION', 'WINDOW'):
        function = node.get('function_name', '').lower()
        # Table generators stream. The scalar forms allocate the entire list at once.
        if function not in _FUNCTIONS or (not table_call and function in ('range', 'generate_series')):
            raise Denied('unsafe_sql')
    if kind == 'COLUMN_REF' and node['column_names'][0].lower() in {
        'current_user', 'current_schema', 'current_catalog', 'session_user', 'user', 'current_role'
    }:
        raise Denied('unsafe_sql')
    for entry in node.get('cte_map', {}).get('map', []):
        name = entry['key'].lower()
        if name.startswith(('pg_', 'duckdb_', 'sqlite_', 'pragma_')):
            raise Denied('unsafe_sql')
        # Check earlier CTEs first. Only a recursive CTE can refer to itself.
        value = entry['value']
        # DuckDB 1.5 nests the node under query. 2.0 names it query_node.
        body = value['query_node'] if 'query_node' in value else value['query']['node']
        _inspect(body, known, required, ctes | {name} if body['type'] == 'RECURSIVE_CTE_NODE' else ctes)
        ctes = ctes | {name}
    for key, value in node.items():
        if key != 'cte_map':
            _inspect(value, known, required, ctes, table_call=kind == 'TABLE_FUNCTION' and key == 'function')


def plan(db, sql, known):
    if '\0' in sql:
        raise Denied('invalid_sql')
    statements = db.extract_statements(sql)
    if len(statements) != 1 or statements[0].type != duckdb.StatementType.SELECT:
        raise Denied('unsafe_sql')
    parsed = json.loads(db.execute(
        'SELECT json_serialize_sql(?, skip_empty := true, skip_default := true, skip_null := true)', [sql]
    ).fetchall()[0][0])
    if parsed['error'] or len(parsed['statements']) != 1:
        raise Denied('unsafe_sql')
    node = parsed['statements'][0]['node']
    required = set()
    _inspect(node, known, required)
    return required


def _value(value):
    if value is None or isinstance(value, (str, bool)):
        return value
    if isinstance(value, int):
        # JSON consumers typically use IEEE-754. Preserve long tournament IDs exactly.
        return value if abs(value) < 2**53 else str(value)
    if isinstance(value, Decimal) and value.as_tuple().exponent == 0:
        return _value(int(value))
    if isinstance(value, (float, Decimal)):
        number = float(value)
        return number if math.isfinite(number) else None
    if isinstance(value, (date, clock_time)):
        return value.isoformat()
    if isinstance(value, (list, tuple)):
        return [_value(item) for item in value]
    if isinstance(value, dict):
        return {str(k): _value(v) for k, v in value.items()}
    return str(value)


def _encode(value):
    return json.dumps(value, allow_nan=False, ensure_ascii=False, separators=(',', ':')).encode()


def execute(db, sql):
    started = time.monotonic()
    db.execute('BEGIN TRANSACTION READ ONLY')
    # Use a streaming result, not execute().fetchall() on an unbounded join.
    cursor = db.sql(sql)
    columns = cursor.columns
    remaining = MAX_BYTES - len(_encode(columns)) - 128
    if remaining < 0:
        raise Denied('result_too_large')
    rows = []
    truncated = False
    with cursor.limit(MAX_ROWS + 1).to_arrow_reader(32) as batches:
        for batch in batches:
            for i in range(batch.num_rows):
                # A single list aggregate could otherwise expand into millions of
                # Python objects before we get to measure its JSON representation.
                if len(rows) == MAX_ROWS or batch.slice(i, 1).nbytes > MAX_BYTES * 16:
                    truncated = True
                    break
                values = [_value(column[i].as_py()) for column in batch.columns]
                remaining -= len(_encode(values)) + 1
                if remaining < 0:
                    truncated = True
                    break
                rows.append(values)
            if truncated:
                if not rows:
                    raise Denied('result_too_large')
                break
    return dict(columns=columns, rows=rows, truncated=truncated,
                execution_ms=round((time.monotonic() - started) * 1000))


def _load(db, pipe, name):
    import pyarrow as pa

    def batches():
        while data := pipe.recv_bytes():
            with pa.ipc.open_stream(data) as reader:
                yield from reader

    # Export always sends a batch, even for an empty table. Register once and
    # let DuckDB pull the rest as needed instead of binding an INSERT per batch.
    chunks = batches()
    first = next(chunks)
    with pa.RecordBatchReader.from_batches(first.schema, chain([first], chunks)) as stream:
        db.register('_batch', stream)
        try:
            db.execute(f'CREATE TABLE {name} AS SELECT * FROM _batch')
        finally:
            db.unregister('_batch')


def dependencies(tables):
    if 'decisions' in tables:
        return sorted((set(tables) - {'decisions'}) | {'actions', 'hand_players', 'hands', 'players', 'board_cards'})
    return sorted(tables)


def worker(pipe, sql, known, decision_sql):
    """One process for exactly one query. The parent accepts only bounded JSON replies."""
    # Spawn inherits environment variables even though it inherits no open DB.
    # Keep only Windows' DLL lookup root. No app tokens, data path or client keys.
    for name in tuple(os.environ):
        if os.name != 'nt' or name.upper() != 'SYSTEMROOT':
            del os.environ[name]
    try:
        with isolated_db() as db:
            tables = plan(db, sql, known)
            decisions = 'decisions' in tables
            pipe.send_bytes(_encode({'tables': sorted(tables)}))
            for table in dependencies(tables):
                _load(db, pipe, table)
            if decisions:
                db.execute('CREATE VIEW decisions AS ' + decision_sql)
            pipe.send_bytes(b'{"ready":true}')
            pipe.send_bytes(_encode({'result': execute(db, sql)}))
            return
    except Denied as exc:
        code = exc.code
    except (duckdb.OutOfMemoryException, MemoryError):
        code = 'resource_limit'
    except (duckdb.ParserException, duckdb.BinderException, duckdb.CatalogException,
            duckdb.ConversionException, duckdb.InvalidInputException, RecursionError):
        code = 'invalid_sql'
    except duckdb.PermissionException:
        code = 'unsafe_sql'
    except Exception:
        # Never relay a diagnostic containing data, SQL, an environment path or traceback.
        code = 'query_error'
    pipe.send_bytes(_encode({'error': code}))
