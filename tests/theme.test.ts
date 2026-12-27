import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({ selectors: selectors.split(',').map((s) => s.trim()), body }));

describe('light and dark', () => {
  it('have their colours declared wherever a scheme is set: the build works them out there, and only there', () => {
    // Without this, the menu of the reader (always dark) was written in black on dark grey when the device was in light mode.
    const colours = rules.find(({ body }) => /--text:/.test(body))!;
    const set = rules.filter(({ body }) => /(^|[\s;])color-scheme:/.test(body)).flatMap(({ selectors }) => selectors.map((s) => s.replace(/\[.*?\]/g, '')));
    expect(set).toContain('.reader');
    for (const selector of set) expect(colours.selectors, selector).toContain(selector);
    // And all of them in that one place.
    for (const { selectors, body } of rules) if (/^\s*--[\w-]+:[^;]*light-dark\(/m.test(body)) expect(selectors).toEqual(colours.selectors);
  });
});
