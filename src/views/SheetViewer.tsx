// Sheet music viewer component with bundled Verovio WASM, multi-page SVG,
// offline Bb trumpet playback, click-to-start, metronome (拍子機), and fingering/octave overlays
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { CatalogEntry, SongAnnotations, ClickMode, MeasuresPerRow } from '../types';
import { preprocess, extractNotePitches } from '../music/preprocessor';
import { loadSheet } from '../music/loadSheet';
import {
  initVerovio,
  renderPagesToSvg,
  extractScoreMusicInfo,
  VerovioInstance,
} from '../music/verovio';
import { toggleNoteId } from '../music/noteId';
import { transposedKeyName, clampTranspose } from '../music/transpose';
import { displayedPitch, fingeringFor } from '../music/fingering';
import { loadAnnotations } from '../storage/localStore';
import { saveSongAnnotations } from '../sync/syncClient';
import { MAX_NOTES_LENGTH } from '../practice/logger';
import { buildPlaybackScore, PlaybackScore, ScorePlayer } from '../audio/scorePlayer';
import { MetronomeEngine, MetronomeSubdivision } from '../audio/metronome';
import { MetronomePanel } from './MetronomePanel';

interface SheetViewerProps {
  entry: CatalogEntry;
  playedToday?: boolean;
  onBack: () => void;
  onLogPractice: (entry: CatalogEntry, transpose: number, notes?: string) => void;
  onAnnotationsSynced?: (ok: boolean) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const SAVE_DEBOUNCE_MS = 500;

function annotationSnapshot(
  transpose: number,
  measuresPerRow: MeasuresPerRow,
  fingeringNoteIds: string[],
  octaveDownNoteIds: string[]
): string {
  return JSON.stringify([
    transpose,
    measuresPerRow,
    [...fingeringNoteIds].sort(),
    [...octaveDownNoteIds].sort(),
  ]);
}

export function SheetViewer({
  entry,
  playedToday = false,
  onBack,
  onLogPractice,
  onAnnotationsSynced,
}: SheetViewerProps) {
  const [xml, setXml] = useState<string | null>(null);
  const [verovio, setVerovio] = useState<VerovioInstance | null>(null);
  const [loading, setLoading] = useState(true);
  const [engineLoading, setEngineLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  const [clickMode, setClickMode] = useState<ClickMode>('View');
  const [transpose, setTranspose] = useState(0);
  const [measuresPerRow, setMeasuresPerRow] = useState<MeasuresPerRow>('Auto');
  const [zoom, setZoom] = useState(1);
  const [fingeringNoteIds, setFingeringNoteIds] = useState<Set<string>>(new Set());
  const [octaveDownNoteIds, setOctaveDownNoteIds] = useState<Set<string>>(new Set());
  const [containerWidth, setContainerWidth] = useState(() =>
    typeof window !== 'undefined' ? Math.min(1120, window.innerWidth - 32) : 960
  );
  const [svgPages, setSvgPages] = useState<string[]>([]);

  // Playback state
  const [playbackScore, setPlaybackScore] = useState<PlaybackScore | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [startQstamp, setStartQstamp] = useState(0);
  const [startNoteId, setStartNoteId] = useState<string | null>(null);
  const [currentQstamp, setCurrentQstamp] = useState(0);
  const [currentMeasure, setCurrentMeasure] = useState(1);
  const [countInDisplay, setCountInDisplay] = useState<number | null>(null);
  const [activeNoteIds, setActiveNoteIds] = useState<Set<string>>(new Set());
  const [concertBbPitch, setConcertBbPitch] = useState(true); // -2 semitones for Bb trumpet
  const [enableCountIn, setEnableCountIn] = useState(true);

  // Metronome (拍子機) state
  const [metronomeOpen, setMetronomeOpen] = useState(false);
  const [bpm, setBpm] = useState(100);
  const [beatsPerMeasure, setBeatsPerMeasure] = useState(4);
  const [subdivision, setSubdivision] = useState<MetronomeSubdivision>(1);
  const [accentFirstBeat, setAccentFirstBeat] = useState(true);
  const [metronomeSyncWithPlay, setMetronomeSyncWithPlay] = useState(false);
  const [metronomeRunning, setMetronomeRunning] = useState(false);
  const [activeBeat, setActiveBeat] = useState<number | null>(null);
  const [activeSub, setActiveSub] = useState(0);

  // Practice log form (optional short notes)
  const [logFormOpen, setLogFormOpen] = useState(false);
  const [logNotes, setLogNotes] = useState('');

  const containerRef = useRef<HTMLDivElement>(null);
  const pagesWrapperRef = useRef<HTMLDivElement>(null);
  const resizeTimeoutRef = useRef<number>();
  const playerRef = useRef<ScorePlayer | null>(null);
  const metronomeRef = useRef<MetronomeEngine | null>(null);
  const tapTimesRef = useRef<number[]>([]);

  // Annotation persistence: only save when the state differs from what was last loaded/saved,
  // so merely opening a song never bumps updatedAt (which would override newer cloud edits).
  const savedSnapshotRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number>();
  const pendingSaveRef = useRef<(() => void) | null>(null);
  const onAnnotationsSyncedRef = useRef(onAnnotationsSynced);
  onAnnotationsSyncedRef.current = onAnnotationsSynced;

  // Initialize audio engines once per viewer lifecycle
  useEffect(() => {
    const player = new ScorePlayer();
    const metro = new MetronomeEngine();
    playerRef.current = player;
    metronomeRef.current = metro;

    player.setCallbacks({
      onActiveNotesChange: ids => setActiveNoteIds(ids),
      onProgress: (q, m, isCountIn, countBeat) => {
        setCurrentQstamp(q);
        setCurrentMeasure(m);
        setCountInDisplay(isCountIn ? (countBeat ?? 1) : null);
      },
      onEnded: () => {
        setIsPlaying(false);
        setCountInDisplay(null);
        setActiveNoteIds(new Set());
      },
    });

    metro.setOnBeat((beatIdx, subIdx) => {
      setActiveBeat(beatIdx);
      setActiveSub(subIdx);
    });

    return () => {
      player.stop();
      metro.stop();
    };
  }, []);

  // Keep standalone metronome configured when settings change
  useEffect(() => {
    metronomeRef.current?.configure({
      bpm,
      beatsPerMeasure,
      subdivision,
      accentFirstBeat,
      volume: 0.75,
    });
  }, [bpm, beatsPerMeasure, subdivision, accentFirstBeat]);

  // Initialize bundled Verovio WASM toolkit
  useEffect(() => {
    let mounted = true;
    setEngineLoading(true);

    initVerovio()
      .then(tk => {
        if (mounted) {
          setVerovio(tk);
          setEngineLoading(false);
        }
      })
      .catch(e => {
        if (mounted) {
          setError(
            e instanceof Error
              ? `無法啟動樂譜渲染引擎：${e.message}`
              : '無法啟動 Verovio 樂譜引擎'
          );
          setEngineLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, []);

  // Load sheet XML and saved annotations
  useEffect(() => {
    let mounted = true;

    async function load() {
      try {
        setLoading(true);
        setError(null);
        setRenderError(null);
        playerRef.current?.stop();
        metronomeRef.current?.stop();
        setIsPlaying(false);
        setMetronomeRunning(false);
        setStartQstamp(0);
        setStartNoteId(null);
        setCurrentQstamp(0);
        setCurrentMeasure(1);

        const saved = loadAnnotations(entry.id);
        const savedTranspose = clampTranspose(saved.transpose);
        setTranspose(savedTranspose);
        setMeasuresPerRow(saved.measuresPerRow);
        setFingeringNoteIds(new Set(saved.fingeringNoteIds));
        setOctaveDownNoteIds(new Set(saved.octaveDownNoteIds));
        savedSnapshotRef.current = annotationSnapshot(
          savedTranspose,
          saved.measuresPerRow,
          saved.fingeringNoteIds,
          saved.octaveDownNoteIds
        );

        const data = await loadSheet('./', entry.file);
        if (mounted) {
          setXml(data);
          const info = extractScoreMusicInfo(data);
          setBpm(info.tempo);
          setBeatsPerMeasure(info.beats);
        }
      } catch (e) {
        if (mounted) {
          setError(e instanceof Error ? e.message : '無法載入樂譜檔案');
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      mounted = false;
    };
  }, [entry.id, entry.file]);

  // Measure container width on mount & resize
  useEffect(() => {
    const updateWidth = () => {
      if (containerRef.current) {
        const w = containerRef.current.clientWidth;
        if (w > 0) setContainerWidth(Math.min(1120, w));
      }
    };

    updateWidth();

    const handleResize = () => {
      if (resizeTimeoutRef.current) {
        window.clearTimeout(resizeTimeoutRef.current);
      }
      resizeTimeoutRef.current = window.setTimeout(updateWidth, 180);
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (resizeTimeoutRef.current) {
        window.clearTimeout(resizeTimeoutRef.current);
      }
    };
  }, [loading, engineLoading]);

  // Preprocess MusicXML and build noteId -> pitch map
  const { processedXml, notePitchMap } = useMemo(() => {
    if (!xml) return { processedXml: null, notePitchMap: {} as Record<string, string> };
    const processed = preprocess(xml, {
      measuresPerRow,
      octaveDownNoteIds,
    });
    const pitchMap = extractNotePitches(processed);
    return { processedXml: processed, notePitchMap: pitchMap };
  }, [xml, measuresPerRow, octaveDownNoteIds]);

  // Render all pages via Verovio and build synced PlaybackScore
  useEffect(() => {
    if (!processedXml || !verovio) return;

    try {
      setRenderError(null);
      const pages = renderPagesToSvg(verovio, processedXml, {
        containerWidth,
        transpose,
        measuresPerRow,
        zoom,
      });
      setSvgPages(pages);

      const score = buildPlaybackScore(verovio, processedXml);
      setPlaybackScore(score);
      playerRef.current?.setScore(score);
      setIsPlaying(false);
      setCountInDisplay(null);
    } catch (e) {
      setRenderError(e instanceof Error ? e.message : '樂譜渲染失敗');
      setSvgPages([]);
      setPlaybackScore(null);
    }
  }, [processedXml, verovio, transpose, measuresPerRow, containerWidth, zoom]);

  // Inject fingering labels & octave-down visual highlights into the rendered SVG DOM
  useEffect(() => {
    const wrapper = pagesWrapperRef.current;
    if (!wrapper || svgPages.length === 0) return;

    wrapper.querySelectorAll('.trumpet-fingering-label, .trumpet-octave-badge').forEach(el => el.remove());
    wrapper.querySelectorAll('.note-octave-down, .note-has-fingering').forEach(el => {
      el.classList.remove('note-octave-down', 'note-has-fingering');
    });

    const noteElements = wrapper.querySelectorAll<SVGGElement>('g.note[id]');
    noteElements.forEach(noteEl => {
      const id = noteEl.getAttribute('id');
      if (!id) return;

      const isOctaveDown = octaveDownNoteIds.has(id);
      const hasFingering = fingeringNoteIds.has(id);

      if (isOctaveDown) {
        noteEl.classList.add('note-octave-down');
      }
      if (hasFingering) {
        noteEl.classList.add('note-has-fingering');
      }

      if (!hasFingering && !isOctaveDown) return;

      try {
        const bbox = noteEl.getBBox();
        const centerX = bbox.x + bbox.width / 2;

        if (hasFingering) {
          const basePitch = notePitchMap[id];
          if (basePitch) {
            const shownPitch = displayedPitch(basePitch, transpose, false);
            const fingering = fingeringFor(shownPitch);

            const digits = /^\d+$/.test(fingering)
              ? fingering.split('').sort((a, b) => Number(a) - Number(b))
              : [fingering];

            const lineHeight = 250;
            const bottomY = bbox.y - 120;
            const topY = bottomY - (digits.length - 1) * lineHeight;

            const textEl = document.createElementNS(SVG_NS, 'text');
            textEl.setAttribute('class', 'trumpet-fingering-label');
            textEl.setAttribute('x', String(centerX));
            textEl.setAttribute('y', String(topY));
            textEl.setAttribute('text-anchor', 'middle');
            textEl.setAttribute('font-size', '250');

            digits.forEach((digit, idx) => {
              const tspan = document.createElementNS(SVG_NS, 'tspan');
              tspan.setAttribute('x', String(centerX));
              if (idx > 0) {
                tspan.setAttribute('dy', String(lineHeight));
              }
              tspan.textContent = digit;
              textEl.appendChild(tspan);
            });

            noteEl.parentNode?.appendChild(textEl);
          }
        }

        if (isOctaveDown) {
          const badgeEl = document.createElementNS(SVG_NS, 'text');
          badgeEl.setAttribute('class', 'trumpet-octave-badge');
          badgeEl.setAttribute('x', String(centerX));
          badgeEl.setAttribute('y', String(bbox.y + bbox.height + 260));
          badgeEl.setAttribute('text-anchor', 'middle');
          badgeEl.setAttribute('font-size', '210');
          badgeEl.textContent = '8vb';
          noteEl.parentNode?.appendChild(badgeEl);
        }
      } catch {
        // getBBox can throw if element is detached
      }
    });
  }, [svgPages, fingeringNoteIds, octaveDownNoteIds, notePitchMap, transpose]);

  // Apply live playback & start-cursor highlights to SVG notes
  useEffect(() => {
    const wrapper = pagesWrapperRef.current;
    if (!wrapper) return;

    wrapper.querySelectorAll('.note-playing, .note-start-cursor').forEach(el => {
      el.classList.remove('note-playing', 'note-start-cursor');
    });

    const findNote = (id: string): Element | null => {
      const el = document.getElementById(id);
      return el && wrapper.contains(el) && el.classList.contains('note') ? el : null;
    };

    if (startNoteId) {
      findNote(startNoteId)?.classList.add('note-start-cursor');
    }

    let firstPlayingEl: Element | null = null;
    activeNoteIds.forEach(id => {
      const el = findNote(id);
      if (el) {
        el.classList.add('note-playing');
        if (!firstPlayingEl) firstPlayingEl = el;
      }
    });

    if (firstPlayingEl && isPlaying) {
      const rect = (firstPlayingEl as Element).getBoundingClientRect();
      const container = containerRef.current;
      if (container) {
        const cRect = container.getBoundingClientRect();
        if (rect.top < cRect.top + 40 || rect.bottom > cRect.bottom - 40) {
          (firstPlayingEl as Element).scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }
  }, [activeNoteIds, startNoteId, isPlaying, svgPages]);

  // Persist annotations (localStorage immediately, then Google Sheets) after user edits
  useEffect(() => {
    if (!xml || savedSnapshotRef.current === null) return;

    const snapshot = annotationSnapshot(
      transpose,
      measuresPerRow,
      Array.from(fingeringNoteIds),
      Array.from(octaveDownNoteIds)
    );
    if (snapshot === savedSnapshotRef.current) {
      pendingSaveRef.current = null;
      window.clearTimeout(saveTimerRef.current);
      return;
    }

    const save = () => {
      pendingSaveRef.current = null;
      savedSnapshotRef.current = snapshot;
      const newAnnotations: SongAnnotations = {
        transpose,
        measuresPerRow,
        fingeringNoteIds: Array.from(fingeringNoteIds),
        octaveDownNoteIds: Array.from(octaveDownNoteIds),
        updatedAt: new Date().toISOString(),
      };
      saveSongAnnotations(entry.id, newAnnotations)
        .then(ok => onAnnotationsSyncedRef.current?.(ok))
        .catch(() => onAnnotationsSyncedRef.current?.(false));
    };

    pendingSaveRef.current = save;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(save, SAVE_DEBOUNCE_MS);
  }, [entry.id, xml, transpose, measuresPerRow, fingeringNoteIds, octaveDownNoteIds]);

  // Flush an unsaved edit when leaving the song (e.g. clicking back within 500 ms)
  useEffect(
    () => () => {
      window.clearTimeout(saveTimerRef.current);
      pendingSaveRef.current?.();
    },
    []
  );

  const handleTogglePlay = useCallback(() => {
    const player = playerRef.current;
    if (!player || !playbackScore) return;

    if (isPlaying) {
      const pausedQ = player.pause();
      setIsPlaying(false);
      setCountInDisplay(null);
      setStartQstamp(pausedQ);
    } else {
      // Stop standalone metronome if running to avoid double clicks
      if (metronomeRunning) {
        metronomeRef.current?.stop();
        setMetronomeRunning(false);
        setActiveBeat(null);
      }

      const startPos =
        startQstamp >= playbackScore.totalQstamp - 0.1 ? 0 : startQstamp;
      setIsPlaying(true);
      player.play(startPos, {
        bpm,
        pitchOffsetSemitones: concertBbPitch ? -2 : 0,
        countInBeats: enableCountIn ? beatsPerMeasure : 0,
        metronomeDuringPlay: metronomeSyncWithPlay,
        beatsPerMeasure,
        volume: 0.82,
      });
    }
  }, [
    isPlaying,
    playbackScore,
    metronomeRunning,
    startQstamp,
    bpm,
    concertBbPitch,
    enableCountIn,
    beatsPerMeasure,
    metronomeSyncWithPlay,
  ]);

  const handleStopPlay = useCallback(() => {
    playerRef.current?.stop();
    setIsPlaying(false);
    setCountInDisplay(null);
    setCurrentQstamp(startQstamp);
    setActiveNoteIds(new Set());
  }, [startQstamp]);

  // Keyboard shortcuts: Esc = close form / back, Space = play/pause
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditable =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target?.isContentEditable;
      if (e.key === 'Escape') {
        if (logFormOpen) {
          setLogFormOpen(false);
          return;
        }
        // Ignore Esc while another dialog (e.g. Settings) is open
        if (document.querySelector('[role="dialog"]')) return;
        onBack();
      } else if (e.code === 'Space' && !isEditable && tag !== 'BUTTON') {
        e.preventDefault();
        handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack, handleTogglePlay, logFormOpen]);

  const submitPracticeLog = () => {
    onLogPractice(entry, transpose, logNotes);
    setLogNotes('');
    setLogFormOpen(false);
  };

  const handleSelectStartMeasure = (measureNum: number) => {
    if (!playbackScore) return;
    const target = playbackScore.measures.find(m => m.measureNumber === measureNum);
    if (!target) return;

    if (isPlaying) {
      playerRef.current?.stop();
      setIsPlaying(false);
      setCountInDisplay(null);
    }
    setStartQstamp(target.startQstamp);
    setCurrentQstamp(target.startQstamp);
    setCurrentMeasure(measureNum);
    setStartNoteId(null);
  };

  const handleScrub = (q: number) => {
    if (!playbackScore) return;
    if (isPlaying) {
      playerRef.current?.stop();
      setIsPlaying(false);
      setCountInDisplay(null);
    }
    setStartQstamp(q);
    setCurrentQstamp(q);
    setStartNoteId(null);

    let mNum = playbackScore.timelineMeasures[0]?.measureNumber ?? 1;
    for (const slot of playbackScore.timelineMeasures) {
      if (slot.startQstamp <= q + 0.001) mNum = slot.measureNumber;
      else break;
    }
    setCurrentMeasure(mNum);
  };

  const handleToggleMetronome = () => {
    const metro = metronomeRef.current;
    if (!metro) return;
    if (metronomeRunning) {
      metro.stop();
      setMetronomeRunning(false);
      setActiveBeat(null);
    } else {
      metro.configure({
        bpm,
        beatsPerMeasure,
        subdivision,
        accentFirstBeat,
        volume: 0.75,
      });
      metro.start();
      setMetronomeRunning(true);
    }
  };

  const handleTapTempo = () => {
    const now = performance.now();
    const taps = tapTimesRef.current;
    if (taps.length > 0 && now - taps[taps.length - 1] > 2000) {
      taps.length = 0;
    }
    taps.push(now);
    if (taps.length > 6) taps.shift();
    if (taps.length >= 2) {
      let sum = 0;
      for (let i = 1; i < taps.length; i++) {
        sum += taps[i] - taps[i - 1];
      }
      const avgMs = sum / (taps.length - 1);
      const estimatedBpm = Math.round(60000 / avgMs);
      setBpm(Math.max(40, Math.min(220, estimatedBpm)));
    }
  };

  const handleNoteClick = useCallback(
    (noteId: string) => {
      if (clickMode === 'View') {
        // In View mode, clicking any note sets it as the playback start point!
        if (playbackScore && playbackScore.noteStartById[noteId] !== undefined) {
          const q = playbackScore.noteStartById[noteId];
          if (isPlaying) {
            playerRef.current?.stop();
            setIsPlaying(false);
            setCountInDisplay(null);
          }
          setStartQstamp(q);
          setCurrentQstamp(q);
          setStartNoteId(noteId);

          let mNum = playbackScore.timelineMeasures[0]?.measureNumber ?? 1;
          for (const slot of playbackScore.timelineMeasures) {
            if (slot.startQstamp <= q + 0.001) mNum = slot.measureNumber;
            else break;
          }
          setCurrentMeasure(mNum);
        }
        return;
      }

      if (clickMode === 'Fingering') {
        setFingeringNoteIds(prev => toggleNoteId(prev, noteId));
      } else if (clickMode === 'OctaveDown') {
        setOctaveDownNoteIds(prev => toggleNoteId(prev, noteId));
      }
    },
    [clickMode, playbackScore, isPlaying]
  );

  const handleSvgClick = (e: React.MouseEvent) => {
    const target = e.target as Element;
    const noteGroup = target.closest('g.note');
    if (noteGroup) {
      const noteId = noteGroup.getAttribute('id');
      if (noteId) {
        handleNoteClick(noteId);
        return;
      }
    }

    // In View mode, clicking anywhere inside a measure also sets playback start to that measure
    if (clickMode === 'View' && playbackScore) {
      const measureGroup = target.closest('g.measure');
      const measureId = measureGroup?.getAttribute('id');
      if (measureId && playbackScore.measureStartById[measureId] !== undefined) {
        const mPoint = playbackScore.measures.find(m => m.measureId === measureId);
        if (mPoint) {
          handleSelectStartMeasure(mPoint.measureNumber);
        }
      }
    }
  };

  const handleToggleAllFingerings = () => {
    const allIds = Object.keys(notePitchMap);
    if (fingeringNoteIds.size >= allIds.length && allIds.length > 0) {
      setFingeringNoteIds(new Set());
    } else {
      setFingeringNoteIds(new Set(allIds));
    }
  };

  const handleReset = () => {
    if (window.confirm('確定要重設這首樂曲的移調、分行與所有標註嗎？')) {
      setTranspose(0);
      setMeasuresPerRow('Auto');
      setZoom(1);
      setFingeringNoteIds(new Set());
      setOctaveDownNoteIds(new Set());
    }
  };

  const displayedKey = transposedKeyName(entry.defaultKey, transpose);
  const allNoteCount = Object.keys(notePitchMap).length;
  const allFingeringsShown = allNoteCount > 0 && fingeringNoteIds.size >= allNoteCount;
  const totalMeasures = playbackScore?.measures.length || 0;
  const lastPrintedMeasure =
    playbackScore && playbackScore.measures.length > 0
      ? playbackScore.measures[playbackScore.measures.length - 1].endMeasureNumber
      : 0;

  if (loading || engineLoading) {
    return (
      <div className="flex items-center justify-center h-full bg-[#F8F7F4]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-2 border-amber-700 border-t-transparent mx-auto mb-3" />
          <p className="text-sm font-medium text-stone-700">
            {engineLoading ? '啟動 Verovio 樂譜引擎中...' : `載入「${entry.title}」...`}
          </p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-6 bg-[#F8F7F4]">
        <div className="bg-white border border-stone-200 rounded-2xl p-6 max-w-md w-full text-center shadow-sm">
          <p className="text-red-600 font-medium mb-4">{error}</p>
          <button
            onClick={onBack}
            className="px-4 py-2 bg-stone-900 text-white text-sm font-medium rounded-xl hover:bg-stone-800 transition-colors"
          >
            返回樂曲庫
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-[#EFECE6]">
      {/* Primary Toolbar */}
      <div className="bg-white border-b border-stone-200 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs z-10">
        {/* Left: Back + Song info */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => {
              playerRef.current?.stop();
              metronomeRef.current?.stop();
              onBack();
            }}
            className="px-3 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-xl text-sm font-medium transition-colors shrink-0"
          >
            ← 返回
          </button>
          <div className="min-w-0">
            <h2 className="font-bold text-sm sm:text-base text-stone-900 truncate leading-tight">
              {entry.title}
            </h2>
            <p className="text-[11px] text-stone-500 truncate leading-tight">
              {entry.songType} · {entry.level} · {entry.ensemble} · {displayedKey}
              {svgPages.length > 0 && ` · 共 ${svgPages.length} 頁`}
            </p>
          </div>
        </div>

        {/* Right: Notation & Practice Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Measures per row */}
          <div className="flex items-center gap-1.5 bg-stone-50 border border-stone-200 rounded-xl px-2.5 py-1">
            <label htmlFor="mpr-select" className="text-xs text-stone-500">
              每行
            </label>
            <select
              id="mpr-select"
              value={measuresPerRow}
              onChange={e => setMeasuresPerRow(e.target.value as MeasuresPerRow)}
              className="text-xs font-medium bg-transparent text-stone-800 focus:outline-none"
            >
              <option value="Auto">自動</option>
              <option value="2">2 小節</option>
              <option value="3">3 小節</option>
              <option value="4">4 小節</option>
              <option value="6">6 小節</option>
            </select>
          </div>

          {/* Zoom */}
          <div className="flex items-center bg-stone-50 border border-stone-200 rounded-xl overflow-hidden">
            <button
              onClick={() => setZoom(z => Math.max(0.7, +(z - 0.1).toFixed(1)))}
              disabled={zoom <= 0.7}
              aria-label="縮小"
              className="px-2 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-200 disabled:opacity-40 transition-colors"
            >
              −
            </button>
            <span className="px-2 text-xs font-medium text-stone-700 tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom(z => Math.min(1.5, +(z + 0.1).toFixed(1)))}
              disabled={zoom >= 1.5}
              aria-label="放大"
              className="px-2 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-200 disabled:opacity-40 transition-colors"
            >
              +
            </button>
          </div>

          {/* Transpose */}
          <div className="flex items-center bg-stone-50 border border-stone-200 rounded-xl overflow-hidden">
            <button
              onClick={() => setTranspose(t => Math.max(-12, t - 1))}
              disabled={transpose <= -12}
              aria-label="降一個半音"
              className="px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-200 disabled:opacity-40 transition-colors"
            >
              ♭ −1
            </button>
            <button
              onClick={() => setTranspose(0)}
              title="點擊重設移調"
              className="px-2.5 py-1 text-xs font-semibold text-stone-800 hover:bg-stone-100 tabular-nums min-w-[68px] text-center"
            >
              {transpose === 0 ? entry.defaultKey : `${transpose > 0 ? '+' : ''}${transpose} (${displayedKey})`}
            </button>
            <button
              onClick={() => setTranspose(t => Math.min(12, t + 1))}
              disabled={transpose >= 12}
              aria-label="升一個半音"
              className="px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-200 disabled:opacity-40 transition-colors"
            >
              +1 ♯
            </button>
          </div>

          {/* Click Mode Segmented Control */}
          <div className="flex items-center bg-stone-100 p-0.5 rounded-xl border border-stone-200">
            {(
              [
                { id: 'View', label: '檢視/起點' },
                { id: 'Fingering', label: '指法' },
                { id: 'OctaveDown', label: '低八度' },
              ] as Array<{ id: ClickMode; label: string }>
            ).map(mode => (
              <button
                key={mode.id}
                onClick={() => setClickMode(mode.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-all ${
                  clickMode === mode.id
                    ? mode.id === 'OctaveDown'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-amber-700 text-white shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          <button
            onClick={handleToggleAllFingerings}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-xl border transition-colors ${
              allFingeringsShown
                ? 'bg-amber-50 text-amber-800 border-amber-300'
                : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
            }`}
          >
            {allFingeringsShown ? '隱藏全部指法' : '全部指法'}
          </button>

          <button
            onClick={handleReset}
            className="px-2.5 py-1.5 text-xs font-medium text-stone-600 bg-white border border-stone-200 rounded-xl hover:bg-stone-50 transition-colors"
          >
            重設
          </button>
          <button
            type="button"
            onClick={() => onLogPractice(entry, transpose)}
            title="一鍵記錄今天練習了這首（不含備註）"
            className={`px-2.5 py-1.5 text-xs font-medium rounded-xl border transition-colors ${
              playedToday
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
            }`}
          >
            {playedToday ? '✓ 今日已練習' : 'Played Today'}
          </button>
          <button
            type="button"
            onClick={() => setLogFormOpen(o => !o)}
            aria-expanded={logFormOpen}
            className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 shadow-xs transition-colors"
          >
            ✓ 記錄練習…
          </button>
        </div>
      </div>

      {/* Log Practice form with optional short notes */}
      {logFormOpen && (
        <form
          className="bg-emerald-50 border-b border-emerald-200 px-3 sm:px-4 py-2 flex flex-wrap items-center gap-2"
          onSubmit={e => {
            e.preventDefault();
            submitPracticeLog();
          }}
        >
          <label htmlFor="practice-notes" className="text-xs font-medium text-emerald-900">
            練習備註（選填）
          </label>
          <input
            id="practice-notes"
            type="text"
            autoFocus
            maxLength={MAX_NOTES_LENGTH}
            value={logNotes}
            onChange={e => setLogNotes(e.target.value)}
            placeholder="例如：第 9–16 小節換氣、高音 G 不穩"
            className="flex-1 min-w-[200px] px-3 py-1.5 text-sm bg-white border border-emerald-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
          />
          <span className="text-[11px] text-emerald-800/70 tabular-nums">
            {logNotes.length}/{MAX_NOTES_LENGTH}
          </span>
          <span className="text-[11px] text-emerald-800/70">
            移調 {transpose > 0 ? '+' : ''}
            {transpose}
          </span>
          <button
            type="submit"
            className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700"
          >
            儲存紀錄
          </button>
          <button
            type="button"
            onClick={() => setLogFormOpen(false)}
            className="px-2.5 py-1.5 text-xs font-medium text-emerald-900 hover:underline"
          >
            取消
          </button>
        </form>
      )}

      {/* Audio Playback & Metronome Dock */}
      <div className="bg-white/95 border-b border-stone-200 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2.5">
        {/* Left: Play/Pause, Stop, Start Measure, Scrub */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePlay}
            disabled={!playbackScore || playbackScore.notes.length === 0}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all shadow-2xs flex items-center gap-1.5 disabled:opacity-40 ${
              isPlaying
                ? 'bg-amber-600 text-white hover:bg-amber-700'
                : 'bg-amber-700 text-white hover:bg-amber-800'
            }`}
          >
            <span>{isPlaying ? '⏸ 暫停' : '▶ 播放小號'}</span>
            {countInDisplay !== null && (
              <span className="px-1.5 py-0.2 bg-white/20 rounded-md tabular-nums">
                預備 {countInDisplay}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={handleStopPlay}
            disabled={!isPlaying && currentQstamp === startQstamp}
            aria-label="停止播放"
            className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-stone-100 text-stone-700 hover:bg-stone-200 disabled:opacity-40 transition-colors"
          >
            ■
          </button>

          {/* Start Measure Picker */}
          {totalMeasures > 0 && (
            <div className="flex items-center gap-1.5 bg-stone-50 border border-stone-200 rounded-xl px-2.5 py-1">
              <label htmlFor="start-measure-select" className="text-xs text-stone-500">
                起點
              </label>
              <select
                id="start-measure-select"
                value={currentMeasure}
                onChange={e => handleSelectStartMeasure(Number(e.target.value))}
                className="text-xs font-medium bg-transparent text-stone-800 focus:outline-none tabular-nums"
              >
                {playbackScore?.measures.map(m => (
                  <option key={m.measureId} value={m.measureNumber}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Scrub progress bar */}
          {playbackScore && playbackScore.totalQstamp > 0 && (
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={playbackScore.totalQstamp}
                step={0.5}
                value={Math.min(currentQstamp, playbackScore.totalQstamp)}
                onChange={e => handleScrub(Number(e.target.value))}
                aria-label="播放進度"
                className="w-24 sm:w-36 accent-amber-700 cursor-pointer"
              />
              <span className="text-[11px] text-stone-500 tabular-nums whitespace-nowrap">
                m.{currentMeasure}/{lastPrintedMeasure}
              </span>
              {playbackScore.hasRepeats && (
                <span
                  title="已啟用樂譜反覆記號與一、二房子播放"
                  className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200"
                >
                  含反覆
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: Quick BPM, Bb Pitch, Count-In, Metronome Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Quick BPM */}
          <div className="flex items-center bg-stone-50 border border-stone-200 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setBpm(b => Math.max(40, b - 4))}
              className="px-2 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-200"
              aria-label="減慢速度"
            >
              −
            </button>
            <span className="px-2 text-xs font-semibold text-stone-800 tabular-nums">
              ♩={bpm}
            </span>
            <button
              type="button"
              onClick={() => setBpm(b => Math.min(220, b + 4))}
              className="px-2 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-200"
              aria-label="加快速度"
            >
              +
            </button>
          </div>

          {/* Bb Concert Pitch vs Written Pitch */}
          <button
            type="button"
            onClick={() => setConcertBbPitch(p => !p)}
            title="切換 Bb 小號實音（降大二度）或記譜音高"
            className={`px-2.5 py-1 text-xs font-medium rounded-xl border transition-colors ${
              concertBbPitch
                ? 'bg-amber-50 text-amber-900 border-amber-200'
                : 'bg-stone-50 text-stone-600 border-stone-200'
            }`}
          >
            {concertBbPitch ? 'Bb 實音' : '記譜音'}
          </button>

          {/* Count-in toggle */}
          <button
            type="button"
            onClick={() => setEnableCountIn(c => !c)}
            className={`px-2.5 py-1 text-xs font-medium rounded-xl border transition-colors ${
              enableCountIn
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-stone-50 text-stone-500 border-stone-200'
            }`}
          >
            預備拍
          </button>

          {/* Metronome Panel Toggle */}
          <button
            type="button"
            onClick={() => setMetronomeOpen(o => !o)}
            className={`px-3 py-1 text-xs font-semibold rounded-xl border transition-all flex items-center gap-1.5 ${
              metronomeRunning
                ? 'bg-rose-50 text-rose-700 border-rose-300'
                : metronomeOpen
                  ? 'bg-stone-900 text-white border-stone-900'
                  : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
            }`}
          >
            <span>拍子機</span>
            {metronomeRunning && (
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
            )}
          </button>
        </div>
      </div>

      {/* Collapsible 拍子機 Panel */}
      {metronomeOpen && (
        <MetronomePanel
          bpm={bpm}
          onBpmChange={setBpm}
          onTapTempo={handleTapTempo}
          beatsPerMeasure={beatsPerMeasure}
          onBeatsPerMeasureChange={setBeatsPerMeasure}
          subdivision={subdivision}
          onSubdivisionChange={setSubdivision}
          accentFirstBeat={accentFirstBeat}
          onAccentChange={setAccentFirstBeat}
          syncWithPlay={metronomeSyncWithPlay}
          onSyncWithPlayChange={setMetronomeSyncWithPlay}
          isRunning={metronomeRunning}
          onToggleRun={handleToggleMetronome}
          activeBeat={activeBeat}
          activeSub={activeSub}
        />
      )}

      {/* Mode Hint Banner */}
      {clickMode !== 'View' ? (
        <div
          className={`px-4 py-1.5 text-xs font-medium flex items-center justify-between ${
            clickMode === 'Fingering'
              ? 'bg-amber-50 text-amber-900 border-b border-amber-200'
              : 'bg-blue-50 text-blue-900 border-b border-blue-200'
          }`}
        >
          <span>
            {clickMode === 'Fingering'
              ? `指法標註模式：點擊樂譜上的任意音符以顯示或隱藏 Bb 小號指法（已標註 ${fingeringNoteIds.size} 個音符）`
              : `低八度模式：點擊樂譜上的任意音符以降低或還原八度（已調整 ${octaveDownNoteIds.size} 個音符）`}
          </span>
          <button
            onClick={() => setClickMode('View')}
            className="underline font-semibold ml-3 shrink-0"
          >
            完成
          </button>
        </div>
      ) : (
        <div className="px-4 py-1 text-[11px] text-stone-500 bg-stone-50/70 border-b border-stone-200/70 flex items-center justify-between">
          <span>提示：點擊任意音符或小節即可設定播放起點，按空白鍵（Space）快速播放／暫停。</span>
          {startQstamp > 0 && (
            <button
              type="button"
              onClick={() => handleSelectStartMeasure(1)}
              className="text-amber-700 hover:underline font-medium ml-2 shrink-0"
            >
              回到第 1 小節
            </button>
          )}
        </div>
      )}

      {/* Sheet Music Pages */}
      <div
        ref={containerRef}
        className={`flex-1 overflow-auto p-4 sm:p-6 ${
          clickMode === 'Fingering'
            ? 'sheet-interactive-fingering'
            : clickMode === 'OctaveDown'
              ? 'sheet-interactive-octave'
              : 'sheet-interactive-view'
        }`}
        onClick={handleSvgClick}
      >
        {renderError ? (
          <div className="max-w-lg mx-auto bg-white border border-red-200 rounded-2xl p-6 text-center shadow-sm">
            <p className="text-sm font-medium text-red-600 mb-3">{renderError}</p>
            <button
              onClick={handleReset}
              className="px-4 py-2 text-xs font-medium bg-stone-900 text-white rounded-xl hover:bg-stone-800"
            >
              重設設定並重試
            </button>
          </div>
        ) : (
          <div ref={pagesWrapperRef} className="max-w-5xl mx-auto space-y-6">
            {svgPages.map((pageSvg, idx) => (
              <div
                key={idx}
                className="sheet-svg-page bg-white rounded-2xl shadow-md border border-stone-200/90 overflow-hidden"
              >
                <div dangerouslySetInnerHTML={{ __html: pageSvg }} />
                {svgPages.length > 1 && (
                  <div className="px-4 py-2 bg-stone-50 border-t border-stone-100 text-right text-[11px] font-medium text-stone-400 tabular-nums">
                    第 {idx + 1} / {svgPages.length} 頁
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
