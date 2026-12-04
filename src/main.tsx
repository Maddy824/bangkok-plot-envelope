import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './ui/App';
import { useApp } from './store';
import type { BuildingType, LngLat, SiteResult } from './engine';
import { startSiteWorker } from './worker/client';

declare global {
  interface Window {
    __app: {
      setPlot(lngLats: [number, number][]): void;
      /** The latest applied engine result (computed in a worker, so it follows setPlot asynchronously). */
      getResult(): SiteResult | null;
      /** True when the applied result belongs to the latest inputs (nothing is being computed). */
      isSettled(): boolean;
      setBuildingType(t: BuildingType): void;
      setRoadWidth(roadId: string, w: number): void;
      map?: import('maplibre-gl').Map;
    };
  }
}

// Test and measurement hooks (used by Playwright and performance runs).
window.__app = {
  setPlot: (p) => useApp.getState().setPlot(p.map(([x, y]) => [x, y] as LngLat)),
  getResult: () => useApp.getState().result,
  isSettled: () => {
    const s = useApp.getState();
    return s.resultVersion === s.inputVersion;
  },
  setBuildingType: (t) => useApp.getState().setBuildingType(t),
  setRoadWidth: (id, w) => useApp.getState().setRoadWidth(id, w),
};

// Load the module while the map and data load; the store prepares it when data arrives.
startSiteWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
