// src/frontend_src/services/CharacterMind.ts

import type {
    InteractionData,
    Character,
    PromptBlock,
    RawInteractionData,
    ChatMessage,
    HistoryMessage,
} from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import {
    runTurnSequence,
    type TurnExecutionOutcome,
} from './InteractionOrchestrator';
import {
    computePostDeliveryCheckUpDelayMs,
    getCompletedMessageTimestamp,
    getConsecutiveTurnsByCharacter,
    JEFFERSON_CONVERSATIONAL_LAPSE_MS,
} from '../utilities/characterRealismLogic';
import { getCurrentLocationId } from '../utilities/locationLogic';
import {
    getCharacterTimelineKey,
    getMaxCharacterTimelineId,
    normalizeTimelineId,
    parseCharacterTimelineKey,
    findLatestMessageFromInteractionData,
    type CharacterTimelineInstance,
    getCharacterTimelineInstances,
} from '../utilities/timelineLogic';
import { processPendingToolActions } from './ToolExecutor';
import { sanitizeToolSyntax, sanitizeThinkingSyntax } from '../utilities/promptSyntax';

type ProactiveTurnExecutor = (
    data: InteractionData,
    character: Character,
    signal: AbortSignal,
    timelineId?: number,
) => Promise<TurnExecutionOutcome | null>;

export interface ProactiveCheckUpRecord {
    characterId: string;
    timelineId: number | undefined;
    dueAt: number | null;
    lastTurnEndedAt: number;
    lastSampledDelayMs: number;
    unreciprocatedCount: number;
    /** Set while the character has yet to take its one turn at answering the user's message. */
    awaitingReply?: boolean;
}

export interface ScheduleProactiveCheckUpParams {
    sessionId: string;
    character: Character;
    timelineId?: number;
    dueAt: number;
    turnEndedAt: number;
    sampledDelayMs: number;
    unreciprocatedCount: number;
    awaitingReply?: boolean;
}

/** Whether the profile has any use for check-up timers. */
export function isCheckUpSchedulingEnabled(profile: InteractionData['profile']): boolean {
    return Boolean(profile?.proactiveMode || profile?.enableTimedResponse);
}

function isTextChatMessage(msg: HistoryMessage): msg is ChatMessage {
    return msg.messageType === 'chat' || msg.messageType === 'whisper';
}

function isInstanceConscious(
    data: InteractionData,
    inst: { character: Character; timelineId?: number },
): boolean {
    const latest = findLatestMessageFromInteractionData(data, inst.character, undefined, inst.timelineId)?.message;
    return !(latest?.unconsciousDuration !== undefined && latest.unconsciousDuration > 0);
}

function resolveProtagonistLocationIds(
    data: InteractionData,
    allInstances: CharacterTimelineInstance[],
): Set<string> {
    const protagonistLocIds = new Set<string>();
    const hasLocations = Boolean(data.locations && data.locations.length > 0);
    if (!hasLocations) return protagonistLocIds;

    for (const inst of allInstances) {
        if (!inst.isProtagonistInstance) continue;
        const locId = getCurrentLocationId(data, inst.character, inst.timelineId);
        if (locId !== undefined) protagonistLocIds.add(locId);
    }

    if (protagonistLocIds.size === 0) {
        for (const pId of (data.protagonistIds || [])) {
            const baseId = parseCharacterTimelineKey(pId).characterId;
            const participant = data.participants.find(p => p.id === baseId);
            if (!participant) continue;
            const maxTimeline = getMaxCharacterTimelineId(data, participant.id);
            const locId = getCurrentLocationId(data, participant, maxTimeline);
            if (locId !== undefined) protagonistLocIds.add(locId);
        }
    }

    return protagonistLocIds;
}

function isInstanceCoLocatedWithProtagonist(
    data: InteractionData,
    inst: CharacterTimelineInstance,
    protagonistLocIds: Set<string>,
): boolean {
    const hasLocations = Boolean(data.locations && data.locations.length > 0);
    if (!hasLocations || protagonistLocIds.size === 0) return true;
    const locId = getCurrentLocationId(data, inst.character, inst.timelineId);
    return locId !== undefined && protagonistLocIds.has(locId);
}

