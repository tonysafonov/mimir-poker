"""Run with the absolute helper path from Settings → Connections."""
import sys

from mimir_poker import Client

with Client(sys.argv[1]) as client:
    connection = client.connect()
    print("Format", connection["session_type"])
    print("Tables", [table["name"] for table in client.describe()["tables"]])
    report = client.query("""
        SELECT site_id, stakes, count(*) AS bets, countif(cards_known) AS known
        FROM decisions
        WHERE street = 'river' AND action = 'bet' AND bet_pct_pot >= 100
          AND NOT is_hero AND players_remaining = 2
        GROUP BY site_id, stakes ORDER BY bets DESC, site_id, stakes
    """)
    print(*report["columns"])
    for row in report["rows"]:
        print(*row)
    if report["truncated"]:
        print("Partial result. Narrow the sample or group by fewer columns.")
