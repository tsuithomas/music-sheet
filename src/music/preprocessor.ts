// MusicXML preprocessor for octave down, line breaks, and pitch extraction
import { assignNoteIds } from './noteId';
import { MeasuresPerRow } from '../types';

/**
 * Apply octave down to selected notes
 */
export function applyOctaveDown(xmlString: string, ids: Set<string>): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'text/xml');

  const notes = doc.querySelectorAll('note');
  notes.forEach(note => {
    const id = note.getAttribute('id');
    if (id && ids.has(id)) {
      const octave = note.querySelector('pitch > octave');
      if (octave) {
        const currentOctave = parseInt(octave.textContent || '4', 10);
        octave.textContent = String(Math.max(1, currentOctave - 1));
      }
    }
  });

  return new XMLSerializer().serializeToString(doc);
}

/**
 * Remove existing system/page breaks
 */
function clearBreaks(doc: Document): void {
  const printElements = doc.querySelectorAll('print');
  printElements.forEach(print => {
    print.parentNode?.removeChild(print);
  });

  const barlines = doc.querySelectorAll('barline');
  barlines.forEach(barline => {
    barline.removeAttribute('break');
  });
}

/**
 * Apply line breaks (measures per row)
 */
export function applyLineBreaks(xmlString: string, mpr: MeasuresPerRow): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'text/xml');

  clearBreaks(doc);

  if (mpr === 'Auto') {
    return new XMLSerializer().serializeToString(doc);
  }

  const measuresPerRow = parseInt(mpr, 10);
  if (isNaN(measuresPerRow) || measuresPerRow < 1) {
    return new XMLSerializer().serializeToString(doc);
  }

  const parts = doc.querySelectorAll('part');
  parts.forEach(part => {
    const measures = part.querySelectorAll('measure');
    measures.forEach((measure, index) => {
      if (index > 0 && index % measuresPerRow === 0) {
        let printEl = measure.querySelector('print');
        if (!printEl) {
          printEl = doc.createElement('print');
          measure.insertBefore(printEl, measure.firstChild);
        }
        printEl.setAttribute('new-system', 'yes');
      }
    });
  });

  return new XMLSerializer().serializeToString(doc);
}

/**
 * Extract map of noteId -> written pitch string (e.g. "F#4", "Bb4")
 * from preprocessed MusicXML (after octave-down has been applied).
 */
export function extractNotePitches(xmlString: string): Record<string, string> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'text/xml');
  const map: Record<string, string> = {};

  const notes = doc.querySelectorAll('note');
  notes.forEach(note => {
    const id = note.getAttribute('id');
    if (!id) return;
    const pitch = note.querySelector('pitch');
    if (!pitch) return;

    const step = pitch.querySelector('step')?.textContent?.trim();
    const octave = pitch.querySelector('octave')?.textContent?.trim();
    const alterText = pitch.querySelector('alter')?.textContent?.trim();

    if (!step || !octave) return;

    let alterStr = '';
    if (alterText === '1') alterStr = '#';
    else if (alterText === '-1') alterStr = 'b';
    else if (alterText === '2') alterStr = '##';
    else if (alterText === '-2') alterStr = 'bb';

    map[id] = `${step.toUpperCase()}${alterStr}${octave}`;
  });

  return map;
}

export interface PreprocessOptions {
  measuresPerRow: MeasuresPerRow;
  octaveDownNoteIds: Set<string>;
}

/**
 * Full preprocessing pipeline
 */
export function preprocess(xmlString: string, opts: PreprocessOptions): string {
  let result = assignNoteIds(xmlString);

  if (opts.octaveDownNoteIds.size > 0) {
    result = applyOctaveDown(result, opts.octaveDownNoteIds);
  }

  result = applyLineBreaks(result, opts.measuresPerRow);

  return result;
}
