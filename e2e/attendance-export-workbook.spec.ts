import { test, expect, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { mockApi, seedSession, SEED_USER } from './utils';

/**
 * The attendance export workbook.
 *
 * It used to be two thin sheets. A Summary that collapsed any range to one row per person — so over a fortnight it
 * could not answer "who was absent on the 4th" — and a Details sheet carrying eight columns, while the attendance
 * row it was built from already held both punches' coordinates, the break, the lateness verdict, the transport
 * mode, the distance from site, the mock-GPS and face-match flags, the notes and the regularisation. The Summary
 * was the worse of the two: the page had already computed each person's id, role, city, zone, supervisor, day count
 * and average hours, and wrote none of them.
 *
 * So these tests pin the three sheets, the per-day register in the middle one, and the fields that were being
 * computed or fetched and then dropped.
 */

test.use({ timezoneId: 'Asia/Kolkata', locale: 'en-IN' });

const NOW = Date.UTC(2026, 9, 21, 6, 0, 0); // 11:30 IST, Wednesday 21 Oct 2026
const D1 = '2026-10-19';
const D2 = '2026-10-20';

const ASHA = {
  id: 'u-asha', name: 'Asha Menon', employee_id: 'E-1', role: 'field_executive',
  is_active: true, city: 'Bengaluru', zones: { name: 'Zone A' }, supervisors: { name: 'Priya Rao' },
};
const RAVI = {
  id: 'u-ravi', name: 'Ravi Kumar', employee_id: 'E-2', role: 'field_executive',
  is_active: true, city: 'Chennai', zones: { name: 'Zone B' }, supervisors: { name: 'Priya Rao' },
};
const USERS = [ASHA, RAVI];

/** A full day for Asha: everything the attendance row can carry. */
const ASHA_D1 = {
  id: 'att-1', user_id: 'u-asha', date: D1, status: 'checked_out',
  checkin_at: `${D1}T09:12:00+05:30`, checkout_at: `${D1}T18:05:00+05:30`, total_hours: 8.88,
  break_minutes: 35,
  late: { is_late: true, minutes_late: 12 },
  transport_mode: 'own_bike', transport_label: 'Own Bike',
  checkin_lat: 12.9716, checkin_lng: 77.5946,
  checkout_lat: 12.9784, checkout_lng: 77.6408,
  checkin_distance_m: 142.6, checkin_is_mock: false,
  checkin_face_verified: true, checkin_face_score: 0.9412, checkout_face_verified: false,
  is_regularised: true, override_reason: 'Phone battery died', notes: 'Covered two dealers',
  checkin_selfie_url: 'https://example.test/in.jpg', checkout_selfie_url: 'https://example.test/out.jpg',
  users: { name: ASHA.name, role: ASHA.role, employee_id: ASHA.employee_id, zones: ASHA.zones },
};
/** A half day for Asha on the second date, so the register has two different cells for one person. */
const ASHA_D2 = {
  id: 'att-2', user_id: 'u-asha', date: D2, status: 'checked_out',
  checkin_at: `${D2}T09:30:00+05:30`, checkout_at: `${D2}T12:30:00+05:30`, total_hours: 3,
  users: { name: ASHA.name, role: ASHA.role, employee_id: ASHA.employee_id, zones: ASHA.zones },
};
/** Ravi worked only the first date — the second must read as having no record, not as a recorded absence. */
const RAVI_D1 = {
  id: 'att-3', user_id: 'u-ravi', date: D1, status: 'checked_out',
  checkin_at: `${D1}T10:00:00+05:30`, checkout_at: `${D1}T19:00:00+05:30`, total_hours: 9,
  users: { name: RAVI.name, role: RAVI.role, employee_id: RAVI.employee_id, zones: RAVI.zones },
};

async function setup(
  page: Page,
  team: Record<string, unknown[]>,
  /** Stored selfie URL -> signed URL (or null for "could not be signed"); omitted means no call is expected. */
  signed?: Record<string, string | null>,
) {
  await page.clock.setFixedTime(new Date(NOW));
  await seedSession(page, SEED_USER);
  await mockApi(page, {
    me: { success: true, data: SEED_USER },
    onRequest: async (route, url, method) => {
      const u = new URL(url);
      // The export signs private-bucket selfies before writing them as hyperlinks.
      if (method === 'POST' && u.pathname === '/api/v1/media/sign-batch') {
        signCalls.push(JSON.parse(route.request().postData() || '{}'));
        const out: Record<string, string | null> = {};
        for (const k of (signCalls.at(-1)!.urls ?? [])) out[k] = signed?.[k] ?? null;
        await route.fulfill({ json: { success: true, data: { urls: out, expiresIn: 604800 } } });
        return true;
      }
      if (method !== 'GET') return false;
      const ok = (data: unknown) => route.fulfill({ json: { success: true, data } }).then(() => true);
      if (u.pathname === '/api/v1/attendance/team') {
        // The export asks one day at a time (from=to=d).
        const from = u.searchParams.get('from') || '';
        return ok(team[from] ?? []);
      }
      if (u.pathname === '/api/v1/users') return ok(USERS);
      if (u.pathname === '/api/v1/attendance/rules') return ok([]);
      if (u.pathname === '/api/v1/attendance/summary') return ok({ from: D1, to: D2, working_days: 2, rows: [] });
      return false;
    },
  });
}

/** Runs the export over D1..D2 and reads the real .xlsx back with exceljs. */
async function exportRange(page: Page): Promise<{ name: string; book: Record<string, string[][]> }> {
  await page.goto('/dashboard/attendance-overview');
  await expect(page.getByText('Asha Menon').first()).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: /export/i }).first().click();
  await expect(page.getByText('Export attendance')).toBeVisible();

  // Custom range D1 → D2.
  await page.locator('#exp-from').fill(D1);
  await page.locator('#exp-to').fill(D2);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download Excel' }).click(),
  ]);

  // Reading it with exceljs is the point: a file Excel-family tools cannot parse fails here, which
  // is exactly what the old Excel-2003-XML-named-.xls did everywhere but desktop Excel.
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile((await download.path())!);
  const book: Record<string, string[][]> = {};
  wb.eachSheet((ws) => {
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      // row.values is 1-based with a hole at 0.
      for (let c = 1; c <= ws.columnCount; c++) {
        const v = row.getCell(c).value as any;
        if (v == null) { cells.push(''); continue; }
        if (typeof v === 'object' && 'hyperlink' in v) { cells.push(String(v.hyperlink)); continue; }
        if (typeof v === 'object' && 'text' in v) { cells.push(String(v.text)); continue; }
        cells.push(String(v));
      }
      rows.push(cells);
    });
    book[ws.name] = rows;
  });
  return { name: download.suggestedFilename(), book };
}

