// src/frontend_src/services/SpeculativeMarkovEngine.ts

interface NGramNode {
    nextTokens: Map<string, number>;
    totalCount: number;
}

interface CharacterSessionState {
    /** Maps prefix length (2..maxPrefixLength) -> Map<prefixKey, NGramNode> */
    orderMaps: Map<number, Map<string, NGramNode>>;
    lastProcessedTimestamp: number;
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
    // from masquerading as 1.0 confidence
    private readonly smoothingPrior = 0.75;

    private sessionCache = new Map<string, CharacterSessionState>();

    private getOrCreateState(interactionDataId: string, characterId: string): CharacterSessionState {
        const key = `${interactionDataId}-${characterId}`;
        let state = this.sessionCache.get(key);
        if (!state) {
            const orderMaps = new Map<number, Map<string, NGramNode>>();
            for (let k = this.minPrefixLength; k <= this.maxPrefixLength; k++) {
                orderMaps.set(k, new Map());
            }
            state = { orderMaps, lastProcessedTimestamp: 0 };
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

            for (const msg of msgs) {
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
                this.addMessageToState(state, msg.textContent);
                state.lastProcessedTimestamp = Math.max(state.lastProcessedTimestamp, msg.lastUpdatedTimestamp);
            }
        }
    }

    private addMessageToState(state: CharacterSessionState, textContent: string) {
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
                    node = { nextTokens: new Map(), totalCount: 0 };
                    map.set(prefix, node);
                }
                node.nextTokens.set(nextToken, (node.nextTokens.get(nextToken) || 0) + 1);
                node.totalCount++;
            }
        }
    }

    /**
     * Evaluates candidate next tokens across variable n-gram orders using Stupid Backoff
     * and Dirichlet-smoothed confidence so single-occurrence short prefixes don't over-fire.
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
            if (!node || node.totalCount === 0) continue;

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