// src/frontend_src/services/SpeculativeMarkovEngine.ts

interface NGramNode {
    nextTokens: Map<string, number>;
    totalCount: number;
    lastUpdatedTurn: number;
}

interface CharacterSessionState {
    /** Maps prefix length (2..maxPrefixLength) -> Map<prefixKey, NGramNode> */
    orderMaps: Map<number, Map<string, NGramNode>>;
    lastProcessedTimestamp: number;
    turnCounter: number;
}

interface CandidateToken {
    token: string;
    effectiveProb: number;
    rawProb: number;
    order: number;
}

// Delimiter that cannot occur inside textual tokens
const NGRAM_DELIMITER = '\u001F';

// Unicode-aware tokenizer: matches words/letters (including non-Latin), numbers, emojis, whitespace, or punctuation
const TOKEN_REGEX = /\p{Extended_Pictographic}|\p{L}+|\p{N}+|\s+|[^\s\p{L}\p{N}]/gu;

// Sentence/clause terminal punctuation where a speculative draft can cleanly conclude
const SENTENCE_END_REGEX = /[.!?\n"”'*~)\]}]$/;

export class SpeculativeMarkovEngine {
    // Variable-order Markov: prefix lengths from 2 up to 6 tokens (Order-3 to Order-7)
    // Because whitespace is tokenized separately, 6 prefix tokens = ~3 full words + spaces/punctuation.
    private readonly minPrefixLength = 2;
    private readonly maxPrefixLength = 6;
    private readonly maxDraftTokens = 128;

    // Stupid Backoff decay factor (Brants et al., 2007) when falling back to shorter prefix orders
    private readonly backoffAlpha = 0.65;

    // Prior smoothing count to prevent a single historical occurrence (1/1 = 100%) on a short prefix
    // from masquerading as 1.0 confidence (and to ensure time-decayed nodes fade below threshold)
    private readonly smoothingPrior = 0.75;

    // Turn-based exponential decay factor per new character message (0.93 -> half-life of ~10 turns)
    private readonly turnDecayFactor = 0.93;

    // Minimum weight floor before a decayed or contrastively penalized branch is pruned
    private readonly minTokenWeight = 0.05;

    // Contrastive learning rates for online speculative adaptation
    private readonly contrastiveAgreementBoost = 0.25;
    private readonly contrastivePositiveBoost = 0.5;
    private readonly contrastiveNegativeDecay = 0.65;
    private readonly contrastiveNegativePenalty = 0.3;
    private readonly rejectionDecayFactor = 0.75;

    private sessionCache = new Map<string, CharacterSessionState>();

    private getOrCreateState(interactionDataId: string, characterId: string): CharacterSessionState {
        const key = `${interactionDataId}-${characterId}`;
        let state = this.sessionCache.get(key);
        if (!state) {
            const orderMaps = new Map<number, Map<string, NGramNode>>();
            for (let k = this.minPrefixLength; k <= this.maxPrefixLength; k++) {
                orderMaps.set(k, new Map());
            }
            state = { orderMaps, lastProcessedTimestamp: 0, turnCounter: 0 };
            this.sessionCache.set(key, state);
        }
        return state;
    }

    private tokenize(text: string): string[] {
        if (!text) return [];
        return text.match(TOKEN_REGEX) || [];
    }

    private hasAnyNGrams(state: CharacterSessionState): boolean {
        for (const map of state.orderMaps.values()) {
            if (map.size > 0) return true;
        }
        return false;
    }

    /**
     * Lazily applies exponential turn-based decay to a single NGramNode in O(branch_count) time.
     * Prunes branches that have decayed below `minTokenWeight`.
     */
    private applyLazyDecayToNode(
        node: NGramNode,
        currentTurn: number,
        map?: Map<string, NGramNode>,
        prefixKey?: string
    ): boolean {
        const elapsedTurns = currentTurn - node.lastUpdatedTurn;
        if (elapsedTurns <= 0) return node.totalCount > 0;

        const factor = this.turnDecayFactor ** elapsedTurns;
        let newTotal = 0;

        for (const [token, weight] of node.nextTokens.entries()) {
            const decayed = weight * factor;
            if (decayed < this.minTokenWeight) {
                node.nextTokens.delete(token);
            } else {
                node.nextTokens.set(token, decayed);
                newTotal += decayed;
            }
        }

        node.totalCount = newTotal;
        node.lastUpdatedTurn = currentTurn;

        if (newTotal <= 0 && map && prefixKey !== undefined) {
            map.delete(prefixKey);
            return false;
        }

        return newTotal > 0;
    }

    /**
     * FULL TRAIN: Wipes existing state and rebuilds from scratch.
     * Use this when a new chat session is loaded.
     */
    public fullTrain(
        messages: { textContent: string; lastUpdatedTimestamp: number; characterId: string }[],
        interactionDataId: string
    ) {
        const charMessages = new Map<string, { textContent: string; lastUpdatedTimestamp: number }[]>();

        for (const msg of messages) {
            let list = charMessages.get(msg.characterId);
            if (!list) {
                list = [];
                charMessages.set(msg.characterId, list);
            }
            list.push({
                textContent: msg.textContent,
                lastUpdatedTimestamp: msg.lastUpdatedTimestamp,
            });
        }

        for (const [charId, msgs] of charMessages.entries()) {
            const state = this.getOrCreateState(interactionDataId, charId);
            for (const map of state.orderMaps.values()) {
                map.clear();
            }
            state.lastProcessedTimestamp = 0;
            state.turnCounter = 0;

            // Sort chronologically so turn-based exponential decay weights recent messages highest
            const sortedMsgs = [...msgs].sort((a, b) => a.lastUpdatedTimestamp - b.lastUpdatedTimestamp);

            for (const msg of sortedMsgs) {
                state.turnCounter++;
                this.addMessageToState(state, msg.textContent);
                state.lastProcessedTimestamp = Math.max(state.lastProcessedTimestamp, msg.lastUpdatedTimestamp);
            }
        }
    }

    /**
     * INCREMENTAL SYNC: Only processes messages newer than the last sync.
     *
     * IMPORTANT CONTRACT: The caller MUST filter `messages` to only include those
     * actually authored by `characterId`. Passing witnessed messages from other
     * characters will contaminate this character's n-gram model with foreign speech patterns.
     */
    public syncMessages(
        messages: { textContent: string; lastUpdatedTimestamp: number }[],
        characterId: string,
        interactionDataId: string
    ) {
        const state = this.getOrCreateState(interactionDataId, characterId);

        for (const msg of messages) {
            if (msg.lastUpdatedTimestamp > state.lastProcessedTimestamp) {
                state.turnCounter++;
                this.addMessageToState(state, msg.textContent);
                state.lastProcessedTimestamp = Math.max(state.lastProcessedTimestamp, msg.lastUpdatedTimestamp);
            }
        }
    }

    private addMessageToState(state: CharacterSessionState, textContent: string, weightDelta = 1.0) {
        const tokens = this.tokenize(textContent);
        if (tokens.length <= this.minPrefixLength) return;

        for (let prefixLen = this.minPrefixLength; prefixLen <= this.maxPrefixLength; prefixLen++) {
            const n = prefixLen + 1;
            if (tokens.length < n) continue;

            const map = state.orderMaps.get(prefixLen)!;
            for (let i = 0; i <= tokens.length - n; i++) {
                const prefix = tokens.slice(i, i + prefixLen).join(NGRAM_DELIMITER);
                const nextToken = tokens[i + prefixLen];

                let node = map.get(prefix);
                if (!node) {
                    node = { nextTokens: new Map(), totalCount: 0, lastUpdatedTurn: state.turnCounter };
                    map.set(prefix, node);
                } else {
                    this.applyLazyDecayToNode(node, state.turnCounter);
                }

                node.nextTokens.set(nextToken, (node.nextTokens.get(nextToken) || 0) + weightDelta);
                node.totalCount += weightDelta;
            }
        }
    }

    /**
     * Reinforces or penalizes a single transition across all applicable n-gram orders (2..maxPrefixLength).
     */
    private adjustTransitionWeight(
        state: CharacterSessionState,
        contextWindow: string[],
        targetToken: string,
        mode: 'boost' | 'penalize',
        amount: number,
        decayMultiplier = 1.0
    ): void {
        const maxOrder = Math.min(this.maxPrefixLength, contextWindow.length);
        for (let order = maxOrder; order >= this.minPrefixLength; order--) {
            const map = state.orderMaps.get(order);
            if (!map) continue;

            const prefixKey = contextWindow.slice(-order).join(NGRAM_DELIMITER);
            let node = map.get(prefixKey);

            if (mode === 'boost') {
                if (!node) {
                    node = { nextTokens: new Map(), totalCount: 0, lastUpdatedTurn: state.turnCounter };
                    map.set(prefixKey, node);
                } else {
                    this.applyLazyDecayToNode(node, state.turnCounter);
                }
                const prev = node.nextTokens.get(targetToken) || 0;
                node.nextTokens.set(targetToken, prev + amount);
                node.totalCount += amount;
            } else if (node) {
                this.applyLazyDecayToNode(node, state.turnCounter, map, prefixKey);
                const prev = node.nextTokens.get(targetToken);
                if (prev !== undefined && prev > 0) {
                    const updated = prev * decayMultiplier - amount;
                    if (updated < this.minTokenWeight) {
                        node.nextTokens.delete(targetToken);
                        node.totalCount = Math.max(0, node.totalCount - prev);
                    } else {
                        const diff = prev - updated;
                        node.nextTokens.set(targetToken, updated);
                        node.totalCount = Math.max(0, node.totalCount - diff);
                    }
                    if (node.totalCount <= 0 || node.nextTokens.size === 0) {
                        map.delete(prefixKey);
                    }
                }
            }
        }
    }

    /**
     * ONLINE CONTRASTIVE LEARNING (First-Divergence Structured Perceptron Update):
     * Compares an internally generated Markov continuation (negative example) against
     * the LLM's actual generated continuation (positive example) from the same `prefixText`.
     * - Reinforces any initial tokens where the Markov prediction agreed with the LLM.
     * - At the exact first token where the Markov prediction diverged from the LLM,
     *   penalizes the false-positive Markov transition and boosts the LLM's chosen transition.
     */
    public applyContrastiveUpdate(
        prefixText: string,
        actualContinuation: string,
        predictedCoordinationsOrSingle: string | string[],
        characterId: string,
        interactionDataId: string
    ): void {
        if (!prefixText || !actualContinuation) return;
        const state = this.getOrCreateState(interactionDataId, characterId);
        if (!this.hasAnyNGrams(state)) return;

        const prefixTokens = this.tokenize(prefixText);
        if (prefixTokens.length < this.minPrefixLength) return;

        const actualTokens = this.tokenize(actualContinuation);
        if (actualTokens.length === 0) return;

        const predictedList = Array.isArray(predictedCoordinationsOrSingle)
            ? predictedCoordinationsOrSingle
            : [predictedCoordinationsOrSingle];

        const penalizedDivergences = new Set<string>();

        for (const predictedText of predictedList) {
            if (!predictedText) continue;
            const predTokens = this.tokenize(predictedText);
            if (predTokens.length === 0) continue;

            const window = prefixTokens.slice(-this.maxPrefixLength);
            const steps = Math.min(predTokens.length, actualTokens.length);

            for (let i = 0; i < steps; i++) {
                const predTok = predTokens[i];
                const actTok = actualTokens[i];

                if (predTok === actTok) {
                    // Markov and LLM agreed at this step: lightly reinforce the shared transition
                    const agreeKey = `${window.join(NGRAM_DELIMITER)}->${actTok}`;
                    if (!penalizedDivergences.has(agreeKey)) {
                        penalizedDivergences.add(agreeKey);
                        this.adjustTransitionWeight(
                            state,
                            window,
                            actTok,
                            'boost',
                            this.contrastiveAgreementBoost
                        );
                    }
                    window.push(actTok);
                    if (window.length > this.maxPrefixLength) window.shift();
                } else {
                    // First point of divergence: penalize Markov false positive & boost LLM positive
                    const negKey = `${window.join(NGRAM_DELIMITER)}->${predTok}`;
                    if (!penalizedDivergences.has(negKey)) {
                        penalizedDivergences.add(negKey);
                        this.adjustTransitionWeight(
                            state,
                            window,
                            predTok,
                            'penalize',
                            this.contrastiveNegativePenalty,
                            this.contrastiveNegativeDecay
                        );
                    }

                    const posKey = `${window.join(NGRAM_DELIMITER)}->${actTok}`;
                    if (!penalizedDivergences.has(posKey)) {
                        penalizedDivergences.add(posKey);
                        this.adjustTransitionWeight(
                            state,
                            window,
                            actTok,
                            'boost',
                            this.contrastivePositiveBoost
                        );
                    }

                    // Stop at first divergence so valid downstream grammar in the tail isn't corrupted
                    break;
                }
            }
        }
    }

    /**
     * DECISION MODEL REJECTION PENALTY:
     * When the Decision Model explicitly rejects all speculative candidates for `prefixText`,
     * lightly decays the initial root transition of each rejected candidate so stale branches
     * stop false-triggering.
     */
    public penalizeRejectedCandidates(
        prefixText: string,
        rejectedCandidates: string[],
        characterId: string,
        interactionDataId: string
    ): void {
        if (!prefixText || !rejectedCandidates || rejectedCandidates.length === 0) return;
        const state = this.sessionCache.get(`${interactionDataId}-${characterId}`);
        if (!state || !this.hasAnyNGrams(state)) return;

        const prefixTokens = this.tokenize(prefixText);
        if (prefixTokens.length < this.minPrefixLength) return;

        const window = prefixTokens.slice(-this.maxPrefixLength);
        const seenRootTokens = new Set<string>();

        for (const candidate of rejectedCandidates) {
            const candTokens = this.tokenize(candidate);
            if (candTokens.length === 0) continue;

            // Find the first non-whitespace token (or first token) to penalize the root branch
            const firstToken = candTokens[0];
            if (!seenRootTokens.has(firstToken)) {
                seenRootTokens.add(firstToken);
                this.adjustTransitionWeight(
                    state,
                    window,
                    firstToken,
                    'penalize',
                    0.15,
                    this.rejectionDecayFactor
                );
            }

            if (candTokens.length > 1 && /^\s+$/.test(firstToken)) {
                const secondToken = candTokens[1];
                const nextWindow = [...window, firstToken].slice(-this.maxPrefixLength);
                const secondKey = `${firstToken}->${secondToken}`;
                if (!seenRootTokens.has(secondKey)) {
                    seenRootTokens.add(secondKey);
                    this.adjustTransitionWeight(
                        state,
                        nextWindow,
                        secondToken,
                        'penalize',
                        0.15,
                        this.rejectionDecayFactor
                    );
                }
            }
        }
    }

    /**
     * Evaluates candidate next tokens across variable n-gram orders using Stupid Backoff,
     * lazy turn-based exponential decay, and Dirichlet-smoothed confidence.
     */
    private getRankedCandidatesForWindow(
        state: CharacterSessionState,
        recentTokens: string[],
        confidenceThreshold: number
    ): { candidates: CandidateToken[]; matchedPrefixKey: string } {
        const maxAvailableOrder = Math.min(this.maxPrefixLength, recentTokens.length);
        const merged = new Map<string, CandidateToken>();
        let primaryPrefixKey = '';

        for (let order = maxAvailableOrder; order >= this.minPrefixLength; order--) {
            const map = state.orderMaps.get(order);
            if (!map || map.size === 0) continue;

            const prefixTokens = recentTokens.slice(-order);
            const prefixKey = prefixTokens.join(NGRAM_DELIMITER);
            const node = map.get(prefixKey);
            if (!node) continue;

            // Lazily apply turn-based exponential decay before scoring candidates
            if (!this.applyLazyDecayToNode(node, state.turnCounter, map, prefixKey)) {
                continue;
            }

            if (!primaryPrefixKey) {
                primaryPrefixKey = `${order}:${prefixKey}`;
            }

            const orderDrop = this.maxPrefixLength - order;
            const backoffWeight = this.backoffAlpha ** orderDrop;
            // Higher-order matches need less smoothing than short 2-token matches
            const prior = this.smoothingPrior / Math.max(1, order - 1);

            for (const [token, count] of node.nextTokens.entries()) {
                if (merged.has(token)) continue;
                const rawProb = count / node.totalCount;
                const smoothedProb = count / (node.totalCount + prior);
                const effectiveProb = smoothedProb * backoffWeight;

                const meetsThreshold =
                    effectiveProb >= confidenceThreshold ||
                    (order === this.maxPrefixLength && node.totalCount >= 2 && rawProb >= confidenceThreshold);

                if (meetsThreshold) {
                    merged.set(token, {
                        token,
                        effectiveProb,
                        rawProb,
                        order,
                    });
                }
            }

            // If we found high-confidence matches at a strong multi-word order (>= 4 prefix tokens),
            // stop before polluting with short 2- or 3-token backoff matches
            if (merged.size > 0 && order >= 4) {
                break;
            }
        }

        const candidates = Array.from(merged.values()).sort((a, b) => {
            if (b.effectiveProb !== a.effectiveProb) return b.effectiveProb - a.effectiveProb;
            return b.rawProb - a.rawProb;
        });

        return { candidates, matchedPrefixKey: primaryPrefixKey };
    }

    /**
     * Generates a single rollout. When `forcedBranchIndex` is provided (> 0),
     * forces the first multi-option branch to take the `forcedBranchIndex`-th ranked token
     * so parallel rollouts explore guaranteed-distinct paths (Tree Speculative Decoding).
     */
    private rolloutSequence(
        state: CharacterSessionState,
        initialTokens: string[],
        confidenceThreshold: number,
        temperature: number,
        forcedBranchIndex = 0
    ): string | null {
        const currentWindow = initialTokens.slice(-this.maxPrefixLength);
        const appendedTokens: string[] = [];
        const visitedTransitions = new Set<string>();
        let branchForced = false;

        for (let step = 0; step < this.maxDraftTokens; step++) {
            const { candidates, matchedPrefixKey } = this.getRankedCandidatesForWindow(
                state,
                currentWindow,
                confidenceThreshold
            );

            if (candidates.length === 0) break;

            let selected: CandidateToken = candidates[0];

            // Deterministic root-branch diversification for parallel candidates
            if (!branchForced && forcedBranchIndex > 0 && candidates.length > 1) {
                const branchIdx = Math.min(forcedBranchIndex, candidates.length - 1);
                selected = candidates[branchIdx];
                branchForced = true;
            } else if (temperature > 0.05 && candidates.length > 1) {
                let totalWeight = 0;
                const weights: number[] = [];
                const invTemp = 1 / Math.max(0.1, temperature);

                for (const cand of candidates) {
                    const w = cand.effectiveProb ** invTemp;
                    weights.push(w);
                    totalWeight += w;
                }

                if (totalWeight > 0) {
                    let r = Math.random() * totalWeight;
                    for (let j = 0; j < candidates.length; j++) {
                        r -= weights[j];
                        if (r <= 0) {
                            selected = candidates[j];
                            break;
                        }
                    }
                }
            }

            // Cycle / repetition guard: prevent infinite n-gram loops within the same draft
            const transitionKey = `${matchedPrefixKey}->${selected.token}`;
            if (visitedTransitions.has(transitionKey)) {
                break;
            }
            visitedTransitions.add(transitionKey);

            appendedTokens.push(selected.token);
            currentWindow.push(selected.token);
            if (currentWindow.length > this.maxPrefixLength) {
                currentWindow.shift();
            }

            // If we have drafted a solid phrase (>= 16 tokens) and hit a natural sentence boundary,
            // stop cleanly if the next step drops below our highest n-gram order
            if (appendedTokens.length >= 16 && SENTENCE_END_REGEX.test(selected.token)) {
                const nextCheck = this.getRankedCandidatesForWindow(state, currentWindow, confidenceThreshold);
                if (nextCheck.candidates.length === 0 || nextCheck.candidates[0].order < 4) {
                    break;
                }
            }
        }

        if (appendedTokens.length > 0) {
            return appendedTokens.join('');
        }

        return null;
    }

    /**
     * PREDICT: Generates tokens speculatively until confidence drops below the threshold.
     */
    public predict(
        currentText: string,
        outputCost: number,
        cacheMissCost: number,
        temperature: number,
        characterId: string,
        interactionDataId: string
    ): string | null {
        const state = this.sessionCache.get(`${interactionDataId}-${characterId}`);
        if (!state || !this.hasAnyNGrams(state)) return null;

        const tokens = this.tokenize(currentText);
        if (tokens.length < this.minPrefixLength) return null;

        const safeOutputCost = Math.max(0.0001, outputCost);
        const confidenceThreshold = Math.min(1.0, cacheMissCost / safeOutputCost);

        return this.rolloutSequence(state, tokens, confidenceThreshold, temperature, 0);
    }

    /**
     * PARALLEL PREDICT: Generates up to `count` distinct speculative sequences in parallel.
     * Uses Tree-based Root Branching + temperature spread so each rollout explores a distinct
     * continuation branch before being evaluated by the Decision Model.
     */
    public async predictMultiple(
        currentText: string,
        outputCost: number,
        cacheMissCost: number,
        temperature: number,
        characterId: string,
        interactionDataId: string,
        count: number
    ): Promise<string[]> {
        const targetCount = Math.max(1, count);
        if (targetCount === 1) {
            const single = this.predict(
                currentText,
                outputCost,
                cacheMissCost,
                temperature,
                characterId,
                interactionDataId
            );
            return single ? [single] : [];
        }

        const state = this.sessionCache.get(`${interactionDataId}-${characterId}`);
        if (!state || !this.hasAnyNGrams(state)) return [];

        const tokens = this.tokenize(currentText);
        if (tokens.length < this.minPrefixLength) return [];

        const safeOutputCost = Math.max(0.0001, outputCost);
        const confidenceThreshold = Math.min(1.0, cacheMissCost / safeOutputCost);

        const tasks = Array.from({ length: targetCount }, (_, idx) =>
            Promise.resolve().then(() => {
                // Candidate 0 is pure greedy argmax; candidates 1..M-1 force distinct root branches
                // and apply a progressive temperature schedule for downstream diversity
                const effectiveTemp = idx === 0
                    ? 0
                    : Math.max(0.2, temperature) * (0.75 + (idx / Math.max(1, targetCount - 1)) * 0.6);

                return this.rolloutSequence(
                    state,
                    tokens,
                    confidenceThreshold,
                    effectiveTemp,
                    idx
                );
            })
        );

        const rawResults = await Promise.all(tasks);
        const uniqueCandidates: string[] = [];
        const seen = new Set<string>();

        for (const candidate of rawResults) {
            if (!candidate) continue;
            if (!seen.has(candidate)) {
                seen.add(candidate);
                uniqueCandidates.push(candidate);
            }
        }

        return uniqueCandidates;
    }

    public clearSession(interactionDataId: string) {
        for (const key of this.sessionCache.keys()) {
            if (key.startsWith(`${interactionDataId}-`)) {
                this.sessionCache.delete(key);
            }
        }
    }
}

export const speculativeMarkovEngine = new SpeculativeMarkovEngine();