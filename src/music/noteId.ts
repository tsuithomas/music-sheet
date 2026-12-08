// Note ID assignment for stable identification

/**
 * Assign deterministic IDs to all pitched notes in a MusicXML document.
 * Uses setAttribute('id', ...) because Element.id is not serialized in XML DOM.
 * Format: m{measureNumber}-p{partIndex}-n{noteIndex}
 */
export function assignNoteIds(xmlString: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'text/xml');

  const parts = doc.querySelectorAll('part');
  parts.forEach((part, partIndex) => {
    const measures = part.querySelectorAll('measure');
    let noteIndex = 0;

    const measureNumbers: Map<string, number> = new Map();

    measures.forEach((measure, measureIdx) => {
      const rawNumber = measure.getAttribute('number') || String(measureIdx + 1);
      const existingCount = measureNumbers.get(rawNumber) || 0;
      measureNumbers.set(rawNumber, existingCount + 1);
      const measureNumber = existingCount > 0 ? `${rawNumber}_${existingCount}` : rawNumber;

      const notes = measure.querySelectorAll('note');
      notes.forEach(note => {
        if (!note.getAttribute('id')) {
          note.setAttribute('id', `m${measureNumber}-p${partIndex}-n${noteIndex}`);
        }
        noteIndex++;
      });
    });
  });

  return new XMLSerializer().serializeToString(doc);
}

/**
 * Toggle a note ID in a set
 */
export function toggleNoteId(ids: Set<string>, id: string): Set<string> {
  const newIds = new Set(ids);
  if (newIds.has(id)) {
    newIds.delete(id);
  } else {
    newIds.add(id);
  }
  return newIds;
}
