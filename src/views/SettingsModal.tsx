// Settings modal component
import { useState, useEffect } from 'react';
import { loadAppsScriptUrl, saveAppsScriptUrl, isValidAppsScriptUrl } from '../storage/localStore';
import { syncNow, SyncResult } from '../sync/syncClient';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSynced?: (ok: boolean) => void;
}

export function SettingsModal({ isOpen, onClose, onSynced }: SettingsModalProps) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);

  useEffect(() => {
    if (isOpen) {
      setUrl(loadAppsScriptUrl() ?? '');
      setError(null);
      setSyncResult(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const handleSave = () => {
    if (url.trim() && !isValidAppsScriptUrl(url)) {
      setError('網址必須以 https://script.google.com/ 開頭');
      return;
    }
    saveAppsScriptUrl(url);
    setError(null);
    onSynced?.(true);
    onClose();
  };

  const handleTestConnection = async () => {
    if (!url.trim() || !isValidAppsScriptUrl(url)) {
      setError('請先輸入有效的 Apps Script 網址（以 https://script.google.com/ 開頭）');
      return;
    }

    saveAppsScriptUrl(url);
    setSyncing(true);
    setError(null);
    setSyncResult(null);

    try {
      const result = await syncNow();
      setSyncResult(result);
      onSynced?.(result.success);
    } catch (e) {
      setSyncResult({
        success: false,
        syncedCount: 0,
        error: e instanceof Error ? e.message : '未知錯誤',
      });
      onSynced?.(false);
    } finally {
      setSyncing(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-stone-900/50 flex items-center justify-center z-50 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="bg-white rounded-2xl shadow-xl border border-stone-200 w-full max-w-md p-6"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex justify-between items-center mb-4">
          <h2 id="settings-title" className="text-lg font-bold text-stone-900">
            設定
          </h2>
          <button
            onClick={onClose}
            aria-label="關閉設定"
            className="w-8 h-8 rounded-lg text-stone-500 hover:bg-stone-100 hover:text-stone-800"
          >
            ✕
          </button>
        </div>

        <div className="mb-4">
          <label htmlFor="apps-script-url" className="block text-sm font-medium text-stone-800 mb-1">
            Google Apps Script 網址
          </label>
          <input
            id="apps-script-url"
            type="url"
            value={url}
            onChange={e => setUrl(e.target.value)}
            placeholder="https://script.google.com/macros/s/.../exec"
            className="w-full px-3 py-2 border border-stone-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-600/30 focus:border-amber-700"
          />
          <p className="text-xs text-stone-500 mt-1">
            將部署好的 Web App 網址貼在此處。留空則只儲存在這台裝置。
          </p>
          {error && <p className="text-sm text-red-600 mt-1">{error}</p>}
        </div>

        {syncResult && (
          <div
            role="status"
            className={`p-3 rounded-xl mb-4 text-sm ${
              syncResult.success ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'
            }`}
          >
            {syncResult.success
              ? `連線成功，已同步 ${syncResult.syncedCount} 筆資料`
              : `同步失敗：${syncResult.error}`}
          </div>
        )}

        <div className="flex gap-2">
          <button
            onClick={handleTestConnection}
            disabled={syncing}
            className="flex-1 px-4 py-2 bg-amber-700 text-white text-sm font-medium rounded-xl hover:bg-amber-800 disabled:opacity-50"
          >
            {syncing ? '同步中...' : '測試連線 / 立即同步'}
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-2 bg-stone-100 text-stone-800 text-sm font-medium rounded-xl hover:bg-stone-200"
          >
            儲存
          </button>
        </div>
      </div>
    </div>
  );
}
