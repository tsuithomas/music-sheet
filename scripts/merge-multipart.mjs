// Merge multi-part MusicXML scores into single continuous MusicXML files,
// removing overlapped measures and filling missing measure gaps.
import fs from 'fs';
import path from 'path';
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';

const SHEET_DIR = path.join(process.cwd(), 'Music Sheet');
const PUBLIC_SHEETS_DIR = path.join(process.cwd(), 'public', 'sheets');

function extractPartBlocks(xml) {
  return [...xml.matchAll(/<part\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/part>/gi)].map(m => ({
    id: m[1],
    inner: m[2],
  }));
}

function extractMeasures(partInner) {
  return [...partInner.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/gi)].map(m => {
    const numMatch = m[0].match(/number="([^"]+)"/i);
    return {
      number: numMatch ? numMatch[1] : '',
      inner: m[1],
    };
  });
}

function getLastState(measures, initialState) {
  const state = { ...initialState };
  for (const m of measures) {
    const divMatch = m.inner.match(/<divisions>(\d+)<\/divisions>/i);
    if (divMatch) state.divisions = parseInt(divMatch[1], 10);
    const fifthsMatch = m.inner.match(/<fifths>(-?\d+)<\/fifths>/i);
    if (fifthsMatch) state.fifths = parseInt(fifthsMatch[1], 10);
    const beatsMatch = m.inner.match(/<beats>(\d+)<\/beats>/i);
    const beatTypeMatch = m.inner.match(/<beat-type>(\d+)<\/beat-type>/i);
    if (beatsMatch && beatTypeMatch) {
      state.beats = parseInt(beatsMatch[1], 10);
      state.beatType = parseInt(beatTypeMatch[1], 10);
    }
  }
  return state;
}

function makeRestMeasure(measureNum, divisions, beats, beatType, rehearsalLabel = null) {
  const dur = Math.round((divisions * 4 * beats) / beatType);
  const dirXml = rehearsalLabel
    ? `\n      <direction placement="above"><direction-type><words font-style="italic">${rehearsalLabel}</words></direction-type></direction>`
    : '';
  return `    <measure number="${measureNum}">${dirXml}
      <note>
        <rest measure="yes"/>
        <duration>${dur}</duration>
        <voice>1</voice>
      </note>
    </measure>`;
}

/**
 * Clean redundant clef/time/key attributes on the first measure of a concatenated segment
 * while preserving genuine divisions/key/time changes.
 */
function adaptFirstMeasureAttributes(measureInner, prevState) {
  const attrMatch = measureInner.match(/<attributes>([\s\S]*?)<\/attributes>/i);
  if (!attrMatch) return measureInner;

  let attrContent = attrMatch[1];

  // Always strip redundant clef & staves on continuation
  attrContent = attrContent.replace(/<clef\b[^>]*>[\s\S]*?<\/clef>/gi, '');
  attrContent = attrContent.replace(/<staves>\d+<\/staves>/gi, '');

  // Keep divisions only if it changed
  const divMatch = attrContent.match(/<divisions>(\d+)<\/divisions>/i);
  if (divMatch && parseInt(divMatch[1], 10) === prevState.divisions) {
    attrContent = attrContent.replace(/<divisions>\d+<\/divisions>/i, '');
  }

  // Keep key only if fifths changed
  const fifthsMatch = attrContent.match(/<key\b[^>]*>[\s\S]*?<fifths>(-?\d+)<\/fifths>[\s\S]*?<\/key>/i);
  if (fifthsMatch && parseInt(fifthsMatch[1], 10) === prevState.fifths) {
    attrContent = attrContent.replace(/<key\b[^>]*>[\s\S]*?<\/key>/i, '');
  }

  // Keep time only if beats/beat-type changed
  const timeMatch = attrContent.match(/<time\b[^>]*>[\s\S]*?<beats>(\d+)<\/beats>[\s\S]*?<beat-type>(\d+)<\/beat-type>[\s\S]*?<\/time>/i);
  if (
    timeMatch &&
    parseInt(timeMatch[1], 10) === prevState.beats &&
    parseInt(timeMatch[2], 10) === prevState.beatType
  ) {
    attrContent = attrContent.replace(/<time\b[^>]*>[\s\S]*?<\/time>/i, '');
  }

  // Strip empty attributes block
  if (!attrContent.trim()) {
    return measureInner.replace(/<attributes>[\s\S]*?<\/attributes>/i, '');
  }

  return measureInner.replace(/<attributes>[\s\S]*?<\/attributes>/i, `<attributes>${attrContent}</attributes>`);
}

