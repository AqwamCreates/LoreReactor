// src/frontend_src/utilities/tradeLogic.ts

import type { HistoryMessage, InteractionData, TradeOffer } from '../types';
import {
    findLatestMessageFromInteractionData,
    getCharacterTimelineInstances,
    getCharacterTimelineKey,
} from './timelineLogic';

export interface HeldTradeOffer {
    offer: TradeOffer;
    /** The offerer's latest message, where the offer and the offerer's items are kept. */
    holder: HistoryMessage;
}

/** The offers other characters have made to this one. */
export function getIncomingTradeOffers(
    interactionData: InteractionData,
    characterId: string,
    timelineId?: number,
): HeldTradeOffer[] {
    const myKey = getCharacterTimelineKey(characterId, timelineId);
    return getCharacterTimelineInstances(interactionData).flatMap(instance => {
        const offererKey = getCharacterTimelineKey(instance.character.id, instance.timelineId);
        if (offererKey === myKey) return [];
        const holder = findLatestMessageFromInteractionData(interactionData, instance.character, undefined, instance.timelineId)?.message;
        if (!holder) return [];
        // A traveller carries copies of the original's offers, so check who really made each one.
        return (holder.activeToolActions?.tradeOffers ?? [])
            .filter(offer => offer.fromCharacterId === offererKey && offer.toCharacterId === myKey)
            .map(offer => ({ offer, holder }));
    });
}
