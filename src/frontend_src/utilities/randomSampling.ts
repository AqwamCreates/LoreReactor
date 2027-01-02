// src/frontend_src/utilities/randomSampling.ts

export function weightedSample<T>(
    pool: { item: T; weight: number }[],
): T | null {
    if (pool.length === 0) return null;

    const cleanWeights = pool.map(e =>
        Number.isNaN(e.weight) || e.weight <= 0 ? 0 : e.weight,
    );
    const infiniteIndices: number[] = [];
    for (let i = 0; i < cleanWeights.length; i++) {
        if (cleanWeights[i] === Number.POSITIVE_INFINITY) {
            infiniteIndices.push(i);
        }
    }
    if (infiniteIndices.length > 0) {
        return pool[
            infiniteIndices[Math.floor(Math.random() * infiniteIndices.length)]
        ].item;
    }

    let weights = cleanWeights;
    let totalWeight = weights.reduce((sum, w) => sum + w, 0);
    if (!Number.isFinite(totalWeight)) {
        const maxW = Math.max(...weights);
        weights = weights.map(w => w / maxW);
        totalWeight = weights.reduce((sum, w) => sum + w, 0);
    }

    if (totalWeight <= 0) return null;

    let roll = Math.random() * totalWeight;
    for (let i = 0; i < pool.length; i++) {
        if (weights[i] <= 0) continue;
        roll -= weights[i];
        if (roll <= 0) return pool[i].item;
    }
    for (let i = pool.length - 1; i >= 0; i--) {
        if (weights[i] > 0) return pool[i].item;
    }
    return null;
}
