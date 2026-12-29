# Maintaining Mimir Poker

## From a branch to main

1. Run `git status -sb`, `git remote -v` and `git remote get-url --push origin`.
   Verify the destination and the base commit before pushing. Fork contributors
   push to their fork. Maintainers can check the upstream identity with
   `gh api repos/tonysafonov/mimir-poker --jq '[.id,.visibility,.default_branch]'`.
   Expect repository ID `1514086907`, public visibility and branch `main`.
   Start from a clean clone of that repository. Keep unrelated repositories
   and their objects separate. Never push all refs or mirror a checkout.
2. Create a focused branch. Run the [contributor checks](../CONTRIBUTING.md)
   and inspect `git diff --cached --check` and `git diff --cached` before committing.
   Push the named branch explicitly and open a PR targeting main.
3. Confirm **Backend**, **Frontend** and **CLA** on the current PR commit with
   `gh pr checks NUMBER`. Bring the branch up to date if required. Resolve
   failures on the branch and use the normal merge path without admin overrides.
   Keep the rules preventing deletion and force pushes to main and changes to
   existing release tags.
4. For an external contribution, review workflow changes before approving
   any run. The [CLA workflow](../.github/workflows/cla.yml) runs in the trusted
   base context. Never check out or run PR code there. A new author reviews
   [CLA.md](../CLA.md) and signs using the bot's comment. Verify the original
   pending or failed check becomes green on the PR head and the bot records the
   signature on `cla-signatures`. Never sign for someone or merge that branch.
   A green check from an allowlisted bot only tests the exemption.
   If GitHub blocks the CLA trigger before a job starts, check the
   [event policy](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target).
   Scope the exception to `.github/workflows/cla.yml` and its two events,
   `pull_request_target` and `issue_comment`. Review changes to this trusted
   workflow separately. It must never execute code from the pull request.
   A new commit on the PR triggers a fresh check after a policy change.

## Website and feedback

Vercel builds the public repository's `frontend` directory using
[vercel.json](../frontend/vercel.json). After merge, compare the production
deployment's source revision to the new main SHA and open the source link in
the footer of [the live site](https://mimirpoker.com). Verify the English and
Russian pages, demo, hand viewer and preview with synthetic content.
See [privacy operations](specs/PRIVACY-OPERATIONS.md).

Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` only on the server in the
production project. Choose a private destination controlled by the operator.
Never use the public discussion group. Keep secrets out of preview builds,
client variables and test output. The app and website share the same relay.
After verifying delivery with an approved fictional message, set
`VITE_SITE_FEEDBACK=true` in production and redeploy to expose the web form.
This public build flag contains no credentials. If the relay is unavailable,
leave the flag unset. GitHub and community links remain available.

## Build rehearsal

From an authenticated maintainer checkout, verify the intended SHA on main,
then run the following commands separately.

```sh
gh workflow run release.yml --ref main
gh run list --workflow release.yml --event workflow_dispatch --limit 3
gh run watch RUN_ID --exit-status
gh run download RUN_ID --dir OUTPUT_DIR
```

Check the run's event and head SHA. The [workflow](../.github/workflows/release.yml)
runs tests, builds on Windows x64, Linux x64 and both Mac architectures,
runs packaged backend checks, attests the binaries and uploads Actions
artifacts. The draft job must be skipped. Artifacts of public workflows
may be accessible to others. Use only redistributable inputs.

The read-only checksums job also runs during rehearsals. From the download
directory run `(cd packages && sha256sum --check ../package-checksums/SHA256SUMS.txt)`
after copying the six binaries from the four `release-*` folders into a new
`packages` directory. On macOS use `shasum -a 256 -c` instead of `sha256sum --check`.
Do not include the separate review screenshots in a release.

Record the SHA-256 of each downloaded installer and verify each with
`gh attestation verify FILE --repo tonysafonov/mimir-poker`. Check the attested
revision and workflow against the run. Exercise installation, startup, sample
import and shutdown on each target separately. Provenance, platform signing and
successful installation are separate checks.

## Approved releases only

Review the changelog and version update in a PR first. Verify the tested main
commit, matching package version, release notes and unused tag. The Makefile
release target can commit version files and pushes main and a tag together.
For an already versioned, approved main, tag that exact tested commit and push
only the approved version tag. A push of a v-prefixed tag triggers the draft
job. Check all platform files and SHA256SUMS.txt in the draft, compare each
checksum and verify attestations before a separate publication decision.
Keep download links on the source-only path until distribution is approved.
