// Verovio wrapper for rendering sheet music and extracting playback timemaps.
// The ~7 MB WASM engine is loaded with dynamic import() so the library view
// appears immediately and the engine is fetched only when a score is opened.
import { MeasuresPerRow } from '../types';
import { semitonesToInterval } from './transpose';

export interface TimemapEntry {
  qstamp: number;
  tstamp: number;
  on?: string[];
  off?: string[];
  restsOn?: string[];
  restsOff?: string[];
  measureOn?: string;
  tempo?: number;
}

export interface VerovioInstance {
  setOptions: (options: Record<string, unknown>) => void;
  loadData: (data: string) => boolean;
  getPageCount: () => number;
  renderToSVG: (pageNo?: number, xmlDeclaration?: boolean) => string;
  renderToTimemap: (options?: Record<string, unknown>) => TimemapEntry[];
  getElementAttr: (xmlId: string) => Record<string, string>;
  getMIDIValuesForElement: (xmlId: string) => {
    duration?: number;
    pitch?: number;
    time?: number;
  };
  getTimeForElement: (xmlId: string) => number;
  getVersion: () => string;
}

let toolkitPromise: Promise<VerovioInstance> | null = null;

/**
 * Initialize bundled Verovio WASM toolkit (singleton, offline-capable)
 */
export function initVerovio(): Promise<VerovioInstance> {
  if (!toolkitPromise) {
    toolkitPromise = (async () => {
      const [{ default: createVerovioModule }, { VerovioToolkit }] = await Promise.all([
        import('verovio/wasm'),
        import('verovio/esm'),
      ]);
      const VerovioModule = await createVerovioModule();
      const tk = new VerovioToolkit(VerovioModule) as VerovioInstance;
      tk.setOptions({
        breaks: 'auto',
        font: 'Leipzig',
        adjustPageHeight: true,
        svgViewBox: true,
      });
      return tk;
    })().catch(err => {
      // Allow a retry (e.g. after a network hiccup) instead of caching the failure
      toolkitPromise = null;
      throw err;
    });
  }
  return toolkitPromise;
}

export interface LayoutConfig {
  pageWidth: number;
  scale: number;
}

/**
 * Compute responsive Verovio pageWidth and scale from container pixel width
 */
export function computeLayout(containerWidth: number): LayoutConfig {
  const safeWidth = Math.max(320, containerWidth);
  const scale = safeWidth < 640 ? 36 : safeWidth < 1024 ? 42 : 46;
  const pageWidth = Math.round(((safeWidth - 32) * 100) / scale);
  return {
    pageWidth: Math.max(900, Math.min(2600, pageWidth)),
    scale,
  };
}

/**
 * Render all pages of a MusicXML document to an array of SVG strings
 */
export function renderPagesToSvg(
  tk: VerovioInstance,
  xml: string,
  opts: {
    containerWidth?: number;
    transpose?: number;
    measuresPerRow?: MeasuresPerRow;
    zoom?: number;
  } = {}
): string[] {
  const baseLayout = computeLayout(
    opts.containerWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1024)
  );
  const zoom = opts.zoom ?? 1;
  const scale = Math.max(25, Math.min(75, Math.round(baseLayout.scale * zoom)));
  const pageWidth = Math.max(
    800,
    Math.round(((Math.max(320, opts.containerWidth ?? 1024) - 32) * 100) / scale)
  );

  const breaks = opts.measuresPerRow && opts.measuresPerRow !== 'Auto' ? 'line' : 'auto';
  const transposeInterval = semitonesToInterval(opts.transpose ?? 0);

  tk.setOptions({
    breaks,
    font: 'Leipzig',
    svgViewBox: true,
    adjustPageHeight: true,
    pageWidth,
    pageHeight: 6000,
    pageMarginTop: 40,
    pageMarginBottom: 40,
    pageMarginLeft: 40,
    pageMarginRight: 40,
    scale,
    transpose: transposeInterval,
  });

  const loaded = tk.loadData(xml);
  if (!loaded) {
    throw new Error('Verovio could not parse this MusicXML score.');
  }

  const pageCount = tk.getPageCount();
  if (pageCount <= 0) {
    throw new Error('No pages rendered from this MusicXML score.');
  }

  const pages: string[] = [];
  for (let p = 1; p <= pageCount; p++) {
    pages.push(tk.renderToSVG(p, false));
  }
  return pages;
}

/**
 * Extract initial time signature and tempo from MusicXML
 */
export function extractScoreMusicInfo(xml: string): {
  beats: number;
  beatType: number;
  tempo: number;
} {
  const beatsMatch = xml.match(/<time[^>]*>[\s\S]*?<beats>(\d+)<\/beats>/i);
  const beatTypeMatch = xml.match(/<time[^>]*>[\s\S]*?<beat-type>(\d+)<\/beat-type>/i);
  const soundTempoMatch = xml.match(/<sound[^>]*tempo="(\d+(?:\.\d+)?)"/i);
  const perMinMatch = xml.match(/<per-minute>(\d+(?:\.\d+)?)<\/per-minute>/i);

  const beats = beatsMatch ? parseInt(beatsMatch[1], 10) : 4;
  const beatType = beatTypeMatch ? parseInt(beatTypeMatch[1], 10) : 4;
  const rawTempo = soundTempoMatch
    ? Math.round(parseFloat(soundTempoMatch[1]))
    : perMinMatch
      ? Math.round(parseFloat(perMinMatch[1]))
      : 100;

  return {
    beats: [2, 3, 4, 6].includes(beats) ? beats : 4,
    beatType: [4, 8].includes(beatType) ? beatType : 4,
    tempo: Math.max(40, Math.min(220, rawTempo)),
  };
}
