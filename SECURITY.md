# Security policy

## Reporting a vulnerability

When available, use [GitHub's private vulnerability report form](https://github.com/tonysafonov/mimir-poker/security/advisories/new). Keep security details out of public issues, Telegram and the feedback form. If the private form is unavailable, use Feedback with only a reply address and a request for a private channel. Leave diagnostics off. Wait for a private channel before sharing details.

Include your commit (`git rev-parse --short HEAD`), OS, how you started Mimir Poker, the impact and the smallest steps that reproduce the problem. Use fictional data only. Omit real hand histories, databases, raw logs and credentials.

## Supported versions

Security reports are welcome for the current **0.1.0 source alpha**. Fixes target the current source tree. Older Open Holdem Manager releases are outside this support scope.

## Local data

The development API is for a single user on localhost. It has no user login. Do not expose it or the frontend through a public interface or tunnel. Protect your database, backups and browser profile. Start with [a separate sample database](README.md#run-from-source).

Read [Privacy & network](README.md#privacy--network) before using share links, feedback or prefilled GitHub reports.

## Desktop and development boundaries

The desktop window loads bundled files from `app://ohm`. Its main process adds a random
per-launch credential to requests to the loopback backend. The backend checks the host,
origin when present and credential before accessing data. Shutdown requires a second key.
The packaged backend does not serve the UI or API documentation.

The development launcher shares a temporary credential with the Vite proxy. Use
`http://localhost:4242/docs` through that proxy. The browser development port is available
to local programs. Running uvicorn directly without the launcher also leaves the standalone
API accessible to local programs. Do not use either on an untrusted computer.

## Checking a future download

Use the exact build for your platform. Compare its SHA-256 with the digest in the release,
then check its build provenance with `gh attestation verify FILE --repo tonysafonov/mimir-poker`.
Check that the verified workflow and commit match the release you intended. Stop if either
check fails or required evidence is missing. Older releases may lack these files.
The source alpha does not install updates.