function stripFinalBarline(measureInner) {
  return measureInner.replace(/<barline\b[^>]*>[\s\S]*?<bar-style>light-heavy<\/bar-style>[\s\S]*?<\/barline>/gi, '');
}

function stripPrintBreaks(measureInner) {
  return measureInner.replace(/<print\b[^>]*\/>/gi, '').replace(/<print\b[^>]*>[\s\S]*?<\/print>/gi, '');
}

function mergeGroup({ outputFile, title, creator, segments }) {
  const firstXml = fs.readFileSync(path.join(SHEET_DIR, segments[0].file), 'utf-8');
  const firstParts = extractPartBlocks(firstXml);
  const partCount = firstParts.length;

  // Build header up to first <part id="..."> (must NOT match <part-list>)
  const firstPartIndex = firstXml.search(/<part\s+id=/i);
  let header = firstXml.slice(0, firstPartIndex);

  // Update or insert work-title
  if (/<work-title>[\s\S]*?<\/work-title>/i.test(header)) {
    header = header.replace(/<work-title>[\s\S]*?<\/work-title>/i, `<work-title>${title}</work-title>`);
  } else if (/<work>/i.test(header)) {
    header = header.replace(/<work>/i, `<work>\n    <work-title>${title}</work-title>`);
  } else {
    header = header.replace(
      /(<score-partwise[^>]*>)/i,
      `$1\n  <work>\n    <work-title>${title}</work-title>\n  </work>`
    );
  }

  // Ensure creator is set if provided and missing
  if (creator && !/<creator\b/i.test(header)) {
    if (/<identification>/i.test(header)) {
      header = header.replace(
        /<identification>/i,
        `<identification>\n    <creator type="composer">${creator}</creator>`
      );
    } else {
      header = header.replace(
        /<\/work>/i,
        `</work>\n  <identification>\n    <creator type="composer">${creator}</creator>\n  </identification>`
      );
    }
  }

  const mergedPartsXml = [];

  for (let pIdx = 0; pIdx < partCount; pIdx++) {
    const partId = firstParts[pIdx].id;
    const outMeasures = [];
    let measureCounter = 1;
    let state = { divisions: 1, fifths: 0, beats: 4, beatType: 4 };

    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const seg = segments[sIdx];
      const segXml = fs.readFileSync(path.join(SHEET_DIR, seg.file), 'utf-8');
      const segParts = extractPartBlocks(segXml);
      const segPart = segParts[pIdx] || segParts[0];
      let measures = extractMeasures(segPart.inner);

      // Skip overlapped leading measures if specified
      if (seg.skipLeading) {
        measures = measures.slice(seg.skipLeading);
      }

      // Insert missing gap rest measures before this segment if specified
      if (seg.insertRestGapBefore && seg.insertRestGapBefore > 0) {
        for (let g = 0; g < seg.insertRestGapBefore; g++) {
          const label = g === 0 && seg.gapLabel ? seg.gapLabel : null;
          outMeasures.push(
            makeRestMeasure(measureCounter, state.divisions, state.beats, state.beatType, label)
          );
          measureCounter++;
        }
      }

      // Append measures
      for (let mIdx = 0; mIdx < measures.length; mIdx++) {
        let inner = measures[mIdx].inner;

        // If a measure is completely empty (e.g., scan artifact), fill with whole rest
        if (!/<note\b/i.test(inner)) {
          outMeasures.push(
            makeRestMeasure(measureCounter, state.divisions, state.beats, state.beatType)
          );
          measureCounter++;
          continue;
        }

        const isLastSegment = sIdx === segments.length - 1;
        const isLastMeasureOfSeg = mIdx === measures.length - 1;

        if (!isLastSegment && isLastMeasureOfSeg) {
          inner = stripFinalBarline(inner);
        }

        if (sIdx > 0 && mIdx === 0) {
          inner = stripPrintBreaks(inner);
          inner = adaptFirstMeasureAttributes(inner, state);
        }

        // Check for missing internal measure number gap (e.g. m.7 -> m.9 in Totoro 2nd mvt4)
        if (seg.fillInternalGaps && mIdx > 0) {
          const prevNum = parseInt(measures[mIdx - 1].number, 10);
          const currNum = parseInt(measures[mIdx].number, 10);
          if (!isNaN(prevNum) && !isNaN(currNum) && currNum > prevNum + 1 && currNum - prevNum <= 4) {
            const gapCount = currNum - prevNum - 1;
            for (let g = 0; g < gapCount; g++) {
              outMeasures.push(
                makeRestMeasure(measureCounter, state.divisions, state.beats, state.beatType)
              );
              measureCounter++;
            }
          }
        }

        outMeasures.push(`    <measure number="${measureCounter}">${inner}</measure>`);
        measureCounter++;
      }

      state = getLastState(measures, state);
    }

    mergedPartsXml.push(`  <part id="${partId}">\n${outMeasures.join('\n')}\n  </part>`);
  }

  const mergedXml = `${header}${mergedPartsXml.join('\n')}\n</score-partwise>\n`;
  const outPath = path.join(SHEET_DIR, outputFile);
  fs.writeFileSync(outPath, mergedXml, 'utf-8');
  return { outPath, totalMeasures: mergedPartsXml[0].match(/<measure\b/g)?.length || 0, mergedXml };
}

