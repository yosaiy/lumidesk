import { useState } from 'react';
import { AlertTriangle, FolderPlus, Plus, X } from 'lucide-react';
import { useAccounts } from './hooks/useAccounts.ts';
import { useTheme } from './hooks/useTheme.ts';
import { Sidebar } from './components/Sidebar.tsx';
import { ProfileCommandBar } from './components/ProfileCommandBar.tsx';
import { TrioBoard } from './components/TrioBoard.tsx';
import { SessionWorkspace } from './components/SessionWorkspace.tsx';
import { CreateProfileModal } from './components/CreateProfileModal.tsx';
import { ProfileProxyModal } from './components/ProfileProxyModal.tsx';
import { FarmReportsModal } from './components/FarmReportsModal.tsx';
import { LivePeekModal } from './components/LivePeekModal.tsx';
import { OperationsSettingsModal } from './components/OperationsSettingsModal.tsx';
import { RemotePinGate } from './components/RemotePinGate.tsx';
import { ALLOWED_ORIGINS, type AccountWithSession } from './types.ts';

const SIDEBAR_STORAGE_KEY = 'lumidesk:sidebarCollapsed';

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const {
    mode,
    authStatus,
    health,
    gameVersion,
    engineMemory,
    ecoSettings,
    alertSettings,
    watchdogSettings,
    remoteAccess,
    profiles,
    activeProfile,
    accounts,
    profileAccounts,
    selectedProfileId,
    selectedAccountId,
    selectedAccount,
    selectedBrowserId,
    error,
    notice,
    busyId,
    bulkBusy,
    installingShell,
    setError,
    setNotice,
    selectProfile,
    selectAccount,
    setSelectedBrowserId,
    createProfileWithAccounts,
    renameProfile,
    updateProfileProxy,
    testProxy,
    deleteProfileGroup,
    runProfileBulk,
    addAccount,
    renameAccount,
    updateOrigin,
    removeAccount,
    launchAccount,
    focusAccount,
    toggleVisibility,
    triggerBatterySaver,
    triggerFarmMeter,
    triggerGc,
    reloadGamePage,
    selectCharacter,
    clearPreferredCharacter,
    disconnectAccount,
    reconnectAccount,
    clearAccountSession,
    updateEcoSetting,
    installHeadlessShell,
    updateAlertSettings,
    testAlertSettings,
    updateWatchdogSettings,
    updateRemoteAccess,
    loginWithPin,
    logoutRemote,
  } = useAccounts();

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create-profile' | 'add-account' | null>(null);
  const [proxyModalOpen, setProxyModalOpen] = useState(false);
  const [reportsOpen, setReportsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [peekAccountId, setPeekAccountId] = useState<string | null>(null);

  if (authStatus.checked && authStatus.isRemote && !authStatus.authenticated) {
    return <RemotePinGate onLogin={loginWithPin} />;
  }

  const peekAccount = peekAccountId
    ? accounts.find((a) => a.id === peekAccountId) ?? null
    : null;
  const alertsChannelCount =
    (alertSettings.telegramEnabled ? 1 : 0) + (alertSettings.discordEnabled ? 1 : 0);

  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }

  function handleSelectAccount(account: AccountWithSession) {
    selectAccount(account.id);
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebar}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        profiles={profiles}
        selectedProfileId={selectedProfileId}
        onSelectProfile={selectProfile}
        onOpenNewProfileModal={() => setModalMode('create-profile')}
        mode={mode}
        health={health}
        engineMemory={engineMemory}
        ecoSettings={ecoSettings}
        onUpdateEcoSetting={updateEcoSetting}
        installingShell={installingShell}
        onInstallHeadlessShell={() => void installHeadlessShell()}
        selectedBrowserId={selectedBrowserId}
        onSelectBrowser={setSelectedBrowserId}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <ProfileCommandBar
          profile={activeProfile}
          accounts={profileAccounts}
          gameVersion={gameVersion}
          mode={mode}
          bulkBusy={bulkBusy}
          theme={theme}
          onToggleTheme={toggleTheme}
          isRemoteSession={authStatus.isRemote}
          readOnlyRemote={authStatus.readOnly}
          alertsActiveCount={alertsChannelCount}
          remoteListening={remoteAccess.listening}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenAddAccount={() => setModalMode('add-account')}
          onOpenProxy={() => setProxyModalOpen(true)}
          onOpenReports={() => setReportsOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onRemoteLogout={() => void logoutRemote()}
          onRenameProfile={renameProfile}
          onDeleteProfile={deleteProfileGroup}
          onBulkAction={runProfileBulk}
        />

        {mode === 'pure-web' && (
          <div className="flex items-center gap-2 border-b border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-2 text-xs text-[var(--text-primary)]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
            <span>
              <strong>Offline Companion:</strong> Run{' '}
              <code className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono">
                npm run dev
              </code>{' '}
              for isolated profiles and telemetry.
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 border-b border-[var(--signal-danger-border)] bg-[var(--signal-danger-soft)] px-4 py-2 text-xs text-[var(--signal-danger-text)]"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="flex h-8 w-8 items-center justify-center rounded hover:bg-[var(--signal-danger-soft)]"
              aria-label="Dismiss error"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2 text-xs text-[var(--text-primary)]"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="flex h-8 w-8 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              aria-label="Dismiss notice"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <main className="flex-1 overflow-y-auto">
          {mode === 'loading' ? (
            <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
              Loading profiles...
            </div>
          ) : profileAccounts.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6">
              <div className="max-w-sm rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  No accounts yet
                </h2>
                <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                  Add up to 3 accounts in {activeProfile?.name ?? 'this profile'}.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalMode('create-profile')}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    <FolderPlus className="h-4 w-4" aria-hidden="true" />
                    New Trio Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalMode('add-account')}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Add Account
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex w-full flex-col gap-5 px-4 py-5 sm:px-6">
              <TrioBoard
                accounts={profileAccounts}
                selectedAccountId={selectedAccountId}
                busyId={busyId}
                mode={mode}
                onSelect={handleSelectAccount}
                onLaunch={launchAccount}
                onFocus={(id) => void focusAccount(id, false)}
                onToggleVisibility={(id, hidden) => void toggleVisibility(id, hidden)}
                onDisconnect={disconnectAccount}
                onPeek={(acc) => setPeekAccountId(acc.id)}
                onSelectCharacter={(id, charName) => void selectCharacter(id, charName)}
                onOpenAddAccount={() => setModalMode('add-account')}
              />

              {selectedAccount && (
                <SessionWorkspace
                  account={selectedAccount}
                  mode={mode}
                  busy={busyId === selectedAccount.id}
                  onLaunch={launchAccount}
                  onToggleVisibility={(id, hidden) => void toggleVisibility(id, hidden)}
                  onEnableBatterySaver={(id) => void triggerBatterySaver(id)}
                  onControlFarmMeter={(id, action) => void triggerFarmMeter(id, action)}
                  onRunGc={(id) => void triggerGc(id)}
                  onReloadPage={(id) => void reloadGamePage(id)}
                  onPeek={(acc) => setPeekAccountId(acc.id)}
                  onSelectCharacter={(id, charName) => void selectCharacter(id, charName)}
                  onClearPreferredCharacter={(id) => void clearPreferredCharacter(id)}
                  onReconnect={reconnectAccount}
                  onRename={renameAccount}
                  onUpdateOrigin={updateOrigin}
                  onClearSession={clearAccountSession}
                  onRemove={removeAccount}
                />
              )}
            </div>
          )}
        </main>
      </div>

      <CreateProfileModal
        open={modalMode !== null}
        mode={modalMode ?? 'create-profile'}
        activeProfileName={activeProfile?.name}
        companionMode={mode}
        onClose={() => setModalMode(null)}
        onCreateProfile={createProfileWithAccounts}
        onTestProxy={testProxy}
        onAddAccount={(name, origin) => addAccount(name, origin, activeProfile?.id)}
      />

      <ProfileProxyModal
        open={proxyModalOpen}
        profile={activeProfile}
        defaultOrigin={profileAccounts[0]?.origin ?? ALLOWED_ORIGINS[0]}
        activeCount={profileAccounts.filter((a) => a.status === 'active').length}
        readOnlyRemote={authStatus.readOnly}
        bulkBusy={bulkBusy}
        onClose={() => setProxyModalOpen(false)}
        onTestProxy={testProxy}
        onSaveProxy={updateProfileProxy}
        onReconnectRunning={(profileId) => void runProfileBulk(profileId, 'reconnect-all')}
      />

      <FarmReportsModal
        open={reportsOpen}
        activeProfileId={activeProfile?.id ?? null}
        activeProfileName={activeProfile?.name}
        onClose={() => setReportsOpen(false)}
      />

      <LivePeekModal
        account={peekAccount}
        readOnlyRemote={authStatus.readOnly}
        onClose={() => setPeekAccountId(null)}
        onLaunch={launchAccount}
      />

      <OperationsSettingsModal
        open={settingsOpen}
        isRemoteSession={authStatus.isRemote}
        readOnlyRemote={authStatus.readOnly}
        alertSettings={alertSettings}
        watchdogSettings={watchdogSettings}
        remoteAccess={remoteAccess}
        onClose={() => setSettingsOpen(false)}
        onSaveAlerts={updateAlertSettings}
        onTestAlerts={testAlertSettings}
        onSaveWatchdog={updateWatchdogSettings}
        onSaveRemote={updateRemoteAccess}
      />
    </div>
  );
}
