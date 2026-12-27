# Operating the website and feedback service

These checks are for the person running a deployment. Start with the
[English notice](../../frontend/landing/public/privacy.html) and
[Russian notice](../../frontend/landing/public/privacy-ru.html).
The source tree shows which requests can occur. It cannot tell you the
retention settings of a particular hosting account or Telegram chat.

## Before accepting real messages

1. Identify the operator, where the service runs, the countries served and
   a monitored, private contact for access or deletion requests. Check that
   the contact works when feedback is disabled. Publish the actual operator
   details and contact in both notices before collecting data.
2. For each flow below record its purpose, the applicable legal basis,
   processors, access permissions, regions, transfers and safeguards.
   Review the provider terms for this deployment. If GDPR applies, check
   [Articles 3, 5, 6, 12–14, 28, 32–34 and 44 onwards](https://eur-lex.europa.eu/legal-content/ENG/ALL/?uri=celex%3A32016R0679).
   Have counsel confirm the applicable rules. A checkbox for diagnostic
   details does not resolve the obligations for the rest of the service.
3. Set and test retention and deletion for hosting logs, log drains, bot
   messages, issue reports, backups and signatures. Publish the actual
   periods or criteria. Record who can see the Telegram chat and can remove
   messages. Without a reviewed destination keep the bot credentials unset.
4. Check the deployed pages, form and viewer from a clean browser profile
   using a fictional example. Confirm the privacy links are readable
   before sending, the diagnostics checkbox starts clear, and the preview
   matches the permitted fields. Test missing credentials and delivery
   failures. Use a dedicated test chat for any authorized delivery test.
5. Repeat after changing a provider, form, URL format, storage key, cache,
   analytics setting or external integration. Keep an effective date and
   previous versions of the notices for deployments already operated.

## Optional website analytics

Leave both analytics variables unset until the operator has reviewed
consent requirements in each region, retention, access and deletion. The
website has no analytics consent prompt. If prior consent is required,
keep collection off until the deployment can enforce that choice.
Review the Umami host, reverse proxy, logs, database and backups. An HTTP
request exposes the IP address and browser headers. Check the deployed
version's session grouping and location processing. Publish those details
and actual retention periods in both notices before enabling collection.

1. Create a website for `mimirpoker.com` in the operator's self-hosted Umami.
   Use a dedicated HTTPS origin. Allow cross-origin JSON POSTs and preflight
   from `https://mimirpoker.com` to `/api/send` without redirects or credentials.
   Keep dashboard access private.
2. Supply `VITE_UMAMI_ORIGIN=https://stats.example.org` (replace with the
   actual origin, no path) and `VITE_UMAMI_WEBSITE_ID` (the site's public UUID)
   in the production environment for `npm run build:landing` in `frontend/`.
   Both values are public. Never use an API token. Removing either and
   rebuilding disables collection. For an immediate stop block the endpoint
   too, since older pages can stay open.
3. Check the [client](../../frontend/landing/analytics.ts) against Umami's
   [HTTP API](https://docs.umami.is/docs/api/sending-stats) and
   [server processing](https://github.com/umami-software/umami/blob/master/src/app/api/send/route.ts) before upgrading.
   No tracker script, cookies, stored identifiers or automatic URL collection
   are needed. Only the top page sends requests. The desktop app, local builds
   served on localhost, previews, shared hand viewer and browsers signalling
   Do Not Track or Global Privacy Control send none.
4. Use [synthetic tests](../../frontend/tests/landing-analytics.test.ts) and a
   browser with intercepted requests to check both languages. Verify one
   pageview per document, a fixed path (`/`, `/ru` or `/demo.html`), page
   language and a referral category in `tag` (direct, internal, GitHub,
   Telegram, search or other). A missing referrer counts as direct.
   No request may include a Referer header, raw link, query, fragment,
   page title, hand, form field or visitor identifier.

| Event | How to verify it |
| --- | --- |
| `demo_open` | Open the standalone demo, select a live tour tab, enter full-screen mode or interact inside the live frame. Scrolling, lazy loading and phone screenshots must stay silent. |
| `demo_first_action` | Click inside the demo or use an activation key on a control. Selecting a tour tab outside the frame is separate. |
| `demo_stats`, `demo_spots`, `demo_replayer` | Visit each screen or open a full replay. Hover previews do not count. Each demo event counts at most once per top-level document, including frame reloads. |
| `click_github`, `click_telegram`, `click_download` | Click project links. Direct GitHub release links to recognised installer or archive names count as download clicks only. The source alpha has no installer links. A click provides no evidence of a completed download, installation or unique user. |

## Optional website feedback

The website form uses the existing feedback endpoint only when built with
`VITE_SITE_FEEDBACK=true`. It has no diagnostic fields. Verify that the reply
email is optional, does not create a subscription and never enters analytics.
Check the endpoint credentials separately and confirm that the live demo
still blocks submissions.

## Data flow checks

| Flow | Check against the deployment |
| --- | --- |
| Desktop and development browser | DuckDB holds imported hands and player data. Also account for backups, watched and archive folders, exports, clipboard, local logs, browser storage and the Electron profile. A second account on the same device may have access to these. No remote deletion workflow can erase a user's local copies. |
| Settings and cached results | The app trims queries when the serialized snapshot exceeds 2,097,152 UTF-16 code units and ignores snapshots older than 30 days on restore. This age limit does not promise physical deletion. Personal ranges use localStorage in the current profile, independently of the database. Check the effects of clearing storage before advising users to do so. |
| Viewer and previews | The browser reads the new hand fragment. Do not log it or forward it to analytics. Older query links can appear in access logs, caches, previews and forwarded URLs. Review redirects and access controls. The preview HTML and image currently request shared cache lifetimes of one and seven days. These are cache instructions, not log retention periods. Preview rendering uses local Inter font assets and a bundled WebAssembly rasterizer. |
| Feedback | A submitted message can identify its author even without email. The function validates the request, uses the forwarded IP for throttling and forwards a text message to the configured Telegram chat. The rate limiter uses a ten-minute counting window per function instance. It only prunes old inactive keys after the map grows past 1,000. There is no guaranteed ten-minute erasure. Inspect host-level logs separately. |
| GitHub | Manual update checks, issue links and CLA signatures have separate purposes. A link can carry details before an issue is submitted. Keep security reports, personal data and actual hand histories out of public issues. Check the default branch and the visibility of signatures, bot comments, Actions logs and old artifacts. |

## When someone requests access or reports exposure

Acknowledge through the private channel. Identify the affected service and
time period using the least information needed. Never ask for the full
database, a real hand URL, credentials or a public reproduction. Verify the
request proportionately. Check the destination chat, host logs and drains,
analytics records, issues and stored copies that the operator controls. Record the decision,
what was deleted, remaining lawful retention, the response and any follow-up
with providers. Restrict access to the case log itself.

If data was exposed, contain access first. Preserve necessary evidence
privately, assess actual exposure and consult counsel promptly about any
notification duties and deadlines. A new commit or deleted message does not
recall prior exports, forks, copied URLs or messages already forwarded.

## Implementation and provider references

- [Feedback function](../../frontend/api/feedback.ts), [validation and throttling](../../frontend/api/_feedback.ts), [diagnostic fields](../../frontend/src/lib/feedback/diagnostics.ts)
- [Link format](../../frontend/src/lib/hand-codec.ts), [preview HTML](../../frontend/api/og.ts), [image rendering](../../frontend/api/og-image.ts)
- [Query cache](../../frontend/src/lib/persist/query-persist.ts), [local data and backups](LOCAL-DATA.md)
- [Vercel runtime logs](https://vercel.com/docs/logs/runtime), [log drains](https://vercel.com/docs/drains/reference/logs), [Telegram privacy](https://telegram.org/privacy), [GitHub privacy](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)
