// Catalog loading and validation
import {
  CatalogEntry,
  DEFAULT_CATALOG_ENTRY,
  Level,
  SongType,
  Ensemble,
  LEVELS,
  SONG_TYPES,
  ENSEMBLES,
} from '../types';

/**
 * Validate and sanitize a single catalog entry
 */
export function sanitizeEntry(entry: unknown, index: number): CatalogEntry | null {
  if (!entry || typeof entry !== 'object') {
    console.warn(`Entry ${index}: invalid entry, skipped`);
    return null;
  }

  const e = entry as Record<string, unknown>;

  if (!e.id || typeof e.id !== 'string') {
    console.warn(`Entry ${index}: missing id, skipped`);
    return null;
  }
  if (!e.title || typeof e.title !== 'string') {
    console.warn(`Entry ${index}: missing title, skipped`);
    return null;
  }
  if (!e.file || typeof e.file !== 'string') {
    console.warn(`Entry ${index}: missing file, skipped`);
    return null;
  }

  const levelValue = e.level as string;
  const level: Level = LEVELS.includes(levelValue as Level)
    ? (levelValue as Level)
    : DEFAULT_CATALOG_ENTRY.level;

  // Support both new `songType` and legacy `style` field
  const rawType = (e.songType ?? e.style) as string;
  const songType: SongType = SONG_TYPES.includes(rawType as SongType)
    ? (rawType as SongType)
    : DEFAULT_CATALOG_ENTRY.songType;

  const ensembleValue = e.ensemble as string;
  const ensemble: Ensemble = ENSEMBLES.includes(ensembleValue as Ensemble)
    ? (ensembleValue as Ensemble)
    : DEFAULT_CATALOG_ENTRY.ensemble;

  return {
    id: e.id,
    title: e.title,
    file: e.file,
    level,
    songType,
    ensemble,
    defaultKey: (e.defaultKey as string) || DEFAULT_CATALOG_ENTRY.defaultKey,
    notes: typeof e.notes === 'string' ? e.notes : DEFAULT_CATALOG_ENTRY.notes,
  };
}

/**
 * Load catalog from JSON file
 */
export async function loadCatalog(baseUrl: string = './'): Promise<CatalogEntry[]> {
  const response = await fetch(`${baseUrl}catalog.json`);

  if (!response.ok) {
    throw new Error(`Failed to load catalog: ${response.status} ${response.statusText}`);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch (e) {
    throw new Error(`Invalid catalog JSON: ${e instanceof Error ? e.message : 'unknown error'}`);
  }

  if (!Array.isArray(data)) {
    throw new Error('Catalog must be an array');
  }

  return data
    .map((entry, index) => sanitizeEntry(entry, index))
    .filter((entry): entry is CatalogEntry => entry !== null);
}
