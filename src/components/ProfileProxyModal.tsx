import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  Globe,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  ALLOWED_ORIGINS,
  type AllowedOrigin,
  type ProfileGroupSummary,
  type ProxyTestResult,
} from '../types.ts';

interface ProfileProxyModalProps {
  open: boolean;
  profile: ProfileGroupSummary | null;
  defaultOrigin: AllowedOrigin;
  activeCount: number;
  readOnlyRemote: boolean;
  bulkBusy: string | null;
  onClose: () => void;
  onTestProxy: (proxyUrl: string, origin: AllowedOrigin) => Promise<ProxyTestResult>;
  onSaveProxy: (profileId: string, proxyUrl: string | null) => Promise<ProfileGroupSummary>;
  onReconnectRunning: (profileId: string) => void;
}

export function ProfileProxyModal({
  open,
  profile,
  defaultOrigin,
  activeCount,
  readOnlyRemote,
  bulkBusy,
  onClose,
  onTestProxy,
  onSaveProxy,
  onReconnectRunning,
}: ProfileProxyModalProps) {
  const [proxyDraft, setProxyDraft] = useState('');
  const [origin, setOrigin] = useState<AllowedOrigin>(defaultOrigin);
  const [maskInput, setMaskInput] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);
  const [testedValue, setTestedValue] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [needsReconnectNotice, setNeedsReconnectNotice] = useState(false);

  useEffect(() => {
    if (!open || !profile) return;
    setProxyDraft(profile.proxyUrl ?? '');
    setOrigin(defaultOrigin);
    setMaskInput(Boolean(profile.proxyHasAuth));
    setTestResult(null);
    setTestedValue(null);
    setStatusMessage(null);
    setErrorMessage(null);
    setNeedsReconnectNotice(false);
    // Reset modal state only when opening or switching profiles, not after saving in-place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, profile?.id]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !profile) return null;

  const trimmedDraft = proxyDraft.trim();
  const isDirtySinceTest = testedValue !== null && testedValue !== trimmedDraft;
  const currentTest = isDirtySinceTest ? null : testResult;
  const savedValue = (profile.proxyUrl ?? '').trim();
  const hasUnsavedChange = trimmedDraft !== savedValue;

  async function handleTest() {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!trimmedDraft) {
      setErrorMessage('Paste a proxy address first before running a test.');
      return;
    }
    setTesting(true);
    try {
      const res = await onTestProxy(trimmedDraft, origin);
      setTestResult(res);
      setTestedValue(trimmedDraft);
    } catch (err: unknown) {
      setTestResult(null);
      setTestedValue(null);
      setErrorMessage(err instanceof Error ? err.message : 'Failed to test proxy.');
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!profile || readOnlyRemote) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setSaving(true);
    try {
      const updated = await onSaveProxy(profile.id, trimmedDraft || null);
      setProxyDraft(updated.proxyUrl ?? '');
      setStatusMessage(
        updated.proxyConfigured
          ? 'Proxy saved for this profile. New launches will use this route.'
          : 'Proxy removed. This profile now uses your direct connection.',
      );
      setNeedsReconnectNotice(activeCount > 0);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save proxy.');
    } finally {
      setSaving(false);
    }
  }

  async function handleClearToDirect() {
    if (!profile || readOnlyRemote) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setSaving(true);
    try {
      await onSaveProxy(profile.id, null);
      setProxyDraft('');
      setTestResult(null);
      setTestedValue(null);
      setStatusMessage('Switched profile to direct connection.');
      setNeedsReconnectNotice(activeCount > 0);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to clear proxy.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="proxy-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-elevated)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 id="proxy-modal-title" className="truncate text-sm font-semibold text-[var(--text-primary)]">
              Network Proxy: {profile.name}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Optional route shared by all {profile.accountCount} slot(s) in this profile.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close proxy settings"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 overflow-y-auto p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Globe
                className={`h-4 w-4 shrink-0 ${
                  profile.proxyConfigured ? 'text-[var(--signal-live-text)]' : 'text-[var(--text-muted)]'
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <div className="text-[11px] text-[var(--text-muted)]">Saved Route</div>
                <div className="truncate font-mono text-xs font-medium text-[var(--text-primary)]">
                  {profile.proxyDisplay ?? 'Direct (Local IP)'}
                </div>
              </div>
            </div>
            {profile.proxyConfigured && profile.proxyHasAuth && (
              <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                Auth bridge
              </span>
            )}
          </div>

          {readOnlyRemote && (
            <p className="rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text-primary)]">
              Remote session is Read-Only. Proxy credentials are hidden and cannot be edited here.
            </p>
          )}

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="profile-proxy-input"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Proxy Address (Optional)
              </label>
              <button
                type="button"
                disabled={readOnlyRemote || !proxyDraft}
                onClick={() => setMaskInput((v) => !v)}
                aria-pressed={maskInput}
                className="inline-flex min-h-[28px] items-center gap-1 rounded px-2 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                {maskInput ? (
                  <>
                    <Eye className="h-3 w-3" aria-hidden="true" />
                    Show
                  </>
                ) : (
                  <>
                    <EyeOff className="h-3 w-3" aria-hidden="true" />
                    Hide
                  </>
                )}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                id="profile-proxy-input"
                type={maskInput ? 'password' : 'text'}
                autoComplete="off"
                spellCheck={false}
                disabled={readOnlyRemote}
                placeholder="http://host:port or socks5://user:pass@host:port"
                value={proxyDraft}
                onChange={(e) => {
                  setProxyDraft(e.target.value);
                  setStatusMessage(null);
                  setErrorMessage(null);
                }}
                className="min-h-[42px] min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] placeholder:font-sans placeholder:text-[var(--text-muted)] disabled:opacity-60"
              />
              {proxyDraft && !readOnlyRemote && (
                <button
                  type="button"
                  onClick={() => {
                    setProxyDraft('');
                    setTestResult(null);
                    setTestedValue(null);
                    setErrorMessage(null);
                    setStatusMessage(null);
                  }}
                  aria-label="Clear proxy input"
                  title="Clear input"
                  className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
              Accepted formats: <code className="font-mono">host:port</code>,{' '}
              <code className="font-mono">host:port:user:pass</code>,{' '}
              <code className="font-mono">http://user:pass@host:port</code>, or{' '}
              <code className="font-mono">socks5://user:pass@host:port</code>. Leave empty for Direct IP.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[180px] flex-1">
              <label
                htmlFor="proxy-test-origin"
                className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Verify Against Game Server
              </label>
              <select
                id="proxy-test-origin"
                value={origin}
                disabled={testing || readOnlyRemote}
                onChange={(e) => setOrigin(e.target.value as AllowedOrigin)}
                className="min-h-[40px] w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-xs text-[var(--text-primary)]"
              >
                {ALLOWED_ORIGINS.map((item) => (
                  <option key={item} value={item}>
                    {item.replace('https://', '')}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={testing || readOnlyRemote || !trimmedDraft}
              onClick={() => void handleTest()}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 sm:min-h-[40px]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {testing ? 'Testing...' : 'Test Proxy'}
            </button>
          </div>

          {testing ? (
            <div
              role="status"
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-3 text-xs text-[var(--text-secondary)]"
            >
              Testing proxy handshake, latency, and reachability to{' '}
              <span className="font-mono text-[var(--text-primary)]">
                {origin.replace('https://', '')}
              </span>
              ...
            </div>
          ) : currentTest ? (
            <div
              role={currentTest.ok ? 'status' : 'alert'}
              className={`space-y-2.5 rounded-md border px-3.5 py-3 text-xs ${
                currentTest.ok
                  ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-soft)]'
                  : 'border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)]'
              }`}
            >
              <div className="flex items-start gap-2">
                {currentTest.ok ? (
                  <Check
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--signal-live-text)]"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--signal-danger-text)]"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-[var(--text-primary)]">
                    {currentTest.ok ? 'Proxy Ready' : 'Proxy Test Failed'}
                  </p>
                  <p className="mt-0.5 break-words text-[var(--text-secondary)]">
                    {currentTest.message}
                  </p>
                </div>
              </div>

              {currentTest.normalizedDisplay && (
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[var(--border-subtle)] pt-2.5 tabular-nums sm:grid-cols-3">
                  <div>
                    <dt className="text-[11px] text-[var(--text-muted)]">Latency</dt>
                    <dd className="font-mono font-semibold text-[var(--text-primary)]">
                      {currentTest.latencyMs} ms
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[var(--text-muted)]">Game HTTP</dt>
                    <dd className="font-mono font-semibold text-[var(--text-primary)]">
                      {currentTest.targetStatusCode !== null
                        ? `HTTP ${currentTest.targetStatusCode}`
                        : 'Unreachable'}
                    </dd>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <dt className="text-[11px] text-[var(--text-muted)]">Exit IP</dt>
                    <dd className="truncate font-mono font-semibold text-[var(--text-primary)]">
                      {currentTest.exitIp ?? 'Unavailable'}
                    </dd>
                  </div>
                </dl>
              )}

              {!currentTest.ok && (
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Verify the protocol, port, and credentials, then run Test Proxy again, or clear the field to use Direct IP.
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2.5 text-xs text-[var(--text-muted)]">
              {trimmedDraft
                ? 'Not tested yet. Run Test Proxy to check latency and game server reachability before launching.'
                : 'No proxy entered. Accounts in this profile will connect directly using your local IP.'}
            </div>
          )}

          {errorMessage && (
            <p
              role="alert"
              className="rounded-md border border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--signal-danger-text)]"
            >
              {errorMessage}
            </p>
          )}

          {statusMessage && (
            <p
              role="status"
              className="rounded-md border border-[var(--signal-live-border)] bg-[var(--signal-live-soft)] px-3 py-2 text-xs font-medium text-[var(--text-primary)]"
            >
              {statusMessage}
            </p>
          )}

          {(needsReconnectNotice || (activeCount > 0 && hasUnsavedChange)) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs">
              <span className="text-[var(--text-primary)]">
                {needsReconnectNotice
                  ? `${activeCount} running session(s) still use the previous network route.`
                  : `${activeCount} session(s) currently running. Reconnect after saving to apply the new route.`}
              </span>
              {needsReconnectNotice && !readOnlyRemote && (
                <button
                  type="button"
                  disabled={bulkBusy !== null}
                  onClick={() => {
                    onReconnectRunning(profile.id);
                    onClose();
                  }}
                  className="min-h-[36px] shrink-0 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {bulkBusy === 'reconnect-all'
                    ? 'Reconnecting...'
                    : `Reconnect Running (${activeCount})`}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
            <div>
              {profile.proxyConfigured && !readOnlyRemote && (
                <button
                  type="button"
                  disabled={saving || testing}
                  onClick={() => void handleClearToDirect()}
                  className="min-h-[44px] rounded-md border border-[var(--signal-danger-border)] px-3 py-2 text-xs font-medium text-[var(--signal-danger-text)] hover:bg-[var(--signal-danger-soft)] disabled:opacity-50 sm:min-h-[40px]"
                >
                  Use Direct IP
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-md border border-[var(--border-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] sm:min-h-[40px]"
              >
                Close
              </button>
              {!readOnlyRemote && (
                <button
                  type="submit"
                  disabled={saving || testing || !hasUnsavedChange}
                  className="min-h-[44px] rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:min-h-[40px]"
                >
                  {saving ? 'Saving...' : trimmedDraft ? 'Save Proxy' : 'Save Direct'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
