"""Room names as Hand2Note shows them on screen. Our site keys (sites.code / id,
the parsers' names) are unchanged; only what the screens print goes through here. Only the GG
name is known from Hand2Note 4.1.261 on screen ("GG Network", side-by-side comparison); the
other rooms keep our names (not checked)."""

ROOM_DISPLAY = {"GGPoker": "GG Network"}


def room_name(name):
    return ROOM_DISPLAY.get(name, name) if name else name
