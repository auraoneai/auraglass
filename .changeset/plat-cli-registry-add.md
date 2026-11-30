---
'aura-glass-cli': patch
---

Make `aura-glass-cli add`, `list`, `info`, `diff` and `update` work against the registry data that is already published: with no flag or environment variable set, every one of them failed with exit code 4.

Not yet released: first ships in the patch release after `aura-glass-cli@0.1.1`. The published `aura-glass-registry@5.0.2` data works with it as it is; no registry republish is needed.

- **Published items validate.** `meta.auraglass.certified` is accepted as the certifying commit sha (what the registry build writes), `null`, or a boolean; it used to require a boolean, which rejected 44 of the 45 published items. The base item's `css`, a CSS string, no longer fails the vendored shadcn schema check, which types `css` as an object; no command reads `css`. Everything else is validated as before.
- **`list` reads both index shapes.** An index of item objects beside the items (`<registry>/index.json`), and the published index of item names one level up (`<registry>/../index.json`), where each name is resolved to its item file. A listed item that cannot be fetched or fails validation is an error, not a silently shorter list.
- **Default registry falls back to npm.** Precedence is unchanged: `--registry`, then `AURAGLASS_REGISTRY`, then `<docs base>/r`. The built-in docs host is a GitLab Pages site that answers 403. When that host is the one in use and it answers 401, 403 or 404, the CLI reads the public npm copy of the same data, `aura-glass-registry` (files under `r/`) from `cdn.jsdelivr.net`, at the version of `aura-glass` installed in the project when that registry version is published and at npm `latest` otherwise. It prints one line on stderr naming the URL that refused and the copy in use. A registry chosen with `--registry`, `AURAGLASS_REGISTRY` or `AURAGLASS_DOCS_BASE_URL` never falls back: its error is reported as before.
- **Registry build.** `scripts/registry/build.mjs` also writes `index.json` beside the published items (`apps/docs/public/r/`, its versioned copy, and `packages/registry/r/`) as `{name, type, title, description}` objects, so later `aura-glass-registry` releases carry the index the CLI reads directly. The names-only `index.json` at the package root is unchanged, and so is the meaning of `certified`. An item named `index` is now refused.
