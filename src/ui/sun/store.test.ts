import { expect, it, vi } from 'vitest';
import { useSun, startSunController } from './store';
import { useApp } from '../../store';
import type { SiteResult } from '../../engine';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../worker/channel', async importOriginal => ({
  ...await importOriginal<typeof import('../../worker/channel')>(),
  LatestWinsChannel: class { request = request; },
}));

it('retries failed daily analysis on the next time change', async () => {
  let frame: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  try {
    let rejectDay!: (reason: Error) => void;
    request.mockImplementation((slot: string) => slot === 'day'
      ? new Promise((_resolve, reject) => { rejectDay = reject; })
      : new Promise(() => {}));
    useApp.setState({ result: { ok: true, origin: [100,13], plotLocal: [[0,0],[1,0],[1,1]], designs: [], edges: [] } as unknown as SiteResult });
    useSun.getState().setMinutes(540);
    useSun.getState().setOn(true);
    startSunController();
    frame!(0);
    rejectDay(new Error('day failed'));
    await Promise.resolve();
    expect(useSun.getState().error).toContain('day failed');
    useSun.getState().setMinutes(600);
    frame!(0);
    expect(request.mock.calls.filter(([slot]) => slot === 'day')).toHaveLength(2);
  } finally { vi.unstubAllGlobals(); }
});
