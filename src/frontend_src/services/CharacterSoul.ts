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
    private ownsLock = false;
    private runGeneration = 0;
    private acquireLock: (() => boolean) | null = null;
    private releaseLock: (() => void) | null = null;
    private getCheckUpBlockedIds: ((data: InteractionData) => Set<string>) | null = null;
    private getSoonestCheckUpDelayMs: ((data: InteractionData) => number) | null = null;
    private getPromptBlocks: ((data: InteractionData) => PromptBlock[]) | null = null;
    private getRawInteractionDataShells: (() => RawInteractionData[]) | null = null;

    private resolveBaseLapseMs(data: InteractionData | null): number {
        const configured = data?.profile?.autonomousInteractionIntervalMs;
        return configured !== undefined && configured > 0
            ? configured
            : JEFFERSON_CONVERSATIONAL_LAPSE_MS;
    }

    private resolveNextTickDelay(data: InteractionData): number {
        const aiInstances = getCharacterTimelineInstances(data).filter(
            inst => !inst.isProtagonistInstance && isInstanceConscious(data, inst),
        );
        if (aiInstances.length === 0) {
            return this.resolveBaseLapseMs(data);
        }

        const blockedIds = this.getCheckUpBlockedIds
            ? this.getCheckUpBlockedIds(data)
            : new Set<string>();

        const unblockedAi = aiInstances.filter(
            inst =>
                !blockedIds.has(getCharacterTimelineKey(inst.character.id, inst.timelineId)) &&
                !blockedIds.has(inst.character.id),
        );

        if (unblockedAi.length > 0) {
            const mostUrgent = selectMostUrgentInstance(unblockedAi, data)!;
            return computeAutonomousTickDelay(
                mostUrgent.character,
                data,
                mostUrgent.timelineId,
            );
        }

        const mostUrgentBlocked = selectMostUrgentInstance(aiInstances, data)!;
        const waldDelayMs = computeAutonomousTickDelay(
            mostUrgentBlocked.character,
            data,
            mostUrgentBlocked.timelineId,
        );
        const soonestCheckUpMs = this.getSoonestCheckUpDelayMs
            ? this.getSoonestCheckUpDelayMs(data)
            : 0;

        return soonestCheckUpMs > waldDelayMs ? soonestCheckUpMs : waldDelayMs;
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
        this.ownsLock = false;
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

        this.timeoutId = setTimeout(async () => {
            this.timeoutId = null;
            if (!this.isRunning || this.isExecuting || this.runGeneration !== myRunId) return;

            const data = getData();

            if (!data || !data.profile?.autonomousMode) {
                this.stop();
                return;
            }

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

            const aiInstances = getCharacterTimelineInstances(data).filter(
                inst => !inst.isProtagonistInstance && isInstanceConscious(data, inst),
            );

            if (aiInstances.length === 0) {
                this.stop();
                return;
            }

            const preTurnBlockedIds = this.getCheckUpBlockedIds
                ? this.getCheckUpBlockedIds(data)
                : new Set<string>();
            const eligibleAi = aiInstances.filter(
                inst =>
                    !preTurnBlockedIds.has(getCharacterTimelineKey(inst.character.id, inst.timelineId)) &&
                    !preTurnBlockedIds.has(inst.character.id),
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

            if (!checkCanAct() || (this.acquireLock && !this.acquireLock())) {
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
            if (this.acquireLock) {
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
                    },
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
                        lastUpdatedTimestamp: Date.now(),
                    };
                    safeSetData(mergedData);
                }

                const finalData = getData() ?? data;
                if (!finalData.profile?.autonomousMode) {
                    this.stop();
                    return;
                }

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
        if (this.ownsLock) {
            this.ownsLock = false;
        }
    }

    getIsRunning(): boolean {
        return this.isRunning;
    }
}
