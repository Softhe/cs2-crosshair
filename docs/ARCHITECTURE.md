# Architecture

The site is a static React and TypeScript application built with Vite. The editor runs entirely in the browser. An optional same-origin API (`server/`, deployed as Vercel Functions under `api/`) provides Steam sign-in and private library sync; see [library sync](LIBRARY_SYNC.md).

### Frontend (`src/`)

| File | Responsibility |
| --- | --- |
| `main.tsx` | App shell: wires state hooks to the header, editor, library, dialogs and file inputs; exports; view in the URL |
| `startup.ts` | Initial settings from a link or the saved draft, file downloads, error messages |
| `useToast.ts` | The single notification toast and its auto-dismiss timing |
| `usePreviewState.ts` | Preview controls (map, zoom, motion, game-view matching) and fullscreen |
| `useFavorites.ts` | Saving, updating and loading library entries; save-panel sync wording |
| `useImport.ts` | Share-code, link, legacy-command, config and backup imports |
| `import-detect.ts` | Recognizes what pasted or dropped text is and pulls a code or link out of surrounding text |
| `useUndo.ts` | Grouped undo history for crosshair edits |
| `components/` | Header, toast, save panel, import bar, map preview, settings list, dialogs, export card, game-view options |
| `LibraryView.tsx`, `SteamAccount.tsx`, `LegacyConverter.tsx` | Library view, Steam account menu, legacy converter panel |
| `ProsTab.tsx` | Loads the Pros view, which is a separate chunk: fetched after the map image, the intro and an idle moment, or when the pointer or focus reaches the tab. Data saver and 2G skip the idle fetch. A failed fetch is silent until the tab is opened, which tries again |
| `ProsView.tsx`, `pro-crosshairs.ts`, `pro-crosshairs.json` | Pro crosshairs tab (`?view=pros`, loaded by `ProsTab.tsx`): search, role filter, paging, and the player list as CS2 share codes. Refresh the data with `npx tsx scripts/update-pro-crosshairs.ts`, which converts the source's old CSGO codes with the studio importer and keeps the originals in `scripts/pro-crosshair-sources.json` (checked by the tests, never shipped to the browser). A monthly workflow (`.github/workflows/pro-crosshairs.yml`) does this on a branch and opens an issue with a link to review it |
| `model.ts` | Settings, validation, style visibility, presets, config commands, and aliases |
| `codec.ts` | Current and legacy share-code decoding, encoding, and config parsing |
| `converter.ts`, `vendor/sicc/` | Legacy CS:GO conversion using vendored MIT code |
| `config-export.ts` | Downloadable `.cfg` files with alias shortcuts |
| `map-image.ts` | Picks the map file for the preview and the Library and Pros panels: the 1440 px copy (`public/maps/1440/`) when it has enough pixels, otherwise the full 2560 px file. The smaller copy stays underneath while the full file downloads, and a missing or broken copy falls back to the full file |
| `map-placeholders.json` | Tiny blurred copies of the preview maps, shown under each map while it downloads. Generated from `public/maps/` by `node scripts/optimize-maps.mjs`, like the 1440 px copies; run it after adding or replacing a map |
| `Preview.tsx` | Canvas lifecycle, animated scheduling, and cached geometry/scale guards. Motion checks every display frame but draws only when the whole-unit geometry, the props or the canvas size changed |
| `preview-geometry.ts` | Crosshair geometry, visual-settings extraction, and motion eligibility |
| `preview-renderer.ts` | Analytic coverage rasterizer (pixel-snapped rects and outlines, supersampled curves), compositing, and fit scaling |
| `preview-motion.ts` | Synthetic dynamic spread and its animation cap |
| `display.ts` | Preview magnification mapping and the monitor-size estimate |
| `storage.ts` | Local preferences and validated library entries |
| `library-backup.ts` | Library backup export and validated merge on restore |
| `library-sync.ts` | Steam library sync: offline queue, revisions, three-way merge, retries, one syncing tab at a time |
| `preferences.ts`, `preference-sync.ts` | Account-synced preview preferences (validated on both client and server) |
| `clipboard.ts` | Clipboard writes, readback when already permitted, and copy fallback |
| `ids.ts` | Random entry ids |
| `tokens.css` | Design tokens: palette, six type sizes, radii, and the page frame (gutter and content width) |
| `style.css`, `layout.css`, `steam-account.css` | Base and component styles, editor and library layout, account controls. Colors, type sizes and radii come from the tokens |

### Server (`server/`, `api/`)

| File | Responsibility |
| --- | --- |
| `server/app.ts` | Request handler: Steam OpenID sign-in, sessions, CSRF, rate limits, library and preference API, local static files |
| `server/security-headers.ts` | CSP and other response headers (mirrored in `vercel.json`) |
| `server/store.ts` | Storage interface |
| `server/neon-store.ts`, `server/sqlite-store.ts` | Postgres (Vercel) and SQLite (local) storage |
| `server/index.ts` | Local Node server entry point |
| `api/` | Vercel Function entry points that reuse `server/app.ts` |

Settings use convar names as keys. The model validates imported values before the editor loads them. The current share-code protocol carries 24 fields. Configs and full website links preserve 42 settings, including the spectating, sniper rifle and grenade preferences. The editor shows those in a collapsed "Other CS2 settings" section (`OtherSettings` in `src/components/SettingsList.tsx`); the preview does not draw them.

Current codes are checksummed 32-byte payloads encoded with a `CS` prefix. Unknown versions and reserved bits are rejected. See [the protocol](PROTOCOL.md) for the byte layout and game probes.

The canvas draws around one center point at the crosshair's own resolution (one unit is one game pixel) and scales the geometry for preview zoom. Odd thicknesses use the exact half-thickness so dots and outer shapes remain concentric. Dynamic motion is synthetic and does not affect exported settings.

Browser storage uses keys beginning with `delli.v3.`. Backups are validated JSON. The app does not evaluate imports, feedback, names, or aliases as scripts. Aliases and filenames have restricted character sets.

On Vercel, every path outside `/api` is rewritten to `index.html`, so legacy `/CS...` path links load with HTTP 200. The build also copies `index.html` to `404.html`; only a GitHub Pages rollback uses it. New links use query parameters at `/`.
