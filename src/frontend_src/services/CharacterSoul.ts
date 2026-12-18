// src/frontend_src/services/CharacterSoul.ts

import type { InteractionData, Character, PromptBlock, RawInteractionData, HandleServerResponseResult } from '../types';
import { runTurnSequence } from './InteractionOrchestrator';
import { computeGlobalScore, computeAutonomousTickDelay } from '../utilities/characterRealismLogic';
import { findLatestMessage, getCharacterTimelineInstances } from '../utilities/messageLogic';
import { getCharacterTimelineKey } from '../utilities/timelineLogic';
import { processPendingToolActions } from './ToolExecutor';

function isInstanceConscious(
    data: InteractionData,
    inst: { character: Character; timelineId?: number },
): boolean {
    const latest = findLatestMessage(data, inst.character, undefined, inst.timelineId)?.message;
    return !(latest?.unconsciousDuration !== undefined && latest.unconsciousDuration > 0);
}

export class CharacterSoul {
    private timeoutId: ReturnType<typeof setTimeout> | null = null;
    private abortController: AbortController | null = null;
    private isRunning = false;
    private isExecuting = false;
    private ownsLock = false;
    private runGeneration = 0;
    private acquireLock: (() => boolean) | null = null;
    private releaseLock: (() => void) | null = null;
    private getCheckUpBlockedIds: ((data: InteractionData) => Set<string>) | null = null;
    private getSoonestCheckUpDelayMs: ((data: InteractionData) => number) | null = null;
    private getPromptBlocks: ((data: InteractionData) => PromptBlock[]) | null = null;
    private getRawInteractionDataShells: (() => RawInteractionData[]) | null = null;

    start(
        executor: (data: InteractionData, character: Character, signal: AbortSignal, timelineId?: number) => Promise<HandleServerResponseResult | null>,
        checkCanAct: () => boolean,
        getData: () => InteractionData | null,
        setData: (data: InteractionData) => void,
        onSpeakerChange?: (char: Character | null) => void,
        acquireLock?: () => boolean,
        releaseLock?: () => void,
        getCheckUpBlockedIds?: (data: InteractionData) => Set<string>,
        getSoonestCheckUpDelayMs?: (data: InteractionData) => number,
        getPromptBlocks?: (data: InteractionData) => PromptBlock[],
        getRawInteractionDataShells?: () => RawInteractionData[],
    ): void {
        const initialData = getData();
        if (!initialData || !initialData.profile?.autonomousMode) {
            this.stop();
            return;
        }

        if (this.isRunning) return;
        const myRunId = ++this.runGeneration;
        this.isRunning = true;
        this.isExecuting = false;
        this.ownsLock = false;
        this.abortController = new AbortController();
        this.acquireLock = acquireLock ?? null;
        this.releaseLock = releaseLock ?? null;
        this.getCheckUpBlockedIds = getCheckUpBlockedIds ?? null;
        this.getSoonestCheckUpDelayMs = getSoonestCheckUpDelayMs ?? null;
        this.getPromptBlocks = getPromptBlocks ?? null;
        this.getRawInteractionDataShells = getRawInteractionDataShells ?? null;

        let initialDelay = initialData.profile.autonomousInteractionIntervalMs || 100;
        if (this.getCheckUpBlockedIds) {
            const blocked = this.getCheckUpBlockedIds(initialData);
            const aiInstances = getCharacterTimelineInstances(initialData).filter(
                i => !i.isProtagonistInstance && isInstanceConscious(initialData, i)
            );
            const hasEligible = aiInstances.some(
                inst => !blocked.has(getCharacterTimelineKey(inst.character.id, inst.timelineId)) && !blocked.has(inst.character.id)
            );
            if (!hasEligible && this.getSoonestCheckUpDelayMs) {
                initialDelay = Math.max(initialDelay, this.getSoonestCheckUpDelayMs(initialData));
            }
        }

        this.scheduleNextTick(executor, checkCanAct, getData, setData, onSpeakerChange, initialDelay, myRunId);
    }

