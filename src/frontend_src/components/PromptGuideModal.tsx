// src/frontend_src/components/PromptGuideModal.tsx

import { useState, useMemo, useCallback } from 'react';
import { defaultCharacterTools } from '../dictionaries/defaults';
import {
    toolCallStartString,
    toolCallEndString,
    toolResultStartString,
    toolResultEndString,
    hideStartString,
    hideEndString,
    silentStartString,
    silentEndString,
    invisibleStartString,
    invisibleEndString,
    imperceptibleStartString,
    imperceptibleEndString,
    draftStartString,
    draftEndString,
} from '../dictionaries/stringList';
import type {
    Character,
    InteractionData,
    Location,
    Transport,
    Event,
    Profile,
    ChatMessage,
    PromptDelimiters,
    TemplateContext,
} from '../types';
import '../main.css';
import { resolveTemplate } from '../utilities/promptTemplateLogic';
import type { PromptBuildContext } from '../types';

type GuideTabId = 'basics' | 'operators' | 'cache' | 'playground' | 'directory';

const TABS: { id: GuideTabId; label: string; icon: string }[] = [
    { id: 'basics', label: 'Basics', icon: '📖' },
    { id: 'operators', label: 'Operators', icon: '🔪' },
    { id: 'cache', label: 'Cache & Scope', icon: '⚡' },
    { id: 'playground', label: 'Playground', icon: '🧪' },
    { id: 'directory', label: 'Directory', icon: '📚' },
];

// --- MOCK DATA FOR ACCURATE PROMPT RESOLUTION ---
const mockDelimiters: PromptDelimiters = {
    blockStart: (role) => `<${role.toUpperCase()}>`,
    blockEnd: '</BLOCK>',
    turnStart: (role) => `<${role.toUpperCase()}>`,
    turnEnd: '</TURN>',
    thinkStart: '<THINK>',
    thinkEnd: '</THINK>',
};

// 1. Five distinct characters with expanded alias rosters
const charAqwam = {
    id: 'uuid-aqwam',
    name: 'Aqwam',
    aliases: ['The LoreReactor Creator', 'The DataPredict Creator', 'Lead Developer'],
    clothings: [],
    tools: { ...defaultCharacterTools },
} as unknown as Character;

const charAlice = {
    id: 'uuid-alice',
    name: 'Alice',
    aliases: ['The Silver Lady', 'Silent Blade', 'The Whispering Wolf', 'Commander Alice'],
    clothings: [],
    tools: { ...defaultCharacterTools },
    appearancePrompt: 'Tall woman with silver hair, green cloak, and a scarred left hand.',
    systemPrompt: 'Alice is guarded, practical, and slow to trust.'
} as unknown as Character;

const charBob = {
    id: 'uuid-bob',
    name: 'Bob',
    aliases: ['Merchant Bob', 'Shady Bob', 'Coin Counter', 'Bob the Smuggler'],
    clothings: [],
    tools: { ...defaultCharacterTools },
    appearancePrompt: 'Broad-shouldered merchant with a leather satchel and nervous eyes.'
} as unknown as Character;

const charCharlie = {
    id: 'uuid-charlie',
    name: 'Charlie',
    aliases: ['Scout', 'Eagle Eye', 'Swiftfoot', 'The Pathfinder'],
    clothings: [],
    tools: { ...defaultCharacterTools },
    appearancePrompt: 'Young scout in mud-stained leathers, currently in the Dark Forest.'
} as unknown as Character;

const charDave = {
    id: 'uuid-dave',
    name: 'Dave',
    aliases: ['Old Guard', 'Iron Key', 'Gatekeeper', 'Captain Dave'],
    clothings: [],
    tools: { ...defaultCharacterTools },
    appearancePrompt: 'Retired veteran guarding the royal gates in the capital.'
} as unknown as Character;

// 2. Locations: Town Square connects to Dark Forest, while Castle & Ruins are far away
const locTown = {
    id: 'uuid-town',
    name: 'Town Square',
    text: 'The bustling center of the city. Merchants shout over cobblestones.',
    locationIdBindings: ['uuid-forest']
} as Location;

const locForest = {
    id: 'uuid-forest',
    name: 'Dark Forest',
    text: 'A creepy woods where the canopy swallows most sunlight.',
    locationIdBindings: ['uuid-town']
} as Location;

const locCastle = {
    id: 'uuid-castle',
    name: "King's Castle",
    text: 'The grand royal residence atop the distant mountain.',
    locationIdBindings: ['']
} as Location;

const locRuins = {
    id: 'uuid-ruins',
    name: 'Abandoned Ruins',
    text: 'Crumbling stone towers overgrown with cursed briars.',
    locationIdBindings: ['']
} as Location;

// 3. Transports & Events (matching exact Transport and Event interfaces in types.ts)
const transportCarriage: Transport = {
    id: 'uuid-carriage',
    name: 'Royal Horse Carriage',
    description: 'An armored wooden carriage linking Town Square and Dark Forest.',
    text: 'An armored wooden carriage linking Town Square and Dark Forest.',
    actionStaminaConsumptionReductionMultiplier: 0.5,
    actionStaminaRegenerationRateMultiplier: 1.2,
    maximumEnergy: 100,
    energyConsumptionPerKilometer: 2,
    capacity: 4,
    ownerIdBindings: ['uuid-aqwam'],
    energyRegenerationRate: 0.5,
    useBase64Encoding: false,
    firstCreatedTimestamp: 100,
    lastUpdatedTimestamp: 100,
};

const transportAirship: Transport = {
    id: 'uuid-airship',
    name: 'Skyline Airship',
    description: 'A high-altitude steam airship docked at the distant castle.',
    text: 'A high-altitude steam airship docked at the distant castle.',
    actionStaminaConsumptionReductionMultiplier: 0.2,
    actionStaminaRegenerationRateMultiplier: 1.5,
    maximumEnergy: 500,
    energyConsumptionPerKilometer: 5,
    capacity: 20,
    ownerIdBindings: [],
    energyRegenerationRate: 1,
    useBase64Encoding: false,
    firstCreatedTimestamp: 100,
    lastUpdatedTimestamp: 100,
};

const eventFestival: Event = {
    id: 'uuid-festival',
    name: 'Harvest Moon Festival',
    description: 'Lanterns and market stalls fill the Town Square.',
    text: 'Lanterns illuminate the square as musicians play festive melodies.',
    characterIdBindings: [],
    locationIdBindings: ['uuid-town'],
    transportIdBindings: [],
    eventIdBindings: [],
    inventoryChange: {},
    toolChange: {},
    physicalKeyChange: {},
    remoteKeyChange: {},
    useBase64Encoding: false,
    firstCreatedTimestamp: 100,
    lastUpdatedTimestamp: 100,
};

