// Compute worker: runs the engine off the main thread. Two instances can be started (see client.ts):
// one for computeSite only, one for the slower analyses (limits ranking, width sensitivity).
import { handle, type EnginePayload, type StudyPayload } from './handle';
import type { WireRequest } from './channel';

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage(m: unknown): void };
scope.onmessage = (e: MessageEvent<WireRequest<EnginePayload | StudyPayload>>) => scope.postMessage(handle(e.data));
