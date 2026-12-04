import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './ui/App';
import { useApp } from './store';
import type { BuildingType, LngLat, SiteResult } from './engine';

declare global {
  interface Window {
    __app: {
      setPlot(lngLats: [number, number][]): void;
      getResult(): SiteResult | null;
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
  setBuildingType: (t) => useApp.getState().setBuildingType(t),
  setRoadWidth: (id, w) => useApp.getState().setRoadWidth(id, w),
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
