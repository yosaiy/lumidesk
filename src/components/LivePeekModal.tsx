import { useCallback, useEffect, useState } from 'react';
import { Camera, Eye, RefreshCw, X } from 'lucide-react';
import { sessionClient } from '../api/sessionClient.ts';
import type { AccountWithSession, LaunchMode } from '../types.ts';

interface LivePeekModalProps {
  account: AccountWithSession | null;
  readOnlyRemote?: boolean;
  onClose: () => void;
  onLaunch: (id: string, launchMode?: LaunchMode, manualWindow?: boolean) => void;
}

const INTERVAL_OPTIONS = [
  { label: 'Manual', ms: 0 },
  { label: '2s', ms: 2000 },
  { label: '5s', ms: 5000 },
  { label: '10s', ms: 10000 },
] as const;

export function LivePeekModal({
  account,
  readOnlyRemote = false,
  onClose,
  onLaunch,
}: LivePeekModalProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [capturedAt, setCapturedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intervalMs, setIntervalMs] = useState<number>(5000);

  const fetchShot = useCallback(async () => {
    if (!account) return;
    setLoading(true);
    try {
      const res = await sessionClient.captureScreenshot(account.id, 'jpeg', 68);
      if (res.ok && res.dataUrl) {
        setDataUrl(res.dataUrl);
        setCapturedAt(res.capturedAt);
        setError(null);
      } else {
        setError(res.message ?? 'Could not capture screenshot.');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Screenshot failed.');
    } finally {
      setLoading(false);
    }
  }, [account]);

  useEffect(() => {
    if (!account) {
      setDataUrl(null);
      setCapturedAt(null);
      setError(null);
      return;
    }
    void fetchShot();
  }, [account?.id, fetchShot]);

  useEffect(() => {
    if (!account || intervalMs <= 0) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchShot();
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [account, intervalMs, fetchShot]);

  useEffect(() => {
    if (!account) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [account, onClose]);

  if (!account) return null;

  const isTrueHeadless = account.launchMode === 'headless';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Live peek for ${account.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-elevated)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Camera className="h-4 w-4 shrink-0 text-[var(--signal-info-text)]" aria-hidden="true" />
            <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              Peek: {account.name}
            </h2>
            <span
              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                isTrueHeadless
                  ? 'bg-[var(--signal-info-soft)] text-[var(--signal-info-text)]'
                  : 'bg-[var(--signal-live-soft)] text-[var(--signal-live-text)]'
              }`}
            >
              {isTrueHeadless ? 'Headless' : 'Window'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5 text-xs">
              {INTERVAL_OPTIONS.map((opt) => (
                <button
                  key={opt.ms}
                  type="button"
                  onClick={() => setIntervalMs(opt.ms)}
                  className={`min-h-[28px] rounded px-2 py-0.5 font-medium transition-colors ${
                    intervalMs === opt.ms
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchShot()}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>

            {isTrueHeadless && !readOnlyRemote && (
              <button
                type="button"
                onClick={() => {
                  onLaunch(account.id, 'window', true);
                  onClose();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 text-xs font-medium text-[var(--accent-text)] hover:opacity-90"
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                Window
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="relative flex min-h-[320px] flex-1 items-center justify-center overflow-auto bg-[var(--bg-canvas)] p-3">
          {error && (
            <div className="rounded-md border border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] px-4 py-2.5 text-xs text-[var(--signal-danger-text)]">
              {error}
            </div>
          )}
          {!error && !dataUrl && (
            <div className="text-xs text-[var(--text-muted)]">Capturing screen...</div>
          )}
          {dataUrl && (
            <img
              src={dataUrl}
              width={1280}
              height={720}
              alt={`Live screen of ${account.name}`}
              className="max-h-[72vh] w-auto rounded border border-[var(--border-subtle)] object-contain"
            />
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-2 text-[11px] text-[var(--text-muted)]">
          <span>Read-only snapshot. Session keeps running.</span>
          <span className="font-mono tabular-nums">
            {capturedAt ? new Date(capturedAt).toLocaleTimeString() : '--'}
          </span>
        </div>
      </div>
    </div>
  );
}
