// src/frontend_src/utilities/emptyObjectLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type { InteractionData, Character } from "../types";

export function createEmptyInteractionData(character?: Character): InteractionData {
    const now = Date.now();

    const protagonistIds = []
    const participants = []

    if (character) {
        protagonistIds.push(character.id)
        participants.push(character)
    }

    return {
        id: uuidv4(),
        name: "Untitled Session",
        protagonistIds,
        participants,
        contexts: [],
        locations: [],
        audioTracks: [],
        transports: [],
        events: [],
        interactionHistories: {},
        locationHistories: {},
        transportHistories: {},
        fileHistories: {},
        scenes: {},
        numberOfMessages: 0,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
        parentInteractionDataId: null,
        parentMessageId: null,
        profile: undefined,
    };
}