import { useEffect, useState } from 'react';
import type { AllowedOrigin } from '../types.ts';
import { getLumivaraPortraitUrl, resolveClassId } from '../lib/lumivaraAssets.ts';

interface CharacterPortraitProps {
  origin: AllowedOrigin | string;
  classId?: string | null;
  jobText?: string | null;
  name: string;
  size?: 32 | 36 | 40 | 48;
  dimmed?: boolean;
}

export function CharacterPortrait({
  origin,
  classId,
  jobText,
  name,
  size = 40,
  dimmed = false,
}: CharacterPortraitProps) {
  const src = getLumivaraPortraitUrl(origin, classId, jobText);
  const slug = resolveClassId(classId, jobText);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [src]);

  const initial = (name.trim().slice(0, 1) || '?').toUpperCase();
  const showFallback = failedSrc === src;

  return (
    <div
      style={{ width: size, height: size }}
      className={`relative shrink-0 overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] ${
        dimmed ? 'opacity-55 grayscale-[40%]' : ''
      }`}
      title={slug ? `${name} (${slug})` : name}
    >
      {showFallback ? (
        <span className="flex h-full w-full items-center justify-center text-xs font-bold text-[var(--text-secondary)]">
          {initial}
        </span>
      ) : (
        <img
          src={src}
          width={size}
          height={size}
          alt={slug ? `${name} ${slug} portrait` : `${name} portrait`}
          decoding="async"
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-contain p-0.5"
        />
      )}
    </div>
  );
}
