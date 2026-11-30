# Fixture: `aura-glass-registry@5.0.2` (published data)

Copied from the published npm tarball (`npm pack aura-glass-registry@5.0.2`) so the
CLI is tested against the data shape users actually receive.

- `r/auraglass.json`, `r/kanban.json`, `r/app-frame.json`: byte-identical copies of
  the published `r/<name>.json` (the base item, one `registry:item`, one
  `registry:block`). The other 42 published items are not vendored.
- `index.json`: the published root index, with `items` cut down to the three names
  above. In the package it sits one level above `r/` and lists 45 item names.

What these files exercise: `meta.auraglass.certified` is the certifying commit sha
(a string), or absent on the base item; the base item's `css` is a string.