const TEAM = { [D1]: [ASHA_D1, RAVI_D1], [D2]: [ASHA_D2] };

/** Every sign-batch body the page sent during a test. */
let signCalls: Array<{ urls?: string[]; ttl?: number }> = [];
test.beforeEach(() => { signCalls = []; });

/** Stored selfie URLs in the shape a real punch writes: the private bucket, `/object/public/…` form. */
const STORED_IN = 'https://dataapi.kinematicapp.com/storage/v1/object/public/kinematic-selfies/org-1/u-asha/1760000000_checkin.jpg';
const STORED_OUT = 'https://dataapi.kinematicapp.com/storage/v1/object/public/kinematic-selfies/org-1/u-asha/1760000900_checkout.jpg';
const PRIVATE_SELFIES = {
  [D1]: [{ ...ASHA_D1, checkin_selfie_url: STORED_IN, checkout_selfie_url: STORED_OUT }],
};

test.describe('Attendance export workbook', () => {
  test('has three sheets: the range summary, the day register, and the full detail', async ({ page }) => {
    await setup(page, TEAM);
    const { name, book } = await exportRange(page);
    expect(name).toBe(`kinematic_attendance_${D1}_to_${D2}.xlsx`);
    expect(Object.keys(book)).toEqual(['Summary', 'Day-wise', 'Details']);
  });

  test('is a real .xlsx, and every sheet is a filterable table with a frozen header', async ({ page }) => {
    // The file used to be Excel 2003 SpreadsheetML named .xls. Desktop Excel opened it with a
    // format-mismatch warning; Google Sheets, Numbers and the mobile Excel apps did not open it at
    // all — so for most readers there was no table on screen. Reading it back with exceljs here is
    // the check that it is genuine OOXML, and these are the affordances that make it behave as a
    // table rather than a dump of cells.
    await setup(page, TEAM);
    await page.goto('/dashboard/attendance-overview');
    await expect(page.getByText('Asha Menon').first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: /export/i }).first().click();
    await page.locator('#exp-from').fill(D1);
    await page.locator('#exp-to').fill(D2);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download Excel' }).click(),
    ]);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile((await download.path())!);   // throws if it is not real xlsx

    for (const ws of wb.worksheets) {
      // The header stays on screen while scrolling a long range. (exceljs types a view as a union
      // of the pane shapes; ySplit only exists on the frozen one, hence the narrow cast.)
      const view = ws.views?.[0] as { state?: string; xSplit?: number; ySplit?: number } | undefined;
      expect(view?.state, `${ws.name} header is frozen`).toBe('frozen');
      expect(view?.ySplit, `${ws.name} freezes exactly the header row`).toBe(1);
      // Any column can be narrowed in place — this is what "a table" means to a reader.
      expect(ws.autoFilter, `${ws.name} has a filter`).toBeTruthy();
      // Columns are sized to their content, so nothing reads as ##### or a truncated header. A
      // column is either explicitly sized or left at the sheet default — exceljs omits the <col>
      // entry when a width equals its default of 9, so an undefined width here means "the default",
      // not "unset". What must hold is that a column is never zero-width, and that the columns
      // holding names and places are wide enough to read.
      expect(ws.columnCount).toBe(ws.getRow(1).cellCount);  // no stray columns past the header
      for (let c = 1; c <= ws.columnCount; c++) {
        const w = ws.getColumn(c).width;
        expect(w === undefined || w > 0, `${ws.name} column ${c} is not zero-width`).toBe(true);
      }
      const nameCol = ws.getRow(1).values as unknown[];
      const nameAt = nameCol.indexOf('Name');
      if (nameAt > 0) expect(ws.getColumn(nameAt).width, `${ws.name} Name column is readable`).toBeGreaterThan(15);
      expect(ws.getRow(1).font?.bold, `${ws.name} header is bold`).toBe(true);
    }
  });

  test('Summary carries the person\'s details and averages that were computed and then dropped', async ({ page }) => {
    await setup(page, TEAM);
    const { book } = await exportRange(page);
    const s = book.Summary;

    expect(s[0]).toEqual(['Employee ID', 'Name', 'Role', 'City', 'Zone', 'Supervisor', 'Days in range',
      'Present', 'Half Days', 'On Leave', 'Absent', 'Total Hours', 'Avg Hours / Worked Day']);

    // Asha: a full day (8.88h) and a 3h day, which classifies as a half day.
    const asha = s.find((r) => r[1] === 'Asha Menon')!;
    expect(asha.slice(0, 7)).toEqual(['E-1', 'Asha Menon', 'field_executive', 'Bengaluru', 'Zone A', 'Priya Rao', '2']);
    expect(asha.slice(7, 13)).toEqual(['1', '1', '0', '0', '11h 53m', '5h 56m']);

    // Ravi worked one of the two days, so the other is an absence.
    const ravi = s.find((r) => r[1] === 'Ravi Kumar')!;
    expect(ravi.slice(0, 7)).toEqual(['E-2', 'Ravi Kumar', 'field_executive', 'Chennai', 'Zone B', 'Priya Rao', '2']);
    expect(ravi.slice(7, 13)).toEqual(['1', '0', '0', '1', '9h 0m', '9h 0m']);
  });

  test('Day-wise is the register: a column per day, a cell per person-day', async ({ page }) => {
    await setup(page, TEAM);
    const { book } = await exportRange(page);
    const d = book['Day-wise'];

    // One column per date between the identity columns and the totals.
    expect(d[0].slice(0, 2)).toEqual(['Employee ID', 'Name']);
    expect(d[0].slice(2, 4)).toEqual(['19 Oct (Mon)', '20 Oct (Tue)']);
    expect(d[0].slice(4)).toEqual(['Present', 'Half Days', 'On Leave', 'Absent', 'Total Hours']);

    const asha = d.find((r) => r[1] === 'Asha Menon')!;
    expect(asha[2]).toBe('Present · 8h 53m');
    expect(asha[3]).toBe('Half Day · 3h 0m');

    // The day Ravi has no row for is NOT reported as an absence here: a missing record and a recorded
    // absence are different things, and the register must not invent one from the other.
    const ravi = d.find((r) => r[1] === 'Ravi Kumar')!;
    expect(ravi[2]).toBe('Present · 9h 0m');
    expect(ravi[3]).toBe('No record');
  });

  test('Details carries both punches\' locations as openable map links', async ({ page }) => {
    await setup(page, TEAM);
    const { book } = await exportRange(page);
    const det = book.Details;
    const h = det[0];
    const col = (label: string) => h.indexOf(label);

    expect(col('Check-in Location')).toBeGreaterThan(-1);
    expect(col('Check-out Location')).toBeGreaterThan(-1);

    const asha = det.find((r) => r[col('Name')] === 'Asha Menon' && r[0] === D1)!;
    expect(asha[col('Check-in Location')]).toBe('https://www.google.com/maps?q=12.971600,77.594600');
    expect(asha[col('Check-out Location')]).toBe('https://www.google.com/maps?q=12.978400,77.640800');
    expect(asha[col('Check-in Lat')]).toBe('12.9716');
    expect(asha[col('Check-out Lng')]).toBe('77.6408');
  });

  test('selfie links are SIGNED, never the raw private-bucket URL', async ({ page }) => {
    // A punch stores the `/object/public/kinematic-selfies/…` form, but that bucket is private, so
    // the raw URL answers {"error":"Bucket not found"}. On screen it never shows because
    // SignedImage signs first; a hyperlink in a downloaded workbook has no session to sign with, so
    // the export must sign up front — which the old .xls export never did, and its links were dead.
    const SIGNED_IN = 'https://dataapi.kinematicapp.com/storage/v1/object/sign/kinematic-selfies/org-1/u-asha/1760000000_checkin.jpg?token=abc';
    await setup(page, PRIVATE_SELFIES, { [STORED_IN]: SIGNED_IN, [STORED_OUT]: null });
    const { book } = await exportRange(page);
    const det = book.Details;
    const h = det[0];
    const col = (label: string) => h.indexOf(label);
    const asha = det.find((r) => r[col('Name')] === 'Asha Menon')!;

    // Signed: the cell links to the signed URL, not the stored one.
    expect(asha[col('Check-in Image')]).toBe(SIGNED_IN);
    // Not signable by this caller (missing object, or not theirs to see): say so rather than ship a
    // link that 404s. "—" would wrongly read as "no selfie was taken".
    expect(asha[col('Check-out Image')]).toBe('Photo unavailable');

    // The raw stored URL must appear NOWHERE in the workbook.
    const everything = JSON.stringify(book);
    expect(everything).not.toContain(STORED_IN);
    expect(everything).not.toContain(STORED_OUT);

    // One batch call, both URLs, asking for the longest life the backend grants.
    expect(signCalls).toHaveLength(1);
    expect(signCalls[0].urls?.sort()).toEqual([STORED_IN, STORED_OUT].sort());
    expect(signCalls[0].ttl).toBe(7 * 24 * 60 * 60);
  });

  test('a day with no selfie asks for nothing and reads as an em dash', async ({ page }) => {
    // ASHA_D2 / RAVI_D1 carry no selfie columns at all. Signing must not be called for them, and the
    // cell must read "—" (nothing recorded), which is a different fact from "Photo unavailable".
    await setup(page, { [D2]: [ASHA_D2] });
    const { book } = await exportRange(page);
    const det = book.Details;
    const col = (label: string) => det[0].indexOf(label);
    expect(det[1][col('Check-in Image')]).toBe('—');
    expect(det[1][col('Check-out Image')]).toBe('—');
    expect(signCalls).toHaveLength(0);
  });

  test('Details carries the day\'s whole record, not just the times', async ({ page }) => {
    await setup(page, TEAM);
    const { book } = await exportRange(page);
    const det = book.Details;
    const h = det[0];
    const col = (label: string) => h.indexOf(label);
    const asha = det.find((r) => r[col('Name')] === 'Asha Menon' && r[0] === D1)!;

    expect(asha[col('Day')]).toBe('Mon');
    expect(asha[col('Employee ID')]).toBe('E-1');
    expect(asha[col('City')]).toBe('Bengaluru');
    expect(asha[col('Break (min)')]).toBe('35');
    expect(asha[col('Late')]).toBe('Yes');
    expect(asha[col('Minutes Late')]).toBe('12');
    expect(asha[col('Mode of Transport')]).toBe('Own Bike');
    expect(asha[col('Distance from Site (m)')]).toBe('143');
    expect(asha[col('Mock GPS')]).toBe('No');
    expect(asha[col('Face Verified (in)')]).toBe('Yes');
    expect(asha[col('Face Score (in)')]).toBe('0.941');
    expect(asha[col('Face Verified (out)')]).toBe('No');
    expect(asha[col('Regularised')]).toBe('Yes');
    expect(asha[col('Override Reason')]).toBe('Phone battery died');
    expect(asha[col('Notes')]).toBe('Covered two dealers');
    expect(asha[col('Hours (decimal)')]).toBe('8.88');
    expect(asha[col('Check-in Image')]).toBe('https://example.test/in.jpg');
  });

  test('a day with none of the optional signals still exports, with em dashes rather than blanks', async ({ page }) => {
    // ASHA_D2 has no location, no break, no lateness verdict, no face check. The row must still be
    // complete and aligned, or every column after the first gap reads against the wrong header.
    await setup(page, TEAM);
    const { book } = await exportRange(page);
    const det = book.Details;
    const h = det[0];
    const asha2 = det.find((r) => r[0] === D2)!;

    expect(asha2).toHaveLength(h.length);
    const col = (label: string) => h.indexOf(label);
    expect(asha2[col('Check-in Location')]).toBe('—');
    expect(asha2[col('Break (min)')]).toBe('—');
    expect(asha2[col('Late')]).toBe('—');
    expect(asha2[col('Mode of Transport')]).toBe('—');
    expect(asha2[col('Status')]).toBe('Half Day');
  });
});
