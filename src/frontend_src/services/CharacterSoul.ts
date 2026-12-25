// src/frontend_src/services/CharacterSoul.ts

import type {
    InteractionData,
    Character,
    PromptBlock,
    RawInteractionData,
} from '../types';
import {
    runTurnSequence,
    type TurnExecutionOutcome,
} from './InteractionOrchestrator';
import {
    computeGlobalScore,
    computeAutonomousTickDelay,
    HELDNER_VOICELESS_STOP_SILENCE_MS,
    JEFFERSON_CONVERSATIONAL_LAPSE_MS,
} from '../utilities/characterRealismLogic';
import {
    findLatestMessage,
    getCharacterTimelineInstances,
    type CharacterTimelineInstance,
} from '../utilities/messageLogic';
import { getCharacterTimelineKey } from '../utilities/timelineLogic';
import { processPendingToolActions } from './ToolExecutor';

type AutonomousTurnExecutor = (
    data: InteractionData,
    character: Character,
    signal: AbortSignal,
    timelineId?: number,
) => Promise<TurnExecutionOutcome | null>;

function isInstanceConscious(
    data: InteractionData,
    inst: { character: Character; timelineId?: number },
): boolean {
    const latest = findLatestMessage(data, inst.character, undefined, inst.timelineId)?.message;
    return !(latest?.unconsciousDuration !== undefined && latest.unconsciousDuration > 0);
}

function selectMostUrgentInstance(
    instances: CharacterTimelineInstance[],
    data: InteractionData,
): CharacterTimelineInstance | null {
    if (instances.length === 0) return null;
    let mostUrgent = instances[0];
    let maxScore = -1;
    for (const inst of instances) {
        const score = computeGlobalScore(inst.character, data, inst.timelineId);
        if (score > maxScore) {
            maxScore = score;
            mostUrgent = inst;
        }
    }
    return mostUrgent;
}

export class CharacterSoul {
    private timeoutId: ReturnType<typeof setTimeout> | null = null;
    private abortController: AbortController | null = null;
    private isRunning = false;
    private isExecuting = false;
    private runGeneration = 0;
    private consecutiveNoOpTicks = 0;
    private acquireLock: (() => boolean) | null = null;
    private releaseLock: (() => void) | null = null;
    private activeLockRelease: (() => void) | null = null;
    private getCheckUpBlockedIds: ((data: InteractionData) => Set<string>) | null = null;
    private getSoonestCheckUpDelayMs: ((data: InteractionData) => number) | null = null;
    private getPromptBlocks: ((data: InteractionData) => PromptBlock[]) | null = null;
    private getRawInteractionDataShells: (() => RawInteractionData[]) | null = null;

    private resolveBaseLapseMs(data: InteractionData | null): number {
        const configured = data?.profile?.autonomousInteractionIntervalMs;
        return typeof configured === 'number' && Number.isFinite(configured) && configured > 0
            ? configured
            : JEFFERSON_CONVERSATIONAL_LAPSE_MS;
    }

    private sanitizeDelayMs(delayMs: number, fallbackMs: number): number {
        const safe = Number.isFinite(delayMs) ? delayMs : fallbackMs;
        return safe > HELDNER_VOICELESS_STOP_SILENCE_MS
            ? Math.round(safe)
            : HELDNER_VOICELESS_STOP_SILENCE_MS;
    }

    private resolveNextTickDelay(data: InteractionData): number {
        const baseLapseMs = this.resolveBaseLapseMs(data);
        const aiInstances = getCharacterTimelineInstances(data).filter(
            inst => !inst.isProtagonistInstance && isInstanceConscious(data, inst),
        );
        if (aiInstances.length === 0) {
            return baseLapseMs;
        }

        const blockedIds = this.getCheckUpBlockedIds
            ? this.getCheckUpBlockedIds(data)
            : new Set<string>();

        const unblockedAi = aiInstances.filter(
            inst => !blockedIds.has(getCharacterTimelineKey(inst.character.id, inst.timelineId)),
        );

        let rawDelayMs: number;
        if (unblockedAi.length > 0) {
            const mostUrgent = selectMostUrgentInstance(unblockedAi, data)!;
            rawDelayMs = computeAutonomousTickDelay(
                mostUrgent.character,
                data,
                mostUrgent.timelineId,
            );
        } else {
            const mostUrgentBlocked = selectMostUrgentInstance(aiInstances, data)!;
            const waldDelayMs = computeAutonomousTickDelay(
                mostUrgentBlocked.character,
                data,
                mostUrgentBlocked.timelineId,
            );
            const soonestCheckUpMs = this.getSoonestCheckUpDelayMs
                ? this.getSoonestCheckUpDelayMs(data)
                : 0;
            rawDelayMs = soonestCheckUpMs > waldDelayMs ? soonestCheckUpMs : waldDelayMs;
        }

        if (this.consecutiveNoOpTicks > 0) {
            const backoffMultiplier = Math.min(4, 1 + this.consecutiveNoOpTicks * 0.5);
            const noOpFloorMs = baseLapseMs * backoffMultiplier;
            if (rawDelayMs < noOpFloorMs) {
                rawDelayMs = noOpFloorMs;
            }
        }

        return this.sanitizeDelayMs(rawDelayMs, baseLapseMs);
    }