const MERGE_GROUPS = [
  {
    outputFile: 'Concert Etude No. 2.musicxml',
    title: 'Concert Etude No. 2',
    segments: [
      { file: 'Concert Etude No. 2 (PHOTO-2025-07-27-12-06-12(1)).musicxml' },
      { file: 'Concert Etude No. 2 cont. (PHOTO-2025-07-27-12-06-12).musicxml.xml' },
    ],
  },
  {
    outputFile: 'Five a Day - Dave McKeown.musicxml',
    title: 'Five a Day (Duet)',
    creator: 'Dave McKeown',
    segments: [
      { file: 'Five a Day p.1 - Dave McKeown (IMG_6084).musicxml' },
      { file: 'Five a Day p.2 - Dave McKeown (IMG_6085).musicxml' },
    ],
  },
  {
    outputFile: 'Little Study - Wohlfahrt.musicxml',
    title: 'Little Study (No. 4)',
    creator: 'Franz Wohlfahrt',
    segments: [
      { file: 'Little Study Part 1 - Wohlfahrt (IMG_0542_mvt1).musicxml' },
      { file: 'Little Study Part 2 - Wohlfahrt (IMG_0542_mvt2).musicxml' },
    ],
  },
  {
    outputFile: 'My Neighbor Totoro 1st Trumpet - Joe Hisaishi.musicxml',
    title: 'My Neighbor Totoro (1st Trumpet)',
    creator: 'Joe Hisaishi, arr. Yo Goto',
    segments: [
      { file: 'My Neighbor Totoro 1st Trumpet Part 1 - Joe Hisaishi (IMG_9516_mvt1).musicxml' },
      { file: 'My Neighbor Totoro 1st Trumpet Part 2 - Joe Hisaishi (IMG_9516_mvt2).musicxml' },
      {
        file: 'My Neighbor Totoro 1st Trumpet p.2 - Joe Hisaishi (IMG_9519).musicxml.xml',
        insertRestGapBefore: 18,
        gapLabel: 'mm. 44–61 (missing from scan)',
      },
      { file: 'My Neighbor Totoro 1st Trumpet p.3 - Joe Hisaishi (IMG_9518).musicxml.xml' },
    ],
  },
  {
    outputFile: 'My Neighbor Totoro 2nd Trumpet - Joe Hisaishi.musicxml',
    title: 'My Neighbor Totoro (2nd Trumpet)',
    creator: 'Joe Hisaishi, arr. Yo Goto',
    segments: [
      { file: 'My Neighbor Totoro 2nd Trumpet p.1 - Joe Hisaishi (IMG_9517).musicxml.xml' },
      { file: 'My Neighbor Totoro 2nd Trumpet mvt3 - Joe Hisaishi (IMG_9517_mvt3).musicxml' },
      {
        file: 'My Neighbor Totoro 2nd Trumpet mvt4 - Joe Hisaishi (IMG_9517_mvt4).musicxml',
        fillInternalGaps: true,
      },
    ],
  },
  {
    outputFile: 'Neon Genesis Evangelion Opening Trio.musicxml',
    title: "A Cruel Angel's Thesis (Evangelion Trio)",
    creator: 'Hidetoshi Sato, arr. Hiroki Takahashi',
    segments: [
      { file: 'Neon Genesis Evangelion Opening Trio p.1 (IMG_8647).musicxml' },
      { file: 'Neon Genesis Evangelion Opening Trio p.2 (IMG_8648).musicxml' },
      { file: 'Neon Genesis Evangelion Opening Trio p.3 (IMG_8649).musicxml' },
    ],
  },
  {
    outputFile: 'Tequila Sunrise.musicxml',
    title: 'Tequila Sunrise',
    segments: [
      { file: 'Tequila Sunrise Part 1 (IMG_7523_mvt1).musicxml' },
      { file: 'Tequila Sunrise Part 2 (IMG_7523_mvt2).musicxml' },
    ],
  },
  {
    outputFile: 'Unknown 3-Flat Piece.musicxml',
    title: 'Unknown 3-Flat Piece',
    segments: [
      { file: 'Unknown 3-Flat Piece Part 1 (IMG_9566).musicxml' },
      { file: 'Unknown 3-Flat Piece Part 2 (IMG_9567).musicxml' },
      {
        file: 'Unknown 3-Flat Piece Part 3 (IMG_9568).musicxml',
        skipLeading: 2, // mm. 1-2 overlap with Part 2 mm. 1-2
      },
    ],
  },
];

