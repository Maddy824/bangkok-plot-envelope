import { describe, expect, it } from 'vitest';
import { ASSUMPTIONS, RULES } from '../../engine/rules';
import { addRow, checkLabel, checkShare, checkSize, editMix, presetIdOf, removeRow, shareNote, shareTotal, UNIT_MIX_PRESETS } from './unitMix';

const MIX = [
  { label: 'studio', sizeM2: 28, sharePct: 30 },
  { label: '1-bed', sizeM2: 35, sharePct: 55 },
  { label: '2-bed', sizeM2: 65, sharePct: 15 },
];

describe('unit mix cell checks: invalid input is refused with a reason, never clamped', () => {
  it('a size below the R31 legal minimum is refused and names the rule', () => {
    const r = checkSize('12');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(new RegExp(`${RULES.R31.params.unitMinM2} m².*R31`));
  });

  it('a size that looks like a floor area is refused', () => {
    expect(checkSize('2500').ok).toBe(false);
  });

  it('text, empty and zero sizes are refused', () => {
    for (const raw of ['', 'abc', '0', '-5', 'NaN', 'Infinity']) expect(checkSize(raw).ok, raw).toBe(false);
  });

  it('a plain size is accepted as a number', () => {
    expect(checkSize(' 42.5 ')).toEqual({ ok: true, value: 42.5 });
  });

  it('shares must lie in 0–100 %', () => {
    expect(checkShare('-1').ok).toBe(false);
    expect(checkShare('120').ok).toBe(false);
    expect(checkShare('').ok).toBe(false);
    expect(checkShare('0')).toEqual({ ok: true, value: 0 });
    expect(checkShare('100')).toEqual({ ok: true, value: 100 });
  });

  it('a label must be non-empty and short', () => {
    expect(checkLabel('   ').ok).toBe(false);
    expect(checkLabel('x'.repeat(40)).ok).toBe(false);
    expect(checkLabel(' 3-bed ')).toEqual({ ok: true, value: '3-bed' });
  });
});

describe('editing the mix', () => {
  it('a valid edit returns a new mix and leaves the old one untouched', () => {
    const r = editMix(MIX, 2, 'sizeM2', '80');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.mix[2].sizeM2).toBe(80);
    expect(MIX[2].sizeM2).toBe(65);
  });

  it('an invalid edit is refused with the row named in the reason', () => {
    const r = editMix(MIX, 1, 'sizeM2', '5');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/1-bed/);
  });

  it('an edit that leaves every share at 0 % is refused', () => {
    const one = [{ label: 'flat', sizeM2: 40, sharePct: 100 }];
    const r = editMix(one, 0, 'sharePct', '0');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/above 0/);
  });

  it('a new row starts at 0 % so the total does not move', () => {
    const next = addRow(MIX);
    expect(next).toHaveLength(4);
    expect(next[3].sharePct).toBe(0);
    expect(shareTotal(next)).toBe(100);
  });

  it('the last row with a share cannot be removed', () => {
    expect(removeRow([{ label: 'flat', sizeM2: 40, sharePct: 100 }], 0).ok).toBe(false);
    const r = removeRow([...MIX, { label: 'loft', sizeM2: 50, sharePct: 0 }], 3);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.mix).toHaveLength(3);
  });
});

describe('share total and normalisation note', () => {
  it('no note when shares add up to 100', () => {
    expect(shareNote(MIX)).toBeNull();
  });

  it('a mix adding to 90 % gets a gentle note with the scaled shares', () => {
    const mix = [
      { label: 'a', sizeM2: 30, sharePct: 45 },
      { label: 'b', sizeM2: 60, sharePct: 45 },
    ];
    expect(shareTotal(mix)).toBe(90);
    const note = shareNote(mix)!;
    expect(note).toMatch(/90 %/);
    expect(note).toMatch(/a 50 %/);
    expect(note).toMatch(/b 50 %/);
  });
});

describe('presets', () => {
  it('the default preset is the engine default (null = ASSUMPTIONS.unitMix)', () => {
    const def = UNIT_MIX_PRESETS.find((p) => p.id === 'default')!;
    expect(def.mix).toBeNull();
    expect(presetIdOf(null)).toBe('default');
    expect(presetIdOf(ASSUMPTIONS.unitMix.map((e) => ({ ...e })))).toBe('default');
  });

  it('every other preset is valid, adds to 100 % and respects the R31 minimum', () => {
    for (const p of UNIT_MIX_PRESETS.filter((x) => x.mix)) {
      expect(shareTotal(p.mix!), p.id).toBe(100);
      for (const e of p.mix!) expect(e.sizeM2, `${p.id} ${e.label}`).toBeGreaterThanOrEqual(RULES.R31.params.unitMinM2);
      expect(presetIdOf(p.mix!.map((e) => ({ ...e })))).toBe(p.id);
    }
  });

  it('an edited mix matches no preset', () => {
    expect(presetIdOf([{ label: 'flat', sizeM2: 41, sharePct: 100 }])).toBeNull();
  });
});
