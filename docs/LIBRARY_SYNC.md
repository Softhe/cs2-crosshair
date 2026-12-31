# Private library and Steam sign-in

This contract covers the editor, the personal Library view, and optional synchronization. Steam sign-in identifies the owner of a private library. It does not publish crosshairs or provide storage for this website.

## Editor and library behavior

- The always-visible code field shows the current encoded crosshair while no import draft is pending. Pasting a valid current CS code applies it immediately. Invalid input leaves the applied settings unchanged and displays a useful error. Pasted or chosen configs, links and old settings also apply immediately, and the notice says what was imported, adjusted or skipped. Text typed into the box waits for Import.
- Library is a primary page in the studio. It contains saved favorites and a separate recent-history section. Selecting an entry shows a read-only preview. Copying its code does not load it into the editor. Loading is an explicit action.
- A favorite has a stable ID, a name or player nickname, and validated settings. Favorites remain until the user removes them. History eviction must never remove favorites.
- Saving creates a favorite. After loading a favorite and editing it, Update changes that favorite and Save as new creates a separate entry. Editing the draft alone never changes the saved entry. The original must survive Save as new.
- Guest favorites stay available without an account. Draft settings, recent history, appearance, display estimates, aliases, and feedback remain local to the browser. The **Match my in-game size** preview preference also syncs when signed in (see below).

## Synchronization boundaries

Private favorites and one preview preference synchronize. The server stores each favorite's ID, name, and settings plus the metadata required to detect concurrent changes and deletions. It also stores the **Match my in-game size** preference: on/off, the CS2 resolution, and whether it is stretched. It does not receive drafts, history, aliases, monitor estimates, other display preferences, or feedback.

`GET /api/preferences` returns `{preferences, revision}` (`null` before the first save). `PUT /api/preferences` requires both fields and returns HTTP 409 with the current snapshot on a stale revision. The existing updated column is a monotonic revision token. Writes run with the same session, Origin and CSRF checks as library writes. The server rejects malformed values instead of repairing them. Rate limits are 60/min per IP and 240/hour per owner. The account copy is applied when the page loads or regains focus. Later local changes are written back after an 800 ms pause, and the browser keeps a local copy when sync is unavailable. Pending edits survive reloads, retry after reconnect and respect server backoff. Conflicting edits require choosing the local or account value. Clients predating the revision field must reload after deployment.

Signing in must not silently upload a guest library. Offer an explicit choice to merge local favorites into the account library. Retain the guest data until that merge has succeeded. Keep account caches separate so signing out or switching accounts does not disclose the previous user's library.

A failed save remains pending locally and the UI must distinguish that state from a completed server save. Retrying sends the pending changes again. Concurrent writes use a server revision. An HTTP 409 is a conflict to reconcile, not permission to overwrite another device's changes. The local queue retains the last server snapshot and pending entries. Comparing that baseline with local and remote records identifies additions, edits, and deletions. Concurrent edits preserve both versions when they cannot be combined safely, and Library names the favorites kept twice. If the server already holds the list this device last sent, that save arrived although its reply was lost, so later edits are not treated as a conflict.

## Several tabs

