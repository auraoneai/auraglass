/** @jest-environment node */
import { beforeAll, describe, expect, test } from '@jest/globals';
// The default (light) scheme has its own attribute block in dist/tokens.css
// (and therefore in dist/styles.css). The colours are native light-dark(), which
// resolves against the element's used color-scheme: with only the dark pin
// emitted, a [data-ag-scheme="light"] scope inside a dark document, or on the
// root under a dark OS, kept the inherited dark scheme and stayed dark.
// The emitter is run into a temp dir, so this does not depend on a prior build.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postcss, { type AtRule, type Container, type Root, type Rule } from 'postcss';

const LIGHT = '[data-ag-scheme="light"]';
const DARK = '[data-ag-scheme="dark"]';

let root: Root;
let tokensLayer: AtRule;

beforeAll(async () => {
  const out = mkdtempSync(join(tmpdir(), 'ag-scheme-pin-'));
  const { runBuild } = await import('../../scripts/tokens/build.mjs');
  await runBuild({ outRoot: out, quiet: true });
  root = postcss.parse(readFileSync(join(out, 'dist/tokens.css'), 'utf8'));
  const layers = root.nodes.filter(
    (n): n is AtRule => n.type === 'atrule' && n.name === 'layer' && n.params === 'ag.tokens' && !!n.nodes,
  );
  expect(layers).toHaveLength(1);
  tokensLayer = layers[0]!;
}, 120000);

/** Direct child rules of `container` with exactly this selector. */
const rules = (container: Container, selector: string): Rule[] =>
  (container.nodes ?? []).filter((n): n is Rule => n.type === 'rule' && n.selector === selector);
const decls = (rule: Rule) => {
  const out = new Map<string, string>();
  rule.walkDecls((d) => void out.set(d.prop, d.value.replace(/\s+/g, ' ')));
  return out;
};
const supportsBlock = (params: string): AtRule => {
  const found = (tokensLayer.nodes ?? []).filter(
    (n): n is AtRule => n.type === 'atrule' && n.name === 'supports' && n.params.replace(/\s+/g, ' ') === params,
  );
  expect(found).toHaveLength(1);
  return found[0]!;
};

describe('light scheme pin', () => {
  test('[data-ag-scheme="light"] sets color-scheme: light directly in @layer ag.tokens', () => {
    const light = rules(tokensLayer, LIGHT);
    expect(light).toHaveLength(1);
    expect(decls(light[0]!).get('color-scheme')).toBe('light');
  });

  test('the pin is symmetric with the dark pin: same layer, same attribute-only selector', () => {
    const dark = rules(tokensLayer, DARK);
    expect(dark).toHaveLength(1);
    expect(decls(dark[0]!).get('color-scheme')).toBe('dark');
    // any element carrying the attribute, not only the root
    const pinned: string[] = [];
    tokensLayer.walkDecls('color-scheme', (d) => {
      if (d.value === 'light') pinned.push((d.parent as Rule).selector);
    });
    expect(pinned).toEqual([LIGHT]);
  });

  test('the light block resets every var the dark block re-declares to its :root value', () => {
    const base = decls(rules(tokensLayer, ':root')[0]!);
    const light = decls(rules(tokensLayer, LIGHT)[0]!);
    const dark = decls(rules(tokensLayer, DARK)[0]!);
    const vars = [...dark.keys()].filter((p) => p.startsWith('--'));
    expect(vars.length).toBeGreaterThan(0);
    expect([...light.keys()].filter((p) => p.startsWith('--')).sort()).toEqual([...vars].sort());
    for (const v of vars) {
      expect({ v, value: light.get(v) }).toEqual({ v, value: base.get(v) });
      expect({ v, differs: light.get(v) !== dark.get(v) }).toEqual({ v, differs: true });
    }
  });

  test('no-light-dark() fallback: a light scope re-declares the :root light values, ahead of the preset sides', () => {
    const at = supportsBlock('not (color: light-dark(#000, #fff))');
    const light = rules(at, LIGHT);
    expect(light).toHaveLength(1);
    const base = decls(rules(at, ':root')[0]!);
    expect(base.size).toBeGreaterThan(0);
    expect([...decls(light[0]!)]).toEqual([...base]);
    // the dark scope overrides the same set of vars
    const dark = decls(rules(at, DARK)[0]!);
    dark.delete('color-scheme');
    expect([...dark.keys()].sort()).toEqual([...base.keys()].sort());
    // a same-element [data-ag-theme] block (equal specificity) must still win the tie
    const order = (at.nodes ?? []).filter((n): n is Rule => n.type === 'rule').map((r) => r.selector);
    const firstPreset = order.findIndex((s) => s.startsWith('[data-ag-theme='));
    expect(order.indexOf(LIGHT)).toBeGreaterThan(-1);
    if (firstPreset !== -1) expect(order.indexOf(LIGHT)).toBeLessThan(firstPreset);
  });

  test('no-oklch() fallback: the light scope mirrors every var of the dark scope in sRGB', () => {
    const at = supportsBlock('not (color: oklch(0 0 0))');
    const light = rules(at, LIGHT);
    expect(light).toHaveLength(1);
    const lightDecls = decls(light[0]!);
    const dark = decls(rules(at, DARK)[0]!);
    expect([...lightDecls.keys()].sort()).toEqual([...dark.keys()].sort());
    const base = decls(rules(at, ':root')[0]!);
    for (const [prop, value] of lightDecls) {
      expect({ prop, value }).toEqual({ prop, value: base.get(prop) });
      expect(value).not.toMatch(/oklch\(|light-dark\(/);
    }
  });
});
