import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, act } from '@testing-library/react';
import fs from 'fs';
import path from 'path';
import { SheetViewer } from '../src/views/SheetViewer';
import { CatalogEntry } from '../src/types';
import { fingeringFor, displayedPitch } from '../src/music/fingering';
import { assignNoteIds } from '../src/music/noteId';
import { extractNotePitches } from '../src/music/preprocessor';
import { loadAnnotations } from '../src/storage/localStore';

const SHEETS = path.resolve(process.cwd(), 'public/sheets');
const FILE = 'Amazing Grace - arr. Tim Curd.musicxml';
const catalog: CatalogEntry[] = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'public/catalog.json'), 'utf-8')
);
const entry = catalog.find(e => e.file === FILE)!;

beforeAll(() => {
  // jsdom has no SVG layout; give every element a plausible box so overlays get positioned
  (SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox = () =>
    ({ x: 1000, y: 1000, width: 200, height: 600 }) as DOMRect;
});

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', async (url: string) => {
    const name = decodeURIComponent(String(url).split('sheets/')[1] ?? '');
    const p = path.join(SHEETS, name);
    if (!name || !fs.existsSync(p)) return new Response('missing', { status: 404, statusText: 'Not Found' });
    return new Response(fs.readFileSync(p, 'utf-8'), { status: 200 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mountViewer(props: Partial<Parameters<typeof SheetViewer>[0]> = {}) {
  const utils = render(
    <SheetViewer entry={entry} onBack={() => {}} onLogPractice={() => {}} {...props} />
  );
  await waitFor(() => expect(utils.container.querySelector('g.note[id]')).not.toBeNull(), {
    timeout: 30000,
  });
  return utils;
}

const noteIds = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('g.note[id]')).map(n => n.getAttribute('id')!);

describe('SheetViewer with real Verovio and a real score', () => {
  it('renders the score with stable MusicXML note ids and does not save on open', async () => {
    const { container } = await mountViewer();
    const ids = noteIds(container);
    expect(ids.length).toBeGreaterThan(50);
    expect(ids.every(id => /^m[^-]+-p\d+-n\d+$/.test(id))).toBe(true);

    await new Promise(r => setTimeout(r, 700));
    expect(localStorage.getItem('trumpet-sheet-annotations')).toBeNull();
  });

  it('transposes: key label updates and note ids stay identical', async () => {
    const { container } = await mountViewer();
    const before = noteIds(container);
    const svgBefore = container.querySelector('.sheet-svg-page')!.innerHTML;

    fireEvent.click(screen.getByLabelText('升一個半音'));
    fireEvent.click(screen.getByLabelText('升一個半音'));

    await waitFor(() =>
      expect(container.querySelector('.sheet-svg-page')!.innerHTML).not.toBe(svgBefore)
    );
    expect(noteIds(container)).toEqual(before);
    expect(screen.getByText(/\+2 \(/)).toBeTruthy();
  });

  it('fingering mode: click shows the fingering of the displayed pitch, click again hides it', async () => {
    const { container } = await mountViewer();
    const xml = fs.readFileSync(path.join(SHEETS, FILE), 'utf-8');
    const pitches = extractNotePitches(assignNoteIds(xml));

    fireEvent.click(screen.getByRole('button', { name: '指法' }));
    const id = noteIds(container).find(i => pitches[i])!;
    const note = () => container.querySelector(`g.note[id="${id}"]`)!;

    fireEvent.click(note().querySelector('use') ?? note());
    await waitFor(() => expect(note().parentElement!.querySelector('.trumpet-fingering-label')).not.toBeNull());
    const label = note().parentElement!.querySelector('.trumpet-fingering-label')!;
    const expected = fingeringFor(displayedPitch(pitches[id], 0));
    expect(label.textContent).toBe(expected === '—' ? '—' : expected.split('').sort().join(''));

    fireEvent.click(note());
    await waitFor(() => expect(note().parentElement!.querySelector('.trumpet-fingering-label')).toBeNull());
  });

  it('octave-down mode: lowers the note, colours it, keeps its fingering consistent, and saves', async () => {
    const { container } = await mountViewer();
    const xml = fs.readFileSync(path.join(SHEETS, FILE), 'utf-8');
    const pitches = extractNotePitches(assignNoteIds(xml));
    const id = noteIds(container).find(i => pitches[i])!;
    const note = () => container.querySelector(`g.note[id="${id}"]`)!;

    // Transpose +2 first, then lower one note and show its fingering
    fireEvent.click(screen.getByLabelText('升一個半音'));
    fireEvent.click(screen.getByLabelText('升一個半音'));
    fireEvent.click(screen.getByRole('button', { name: '低八度' }));
    fireEvent.click(note());
    await waitFor(() => expect(note().classList.contains('note-octave-down')).toBe(true));
    expect(note().parentElement!.querySelector('.trumpet-octave-badge')?.textContent).toBe('8vb');

    fireEvent.click(screen.getByRole('button', { name: '指法' }));
    fireEvent.click(note());
    await waitFor(() => expect(note().parentElement!.querySelector('.trumpet-fingering-label')).not.toBeNull());
    const expected = fingeringFor(displayedPitch(pitches[id], 2, true));
    const shown = note().parentElement!.querySelector('.trumpet-fingering-label')!.textContent;
    expect(shown).toBe(expected === '—' ? '—' : expected.split('').sort().join(''));

    await waitFor(() => {
      const saved = loadAnnotations(entry.id);
      expect(saved.octaveDownNoteIds).toEqual([id]);
      expect(saved.fingeringNoteIds).toEqual([id]);
      expect(saved.transpose).toBe(2);
    }, { timeout: 3000 });

    // Toggle off again restores the note
    fireEvent.click(screen.getByRole('button', { name: '低八度' }));
    fireEvent.click(note());
    await waitFor(() => expect(note().classList.contains('note-octave-down')).toBe(false));
  });

  it('view mode clicks never change annotations', async () => {
    const { container } = await mountViewer();
    fireEvent.click(container.querySelector('g.note[id]')!);
    await act(() => new Promise(r => setTimeout(r, 700)));
    expect(localStorage.getItem('trumpet-sheet-annotations')).toBeNull();
    expect(container.querySelector('.note-has-fingering, .note-octave-down')).toBeNull();
  });

  it('restores saved annotations when the song is opened again', async () => {
    const xml = fs.readFileSync(path.join(SHEETS, FILE), 'utf-8');
    const [firstPitched, secondPitched] = Object.keys(extractNotePitches(assignNoteIds(xml)));
    localStorage.setItem(
      'trumpet-sheet-annotations',
      JSON.stringify({
        [entry.id]: {
          transpose: -3,
          measuresPerRow: '4',
          fingeringNoteIds: [firstPitched],
          octaveDownNoteIds: [secondPitched],
          updatedAt: '2026-12-08T00:00:00.000Z',
        },
      })
    );
    const { container } = await mountViewer();
    expect((screen.getByLabelText('每行') as HTMLSelectElement).value).toBe('4');
    expect(screen.getByText(/-3 \(/)).toBeTruthy();
    await waitFor(() => {
      expect(container.querySelector(`g.note[id="${firstPitched}"]`)!.classList.contains('note-has-fingering')).toBe(true);
      expect(container.querySelector(`g.note[id="${secondPitched}"]`)!.classList.contains('note-octave-down')).toBe(true);
    });
    // Systems hold exactly 4 measures (last one may be shorter)
    const systems = Array.from(container.querySelectorAll('g.system')).map(
      s => s.querySelectorAll('g.measure').length
    );
    expect(systems.slice(0, -1).every(n => n === 4)).toBe(true);
  });

  it('logs practice with optional notes and the current transposition', async () => {
    const onLogPractice = vi.fn();
    await mountViewer({ onLogPractice });
    fireEvent.click(screen.getByRole('button', { name: /記錄練習/ }));
    fireEvent.change(screen.getByLabelText('練習備註（選填）'), { target: { value: 'slow tempo' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存紀錄' }));
    expect(onLogPractice).toHaveBeenCalledWith(entry, 0, 'slow tempo');

    fireEvent.click(screen.getByRole('button', { name: 'Played Today' }));
    expect(onLogPractice).toHaveBeenLastCalledWith(entry, 0);
  });

  it('shows the file name and HTTP status when a sheet is missing', async () => {
    render(
      <SheetViewer
        entry={{ ...entry, file: 'nope.musicxml' }}
        onBack={() => {}}
        onLogPractice={() => {}}
      />
    );
    await waitFor(() => expect(screen.getByText(/nope\.musicxml.*404/)).toBeTruthy(), { timeout: 30000 });
  });
});
