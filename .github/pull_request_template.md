## What changes

<!-- What changes for the user, and why. Link the issue: "Fixes #123". -->

## How it was checked

<!-- Tests added or run, fictional samples used, screens opened. A screenshot for a visible change.
     If an AI assistant wrote a large part of the change, say so here. -->

## Checklist

- [ ] I read [CONTRIBUTING.md](https://github.com/tonysafonov/mimir-poker/blob/HEAD/CONTRIBUTING.md) and reviewed every line of this diff myself
- [ ] One change per pull request, no unrelated edits
- [ ] Tests added or updated and both suites pass using Make or the documented Windows commands
- [ ] Parity tests (`test_h2n_parity_*.py`, `test_stat_parity.py`, `test_money_invariant*.py`) unchanged, or this is a stat change: the description says which numbers move and why, and `docs/specs/` describes the rule
- [ ] `STAT_VERSION` bumped if stored stats are derived differently
- [ ] `CHANGELOG.md` entry for a user-visible change
- [ ] Interface text wrapped in `t()`
- [ ] Examples, fixtures and screenshots use fictional hands only and omit identifying details, local paths and secrets
- [ ] I signed the [CLA](https://github.com/tonysafonov/mimir-poker/blob/HEAD/CLA.md) (the bot asks in your first pull request)
