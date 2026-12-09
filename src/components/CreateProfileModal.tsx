import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Check, RefreshCw, X } from 'lucide-react';
import { ALLOWED_ORIGINS, type AllowedOrigin, type ProxyTestResult } from '../types.ts';

interface CreateProfileModalProps {
  open: boolean;
  mode: 'create-profile' | 'add-account';
  activeProfileName?: string;
  companionMode: 'loading' | 'companion' | 'pure-web';
  onClose: () => void;
  onCreateProfile: (
    profileName: string,
    accounts: Array<{ name: string; origin: AllowedOrigin }>,
    proxyUrl?: string | null,
  ) => Promise<unknown>;
  onTestProxy: (proxyUrl: string, origin: AllowedOrigin) => Promise<ProxyTestResult>;
  onAddAccount: (name: string, origin: AllowedOrigin) => Promise<unknown>;
}

export function CreateProfileModal({
  open,
  mode,
  activeProfileName,
  companionMode,
  onClose,
  onCreateProfile,
  onTestProxy,
  onAddAccount,
}: CreateProfileModalProps) {
  const [profileName, setProfileName] = useState('');
  const [slotCount, setSlotCount] = useState<1 | 2 | 3>(3);
  const [slotNames, setSlotNames] = useState<[string, string, string]>([
    'Account 1',
    'Account 2',
    'Account 3',
  ]);
  const [singleName, setSingleName] = useState('');
  const [origin, setOrigin] = useState<AllowedOrigin>(ALLOWED_ORIGINS[0]);
  const [proxyDraft, setProxyDraft] = useState('');
  const [testingProxy, setTestingProxy] = useState(false);
  const [proxyTest, setProxyTest] = useState<ProxyTestResult | null>(null);
  const [testedProxyValue, setTestedProxyValue] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedProxy = proxyDraft.trim();
  const activeProxyTest =
    testedProxyValue !== null && testedProxyValue === trimmedProxy ? proxyTest : null;

  async function handleTestProxy() {
    setFormError(null);
    if (!trimmedProxy) {
      setFormError('Paste a proxy address first to test it.');
      return;
    }
    setTestingProxy(true);
    try {
      const res = await onTestProxy(trimmedProxy, origin);
      setProxyTest(res);
      setTestedProxyValue(trimmedProxy);
    } catch (err: unknown) {
      setProxyTest(null);
      setTestedProxyValue(null);
      setFormError(err instanceof Error ? err.message : 'Failed to test proxy.');
    } finally {
      setTestingProxy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (mode === 'add-account') {
      const trimmed = singleName.trim();
      if (!trimmed) {
        setFormError('Enter an account name.');
        return;
      }
      setSubmitting(true);
      try {
        await onAddAccount(trimmed, origin);
        setSingleName('');
        onClose();
      } catch (err: unknown) {
        setFormError(err instanceof Error ? err.message : 'Failed to add account.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const trimmedProfile = profileName.trim();
    if (!trimmedProfile) {
      setFormError('Enter a profile name.');
      return;
    }
    const chosenSlots = slotNames
      .slice(0, slotCount)
      .map((n, i) => ({ name: n.trim() || `Account ${i + 1}`, origin }));

    setSubmitting(true);
    try {
      await onCreateProfile(trimmedProfile, chosenSlots, trimmedProxy || null);
      setProfileName('');
      setSlotCount(3);
      setSlotNames(['Account 1', 'Account 2', 'Account 3']);
      setProxyDraft('');
      setProxyTest(null);
      setTestedProxyValue(null);
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to create profile.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-elevated)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 id="modal-dialog-title" className="text-sm font-semibold text-[var(--text-primary)]">
            {mode === 'create-profile'
              ? 'New Profile'
              : `Add Account${activeProfileName ? `: ${activeProfileName}` : ''}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            aria-label="Close"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 overflow-y-auto p-5">
          {mode === 'create-profile' ? (
            <>
              <div>
                <label
                  htmlFor="profile-name-input"
                  className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Profile Name
                </label>
                <input
                  id="profile-name-input"
                  type="text"
                  autoFocus
                  maxLength={60}
                  placeholder="Main Trio"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Accounts
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {([1, 2, 3] as const).map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setSlotCount(count)}
                      aria-pressed={slotCount === count}
                      className={`min-h-[40px] rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${
                        slotCount === count
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {count} {count === 1 ? 'Slot' : 'Slots'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {Array.from({ length: slotCount }).map((_, idx) => (
                  <div key={idx} className="flex items-center gap-2.5">
                    <label
                      htmlFor={`slot-name-${idx}`}
                      className="w-12 shrink-0 font-mono text-xs text-[var(--text-muted)]"
                    >
                      0{idx + 1}
                    </label>
                    <input
                      id={`slot-name-${idx}`}
                      type="text"
                      maxLength={60}
                      value={slotNames[idx]}
                      onChange={(e) => {
                        const next = [...slotNames] as [string, string, string];
                        next[idx] = e.target.value;
                        setSlotNames(next);
                      }}
                      placeholder={`Account ${idx + 1}`}
                      className="flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div>
              <label
                htmlFor="single-account-input"
                className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Account Name
              </label>
              <input
                id="single-account-input"
                type="text"
                autoFocus
                maxLength={60}
                placeholder="Account name"
                value={singleName}
                onChange={(e) => setSingleName(e.target.value)}
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="origin-select"
              className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Server
            </label>
            <select
              id="origin-select"
              value={origin}
              onChange={(e) => setOrigin(e.target.value as AllowedOrigin)}
              className="min-h-[40px] w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-sm text-[var(--text-primary)]"
            >
              {ALLOWED_ORIGINS.map((item) => (
                <option key={item} value={item}>
                  {item.replace('https://', '')}
                </option>
              ))}
            </select>
          </div>

          {mode === 'create-profile' && companionMode === 'companion' && (
            <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="create-profile-proxy-input"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Proxy (Optional)
                </label>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Leave empty for Direct IP
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  id="create-profile-proxy-input"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="http://host:port or socks5://user:pass@host:port"
                  value={proxyDraft}
                  onChange={(e) => setProxyDraft(e.target.value)}
                  className="min-h-[40px] min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] placeholder:font-sans placeholder:text-[var(--text-muted)]"
                />
                <button
                  type="button"
                  disabled={testingProxy || !trimmedProxy}
                  onClick={() => void handleTestProxy()}
                  className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${testingProxy ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {testingProxy ? 'Testing...' : 'Test'}
                </button>
              </div>

              {testingProxy && (
                <p
                  role="status"
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-xs text-[var(--text-secondary)]"
                >
                  Testing proxy connection to {origin.replace('https://', '')}...
                </p>
              )}

              {!testingProxy && activeProxyTest && (
                <div
                  role={activeProxyTest.ok ? 'status' : 'alert'}
                  className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                    activeProxyTest.ok
                      ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] text-[var(--text-primary)]'
                  }`}
                >
                  {activeProxyTest.ok ? (
                    <Check
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--signal-live-text)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertTriangle
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--signal-danger-text)]"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium">
                      {activeProxyTest.ok
                        ? `Ready (${activeProxyTest.latencyMs} ms${
                            activeProxyTest.exitIp ? `, IP ${activeProxyTest.exitIp}` : ''
                          })`
                        : activeProxyTest.message}
                    </p>
                    {activeProxyTest.ok && activeProxyTest.targetStatusCode !== null && (
                      <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        {activeProxyTest.normalizedDisplay} · HTTP {activeProxyTest.targetStatusCode}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {companionMode === 'pure-web' && (
            <p className="rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text-primary)]">
              Pure-Web mode shares browser cookies across popups.
            </p>
          )}

          {formError && (
            <p className="text-xs font-medium text-[var(--signal-danger-text)]" role="alert">
              {formError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-md border border-[var(--border-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[40px] rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {submitting
                ? 'Saving...'
                : mode === 'create-profile'
                  ? `Create (${slotCount})`
                  : 'Add Account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
