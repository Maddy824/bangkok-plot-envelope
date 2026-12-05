// The map subscribes without loading the optional sun controller.
import type { SiteResult } from '../../engine';
import type { ShadowLayerData } from '../layers';
let read: (result: SiteResult | null) => ShadowLayerData | null = () => null;
const listeners = new Set<() => void>();
export function shadowLayerData(result: SiteResult | null) { return read(result); }
export function connectShadows(reader: typeof read) { read = reader; }
export function notifyShadows() { listeners.forEach(fn => fn()); }
export function subscribeShadows(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

// The report can pause playback without loading the optional sun module.
let pause = () => {};
export function connectSunPlayback(stop: () => void) { pause = stop; }
export function pauseSunPlayback() { pause(); }
