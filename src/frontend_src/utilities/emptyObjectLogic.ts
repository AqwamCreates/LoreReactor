// src/frontend_src/utilities/emptyObjectLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type { InteractionData } from "../types";

export function createEmptyInteractionData(): InteractionData {
    return {
        id: uuidv4(),
        name: 'Untitled Session',
        protagonistIds: [],
        participants: [],
        contexts: [],
        locations: [],
        audioTracks: [],
        transports: [],
        events: [],
        interactionHistories: {},
        transportHistories: {},
        locationHistories:{},
        fileHistories: {},
        scenes: {},
        firstCreatedTimestamp: Date.now(),
        lastUpdatedTimestamp: Date.now(),
        parentInteractionDataId: null,
        parentMessageId: null,
    };
}