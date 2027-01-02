// src/frontend_src/components/WorkspaceShell.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ViewModeProps } from './views/types';
import { CompanionPane } from './CompanionPane';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { useUIStore } from '../hooks/useUIStore';
import { getMessageByIdFromInteractionData } from '../utilities/timelineLogic';
import { sliceFileHistoriesUpToTimestamp } from '../utilities/fileHistoryLogic';

type WorkspacePanes = ReturnType<typeof useUIStore.getState>['codeEditorPanes'];
type WorkspacePaneKey = keyof WorkspacePanes;
type DisplayedTurnMessage = ViewModeProps['displayMessages'][number];
type StoreInteractionData = ReturnType<typeof useRuntimeStore.getState>['interactionData'];

export interface WorkspaceShellOptions {
  leftTrayToggle?: readonly [icon: string, label: string];
  fileViewerToggle?: readonly [icon: string, label: string];
  snapshotBannerTarget?: string;
}

export interface WorkspaceShellState {
  viewProps: ViewModeProps;
  interactionData: StoreInteractionData;
  snapshotInteractionData: StoreInteractionData;
  panes: WorkspacePanes;
  togglePane: (pane: WorkspacePaneKey) => void;
  isFilled: boolean;
  toggleFill: () => void;
  paneToggles: ReadonlyArray<readonly [WorkspacePaneKey, string, string]>;
  isBusy: boolean;
  currentIndex: number;
  totalTurns: number;
  displayedMessage: DisplayedTurnMessage | null;
  isViewingPastSnapshot: boolean;
  snapshotBannerTarget: string;
  canGoBack: boolean;
  canGoForward: boolean;
  hasParentBranch: boolean;
  isStemDisplayed: boolean;
  isMassDeletingDisplayed: boolean;
  handleSkipToFirst: () => void;
  handleGoBack: () => void;
  handleGoForward: () => void;
  handleSkipToLatest: () => void;
  exitPastSnapshot: () => void;
  handleBranch: () => void;
  handleClone: () => void;
  handleDeleteTurn: () => void;
  handleRequestMassDelete: () => void;
  handleCancelMassDelete: () => void;
}

const DEFAULT_LEFT_TRAY_TOGGLE = ['📁', 'Files Sidebar'] as const;
const DEFAULT_FILE_VIEWER_TOGGLE = ['📄', 'Code Editor'] as const;

