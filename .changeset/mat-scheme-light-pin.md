---
'aura-glass': patch
---

Pin `color-scheme: light` on `[data-ag-scheme="light"]` in `tokens.css` / `styles.css`, so a light scope inside a dark document (or a light root under a dark OS) resolves the light side of every `light-dark()` colour instead of staying dark.

Not yet released: first ships in the patch release after `aura-glass@5.0.2`.

- The token build (`scripts/tokens/formats/css-layered.mjs`) emitted the scheme pin only for the non-default value, so `dist/tokens.css` carried `color-scheme: dark` for `[data-ag-scheme="dark"]` and for `:root:not([data-ag-scheme])` under a dark OS, but nothing for `light`. The rule existed only in `aura-glass/compat/globals.css`.
- The new `[data-ag-scheme="light"]` block sits in `@layer ag.tokens` next to the dark block and matches any element carrying the attribute, including a nested `<AuraGlassProvider scheme="light">`. It also resets the scheme-moded shadows to their light values, which a nested light scope otherwise inherited from the dark ancestor.
- Both fallbacks mirror it: under `@supports not (color: light-dark(#000, #fff))` and `@supports not (color: oklch(0 0 0))` a light scope re-declares the light colour values. In those two fallbacks a light scope nested inside a dark `[data-ag-theme]` preset scope takes the default theme's light values for the four colours a preset overrides.
- Unchanged limit: when a consumer's CSS compiler lowers `light-dark()` (Lightning CSS with targets below Chrome 123 / Safari 17.5 / Firefox 120), the lowered values are computed on the root, so a nested scope whose scheme differs from the root's still follows the root. The root scheme itself now resolves correctly with those targets.
- No selector, variable or attribute is removed or renamed. `dist/tokens.css` grows by 87 bytes gzip (7,469 to 7,556; budget 8,192).
