// Catalog generation core functions

/**
 * Simple XML parser for extracting metadata from MusicXML
 */
function parseXmlSimple(xmlString) {
  const getElementText = (xml, tagName) => {
    const regex = new RegExp(`<${tagName}[^>]*>([^<]*)</${tagName}>`, 'i');
    const match = xml.match(regex);
    return match ? decodeXmlEntities(match[1].trim()) : null;
  };

  return {
    getWorkTitle: () => getElementText(xmlString, 'work-title'),
    getMovementTitle: () => getElementText(xmlString, 'movement-title'),
    getCreators: () => {
      const matches = [...xmlString.matchAll(/<creator[^>]*>([^<]*)<\/creator>/gi)];
      return matches
        .map(m => decodeXmlEntities(m[1].trim()))
        .filter(c => c && c.toLowerCase() !== 'as printed');
    },
    getKeySignature: () => {
      const keyBlock = xmlString.match(/<key[^>]*>[\s\S]*?<\/key>/i);
      if (!keyBlock) return { fifths: null, mode: 'major' };
      const fifthsMatch = keyBlock[0].match(/<fifths>([^<]+)<\/fifths>/i);
      const modeMatch = keyBlock[0].match(/<mode>([^<]+)<\/mode>/i);
      return {
        fifths: fifthsMatch ? parseInt(fifthsMatch[1].trim(), 10) : null,
        mode: modeMatch ? modeMatch[1].trim().toLowerCase() : 'major',
      };
    },
    getPartCount: () => {
      const parts = xmlString.match(/<score-part\b[^>]*>/gi);
      return parts ? parts.length : 1;
    },
    getMeasureCount: () => {
      const partMatch = xmlString.match(/<part\b[^>]*>[\s\S]*?<\/part>/i);
      const target = partMatch ? partMatch[0] : xmlString;
      const measures = target.match(/<measure\b/gi);
      return measures ? measures.length : 0;
    },
    getPitchRange: () => {
      const stepSemis = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
      const semiNames = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
      let minSemi = Infinity;
      let maxSemi = -Infinity;

      const regex = /<pitch>[\s\S]*?<step>([A-G])<\/step>(?:[\s\S]*?<alter>(-?\d+)<\/alter>)?[\s\S]*?<octave>(\d+)<\/octave>[\s\S]*?<\/pitch>/gi;
      for (const m of xmlString.matchAll(regex)) {
        const step = m[1].toUpperCase();
        const alter = m[2] ? parseInt(m[2], 10) : 0;
        const octave = parseInt(m[3], 10);
        const semi = octave * 12 + stepSemis[step] + alter;
        if (semi < minSemi) minSemi = semi;
        if (semi > maxSemi) maxSemi = semi;
      }

      if (!Number.isFinite(minSemi) || !Number.isFinite(maxSemi)) {
        return null;
      }

      const format = s => `${semiNames[((s % 12) + 12) % 12]}${Math.floor(s / 12)}`;
      return {
        minSemi,
        maxSemi,
        minLabel: format(minSemi),
        maxLabel: format(maxSemi),
        label: `${format(minSemi)}–${format(maxSemi)}`,
      };
    },
    getCredits: () => {
      const matches = xmlString.match(/<credit-words[^>]*>([^<]*)<\/credit-words>/gi) || [];
      return matches.map(m => decodeXmlEntities(m.replace(/<[^>]+>/g, '').trim()));
    },
  };
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/**
 * Convert string to URL-friendly slug
 */
export function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Generate unique ID with numeric suffix if collision
 */
export function uniqueId(baseId, existingIds) {
  // Non-Latin titles (e.g. Chinese) slugify to "", so fall back to a stable prefix
  const base = slugify(baseId) || 'song';
  let id = base;
  let counter = 0;
  while (existingIds.has(id)) {
    counter++;
    id = `${base}-${counter}`;
  }
  existingIds.add(id);
  return id;
}

/**
 * Extract title from filename, removing extension and source markers
 */
export function titleFromFileName(fileName) {
  let name = fileName.replace(/\.musicxml\.xml$/i, '.musicxml');
  name = name.replace(/\.(musicxml|mxl|xml)$/i, '');
  // Remove scan/source markers like (IMG_0542_mvt3), (PHOTO-...), (YouTube), (ca215077)
  name = name.replace(/\s*\((?:IMG_[^)]*|PHOTO-[^)]*|YouTube|ca[0-9a-f]+)\)\s*/gi, ' ');
  // Restore apostrophe in names like Gabriel_s Oboe
  name = name.replace(/([a-zA-Z])_s\b/g, "$1's");
  name = name.trim().replace(/\s+/g, ' ');
  return name;
}

/**
 * Convert MusicXML fifths (-7 to +7) and mode to key name
 */
