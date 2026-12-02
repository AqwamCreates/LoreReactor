// src/frontend_src/services/CharacterSoul.ts

import type { InteractionData, Character, PromptBlock, RawInteractionData } from '../types';
import { runTurnSequence } from './InteractionOrchestrator';
import { computeGlobalScore, computeAutonomousTickDelay } from '../utilities/dynamicCharacterLogic';
import type { HandleServerResponseResult } from '../types';
import { processPendingToolActions } from './ToolExecutor';

export class CharacterSoul {
    private timeoutId: ReturnType<typeof setTimeout> | null = null;
    private abortController: AbortController | null = null;
    private isRunning = false;
    private isExecuting = false;
    private ownsLock = false;
    private runGeneration = 0;
    private acquireLock: (() => boolean) | null = null;
    private releaseLock: (() => void) | null = null;
    private getAllCharacters: (() => Character[]) | null = null;
    private getCheckUpBlockedIds: ((data: InteractionData) => Set<string>) | null = null;
    private getSoonestCheckUpDelayMs: ((data: InteractionData) => number) | null = null;
    private getPromptBlocks: ((data: InteractionData) => PromptBlock[]) | null = null;
    private getRawInteractionDataShells: (() => RawInteractionData[]) | null = null;

    start(
        executor: (data: InteractionData, character: Character, signal: AbortSignal) => Promise<HandleServerResponseResult | null>,
        checkCanAct: () => boolean,
        getData: () => InteractionData | null,
        setData: (data: InteractionData) => void,
        onSpeakerChange?: (char: Character | null) => void,
        acquireLock?: () => boolean,
        releaseLock?: () => void,
        getAllCharacters?: () => Character[],
        getCheckUpBlockedIds?: (data: InteractionData) => Set<string>,
        getSoonestCheckUpDelayMs?: (data: InteractionData) => number,
        getPromptBlocks?: (data: InteractionData) => PromptBlock[],
        getRawInteractionDataShells?: () => RawInteractionData[],
    ): void {
        const initialData = getData();
        // Do not even start if autonomous mode is disabled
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
        this.getAllCharacters = getAllCharacters ?? null;
        this.getCheckUpBlockedIds = getCheckUpBlockedIds ?? null;
        this.getSoonestCheckUpDelayMs = getSoonestCheckUpDelayMs ?? null;
        this.getPromptBlocks = getPromptBlocks ?? null;
        this.getRawInteractionDataShells = getRawInteractionDataShells ?? null;

        let initialDelay = initialData.profile.autonomousInteractionIntervalMs || 1000;
        if (this.getCheckUpBlockedIds) {
            const protagonistIds = new Set(initialData.protagonistIds || []);
            const blocked = this.getCheckUpBlockedIds(initialData);
            const hasEligible = initialData.participants.some(p => !protagonistIds.has(p.id) && !blocked.has(p.id));
            if (!hasEligible && this.getSoonestCheckUpDelayMs) {
                initialDelay = Math.max(initialDelay, this.getSoonestCheckUpDelayMs(initialData));
            }
        }

        this.scheduleNextTick(executor, checkCanAct, getData, setData, onSpeakerChange, initialDelay, myRunId);
    }

    private scheduleNextTick(
        executor: (data: InteractionData, character: Character, signal: AbortSignal) => Promise<HandleServerResponseResult | null>,
        checkCanAct: () => boolean,
        getData: () => InteractionData | null,
        setData: (data: InteractionData) => void,
        onSpeakerChange?: (char: Character | null) => void,
        delay = 1000,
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

            // ─── STRICT GATEKEEPER: FULL HALT ───
            // If autonomous mode was toggled off, HARD STOP immediately. Do NOT reschedule!
            if (!data || !data.profile?.autonomousMode) {
                this.stop();
                return;
            }

            const baseInterval = data.profile.autonomousInteractionIntervalMs || 1000;

            if (!checkCanAct()) {
                this.scheduleNextTick(executor, checkCanAct, getData, setData, onSpeakerChange, baseInterval, myRunId);
                return;
            }

            const protagonistIds = new Set(data.protagonistIds || []);
            const aiParticipants = data.participants.filter(p => !protagonistIds.has(p.id));

            if (aiParticipants.length === 0) {
                this.stop();
                return;
            }

            // Respect co-located check-up delays before acquiring lock or running inference
            const preTurnBlockedIds = this.getCheckUpBlockedIds ? this.getCheckUpBlockedIds(data) : new Set<string>();
            const eligibleAi = aiParticipants.filter(p => !preTurnBlockedIds.has(p.id));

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

                // If stopped, restarted, or aborted during the turn, exit immediately and do NOT persist or reschedule
                if (!this.isRunning || this.runGeneration !== myRunId || turnAbortController.signal.aborted) {
                    return;
                }

                const freshDataAfterTurn = getData();
                // If autonomous mode was toggled off while the model was generating, HARD STOP now
                if (!freshDataAfterTurn || !freshDataAfterTurn.profile?.autonomousMode) {
                    this.stop();
                    return;
                }

                if (result) {
                    // Execute pending tool actions so autonomous characters can move, kick, invite, etc.
                    const allChars = this.getAllCharacters 
                        ? this.getAllCharacters() 
                        : (freshDataAfterTurn.participants || []);

                    const dataWithTools = processPendingToolActions(
                        result.interactionData,
                        allChars
                    );

                    if (!this.isRunning || this.runGeneration !== myRunId || turnAbortController.signal.aborted) {
                        return;
                    }

                    // PRESERVE LIVE PROFILE: Never overwrite the user's latest profile with the pre-turn snapshot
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

                const postTurnBlockedIds = this.getCheckUpBlockedIds ? this.getCheckUpBlockedIds(finalData) : new Set<string>();
                const unblockedAi = aiParticipants.filter(p => !postTurnBlockedIds.has(p.id));

                let dynamicDelay: number;
                if (unblockedAi.length > 0) {
                    let mostUrgentChar = unblockedAi[0];
                    let maxScore = -1;

                    for (const char of unblockedAi) {
                        const score = computeGlobalScore(char, finalData);
                        if (score > maxScore) {
                            maxScore = score;
                            mostUrgentChar = char;
                        }
                    }

                    dynamicDelay = computeAutonomousTickDelay(mostUrgentChar, finalData);
                } else {
                    let mostUrgentChar = aiParticipants[0];
                    let maxScore = -1;

                    for (const char of aiParticipants) {
                        const score = computeGlobalScore(char, finalData);
                        if (score > maxScore) {
                            maxScore = score;
                            mostUrgentChar = char;
                        }
                    }

                    const baseDynamicDelay = computeAutonomousTickDelay(mostUrgentChar, finalData);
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