    private scheduleNextTick(
        executor: (data: InteractionData, character: Character, signal: AbortSignal, timelineId?: number) => Promise<HandleServerResponseResult | null>,
        checkCanAct: () => boolean,
        getData: () => InteractionData | null,
        setData: (data: InteractionData) => void,
        onSpeakerChange?: (char: Character | null) => void,
        delay = 100,
        myRunId = this.runGeneration,
    ): void {
        if (!this.isRunning || this.runGeneration !== myRunId) return;

        if (this.timeoutId !== null) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
        }

        this.timeoutId = setTimeout(async () => {
            this.timeoutId = null;
            if (!this.isRunning || this.isExecuting || this.runGeneration !== myRunId) return;

            const data = getData();

            if (!data || !data.profile?.autonomousMode) {
                this.stop();
                return;
            }

            const baseInterval = data.profile.autonomousInteractionIntervalMs || 100;

            if (!checkCanAct()) {
                this.scheduleNextTick(executor, checkCanAct, getData, setData, onSpeakerChange, baseInterval, myRunId);
                return;
            }

            const aiInstances = getCharacterTimelineInstances(data).filter(
                inst => !inst.isProtagonistInstance && isInstanceConscious(data, inst)
            );

            if (aiInstances.length === 0) {
                this.stop();
                return;
            }

            const preTurnBlockedIds = this.getCheckUpBlockedIds ? this.getCheckUpBlockedIds(data) : new Set<string>();
            const eligibleAi = aiInstances.filter(
                inst =>
                    !preTurnBlockedIds.has(getCharacterTimelineKey(inst.character.id, inst.timelineId)) &&
                    !preTurnBlockedIds.has(inst.character.id)
            );

            if (eligibleAi.length === 0) {
                const soonestMs = this.getSoonestCheckUpDelayMs ? this.getSoonestCheckUpDelayMs(data) : 0;
                this.scheduleNextTick(
                    executor,
                    checkCanAct,
                    getData,
                    setData,
                    onSpeakerChange,
                    Math.max(baseInterval, soonestMs),
                    myRunId,
                );
                return;
            }

            if (this.acquireLock) {
                if (!this.acquireLock()) {
                    this.scheduleNextTick(executor, checkCanAct, getData, setData, onSpeakerChange, baseInterval, myRunId);
                    return;
                }
                this.ownsLock = true;
            }

            if (!this.isRunning || this.runGeneration !== myRunId) {
                if (this.ownsLock) {
                    this.ownsLock = false;
                    this.releaseLock?.();
                }
                return;
            }

            this.isExecuting = true;
            const turnAbortController = new AbortController();
            this.abortController = turnAbortController;

            const safeSetData = (updated: InteractionData): void => {
                if (!this.isRunning || this.runGeneration !== myRunId || turnAbortController.signal.aborted) return;
                setData(updated);
            };

            try {
                const result = await runTurnSequence(
                    data,
                    executor,
                    turnAbortController,
                    onSpeakerChange,
                    safeSetData,
                    {
                        singleTurn: true,
                        excludeFromSequence: preTurnBlockedIds.size > 0 ? preTurnBlockedIds : undefined,
                        allPromptBlocks: this.getPromptBlocks ? this.getPromptBlocks(data) : undefined,
                        allRawInteractionDataShells: this.getRawInteractionDataShells ? this.getRawInteractionDataShells() : undefined,
                    }
                );

                if (!this.isRunning || this.runGeneration !== myRunId || turnAbortController.signal.aborted) {
                    return;
                }

                const freshDataAfterTurn = getData();
                if (!freshDataAfterTurn || !freshDataAfterTurn.profile?.autonomousMode) {
                    this.stop();
                    return;
                }

                if (result) {
                    const dataWithTools = processPendingToolActions(result.interactionData);

                    if (!this.isRunning || this.runGeneration !== myRunId || turnAbortController.signal.aborted) {
                        return;
                    }

                    const mergedData: InteractionData = {
                        ...dataWithTools,
                        profile: freshDataAfterTurn.profile,
                        lastUpdatedTimestamp: Date.now()
                    };
                    safeSetData(mergedData);
                }

                const finalData = getData() ?? data;
                if (!finalData.profile?.autonomousMode) {
                    this.stop();
                    return;
                }

                const postTurnAiInstances = getCharacterTimelineInstances(finalData).filter(
                    i => !i.isProtagonistInstance && isInstanceConscious(finalData, i)
                );
                const postTurnBlockedIds = this.getCheckUpBlockedIds ? this.getCheckUpBlockedIds(finalData) : new Set<string>();
                const unblockedAi = postTurnAiInstances.filter(
                    inst =>
                        !postTurnBlockedIds.has(getCharacterTimelineKey(inst.character.id, inst.timelineId)) &&
                        !postTurnBlockedIds.has(inst.character.id)
                );

                let dynamicDelay: number;
                if (unblockedAi.length > 0) {
                    let mostUrgent = unblockedAi[0];
                    let maxScore = -1;

                    for (const inst of unblockedAi) {
                        const score = computeGlobalScore(inst.character, finalData, inst.timelineId);
                        if (score > maxScore) {
                            maxScore = score;
                            mostUrgent = inst;
                        }
                    }

                    dynamicDelay = computeAutonomousTickDelay(mostUrgent.character, finalData, mostUrgent.timelineId);
                } else {
                    let mostUrgent = postTurnAiInstances[0] ?? aiInstances[0];
                    let maxScore = -1;

                    for (const inst of postTurnAiInstances) {
                        const score = computeGlobalScore(inst.character, finalData, inst.timelineId);
                        if (score > maxScore) {
                            maxScore = score;
                            mostUrgent = inst;
                        }
                    }

                    const baseDynamicDelay = computeAutonomousTickDelay(mostUrgent.character, finalData, mostUrgent.timelineId);
                    const soonestMs = this.getSoonestCheckUpDelayMs ? this.getSoonestCheckUpDelayMs(finalData) : 0;
                    dynamicDelay = Math.max(baseDynamicDelay, soonestMs);
                }

                if (this.isRunning && this.runGeneration === myRunId && !turnAbortController.signal.aborted) {
                    this.scheduleNextTick(executor, checkCanAct, getData, setData, onSpeakerChange, dynamicDelay, myRunId);
                }

            } catch (e) {
                if ((e as Error).name !== 'AbortError') {
                    console.warn('CharacterSoul evaluation failed:', e);
                }
                const freshData = getData();
                if (
                    this.isRunning &&
                    this.runGeneration === myRunId &&
                    !turnAbortController.signal.aborted &&
                    freshData?.profile?.autonomousMode
                ) {
                    const fallbackDelay = freshData.profile.autonomousInteractionIntervalMs || 1500;
                    this.scheduleNextTick(executor, checkCanAct, getData, setData, onSpeakerChange, fallbackDelay, myRunId);
                } else if (this.runGeneration === myRunId && !turnAbortController.signal.aborted) {
                    this.stop();
                }
            } finally {
                if (this.runGeneration === myRunId) {
                    this.isExecuting = false;
                    if (this.abortController === turnAbortController) {
                        this.abortController = null;
                    }
                    if (this.ownsLock) {
                        this.ownsLock = false;
                        this.releaseLock?.();
                    }
                }
            }
        }, delay);
    }

    abortCurrentTurn(): void {
        if (this.abortController) {
            this.abortController.abort();
        }
    }

    stop(): void {
        this.runGeneration++;
        this.isRunning = false;
        this.isExecuting = false;
        this.getCheckUpBlockedIds = null;
        this.getSoonestCheckUpDelayMs = null;
        this.getPromptBlocks = null;
        this.getRawInteractionDataShells = null;
        if (this.timeoutId !== null) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
        }
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        if (this.ownsLock) {
            this.ownsLock = false;
            this.releaseLock?.();
        }
    }

    getIsRunning(): boolean {
        return this.isRunning;
    }
}