export function fifthsToKeyName(fifths, mode = 'major') {
  if (fifths === null || fifths === undefined || Number.isNaN(fifths)) {
    return 'C major';
  }

  const majorMap = {
    '-7': 'Cb major',
    '-6': 'Gb major',
    '-5': 'Db major',
    '-4': 'Ab major',
    '-3': 'Eb major',
    '-2': 'Bb major',
    '-1': 'F major',
    '0': 'C major',
    '1': 'G major',
    '2': 'D major',
    '3': 'A major',
    '4': 'E major',
    '5': 'B major',
    '6': 'F# major',
    '7': 'C# major',
  };

  const minorMap = {
    '-7': 'Ab minor',
    '-6': 'Eb minor',
    '-5': 'Bb minor',
    '-4': 'F minor',
    '-3': 'C minor',
    '-2': 'G minor',
    '-1': 'D minor',
    '0': 'A minor',
    '1': 'E minor',
    '2': 'B minor',
    '3': 'F# minor',
    '4': 'C# minor',
    '5': 'G# minor',
    '6': 'D# minor',
    '7': 'A# minor',
  };

  const key = String(fifths);
  if (mode === 'minor') {
    return minorMap[key] || 'A minor';
  }
  return majorMap[key] || 'C major';
}

/**
 * Detect ensemble from MusicXML part count and title
 */
export function detectEnsemble(title, partCount = 1) {
  if (partCount >= 3) return 'Trio';
  if (partCount === 2) return 'Duet';

  const lowerTitle = title.toLowerCase();
  if (lowerTitle.includes('trio') || lowerTitle.includes('三重奏')) {
    return 'Trio';
  }
  if (lowerTitle.includes('duet') || lowerTitle.includes('二重奏')) {
    return 'Duet';
  }
  return 'Solo';
}

/**
 * Classify songType from filename, title, and creators
 */
export function classifySongType(fileName, title, creators = []) {
  const text = `${fileName} ${title} ${creators.join(' ')}`.toLowerCase();

  // Unknown / Unidentified pieces
  if (/\bunknown\b/.test(text)) {
    return 'Other';
  }

  // Christmas / Holiday
  if (
    /deck the hall|joy to the world|o holy night|o little town of bethlehem|silent night|the first noel|we wish you a merry christmas/.test(
      text
    )
  ) {
    return 'Christmas';
  }

  // Hymn / Sacred / Worship
  if (
    /amazing grace|as the deer|battle hymn|how great thou art|in christ alone|share my yoke|swing low sweet chariot/.test(
      text
    )
  ) {
    return 'Hymn';
  }

  // Film & Anime Soundtrack
  if (
    /gabriel'?s oboe|morricone|my heart will go on|james horner|totoro|hisaishi|evangelion|cruel angel|raiders march|jurassic park|john williams|les mis|people sing|sch[oö]nberg|somewhere over the rainbow|harold arlen/.test(
      text
    )
  ) {
    return 'Film & Anime';
  }

  // Jazz / Swing / Light Jazz
  if (
    /in the mood|joe garland|pam wedgwood|call it a day|come dance with me|summer nights|survivor|jazz/.test(
      text
    )
  ) {
    return 'Jazz';
  }

  // Pop Music
  if (
    /a thousand years|christina perri|you raise me up|rolf lovland|spanish flea|herb alpert|tequila sunrise|la bamba/.test(
      text
    )
  ) {
    return 'Pop Music';
  }

  // Practice Song / Etudes / Graded Studies / Bugle Calls
  if (
    /etude|study|wohlfahrt|hohmann|canon dance|g5a7|abrsm|dino display|geared up|jumping jack rap|five a day|dave mckeown|four notes|assembly|call to the colours|reveille|bugle call|skipping along|the turkey/.test(
      text
    )
  ) {
    return 'Practice Song';
  }

  // Classical Repertoire
  if (
    /mendelssohn|symphony|andante|bizet|carmen|chanson boheme|tchaikovsky|sugar plum|hungarian dance|donizetti|il furioso|rossini|cenerentola|bartok|william walton|the silent lake/.test(
      text
    )
  ) {
    return 'Classic';
  }

  // Folk & Patriotic / Traditional / Anthems / Marches
  if (
    /america, the beautiful|anthem of the ussr|star spangled banner|caisson song|french folk|gaily the troubadour|home on the range|old english song|santa lucia|scarborough fair|el torero|school song/.test(
      text
    )
  ) {
    return 'Folk & Patriotic';
  }

  return 'Other';
}

/**
 * Estimate playing level (Beginner / Intermediate / Advanced)
 * Based on grade markings, written trumpet high note, key complexity, and length
 */
export function estimateLevel(fileName, title, creators, range, measures, fifths) {
  const text = `${fileName} ${title} ${creators.join(' ')}`.toLowerCase();

  // Explicit ABRSM / exam grade hints
  if (/abrsm grade 2|grade 1|grade 2/.test(text)) return 'Beginner';
  if (/g5a7|grade 5/.test(text)) return 'Intermediate';
  if (/concert etude|chanson boheme|carmen|evangelion|cruel angel/.test(text)) return 'Advanced';

  // Bugle calls & short beginner studies
  if (/bugle call|four notes|assembly|call to the colours|old english song|french folk|little study|gaily the troubadour|home on the range|skipping along/.test(text)) {
    return 'Beginner';
  }

  // Written pitch heuristics (MIDI-like: C5 = 60, G5 = 67, A5 = 69, Bb5 = 70, C6 = 72)
  const maxSemi = range ? range.maxSemi : 60;
  const absFifths = fifths !== null && fifths !== undefined ? Math.abs(fifths) : 0;

  if (maxSemi >= 71 || (maxSemi >= 69 && measures >= 40)) {
    return 'Advanced';
  }
  if (maxSemi >= 66 || absFifths >= 3 || measures >= 35) {
    return 'Intermediate';
  }
  return 'Beginner';
}

