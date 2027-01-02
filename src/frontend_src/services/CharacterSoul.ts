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
    JEFFERSON_CONVERSATIONAL_LAPSE_MS,
} from '../utilities/characterRealismLogic';
import { processPendingToolActions } from './ToolExecutor';
import {
    findLatestMessageFromInteractionData,
    type CharacterTimelineInstance,
    getCharacterTimelineInstances,
} from '../utilities/timelineLogic';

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
    const latest = findLatestMessageFromInteractionData(data, inst.character, undefined, inst.timelineId)?.message;
    return !(latest?.unconsciousDuration !== undefined && latest.unconsciousDuration > 0);
}

function selectMostUrgentInstance(
    instances: CharacterTimelineInstance[],
    data: InteractionData,
): CharacterTimelineInstance {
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
    private sessionId: string | null = null;
    private timeoutId: ReturnType<typeof setTimeout> | null = null;
    private abortController: AbortController | null = null;
    private isRunning = false;
    private isExecuting = false;
    private runGeneration = 0;
    private turnGeneration = 0;
    private consecutiveNoOpTicks = 0;
    private acquireLock: (() => boolean) | null = null;
    private releaseLock: (() => void) | null = null;
    private activeLockRelease: (() => void) | null = null;
    private getPromptBlocks: ((data: InteractionData) => PromptBlock[]) | null = null;
    private getRawInteractionDataShells: (() => RawInteractionData[]) | null = null;

    private resolveBaseLapseMs(data: InteractionData | null): number {
        const configured = data?.profile?.autonomousInteractionIntervalMs;
        return typeof configured === 'number' && Number.isFinite(configured) && configured > 0
            ? configured
            : JEFFERSON_CONVERSATIONAL_LAPSE_MS;
    }

    private sanitizeDelayMs(delayMs: number, fallbackMs: number): number {
        const candidate = Number.isFinite(delayMs) ? delayMs : fallbackMs;
        return Number.isFinite(candidate) && candidate > 0 ? Math.ceil(candidate) : 0;
    }

    private syncSession(sessionId: string): void {
        if (this.sessionId !== sessionId) {
            this.sessionId = sessionId;
            this.consecutiveNoOpTicks = 0;
        }
    }

    private resolveNextTickDelay(data: InteractionData): number {
        this.syncSession(data.id);
        const baseLapseMs = this.resolveBaseLapseMs(data);
        const aiInstances = getCharacterTimelineInstances(data).filter(
            inst => !inst.isProtagonistInstance && isInstanceConscious(data, inst),
        );
        if (aiInstances.length === 0) {
            return baseLapseMs;
        }

        const mostUrgent = selectMostUrgentInstance(aiInstances, data);
        const sampledDelayMs = computeAutonomousTickDelay(
            mostUrgent.character,
            data,
            mostUrgent.timelineId,
        );
        const backoffScale = 1 + this.consecutiveNoOpTicks * 0.5;

        return this.sanitizeDelayMs(sampledDelayMs * backoffScale, baseLapseMs);
    }

    start(
        executor: AutonomousTurnExecutor,
        checkCanAct: () => boolean,
        getData: () => InteractionData | null,
        setData: (data: InteractionData) => void,
        onSpeakerChange: (char: Character | null) => void,
        acquireLock: () => boolean,
        releaseLock: () => void,
        getPromptBlocks: (data: InteractionData) => PromptBlock[],
        getRawInteractionDataShells: () => RawInteractionData[],
    ): void {
        const initialData = getData();
        if (!initialData || !initialData.profile?.autonomousMode) {
            this.stop();
            return;
        }

        this.syncSession(initialData.id);

        if (this.isRunning) return;
        const myRunId = ++this.runGeneration;
        this.isRunning = true;
        this.isExecuting = false;
        this.consecutiveNoOpTicks = 0;
        this.abortController = new AbortController();
        this.acquireLock = acquireLock;
        this.releaseLock = releaseLock;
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

            this.syncSession(data.id);
            const baseLapseMs = this.resolveBaseLapseMs(data);

            if (!checkCanAct()) {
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

            const acquireLockFn = this.acquireLock;
            const releaseLockFn = this.releaseLock;

            if (!checkCanAct() || (acquireLockFn && !acquireLockFn())) {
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

            const preTurnMessageIds = new Set<string>();
            for (const msgs of Object.values(data.interactionHistories || {})) {
                for (const m of msgs) {
                    preTurnMessageIds.add(m.id);
                }
            }

            const myTurnId = ++this.turnGeneration;
            this.isExecuting = true;
            const turnAbortController = new AbortController();
            this.abortController = turnAbortController;

            const isTurnStale = () =>
                !this.isRunning ||
                this.runGeneration !== myRunId ||
                this.turnGeneration !== myTurnId ||
                turnAbortController.signal.aborted;

            const safeSetData = (updated: InteractionData): void => {
                if (isTurnStale()) return;
                setData(updated);
            };

            let didProduceSpokenMessage = false;
            const trackedExecutor: AutonomousTurnExecutor = async (d, c, sig, tId) => {
                const outcome = await executor(d, c, sig, tId);
                if (outcome) {
                    for (const msgs of Object.values(outcome.interactionData.interactionHistories || {})) {
                        for (const m of msgs) {
                            if (
                                !preTurnMessageIds.has(m.id) &&
                                (m.messageType === 'chat' || m.messageType === 'whisper') &&
                                Boolean(m.text)
                            ) {
                                didProduceSpokenMessage = true;
                                break;
                            }
                        }
                        if (didProduceSpokenMessage) break;
                    }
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
                        allPromptBlocks: this.getPromptBlocks ? this.getPromptBlocks(data) : undefined,
                        allRawInteractionDataShells: this.getRawInteractionDataShells ? this.getRawInteractionDataShells() : undefined,
                    },
                );

                if (isTurnStale()) {
                    return;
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

                let didMutateSession = didProduceSpokenMessage;

                if (result && result.interactionData.id === freshDataAfterTurn.id) {
                    const dataWithTools = processPendingToolActions(result.interactionData);

                    if (isTurnStale()) {
                        return;
                    }

                    const hadPostSequenceMutation = dataWithTools !== result.interactionData;
                    const hadSequenceMutation = result.interactionData !== data;

                    if (didProduceSpokenMessage || hadSequenceMutation || hadPostSequenceMutation) {
                        didMutateSession = true;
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

                if (didMutateSession) {
                    this.consecutiveNoOpTicks = 0;
                } else {
                    this.consecutiveNoOpTicks++;
                }

                const finalData = getData() ?? data;
                if (!finalData.profile?.autonomousMode) {
                    this.stop();
                    return;
                }

                // Release turn lock BEFORE scheduling the next tick so perception suppression syncs cleanly
                releaseRunLockOnce();
            } catch (e) {
                if ((e as Error).name !== 'AbortError') {
                    console.warn('CharacterSoul evaluation failed:', e);
                }
                this.consecutiveNoOpTicks++;
                releaseRunLockOnce();
            } finally {
                if (this.runGeneration === myRunId && this.turnGeneration === myTurnId) {
                    this.isExecuting = false;
                    if (this.abortController === turnAbortController) {
                        this.abortController = null;
                    }
                }
                releaseRunLockOnce();

                if (this.isRunning && this.runGeneration === myRunId && !this.isExecuting && this.timeoutId === null) {
                    const latestData = getData();
                    if (latestData?.profile?.autonomousMode) {
                        this.scheduleNextTick(
                            executor,
                            checkCanAct,
                            getData,
                            setData,
                            onSpeakerChange,
                            this.resolveNextTickDelay(latestData),
                            myRunId,
                        );
                    } else {
                        this.stop();
                    }
                }
            }
        }, safeDelay);
    }

    abortCurrentTurn(): void {
        this.turnGeneration++;
        this.isExecuting = false;
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
    }

    stop(): void {
        this.runGeneration++;
        this.turnGeneration++;
        this.isRunning = false;
        this.isExecuting = false;
        this.consecutiveNoOpTicks = 0;

        const activeRelease = this.activeLockRelease;
        this.activeLockRelease = null;
        this.acquireLock = null;
        this.releaseLock = null;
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