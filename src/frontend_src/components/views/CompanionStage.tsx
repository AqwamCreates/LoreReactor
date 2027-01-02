import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ViewModeProps } from './types';
import type { Character, NarrationMessage, TextMessage, textType } from '../../types';
import { useRuntimeStore } from '../../hooks/useRuntimeStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { useUIStore } from '../../hooks/useUIStore';
import { getCharacterTimelineKey, getCharacterTimelineInstances, getMessageByIdFromInteractionData } from '../../utilities/timelineLogic';
import { resolveDelayedDisplayNameFromCache } from '../../utilities/immersionLogic';
import { useCompiledMessageText } from '../../hooks/useMessageDisplay';
import { getDecisionModelEngine } from '../../services/DecisionModelEngine';
import { detectFormatSegments, buildCategoryConversionsWithLearning, applyConversions, reformatTextPerSentenceAsync, learnFromManualEdits } from '../../utilities/textDisplayReformatter';
import { MemoizedMessageText } from '../MemoizedMessageText';

type Props = ViewModeProps & {
  displayedMessage: ViewModeProps['displayMessages'][number] | null | undefined;
  currentIndex: number;
  isViewingPastSnapshot: boolean;
  isTyping?: boolean;
  panes: { spriteViewer: boolean; chatHistory: boolean };
};