export function useWorkspaceShell(
  viewProps: ViewModeProps,
  options?: WorkspaceShellOptions,
): WorkspaceShellState {
  const { displayMessages, focusedMessageId, setFocusedMessageId } = viewProps;
  const leftTrayToggle = options?.leftTrayToggle ?? DEFAULT_LEFT_TRAY_TOGGLE;
  const fileViewerToggle = options?.fileViewerToggle ?? DEFAULT_FILE_VIEWER_TOGGLE;
  const snapshotBannerTarget = options?.snapshotBannerTarget ?? 'Files';

  const interactionData = useRuntimeStore(s => s.interactionData);
  const deleteMessage = useRuntimeStore(s => s.deleteMessage);
  const branchChat = useRuntimeStore(s => s.branchChat);
  const cloneChat = useRuntimeStore(s => s.cloneChat);

  const isLoading = useGenerationStore(s => s.isLoading);
  const isTurnActive = useGenerationStore(s => s.isTurnActive);
  const isBusy = isLoading || isTurnActive;

  const storedPanes = useUIStore(s => s.codeEditorPanes);
  const toggleStoredPane = useUIStore(s => s.toggleCodeEditorPane);
  const massDeleteId = useUIStore(s => s.massDeleteId);
  const setMassDeleteId = useUIStore(s => s.setMassDeleteId);

  // Fill Window is a temporary layout: the stored pane choices stay as they are for Collapse Window.
  const [fillRequested, setFillRequested] = useState(false);
  const [showSidebarWhileFilled, setShowSidebarWhileFilled] = useState(false);
  const isFilled = fillRequested && storedPanes.fileViewer;
  const panes = useMemo<WorkspacePanes>(
    () => (isFilled ? { ...storedPanes, leftTray: showSidebarWhileFilled } : storedPanes),
    [isFilled, showSidebarWhileFilled, storedPanes],
  );

  const togglePane = useCallback(
    (pane: WorkspacePaneKey) => {
      if (isFilled && pane === 'leftTray') setShowSidebarWhileFilled(shown => !shown);
      else toggleStoredPane(pane);
    },
    [isFilled, toggleStoredPane],
  );

  const toggleFill = useCallback(() => {
    setShowSidebarWhileFilled(false);
    setFillRequested(!isFilled);
  }, [isFilled]);

  const viewIndex = useMemo(() => {
    if (!focusedMessageId) return null;
    const idx = displayMessages.findIndex(m => m.id === focusedMessageId);
    return idx !== -1 ? idx : null;
  }, [focusedMessageId, displayMessages]);

  const prevMsgCountRef = useRef(displayMessages.length);
  useEffect(() => {
    if (displayMessages.length > prevMsgCountRef.current && focusedMessageId) {
      setFocusedMessageId(null);
    }
    prevMsgCountRef.current = displayMessages.length;
  }, [displayMessages.length, focusedMessageId, setFocusedMessageId]);

  const currentIndex = viewIndex !== null ? viewIndex : Math.max(0, displayMessages.length - 1);
  const displayedMessage = displayMessages[currentIndex] ?? null;
  const isViewingPastSnapshot = viewIndex !== null && viewIndex < displayMessages.length - 1;
  const snapshotCutoffTimestamp = isViewingPastSnapshot
    ? displayedMessage?.firstCreatedTimestamp
    : undefined;

  const canGoBack = displayMessages.length > 1 && currentIndex > 0;
  const canGoForward = viewIndex !== null && viewIndex < displayMessages.length - 1;

  const handleGoBack = useCallback(() => {
    if (displayMessages.length < 2) return;
    const targetIdx = viewIndex === null ? displayMessages.length - 2 : Math.max(0, viewIndex - 1);
    const targetMsg = displayMessages[targetIdx];
    if (targetMsg) setFocusedMessageId(targetMsg.id);
  }, [displayMessages, viewIndex, setFocusedMessageId]);

  const handleGoForward = useCallback(() => {
    if (viewIndex === null) return;
    if (viewIndex < displayMessages.length - 2) {
      setFocusedMessageId(displayMessages[viewIndex + 1].id);
    } else {
      setFocusedMessageId(null);
    }
  }, [viewIndex, displayMessages, setFocusedMessageId]);

  const handleSkipToFirst = useCallback(() => {
    if (displayMessages.length > 0) {
      setFocusedMessageId(displayMessages[0].id);
    }
  }, [displayMessages, setFocusedMessageId]);

  const handleSkipToLatest = useCallback(() => {
    setFocusedMessageId(null);
  }, [setFocusedMessageId]);

  const exitPastSnapshot = useCallback(() => {
    if (isViewingPastSnapshot) {
      setFocusedMessageId(null);
    }
  }, [isViewingPastSnapshot, setFocusedMessageId]);

  const snapshotInteractionData = useMemo(() => {
    if (!interactionData || snapshotCutoffTimestamp === undefined || !interactionData.fileHistories) {
      return interactionData;
    }
    return {
      ...interactionData,
      fileHistories: sliceFileHistoriesUpToTimestamp(
        interactionData.fileHistories,
        snapshotCutoffTimestamp,
        { inclusive: true },
      ),
    };
  }, [interactionData, snapshotCutoffTimestamp]);

  const paneToggles = useMemo<ReadonlyArray<readonly [WorkspacePaneKey, string, string]>>(
    () => [
      ['leftTray', leftTrayToggle[0], leftTrayToggle[1]],
      ['fileViewer', fileViewerToggle[0], fileViewerToggle[1]],
      ['spriteViewer', '🎭', 'Companion Stage'],
      ['chatHistory', '💬', 'Dialogue Box'],
    ],
    [leftTrayToggle, fileViewerToggle],
  );

  const isStemDisplayed = Boolean(
    displayedMessage &&
      interactionData &&
      !getMessageByIdFromInteractionData(interactionData, displayedMessage.id),
  );
  const isMassDeletingDisplayed = Boolean(massDeleteId && displayedMessage?.id === massDeleteId);
  const hasParentBranch = Boolean(interactionData?.parentInteractionDataId);

  const handleBranch = useCallback(() => {
    if (!displayedMessage) return;
    setFocusedMessageId(null);
    branchChat(displayedMessage.id);
  }, [displayedMessage, setFocusedMessageId, branchChat]);

  const handleClone = useCallback(() => {
    if (!displayedMessage) return;
    cloneChat(displayedMessage.id);
  }, [displayedMessage, cloneChat]);

  const handleDeleteTurn = useCallback(() => {
    if (!displayedMessage) return;
    deleteMessage(displayedMessage.id);
  }, [displayedMessage, deleteMessage]);

  const handleRequestMassDelete = useCallback(() => {
    if (!displayedMessage) return;
    setMassDeleteId(displayedMessage.id);
  }, [displayedMessage, setMassDeleteId]);

  const handleCancelMassDelete = useCallback(() => {
    setMassDeleteId(null);
  }, [setMassDeleteId]);

  return {
    viewProps,
    interactionData,
    snapshotInteractionData,
    panes,
    togglePane,
    isFilled,
    toggleFill,
    paneToggles,
    isBusy,
    currentIndex,
    totalTurns: displayMessages.length,
    displayedMessage,
    isViewingPastSnapshot,
    snapshotBannerTarget,
    canGoBack,
    canGoForward,
    hasParentBranch,
    isStemDisplayed,
    isMassDeletingDisplayed,
    handleSkipToFirst,
    handleGoBack,
    handleGoForward,
    handleSkipToLatest,
    exitPastSnapshot,
    handleBranch,
    handleClone,
    handleDeleteTurn,
    handleRequestMassDelete,
    handleCancelMassDelete,
  };
}