    start(
        executor: AutonomousTurnExecutor,
        checkCanAct: () => boolean,
        getData: () => InteractionData | null,
        setData: (data: InteractionData) => void,
        onSpeakerChange: (char: Character | null) => void,
        acquireLock: () => boolean,
        releaseLock: () => void,
        getCheckUpBlockedIds: (data: InteractionData) => Set<string>,
        getSoonestCheckUpDelayMs: (data: InteractionData) => number,
        getPromptBlocks: (data: InteractionData) => PromptBlock[],
        getRawInteractionDataShells: () => RawInteractionData[],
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
        this.consecutiveNoOpTicks = 0;
        this.abortController = new AbortController();
        this.acquireLock = acquireLock;
        this.releaseLock = releaseLock;
        this.getCheckUpBlockedIds = getCheckUpBlockedIds;
        this.getSoonestCheckUpDelayMs = getSoonestCheckUpDelayMs;
        this.getPromptBlocks = getPromptBlocks;
        this.getRawInteractionDataShells = getRawInteractionDataShells;

        const initialDelay = this.resolveNextTickDelay(initialData);
        this.scheduleNextTick(
            executor,
            checkCanAct,
            getData,
            setData,
            onSpeakerChange,
            initialDelay,
            myRunId,
        );
    }

    private scheduleNextTick(
        executor: AutonomousTurnExecutor,
        checkCanAct: () => boolean,
        getData: () => InteractionData | null,
        setData: (data: InteractionData) => void,
        onSpeakerChange: (char: Character | null) => void,
        delay: number,
        myRunId = this.runGeneration,
    ): void {
        if (!this.isRunning || this.runGeneration !== myRunId) return;

        if (this.timeoutId !== null) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
        }

        const safeDelay = this.sanitizeDelayMs(delay, JEFFERSON_CONVERSATIONAL_LAPSE_MS);