The tabs of one browser share the stored queue, and one tab at a time sends it. A tab with something to send first takes a [Web Lock](https://developer.mozilla.org/docs/Web/API/Web_Locks_API) named after the account. Reading the library, as when a tab opens or gets focus, needs no lock.

- The other tabs wait for the lock. When the stored result has a newer revision and nothing left to send, they show it as synced without a request. A queue with nothing to send but the same revision does not count: it can be an edit that was undone while the server may already hold it.
- The browser releases the lock of a tab that closes or crashes, and the next waiting tab sends the queue. A tab that keeps the lock for 15 seconds, for example because it is frozen, loses it to the next one. After a failed save the lock is released, every waiting tab tries in turn, and each keeps its own retry.
- A tab that had to wait checks the session again, because another tab may have switched accounts.
- An edit made in another tab during a save is merged when the save is answered, like an edit made in the same tab.
- The local queue records a counter per favorite ID. A change, deletion or undo advances that favorite's counter. Tabs reconcile these counters when reading storage, editing and processing server replies. Simultaneous changes to different favorites survive even if both tabs started with the same server revision. For simultaneous changes to the same favorite with equal counters, the stored value wins at the same revision and the newer server snapshot wins across revisions.
- An acknowledgement leaves unchanged counters alone. A different value accepted from another device advances its counter. Counters stay in browser storage, including IDs for deleted favorites, and are never sent to the server. Older queues without counters remain readable. Recovery requires a tab that still has the unseen edit, and the 50-favorite limit still applies.
- The lock only saves requests. The server's revision check protects the data, so without Web Locks every tab syncs by itself.

## Unreadable stored data

- A guest library that is partly or wholly unreadable is copied exactly as stored to `delli.v3.library-unreadable` (then `-2` and so on) before its readable part replaces it. Without room for that copy, nothing is replaced: the readable entries are shown, saving is paused, and Library offers the original as a download before continuing.
- An unreadable queue of an account's unsynced favorites is never repaired silently, because a favorite left out would sync as a deletion. Sync pauses and Library offers the original, then either the readable additions and edits or the Steam library alone. Both can only add to the account library. Removals that had not synced are not repeated.
- Copies stay until the user downloads and deletes them in Library.

## Authentication and server contract

Valve documents Steam browser sign-in as [OpenID 2.0](https://partner.steamgames.com/doc/features/auth#website). The site redirects the browser to Steam Community, verifies the returned assertion, and receives a SteamID. The [Steam OpenID provider documentation](https://steamcommunity.com/dev) specifies the provider and claimed-identity format. Basic OpenID authentication does not require a Steam Web API key.

The backend verifies the provider, assertion, return URL, and nonce before creating a session. Library authorization derives the owner from that session, never a SteamID sent by the frontend. Sessions use secure HttpOnly cookies in production, and mutations require CSRF protection. Database queries must constrain every favorite read and write to the authenticated owner.

Nickname and avatar enrichment is separate. Valve's [GetPlayerSummaries](https://partner.steamgames.com/doc/webapi/ISteamUser#GetPlayerSummaries) requires a Web API key. [Standard user keys](https://partner.steamgames.com/doc/webapi_overview/auth) are distinct from publisher keys. Optional enrichment uses the site's server-side key; visitors never need to provide one. Do not put API keys or session secrets in a Vite bundle.

The application API consists of session inspection with a CSRF token, Steam sign-in, POST logout, and private-library GET/PUT operations. A library PUT supplies the last observed revision and validated entries. The backend returns the new revision, rejects unauthenticated or foreign-owner access, and returns HTTP 409 for stale revisions.

Rate limits are fixed-window counters in the shared database (`rate_limits` table, hashed bucket ids), so all instances enforce them together: `GET /api/auth/steam` allows 60/min per IP and `PUT /api/library` allows 60/min per IP plus 120/hour per owner; exceeding either returns HTTP 429 (`Too many sign-in/sync attempts. Try again later.`). Sync 429 responses carry `Retry-After` with the seconds until the window reopens; the client keeps changes queued, explains the pause, and retries automatically after that delay. Focus, reconnect and new edits during the pause do not send early. If the counter store fails, requests are allowed rather than locked out. Any other storage failure answers HTTP 503 with `Retry-After`; malformed requests answer 400, and an unexpected server error is logged and answers 500. A session check that fails this way at page load is retried on the same schedule. On a 5xx answer or a network failure the client keeps the queued changes and retries by itself, after 5 seconds and then doubling up to 5 minutes (never sooner than `Retry-After`), until a sync succeeds. The client IP comes from `X-Forwarded-For` only on Vercel or when `TRUST_PROXY=1` is set behind a reverse proxy that overwrites that header; otherwise the socket address is used. Read-only `GET /api/library` skips the Origin/CSRF check and is not rate-limited.

## Running and deployment

Production runs on Vercel, which serves the static build and runs the API as functions (see [Vercel deployment](VERCEL_DEPLOYMENT.md)). A static-only host such as GitHub Pages cannot run the authentication callbacks or database API, so account synchronization always needs a backend. Local development uses the Vite frontend on port 4180 and the Node/SQLite backend on port 4181, with frontend requests proxied to the backend.

For local development, start the backend in a PowerShell terminal:

```powershell
$env:PUBLIC_ORIGIN = 'http://127.0.0.1:4180'
npm run api
```

Run `npm run dev` in a second terminal and open `http://127.0.0.1:4180`. Keep the browser host spelling consistent with PUBLIC_ORIGIN. For a single-server local preview, run `npm run build`, set PUBLIC_ORIGIN to `http://127.0.0.1:4181`, and run `npm start`. That server serves both the built frontend and the API.

Run `npm run check` for unit/server checks and the production build. Run `npm run test:e2e` for browser verification, including the explicitly mocked account API tests.

Production serves the frontend and API behind one HTTPS origin on Vercel, with a Neon Postgres database and a Steam callback URL matching that origin; the server refuses to start in production without `DATABASE_URL`. The backend stores hashed random session tokens in that database. Protect the database and its backups because they contain account libraries and session records, and test restoration before relying on a backup. SQLite (`data/library.sqlite`) is for local development and self-hosting behind your own reverse proxy only; a self-hosted deployment must keep that file on persistent storage and back it up. Static-only deployments must retain guest editing and storage while clearly reporting that account synchronization is unavailable.

No account creation, credential provisioning, DNS changes, or production deployment is part of the browser verification tests.

## Verification scope

`e2e/library-sync.spec.ts` verifies frontend behavior with explicit API route mocks. It covers immediate current-code import, invalid-input preservation, Library navigation, copy and read-only selection, update versus Save as new, guest merge consent, and pending-save retry. `e2e/tab-sync.spec.ts` opens several tabs against a mock that checks revisions. It counts the requests per edit and covers browsers without Web Locks, a tab that closes or gets stuck while saving, a shared 429 wait, overlapping edits and account switching. Mocked sessions and responses do not prove a real Steam login, production cookie behavior, database durability, or cross-device service availability. Those require separate backend and deployed-environment checks.