/**
 * Build concise, informative description for notes field
 */
export function buildNotes(fileName, creators, range, measures) {
  const parts = [];

  if (creators.length > 0) {
    parts.push(creators.join(', '));
  } else {
    // Fallback: extract composer/arranger after " - " in filename
    const cleaned = titleFromFileName(fileName);
    const dashParts = cleaned.split(' - ');
    if (dashParts.length >= 2) {
      parts.push(dashParts.slice(1).join(' - '));
    }
  }

  if (range) {
    parts.push(`Range ${range.label}`);
  }
  if (measures > 0) {
    parts.push(`${measures} mm.`);
  }

  return parts.length > 0 ? parts.join(' · ') : 'Trumpet sheet music';
}

/**
 * Derive catalog entry from file and XML metadata
 */
export function deriveEntry(fileName, xmlContent, _filePath, existingEntries = {}, usedIds = null) {
  const fallbackTitle = titleFromFileName(fileName);

  let xmlTitle = fallbackTitle;
  let xmlKey = 'C major';
  let partCount = 1;
  let creators = [];
  let range = null;
  let measures = 0;
  let keyFifths = null;

  try {
    const xml = parseXmlSimple(xmlContent);

    const workTitle = xml.getWorkTitle();
    if (workTitle) {
      xmlTitle = workTitle;
    } else {
      const movementTitle = xml.getMovementTitle();
      if (movementTitle) {
        xmlTitle = movementTitle;
      }
    }

    creators = xml.getCreators();
    const keySig = xml.getKeySignature();
    keyFifths = keySig.fifths;
    if (keySig.fifths !== null) {
      xmlKey = fifthsToKeyName(keySig.fifths, keySig.mode);
    }

    partCount = xml.getPartCount();
    measures = xml.getMeasureCount();
    range = xml.getPitchRange();
  } catch (_e) {
    // Silently continue with defaults
  }

  const isIdentifiedAmazingGrace =
    fileName === 'Unknown 2-Flat 3-4 Piece (IMG_0493).musicxml';
  const isIdentifiedDeckTheHalls =
    fileName === 'Unknown Duet (mm.10-26) - Edward R. Lewis (IMG_5901_5902).musicxml.xml';

  const finalTitle = isIdentifiedAmazingGrace
    ? 'Amazing Grace (3/4 Arrangement)'
    : isIdentifiedDeckTheHalls
      ? 'Deck the Halls (Duet, arr. Edward R. Lewis)'
      : xmlTitle || fallbackTitle;
  const ensemble = detectEnsemble(`${fileName} ${finalTitle}`, partCount);
  const songType = isIdentifiedAmazingGrace
    ? 'Hymn'
    : isIdentifiedDeckTheHalls
      ? 'Christmas'
      : classifySongType(fileName, finalTitle, creators);
  const level = estimateLevel(fileName, finalTitle, creators, range, measures, keyFifths);
  const notes = isIdentifiedAmazingGrace
    ? `Identified from melody: Amazing Grace (3/4) · ${buildNotes(fileName, creators, range, measures)}`
    : isIdentifiedDeckTheHalls
      ? `Identified from melody: Deck the Halls (mm. 10–26) · ${buildNotes(fileName, creators, range, measures)}`
      : buildNotes(fileName, creators, range, measures);

  const existingIds =
    usedIds || new Set(Object.values(existingEntries || {}).map(e => e.id || ''));
  const existing = existingEntries[fileName];
  const id = existing?.id || uniqueId(finalTitle || fileName, existingIds);

  return {
    id,
    title: finalTitle,
    file: fileName,
    level,
    songType,
    ensemble,
    defaultKey: xmlKey,
    notes,
  };
}

/**
 * Merge new entry with existing, preserving meaningful manual edits
 * while upgrading legacy placeholder values
 */
export function mergeEntry(existing, updated) {
  if (!existing) return updated;

  const isLegacyPlaceholder =
    existing.notes === 'Uncategorized' ||
    (!existing.songType && existing.style === 'Other');

  if (isLegacyPlaceholder) {
    return {
      ...updated,
      id: existing.id || updated.id,
    };
  }

  return {
    ...updated,
    id: existing.id || updated.id,
    title: existing.title || updated.title,
    level: existing.level || updated.level,
    songType: existing.songType || updated.songType,
    ensemble: existing.ensemble || updated.ensemble,
    defaultKey: existing.defaultKey || updated.defaultKey,
    notes: existing.notes && existing.notes !== 'Uncategorized' ? existing.notes : updated.notes,
  };
}
