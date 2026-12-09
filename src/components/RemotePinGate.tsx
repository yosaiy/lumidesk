import { useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';

interface RemotePinGateProps {
  onLogin: (pin: string) => Promise<void>;
}

export function RemotePinGate({ onLogin }: RemotePinGateProps) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pin.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onLogin(pin.trim());
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Invalid PIN.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-4 text-[var(--text-primary)]">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-elevated)]"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-base font-semibold tracking-tight">LumiDesk Remote</h1>
            <p className="text-xs text-[var(--text-muted)]">Enter PIN to unlock</p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] px-3 py-2 text-xs text-[var(--signal-danger-text)]"
          >
            {error}
          </div>
        )}

        <div>
          <label
            htmlFor="remote-pin-input"
            className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
          >
            Access PIN
          </label>
          <input
            id="remote-pin-input"
            type="password"
            inputMode="numeric"
            autoFocus
            autoComplete="current-password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="PIN"
            className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2.5 text-center font-mono text-base tracking-[0.2em] text-[var(--text-primary)]"
          />
        </div>

        <button
          type="submit"
          disabled={busy || !pin.trim()}
          className="inline-flex min-h-[44px] w-full items-center justify-center rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {busy ? 'Unlocking...' : 'Unlock'}
        </button>
      </form>
    </main>
  );
}