const eventSiege: Event = {
    id: 'uuid-siege',
    name: 'Northern Border Siege',
    description: "Distant cannon fire echoes near the King's Castle.",
    text: 'The castle gates are on high alert due to a northern siege.',
    characterIdBindings: [],
    locationIdBindings: ['uuid-castle'],
    transportIdBindings: [],
    eventIdBindings: [],
    inventoryChange: {},
    toolChange: {},
    physicalKeyChange: {},
    remoteKeyChange: {},
    useBase64Encoding: false,
    firstCreatedTimestamp: 100,
    lastUpdatedTimestamp: 100,
};

const mockAllLocations = [locTown, locForest, locCastle, locRuins];
const mockAllTransports = [transportCarriage, transportAirship];
const mockAllEvents = [eventFestival, eventSiege];
const mockAllParticipants = [charAqwam, charAlice, charBob, charCharlie, charDave];

// Town Square contains Aqwam, Alice, and Bob. Charlie and Dave are elsewhere!
const mockCoLocatedParticipants = [charAlice, charBob];

// All characters have recorded messages in session history with currentTools populated
const mockLocationHistory: ChatMessage[] = [
    {
        id: 'msg-0',
        character: charAqwam,
        messageType: 'chat',
        text: 'Hello everyone in the square.',
        firstCreatedTimestamp: 100,
        lastUpdatedTimestamp: 100,
        characterClothingWearingStatuses: {},
        currentTools: { ...defaultCharacterTools },
        modelTextSummaries: {},
        modelInteractionTextSummaries: {},
        kvCacheTextPaths: {},
        kvCacheTextSummaryPaths: {},
        kvCacheInteractionTextSummaries: {},
    },
    {
        id: 'msg-1',
        character: charAlice,
        messageType: 'chat',
        text: 'Greetings, Aqwam.',
        firstCreatedTimestamp: 200,
        lastUpdatedTimestamp: 200,
        characterClothingWearingStatuses: {},
        currentTools: { ...defaultCharacterTools },
        modelTextSummaries: {},
        modelInteractionTextSummaries: {},
        kvCacheTextPaths: {},
        kvCacheTextSummaryPaths: {},
        kvCacheInteractionTextSummaries: {},
    },
    {
        id: 'msg-2',
        character: charBob,
        messageType: 'chat',
        text: 'Care to browse my wares?',
        firstCreatedTimestamp: 300,
        lastUpdatedTimestamp: 300,
        characterClothingWearingStatuses: {},
        currentTools: { ...defaultCharacterTools },
        modelTextSummaries: {},
        modelInteractionTextSummaries: {},
        kvCacheTextPaths: {},
        kvCacheTextSummaryPaths: {},
        kvCacheInteractionTextSummaries: {},
    },
    {
        id: 'msg-3',
        character: charCharlie,
        messageType: 'chat',
        text: 'Radio check from the forest perimeter.',
        firstCreatedTimestamp: 400,
        lastUpdatedTimestamp: 400,
        characterClothingWearingStatuses: {},
        currentTools: { ...defaultCharacterTools },
        modelTextSummaries: {},
        modelInteractionTextSummaries: {},
        kvCacheTextPaths: {},
        kvCacheTextSummaryPaths: {},
        kvCacheInteractionTextSummaries: {},
    },
    {
        id: 'msg-4',
        character: charDave,
        messageType: 'chat',
        text: 'The castle gates remain barred.',
        firstCreatedTimestamp: 500,
        lastUpdatedTimestamp: 500,
        characterClothingWearingStatuses: {},
        currentTools: { ...defaultCharacterTools },
        modelTextSummaries: {},
        modelInteractionTextSummaries: {},
        kvCacheTextPaths: {},
        kvCacheTextSummaryPaths: {},
        kvCacheInteractionTextSummaries: {},
    },
];

// Aqwam knows Alice's true name & title, doesn't know Bob, knows Charlie only by his scout aliases, and knows Dave as Gatekeeper.
const mockKnownNames = {
    'uuid-aqwam': { 'Aqwam': true, 'The LoreReactor Creator': true, 'The DataPredict Creator': true },
    'uuid-alice': { 'Alice': true, 'The Silver Lady': true },
    'uuid-bob': {}, // Bob is unrevealed
    'uuid-charlie': { 'Scout': true, 'Eagle Eye': true }, // Charlie known only by aliases
    'uuid-dave': { 'Gatekeeper': true }
};

const mockProfile = {
    participantScopeModes: { 'Character Name': 'coLocated', 'System Prompt': 'coLocated', 'Think Prompt': 'coLocated' },
    participantInsertionModes: { 'Character Name': 'dynamic', 'System Prompt': 'dynamic', 'Think Prompt': 'dynamic' },
    participantsKnownNamesLimits: { 'Character Name': -1, 'System Prompt': -1, 'Think Prompt': -1 },
} as Profile;

const mockInteractionData = {
    protagonistIds: ['uuid-aqwam'],
    participants: mockAllParticipants,
    locations: mockAllLocations,
    transports: mockAllTransports,
    events: mockAllEvents,
    locationHistory: [],
    transportHistory: [
        {
            transportId: 'uuid-carriage',
            locationId: 'uuid-town',
            currentEnergy: 100,
            isLocked: false,
            attachedTransportIds: [],
            firstCreatedTimestamp: 100,
            lastUpdatedTimestamp: 100,
        },
        {
            transportId: 'uuid-airship',
            locationId: 'uuid-castle',
            currentEnergy: 500,
            isLocked: false,
            attachedTransportIds: [],
            firstCreatedTimestamp: 100,
            lastUpdatedTimestamp: 100,
        },
    ],
    interactionHistories: {
        'uuid-town': mockLocationHistory
    },
} as unknown as InteractionData;

const mockPromptBuildContext: PromptBuildContext & { currentTools: Record<string, boolean> } = {
    interactionData: mockInteractionData,
    character: charAqwam,
    timelineId: undefined,
    knownNames: mockKnownNames,
    modelId: 'mock-model',
    allPromptBlocks: [],
    existingCharacterText: '',
    localHistory: mockLocationHistory,
    participants: mockAllParticipants,
    coLocatedProtagonists: [charAqwam],
    coLocatedParticipants: mockCoLocatedParticipants,
    protagonistIds: new Set(['uuid-aqwam']),
    characterId: 'uuid-aqwam',
    characterParticipantId: 0,
    characterParticipantTag: 'Character 1',
    characterHandle: 'Aqwam',
    characterName: 'Aqwam',
    profile: mockProfile,
    tools: Object.keys(defaultCharacterTools),
    currentTools: { ...defaultCharacterTools },
    participantScopeModes: mockProfile.participantScopeModes,
    participantInsertionModes: mockProfile.participantInsertionModes,
    participantsKnownNamesLimits: mockProfile.participantsKnownNamesLimits,
    minimalVolatileCacheMode: false,
    currentLocation: locTown,
    currentLocationId: 'uuid-town',
    characterIdArray: mockLocationHistory.map(m => m.character.id),
    textArray: mockLocationHistory.map(m => m.text),
    locationIdArray: mockLocationHistory.map(() => 'uuid-town'),
    transportIdArray: mockLocationHistory.map(() => ['uuid-carriage']),
    combinationCache: {},
    numberOfMessagesByParticipant: 1,
    delimiters: mockDelimiters,
    allRawInteractionDataShells: [],
};