/** Companion sprite and dialogue box, shared by the code editor and canvas views. */
export function CompanionStage(props: Props) {
  const { displayedMessage, currentIndex, isViewingPastSnapshot, isTyping = false, panes, displayMessages, portraitUrlCache, displayNameCache, locationBackgroundUrl, onAvatarClick, onResumeGeneration, onRegenerateFromMessage, setFocusedMessageId, onSaveEdit, editTextAreaRef, messageEndRef } = props;
  const interactionData = useRuntimeStore(s => s.interactionData);
  const localProtagonist = useRuntimeStore(s => s.localProtagonist);
  const isLoading = useGenerationStore(s => s.isLoading);
  const streamingCharacter = useGenerationStore(s => s.streamingCharacter);
  const streamingText = useGenerationStore(s => s.streamingText);
  const isNarrating = useGenerationStore(s => s.isNarrating);
  const editingId = useUIStore(s => s.editingId);
  const editDraft = useUIStore(s => s.editDraft);
  const setEditDraft = useUIStore(s => s.setEditDraft);
  const setEditingState = useUIStore(s => s.setEditingState);
  const selectedDecisionModel = useRuntimeStore(s => s.selectedDecisionModel ?? null);
  const runningDecisionModels = useRuntimeStore(s => s.runningDecisionModels ?? {});
  const [selectedCompanionKey, setSelectedCompanionKey] = useState<string | null>(null);
  const [isReformatToggled, setIsReformatToggled] = useState(false);
  const [dmReformattedText, setDmReformattedText] = useState<string | null>(null);
  const hitCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dialogueTextRef = useRef<HTMLDivElement | null>(null);
  const isTurnActive = useGenerationStore(s => s.isTurnActive);
  const isBusy = isLoading || isTurnActive;

  // ── Companions & Frameless Stage Resolution ───────────────────────
  const protagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0] ?? null;

  const nameOf = useCallback(
    (character: Character, timelineId: number | undefined, index: number) =>
      displayNameCache
        ? resolveDelayedDisplayNameFromCache(displayNameCache, index, character.id, timelineId)
        : 'Unknown Character',
    [displayNameCache],
  );

  const companions = useMemo(() => {
    if (!interactionData) return [];
    const sliceUpToView = displayMessages.slice(0, currentIndex + 1);
    return getCharacterTimelineInstances(interactionData)
      .filter(i => !i.isProtagonistInstance || i.character.id !== protagonistId)
      .map(i => {
        const key = getCharacterTimelineKey(i.character.id, i.timelineId);
        const last = [...sliceUpToView].reverse().find(
          m =>
            m.messageType !== 'narration' &&
            m.character &&
            getCharacterTimelineKey(m.character.id, m.timelineId) === key,
        ) as TextMessage | undefined;

        const url = isViewingPastSnapshot
          ? (last ? portraitUrlCache.get(last.id) : null) ??
            portraitUrlCache.get(key) ??
            portraitUrlCache.get(`${i.character.id}`) ??
            null
          : portraitUrlCache.get(key) ??
            (last ? portraitUrlCache.get(last.id) : null) ??
            portraitUrlCache.get(`${i.character.id}`) ??
            null;

        return {
          ...i,
          key,
          url,
          name: nameOf(i.character, i.timelineId, currentIndex),
        };
      });
  }, [
    interactionData,
    protagonistId,
    displayMessages,
    currentIndex,
    isViewingPastSnapshot,
    portraitUrlCache,
    nameOf,
  ]);

  const lastCompanionMessage = useMemo(() => {
    const sliceUpToView = displayMessages.slice(0, currentIndex + 1);
    return [...sliceUpToView].reverse().find(
      m => m.messageType !== 'narration' && m.character && m.character.id !== protagonistId,
    ) as TextMessage | undefined;
  }, [displayMessages, currentIndex, protagonistId]);

  const speakerId = (!isViewingPastSnapshot && isLoading && streamingCharacter?.id) || lastCompanionMessage?.character.id;

  const activeCompanion = useMemo(() => {
    if (!companions.length) return null;
    if (!isViewingPastSnapshot && isLoading && streamingCharacter) {
      const streamingMatch = companions.find(c => c.character.id === streamingCharacter.id);
      if (streamingMatch) return streamingMatch;
    }
    if (selectedCompanionKey) {
      const manualMatch = companions.find(c => c.key === selectedCompanionKey);
      if (manualMatch) return manualMatch;
    }
    if (displayedMessage && displayedMessage.messageType !== 'narration' && displayedMessage.character?.id !== protagonistId) {
      const msgMatch = companions.find(c => c.character.id === displayedMessage.character.id);
      if (msgMatch) return msgMatch;
    }
    return companions.find(c => c.character.id === speakerId) ?? companions[0];
  }, [companions, isViewingPastSnapshot, isLoading, streamingCharacter, selectedCompanionKey, displayedMessage, protagonistId, speakerId]);

  const companionState = useMemo(() => {
    if (!activeCompanion) return { key: 'idle', label: 'Idle', dotClass: 'idle' };
    const isThisSpeaker = activeCompanion.character.id === speakerId;
    if (!isViewingPastSnapshot && isLoading && streamingCharacter?.id === activeCompanion.character.id) {
      return { key: 'thinking', label: 'Responding', dotClass: 'active' };
    }
    if (isNarrating && isThisSpeaker) {
      return { key: 'speaking', label: 'Speaking', dotClass: 'active' };
    }
    if (isTyping) {
      return { key: 'attentive', label: 'Attentive', dotClass: 'active' };
    }
    return { key: 'listening', label: 'Live', dotClass: '' };
  }, [activeCompanion, speakerId, isViewingPastSnapshot, isLoading, streamingCharacter, isNarrating, isTyping]);

  const isPointOnCharacter = useCallback((img: HTMLImageElement, clientX: number, clientY: number): boolean => {
    if (!img.naturalWidth || !img.naturalHeight) return true;

    const rect = img.getBoundingClientRect();
    const clickX = clientX - rect.left;
    const clickY = clientY - rect.top;

    const elemWidth = rect.width;
    const elemHeight = rect.height;
    const imgRatio = img.naturalWidth / img.naturalHeight;
    const elemRatio = elemWidth / elemHeight;

    let renderWidth: number;
    let renderHeight: number;
    let renderLeft: number;
    let renderTop: number;

    if (elemRatio > imgRatio) {
      renderHeight = elemHeight;
      renderWidth = elemHeight * imgRatio;
      renderLeft = (elemWidth - renderWidth) / 2;
      renderTop = 0;
    } else {
      renderWidth = elemWidth;
      renderHeight = elemWidth / imgRatio;
      renderLeft = 0;
      renderTop = elemHeight - renderHeight;
    }

    if (
      clickX < renderLeft ||
      clickX > renderLeft + renderWidth ||
      clickY < renderTop ||
      clickY > renderTop + renderHeight
    ) {
      return false;
    }

    try {
      if (!hitCanvasRef.current) {
        hitCanvasRef.current = document.createElement('canvas');
        hitCanvasRef.current.width = 1;
        hitCanvasRef.current.height = 1;
      }
      const ctx = hitCanvasRef.current.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const normalizedX = (clickX - renderLeft) / renderWidth;
        const normalizedY = (clickY - renderTop) / renderHeight;
        const naturalX = Math.floor(normalizedX * img.naturalWidth);
        const naturalY = Math.floor(normalizedY * img.naturalHeight);
        ctx.clearRect(0, 0, 1, 1);
        ctx.drawImage(img, naturalX, naturalY, 1, 1, 0, 0, 1, 1);
        const pixel = ctx.getImageData(0, 0, 1, 1).data;
        if (pixel[3] < 30) return false;
      }
    } catch (error) {
      // Geometric fallback
      console.debug('[CodeEditorView] Canvas hit test failed, using geometric fallback:', error);
    }
    return true;
  }, []);

  const handleSpriteClick = useCallback(
    (e: React.MouseEvent<HTMLImageElement>) => {
      if (!activeCompanion) return;
      if (!isPointOnCharacter(e.currentTarget, e.clientX, e.clientY)) return;
      e.stopPropagation();
      onAvatarClick(e, activeCompanion.key, activeCompanion.character, activeCompanion.timelineId);
    },
    [activeCompanion, isPointOnCharacter, onAvatarClick],
  );

  const handleSpriteMouseMove = useCallback(
    (e: React.MouseEvent<HTMLImageElement>) => {
      e.currentTarget.style.cursor = isPointOnCharacter(e.currentTarget, e.clientX, e.clientY)
        ? 'pointer'
        : 'default';
    },
    [isPointOnCharacter],
  );

  // ── Dialogue Box Text, Reformatter & Inline Editing ───────────────
  const isNarration = displayedMessage?.messageType === 'narration';
  const compiledMsgText = useCompiledMessageText(isNarration ? null : (displayedMessage as TextMessage | undefined));
  const baseDisplayedText = isNarration && displayedMessage
    ? (displayedMessage as NarrationMessage).text
    : compiledMsgText;

  useEffect(() => {
    setIsReformatToggled(false);
    setDmReformattedText(null);
  }, [displayedMessage?.id]);

  const isDecisionModelReady = useMemo(() => {
    void selectedDecisionModel;
    void runningDecisionModels;
    return getDecisionModelEngine().isReady();
  }, [selectedDecisionModel, runningDecisionModels]);

  useEffect(() => {
    if (!isReformatToggled || isLoading || !baseDisplayedText || !isDecisionModelReady) {
      if (!isReformatToggled) setDmReformattedText(null);
      return;
    }
    const ctrl = new AbortController();
    reformatTextPerSentenceAsync(baseDisplayedText, { signal: ctrl.signal })
      .then(res => {
        if (!ctrl.signal.aborted) {
          setDmReformattedText(res.reformattedText);
        }
      })
      .catch((error) => console.debug('[CodeEditorView] Dialogue reformat failed:', error));
    return () => ctrl.abort();
  }, [isReformatToggled, isLoading, baseDisplayedText, isDecisionModelReady]);

  const { finalDialogueText, hasFormats } = useMemo(() => {
    if (!baseDisplayedText) return { finalDialogueText: '', hasFormats: false };
    if (dmReformattedText !== null) {
      return { finalDialogueText: dmReformattedText, hasFormats: true };
    }
    const segments = detectFormatSegments(baseDisplayedText);
    const hasSegments = segments.some(s => s.category !== 'normal');
    const conversions = buildCategoryConversionsWithLearning(baseDisplayedText, segments);
    const conversionMap: Partial<Record<textType, textType>> = {};
    for (const c of conversions) conversionMap[c.detected] = c.target;
    const reformatted = applyConversions(baseDisplayedText, conversionMap);
    const changed = reformatted !== baseDisplayedText;
    return {
      finalDialogueText: isReformatToggled && changed ? reformatted : baseDisplayedText,
      hasFormats: isDecisionModelReady || (hasSegments && changed),
    };
  }, [baseDisplayedText, dmReformattedText, isDecisionModelReady, isReformatToggled]);

  const isEditingDisplayed = Boolean(editingId && displayedMessage?.id === editingId);
  const isStemDisplayed = Boolean(displayedMessage && interactionData && !getMessageByIdFromInteractionData(interactionData, displayedMessage.id));

  const displayedSpeakerName = useMemo(() => {
    if (!isViewingPastSnapshot && isLoading && streamingCharacter) {
      return nameOf(streamingCharacter, undefined, displayMessages.length);
    }
    if (!displayedMessage) return activeCompanion?.name || 'Companion';
    if (displayedMessage.messageType === 'narration') return '✦ Narration';
    return nameOf(displayedMessage.character, displayedMessage.timelineId, currentIndex);
  }, [isViewingPastSnapshot, isLoading, streamingCharacter, displayedMessage, activeCompanion, nameOf, displayMessages.length, currentIndex]);

  const isMessageFromUser = useMemo(() => {
    if (!isViewingPastSnapshot && isLoading) return false;
    if (!displayedMessage || displayedMessage.messageType === 'narration') return false;
    return Boolean(protagonistId && displayedMessage.character?.id === protagonistId);
  }, [isViewingPastSnapshot, isLoading, displayedMessage, protagonistId]);

  useEffect(() => {
    if (dialogueTextRef.current && !isEditingDisplayed && !isViewingPastSnapshot) {
      dialogueTextRef.current.scrollTop = dialogueTextRef.current.scrollHeight;
    }
  }, [finalDialogueText, streamingText, isLoading, isEditingDisplayed, isViewingPastSnapshot]);

  const handleStartEditMessage = useCallback(() => {
    if (!displayedMessage) return;
    setEditingState(displayedMessage.id, displayedMessage.text || '');
  }, [displayedMessage, setEditingState]);

  const handleCancelEditMessage = useCallback(() => {
    setEditingState(null, '');
  }, [setEditingState]);

  const handleSaveEditMessage = useCallback(() => {
    if (displayedMessage) {
      learnFromManualEdits(displayedMessage.text, editDraft);
    }
    onSaveEdit();
  }, [displayedMessage, editDraft, onSaveEdit]);

  return (
    <aside className="ce-card ce-side ce-pip-stage-card">
            {panes.spriteViewer && activeCompanion && (
              <div className="ce-stage-top-bar">
                {companions.length > 1 ? (
                  <div className="ce-companion-switcher">
                    {companions.map(c => (
                      <button
                        key={c.key}
                        type="button"
                        className={`ce-companion-chip ${activeCompanion.key === c.key ? 'active' : ''}`}
                        onClick={() => setSelectedCompanionKey(c.key)}
                        title={c.name}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div />
                )}

                <div className="pip-status-indicator ce-stage-status-pill">
                  <div className={`pip-status-dot ${companionState.dotClass}`} />
                  <span>{companionState.label}</span>
                </div>
              </div>
            )}

            {panes.spriteViewer && (
              <>
                <div className="pip-avatar-stage ce-pip-avatar-stage">
                  {activeCompanion?.url && locationBackgroundUrl && (
                    <>
                      <div
                        className="pip-location-bg"
                        style={{ backgroundImage: `url(${locationBackgroundUrl})` }}
                      />
                      <div className="pip-location-vignette" />
                    </>
                  )}
                  {activeCompanion?.url ? (
                    <img
                      src={activeCompanion.url}
                      alt={activeCompanion.name}
                      title={`Click to interact with ${activeCompanion.name}`}
                      crossOrigin="use-credentials"
                      className={`pip-avatar-img ce-pip-avatar-img ${
                        companionState.key === 'speaking' || companionState.key === 'thinking'
                          ? 'speaking'
                          : ''
                      } ${companionState.key === 'attentive' ? 'attentive' : ''}`}
                      onClick={handleSpriteClick}
                      onMouseMove={handleSpriteMouseMove}
                    />
                  ) : (
                    <div className="pip-anonymous-fullscreen">
                      <div className="pip-anonymous-dots">
                        <span />
                        <span />
                        <span />
                      </div>
                    </div>
                  )}
                </div>
                <div className="pip-content-spacer" />
              </>
            )}

            {panes.chatHistory && (
              <div className={`pip-dialogue-box ce-pip-dialogue-box ${!panes.spriteViewer ? 'ce-dialogue-full' : ''}`}>
                <div className={`pip-dialogue-name ${isMessageFromUser ? 'user' : ''}`}>
                  {displayedSpeakerName}
                </div>

                <div className="pip-dialogue-actions">
                  {isEditingDisplayed ? (
                    <>
                      <button
                        type="button"
                        className="pip-dialogue-action-btn"
                        onClick={handleCancelEditMessage}
                        title="Cancel Edit"
                      >
                        ✕
                      </button>
                      <button
                        type="button"
                        className="pip-dialogue-action-btn pip-dialogue-action-btn-save"
                        onClick={handleSaveEditMessage}
                        title="Save Edit"
                      >
                        💾
                      </button>
                    </>
                  ) : (
                    <>
                      {!isBusy && displayedMessage && (
                        <button
                          type="button"
                          className={`pip-dialogue-action-btn ${
                            isReformatToggled ? 'pip-dialogue-action-btn-active' : ''
                          }`}
                          onClick={() => setIsReformatToggled(prev => !prev)}
                          title={
                            isReformatToggled
                              ? 'Revert to Raw Text'
                              : 'Apply Auto-Reformat'
                          }
                          disabled={!hasFormats}
                        >
                          ✨
                        </button>
                      )}
                      {!isBusy && displayedMessage && !isNarration && !isStemDisplayed && (
                        <button
                          type="button"
                          className="pip-dialogue-action-btn"
                          onClick={() => onResumeGeneration(displayedMessage.id)}
                          title="Continue Generation"
                        >
                          ▶
                        </button>
                      )}
                      {!isBusy && displayedMessage && !isNarration && !isStemDisplayed && (
                        <button
                          type="button"
                          className="pip-dialogue-action-btn"
                          onClick={() => {
                            setFocusedMessageId(null);
                            onRegenerateFromMessage(
                              displayedMessage.id,
                              interactionData?.protagonistIds || [],
                            );
                          }}
                          title="Regenerate Response"
                        >
                          ↻
                        </button>
                      )}
                      {!isBusy && displayedMessage && !isStemDisplayed && (
                        <button
                          type="button"
                          className="pip-dialogue-action-btn"
                          onClick={handleStartEditMessage}
                          title="Edit Message"
                        >
                          ✎
                        </button>
                      )}
                    </>
                  )}
                </div>

                <div
                  className={`pip-dialogue-text ${
                    isEditingDisplayed ? 'pip-dialogue-text-editing' : ''
                  }`}
                  ref={dialogueTextRef}
                >
                  {isLoading && !isViewingPastSnapshot && !streamingText && !finalDialogueText ? (
                    <div className="pip-thinking-dots">
                      <span />
                      <span />
                      <span />
                    </div>
                  ) : isEditingDisplayed ? (
                    <textarea
                      ref={editTextAreaRef}
                      value={editDraft}
                      onChange={e => setEditDraft(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          handleCancelEditMessage();
                        }
                      }}
                      className="pip-edit-textarea"
                    />
                  ) : finalDialogueText ? (
                    <MemoizedMessageText text={finalDialogueText} />
                  ) : (
                    <div className="pip-empty-state">No messages yet.</div>
                  )}
                  <div ref={messageEndRef} />
                </div>
              </div>
            )}
          </aside>
  );
}
