// Catalog filtering
import { CatalogEntry, Level, SongType, Ensemble } from '../types';

export interface FilterOptions {
  levels?: Level[];
  songTypes?: SongType[];
  ensembles?: Ensemble[];
  search?: string;
}

/**
 * Filter catalog entries based on criteria
 */
export function filterCatalog(entries: CatalogEntry[], options: FilterOptions): CatalogEntry[] {
  return entries.filter(entry => {
    if (options.levels && options.levels.length > 0) {
      if (!options.levels.includes(entry.level)) {
        return false;
      }
    }

    if (options.songTypes && options.songTypes.length > 0) {
      if (!options.songTypes.includes(entry.songType)) {
        return false;
      }
    }

    if (options.ensembles && options.ensembles.length > 0) {
      if (!options.ensembles.includes(entry.ensemble)) {
        return false;
      }
    }

    if (options.search && options.search.trim()) {
      const searchLower = options.search.toLowerCase().trim();
      const titleMatch = entry.title.toLowerCase().includes(searchLower);
      const notesMatch = entry.notes.toLowerCase().includes(searchLower);
      const typeMatch = entry.songType.toLowerCase().includes(searchLower);
      const keyMatch = entry.defaultKey.toLowerCase().includes(searchLower);
      if (!titleMatch && !notesMatch && !typeMatch && !keyMatch) {
        return false;
      }
    }

    return true;
  });
}