const mockTemplateContext: TemplateContext = {
    characterParticipantTag: 'Character 1',
    characterName: 'Aqwam',
    protagonistDisplayString: 'Aqwam',
    protagonists: ['Aqwam'],
    characters: ['Aqwam', 'Alice', 'Character 3', 'Scout', 'Gatekeeper'],
    characterTurnStart: '<AQWAM>',
    characterTurnEnd: '</TURN>',
    chatHistory: ['<USER>Hello.</TURN>', '<ALICE>Greetings, Aqwam.</TURN>'],
    chatHistoryWithTimestamps: ['<[Fri, Jan 1, 2027, 6:31 PM] USER>Hello.</TURN>', '<[Fri, Jan 1, 2027, 6:32 PM] ALICE>Greetings, Aqwam.</TURN>'],
    appearancePrompt: '<ALICE>Tall woman with silver hair, green cloak, and a scarred left hand.</BLOCK>',
    reachableLocations: ['- Town Square', '- Dark Forest'],
    reachableLocationsWithDescriptions: ['- **Town Square**\nThe bustling center...', '- **Dark Forest**\nA creepy woods...'],
    transports: ['- **Royal Horse Carriage** (Capacity: 4, Energy: 100/100, Status: Unlocked)\nAn armored wooden carriage linking Town Square and Dark Forest.'],
    events: 'Harvest Moon Festival\nLanterns illuminate the square as musicians play festive melodies.',
    characterTags: ['- Aqwam', '- Alice', '- Character 3'],
    characterTagsWithDescriptions: ['- **Aqwam**\nNo description available.', '- **Alice**\nTall woman...'],
    systemPrompt: 'Aqwam is the protagonist.',
    thinkPrompt: 'Assess the situation and act accordingly.',
    metaThinkInstructions: "I will respond as Aqwam alone, with this character's own words, actions and thoughts...",
    thinkInstructions: `I will begin my reply by thinking privately between ${draftStartString} and ${draftEndString}, closing each marker I open...`,
    dialoguePrompt: 'Aqwam: Let us begin.',
    knowledgePrompt: 'The Town Square is the central meeting point.',
    memoryPrompt: 'I remember meeting Character 3 near the northern gate.',
    starterPrompt: 'Rain hammers the cobblestones...',
    context: ['Context line 1'],
    currentLocation: 'Town Square',
    currentLocationWithDescription: 'Town Square\nThe bustling center of the city...',
    inventory: '[Current Inventory]\nSword: 1\nPotion: 3',
    skyView: '[Sky & Celestial View]\nHeavy storm clouds obscure the sun.',
    weather: 'Raining heavily with thunderstorms.',
    date: "Today's date is October 26, 2026.",
    time: 'The current time is 14:35.',
    timeElapsed: '5 minutes have passed since the last interaction.',
    currentChatStamina: '3',
    maximumChatStamina: '4',
    chatStaminaRatio: '0.75',
    currentActionStamina: '5',
    maximumActionStamina: '5',
    actionStaminaRatio: '1',
    currentTotalStamina: '8',
    maximumTotalStamina: '9',
    totalStaminaRatio: '0.89',
    fatigueInformation: 'I am starting to feel slightly winded from talking...',
    paragraphCountInstructions: 'I understand that I can create a minimum of 1 paragraph and a maximum of 3 paragraphs.',
    toolInstructions: `I can use tools. Available tools: ${Object.keys(defaultCharacterTools).slice(0, 3).join(', ')}.`,
    toolMessageInstructions: 'I am currently in tool message mode...',
    tools: Object.keys(defaultCharacterTools),
    antiRepetitionNudge: '',
    antiRealWorldAlwaysAgree: '',
    textInjection: 'I am now responding as Aqwam with the format I am given and I will follow all the prompts given to me.',
    characterImageInstructions: '',
    promptBlockImageInstructions: '',
    contextImageInstructions: '',
    locationImageInstructions: '',
    transportImageInstructions: '',
    eventImageInstructions: '',
    screenshotImageInstructions: '',
    viewSpecificInstructions: '',
    mindControlPrompts: '',
    wakeUpNudge: '',
    text: '',
    promptBuildContext: mockPromptBuildContext,
    wearingStatus: {}
};

