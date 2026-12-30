"""Publish the registry and replayable, fictional action examples used by Open Stats.

Run from backend with .venv/bin/python -m tests.test_open_stats_catalog to refresh.
No database, configuration, or user history is read.
"""
import json
from pathlib import Path

from app.db import STAT_VERSION
from app.general_cells import GENERAL_CELLS, ActionCell, SummaryCell, StatRef
from app.reports.stat_sets import REGISTRY, NEXT_CAPTIONS, FACED_CAPTIONS
from app.api.general_audit import _REPORT_ROWS
from app.h2n.replay import match_row
from app.h2n.sequence import build_sequence
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import hh

OUT = Path(__file__).resolve().parents[2] / 'frontend/src/lib/open-stats/registry.json'


def examples(row, column):
    """Three decision prefixes. Each is checked by the importer's matcher below."""
    if row.startswith('R'):
        return report(row)
    if row.startswith('P') or row.startswith('V'):
        return preflop(row, column)
    return postflop(row)


def preflop(row, column):
    pos = column if column != 'Total' else 'BTN'
    # In EP use two early seats so a player can face a raise in that position.
    order = ['UTG', 'EP', 'MP', 'CO', 'BTN', 'SB', 'BB'] if pos == 'EP' else ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB']
    i = order.index(pos)
    opener = order[i-1]
    front = [s + ' F' for s in order[:i]]
    open_ = [*front, pos + ' R3', *[s + ' F' for s in order[i+1:-1]], 'BB R9']
    facing = [*front[:-1], opener + ' R3']
    if pos == 'BB':
        open_ = ['EP F', 'MP F', 'CO F', 'BTN F', 'SB C', 'BB R3', 'SB R9']
    if row in ('V01', 'V02'):
        return [('BTN', 'BTN R3'), ('BTN', 'BTN F'), ('BB', 'BTN F, SB F')]
    if row in ('P01', 'P02', 'P22'):
        base = front if pos != 'BB' else [*front[:-1], 'SB C']
        hit, miss = ('C' if row == 'P22' else 'R3'), ('X' if pos == 'BB' else 'F')
    elif row in ('P03', 'P04', 'P05'):
        base, hit, miss = open_, 'F', 'C'
    elif row == 'P06':
        base, hit, miss = facing, 'C', 'F'
    elif row in ('P07', 'P08', 'P09', 'P10', 'P11', 'P12'):
        if row in ('P10', 'P12'):
            pos, base = 'BB', ['BTN R3', 'SB F']
        else:
            base = facing
        hit, miss = 'R9', 'C'
    elif row in ('P13', 'P14', 'P15'):
        base, hit, miss = open_, 'R22', 'F'
    elif row in ('P16', 'P17', 'P18'):
        base, hit, miss = [*open_, pos + ' R22', 'BB R50'], 'F', 'C'
    elif row in ('P19', 'P20', 'P21'):
        pos, base = 'BB', ['BTN R3', 'SB F', 'BB R9', 'BTN R22']
        hit, miss = {'P19': ('F', 'C'), 'P20': ('C', 'F'), 'P21': ('R50', 'F')}[row]
    elif row == 'P23':
        base, hit, miss = ['BTN C', 'SB F', 'BB R4'], 'F', 'C'
    elif row == 'P24':
        pos, base, hit, miss = 'BB', ['BTN R3', 'SB C'], 'R12', 'C'
    else:
        assert row.startswith(('P25', 'P26'))
        base = ['BTN R3'] if pos == 'SB' else ['BTN R3', 'SB F']
        hit, miss = {'F': ('F', 'C'), 'C': ('C', 'F'), 'R': ('R9', 'F')}[row[-1]]

    excluded = [*front, pos + ' F'] if pos != 'BB' else ['BTN F', 'SB F']
    if row in ('P01', 'P02', 'P22'):
        excluded = [*facing, pos + ' C'] if pos != 'BB' else ['BTN R3', 'SB F', 'BB C']
    if row == 'P07':
        # A covering shove leaves a call/fold decision but no possible reraise.
        excluded = ['BTN R100', 'SB F', 'BB C']
    if row in ('P25C','P25F','P25R','P26C','P26F','P26R'):
        excluded = ['BTN C', 'SB C', 'BB X']
    def script(actions):
        # Include later seats even for a prefix ending with an early-position decision.
        if pos in ('EP','MP','CO') and not any(x.startswith('BTN ') for x in actions):
            actions += [seat + ' F' for seat in order[i+1:-2]]
        return pos, ', '.join(actions)
    return [script([*base, pos + ' ' + move]) for move in (hit, miss)] + [script(excluded)]