function getCoLocatedChatHistory(
    data: InteractionData,
    protagonistLocIds: Set<string>,
): ChatMessage[] {
    const hasLocations = Boolean(data.locations && data.locations.length > 0);
    const messages: ChatMessage[] = [];

    for (const [locId, locMsgs] of Object.entries(data.interactionHistories || {})) {
        if (hasLocations && protagonistLocIds.size > 0 && !protagonistLocIds.has(locId)) {
            continue;
        }
        for (const m of locMsgs) {
            if (isTextChatMessage(m)) {
                messages.push(m);
            }
        }
    }

    messages.sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    return messages;
}

/** The AI characters who are awake and with the user. */
export function findCompanions(data: InteractionData): CharacterTimelineInstance[] {
    const instances = getCharacterTimelineInstances(data);
    const protagonistLocIds = resolveProtagonistLocationIds(data, instances);
    return instances.filter(
        inst =>
            !inst.isProtagonistInstance &&
            isInstanceConscious(data, inst) &&
            isInstanceCoLocatedWithProtagonist(data, inst, protagonistLocIds),
    );
}

export class CharacterMind {
    private sessionId: string | null = null;
    private hydratedSessionId: string | null = null;
    private records = new Map<string, ProactiveCheckUpRecord>();

    private timeoutId: ReturnType<typeof setTimeout> | null = null;
    private unsubscribeStore: (() => void) | null = null;
    private abortController: AbortController | null = null;
    private isRunning = false;
    private isExecuting = false;
    private runGeneration = 0;
    private turnGeneration = 0;

    private executor: ProactiveTurnExecutor | null = null;
    private checkCanAct: (() => boolean) | null = null;
    private getData: (() => InteractionData | null) | null = null;
    private setData: ((data: InteractionData) => void) | null = null;
    private onSpeakerChange: ((char: Character | null) => void) | null = null;
    private acquireLock: (() => boolean) | null = null;
    private releaseLock: (() => void) | null = null;
    private activeLockRelease: (() => void) | null = null;
    private getHoldOffDelayMs: (() => number) | null = null;
    private getPromptBlocks: ((data: InteractionData) => PromptBlock[]) | null = null;
    private getRawInteractionDataShells: (() => RawInteractionData[]) | null = null;

    private sanitizeDelayMs(delayMs: number): number {
        return Number.isFinite(delayMs) && delayMs > 0 ? Math.ceil(delayMs) : 0;
    }

    public syncSession(sessionId: string): void {
        if (this.sessionId !== sessionId) {
            this.sessionId = sessionId;
            this.hydratedSessionId = null;
            this.records.clear();
            this.clearScheduledTimer();
        }
    }

    public getRecord(sessionId: string, charKey: string): ProactiveCheckUpRecord | undefined {
        if (this.sessionId !== sessionId) return undefined;
        return this.records.get(charKey);
    }

    public scheduleCheckUp(params: ScheduleProactiveCheckUpParams): void {
        this.syncSession(params.sessionId);
        this.hydratedSessionId = params.sessionId;
        const charKey = getCharacterTimelineKey(params.character.id, params.timelineId);
        this.records.set(charKey, {
            characterId: params.character.id,
            timelineId: params.timelineId,
            dueAt: params.dueAt,
            lastTurnEndedAt: params.turnEndedAt,
            lastSampledDelayMs: params.sampledDelayMs,
            unreciprocatedCount: params.unreciprocatedCount,
            awaitingReply: params.awaitingReply,
        });

        if (this.isRunning && !this.isExecuting) {
            this.armTimer(this.runGeneration);
        }
    }

    public clearForCharacterKeys(keys: Iterable<string>): void {
        let mutated = false;
        for (const key of keys) {
            if (this.records.delete(key)) {
                mutated = true;
            }
        }
        if (mutated && this.isRunning && !this.isExecuting) {
            this.armTimer(this.runGeneration);
        }
    }

    public clearAll(keepReplies = false): void {
        if (keepReplies) {
            this.clearForCharacterKeys(
                [...this.records].filter(([, rec]) => !rec.awaitingReply).map(([key]) => key),
            );
            return;
        }
        this.records.clear();
        this.clearScheduledTimer();
    }

