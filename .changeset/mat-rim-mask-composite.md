---
'aura-glass': patch
---

Keep the surface rim a 1px ring in apps whose CSS compiler is Lightning CSS (Next.js 16 Turbopack, Vite 8): the rim's mask compositing operator now survives that compiler.

Not yet released: first ships in the patch release after `aura-glass@5.0.2`.

- `:where([data-ag-surface])::after` shipped `mask: …; mask-composite: exclude; -webkit-mask: …; -webkit-mask-composite: xor`. Lightning CSS moves the composite longhands in front of the `mask` shorthands and drops the standard one, so the shorthand reset the composite to `add` and the rim gradient painted over the whole surface. Measured in Chrome 158 on the 5.0.2 rule after Lightning CSS 1.32: computed `mask-composite: add, add`, and on a 120 px test surface with a 6 px rim the gradient covered all 14,400 px instead of the 2,736 px ring, with old targets (Chrome 111, Safari 16.4, Firefox 111), modern targets (Chrome 123, Safari 17.5, Firefox 120) and no targets.
- The rule now declares the `-webkit-` pair first, then `mask: <image> content-box exclude, <image> exclude; mask-composite: exclude`. With the operator inside the standard shorthand, the compiler emits `mask-composite: exclude` after the mask longhands for every target set above.
- A browser that receives the uncompiled stylesheet renders the same pixels as 5.0.2 (screenshot-identical in Chrome 158); an engine without unprefixed masks keeps reading `-webkit-mask` and `-webkit-mask-composite: xor`.
- Sites that worked around this by re-declaring the two composites in their own CSS can remove that rule.