async function run() {
  const VerovioModule = await createVerovioModule();
  const tk = new VerovioToolkit(VerovioModule);

  for (const group of MERGE_GROUPS) {
    const missing = group.segments.filter(s => !fs.existsSync(path.join(SHEET_DIR, s.file)));
    if (missing.length > 0) {
      console.log(`Skipping ${group.outputFile} (already merged or missing source parts)`);
      continue;
    }

    const { totalMeasures, mergedXml } = mergeGroup(group);

    // Verify merged XML renders cleanly in Verovio
    tk.setOptions({ breaks: 'auto', pageWidth: 1600, scale: 42, adjustPageHeight: true });
    const ok = tk.loadData(mergedXml);
    const pages = tk.getPageCount();
    if (!ok || pages <= 0) {
      throw new Error(`Verovio failed to render merged file: ${group.outputFile}`);
    }

    console.log(`MERGED: ${group.outputFile} -> ${totalMeasures} measures, ${pages} Verovio pages`);

    // Remove old split files from Music Sheet/ and public/sheets/
    for (const seg of group.segments) {
      const srcPath = path.join(SHEET_DIR, seg.file);
      if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath);
      const pubPath = path.join(PUBLIC_SHEETS_DIR, seg.file);
      if (fs.existsSync(pubPath)) fs.unlinkSync(pubPath);
    }
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
