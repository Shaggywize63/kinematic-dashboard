import { test, expect } from '@playwright/test';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * ONE modal backdrop, app-wide.
 *
 * Every dialog used to set its own scrim inline, and the app ended up with 27 different values
 * between `rgba(0,0,0,0.10)` and `rgba(0,0,0,0.95)` across 60 files — so the same action looked
 * different depending on which screen you were on, and the heaviest of them (0.78 black under a 6px
 * blur, on the delete confirmations) blacked the page out behind a small card.
 *
 * They are all `var(--scrim)` now, defined once per theme in globals.css. This test is the thing that
 * keeps it that way: a new dialog that hard-codes its own dark backdrop fails here, with the line to
 * fix. It is a pure Node test — no browser, no server.
 *
 * It deliberately only objects to a DARK backdrop on a FULL-SCREEN overlay. A dark translucent fill
 * elsewhere (a tooltip, a chart band, KINI's shadow, a tinted button inside the phone preview) is not
 * a scrim and is none of this test's business.
 */

const SRC = join(__dirname, '..', 'src');
const SCRIM = /background:\s*'rgba\((?:0,\s*0,\s*0|10,\s*14,\s*26),\s*(0?\.\d+)\)'/;
/** Below this, a dark fill is a tint rather than a backdrop. */
const SCRIM_FLOOR = 0.35;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.tsx?$/.test(p) ? [p] : [];
  });
}

test('no dialog hard-codes its own backdrop — they all use var(--scrim)', () => {
  const offenders: string[] = [];

  for (const file of walk(SRC)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const m = SCRIM.exec(line);
      if (!m || Number(m[1]) < SCRIM_FLOOR) return;
      // Only a full-screen overlay's background counts as a scrim.
      const ctx = lines.slice(Math.max(0, i - 7), i + 3).join('\n');
      const fixed = /position:\s*'fixed'/.test(ctx);
      const full = /inset:\s*0/.test(ctx) || (/top:\s*0/.test(ctx) && /left:\s*0/.test(ctx));
      if (fixed && full) {
        offenders.push(`${file.replace(`${SRC}/`, 'src/')}:${i + 1}  ${line.trim()}`);
      }
    });
  }

  expect(offenders, `Use background: 'var(--scrim)' instead:\n${offenders.join('\n')}`).toEqual([]);
});

test('the token is defined for both themes, and lighter on a light page', () => {
  const css = readFileSync(join(SRC, 'app', 'globals.css'), 'utf8');
  const values = [...css.matchAll(/--scrim:\s*rgba\(10,\s*14,\s*26,\s*(0?\.\d+)\)/g)].map((m) => Number(m[1]));
  expect(values.length, 'expected a --scrim in the dark block and one in the light override').toBe(2);
  // Declaration order is dark first, then the light override — a light page needs less covering,
  // because the card is already white and carries its own shadow.
  const [dark, light] = values;
  expect(light).toBeLessThan(dark);
  // And neither blacks the page out: a confirmation you cannot see the context of is a worse one.
  for (const v of values) expect(v).toBeLessThanOrEqual(0.6);
});
