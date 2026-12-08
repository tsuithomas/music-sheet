// Compact Musician-Grade Metronome (拍子機) Panel
import { MetronomeSubdivision } from '../audio/metronome';

export interface MetronomePanelProps {
  bpm: number;
  onBpmChange: (bpm: number) => void;
  onTapTempo: () => void;
  beatsPerMeasure: number;
  onBeatsPerMeasureChange: (beats: number) => void;
  subdivision: MetronomeSubdivision;
  onSubdivisionChange: (sub: MetronomeSubdivision) => void;
  accentFirstBeat: boolean;
  onAccentChange: (accent: boolean) => void;
  syncWithPlay: boolean;
  onSyncWithPlayChange: (sync: boolean) => void;
  isRunning: boolean;
  onToggleRun: () => void;
  activeBeat: number | null; // 0-based beat index while running
  activeSub: number;
}

const TIME_SIGS = [
  { label: '2/4', beats: 2 },
  { label: '3/4', beats: 3 },
  { label: '4/4', beats: 4 },
  { label: '6/8', beats: 6 },
];

const SUBDIVISIONS: Array<{ value: MetronomeSubdivision; label: string; symbol: string }> = [
  { value: 1, label: '四分', symbol: '♩' },
  { value: 2, label: '八分', symbol: '♪' },
  { value: 3, label: '三連音', symbol: '³' },
  { value: 4, label: '十六分', symbol: '♬' },
];

export function MetronomePanel({
  bpm,
  onBpmChange,
  onTapTempo,
  beatsPerMeasure,
  onBeatsPerMeasureChange,
  subdivision,
  onSubdivisionChange,
  accentFirstBeat,
  onAccentChange,
  syncWithPlay,
  onSyncWithPlayChange,
  isRunning,
  onToggleRun,
  activeBeat,
  activeSub,
}: MetronomePanelProps) {
  return (
    <div className="bg-stone-50 border-b border-stone-200 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
      {/* Left: Start/Stop + Visual Beat Dots */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onToggleRun}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all shadow-2xs ${
            isRunning
              ? 'bg-rose-600 text-white hover:bg-rose-700'
              : 'bg-stone-900 text-white hover:bg-amber-700'
          }`}
        >
          {isRunning ? '■ 停止拍子機' : '▶ 啟動拍子機'}
        </button>

        {/* Visual Beat Indicator Dots */}
        <div className="flex items-center gap-1.5" aria-label="節拍指示燈">
          {Array.from({ length: beatsPerMeasure }, (_, idx) => {
            const isCurrent = isRunning && activeBeat === idx;
            const isBeatOne = idx === 0 && accentFirstBeat;
            return (
              <div
                key={idx}
                className={`w-3.5 h-3.5 rounded-full transition-all duration-75 flex items-center justify-center ${
                  isCurrent
                    ? isBeatOne
                      ? 'bg-amber-600 scale-125 ring-4 ring-amber-400/40'
                      : activeSub === 0
                        ? 'bg-emerald-600 scale-110 ring-3 ring-emerald-400/30'
                        : 'bg-emerald-400 scale-100'
                    : isBeatOne
                      ? 'bg-amber-200 border border-amber-400'
                      : 'bg-stone-200 border border-stone-300'
                }`}
                title={`第 ${idx + 1} 拍`}
              />
            );
          })}
        </div>
      </div>

      {/* Middle: BPM Slider + Tap Tempo */}
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold text-stone-600 tabular-nums w-16">
          {bpm} BPM
        </span>
        <input
          type="range"
          min={40}
          max={220}
          value={bpm}
          onChange={e => onBpmChange(Number(e.target.value))}
          aria-label="節拍速度 BPM"
          className="w-28 sm:w-36 accent-amber-700 cursor-pointer"
        />
        <button
          type="button"
          onClick={onTapTempo}
          className="px-2.5 py-1 text-xs font-medium bg-white border border-stone-300 text-stone-700 rounded-lg hover:bg-amber-50 hover:border-amber-400 active:scale-95 transition-all"
          title="連續點擊以測定速度"
        >
          Tap 測速
        </button>
      </div>

      {/* Right: Time Sig, Subdivision, Accent & Sync */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Time Signature */}
        <div className="flex items-center bg-white border border-stone-200 rounded-lg p-0.5">
          {TIME_SIGS.map(ts => (
            <button
              key={ts.label}
              type="button"
              onClick={() => onBeatsPerMeasureChange(ts.beats)}
              className={`px-2 py-0.5 text-xs font-medium rounded-md transition-colors ${
                beatsPerMeasure === ts.beats
                  ? 'bg-amber-700 text-white'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {ts.label}
            </button>
          ))}
        </div>

        {/* Subdivisions */}
        <div className="flex items-center bg-white border border-stone-200 rounded-lg p-0.5">
          {SUBDIVISIONS.map(sub => (
            <button
              key={sub.value}
              type="button"
              onClick={() => onSubdivisionChange(sub.value)}
              title={sub.label}
              className={`px-2 py-0.5 text-xs font-medium rounded-md transition-colors ${
                subdivision === sub.value
                  ? 'bg-stone-800 text-white'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {sub.symbol}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-1.5 text-xs text-stone-700 cursor-pointer select-none pl-1">
          <input
            type="checkbox"
            checked={accentFirstBeat}
            onChange={e => onAccentChange(e.target.checked)}
            className="rounded border-stone-300 text-amber-700 focus:ring-amber-600"
          />
          <span>強拍</span>
        </label>

        <label className="flex items-center gap-1.5 text-xs text-stone-700 cursor-pointer select-none pl-1">
          <input
            type="checkbox"
            checked={syncWithPlay}
            onChange={e => onSyncWithPlayChange(e.target.checked)}
            className="rounded border-stone-300 text-amber-700 focus:ring-amber-600"
          />
          <span>隨樂譜伴拍</span>
        </label>
      </div>
    </div>
  );
}
