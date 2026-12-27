"""Preflop position bits require a possible decision after the flop."""

from pathlib import Path

from app.h2n.sequence import IPL, IPV, OOPL, OOPV, build_sequence
from app.parsers import ggpoker

POSITION_BITS = IPL | OOPL | IPV | OOPV
FIXTURE = Path(__file__).parent / "fixtures" / "ggpoker" / "h2n_parity_r4.txt"
TEXT = next(h for h in ggpoker.split_hands(FIXTURE.read_text()) if "#RC9600000406:" in h)


def test_only_call_all_in_or_fold_preflop_has_no_position_bits():
    seq = build_sequence(ggpoker.parse_hand_history(TEXT))
    by_name = {a.name: a for a in seq.acts(0)}
    # The button has $9 facing $12. The small blind covers everyone left.
    assert by_name["Button"].flags & POSITION_BITS == 0
    assert by_name["Dune"].flags & POSITION_BITS == 0


def test_a_real_choice_preflop_keeps_the_position_bits():
    # A deeper button can raise. After a flat call, both blinds can still raise too.
    deeper = (TEXT.replace("Button ($9 in chips)", "Button ($20 in chips)")
              .replace("Button: calls $9 and is all-in", "Button: calls $12")
              .replace("Uncalled bet ($3) returned to Hero\n", ""))
    seq = build_sequence(ggpoker.parse_hand_history(deeper))
    by_name = {a.name: a for a in seq.acts(0)}
    assert by_name["Button"].flags & POSITION_BITS == IPL
    assert by_name["Dune"].flags & POSITION_BITS == OOPL | OOPV
