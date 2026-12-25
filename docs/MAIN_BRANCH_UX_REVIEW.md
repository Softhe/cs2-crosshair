# Crosshair Studio rendering and UX review

Reviewed upstream `main` at `42204df` on December 4, 2026. The four fixes below are in the review worktree. The pixel measurements come from the production browser build.

## Findings and fixes

| Priority | What a visitor experienced on main | Change and acceptance check |
| --- | --- | --- |
| High | The 4× inset could make a crosshair look thinner when the map shrank it below native size. At a 2160p target and 1080p reference, a one-unit dot should occupy eight pixels across in the inset. It occupied four in the phone fixture. | The map still fits the whole shape. The inset now rasterizes just its visible center at native resolution when the map needs a smaller raster. The eight-pixel check passes on desktop and mobile. |
| High | A scope dot at the supported minimum scale of 0.1 could vanish. At the default target, the sampling grid missed the entire disc. Its placement also depended on hip-fire thickness. | The scope diameter determines its own pixel alignment. For a disc contained in one pixel, the renderer uses its area as coverage. At radius 0.15, the test measures one pixel with alpha 18 out of 255 at both hip-fire thicknesses. The map caption also names the selected preview mode. |
| Medium | Fullscreen showed the requested zoom even when the map had reduced it. The explanation stayed outside the fullscreen element. | The fit or clipping notice now appears inside fullscreen. A regression test selects 8× for a long crosshair and checks that the effective-size notice is in the viewport. |
| Medium | Selecting a Library thumbnail on a phone updated the details below the list while focus stayed on the thumbnail. A long collection could hide the outcome of the tap. | Library and Pros now share the same single-column behavior. A deliberate selection scrolls to the detail heading and focuses it after the selection renders. Scrolling respects reduced motion. |

## Rendering coverage

The editor converts settings to shape geometry, rasterizes coverage and composites the foreground and outline before presenting the result at the requested zoom and display stretch. The regression tests check both the raster and its presentation. A mathematically symmetric cross can still look wrong when a magnified view starts from a downsized raster.

- **Static Cross.** Five saved game captures exercise occupancy and centering across several thicknesses, gaps and reference heights. For two opaque colors with driver sharpening disabled, the stored capture comparison produced maximum per-channel differences of zero and one. These cases are the strongest basis for the site's accuracy wording. [Calibration evidence](RENDERING_CALIBRATION.md)
- **Other styles and scopes.** The suite checks visible geometry, mirrored pixels, negative gaps, alpha, outlines and zoom at multiple device pixel ratios. Those checks establish browser rendering behavior. Game captures for small scope dots, curved shapes and translucent outlines would provide the next independent accuracy measurements.
- **Animation.** Moving previews share a frame timestamp with the inset. Static previews settle, and reduced motion displays a still frame. The simulated spread and recoil illustrate settings. Weapon-specific timing has no game-derived reference in this review.
- **Large settings.** Below 1×, rasterizing the main view at its fitted size keeps thin arms visible. The new native inset needs only enough pixels to fill its own viewport at 4×, even for an extreme imported resolution.

## Site workflows

| Workflow | Review result |
| --- | --- |
| Edit and undo | Numeric inputs, sliders, style-specific controls and grouped undo let visitors make and reverse a precise edit. Preview zoom and game-resolution matching operate independently of exported settings. |
| Import and export | The transfer panel identifies pasted formats and distinguishes an unapplied draft from the active crosshair. The export controls explain which settings survive a game share code and which require a full link or config file. Desktop and mobile tests exercise paste, file import, clipboard fallback and downloads. |
| Save and sync | The save form distinguishes updating a favorite from creating a copy. The local HTTP and SQLite integration exercised two sessions sharing an account, isolation from a second account and recovery of queued offline changes. Its Steam verifier is simulated. |
| Browse collections | Pros loads on demand and initially displays 40 rows, limiting the initial canvas count. The mobile Library now brings a selected preview and its actions within reach in the same way. |
| Keyboard and motion | The mobile transfer sheet traps keyboard focus and returns it to its opener. The intro skips shared crosshair links and reduced-motion visits. The new Library behavior moves focus only after a visitor explicitly selects a preview. |

## Next priorities

1. **Explain an empty crosshair in the editor.** Implemented. When a settled, visible main frame has no drawn pixels, the map shows a status under it (inside fullscreen too). Zero opacity without a visible outline names Opacity directly; other empty geometry points to Opacity, Length and Center Dot. A hidden or zero-size canvas never reports empty.
2. **Make the motion control reflect the current mode.** Implemented. Scope mode omits the button. For a static style, or a dynamic style with Spread Limit 0, the button stays available (motion is a preview preference that follows later style changes) and carries a description explaining how to see motion.
3. **Measure map delivery on phones.** The same Dust II background file is 463,676 bytes on desktop and mobile. Ancient is 874,504 bytes. The entire Pros JavaScript chunk is about 35 kB gzipped and already loads on demand. Measure time to the first visible map on a throttled phone connection before choosing smaller image variants. Preserve the edge contrast around the crosshair when comparing encodes.

## Verification scope

The checks use an upstream snapshot and a local production build. Physical phones, a live CS2 client, a hosted database and live Steam sign-in were outside this run. Chromium desktop and mobile projects use different viewport sizes. The rendering suite also creates contexts with explicit device scale factors. Firefox also ran the new rendering regressions at both viewport sizes. WebKit could not launch on this host because its binary requires unavailable system libraries, including GTK 4 and OpenSSL 3.

- All 134 unit and server tests passed. TypeScript, the production build and the server/API format check passed.
- The broad Chromium run passed 383 tests with 13 skips. A separate run against the final implementation passed all eight focused Chromium checks, including the added fullscreen regression. Three fixtures reproduced the original defects against untouched main on a phone viewport, and the fullscreen fixture reproduced its defect on desktop.
- Firefox passed six new rendering checks plus 44 existing calibration, account, navigation and layout checks. Four existing cases were skipped.
- CodeRabbit raised one major question about whether the fitted inset was wired into the final caller. Its cited caller was from the upstream snapshot. The worktree passes the native dimensions into the renderer, and Chromium and Firefox both measured the expected eight pixels.