def postflop(row):
    ip = 'BTN R3, SB F, BB C | '
    oop = 'CO R3, BTN C, SB F, BB F | '
    pot3 = 'BTN R3, SB F, BB R9, BTN C | '
    barrel = ['','BB X, BTN B3, BB C | ','BB X, BTN B3, BB C | BB X, BTN B7, BB C | ']
    if row in ('C01','C02','C03','M01','M02'):
        street = int(row[-1])-1 if row.startswith('C') else 0
        pos, base, end = 'BTN', ip + barrel[street] + 'BB X, BTN ', ['B3','X']
        if row.startswith('M'):
            end.reverse()
        excluded = ip + barrel[street] + 'BB B2, BTN C'
    elif row in ('C04','C05','C06','C15','C07','C08','C09','C10','C11'):
        street = int(row[-1])-4 if row in ('C04','C05','C06') else 0
        if row in ('C09','C10','C11'):
            pos, base, excluded = 'BTN', pot3+'BB B7, BTN ', ip+'BB X, BTN B3, BB F'
        else:
            pos, base = 'BB', ip + barrel[street] + 'BB X, BTN B3, BB '
            excluded = ip + barrel[street] + 'BB X, BTN X'
        end = ['C','F'] if row in ('C07','C10') else ['R16','C'] if row in ('C08','C11') else ['F','C']
    elif row in ('C12','C13','C14'):
        street = int(row[-1])-2
        pos, base, end = 'BB', ip + barrel[street] + 'BB ', ['B3','X']
        excluded = 'BTN C, SB F, BB X | BB B2, BTN C'
    else:
        role, prefix, hit, miss = {
            'M03': ('CO', oop, 'X', 'B3'),
            'M04': ('BTN', ip+'BB X, BTN X | BB B3, ', 'F', 'C'),
            'M05': ('CO', oop+'CO X, BTN B3, ', 'F', 'C'),
            'N01': ('BTN', oop+'CO X, ', 'B3', 'X'),
            'N02': ('BTN', oop+'CO X, BTN X | CO B3, ', 'F', 'C'),
            'N03': ('BB', ip+'BB X, BTN X | ', 'B3', 'X'),
            'N04': ('BB', ip+'BB X, BTN X | BB X, BTN B3, ', 'F', 'C'),
        }[row]
        pos, base, end = role, prefix+role+' ', [hit, miss]
        excluded = 'CO R3, BTN C, SB F, BB C | BB X, CO B3, BTN C, BB C'
    return [(pos, base+a) for a in end] + [(pos, excluded)]


def report(row):
    # All three examples start in a reraised pot. The analogous General
    # continuation-bet rows require a single-raised pot instead.
    start = 'BTN R3, SB F, BB R9, BTN C | '
    first = 'BB B7, BTN C | '
    second = 'BB B14, BTN C | '
    hero, prefix, hit, miss, excluded = {
        'RC01': ('BB', '', 'B7', 'X', 'BTN R3, SB F, BB C | BB X, BTN B3, BB F'),
        'RM01': ('BB', '', 'X', 'B7', 'BTN R3, SB F, BB C | BB X, BTN B3, BB F'),
        'RC02': ('BB', first, 'B14', 'X', start + 'BB X, BTN X | BB B7'),
        'RC03': ('BB', first + second, 'B21', 'X', start + first + 'BB X, BTN X | BB B7'),
        'RC07': ('BTN', 'BB B7, ', 'C', 'F', start + 'BB X, BTN B7'),
        'RC08': ('BTN', 'BB B7, ', 'R21', 'C', start + 'BB X, BTN B7'),
    }[row]
    return [(hero, start + prefix + hero + ' ' + move) for move in (hit, miss)] + [(hero, excluded)]


def registry():
    cells = {}
    reports = {key: ActionCell(key, StatRef(row)) for key, row in _REPORT_ROWS.items()}
    for key, cell in (GENERAL_CELLS | reports).items():
        if isinstance(cell, ActionCell):
            row = cell.ref.row
            cases = []
            for index, (hero, script) in enumerate(examples(row, 'Total' if key in reports else key.split('.')[-1])):
                seats = ['BTN', 'SB', 'BB', 'UTG', 'EP', 'MP', 'CO']
                names = [s for s in seats if s in script.split() or s in ('BTN', 'SB', 'BB', hero) or (hero in ('EP', 'MP') and s in ('MP','CO'))]
                seq = build_sequence(parse_hand_history(hh(names, script, max_seats=max(len(names),6))))
                assert not seq.reject, (key, script, seq.reject)
                outcome = match_row(seq, row, hero)
                included = cell.ref.includes(seq.pos[seq.index[hero]])
                actual = (included and outcome.case, included and outcome.opp)
                assert actual == (index == 0, index < 2), (key, hero, row, script, seq.pos, actual)
                cases.append([hero, script])
            cells[key] = dict(kind='action', rules=[row], examples=cases)
        elif isinstance(cell, SummaryCell):
            cells[key] = dict(kind='summary', rules=[])
        else:
            cells[key] = dict(kind='expression', rules=[ref.row for ref in cell.refs.values()])
    return dict(version=STAT_VERSION, cells={k: cells[k] for k in GENERAL_CELLS},
                quick={k: cells[k] for k in reports},
                reports={k: v.name for k, v in REGISTRY.items()},
                next=NEXT_CAPTIONS, faced=FACED_CAPTIONS)


def test_open_stats_registry():
    assert json.loads(OUT.read_text(encoding='utf8')) == registry()


if __name__ == '__main__':
    OUT.write_text(json.dumps(registry(), ensure_ascii=False, indent=2) + '\n', encoding='utf8')
