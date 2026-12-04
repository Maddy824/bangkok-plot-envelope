import { describe, expect, it } from 'vitest';
import { sameSunContext } from './context';

describe('sun shadow context', () => {
  it('keeps the previous moment during rapid scrubbing on the same scheme, plot and date', () => {
    expect(sameSunContext('1|A|lowrise|false|2026-12-21|540', '1|A|lowrise|false|2026-12-21|550')).toBe(true);
  });
  it('does not reuse old shadows when changing plot, scheme, envelope, or date', () => {
    const key = '1|A|lowrise|false|2026-12-21|540';
    for (const other of ['2|A|lowrise|false|2026-12-21|540', '1|B|highrise|false|2026-12-21|540', '1|A|lowrise|true|2026-12-21|540', '1|A|lowrise|false|2026-06-21|540', '']) {
      expect(sameSunContext(key, other)).toBe(false);
    }
  });
});
