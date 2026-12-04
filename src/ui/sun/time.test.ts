import { describe, expect, it } from 'vitest';
import { bangkokToUtc, daySlots, fmtHM, parseHM, presetDate, toBangkok, TIME_MAX, TIME_MIN } from './time';

describe('Bangkok local time (UTC+7, no DST)', () => {
  it('09:00 in Bangkok on 21 Dec is 02:00 UTC the same day', () => {
    expect(bangkokToUtc('2026-12-21', 9 * 60).toISOString()).toBe('2026-12-21T02:00:00.000Z');
  });

  it('06:30 in Bangkok on 1 Jan is 23:30 UTC on 31 Dec of the previous year', () => {
    expect(bangkokToUtc('2027-01-01', 6 * 60 + 30).toISOString()).toBe('2026-12-31T23:30:00.000Z');
  });

  it('has no daylight saving: noon is 05:00 UTC in June and in December', () => {
    expect(bangkokToUtc('2026-06-21', 720).getUTCHours()).toBe(5);
    expect(bangkokToUtc('2026-12-21', 720).getUTCHours()).toBe(5);
  });

  it('reads a UTC instant back as Bangkok date and minutes, across midnight', () => {
    expect(toBangkok(new Date('2026-12-31T20:15:00Z'))).toEqual({ dateISO: '2027-01-01', minutes: 3 * 60 + 15 });
    expect(toBangkok(bangkokToUtc('2026-03-21', 1110))).toEqual({ dateISO: '2026-03-21', minutes: 1110 });
  });

  it('formats and parses hh:mm', () => {
    expect(fmtHM(540)).toBe('09:00');
    expect(fmtHM(1110)).toBe('18:30');
    expect(parseHM('07:05')).toBe(425);
    expect(parseHM('nope')).toBeNull();
    expect(parseHM('25:00')).toBeNull();
  });

  it('the slider spans 06:30 to 18:30', () => {
    expect([TIME_MIN, TIME_MAX]).toEqual([390, 1110]);
  });

  it('presets are the equinoxes and solstices of the given year', () => {
    expect(presetDate('mar', 2026)).toBe('2026-03-21');
    expect(presetDate('jun', 2026)).toBe('2026-06-21');
    expect(presetDate('sep', 2026)).toBe('2026-09-23');
    expect(presetDate('dec', 2027)).toBe('2027-12-21');
  });

  it('the day is sampled every 30 min, each sample at the middle of its half hour, covering every Bangkok sunrise and sunset', () => {
    const s = daySlots('2026-06-21');
    expect(s.length).toBeGreaterThanOrEqual(26);
    expect(s[1].getTime() - s[0].getTime()).toBe(30 * 60 * 1000);
    const first = toBangkok(s[0]).minutes;
    const last = toBangkok(s[s.length - 1]).minutes;
    expect(first).toBeLessThanOrEqual(5 * 60 + 45); // before the earliest sunrise (~05:50)
    expect(last).toBeGreaterThanOrEqual(19 * 60); // after the latest sunset (~18:50)
    expect(first % 30).toBe(15);
  });
});

it('accepts real calendar dates, not rollover dates or incomplete input', async () => {
  const { validDateISO } = await import('./time');
  expect(validDateISO('2028-02-29')).toBe(true);
  expect(validDateISO('2026-02-29')).toBe(false);
  expect(validDateISO('2026-13-01')).toBe(false);
  expect(validDateISO('')).toBe(false);
});
