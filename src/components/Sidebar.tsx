import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  FolderPlus,
  Layers,
  Monitor,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  EcoSettings,
  EngineMemorySnapshot,
  HealthInfo,
  ProfileGroupSummary,
} from '../types.ts';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  profiles: ProfileGroupSummary[];
  selectedProfileId: string | null;
  onSelectProfile: (profileId: string) => void;
  onOpenNewProfileModal: () => void;
  mode: 'loading' | 'companion' | 'pure-web';
  health: HealthInfo | null;
  engineMemory: EngineMemorySnapshot;
  ecoSettings: EcoSettings;
  onUpdateEcoSetting: (patch: Partial<EcoSettings>) => void;
  installingShell?: boolean;
  onInstallHeadlessShell?: () => void;
  selectedBrowserId: string;
  onSelectBrowser: (browserId: string) => void;
}

const ECO_TOGGLES: Array<{
  key: keyof EcoSettings;
  label: string;
  hint: string;
}> = [
  {
    key: 'useHeadlessShell',
    label: 'Headless Shell',
    hint: 'Use lightweight chrome-headless-shell binary in headless mode for much lower RAM',
  },
  {
    key: 'ultraEcoHeadless',
    label: 'Ultra Eco (No GPU)',
    hint: 'Disable GPU compositing, shrink viewport to 320x240, block fonts/video, and cap V8 heap at 256 MB in headless mode',
  },
  {
    key: 'blockAudioAssets',
    label: 'Mute Audio',
    hint: 'Skip audio file downloads to save RAM',
  },
  {
    key: 'shrinkViewportOnHide',
    label: 'Shrink Hidden',
    hint: 'Resize hidden windows to 360x240 at 1x scale',
  },
  {
    key: 'autoBatterySaver',
    label: 'Auto Saver',
    hint: 'Enable in-game Battery Saver when hidden',
  },
  {
    key: 'lowRamEngine',
    label: 'Low RAM Cap',
    hint: 'Force 1x scale and 320 MB V8 heap cap on launch',
  },
  {
    key: 'autoHeadlessAfterLogin',
    label: 'Auto Headless',
    hint: 'Switch to headless mode automatically after sign-in',
  },
  {
    key: 'autoSelectCharacter',
    label: 'Auto Character',
    hint: 'Enter saved character automatically at character select',
  },
];

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  profiles,
  selectedProfileId,
  onSelectProfile,
  onOpenNewProfileModal,
  mode,
  health,
  engineMemory,
  ecoSettings,
  onUpdateEcoSetting,
  installingShell = false,
  onInstallHeadlessShell,
  selectedBrowserId,
  onSelectBrowser,
}: SidebarProps) {
  const [ecoOpen, setEcoOpen] = useState(false);

  const activeEcoCount = ECO_TOGGLES.filter((t) => ecoSettings[t.key]).length;

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const railContent = (isMobileDrawer: boolean) => {
    const isNarrow = !isMobileDrawer && collapsed;
    return (
      <div className="flex h-full flex-col bg-[var(--bg-surface)] text-[var(--text-primary)]">
        <div className="flex h-14 items-center justify-between border-b border-[var(--border-subtle)] px-3">
          {!isNarrow && (
            <div className="flex items-center gap-2.5 overflow-hidden">
              <div
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] text-xs font-bold text-[var(--accent-text)]"
              >
                LD
              </div>
              <span className="truncate text-sm font-semibold tracking-tight">LumiDesk</span>
            </div>
          )}

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              className="flex h-11 w-11 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className={`flex h-9 w-9 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${
                isNarrow ? 'mx-auto' : ''
              }`}
            >
              {collapsed ? (
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        <div className="flex items-center justify-between px-3 pt-3.5 pb-2">
          {!isNarrow && (
            <span className="text-xs font-semibold text-[var(--text-muted)]">
              Profiles ({profiles.length})
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              onOpenNewProfileModal();
              if (isMobileDrawer) onCloseMobile();
            }}
            aria-label="New profile"
            title="New profile"
            className={`inline-flex items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--bg-hover)] ${
              isNarrow ? 'mx-auto h-10 w-10 p-0' : 'min-h-[34px] px-2.5 py-1'
            }`}
          >
            <FolderPlus className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
            {!isNarrow && <span>New</span>}
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-2 py-1" aria-label="Profiles">
          {profiles.map((profile, index) => {
            const isSelected = profile.id === selectedProfileId;
            const ramLabel =
              profile.totalRssMb !== null
                ? `${Math.round(profile.totalRssMb)} MB`
                : profile.totalHeapMb !== null
                  ? `${Math.round(profile.totalHeapMb)} MB`
                  : 'Idle';

            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => {
                  onSelectProfile(profile.id);
                  if (isMobileDrawer) onCloseMobile();
                }}
                aria-current={isSelected ? 'page' : undefined}
                title={`${profile.name}: ${profile.activeCount}/${profile.accountCount} online, ${ramLabel}${
                  profile.proxyDisplay ? `, Proxy ${profile.proxyDisplay}` : ''
                }`}
                className={`relative flex min-h-[44px] w-full items-center gap-2.5 rounded-md border text-left transition-colors ${
                  isNarrow ? 'justify-center px-0 py-2' : 'px-3 py-2'
                } ${
                  isSelected
                    ? 'border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/65 hover:text-[var(--text-primary)]'
                }`}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r bg-[var(--accent)]"
                  />
                )}

                {isNarrow ? (
                  <div className="flex flex-col items-center">
                    <span className="text-xs font-semibold tabular-nums">P{index + 1}</span>
                    <span className="text-[10px] tabular-nums text-[var(--text-muted)]">
                      {profile.activeCount}/{profile.accountCount}
                    </span>
                  </div>
                ) : (
                  <>
                    <Layers
                      className={`h-4 w-4 shrink-0 ${
                        isSelected ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold">{profile.name}</span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                            profile.activeCount > 0
                              ? 'bg-[var(--signal-live-soft)] text-[var(--signal-live-text)]'
                              : 'bg-[var(--bg-inset)] text-[var(--text-muted)]'
                          }`}
                        >
                          {profile.activeCount}/{profile.accountCount}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] tabular-nums text-[var(--text-muted)]">
                        <span>{ramLabel}</span>
                        {profile.proxyConfigured && (
                          <span className="truncate font-mono text-[10px] text-[var(--signal-live-text)]">
                            · Proxy
                          </span>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[var(--border-subtle)] p-3">
          {isNarrow ? (
            <div
              className="flex flex-col items-center gap-1"
              title={
                engineMemory.engineRssMb !== null
                  ? `Engine RAM: ${Math.round(engineMemory.engineRssMb)} MB`
                  : 'Engine idle'
              }
            >
              {mode === 'companion' ? (
                <ShieldCheck className="h-4 w-4 text-[var(--signal-live-text)]" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              )}
              {engineMemory.engineRssMb !== null && (
                <span className="text-[10px] font-medium tabular-nums text-[var(--text-secondary)]">
                  {Math.round(engineMemory.engineRssMb)}M
                </span>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div
                className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-2 text-xs"
                title={
                  engineMemory.sharedEnginePid
                    ? `PID ${engineMemory.sharedEnginePid} (${engineMemory.engineProcessCount} procs)`
                    : mode === 'companion'
                      ? 'Local engine ready'
                      : 'Pure-Web fallback'
                }
              >
                <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <Cpu className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                  RAM
                </span>
                <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                  {engineMemory.engineRssMb !== null
                    ? `${Math.round(engineMemory.engineRssMb)} MB`
                    : 'Idle'}
                </span>
              </div>

              {mode === 'companion' && (
                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)]">
                  <button
                    type="button"
                    onClick={() => setEcoOpen((v) => !v)}
                    aria-expanded={ecoOpen}
                    className="flex min-h-[38px] w-full items-center justify-between px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal
                        className="h-3.5 w-3.5 text-[var(--accent-text)]"
                        aria-hidden="true"
                      />
                      Eco Mode
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--accent-text)]">
                        {activeEcoCount}/{ECO_TOGGLES.length}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${ecoOpen ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </span>
                  </button>

                  {ecoOpen && (
                    <div className="space-y-1 border-t border-[var(--border-subtle)] px-2 py-2">
                      {health?.headlessShell && (
                        <div className="mb-1.5 flex items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px]">
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--text-primary)]">
                              {health.headlessShell.installed ? 'Shell Ready' : 'Shell Missing'}
                            </div>
                            <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                              {health.headlessShell.installed
                                ? health.headlessShell.version
                                  ? `v${health.headlessShell.version}`
                                  : health.headlessShell.platformTag
                                : 'Using full Chrome headless'}
                            </div>
                          </div>
                          {health.headlessShell.installed ? (
                            <span
                              className="h-2 w-2 shrink-0 rounded-full bg-[var(--signal-live)]"
                              aria-label="chrome-headless-shell installed"
                            />
                          ) : (
                            onInstallHeadlessShell && (
                              <button
                                type="button"
                                disabled={installingShell}
                                onClick={onInstallHeadlessShell}
                                className="inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded bg-[var(--accent)] px-2 py-1 text-[10px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                              >
                                <Download className="h-3 w-3" aria-hidden="true" />
                                {installingShell ? 'Installing...' : 'Install'}
                              </button>
                            )
                          )}
                        </div>
                      )}
                      {ECO_TOGGLES.map((item) => {
                        const checked = ecoSettings[item.key];
                        return (
                          <button
                            key={item.key}
                            type="button"
                            role="switch"
                            aria-checked={checked}
                            title={item.hint}
                            onClick={() => onUpdateEcoSetting({ [item.key]: !checked })}
                            className="flex min-h-[36px] w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left hover:bg-[var(--bg-elevated)]"
                          >
                            <span className="truncate text-xs text-[var(--text-primary)]">
                              {item.label}
                            </span>
                            <span
                              aria-hidden="true"
                              className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                                checked ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
                              }`}
                            >
                              <span
                                className={`inline-block h-3 w-3 rounded-full transition-transform ${
                                  checked
                                    ? 'translate-x-3.5 bg-[var(--accent-fg)]'
                                    : 'translate-x-0.5 bg-[var(--bg-surface)]'
                                }`}
                              />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {mode === 'companion' && health && health.browsers.length > 0 && (
                <div>
                  <label
                    htmlFor={isMobileDrawer ? 'browser-select-mobile' : 'browser-select-desktop'}
                    className="sr-only"
                  >
                    Browser
                  </label>
                  <div className="relative flex items-center">
                    <Monitor
                      className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]"
                      aria-hidden="true"
                    />
                    <select
                      id={isMobileDrawer ? 'browser-select-mobile' : 'browser-select-desktop'}
                      value={selectedBrowserId}
                      onChange={(e) => onSelectBrowser(e.target.value)}
                      className="min-h-[38px] w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] py-1.5 pr-2.5 pl-8 text-xs text-[var(--text-primary)]"
                    >
                      {health.browsers.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <aside
        className={`hidden shrink-0 border-r border-[var(--border-subtle)] md:block ${
          collapsed ? 'w-16' : 'w-60'
        }`}
      >
        {railContent(false)}
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-[var(--scrim)] md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Profiles navigation"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseMobile();
          }}
        >
          <aside className="h-full w-72 max-w-[85vw] border-r border-[var(--border-subtle)] shadow-[var(--shadow-elevated)]">
            {railContent(true)}
          </aside>
        </div>
      )}
    </>
  );
}
