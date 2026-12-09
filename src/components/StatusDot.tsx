import type { SessionStatus } from '../types.ts';

interface StatusDotProps {
  status: SessionStatus;
  size?: 'sm' | 'md';
}

export function StatusDot({ status, size = 'sm' }: StatusDotProps) {
  const dim = size === 'md' ? 'h-2.5 w-2.5' : 'h-2 w-2';
  const color =
    status === 'active'
      ? 'bg-[var(--signal-live)]'
      : status === 'connecting'
        ? 'bg-[var(--accent)]'
        : 'bg-[var(--dot-idle)]';

  const label =
    status === 'active'
      ? 'Active'
      : status === 'connecting'
        ? 'Connecting'
        : 'Offline';

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-block shrink-0 rounded-full ${dim} ${color}`}
    />
  );
}
