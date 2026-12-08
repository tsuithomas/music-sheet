// Sheet loading utilities
import JSZip from 'jszip';

/**
 * Load sheet music from file
 * @param baseUrl - Base URL for the app (e.g. "./")
 * @param fileName - Sheet file name
 * @returns Raw MusicXML string
 */
export async function loadSheet(baseUrl: string, fileName: string): Promise<string> {
  const prefix = baseUrl || './';
  const normalizedPrefix = prefix.endsWith('/') ? prefix : `${prefix}/`;
  const url = `${normalizedPrefix}sheets/${encodeURIComponent(fileName)}`;
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to load ${fileName}: ${response.status} ${response.statusText}`);
  }

  const ext = fileName.toLowerCase().split('.').pop();

  if (ext === 'mxl') {
    return loadMXL(await response.arrayBuffer());
  }

  return response.text();
}

/**
 * Load and extract from MXL file
 */
async function loadMXL(buffer: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);

  const containerXml = await zip.file('META-INF/container.xml')?.async('text');
  if (!containerXml) {
    throw new Error('Invalid MXL: No META-INF/container.xml');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(containerXml, 'text/xml');
  const rootFiles = doc.querySelectorAll('rootfiles > rootfile');
  let rootFilePath: string | null = null;

  rootFiles.forEach(rootFile => {
    if (!rootFilePath) {
      rootFilePath = rootFile.getAttribute('full-path');
    }
  });

  if (!rootFilePath) {
    throw new Error('Invalid MXL: No rootfile found');
  }

  const rootFile = zip.file(rootFilePath);
  if (!rootFile) {
    throw new Error(`Invalid MXL: Root file not found: ${rootFilePath}`);
  }

  return rootFile.async('text');
}

/**
 * Extract pitch from note element
 */
export function extractPitchFromNote(note: Element): string | null {
  const pitch = note.querySelector('pitch');
  if (!pitch) return null;

  const step = pitch.querySelector('step')?.textContent || '';
  const octave = pitch.querySelector('octave')?.textContent || '4';
  const alter = pitch.querySelector('alter')?.textContent;

  let alterStr = '';
  if (alter === '1') alterStr = '#';
  else if (alter === '-1') alterStr = 'b';

  return `${step}${alterStr}${octave}`;
}
