import { describe, expect, it, vi } from 'vitest';
import type { Map as MLMap } from 'maplibre-gl';
import { captureViews } from './capture';

describe('report capture cancellation', () => {
  it('an already closed report does not move the camera or start drawing', async () => {
    const map = { getCenter: vi.fn(), fitBounds: vi.fn(), getCanvas: vi.fn() } as unknown as MLMap;
    const ctl = new AbortController();
    ctl.abort();
    await expect(captureViews(map, [[100, 13], [100.1, 13], [100.1,13.1]], ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(map.getCenter).not.toHaveBeenCalled();
    expect(map.fitBounds).not.toHaveBeenCalled();
  });
});