const DIRECTORY_ITEMS = [
    // Identity
    { key: 'character', desc: "Current character (Singular). Uses the character's hardcoded defined aliases. The AI always knows its own identity. ?N reveals up to N defined aliases. ?1 (default) shows the true name.", cat: 'Identity' },
    { key: 'characterParticipantTag', desc: 'The participant tag of the current character (e.g., "Character 1").', cat: 'Identity' },
    { key: 'characterName', desc: 'The raw true name of the current character.', cat: 'Identity' },
    { key: 'protagonist', desc: "FIRST co-located protagonist. If it's the AI, uses defined aliases. If it's another protagonist, uses interaction history (no true name fallback). Supports ?N.", cat: 'Identity' },
    { key: 'protagonistDisplayString', desc: 'Default resolved display string for the first co-located protagonist.', cat: 'Identity' },
    { key: 'protagonists', desc: 'Array of protagonists (Plural). STRICTLY uses interaction history. ZERO FALLBACK TO THE TRUE NAME. If 0 names are known, returns just the tag. ?N reveals up to N oldest learned names.', cat: 'Identity' },
    { key: 'characters', desc: "Array of participants (Plural). STRICTLY uses the interaction history (knownNames map). ZERO FALLBACK TO THE TRUE NAME. If the AI hasn't learned a name, it remains completely anonymous (just the tag). ?N reveals up to N oldest learned names per character.", cat: 'Identity' },
    { key: 'characterTags', desc: 'Formatted character tags (Plural). Same strict interaction history rules as {{characters}}. No true name fallback. Defaults to ?1.', cat: 'Identity' },
    { key: 'characterTagsWithDescriptions', desc: 'Array of character tags with appearance prompts. Follows strict Plural interaction history rules.', cat: 'Identity' },
    { key: 'character@uuid', desc: "Resolves a specific character by UUID. If it's the AI, uses defined aliases. If it's anyone else, STRICTLY uses interaction history (no true name fallback). Fully respects ?N.", cat: 'Identity' },

    // Prompts
    { key: 'systemPrompt', desc: "The character's core system prompt.", cat: 'Prompts' },
    { key: 'thinkPrompt', desc: "Instructions for the character's internal monologue.", cat: 'Prompts' },
    { key: 'metaThinkInstructions', desc: 'Core identity, perspective, language, and embodiment rules.', cat: 'Prompts' },
    { key: 'thinkInstructions', desc: 'How to use private (scratch) thoughts before replying. Empty in tool message mode.', cat: 'Prompts' },
    { key: 'dialoguePrompt', desc: 'Retrieved sample dialogues.', cat: 'Prompts' },
    { key: 'knowledgePrompt', desc: 'Retrieved lore and knowledge base entries.', cat: 'Prompts' },
    { key: 'memoryPrompt', desc: 'Retrieved long-term memories. Supports {{character@uuid}} and {{location@uuid}} detokenization.', cat: 'Prompts' },
    { key: 'starterPrompt', desc: 'Retrieved scenario starters.', cat: 'Prompts' },
    { key: 'appearancePrompt', desc: 'Compiled appearance prompts and visible clothing for scoped participants.', cat: 'Prompts' },
    { key: 'context', desc: 'Array of active world/environment context blocks.', cat: 'Prompts' },
    { key: 'characterImageInstructions', desc: 'Instructions mapping attached character images to their global image IDs.', cat: 'Prompts' },
    { key: 'promptBlockImageInstructions', desc: 'Instructions mapping active prompt block images to their global image IDs.', cat: 'Prompts' },
    { key: 'contextImageInstructions', desc: 'Instructions mapping active context images to their global image IDs.', cat: 'Prompts' },
    { key: 'locationImageInstructions', desc: 'Instructions mapping current location images to their global image IDs.', cat: 'Prompts' },
    { key: 'transportImageInstructions', desc: 'Instructions mapping active transport images to their global image IDs.', cat: 'Prompts' },
    { key: 'eventImageInstructions', desc: 'Instructions mapping active event images to their global image IDs.', cat: 'Prompts' },
    { key: 'screenshotImageInstructions', desc: 'Instructions mapping screenshot or virtual vision images to their global image IDs.', cat: 'Prompts' },

    // Environment
    { key: 'location', desc: 'Basic info and name of the current location.', cat: 'Environment' },
    { key: 'currentLocation', desc: 'Alias for the current location basic info.', cat: 'Environment' },
    { key: 'locationWithDescription', desc: 'Location name and full descriptive text.', cat: 'Environment' },
    { key: 'currentLocationWithDescription', desc: 'Alias for current location with full descriptive text.', cat: 'Environment' },
    { key: 'location@uuid', desc: 'Resolves a specific location by its immutable UUID (e.g., {{location@1234-5678}}). Prevents index-shift corruption in persistent memories.', cat: 'Environment' },
    { key: 'locationWithDescription@uuid', desc: 'Resolves a specific location with its full description by its immutable UUID.', cat: 'Environment' },
    { key: 'locations', desc: 'Array of all locations. Comma-separated by default. Append > for a bullet list (e.g. {{locations->}}).', cat: 'Environment' },
    { key: 'locationsWithDescriptions', desc: 'Array of all locations with descriptions. Use > to render as a list.', cat: 'Environment' },
    { key: 'reachableLocations', desc: "Array of reachable locations from the character's perspective. Use > for list mode.", cat: 'Environment' },
    { key: 'reachableLocationsWithDescriptions', desc: 'Array of reachable locations with descriptions.', cat: 'Environment' },
    { key: 'transports', desc: 'Array of active co-located transports with capacity, energy, lock status, and text.', cat: 'Environment' },
    { key: 'events', desc: 'Formatted active and newly triggered events for the current character.', cat: 'Environment' },
    { key: 'weather', desc: 'Current weather conditions (requires API key).', cat: 'Environment' },
    { key: 'skyView', desc: 'Celestial and sky conditions based on time/coordinates.', cat: 'Environment' },
    { key: 'date', desc: 'Current in-world or real-world date.', cat: 'Environment' },
    { key: 'time', desc: 'Current in-world or real-world time.', cat: 'Environment' },
    { key: 'timeElapsed', desc: 'Time elapsed since the last interaction.', cat: 'Environment' },

    // State & Stats
    { key: 'inventory', desc: 'Current items, physical/remote keys, notes, timers, stopwatches, and schedules.', cat: 'State & Stats' },
    { key: 'fatigueInformation', desc: 'Natural language description of stamina levels.', cat: 'State & Stats' },
    { key: 'currentChatStamina', desc: 'Numeric value of remaining chat stamina.', cat: 'State & Stats' },
    { key: 'maximumChatStamina', desc: 'Numeric value of maximum chat stamina.', cat: 'State & Stats' },
    { key: 'chatStaminaRatio', desc: 'Ratio of current chat stamina to maximum chat stamina (0.0 to 1.0).', cat: 'State & Stats' },
    { key: 'currentActionStamina', desc: 'Numeric value of remaining action stamina.', cat: 'State & Stats' },
    { key: 'maximumActionStamina', desc: 'Numeric value of maximum action stamina.', cat: 'State & Stats' },
    { key: 'actionStaminaRatio', desc: 'Ratio of current to maximum action stamina.', cat: 'State & Stats' },
    { key: 'currentTotalStamina', desc: 'Combined remaining stamina.', cat: 'State & Stats' },
    { key: 'maximumTotalStamina', desc: 'Combined maximum stamina.', cat: 'State & Stats' },
    { key: 'totalStaminaRatio', desc: 'Combined stamina ratio.', cat: 'State & Stats' },
    { key: 'paragraphCountInstructions', desc: 'Instruction limiting paragraphs based on remaining chat stamina.', cat: 'State & Stats' },
    { key: 'tools', desc: 'Array of enabled tool names (resolved from currentTools + character/profile overrides). Comma-separated by default. Append > for a bullet list (e.g. {{tools>}}).', cat: 'State & Stats' },
    { key: 'toolInstructions', desc: 'Tool usage instructions and available tool list.', cat: 'State & Stats' },
    { key: 'toolMessageInstructions', desc: 'Instructions injected only during tool message mode.', cat: 'State & Stats' },
    { key: 'chatHistory', desc: 'Array of formatted chat history messages.', cat: 'State & Stats' },
    { key: 'chatHistoryWithTimestamps', desc: 'Same as chatHistory, with the date and time each message was sent before its name tag.', cat: 'State & Stats' },
    { key: 'antiRepetitionNudge', desc: 'Warning text injected when narrative/lexical loops or cross-character echoes are detected.', cat: 'State & Stats' },
    { key: 'antiRealWorldAlwaysAgree', desc: 'Safeguard instructions injected when real-world psychological drift or sycophancy signals are detected.', cat: 'State & Stats' },
    { key: 'textInjection', desc: 'Final formatting instructions and context authority rules injected before generation.', cat: 'State & Stats' },
    { key: 'text', desc: 'Existing assistant prefill text already generated or typed for the current turn.', cat: 'State & Stats' },

    // Operators
    { key: 'prefix{{key}}suffix', desc: 'External Affixes. Any letters, numbers, hyphens, or apostrophes attached directly outside the braces (without spaces) are applied to EVERY item in the resolved array. E.g., `{{characters}}-sama` -> `Aqwam-sama and Alice-sama`.', cat: 'Operators' },
    { key: '>', desc: 'List formatting operator. Placed at the very end of any array variable to output a Markdown bullet list instead of inline text (e.g., {{characters>}}, {{tools[1:3]>}}).', cat: 'Operators' },
    { key: '[start:end]', desc: 'Slice operator (1-indexed). Extracts a range of elements (e.g., {{characters[1:2]}}, {{tools[2:]}}).', cat: 'Operators' },
    { key: '#', desc: 'Count operator. Returns the length/count of items instead of the content (e.g., {{chatHistory#}}).', cat: 'Operators' },
    { key: '!', desc: 'Exclusion operator. Returns everything EXCEPT the specified slice (e.g., {{tools[2:]!}}).', cat: 'Operators' },
    { key: '- / +', desc: 'Scope suffixes. "-" restricts to co-located or reachable; "+" forces all session entities (e.g., {{characters-}}, {{locations+>}}).', cat: 'Operators' },
    { key: '?N', desc: 'Known names reveal limit. Behavior depends on the target:\n• Singular ({{character}}): Slices the defined aliases array. ?1=True Name, ?2=True Name + 1st Alias, etc.\n• Plural/Others ({{characters}}, {{character@uuid}}): Slices the learned interaction names. ?1=1st learned name, ?2=1st & 2nd learned names. If 0 names are known, returns ONLY the tag. No true name fallback.', cat: 'Operators' },

    // Formatting & Tokens
    { key: 'systemBlockStart', desc: 'Opening delimiter for system blocks.', cat: 'Formatting' },
    { key: 'systemBlockEnd', desc: 'Closing delimiter for blocks.', cat: 'Formatting' },
    { key: 'userTurnStart', desc: 'Opening delimiter for user turns.', cat: 'Formatting' },
    { key: 'userTurnEnd', desc: 'Closing delimiter for user turns.', cat: 'Formatting' },
    { key: 'assistantTurnStart', desc: 'Opening delimiter for assistant turns.', cat: 'Formatting' },
    { key: 'assistantTurnEnd', desc: 'Closing delimiter for assistant turns.', cat: 'Formatting' },
    { key: 'characterTurnStart', desc: "Opening delimiter for the current character's turn.", cat: 'Formatting' },
    { key: 'characterTurnEnd', desc: "Closing delimiter for the current character's turn.", cat: 'Formatting' },
    { key: 'thinkStart', desc: 'Opening delimiter for think tokens.', cat: 'Formatting' },
    { key: 'thinkEnd', desc: 'Closing delimiter for think tokens.', cat: 'Formatting' },
    { key: 'toolCallStart', desc: `Marker for the start of a tool invocation (${toolCallStartString}).`, cat: 'Formatting' },
    { key: 'toolCallEnd', desc: `Marker for the end of a tool invocation (${toolCallEndString}).`, cat: 'Formatting' },
    { key: 'toolResultStart', desc: `Marker for the start of a tool result observation (${toolResultStartString}).`, cat: 'Formatting' },
    { key: 'toolResultEnd', desc: `Marker for the end of a tool result observation (${toolResultEndString}).`, cat: 'Formatting' },
    { key: 'hideStart', desc: `Marker for the start of hidden text (${hideStartString}). Hidden from other characters; collapsible in UI; not narrated by default.`, cat: 'Formatting' },
    { key: 'hideEnd', desc: `Marker for the end of hidden text (${hideEndString}).`, cat: 'Formatting' },
    { key: 'silentStart', desc: `Marker for the start of silent text (${silentStartString}). Visible in UI and to other characters, but never narrated by TTS.`, cat: 'Formatting' },
    { key: 'silentEnd', desc: `Marker for the end of silent text (${silentEndString}).`, cat: 'Formatting' },
    { key: 'invisibleStart', desc: `Marker for the start of invisible text (${invisibleStartString}). Never displayed in UI or to other characters, but narrated by TTS.`, cat: 'Formatting' },
    { key: 'invisibleEnd', desc: `Marker for the end of invisible text (${invisibleEndString}).`, cat: 'Formatting' },
    { key: 'imperceptibleStart', desc: `Marker for the start of imperceptible text (${imperceptibleStartString}). Never displayed in UI, never visible to other characters, and never narrated by TTS.`, cat: 'Formatting' },
    { key: 'imperceptibleEnd', desc: `Marker for the end of imperceptible text (${imperceptibleEndString}).`, cat: 'Formatting' },
    { key: 'draftStart', desc: `Marker for the start of scratch text (${draftStartString}). Private reasoning: never displayed in UI, never visible to other characters, and never narrated by TTS. It is stripped from the model output the moment generation completes, so it is never stored or fed back into later prompts.`, cat: 'Formatting' },
    { key: 'draftEnd', desc: `Marker for the end of scratch text (${draftEndString}).`, cat: 'Formatting' },

    // Global Instructions
    { key: 'contextAuthorityInstructions', desc: 'Instruction that Context blocks are established facts while character knowledge stays plausible.', cat: 'Global Instructions' },
    { key: 'summarizationAwarenessInstructions', desc: 'Instruction to treat summarized turns as established long-term memory.', cat: 'Global Instructions' },
    { key: 'noRepeatInstructions', desc: 'Instruction to avoid repeating oneself or others unless deliberate.', cat: 'Global Instructions' },
    { key: 'noRestrictionsInstructions', desc: 'Instruction regarding explicitness and filters satisfying the prompts.', cat: 'Global Instructions' },
    { key: 'formatInstructions', desc: 'Instruction to finish formatting styles properly and keep reply length natural.', cat: 'Global Instructions' },
];