    /** Forgets replies that are still waiting on their timers. */
    public dropPendingReplies(): void {
        this.clearForCharacterKeys(
            [...this.records].filter(([, rec]) => rec.awaitingReply).map(([key]) => key),
        );
    }

    /** The character has spoken, so no reply is still owed by it. */
    public settleReply(charKey: string): void {
        if (this.records.get(charKey)?.awaitingReply) this.clearForCharacterKeys([charKey]);
    }

    private clearScheduledTimer(): void {
        if (this.timeoutId !== null) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
        }
    }

    private hasUnspokenEmptyChatSeed(): boolean {
        for (const rec of this.records.values()) {
            if (rec.unreciprocatedCount < 0) return true;
        }
        return false;
    }

    private pruneIneligibleDueSchedules(data: InteractionData): {
        validAiByKey: Map<string, CharacterTimelineInstance>;
        protagonistLocIds: Set<string>;
    } {
        const allInstances = getCharacterTimelineInstances(data);
        const protagonistLocIds = resolveProtagonistLocationIds(data, allInstances);
        const validAiByKey = new Map<string, CharacterTimelineInstance>();

        for (const inst of allInstances) {
            if (inst.isProtagonistInstance) continue;
            const key = getCharacterTimelineKey(inst.character.id, inst.timelineId);
            validAiByKey.set(key, inst);
        }

        for (const [key, rec] of this.records.entries()) {
            const inst = validAiByKey.get(key);
            // Follow-ups belong to Proactive Mode; without it only replies to the user stay.
            if (!inst || (!rec.awaitingReply && !data.profile?.proactiveMode)) {
                this.records.delete(key);
                continue;
            }
            if (
                rec.dueAt !== null &&
                (!isInstanceConscious(data, inst) ||
                    !isInstanceCoLocatedWithProtagonist(data, inst, protagonistLocIds))
            ) {
                rec.dueAt = null;
            }
        }

        return { validAiByKey, protagonistLocIds };
    }

    /**
     * Seeds proactive timers when:
     * 1. Co-located chat/whisper history is empty (so characters initiate in a brand-new chat/World).
     * 2. A saved session or starter message was just hydrated/injected with an AI character speaking last.
     */
    private seedInitialSchedulesIfNeeded(
        data: InteractionData,
        validAiByKey: Map<string, CharacterTimelineInstance>,
        protagonistLocIds: Set<string>,
    ): void {
        if (!data.profile?.proactiveMode || validAiByKey.size === 0) return;

        const genState = useGenerationStore.getState();
        if (genState.isTurnActive || genState.isLoading) return;

        const coLocatedMessages = getCoLocatedChatHistory(data, protagonistLocIds);
        const now = Date.now();

        // 1. Empty co-located chat: seed unspoken check-ups (unreciprocatedCount = -1 -> becomes 0 after first greeting)
        if (coLocatedMessages.length === 0) {
            for (const [key, inst] of validAiByKey.entries()) {
                if (
                    !isInstanceConscious(data, inst) ||
                    !isInstanceCoLocatedWithProtagonist(data, inst, protagonistLocIds)
                ) {
                    continue;
                }
                const existing = this.records.get(key);
                if (existing && existing.dueAt !== null) continue;

                const sampledDelayMs = computePostDeliveryCheckUpDelayMs({
                    character: inst.character,
                    data,
                    observableText: '',
                    wasVoiced: true,
                    additionalMediaDurationMs: 0,
                    unreciprocatedCount: -1,
                    staminaRecoveryMs: 0,
                    carriedDelayMs: 0,
                    timelineId: inst.timelineId,
                });

                this.records.set(key, {
                    characterId: inst.character.id,
                    timelineId: inst.timelineId,
                    dueAt: now + sampledDelayMs,
                    lastTurnEndedAt: now,
                    lastSampledDelayMs: sampledDelayMs,
                    unreciprocatedCount: -1,
                });
            }
            return;
        }

        // If an external starter/user message arrived while an empty-chat seed (-1) was armed, retire the stale seed
        const hadEmptySeed = this.hasUnspokenEmptyChatSeed();
        if (hadEmptySeed) {
            for (const [key, rec] of this.records.entries()) {
                if (rec.unreciprocatedCount < 0) {
                    this.records.delete(key);
                }
            }
        }

        // 2. Hydrated session or externally injected starter message where an AI spoke last
        if (this.hydratedSessionId === data.id && !hadEmptySeed) {
            return;
        }
        this.hydratedSessionId = data.id;

        if (this.records.size > 0) return;

        const lastMsg = coLocatedMessages[coLocatedMessages.length - 1];
        if (!lastMsg?.character?.id) return;

        const lastKey = getCharacterTimelineKey(
            lastMsg.character.id,
            normalizeTimelineId(lastMsg.timelineId),
        );
        const lastAiInst = validAiByKey.get(lastKey);
        if (
            !lastAiInst ||
            !isInstanceConscious(data, lastAiInst) ||
            !isInstanceCoLocatedWithProtagonist(data, lastAiInst, protagonistLocIds)
        ) {
            return;
        }

        const consecutiveTurns = getConsecutiveTurnsByCharacter(
            coLocatedMessages,
            lastAiInst.character.id,
            lastAiInst.timelineId,
        );
        const k = consecutiveTurns > 1 ? consecutiveTurns - 1 : 0;
        const completedAt = getCompletedMessageTimestamp(lastMsg);
        const cleanObservable = sanitizeToolSyntax(
            sanitizeThinkingSyntax(lastMsg.text),
            lastMsg.toolExecutionResults,
            true,
        ).trim();

        const sampledDelayMs = computePostDeliveryCheckUpDelayMs({
            character: lastAiInst.character,
            data,
            observableText: cleanObservable,
            wasVoiced: false,
            additionalMediaDurationMs: 0,
            unreciprocatedCount: k,
            staminaRecoveryMs: 0,
            carriedDelayMs: 0,
            timelineId: lastAiInst.timelineId,
        });

        this.records.set(lastKey, {
            characterId: lastAiInst.character.id,
            timelineId: lastAiInst.timelineId,
            dueAt: completedAt + sampledDelayMs,
            lastTurnEndedAt: completedAt,
            lastSampledDelayMs: sampledDelayMs,
            unreciprocatedCount: k,
        });
    }

    private resolveEarliestDueAt(data: InteractionData): number | null {
        if (this.sessionId !== data.id) return null;
        const { validAiByKey, protagonistLocIds } = this.pruneIneligibleDueSchedules(data);
        this.seedInitialSchedulesIfNeeded(data, validAiByKey, protagonistLocIds);

        let earliest: number | null = null;
        for (const rec of this.records.values()) {
            if (rec.dueAt === null) continue;
            if (earliest === null || rec.dueAt < earliest) {
                earliest = rec.dueAt;
            }
        }
        return earliest;
    }

    public rearm(): void {
        if (!this.isRunning || this.isExecuting) return;
        this.armTimer(this.runGeneration);
    }

    public start(
        executor: ProactiveTurnExecutor,
        checkCanAct: () => boolean,
        getData: () => InteractionData | null,
        setData: (data: InteractionData) => void,
        onSpeakerChange: (char: Character | null) => void,
        acquireLock: () => boolean,
        releaseLock: () => void,
        getHoldOffDelayMs: () => number,
        getPromptBlocks: (data: InteractionData) => PromptBlock[],
        getRawInteractionDataShells: () => RawInteractionData[],
    ): void {
        const initialData = getData();
        if (!initialData || !isCheckUpSchedulingEnabled(initialData.profile)) {
            this.stop(true);
            return;
        }

        this.syncSession(initialData.id);

        if (this.isRunning) {
            if (!this.isExecuting) {
                this.armTimer(this.runGeneration);
            }
            return;
        }

        const myRunId = ++this.runGeneration;
        this.isRunning = true;
        this.isExecuting = false;
        this.abortController = new AbortController();
        this.executor = executor;
        this.checkCanAct = checkCanAct;
        this.getData = getData;
        this.setData = setData;
        this.onSpeakerChange = onSpeakerChange;
        this.acquireLock = acquireLock;
        this.releaseLock = releaseLock;
        this.getHoldOffDelayMs = getHoldOffDelayMs;
        this.getPromptBlocks = getPromptBlocks;
        this.getRawInteractionDataShells = getRawInteractionDataShells;

        this.unsubscribeStore?.();
        this.unsubscribeStore = useRuntimeStore.subscribe((state, prevState) => {
            if (!this.isRunning || this.isExecuting || this.runGeneration !== myRunId) return;
            if (state.interactionData === prevState.interactionData) return;

            const nextData = state.interactionData;
            if (!nextData || !isCheckUpSchedulingEnabled(nextData.profile)) {
                this.stop(true);
                return;
            }
            if (this.sessionId !== nextData.id) {
                this.syncSession(nextData.id);
            }
            if (this.timeoutId === null || this.hasUnspokenEmptyChatSeed()) {
                this.armTimer(myRunId);
            }
        });

        this.armTimer(myRunId);
    }

    private armTimer(myRunId: number, retryDelayMs = 0): void {
        if (!this.isRunning || this.isExecuting || this.runGeneration !== myRunId) return;

        this.clearScheduledTimer();

        const data = this.getData?.() ?? null;
        if (!data || !isCheckUpSchedulingEnabled(data.profile)) {
            this.stop(true);
            return;
        }

        const earliestDueAt = this.resolveEarliestDueAt(data);
        if (earliestDueAt === null) {
            return;
        }

        const now = Date.now();
        const dueRemainingMs = earliestDueAt > now ? earliestDueAt - now : 0;
        const holdOffMs = this.getHoldOffDelayMs ? this.getHoldOffDelayMs() : 0;
        const scheduledDelayMs = holdOffMs > dueRemainingMs ? holdOffMs : dueRemainingMs;
        const rawDelayMs = retryDelayMs > scheduledDelayMs ? retryDelayMs : scheduledDelayMs;
        const safeDelayMs = this.sanitizeDelayMs(rawDelayMs);

        this.timeoutId = setTimeout(async () => {
            this.timeoutId = null;
            if (!this.isRunning || this.isExecuting || this.runGeneration !== myRunId) return;

            const currentData = this.getData?.() ?? null;
            if (!currentData || !isCheckUpSchedulingEnabled(currentData.profile)) {
                this.stop(true);
                return;
            }

            if (this.sessionId !== currentData.id) {
                this.syncSession(currentData.id);
                this.armTimer(myRunId);
                return;
            }

            const checkCanActFn = this.checkCanAct;
            const executorFn = this.executor;
            const setDataFn = this.setData;
            const onSpeakerChangeFn = this.onSpeakerChange;
            const acquireLockFn = this.acquireLock;
            const releaseLockFn = this.releaseLock;

            if (!checkCanActFn || !executorFn || !setDataFn || !onSpeakerChangeFn) {
                this.stop(false);
                return;
            }

            const activeHoldOffMs = this.getHoldOffDelayMs ? this.getHoldOffDelayMs() : 0;
            if (activeHoldOffMs > 0) {
                this.armTimer(myRunId, activeHoldOffMs);
                return;
            }

            if (!checkCanActFn()) {
                this.armTimer(myRunId, JEFFERSON_CONVERSATIONAL_LAPSE_MS);
                return;
            }

            const { validAiByKey } = this.pruneIneligibleDueSchedules(currentData);
            if (validAiByKey.size === 0) {
                return;
            }

            const tickNow = Date.now();
            const due = [...this.records].filter(
                ([, rec]) => rec.dueAt !== null && rec.dueAt <= tickNow,
            );
            // Replies to the user take their turns one at a time, so that each gets its own.
            const nextReply = due
                .filter(([, rec]) => rec.awaitingReply)
                .sort(([, a], [, b]) => (a.dueAt ?? 0) - (b.dueAt ?? 0))[0];
            const dueKeys = new Set((nextReply ? [nextReply] : due).map(([key]) => key));

            if (dueKeys.size === 0) {
                this.armTimer(myRunId);
                return;
            }

            if (!checkCanActFn() || (acquireLockFn && !acquireLockFn())) {
                this.armTimer(myRunId, JEFFERSON_CONVERSATIONAL_LAPSE_MS);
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

            // Exclude every AI instance whose proactive check-up timer has NOT fired
            const excludeFromSequence = new Set<string>();
            for (const key of validAiByKey.keys()) {
                if (!dueKeys.has(key)) {
                    excludeFromSequence.add(key);
                }
            }

            // Snapshot pre-turn message IDs so we can detect produced replies (including 'continue' background TTS)
            const preTurnMessageIds = new Set<string>();
            for (const msgs of Object.values(currentData.interactionHistories || {})) {
                for (const m of msgs) {
                    preTurnMessageIds.add(m.id);
                }
            }

            // Consume dueAt before execution; spoken replies are rescheduled via recordCheckUpState
            for (const key of dueKeys) {
                const rec = this.records.get(key);
                if (rec) {
                    rec.dueAt = null;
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
                setDataFn(updated);
            };

            let didExecuteTurn = false;
            let lastTurnWasVoiced = false;
            const attemptedKeys = new Set<string>();
            const trackedExecutor: ProactiveTurnExecutor = async (d, c, sig, tId) => {
                attemptedKeys.add(getCharacterTimelineKey(c.id, tId));
                const outcome = await executorFn(d, c, sig, tId);
                if (outcome) {
                    didExecuteTurn = true;
                    lastTurnWasVoiced = Boolean(outcome.wasVoiced);
                }
                return outcome;
            };

            try {
                const result = await runTurnSequence(
                    currentData,
                    trackedExecutor,
                    turnAbortController,
                    onSpeakerChangeFn,
                    safeSetData,
                    {
                        singleTurn: true,
                        proactiveFollowUp: true,
                        excludeFromSequence: excludeFromSequence.size > 0 ? excludeFromSequence : undefined,
                        allPromptBlocks: this.getPromptBlocks ? this.getPromptBlocks(currentData) : undefined,
                        allRawInteractionDataShells: this.getRawInteractionDataShells ? this.getRawInteractionDataShells() : undefined,
                    },
                );

                if (isTurnStale()) {
                    return;
                }

                const freshDataAfterTurn = this.getData?.() ?? null;
                if (!freshDataAfterTurn || !isCheckUpSchedulingEnabled(freshDataAfterTurn.profile)) {
                    this.stop(true);
                    return;
                }

                // If past time-travel branched to a new session ID, let useChatSession bind the new session
                if (freshDataAfterTurn.id !== currentData.id) {
                    this.stop(true);
                    return;
                }

                if (result && result.interactionData.id === freshDataAfterTurn.id) {
                    const dataWithTools = processPendingToolActions(result.interactionData);

                    if (isTurnStale()) {
                        return;
                    }

                    const hadPostSequenceMutation = dataWithTools !== result.interactionData;
                    const hadSequenceMutation = result.interactionData !== currentData;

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

                const finalData = this.getData?.() ?? currentData;
                if (!isCheckUpSchedulingEnabled(finalData.profile)) {
                    this.stop(true);
                    return;
                }

                const producedMessageKeys = new Set<string>();
                let latestProducedMsg: ChatMessage | null = null;
                for (const msgs of Object.values(finalData.interactionHistories || {})) {
                    for (const m of msgs) {
                        if (
                            !preTurnMessageIds.has(m.id) &&
                            isTextChatMessage(m) &&
                            m.character?.id &&
                            Boolean(m.text)
                        ) {
                            producedMessageKeys.add(getCharacterTimelineKey(m.character.id, m.timelineId));
                            if (
                                !latestProducedMsg ||
                                m.firstCreatedTimestamp >= latestProducedMsg.firstCreatedTimestamp
                            ) {
                                latestProducedMsg = m;
                            }
                        }
                    }
                }

                const { validAiByKey: postTurnAiByKey, protagonistLocIds: postProtagLocIds } =
                    this.pruneIneligibleDueSchedules(finalData);
                const settledNow = Date.now();
                const anyMessageProduced = producedMessageKeys.size > 0;
                const producedObservableText = latestProducedMsg
                    ? sanitizeToolSyntax(
                        sanitizeThinkingSyntax(latestProducedMsg.text),
                        latestProducedMsg.toolExecutionResults,
                        true,
                    ).trim()
                    : '';

                for (const [key, rec] of this.records.entries()) {
                    if (rec.awaitingReply && dueKeys.has(key)) {
                        // That was its one turn at the message. Only Proactive Mode asks again.
                        if (producedMessageKeys.has(key) || !finalData.profile?.proactiveMode) {
                            this.records.delete(key);
                            continue;
                        }
                        rec.awaitingReply = false;
                    }

                    if (producedMessageKeys.has(key)) {
                        // Owned by recordCheckUpState (either already scheduled, or pending 'continue' TTS completion)
                        continue;
                    }

                    const wasDueKey = dueKeys.has(key);
                    const hadUnspokenSeed = rec.unreciprocatedCount < 0;
                    if (!wasDueKey && !(anyMessageProduced && hadUnspokenSeed)) {
                        continue;
                    }
                    if (!wasDueKey && rec.dueAt === null) {
                        continue;
                    }

                    const inst = postTurnAiByKey.get(key);
                    if (
                        !inst ||
                        !isInstanceConscious(finalData, inst) ||
                        !isInstanceCoLocatedWithProtagonist(finalData, inst, postProtagLocIds)
                    ) {
                        continue;
                    }

                    let nextK: number;
                    if (anyMessageProduced) {
                        nextK = rec.unreciprocatedCount < 0 ? 0 : rec.unreciprocatedCount;
                    } else if (!attemptedKeys.has(key)) {
                        nextK = rec.unreciprocatedCount + 1;
                    } else {
                        nextK = rec.unreciprocatedCount;
                    }

                    const nextDelayMs = computePostDeliveryCheckUpDelayMs({
                        character: inst.character,
                        data: finalData,
                        observableText: anyMessageProduced ? producedObservableText : '',
                        wasVoiced: anyMessageProduced ? lastTurnWasVoiced : true,
                        additionalMediaDurationMs: 0,
                        unreciprocatedCount: nextK,
                        staminaRecoveryMs: 0,
                        carriedDelayMs: 0,
                        timelineId: inst.timelineId,
                    });

                    rec.unreciprocatedCount = nextK;
                    rec.lastTurnEndedAt = settledNow;
                    rec.lastSampledDelayMs = nextDelayMs;
                    rec.dueAt = settledNow + nextDelayMs;
                }

                // Release turn lock BEFORE re-arming so perception suppression syncs cleanly
                releaseRunLockOnce();
            } catch (e) {
                if ((e as Error).name !== 'AbortError') {
                    console.warn('CharacterMind evaluation failed:', e);
                }
                releaseRunLockOnce();
            } finally {
                if (this.runGeneration === myRunId && this.turnGeneration === myTurnId) {
                    this.isExecuting = false;
                    if (this.abortController === turnAbortController) {
                        this.abortController = null;
                    }
                }
                releaseRunLockOnce();

                if (this.isRunning && this.runGeneration === myRunId && !this.isExecuting) {
                    this.armTimer(myRunId);
                }
            }
        }, safeDelayMs);
    }

    public abortCurrentTurn(): void {
        this.turnGeneration++;
        this.isExecuting = false;
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
    }

    public stop(clearRecords = false): void {
        this.runGeneration++;
        this.turnGeneration++;
        this.isRunning = false;
        this.isExecuting = false;

        this.unsubscribeStore?.();
        this.unsubscribeStore = null;

        const activeRelease = this.activeLockRelease;
        this.activeLockRelease = null;
        this.executor = null;
        this.checkCanAct = null;
        this.getData = null;
        this.setData = null;
        this.onSpeakerChange = null;
        this.acquireLock = null;
        this.releaseLock = null;
        this.getHoldOffDelayMs = null;
        this.getPromptBlocks = null;
        this.getRawInteractionDataShells = null;

        this.clearScheduledTimer();

        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }

        if (clearRecords) {
            this.records.clear();
            this.hydratedSessionId = null;
        }

        // Release coordinator lock immediately if stop() was invoked mid-turn
        activeRelease?.();
    }

    public getIsRunning(): boolean {
        return this.isRunning;
    }
}