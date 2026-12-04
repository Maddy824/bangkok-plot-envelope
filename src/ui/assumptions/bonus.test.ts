import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from '../../engine/rules';
import type { BuildingTypeDef } from '../../engine/rules';
import { bonusCaption, typeArticle } from './bonus';

const TYPES: Record<string, BuildingTypeDef> = BUILDING_TYPES;

describe('FAR bonus caption follows the registry', () => {
  it('a hotel (อาคารสาธารณะ) can use ข้อ 53 and 54 but not ข้อ 52', () => {
    const c = bonusCaption(TYPES.hotel);
    expect(c.can).toMatch(/a hotel/);
    expect(c.can).toMatch(/ข้อ 53/);
    expect(c.can).toMatch(/ข้อ 54/);
    expect(c.can).not.toMatch(/ข้อ 52/);
    expect(c.cannot).toMatch(/ข้อ 52/);
  });

  it('a condominium cannot use ข้อ 53 or 54, and the reason says public buildings only', () => {
    const c = bonusCaption(TYPES.condo);
    expect(c.can).toMatch(/ข้อ 52/);
    expect(c.can).not.toMatch(/ข้อ 53/);
    expect(c.cannot).toMatch(/ข้อ 53/);
    expect(c.cannot).toMatch(/ข้อ 54/);
    expect(c.cannot).toMatch(/อาคารสาธารณะ/);
  });

  it('a type added to the registry gets a caption from its own clause list', () => {
    const lab: BuildingTypeDef = { ...TYPES.office, id: 'lab', label: { en: 'Laboratory', th: 'ห้องปฏิบัติการ' }, farBonusClauses: ['56'] };
    const c = bonusCaption(lab);
    expect(c.can).toMatch(/a laboratory can earn/);
    expect(c.can).toMatch(/ข้อ 56/);
    expect(c.cannot).toMatch(/ข้อ 55/);
  });

  it('a type with no bonus clause says so', () => {
    const c = bonusCaption({ ...TYPES.office, farBonusClauses: [] });
    expect(c.can).toMatch(/no FAR bonus/i);
  });

  it('articles', () => {
    expect(typeArticle(TYPES.office)).toBe('an office');
    expect(typeArticle(TYPES.hotel)).toBe('a hotel');
  });
});