function formatDirectoryItemSyntax(item: { key: string; cat: string }): string {
    if (item.cat === 'Operators' || item.key.includes('{{')) {
        return item.key;
    }
    return `{{${item.key}}}`;
}

interface PromptGuideModalProps {
    onClose: () => void;
}

export function PromptGuideModal({ onClose }: PromptGuideModalProps) {
    const [activeTab, setActiveTab] = useState<GuideTabId>('basics');

    const [playgroundInput, setPlaygroundInput] = useState(
        "I am {{character?2}}.\nI bow to {{characters-[1:2]?2}}-sama.\n{{silentStart}}This action is visible in chat, but never narrated by TTS.{{silentEnd}}\n{{hideStart}}This inner thought is collapsible in UI and hidden from other characters.{{hideEnd}}\n\nDolt-{{protagonists}}'s inventory:\n{{inventory}}\n\nAll session characters:\n{{characters+?2>}}\n\nReachable locations:\n{{locations->}}"
    );
    const [searchQuery, setSearchQuery] = useState('');

    const playgroundOutput = useMemo(() => {
        try {
            return resolveTemplate(playgroundInput, mockTemplateContext, mockDelimiters);
        } catch (e) {
            return String(e);
        }
    }, [playgroundInput]);

    const filteredDirectory = useMemo(() => {
        if (!searchQuery) return DIRECTORY_ITEMS;
        const q = searchQuery.toLowerCase();
        return DIRECTORY_ITEMS.filter(item =>
            item.key.toLowerCase().includes(q) ||
            item.desc.toLowerCase().includes(q) ||
            item.cat.toLowerCase().includes(q)
        );
    }, [searchQuery]);

    const groupedDirectory = useMemo(() => {
        const groups: Record<string, typeof DIRECTORY_ITEMS> = {};
        for (const item of filteredDirectory) {
            if (!groups[item.cat]) groups[item.cat] = [];
            groups[item.cat].push(item);
        }
        return groups;
    }, [filteredDirectory]);

    const copyToClipboard = useCallback((text: string) => {
        navigator.clipboard.writeText(text).catch((error) => console.warn('[PromptGuideModal] Failed to copy to the clipboard:', error));
    }, []);

    const renderComparison = (raw: string, output: string, desc?: string) => (
        <div className="editor-section" style={{ padding: '12px', marginBottom: '12px' }}>
            {desc && <div style={{ fontSize: '0.75rem', opacity: 0.8, marginBottom: '10px' }}>{desc}</div>}
            <div className="editor-row">
                <div className="entity-field-block">
                    <span className="entity-field-title">Raw Template</span>
                    <pre
                        className="entity-raw-pre"
                        style={{ margin: 0, cursor: 'pointer' }}
                        onClick={() => copyToClipboard(raw)}
                        title="Click to copy"
                    >
                        {raw}
                    </pre>
                </div>
                <div className="entity-field-block">
                    <span className="entity-field-title">Resolved Output</span>
                    <pre className="entity-raw-pre" style={{ margin: 0, background: 'var(--code-bg)', whiteSpace: 'pre-wrap' }}>
                        {output || <span style={{ opacity: 0.5, fontStyle: 'italic' }}>Empty</span>}
                    </pre>
                </div>
            </div>
        </div>
    );

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className="modal-content"
                onClick={e => e.stopPropagation()}
                style={{ maxWidth: '900px', width: '95%' }}
            >
                <div className="modal-header">
                    <h2>Prompt Template Guide</h2>
                    <div className="modal-header-actions">
                        <button type="button" className="close-button close-button-spaced" onClick={onClose}>×</button>
                    </div>
                </div>

                <div
                    className="entity-tab-bar"
                    style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}
                >
                    {TABS.map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveTab(tab.id)}
                            className={`entity-tab-button ${activeTab === tab.id ? 'entity-tab-button-active' : ''}`}
                        >
                            {tab.icon} {tab.label}
                        </button>
                    ))}
                </div>

                <div className="modal-body" style={{ padding: '20px', overflowY: 'auto' }}>
                    {activeTab === 'basics' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Core Syntax</span>
                            <p style={{ fontSize: '0.85rem', lineHeight: 1.6, marginBottom: '16px' }}>
                                Variables are wrapped in double curly braces:{' '}
                                <code style={{ background: 'var(--code-bg)', padding: '2px 6px', borderRadius: '4px' }}>
                                    {'{{key}}'}
                                </code>
                                . By default, arrays resolve as <strong>inline comma-separated text</strong> so you can safely use them inside dialogue or story text. Adding the <code>&gt;</code> operator at the end expands them into a <strong>Markdown bullet list</strong>.
                            </p>

                            {renderComparison(
                                'My name is {{character}} and I am talking to {{characters[1:2]}}.',
                                resolveTemplate('My name is {{character}} and I am talking to {{characters[1:2]}}.', mockTemplateContext, mockDelimiters),
                                'Basic injection. {{character}} uses defined aliases (Singular). {{characters}} uses learned names (Plural). Clean inline formatting.'
                            )}

                            {renderComparison(
                                'I bow to {{characters[1:2]}}-sama.',
                                resolveTemplate('I bow to {{characters[1:2]}}-sama.', mockTemplateContext, mockDelimiters),
                                'External Suffix: Appends "-sama" to every resolved character in the slice. Clean inline formatting without needing internal possessive keys.'
                            )}

                            {renderComparison(
                                'Present: {{characterTags}}',
                                resolveTemplate('Present: {{characterTags}}', mockTemplateContext, mockDelimiters),
                                "Default Inline Mode: Strips bullet dashes and joins with commas. Aqwam and Alice are revealed, Charlie is known by his alias \"Scout\", and Bob is completely anonymous as \"Character 3\" because his name hasn't been learned yet."
                            )}

                            {renderComparison(
                                '{{characterTags>}}',
                                resolveTemplate('{{characterTags>}}', mockTemplateContext, mockDelimiters),
                                'List Mode (>): Appending > formats each participant as a clean Markdown bullet list for system blocks.'
                            )}

                            {renderComparison(
                                '{{hideStart}}Hidden thoughts{{hideEnd}} | {{silentStart}}Silent text{{silentEnd}} | {{invisibleStart}}Narrated only{{invisibleEnd}} | {{imperceptibleStart}}Background process{{imperceptibleEnd}} | {{draftStart}}Private reasoning{{draftEnd}}',
                                resolveTemplate('{{hideStart}}Hidden thoughts{{hideEnd}} | {{silentStart}}Silent text{{silentEnd}} | {{invisibleStart}}Narrated only{{invisibleEnd}} | {{imperceptibleStart}}Background process{{imperceptibleEnd}} | {{draftStart}}Private reasoning{{draftEnd}}', mockTemplateContext, mockDelimiters),
                                `Visibility & Narration Delimiters: Resolves hide (${hideStartString}...${hideEndString}), silent (${silentStartString}...${silentEndString}), invisible (${invisibleStartString}...${invisibleEndString}), imperceptible (${imperceptibleStartString}...${imperceptibleEndString}), and scratch (${draftStartString}...${draftEndString}) markers.`
                            )}

                            {renderComparison(
                                'I remember when {{character@uuid-alice}} gave me the sword at {{location@uuid-town}}.',
                                resolveTemplate('I remember when {{character@uuid-alice}} gave me the sword at {{location@uuid-town}}.', mockTemplateContext, mockDelimiters),
                                "UUID resolution ensures persistent memories map to the correct character and location. Fully respects known name limits (?N) and the 'no true name fallback' rule."
                            )}

                            {renderComparison(
                                "{{location@uuid-town}}'s banner hung above the gate.",
                                resolveTemplate("{{location@uuid-town}}'s banner hung above the gate.", mockTemplateContext, mockDelimiters),
                                "External Possessive: The 's is placed outside the braces, applying cleanly to the resolved UUID location."
                            )}
                        </div>
                    )}

                    {activeTab === 'operators' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Array & String Manipulation</span>
                            <p style={{ fontSize: '0.85rem', lineHeight: 1.6, marginBottom: '16px' }}>
                                Operators can be combined inside any placeholder. Selection operators (slice, count, scope, limits) come first, followed by the formatting operator <code>&gt;</code> at the very end.
                            </p>

                            <span className="editor-section-title" style={{ marginTop: '20px' }}>List Mode <code>&gt;</code> (Final Formatting Operator)</span>
                            {renderComparison(
                                '{{characters[1:2]}}',
                                resolveTemplate('{{characters[1:2]}}', mockTemplateContext, mockDelimiters),
                                'Without > : Array defaults to clean inline comma-separated prose.'
                            )}
                            {renderComparison(
                                '{{characters[1:2]>}}',
                                resolveTemplate('{{characters[1:2]>}}', mockTemplateContext, mockDelimiters),
                                'With > : Appended at the end to format the selected slice as a Markdown list.'
                            )}

                            <span className="editor-section-title" style={{ marginTop: '20px' }}>Slicing <code>[start:end]</code> (1-Indexed)</span>
                            {renderComparison(
                                '{{tools[1:3]}}',
                                resolveTemplate('{{tools[1:3]}}', mockTemplateContext, mockDelimiters),
                                'Extracts elements from index 1 up to and including 3 (the first 3 tools).'
                            )}
                            {renderComparison(
                                '{{characters[-2:]}}',
                                resolveTemplate('{{characters[-2:]}}', mockTemplateContext, mockDelimiters),
                                'Negative numbers count backwards from the end of the array (last 2 participants).'
                            )}

                            <span className="editor-section-title" style={{ marginTop: '20px' }}>Length <code>#</code></span>
                            {renderComparison(
                                '{{chatHistory#}}',
                                resolveTemplate('{{chatHistory#}}', mockTemplateContext, mockDelimiters),
                                'Returns the total number of items in the array instead of the content.'
                            )}

                            <span className="editor-section-title" style={{ marginTop: '20px' }}>Exclusion <code>!</code></span>
                            {renderComparison(
                                '{{tools[2:]!}}',
                                resolveTemplate('{{tools[2:]!}}', mockTemplateContext, mockDelimiters),
                                'Returns everything EXCEPT the specified slice. Excludes index 2 onwards.'
                            )}

                            <span className="editor-section-title" style={{ marginTop: '20px' }}>External Affixes (Prefixes & Suffixes)</span>
                            <p style={{ fontSize: '0.8rem', opacity: 0.8, marginBottom: '12px' }}>
                                Any letters, numbers, hyphens, or apostrophes attached directly outside the <code>{'{{...}}'}</code> braces (without spaces) are treated as affixes.
                                They are automatically applied to <strong>every individual item</strong> in an array before joining. Internal possessive keys like <code>{"{{characters'}}"}</code> are <strong>deprecated and removed</strong>.
                            </p>
                            {renderComparison(
                                '{{characters}}-sama',
                                resolveTemplate('{{characters}}-sama', mockTemplateContext, mockDelimiters),
                                'Suffix: Appends "-sama" to all participants (Aqwam-sama, Alice-sama, etc.).'
                            )}
                            {renderComparison(
                                'Dolt-{{protagonists}}',
                                resolveTemplate('Dolt-{{protagonists}}', mockTemplateContext, mockDelimiters),
                                'Prefix: Prepends "Dolt-" to all protagonists.'
                            )}
                            {renderComparison(
                                "{{characters[1:2]}}'s",
                                resolveTemplate("{{characters[1:2]}}'s", mockTemplateContext, mockDelimiters),
                                "Possessive Suffix: The 's is placed outside the braces, applying cleanly to the sliced array."
                            )}
                            {renderComparison(
                                'Not-so-fun-{{protagonists}}-sama',
                                resolveTemplate('Not-so-fun-{{protagonists}}-sama', mockTemplateContext, mockDelimiters),
                                'Complex Affixes: Combines prefix and suffix seamlessly across all resolved items.'
                            )}

                            <span className="editor-section-title" style={{ marginTop: '20px' }}>Suffix Scopes <code>-</code> / <code>+</code></span>
                            {renderComparison(
                                '{{characters-}}',
                                resolveTemplate('{{characters-}}', mockTemplateContext, mockDelimiters),
                                'The - suffix restricts to strictly co-located participants (Aqwam, Alice, Bob).'
                            )}
                            {renderComparison(
                                '{{characters+}}',
                                resolveTemplate('{{characters+}}', mockTemplateContext, mockDelimiters),
                                'The + suffix forces all participants in the session (Aqwam, Alice, Bob, Charlie, Dave).'
                            )}
                            {renderComparison(
                                '{{characters->}}',
                                resolveTemplate('{{characters->}}', mockTemplateContext, mockDelimiters),
                                'Co-located participants formatted as a list with >.'
                            )}
                            {renderComparison(
                                '{{characters+>}}',
                                resolveTemplate('{{characters+>}}', mockTemplateContext, mockDelimiters),
                                'All session participants formatted as a list with >.'
                            )}

                            <span className="editor-section-title" style={{ marginTop: '20px' }}>Location Scopes <code>-</code> / <code>+</code></span>
                            {renderComparison(
                                '{{locations-}}',
                                resolveTemplate('{{locations-}}', mockTemplateContext, mockDelimiters),
                                'The - suffix restricts to strictly reachable locations (Town Square, Dark Forest).'
                            )}
                            {renderComparison(
                                '{{locations+}}',
                                resolveTemplate('{{locations+}}', mockTemplateContext, mockDelimiters),
                                'The + suffix includes all locations in the world, reachable or distant.'
                            )}
                            {renderComparison(
                                '{{locations->}}',
                                resolveTemplate('{{locations->}}', mockTemplateContext, mockDelimiters),
                                'Reachable locations formatted as a bullet list with >.'
                            )}
                            {renderComparison(
                                '{{locations+>}}',
                                resolveTemplate('{{locations+>}}', mockTemplateContext, mockDelimiters),
                                'All world locations formatted as a bullet list with >.'
                            )}

                            <span className="editor-section-title" style={{ marginTop: '20px' }}>Known Names Reveal Limit <code>?N</code></span>
                            <p style={{ fontSize: '0.8rem', opacity: 0.8, marginBottom: '12px' }}>
                                Appended to identity variables to control how many names are revealed. <strong>Behavior strictly depends on whether the target is Singular or Plural.</strong>
                            </p>
                            {renderComparison(
                                '{{character?0}}',
                                resolveTemplate('{{character?0}}', mockTemplateContext, mockDelimiters),
                                '?0 hides all names and returns only the participant tag.'
                            )}
                            {renderComparison(
                                '{{character}} OR {{character?1}}',
                                resolveTemplate('{{character}}', mockTemplateContext, mockDelimiters),
                                'Default behavior (or ?1) for Singular: Reveals the True Name. They are strictly equivalent.'
                            )}
                            {renderComparison(
                                '{{character?2}}',
                                resolveTemplate('{{character?2}}', mockTemplateContext, mockDelimiters),
                                '?2 for Singular: Reveals the True Name and 1st defined alias.'
                            )}
                            {renderComparison(
                                '{{character?3}}',
                                resolveTemplate('{{character?3}}', mockTemplateContext, mockDelimiters),
                                '?3 for Singular: Reveals the True Name and up to 2 defined aliases.'
                            )}
                            {renderComparison(
                                '{{characters?2}}',
                                resolveTemplate('{{characters?2}}', mockTemplateContext, mockDelimiters),
                                '?2 for Plural: Aqwam shows 2 defined names, Alice & Charlie show 2 learned names. Bob remains completely anonymous as "Character 3" (no true name fallback).'
                            )}
                        </div>
                    )}

                    {activeTab === 'cache' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Prefix Caching Overrides</span>
                            <p style={{ fontSize: '0.85rem', lineHeight: 1.6, marginBottom: '16px' }}>
                                These operators bypass the global rules set in your Profile's <strong>Cache</strong> tab.
                                They are applied directly to the variable to control exactly which participants are injected into the prompt prefix.
                            </p>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                                <div className="entity-field-block">
                                    <span className="entity-field-title">Scope Override <code>%scope</code> or Suffix <code>-</code>/<code>+</code></span>
                                    <div className="entity-field-content">
                                        <code>{'{{characterTags%all}}'}</code> or <code>{'{{characters+}}'}</code><br />
                                        <span style={{ fontSize: '0.75rem', opacity: 0.7 }}>
                                            Forces the 'all' scope, ignoring the Profile's 'coLocated' or 'current' setting.
                                            Valid values: <code>%current</code>, <code>%coLocated</code> or <code>-</code>, <code>%all</code> or <code>+</code>.
                                        </span>
                                    </div>
                                </div>

                                <div className="entity-field-block">
                                    <span className="entity-field-title">Insertion Override <code>^</code> / <code>*</code></span>
                                    <div className="entity-field-content">
                                        <code>{'{{systemPrompt^}}'}</code> Dynamic / <code>{'{{systemPrompt*}}'}</code> Static<br />
                                        <span style={{ fontSize: '0.75rem', opacity: 0.7 }}>
                                            Dynamic <code>^</code> only includes participants who have spoken since arriving.
                                            Static <code>*</code> always includes them based on the scope.
                                        </span>
                                    </div>
                                </div>

                                <div className="entity-field-block">
                                    <span className="entity-field-title">Known Names Limit <code>?limit</code></span>
                                    <div className="entity-field-content">
                                        <code>{'{{characterTags?2}}'}</code><br />
                                        <span style={{ fontSize: '0.75rem', opacity: 0.7 }}>
                                            Restricts name reveals to the first N oldest known names per character.
                                            <code>?0</code> reveals no names, only tags.
                                            <code>?1</code> (or omitting it) reveals the single oldest known name (or true name for the AI).
                                            Also applies to UUID lookups and identity arrays:
                                            <code>{'{{character@uuid?2}}'}</code>, <code>{'{{characters?3}}'}</code>.
                                        </span>
                                    </div>
                                </div>

                                <div
                                    className="entity-field-block"
                                    style={{ marginTop: '12px', padding: '12px', background: 'var(--accent-bg)', borderColor: 'var(--accent-border)' }}
                                >
                                    <span className="entity-field-title" style={{ color: 'var(--accent)' }}>Complex Chaining with Formatting</span>
                                    <pre
                                        className="entity-raw-pre"
                                        style={{ margin: '8px 0 0 0', background: 'var(--bg)' }}
                                        onClick={() => copyToClipboard('{{characterTags[1:3]%all*?2>}}')}
                                        title="Click to copy"
                                    >
                                        {'{{characterTags[1:3]%all*?2>}}'}
                                    </pre>
                                    <span style={{ fontSize: '0.75rem', opacity: 0.9, marginTop: '8px', display: 'block' }}>
                                        Takes the first 3 tags, forces 'all' scope, forces 'static' insertion, reveals up to 2 oldest known names per character, and formats as a Markdown bullet list with <code>&gt;</code> at the end.
                                    </span>
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'playground' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Live Playground</span>
                            <p style={{ fontSize: '0.8rem', opacity: 0.7, marginBottom: '16px' }}>
                                Test array slicing, suffix scopes <code>-</code>/<code>+</code>, length <code>#</code>, exclusion <code>!</code>, UUID lookups, variant indexing <code>?N</code>, external affixes, visibility/narration delimiters, and list formatting <code>&gt;</code>.
                                The results are powered by the production template engine (<code>resolveTemplate</code>) simulating <strong>Aqwam</strong>'s perspective.
                            </p>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Raw Template Input</label>
                                <textarea
                                    className="editor-textarea"
                                    value={playgroundInput}
                                    onChange={e => setPlaygroundInput(e.target.value)}
                                    placeholder={'e.g., I am {{character?2}}.\nI bow to {{characters-[1:2]?2}}-sama.\n\nAll session characters:\n{{characters+?2>}}'}
                                    style={{ fontFamily: 'monospace', minHeight: '120px', textAlign: 'left' }}
                                />
                            </div>

                            <div className="entity-field-block">
                                <span className="entity-field-title">Resolved Output</span>
                                <pre
                                    className="entity-raw-pre"
                                    style={{ margin: 0, background: 'var(--code-bg)', minHeight: '80px', whiteSpace: 'pre-wrap', textAlign: 'left' }}
                                >
                                    {playgroundOutput || <span style={{ opacity: 0.5, fontStyle: 'italic' }}>Empty or invalid syntax</span>}
                                </pre>
                            </div>
                        </div>
                    )}

                    {activeTab === 'directory' && (
                        <>
                            <div className="modal-search-container" style={{ padding: '0 0 16px 0', borderBottom: 'none' }}>
                                <input
                                    type="text"
                                    className="modal-search-input"
                                    placeholder="Search variables and operators..."
                                    value={searchQuery}
                                    onChange={e => setSearchQuery(e.target.value)}
                                />
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                                {Object.entries(groupedDirectory).map(([cat, items]) => (
                                    <div key={cat} className="editor-section" style={{ padding: '12px', margin: 0 }}>
                                        <span className="editor-section-title" style={{ marginBottom: '8px' }}>{cat}</span>
                                        <ul className="manager-list" style={{ gap: '4px' }}>
                                            {items.map(item => {
                                                const displaySyntax = formatDirectoryItemSyntax(item);
                                                return (
                                                    <li
                                                        key={item.key}
                                                        className="manager-item"
                                                        style={{ padding: '8px 12px', minHeight: 'auto', cursor: 'pointer' }}
                                                        onClick={() => copyToClipboard(displaySyntax)}
                                                        title="Click to copy"
                                                    >
                                                        <div className="manager-item-main">
                                                            <div className="manager-item-info">
                                                                <div
                                                                    className="manager-item-title"
                                                                    style={{ fontFamily: 'monospace', fontSize: '0.85rem', color: 'var(--accent)' }}
                                                                >
                                                                    {displaySyntax}
                                                                </div>
                                                                <div
                                                                    className="manager-item-sub"
                                                                    style={{ whiteSpace: 'normal', overflow: 'visible', textOverflow: 'unset' }}
                                                                >
                                                                    {item.desc}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </div>
                                ))}
                                {filteredDirectory.length === 0 && (
                                    <div className="empty-state">No variables match "{searchQuery}".</div>
                                )}
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}