function FillWindowIcon({ isFilled }: { isFilled: boolean }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path
        d={
          isFilled
            ? 'M3 9h6V3M15 3v6h6M3 15h6v6M15 21v-6h6'
            : 'M3 9V3h6M15 3h6v6M3 15v6h6M21 15v6h-6'
        }
      />
    </svg>
  );
}

const WorkspaceToolbar = React.memo(function WorkspaceToolbar({
  shell,
}: {
  shell: WorkspaceShellState;
}) {
  const {
    viewProps,
    panes,
    togglePane,
    isFilled,
    toggleFill,
    paneToggles,
    isBusy,
    currentIndex,
    totalTurns,
    displayedMessage,
    isViewingPastSnapshot,
    canGoBack,
    canGoForward,
    hasParentBranch,
    isStemDisplayed,
    isMassDeletingDisplayed,
    handleSkipToFirst,
    handleGoBack,
    handleGoForward,
    handleSkipToLatest,
    handleBranch,
    handleClone,
    handleDeleteTurn,
    handleRequestMassDelete,
    handleCancelMassDelete,
  } = shell;

  const {
    onNavigateToBranchSource,
    parentInteractionDataName,
    canDelete,
    onMassDeleteConfirm,
  } = viewProps;

  const fillLabel = isFilled ? 'Collapse Window' : 'Fill Window';
  // While filled, only the sidebar can be brought back; the other panes return with Collapse Window.
  const visibleToggles = isFilled ? paneToggles.filter(([id]) => id === 'leftTray') : paneToggles;

  return (
    <>
      <div
        className="ws-timeline"
        title="Workspace Snapshot Timeline (Controls Files, Characters & Messages together)"
      >
        {hasParentBranch && onNavigateToBranchSource && (
          <button
            type="button"
            className="ws-branch-pill"
            onClick={onNavigateToBranchSource}
            title={`Branched from ${parentInteractionDataName || 'Source'} (Click to open parent session)`}
          >
            🌿 {parentInteractionDataName || 'Source'}
          </button>
        )}
        <div className="ws-turn-stepper">
          <button
            type="button"
            className="ws-step-btn"
            disabled={!canGoBack}
            onClick={handleSkipToFirst}
            title="First workspace turn (⏮)"
          >
            ⏮
          </button>
          <button
            type="button"
            className="ws-step-btn"
            disabled={!canGoBack}
            onClick={handleGoBack}
            title="Previous workspace turn (◀)"
          >
            ◀
          </button>
          <span className={`ws-turn-counter ${isViewingPastSnapshot ? 'is-past' : ''}`}>
            {totalTurns > 0 ? `${currentIndex + 1} / ${totalTurns}` : '0 / 0'}
          </span>
          <button
            type="button"
            className="ws-step-btn"
            disabled={!canGoForward}
            onClick={handleGoForward}
            title="Next workspace turn (▶)"
          >
            ▶
          </button>
          <button
            type="button"
            className="ws-step-btn"
            disabled={!canGoForward}
            onClick={handleSkipToLatest}
            title="Latest workspace turn (⏭)"
          >
            ⏭
          </button>
        </div>
        {displayedMessage && !isStemDisplayed && (
          <div className="ws-snapshot-actions">
            <button
              type="button"
              className="ws-step-btn"
              disabled={isBusy}
              onClick={handleBranch}
              title="Branch Workspace from this Turn (Files + Characters + Messages)"
            >
              🌿
            </button>
            <button
              type="button"
              className="ws-step-btn"
              disabled={isBusy}
              onClick={handleClone}
              title="Clone Workspace up to this Turn (Files + Characters + Messages)"
            >
              ⑂
            </button>
            {canDelete && (
              <button
                type="button"
                className="ws-step-btn is-danger"
                onClick={handleDeleteTurn}
                title="Delete this Turn"
              >
                🗑
              </button>
            )}
            {isMassDeletingDisplayed ? (
              <>
                <button
                  type="button"
                  className="ws-step-btn is-confirm"
                  onClick={onMassDeleteConfirm}
                  title="Confirm Rollback / Mass Delete from this Turn"
                >
                  ✓
                </button>
                <button
                  type="button"
                  className="ws-step-btn"
                  onClick={handleCancelMassDelete}
                  title="Cancel Rollback"
                >
                  ✕
                </button>
              </>
            ) : (
              canDelete && (
                <button
                  type="button"
                  className="ws-step-btn is-warn"
                  onClick={handleRequestMassDelete}
                  title="Rollback / Mass Delete Workspace from this Turn onward"
                >
                  🗑️↓
                </button>
              )
            )}
          </div>
        )}
      </div>
      <div className="ws-toggles">
        {visibleToggles.map(([id, icon, label]) => (
          <button
            key={id}
            type="button"
            className={`ws-toggle-btn ${panes[id] ? 'is-active' : ''}`}
            aria-pressed={panes[id]}
            title={`Toggle ${label}`}
            onClick={() => togglePane(id)}
          >
            {icon}
          </button>
        ))}
        {panes.fileViewer && (
          <button
            type="button"
            className={`ws-toggle-btn ${isFilled ? 'is-active' : ''}`}
            title={fillLabel}
            aria-label={fillLabel}
            onClick={toggleFill}
          >
            <FillWindowIcon isFilled={isFilled} />
          </button>
        )}
      </div>
    </>
  );
});

