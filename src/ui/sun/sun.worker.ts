// Sun study worker: ground shadows (Clipper unions of hundreds of neighbour prisms), facade ray casts
// and the day's sun hours run here, so scrubbing the time never blocks the map.
import type { WireRequest } from '../../worker/channel';
import { handleSun, type SunPayload } from './handle';

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage(m: unknown): void };
scope.onmessage = (e: MessageEvent<WireRequest<SunPayload>>) => scope.postMessage(handleSun(e.data));
