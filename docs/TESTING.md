# Testing

Install dependencies with `npm ci`, then run:

```sh
npm run check
npx playwright install chromium
npm run test:e2e
```

Playwright starts the production preview on localhost. To use another port, set `PLAYWRIGHT_PORT`, for example `4181` when the editor development server occupies `4180`. CI starts a fresh server and does not reuse a running instance.

## Automated coverage

Unit tests exercise exact game fixtures, every representable share-code field value, 3,000 deterministic setting combinations, 9,000 config imports with different separators, malformed payloads, validation, aliases, library backups, and dynamic spread.

Motion tests run half an animation cycle on a fake 240 Hz clock and count draws, so a repeated picture that is drawn again fails regardless of machine speed.

A full-library test runs animation frames by hand: the first frame may draw only the rows in view, rows scrolled to must not stay blank, and every row must end up with the same picture.

Browser tests run at desktop and mobile viewport sizes. They cover all ten styles, visible fields, RGBA colors, negative gap input and slider synchronization, clipboard operations and fallback, named config downloads and file re-imports, full links, presets, undo, reset, themes, observer controls, map switching, zoom, and library actions.

Canvas tests compare dot and outer-shape centers at 1×, 2×, 4×, and 8× with thicknesses 1 and 3. They protect the odd-thickness centering fix. UI tests assert that the sniper preview option is absent, and that the collapsed "Other CS2 settings" section edits the spectating, sniper rifle and grenade settings that links and configs carry.

Pixel symmetry tests reject blank canvases and compare reflected RGBA pixels at several thicknesses, positive and negative gaps, fractional display scaling, and 1×/4× zoom. Display tests verify physical-pixel sizes across DPR, fullscreen centering, and normal keyboard edits to the display-height override, including empty and invalid input. Intro tests cover repeated refreshes, original playback speed, the overlapping reveal, layout stability, and failed or stalled video playback.

## Live game checks

On October 3, 2026, Computer Use imported a website-generated code for each of the ten styles into CS2, then copied it back through the game's menu. All ten strings matched exactly. Probes included thickness 3, half outline, scope scale 1.37, and negative gap -4. The original game crosshair was restored and verified afterward.

These checks establish menu import/export compatibility. Downloaded configs were compared with all 42 generated commands and imported back into the website; they were not executed in CS2. The tests do not establish identical gameplay rendering or physical mobile-device behavior. Chromium is the default automated browser target. The Steam/header, auth-navigation and UI redesign checks also run in Firefox and WebKit.

Game screenshots and local test artifacts are retained in the development workspace. They are excluded from this public replacement to avoid publishing unrelated game account details.

## Cross-browser UI checks

Install the additional engines with `npx playwright install firefox webkit`. Set `PLAYWRIGHT_BROWSER` to `firefox` or `webkit`, and use an unused `PLAYWRIGHT_PORT`, then run:

```sh
npx playwright test e2e/steam-account.spec.ts e2e/auth-navigation.spec.ts e2e/ui-redesign.spec.ts
```

The default project names remain `desktop` and `mobile` in every engine so viewport-specific checks select the correct project. Touch-target assertions allow 0.01 CSS pixels for fractional bounding-box rounding. Simulated provider handoff uses a document redirect supported in every engine; actual HTTP 302 behavior is covered by the server tests.

The browser suite defaults to one worker because native clipboard state is shared between browser contexts. `npx playwright test --workers=1` makes that choice explicit. Separate browser suites should not share the same output directory. A real Steam login and hosted HTTPS session-cookie checks remain manual release checks; simulated sessions do not establish those results.
