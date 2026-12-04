// Compute worker: runs the engine off the main thread. Two instances are started (see client.ts):
// one for computeSite only, one for the slower analyses (limits ranking, width sensitivity).
import { handle, type EnginePayload } from './handle';
import type { WireRequest } from './channel';

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage(m: unknown): void };
scope.onmessage = (e: MessageEvent<WireRequest<EnginePayload>>) => scope.postMessage(handle(e.data));