        this.timeoutId = setTimeout(async () => {
            this.timeoutId = null;
            if (!this.isRunning || this.isExecuting || this.runGeneration !== myRunId) return;

            const data = getData();
            if (!data || !data.profile?.autonomousMode) {
                this.stop();
                return;
            }

            const baseLapseMs = this.resolveBaseLapseMs(data);

            if (!checkCanAct()) {
                const holdOffDelay = Math.max(baseLapseMs, this.resolveNextTickDelay(data));
                this.scheduleNextTick(
                    executor,
                    checkCanAct,
                    getData,
                    setData,
                    onSpeakerChange,
                    holdOffDelay,
                    myRunId,
                );
                return;
            }

            const allNonProtagonistInstances = getCharacterTimelineInstances(data).filter(
                inst => !inst.isProtagonistInstance,
            );
            if (allNonProtagonistInstances.length === 0) {
                this.stop();
                return;
            }

            const aiInstances = allNonProtagonistInstances.filter(inst =>
                isInstanceConscious(data, inst),
            );
            if (aiInstances.length === 0) {
                // Temporarily unconscious AI instances: stay alive and re-check after baseLapseMs
                this.scheduleNextTick(
                    executor,
                    checkCanAct,
                    getData,
                    setData,
                    onSpeakerChange,
                    baseLapseMs,
                    myRunId,
                );
                return;
            }

            const preTurnBlockedIds = this.getCheckUpBlockedIds
                ? this.getCheckUpBlockedIds(data)
                : new Set<string>();
            const eligibleAi = aiInstances.filter(
                inst => !preTurnBlockedIds.has(getCharacterTimelineKey(inst.character.id, inst.timelineId)),
            );

            if (eligibleAi.length === 0) {
                this.scheduleNextTick(
                    executor,
                    checkCanAct,
                    getData,
                    setData,
                    onSpeakerChange,
                    this.resolveNextTickDelay(data),
                    myRunId,
                );
                return;
            }

            const acquireLockFn = this.acquireLock;
            const releaseLockFn = this.releaseLock;

            if (!checkCanAct() || (acquireLockFn && !acquireLockFn())) {
                const retryDelay = Math.max(baseLapseMs, this.resolveNextTickDelay(data));
                this.scheduleNextTick(
                    executor,
                    checkCanAct,
                    getData,
                    setData,
                    onSpeakerChange,
                    retryDelay,
                    myRunId,
                );
                return;
            }

            let runOwnsLock = false;
            const releaseRunLockOnce = () => {
                if (!runOwnsLock) return;
                runOwnsLock = false;
                if (this.activeLockRelease === releaseRunLockOnce) {
                    this.activeLockRelease = null;
                }
                releaseLockFn?.();
            };

            if (acquireLockFn) {
                runOwnsLock = true;
                this.activeLockRelease = releaseRunLockOnce;
            }

            if (!this.isRunning || this.runGeneration !== myRunId) {
                releaseRunLockOnce();
                return;
            }

            this.isExecuting = true;
            const turnAbortController = new AbortController();
            this.abortController = turnAbortController;

            const safeSetData = (updated: InteractionData): void => {
                if (!this.isRunning || this.runGeneration !== myRunId || turnAbortController.signal.aborted) return;
                setData(updated);
            };

            let didExecuteTurn = false;
            const trackedExecutor: AutonomousTurnExecutor = async (d, c, sig, tId) => {
                const outcome = await executor(d, c, sig, tId);
                if (outcome) {
                    didExecuteTurn = true;
                }
                return outcome;
            };

            try {
                const result = await runTurnSequence(
                    data,
                    trackedExecutor,
                    turnAbortController,
                    onSpeakerChange,
                    safeSetData,
                    {
                        singleTurn: true,
                        excludeFromSequence: preTurnBlockedIds.size > 0 ? preTurnBlockedIds : undefined,
                        allPromptBlocks: this.getPromptBlocks ? this.getPromptBlocks(data) : undefined,
                        allRawInteractionDataShells: this.getRawInteractionDataShells ? this.getRawInteractionDataShells() : undefined,
                    },
                );

                if (!this.isRunning || this.runGeneration !== myRunId || turnAbortController.signal.aborted) {
                    return;
                }

                if (didExecuteTurn) {
                    this.consecutiveNoOpTicks = 0;
                } else {
                    this.consecutiveNoOpTicks++;
                }

                const freshDataAfterTurn = getData();
                if (!freshDataAfterTurn || !freshDataAfterTurn.profile?.autonomousMode) {
                    this.stop();
                    return;
                }

                // If a past time-travel tool branched to a new session ID, let useChatSession bind the new session
                if (freshDataAfterTurn.id !== data.id) {
                    this.stop();
                    return;
                }

                if (result && result.interactionData.id === freshDataAfterTurn.id) {
                    const dataWithTools = processPendingToolActions(result.interactionData);

                    if (!this.isRunning || this.runGeneration !== myRunId || turnAbortController.signal.aborted) {
                        return;
                    }

                    const hadPostSequenceMutation = dataWithTools !== result.interactionData;
                    const hadSequenceMutation = result.interactionData !== data;

                    if (didExecuteTurn || hadSequenceMutation || hadPostSequenceMutation) {
                        const mergedScenes =
                            freshDataAfterTurn.scenes || dataWithTools.scenes
                                ? {
                                      ...(dataWithTools.scenes || {}),
                                      ...(freshDataAfterTurn.scenes || {}),
                                  }
                                : undefined;

                        const mergedData: InteractionData = {
                            ...dataWithTools,
                            ...(mergedScenes ? { scenes: mergedScenes } : {}),
                            profile: freshDataAfterTurn.profile,
                            lastUpdatedTimestamp: hadPostSequenceMutation
                                ? Date.now()
                                : (freshDataAfterTurn.lastUpdatedTimestamp ?? dataWithTools.lastUpdatedTimestamp),
                        };
                        safeSetData(mergedData);
                    }
                }

                const finalData = getData() ?? data;
                if (!finalData.profile?.autonomousMode) {
                    this.stop();
                    return;
                }

                // Release turn lock BEFORE scheduling the next tick so perception suppression syncs cleanly
                releaseRunLockOnce();

                if (this.isRunning && this.runGeneration === myRunId && !turnAbortController.signal.aborted) {
                    const dynamicDelay = this.resolveNextTickDelay(finalData);
                    this.scheduleNextTick(
                        executor,
                        checkCanAct,
                        getData,
                        setData,
                        onSpeakerChange,
                        dynamicDelay,
                        myRunId,
                    );
                }
            } catch (e) {
                if ((e as Error).name !== 'AbortError') {
                    console.warn('CharacterSoul evaluation failed:', e);
                }
                this.consecutiveNoOpTicks++;
                releaseRunLockOnce();

                const freshData = getData();
                if (
                    this.isRunning &&
                    this.runGeneration === myRunId &&
                    !turnAbortController.signal.aborted &&
                    freshData?.profile?.autonomousMode
                ) {
                    const recoveryDelay = this.resolveNextTickDelay(freshData);
                    this.scheduleNextTick(
                        executor,
                        checkCanAct,
                        getData,
                        setData,
                        onSpeakerChange,
                        recoveryDelay,
                        myRunId,
                    );
                } else if (this.runGeneration === myRunId && !turnAbortController.signal.aborted) {
                    this.stop();
                }
            } finally {
                if (this.runGeneration === myRunId) {
                    this.isExecuting = false;
                    if (this.abortController === turnAbortController) {
                        this.abortController = null;
                    }
                }
                releaseRunLockOnce();
            }
        }, safeDelay);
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
        this.consecutiveNoOpTicks = 0;

        const activeRelease = this.activeLockRelease;
        this.activeLockRelease = null;
        this.acquireLock = null;
        this.releaseLock = null;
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

        // Release coordinator lock immediately if stop() was invoked mid-turn
        activeRelease?.();
    }

    getIsRunning(): boolean {
        return this.isRunning;
    }
}