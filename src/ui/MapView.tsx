// The map: OpenFreeMap basemap, our context buildings, the ย.10 outline,
// terra-draw for the plot, and deck.gl (interleaved) for envelope and massing.
import { useEffect, useRef, useState } from 'react';
import { AttributionControl, Map as MLMap, NavigationControl, setWorkerUrl, type StyleSpecification, type GeoJSONSource } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { MapLibreOverlay } from '@deck.gl/maplibre';
import {
  TerraDraw,
  TerraDrawPolygonMode,
  TerraDrawSelectMode,
  type GeoJSONStoreFeatures,
} from 'terra-draw';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import { makeFrame, roundPlotCoordinate } from '../engine/geo';
import type { LngLat } from '../engine';
import { useApp } from '../store';
import { drawValidation, plotEditFlags, sameDrawnPlot } from './drawValidation';
import type * as LayerModule from './layers';
import { cacheByKeys } from './layerCache';
import { shadowLayerData, subscribeShadows } from './sun/bridge';
import { useSun } from './sun/inputs';
import { contextLight, STUDIO_LIGHT } from './studyLight';
import { plainContext, detailedContext } from './mapPalette';
import { envelopeHeight, plotCamera } from './plotFraming';
import { contextOpacity, pixelRatioFor, RenderQuality, DetailQuality, detailProfile, type Quality } from './renderQuality';
import { perfMark, perfStart, perfEnd } from '../perfTrace';

setWorkerUrl(workerUrl);

const START = { center: [100.5708, 13.7375] as [number, number], zoom: 17, pitch: 55, bearing: -20 };
const BASEMAP = 'https://tiles.openfreemap.org/styles/liberty';
const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e9ebe7' } }],
};

export type DrawMode = 'idle' | 'draw' | 'edit';

/** Imperative handle used by the toolbar and the test hooks. */
export const mapCtl = {
  startDraw: () => {},
  startEdit: () => {},
  finishEdit: () => {},
  clear: () => {},
  cancelDraw: () => {},
  setView: (_view: 'top' | '3d') => {},
  fitPlot: (_p: LngLat[], _animate?: boolean) => {},
  mode: 'idle' as DrawMode,
  listeners: new Set<(m: DrawMode) => void>(),
  setMode(m: DrawMode) {
    this.mode = m;
    this.listeners.forEach((l) => l(m));
  },
};

const PLOT_COLOUR = '#d0156b';
// The responsive layout can remount the map. Keep a user-controlled view for
// the same plot, but never carry it over to a newly placed plot. Automatic
// frames keep their orientation, while their zoom is recalculated for the new canvas.
let autoView: { plot: LngLat[]; top: boolean; bearing: number } | null = null;
let manualView: { plot: LngLat[]; camera: { center: LngLat; zoom: number; pitch: number; bearing: number; roll: number } } | null = null;

/** Current drawing mode, for the toolbar and the first-screen call to action. */
export function useDrawMode(): DrawMode {
  const [mode, setMode] = useState<DrawMode>(mapCtl.mode);
  useEffect(() => {
    mapCtl.listeners.add(setMode);
    return () => void mapCtl.listeners.delete(setMode);
  }, []);
  return mode;
}