export interface WorkspaceShellProps {
  shell: WorkspaceShellState;
  className?: string;
  mainClassName?: string;
  onClick?: React.MouseEventHandler<HTMLDivElement>;
  isTyping?: boolean;
  leftSidebar?: React.ReactNode;
  overlays?: React.ReactNode;
  tabs?: React.ReactNode;
  toolbarExtras?: React.ReactNode;
  banners?: React.ReactNode;
  children?: React.ReactNode;
}

export const WorkspaceShell = React.memo(function WorkspaceShell({
  shell,
  className,
  mainClassName,
  onClick,
  isTyping = false,
  leftSidebar,
  overlays,
  tabs,
  toolbarExtras,
  banners,
  children,
}: WorkspaceShellProps) {
  const {
    panes,
    isFilled,
    viewProps,
    displayedMessage,
    currentIndex,
    totalTurns,
    isViewingPastSnapshot,
    snapshotBannerTarget,
    handleSkipToLatest,
  } = shell;

  return (
    <div
      className={['ws-root', className, isFilled && 'is-filled'].filter(Boolean).join(' ')}
      onClick={onClick}
    >
      {!panes.fileViewer && (
        <div className="ws-floating-bar">
          <WorkspaceToolbar shell={shell} />
        </div>
      )}
      <div className="ws-body">
        {panes.leftTray && leftSidebar}
        {overlays}
        {panes.fileViewer && (
          <main className={mainClassName ? `ws-card ws-main ${mainClassName}` : 'ws-card ws-main'}>
            <div className="ws-tabs">
              <div className="ws-tabs-scroll">{tabs}</div>
              <div className="ws-tabs-right">
                {toolbarExtras}
                <WorkspaceToolbar shell={shell} />
              </div>
            </div>
            {isViewingPastSnapshot && (
              <div className="ws-snapshot-banner">
                <span>
                  🕒 Inspecting Historical Workspace Snapshot —{' '}
                  <strong>
                    Turn {currentIndex + 1} of {totalTurns}
                  </strong>{' '}
                  ({snapshotBannerTarget}, Characters &amp; Messages synced)
                </span>
                <button
                  type="button"
                  className="ws-snapshot-return-btn"
                  onClick={handleSkipToLatest}
                >
                  Return to Latest ⏭
                </button>
              </div>
            )}
            {banners}
            {children}
          </main>
        )}
        <CompanionPane
          {...viewProps}
          displayedMessage={displayedMessage}
          currentIndex={currentIndex}
          isViewingPastSnapshot={isViewingPastSnapshot}
          panes={panes}
          isTyping={isTyping}
          isExpanded={!panes.leftTray && !panes.fileViewer}
        />
      </div>
    </div>
  );
});

export default WorkspaceShell;