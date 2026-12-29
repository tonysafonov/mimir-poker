"""Run with the absolute helper path from Settings → Connections."""
import sys
from mimir_poker import Client, StudyError

with Client(sys.argv[1]) as client:
    try:
        studies = client.list_studies()
    except StudyError as exc:
        if exc.code != "approval_required":
            raise
        print(exc)
        input("Approve the report in Mimir Poker, then press Enter. ")
        studies = client.list_studies()
    for study in studies:
        for metric in study["metrics"]:
            rows = client.compare_stat(study["study"], metric)["rows"]
            for row in rows:
                print(metric, row["key"], row["A"]["opps"], row["B"]["opps"], row["delta_pp"], row["ref"])
