import type { AllowedOrigin } from '../types.ts';

const KNOWN_CLASS_IDS = new Set([
  'novice',
  'swordman',
  'mage',
  'archer',
  'acolyte',
  'merchant',
  'thief',
  'mamushi',
  'nekobaku',
  'kensei',
  'ironfist',
  'necromancer',
  'king',
  'sinister',
  'templar',
  'angler',
  'harvestknight',
  'berserker',
  'battlechef',
  'mechanist',
  'spellblade',
]);

export function resolveClassId(
  classId?: string | null,
  jobText?: string | null,
): string | null {
  const candidates = [classId, jobText];
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!cleaned) continue;
    if (KNOWN_CLASS_IDS.has(cleaned)) return cleaned;
    if (cleaned.includes('swordsman') || cleaned.includes('swordman')) return 'swordman';
    for (const id of KNOWN_CLASS_IDS) {
      if (cleaned.includes(id)) return id;
    }
  }
  return null;
}

function buildLocalAssetUrl(origin: AllowedOrigin | string, assetPath: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `/api/game-asset?origin=${encodeURIComponent(cleanOrigin)}&path=${encodeURIComponent(assetPath)}`;
}

export function getLumivaraPortraitUrl(
  origin: AllowedOrigin | string,
  classId?: string | null,
  jobText?: string | null,
): string {
  const slug = resolveClassId(classId, jobText);
  const assetPath = slug ? `/ui/class-window/char-${slug}.webp` : '/ui/mobile/portrait-novice.webp';
  return buildLocalAssetUrl(origin, assetPath);
}

export type LumivaraIconKey =
  | 'meter'
  | 'silver'
  | 'gold'
  | 'exp'
  | 'swords'
  | 'skull'
  | 'crown';

const LUMIVARA_ICON_PATHS: Record<LumivaraIconKey, string> = {
  meter: '/ui/profile/meter.webp',
  silver: '/ui/currency/silver.webp',
  gold: '/ui/currency/gold.webp',
  exp: '/ui/party/star.webp',
  swords: '/ui/party/swords.webp',
  skull: '/ui/profile/skull.webp',
  crown: '/ui/daily/crown.webp',
};

export function getLumivaraIconUrl(
  origin: AllowedOrigin | string,
  icon: LumivaraIconKey,
): string {
  return buildLocalAssetUrl(origin, LUMIVARA_ICON_PATHS[icon]);
}