function webgl2Available(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

export function MapView({ showMassing, detailChoice, onDetailChange }: { showMassing: boolean; detailChoice: boolean | null; onDetailChange(v: boolean): void }) {
  const el = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const mapStatus = useApp(s => s.mapStatus);

  const showMassingRef = useRef(showMassing);
  const detailChoiceRef = useRef(detailChoice);
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    showMassingRef.current = showMassing;
    detailChoiceRef.current = detailChoice;
    refreshRef.current();
  }, [showMassing, detailChoice]);

  useEffect(() => {
    if (!el.current) return;
    useApp.getState().setMapStatus('loading');
    useApp.getState().setMapQuality(0);
    onDetailChange(false);
    if (!webgl2Available()) {
      useApp.getState().setMapStatus('unavailable');
      setError('This browser or device has WebGL2 switched off, which the 3D map needs. Try a current Chrome, Edge, Firefox or Safari with hardware acceleration on.');
      return;
    }
    let map: MLMap;
    const initialPlot = useApp.getState().plot;
    const restoredView = manualView?.plot === initialPlot ? manualView.camera : undefined;
    try {
      map = new MLMap({
        container: el.current,
        style: BASEMAP,
        ...START,
        ...restoredView,
        maxPitch: 75,
        attributionControl: false,
        canvasContextAttributes: { antialias: true },
      });
      // Exposed for Playwright camera control and performance measurement.
      window.__app.map = map;
    } catch (e) {
      useApp.getState().setMapStatus('unavailable');
      setError(`The 3D map could not start (${e instanceof Error ? e.message : String(e)}). WebGL2 is required. Enable hardware acceleration or try another browser.`);
      return;
    }
    map.addControl(
      new AttributionControl({
        compact: window.innerWidth < 900 ? true : undefined,
        customAttribution: [
          'Buildings, roads, stations © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL)',
          'Road widths and zoning: Bangkok Metropolitan Administration (BMA)',
        ],
      }),
      'bottom-right',
    );
    map.addControl(new NavigationControl({ visualizePitch: true }), window.innerWidth < 900 ? 'top-right' : 'bottom-right');

    let loaded = false;
    let graphicsLost = false;
    let fallback = false;
    const useFallback = () => {
      if (loaded || fallback) return;
      fallback = true;
      useApp.getState().setBasemapDown(true);
      map.setStyle(FALLBACK_STYLE);
    };
    const fallbackTimer = window.setTimeout(useFallback, 12000);
    map.on('error', (e) => {
      // Only a basemap style that never arrived triggers the fallback; tile errors are ignored.
      let hasStyle = false;
      try {
        hasStyle = !!map.getStyle()?.layers?.length;
      } catch {
        hasStyle = false;
      }
      if (!loaded && !hasStyle) useFallback();
    });

    let overlay: MapLibreOverlay | null = null;
    let layerModule: typeof LayerModule | null = null;
    let overlayLoading = false;
    let disposed = false;
    let draw: TerraDraw | null = null;
    let lastFromDraw = '';
    let pendingEnvelope = false;
    let rendered = 0;
    let lastResult: unknown = null;
    const quality = new RenderQuality();
    const detailQuality = new DetailQuality(detailProfile(map.getCanvas()));
    const nativeRatio = map.getPixelRatio();
    let appliedQuality: Quality = 0;
    const effectiveDetail = () => detailQuality.effective(detailChoiceRef.current, appliedQuality);
    let lastDetail = false;
    let hasMassing = false;
    let qualityFrame = 0;
    let plotFit = false;
    let ownedPlot: LngLat[] | null = null;
    let automaticFit = false;
    let frameRequest = 0;
    let framedResult = false;
    let lastFitWidth = 0;
    let lastFitHeight = 0;
    let animateFit = false;
    let fitTop = false;
    let fitBearing = map.getBearing();
    let lastFitVolumeHeight = 0;
    let turningTo: { pitch: number; bearing: number } | null = null;
    const cameraPose = () => [map.getCenter().lng, map.getCenter().lat, map.getZoom(), map.getPitch(), map.getBearing(), map.getRoll()].join(',');
    let lastPose = cameraPose();
    const releaseFit = () => {
      ownedPlot = null;
      automaticFit = false;
      if (frameRequest) cancelAnimationFrame(frameRequest);
      frameRequest = 0;
      animateFit = false;
    };
    let canvasWidth = map.getContainer().clientWidth;
    let canvasHeight = map.getContainer().clientHeight;
    map.on('resize', () => {
      canvasWidth = map.getContainer().clientWidth;
      canvasHeight = map.getContainer().clientHeight;
      perfMark('map-resize', { width: map.getCanvas().width, height: map.getCanvas().height, ratio: map.getPixelRatio() });
    });
    map.on('webglcontextlost', () => {
      perfMark('webgl-context-lost');
      graphicsLost = true;
      setContextLost(true);
      onDetailChange(false);
      delete document.body.dataset.mapReady;
      useApp.getState().setMapStatus('unavailable');
    });
    map.on('webglcontextrestored', () => {
      perfMark('webgl-context-restored');
      // MapLibre restoration does not rebuild the existing Deck overlay.
      // Keep the reload notice rather than claim the volume is ready.
    });
    const resetQuality = () => {
      if (qualityFrame) cancelAnimationFrame(qualityFrame);
      qualityFrame = 0;
      // A proposed level is not committed until the resize actually happens.
      quality.reset(appliedQuality);
      detailQuality.reset();
    };
    map.on('movestart', (e) => {
      plotFit = (e as typeof e & { plotFit?: boolean }).plotFit === true;
      if (!plotFit && e.originalEvent) { turningTo = null; releaseFit(); }
      resetQuality();
      perfMark('map-move-start', { plotFit });
    });
    map.on('move', e => {
      if (e.originalEvent) { turningTo = null; releaseFit(); }
    });
    map.on('moveend', () => {
      // A resize emits movement events too, but does not change the camera pose.
      const pose = cameraPose();
      if (!plotFit && lastPose !== pose) releaseFit();
      lastPose = pose;
      if (turningTo && map.getPitch() === turningTo.pitch && map.getBearing() === turningTo.bearing) turningTo = null;
      perfMark('map-move-end', { plotFit });
      if (!plotFit) detailQuality.finish();
      plotFit = false;
      resetQuality();
      if (lastDetail !== effectiveDetail()) refresh();
    });
    const canAdapt = () => {
      const s = useApp.getState();
      return loaded && map.isMoving() && !plotFit && !document.hidden && s.inputVersion === s.resultVersion;
    };
    // A short automatic fit includes tile uploads, new layer/shader work and result
    // updates; it is not a representative sample of sustained navigation speed.
    // Do not reset the shared drawing buffer in the middle of that work.
    map.on('render', () => {
      if (!canAdapt()) {
        resetQuality();
        return;
      }
      const now = performance.now();
      const next = quality.frame(now);
      if (detailChoiceRef.current === null && appliedQuality === 0 && hasMassing && !pendingEnvelope) {
        detailQuality.frame(now);
      }
      if ((next === appliedQuality && lastDetail === effectiveDetail()) || qualityFrame) return;
      // Resize outside the render callback: deck.gl shares this canvas.
      qualityFrame = requestAnimationFrame(() => {
        qualityFrame = 0;
        if (disposed || !canAdapt()) {
          resetQuality();
          return;
        }
        if (next === appliedQuality) {
          if (lastDetail !== effectiveDetail()) refresh();
          return;
        }
        const start = perfStart();
        appliedQuality = next;
        useApp.getState().setMapQuality(next); // remove decorative geometry before resizing
        map.setPixelRatio(pixelRatioFor(nativeRatio, next));
        if (map.getLayer('ctx-buildings')) map.setPaintProperty('ctx-buildings', 'fill-extrusion-opacity', contextOpacity(next));
        perfEnd('adaptive-quality', start, { level: next, ratio: map.getPixelRatio() });
        quality.reset(appliedQuality);
      });
    });

    let originalLight: ReturnType<MLMap['getLight']> | undefined;
    let lastContextDetail: boolean | undefined;
    let lastLightKey = 'plain';
    const staticLayers = cacheByKeys(() => {
      const s = useApp.getState();
      return layerModule!.buildLayers({
        result: s.result,
        regime: s.regime,
        design: s.design,
        hoverRule: s.hoverRule,
        showMassing: showMassingRef.current,
        detailed: effectiveDetail(),
        roads: s.input?.roads ?? [],
        mappedRoads: s.data?.roads ?? null,
        mappedWaterways: s.data?.waterways ?? null,
        onHoverRule: s.setHoverRule,
      });
    });
    const refresh = () => {
      if (graphicsLost) return;
      const s = useApp.getState();
      const detailed = effectiveDetail();
      if (lastDetail !== detailed) {
        lastDetail = detailed;
        onDetailChange(detailed);
      }
      const shadows = shadowLayerData(s.result);
      const sunOn = useSun.getState().on;
      // Match the moment actually painted by the shadow worker, including during scrubbing.
      // Before it has a matching result, use ambient light rather than a contradictory key.
      const light = sunOn ? shadows?.sun ?? null : STUDIO_LIGHT;
      const lightKey = (sunOn || detailed) ? light ? `${light.azimuthDeg}:${light.altitudeDeg}` : 'ambient' : 'plain';
      if (loaded && map.getLayer('ctx-buildings') && lastContextDetail !== detailed) {
        map.setPaintProperty('ctx-buildings', 'fill-extrusion-color', detailed ? detailedContext : plainContext);
        lastContextDetail = detailed;
      }
      const lightChanged = lightKey !== lastLightKey;
      if (loaded && originalLight && lightChanged) {
        map.setLight(lightKey === 'plain' ? originalLight : contextLight(light));
      }
      if (!overlay || !layerModule) {
        if (loaded && useApp.getState().result?.envelopes) void ensureOverlay();
        return;
      }
      if (s.result !== lastResult) {
        lastResult = s.result;
        if (s.result?.envelopes) pendingEnvelope = true;
      }
      const start = perfStart();
      const layers = staticLayers([s.result, s.regime, s.design, s.hoverRule, showMassingRef.current, detailed, s.data?.roads, s.data?.waterways]);
      hasMassing = layers.some(l => l.id === 'massing' || l.id === 'scheme-detail-solids');
      const ground = layers[0]?.id === 'scheme-ground' ? layers.slice(0, 1) : [];
      overlay.setProps({
        ...(lightChanged ? { effects: lightKey === 'plain' ? [] : [layerModule.studyLighting(light)] } : {}),
        layers: [...ground, ...layerModule.buildShadowLayers(shadows), ...layers.slice(ground.length)],
      });
      lastLightKey = lightKey;
      // Keep the side markers above newly attached volume and scheme layers.
      if (map.getLayer('frontage-sides') && map.getStyle().layers.at(-1)?.id !== 'frontage-side-highlight') {
        map.moveLayer('frontage-sides');
        map.moveLayer('frontage-side-highlight');
      }
      map.triggerRepaint();
      perfEnd('overlay-update', start);
    };
    refreshRef.current = refresh;

    const updateFilters = () => {
      const s = useApp.getState();
      if (map.getLayer('ctx-buildings')) {
        map.setFilter('ctx-buildings', ['!', ['in', ['id'], ['literal', s.site.hiddenBuildings]]]);
      }
      if (map.getLayer('frontage-roads')) {
        map.setFilter('frontage-roads', ['in', ['get', 'id'], ['literal', s.site.roads.map((r) => r.id)]]);
      }
    };

    const updateFrontage = () => {
      if (!loaded) return;
      const s = useApp.getState();
      if (!s.plot && !map.getSource('frontage-sides-src')) return;
      const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
      const result = s.result;
      if (result?.ok && JSON.stringify(s.input?.plot) === JSON.stringify(s.plot)) {
        const frame = makeFrame(result.origin);
        for (const edge of result.edges) {
          if (!edge.roadId) continue;
          const a = result.plotLocal[edge.index], b = result.plotLocal[(edge.index+1)%result.plotLocal.length];
          features.push({ type: 'Feature', properties: { hover:false, side:edge.index }, geometry: { type:'LineString', coordinates:[frame.toLngLat(a),frame.toLngLat(b)] } });
        }
      }
      if (s.hoverSide) features.push({ type:'Feature', properties:{ hover:true }, geometry:{ type:'LineString', coordinates:s.hoverSide } });
      const data: GeoJSON.FeatureCollection<GeoJSON.LineString> = { type:'FeatureCollection', features };
      const source = map.getSource('frontage-sides-src') as GeoJSONSource | undefined;
      if (source) source.setData(data);
      else {
        map.addSource('frontage-sides-src', { type:'geojson', data });
        map.addLayer({ id:'frontage-sides', type:'line', source:'frontage-sides-src',
          filter:['==',['get','hover'],false], layout:{'line-cap':'round'},
          paint:{'line-color':'#087f83','line-width':5,'line-opacity':1} });
        map.addLayer({ id:'frontage-side-highlight', type:'line', source:'frontage-sides-src',
          filter:['==',['get','hover'],true], layout:{'line-cap':'round'},
          paint:{'line-color':'#0054b5','line-width':8,'line-opacity':1} });
      }
    };

    const addDataLayers = () => {
      const data = useApp.getState().data;
      if (!data || !loaded) {
        return;
      }
      const start = perfStart();
      const beforeId = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
      if (data.waterways && !map.getSource('water-src')) {
        map.addSource('water-src', { type: 'geojson', data: data.waterways });
        map.addLayer(
          {
            id: 'water-fill',
            type: 'fill',
            source: 'water-src',
            filter: ['==', ['geometry-type'], 'Polygon'],
            paint: { 'fill-color': '#2f7fc1', 'fill-opacity': ['case', ['==', ['get', 'covered'], true], 0.12, 0.35] },
          },
          beforeId,
        );
        map.addLayer(
          {
            id: 'water-line',
            type: 'line',
            source: 'water-src',
            filter: ['==', ['geometry-type'], 'LineString'],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#2f7fc1',
              'line-width': ['interpolate', ['exponential', 2], ['zoom'], 14, 1.5, 19, ['max', 4, ['*', ['coalesce', ['get', 'width'], 3], 4]]],
              'line-opacity': ['case', ['==', ['get', 'covered'], true], 0.3, 0.75],
              'line-dasharray': ['case', ['==', ['get', 'covered'], true], ['literal', [1, 1.5]], ['literal', [1, 0]]],
            },
          },
          beforeId,
        );
      }
      if (data.zones && !map.getSource('zones-src')) {
        map.addSource('zones-src', { type: 'geojson', data: data.zones });
        map.addLayer(
          { id: 'zones-fill', type: 'fill', source: 'zones-src', filter: ['==', ['get', 'zone'], 'ย.10'], paint: { 'fill-color': ['get', 'colour'], 'fill-opacity': 0.05 } },
          beforeId,
        );
        map.addLayer(
          {
            id: 'zones-line',
            type: 'line',
            source: 'zones-src',
            filter: ['==', ['get', 'zone'], 'ย.10'],
            paint: { 'line-color': ['get', 'colour'], 'line-width': 1.6, 'line-opacity': 0.75, 'line-dasharray': [3, 2] },
          },
          beforeId,
        );
      }
      if (data.roads && !map.getSource('roads-src')) {
        map.addSource('roads-src', { type: 'geojson', data: data.roads });
        map.addLayer(
          {
            id: 'frontage-roads',
            type: 'line',
            source: 'roads-src',
            filter: ['in', ['get', 'id'], ['literal', []]],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#142029', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 2, 19, 7], 'line-opacity': 0.28 },
          },
          beforeId,
        );
      }
      if (data.buildings && !map.getSource('ctx-buildings-src')) {
        lastContextDetail = effectiveDetail();
        map.addSource('ctx-buildings-src', { type: 'geojson', data: data.buildings });
        map.addLayer({
          id: 'ctx-buildings',
          type: 'fill-extrusion',
          source: 'ctx-buildings-src',
          paint: {
            'fill-extrusion-color': effectiveDetail() ? detailedContext : plainContext,
            'fill-extrusion-color-transition': { duration: 0 },
            'fill-extrusion-opacity-transition': { duration: 0 },
            'fill-extrusion-height': ['get', 'h'],
            'fill-extrusion-base': ['get', 'min_h'],
            'fill-extrusion-opacity': contextOpacity(appliedQuality),
            'fill-extrusion-vertical-gradient': false,
          },
        });
      }
      updateFilters();
      perfEnd('map-data-layers', start);
    };

    const pushPlotToDraw = (plot: LngLat[] | null) => {
      if (!draw) return;
      const key = JSON.stringify(plot);
      if (key === lastFromDraw) return;
      lastFromDraw = key;
      draw.clear();
      if (plot && plot.length >= 3) {
        const ring = plot.map(roundPlotCoordinate);
        draw.addFeatures([
          {
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
            properties: { mode: 'polygon' },
          } as GeoJSONStoreFeatures,
        ]);
      }
      draw.setMode('static');
      mapCtl.setMode('idle');
    };

    const setupDraw = () => {
      const validation = drawValidation(message => useApp.getState().setDrawMessage(message));
      draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [
          new TerraDrawPolygonMode({
            validation: (f) => validation(f),
            styles: {
              fillColor: PLOT_COLOUR,
              fillOpacity: 0.12,
              outlineColor: PLOT_COLOUR,
              outlineWidth: 2,
              closingPointColor: '#ffffff',
              closingPointOutlineColor: PLOT_COLOUR,
              closingPointWidth: 5,
              closingPointOutlineWidth: 2,
            },
          }),
          new TerraDrawSelectMode({
            // Delete removes the entire selected feature, not a corner.
            // Leave plot removal to Clear; right-click corner removal still works.
            keyEvents: null,
            flags: plotEditFlags(validation),
            styles: {
              selectedPolygonColor: PLOT_COLOUR,
              selectedPolygonFillOpacity: 0.12,
              selectedPolygonOutlineColor: PLOT_COLOUR,
              selectedPolygonOutlineWidth: 2,
              selectionPointColor: '#ffffff',
              selectionPointOutlineColor: PLOT_COLOUR,
              selectionPointWidth: 5,
              selectionPointOutlineWidth: 2,
              midPointColor: PLOT_COLOUR,
              midPointOutlineColor: '#ffffff',
              midPointWidth: 3,
              midPointOutlineWidth: 1,
            },
          }),
        ],
      });
      draw.start();
      draw.setMode('static');

      const readPlot = (): LngLat[] | null => {
        const f = draw!.getSnapshot().find((x) => x.geometry.type === 'Polygon');
        if (!f) return null;
        const ring = (f.geometry.coordinates as number[][][])[0].map(roundPlotCoordinate);
        if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
        return ring.length >= 3 ? ring : null;
      };

      // While a corner is dragged the shape is sent at most once per frame (the worker channel keeps
      // only the latest while it is busy); when the drag ends the final shape goes out at once.
      let raf = 0;
      const commit = (edit = true) => {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        const plot = readPlot();
        if (!plot || sameDrawnPlot(useApp.getState().plot, plot)) return;
        lastFromDraw = JSON.stringify(plot);
        useApp.getState().setPlot(plot, { now: true, edit });
      };
      draw.on('change', () => {
        if (draw!.getMode() !== 'select') return;
        if (!raf) raf = requestAnimationFrame(() => commit());
      });
      draw.on('finish', (id, ctx) => {
        if (draw!.getMode() === 'select' && ctx?.action !== 'draw') {
          commit();
        } else if (draw!.getMode() === 'polygon') {
          // Keep exactly one plot.
          const others = draw!.getSnapshot().filter((f) => f.id !== id).map((f) => f.id!);
          if (others.length) draw!.removeFeatures(others);
          commit(false);
          draw!.setMode('select');
          draw!.selectFeature(id);
          mapCtl.setMode('edit');
        }
      });
    };

    mapCtl.startDraw = () => {
      if (!draw) return;
      releaseFit();
      map.stop();
      useApp.getState().setDrawMessage(null);
      void ensureOverlay();
      draw.setMode('polygon');
      mapCtl.setMode('draw');
    };
    mapCtl.cancelDraw = () => {
      // Drop the half-drawn shape and put the current plot back.
      lastFromDraw = '';
      const plot = useApp.getState().plot;
      if (draw) {
        draw.clear();
        draw.setMode('static');
      }
      if (plot) pushPlotToDraw(plot);
      useApp.getState().setDrawMessage(null);
      mapCtl.setMode('idle');
    };
    mapCtl.finishEdit = () => {
      draw?.setMode('static');
      mapCtl.setMode('idle');
    };
    mapCtl.startEdit = () => {
      if (!draw) return;
      if (mapCtl.mode === 'edit') return mapCtl.finishEdit();
      releaseFit();
      map.stop();
      const f = draw.getSnapshot().find((x) => x.geometry.type === 'Polygon');
      draw.setMode('select');
      if (f) draw.selectFeature(f.id!);
      mapCtl.setMode('edit');
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.getElementById('root')?.inert || mapCtl.mode === 'idle') return;
      // Escape inside a form control belongs to that control, not to the drawing.
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      e.preventDefault();
      e.stopPropagation();
      if (mapCtl.mode === 'draw') mapCtl.cancelDraw();
      else mapCtl.finishEdit();
    };
    window.addEventListener('keydown', onEscape, true);
    mapCtl.clear = () => {
      if (draw) {
        draw.clear();
        draw.setMode('static');
      }
      lastFromDraw = JSON.stringify(null);
      mapCtl.setMode('idle');
      useApp.getState().setPlot(null);
    };
    // Reframe once on plot placement and once its matching result arrives.
    // A layout change can refine the fit until the user takes over the camera.
    const requestFit = (animate = false) => {
      if (!loaded || !ownedPlot) return;
      animateFit ||= animate;
      if (frameRequest) return;
      frameRequest = requestAnimationFrame(() => {
        frameRequest = 0;
        const animate = animateFit;
        animateFit = false;
        const s = useApp.getState();
        if (!ownedPlot || s.plot !== ownedPlot) return;
        if (map.isMoving() && !plotFit) { releaseFit(); return; }
        const container = map.getContainer();
        const width = container.clientWidth, height = container.clientHeight;
        // Preserve the shared drawing buffer unless the layout really changed.
        resetQuality();
        if (canvasWidth !== width || canvasHeight !== height) {
          const start = perfStart();
          map.resize({ plotFit: true });
          perfEnd('fit-layout-resize', start);
        }
        const ready = s.inputVersion === s.resultVersion && !!s.result;
        const volumeHeight = ready ? envelopeHeight(s.result, s.regime, s.showMassing ? s.design : undefined) : 0;
        const camera = plotCamera(ownedPlot, volumeHeight,
          { width, height }, fitBearing, map.getVerticalFieldOfView(), window.innerWidth < 900, map.getMaxZoom(), fitTop ? 0 : undefined,
          useSun.getState().on ? 314 : 0); // 288 px panel + right margin + breathing room
        if (!camera) return;
        lastFitWidth = width;
        lastFitHeight = height;
        framedResult ||= ready;
        lastFitVolumeHeight = volumeHeight;
        const start = perfStart();
        map.easeTo({ ...camera, duration: animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 280 : 0 }, { plotFit: true });
        perfEnd('fit-plot', start);
      });
    };
    const beginFit = (p: LngLat[] | null, top = false, animate = true, bearing = map.getBearing()) => {
      releaseFit();
      if (p && loaded && map.isMoving()) map.stop();
      ownedPlot = p;
      automaticFit = !!p;
      fitTop = top;
      fitBearing = bearing;
      framedResult = false;
      lastFitWidth = lastFitHeight = 0;
      requestFit(animate);
    };
    mapCtl.fitPlot = (p, animate = true) => {
      if (p !== useApp.getState().plot) return;
      // Framing during a view turn completes the intended orientation.
      const target = turningTo && map.isMoving() ? turningTo : null;
      const top = ownedPlot ? fitTop : (target?.pitch ?? map.getPitch()) === 0;
      const bearing = ownedPlot ? fitBearing : target?.bearing ?? map.getBearing();
      turningTo = null;
      beginFit(p, top, animate, bearing);
      automaticFit = false;
    };
    mapCtl.setView = (view) => {
      const autoPlot = ownedPlot;
      const target = { pitch: view === 'top' ? 0 : START.pitch, bearing: view === 'top' ? 0 : START.bearing };
      if (autoPlot) {
        beginFit(autoPlot, view === 'top', true, target.bearing);
        automaticFit = false;
        turningTo = null;
        return;
      }
      releaseFit();
      map.stop();
      turningTo = target;
      map.easeTo({
        ...target,
        roll: 0,
        duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280,
      });
    };

    const ensureOverlay = async () => {
      if (overlay || overlayLoading || disposed || graphicsLost) return;
      overlayLoading = true;
      const preloadStart = perfStart();
      try {
        const [deck, layers] = await Promise.all([import('@deck.gl/maplibre'), import('./layers')]);
        perfEnd('renderer-import', preloadStart);
        if (disposed || graphicsLost) return;
        const attachStart = perfStart();
        layerModule = layers;
        overlay = new deck.MapLibreOverlay({
          interleaved: true,
          layers: [],
          getCursor: ({ isHovering, isDragging }) => (isDragging ? 'grabbing' : isHovering ? 'pointer' : ''),
          onAfterRender: () => {
            if (!pendingEnvelope) return;
            pendingEnvelope = false;
            rendered += 1;
            document.body.dataset.envelopeVersion = String(rendered);
            performance.mark('envelope-rendered-' + rendered);
          },
        });
        map.addControl(overlay);
        perfEnd('renderer-attach', attachStart);
        performance.mark('volume-renderer-ready');
        refresh();
      } catch {
        if (!disposed) useApp.getState().setDrawMessage('The 3D volume could not load. The study numbers still work; reload to retry the map.');
      } finally { overlayLoading = false; }
    };

    const layout = new ResizeObserver(() => {
      const c = map.getContainer();
      if (automaticFit && ownedPlot && (c.clientWidth !== lastFitWidth || c.clientHeight !== lastFitHeight)) requestFit();
    });
    layout.observe(el.current);

    map.on('load', () => {
      if (graphicsLost) return;
      loaded = true;
      useApp.getState().setMapStatus('ready');
      window.clearTimeout(fallbackTimer);
      // Hide the basemap's own 3D buildings; ours are drawn from buildings.geojson.
      // Cool the basemap's warm paper so our plot, volume and schemes carry the colour.
      for (const l of map.getStyle().layers) {
        if (l.type === 'fill-extrusion') map.setLayoutProperty(l.id, 'visibility', 'none');
        else if (l.type === 'background') map.setPaintProperty(l.id, 'background-color', '#eef1f0');
      }
      originalLight = { anchor: 'viewport', position: [1.15, 210, 30], color: '#ffffff', intensity: .5, ...map.getLight() };
      addDataLayers();
      // Start the compact (small-screen) attribution collapsed; the (i) button opens it.
      el.current?.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact')?.classList.remove('maplibregl-compact-show');
      setupDraw();
      pushPlotToDraw(useApp.getState().plot);
      // Shared links can set the plot before the map has loaded.
      if (ownedPlot) requestFit(true);
      updateFrontage();
      refresh();
      if (!document.body.dataset.mapReady) {
        document.body.dataset.mapReady = '1';
        performance.mark('map-ready');
      }
      // Keep the initial entry lean, but overlap renderer loading with the user's first drawing.
      void ensureOverlay();
    });

    if (!restoredView) {
      const saved = autoView?.plot === initialPlot ? autoView : null;
      beginFit(initialPlot, saved?.top ?? false, true, saved?.bearing ?? map.getBearing());
    }
    const unsub = useApp.subscribe((s, prev) => {
      if (s.data !== prev.data) addDataLayers();
      if (s.site !== prev.site) updateFilters();
      if (s.plot !== prev.plot) {
        // Corner edits follow the user's view; finishing a newly drawn plot is a placement.
        const cornerEdit = s.plotPlacement === prev.plotPlacement && mapCtl.mode === 'edit' && JSON.stringify(s.plot) === lastFromDraw;
        if (cornerEdit) releaseFit();
        else beginFit(s.plot);
        pushPlotToDraw(s.plot);
      } else if (s.inputVersion !== prev.inputVersion && s.data === prev.data) {
        // A rule/assumption edit takes precedence over any pending automatic frame.
        releaseFit();
        if (plotFit) map.stop();
      } else if (ownedPlot) {
        const selection = s.result === prev.result && (s.regime !== prev.regime || s.design !== prev.design || s.showMassing !== prev.showMassing);
        if (selection) automaticFit = false;
        if ((selection || (automaticFit && !framedResult)) && s.result && s.resultVersion === s.inputVersion) {
          const height = envelopeHeight(s.result, s.regime, s.showMassing ? s.design : undefined);
          if (!framedResult || Math.abs(height - lastFitVolumeHeight) > .1) requestFit(true);
        }
      }
      if (s.plot !== prev.plot || s.result !== prev.result || s.hoverSide !== prev.hoverSide) updateFrontage();
      if (s.data !== prev.data || s.result !== prev.result || s.regime !== prev.regime || s.design !== prev.design || s.hoverRule !== prev.hoverRule || s.mapQuality !== prev.mapQuality) refresh();
    });

    // Sun study: redraw when its shadows arrive or it is switched off.
    const unsubSun = subscribeShadows(refresh);
    const unsubSunOn = useSun.subscribe((s, p) => {
      if (s.on !== p.on) {
        refresh();
        if (automaticFit && ownedPlot && window.innerWidth >= 900) requestFit(true);
      }
    });

    return () => {
      disposed = true;
      const plot = useApp.getState().plot;
      // A mount that is torn down before load must not erase the saved view.
      if (loaded) {
        const target = turningTo && map.isMoving() ? turningTo : null;
        manualView = plot && !automaticFit ? { plot, camera: {
          center: [map.getCenter().lng, map.getCenter().lat], zoom: map.getZoom(),
          pitch: target?.pitch ?? map.getPitch(), bearing: target?.bearing ?? map.getBearing(), roll: map.getRoll(),
        } } : null;
        autoView = automaticFit && ownedPlot === plot && plot ? { plot, top: fitTop, bearing: fitBearing } : null;
      }
      releaseFit();
      if (qualityFrame) cancelAnimationFrame(qualityFrame);
      window.removeEventListener('keydown', onEscape, true);
      layout.disconnect();
      unsub();
      unsubSun();
      unsubSunOn();
      window.clearTimeout(fallbackTimer);
      try {
        draw?.stop();
      } catch {
        /* map already gone */
      }
      map.remove();
      if (window.__app.map === map) delete window.__app.map;
    };
  }, []);

  if (error) {
    return (
      <div className="flex h-full items-center justify-center overflow-y-auto bg-[var(--c-ground)] p-3" role="alert">
        <div className="card max-w-sm p-3 text-sm leading-relaxed text-[var(--c-ink)]">
          <p className="mb-1 font-semibold">The 3D map can't start here</p>
          <p className="text-[var(--c-muted)]">{error}</p>
          <p className="mt-2 text-[var(--c-muted)]">Try the example plot or open a shared link to study the rules and schemes without the map.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full" data-testid="map" />
      {contextLost && <div data-testid="webgl-context-notice" role="alert" className="absolute inset-0 z-10 grid place-content-center bg-[var(--c-ground)] p-3">
        <div className="card max-w-sm p-3 text-sm">
          <p>The 3D map lost its graphics connection. The study numbers are still available. Reload the page to recover the map.</p>
          <button className="btn mt-2" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      </div>}
      {!contextLost && mapStatus === 'loading' && <div className="pointer-events-none absolute inset-0 grid place-content-center bg-[var(--c-ground)] text-sm" role="status">Loading the 3D map…</div>}


    </div>
  );
}
