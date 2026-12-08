// Scan "Music Sheet/", copy scores into public/sheets/, and (re)generate public/catalog.json.
// Manual edits in catalog.json are preserved (matched by file name).
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, copyFileSync } from 'fs';
import JSZip from 'jszip';
import { deriveEntry, mergeEntry } from './catalog-core.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SOURCE_DIR = path.join(__dirname, '..', 'Music Sheet');
const DEST_DIR = path.join(__dirname, '..', 'public', 'sheets');
const CATALOG_FILE = path.join(__dirname, '..', 'public', 'catalog.json');

const EXTENSIONS = ['.musicxml', '.mxl', '.xml'];

function hasValidExtension(fileName) {
  return EXTENSIONS.includes(path.extname(fileName).toLowerCase());
}

/**
 * Extract the root MusicXML document from a compressed .mxl file
 */
async function extractFromMXL(filePath) {
  const zip = await JSZip.loadAsync(readFileSync(filePath));

  const containerXml = await zip.file('META-INF/container.xml')?.async('text');
  let rootFilePath = containerXml?.match(/<rootfile\b[^>]*full-path="([^"]+)"/i)?.[1];

  // Fallback: first .musicxml/.xml outside META-INF
  if (!rootFilePath) {
    rootFilePath = Object.keys(zip.files).find(
      name => !name.startsWith('META-INF/') && /\.(musicxml|xml)$/i.test(name)
    );
  }
  if (!rootFilePath) {
    throw new Error('No root MusicXML file found in .mxl archive');
  }

  const rootFile = zip.file(rootFilePath);
  if (!rootFile) {
    throw new Error(`Root file not found in .mxl archive: ${rootFilePath}`);
  }
  return rootFile.async('text');
}

function ensureDir(dir) {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

export async function generateCatalog() {
  console.log('Starting catalog generation...');

  if (!existsSync(SOURCE_DIR)) {
    if (existsSync(CATALOG_FILE)) {
      console.warn(`Source folder not found (${SOURCE_DIR}); keeping existing public/catalog.json.`);
      return;
    }
    throw new Error(`Source folder not found: ${SOURCE_DIR} (and no public/catalog.json exists)`);
  }

  ensureDir(DEST_DIR);

  // Existing catalog, indexed by file name, so manual edits survive regeneration
  const existingCatalog = {};
  if (existsSync(CATALOG_FILE)) {
    try {
      const catalog = JSON.parse(readFileSync(CATALOG_FILE, 'utf-8'));
      if (Array.isArray(catalog)) {
        catalog.forEach(entry => {
          if (entry && entry.file) existingCatalog[entry.file] = entry;
        });
        console.log(`Loaded ${catalog.length} existing entries`);
      }
    } catch (e) {
      console.warn('Failed to read existing catalog.json, regenerating from scratch:', e.message);
    }
  }

  const musicFiles = readdirSync(SOURCE_DIR)
    .filter(hasValidExtension)
    .sort((a, b) => a.localeCompare(b));
  console.log(`Found ${musicFiles.length} MusicXML files`);

  // Shared across the run so two new files with the same title never share an id
  const usedIds = new Set(
    Object.values(existingCatalog)
      .filter(e => musicFiles.includes(e.file))
      .map(e => e.id)
      .filter(Boolean)
  );

  const entries = [];
  for (const fileName of musicFiles) {
    const sourcePath = path.join(SOURCE_DIR, fileName);
    try {
      copyFileSync(sourcePath, path.join(DEST_DIR, fileName));

      const xmlContent =
        path.extname(fileName).toLowerCase() === '.mxl'
          ? await extractFromMXL(sourcePath)
          : readFileSync(sourcePath, 'utf-8');

      const derived = deriveEntry(fileName, xmlContent, sourcePath, existingCatalog, usedIds);
      entries.push(mergeEntry(existingCatalog[fileName], derived));
    } catch (e) {
      console.error(`Error processing ${fileName}: ${e.message}`);
    }
  }

  writeFileSync(CATALOG_FILE, `${JSON.stringify(entries, null, 2)}\n`);
  console.log(`Catalog generated: ${entries.length} entries -> ${CATALOG_FILE}`);
}

// Run when executed directly (pathToFileURL handles spaces and special characters)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  generateCatalog().catch(err => {
    console.error(err.message || err);
    process.exit(1);
  });
}
