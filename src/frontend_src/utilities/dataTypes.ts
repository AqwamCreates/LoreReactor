// src/frontend_src/utilities/dataTypes.ts

import type {
    entityType,
    entityImageType,
    Character,
    Context,
    Location,
    AudioTrack,
    Transport,
    Event,
    LanguageModel,
    TextToSpeechModel,
    SpeechToTextModel,
    ImageGenerationModel,
    VideoGenerationModel,
    DecisionModel,
    PromptBlock,
    TokenSampler,
    StopPattern,
    Summarizer,
    RetrievalConfiguration,
    ApplicationProgrammingInterfaceKeyContainer,
    Profile,
    LanguageModelStrategy,
    TextToSpeechModelStrategy,
    SpeechToTextModelStrategy,
    ImageGenerationModelStrategy,
    VideoGenerationModelStrategy,
    DecisionModelStrategy,
    EntityFolder,
} from '../types';

export type ViewTab = 'raw' | entityType;

export type ImagePriorityItem = 'reference' | Exclude<entityImageType, 'screenshot'>;

export const IMAGE_PRIORITY_ITEMS: readonly ImagePriorityItem[] = [
    'reference',
    'character',
    'context',
    'location',
    'transport',
    'event',
    'promptBlock',
] as const;

export const IMAGE_LABELS: Record<ImagePriorityItem, string> = {
    reference: '📷 Reference Images',
    character: '🎭 Character Images',
    context: '📜 Context Images',
    location: '📍 Location Images',
    transport: '🛞 Transport Images',
    event: '📅 Event Images',
    promptBlock: '🧱 Prompt Block Images',
};

export const IMAGE_SHORT_LABELS: Record<ImagePriorityItem, string> = {
    reference: '📷 Reference',
    character: '🎭 Character',
    context: '📜 Context',
    location: '📍 Location',
    transport: '🛞 Transport',
    event: '📅 Event',
    promptBlock: '🧱 Prompt Block',
};

export const IMAGE_PROMPT_DESCRIPTIONS: Record<ImagePriorityItem, string> = {
    reference: 'Reference images (user-uploaded visual references)',
    character: 'Character portrait/appearance details',
    context: 'Context visual descriptions',
    location: 'Location scenery/atmosphere visuals',
    transport: 'Transport vehicle/mount visual details',
    event: 'Event scene/action visual details',
    promptBlock: 'Prompt block visual content',
};

export const ENTITY_OPTIONS: { type: entityType; label: string; icon: string }[] = [
    { type: 'character', label: 'Character', icon: '🎭' },
    { type: 'context', label: 'Context', icon: '📜' },
    { type: 'location', label: 'Location', icon: '📍' },
    { type: 'audioTrack', label: 'Audio Track', icon: '🔊' },
    { type: 'transport', label: 'Transport', icon: '🛞' },
    { type: 'event', label: 'Event', icon: '📅' },
    { type: 'world', label: 'World', icon: '🌍' },
    { type: 'promptBlock', label: 'Prompt Block', icon: '🧱' },
    { type: 'summarizer', label: 'Summarizer', icon: '📝' },
    { type: 'profile', label: 'Profile', icon: '👤' },
];

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Parsed AI output. Uses real entity types from ../types directly.
 * When world is selected alongside other entity types, those types
 * appear both at top level AND inside world.characters/contexts/etc.
 */
export interface GeneratedOutput {
    characters?: Character[];
    contexts?: Context[];
    locations?: Location[];
    audioTracks?: AudioTrack[];
    transports?: Transport[];
    events?: Event[];
    world?: {
        name: string;
        description?: string;
        characters: Character[];
        contexts: Context[];
        locations: Location[];
        audioTracks: AudioTrack[];
        transports: Transport[];
        events: Event[];
        promptBlocks: PromptBlock[];
        profile?: Profile;
    };
    languageModels?: LanguageModel[];
    textToSpeechModels?: TextToSpeechModel[];
    speechToTextModels?: SpeechToTextModel[];
    imageGenerationModels?: ImageGenerationModel[];
    videoGenerationModels?: VideoGenerationModel[];
    decisionModels?: DecisionModel[];
    promptBlocks?: PromptBlock[];
    tokenSamplers?: TokenSampler[];
    stopPatterns?: StopPattern[];
    summarizers?: Summarizer[];
    retrievalConfigurations?: RetrievalConfiguration[];
    applicationProgrammingInterfaceKeyContainers?: ApplicationProgrammingInterfaceKeyContainer[];
    profile?: Profile;
    languageModelStrategies?: LanguageModelStrategy[];
    textToSpeechModelStrategies?: TextToSpeechModelStrategy[];
    speechToTextModelStrategies?: SpeechToTextModelStrategy[];
    imageGenerationModelStrategies?: ImageGenerationModelStrategy[];
    videoGenerationModelStrategies?: VideoGenerationModelStrategy[];
    decisionModelStrategies?: DecisionModelStrategy[];
    entityFolders?: EntityFolder[];
}

export interface JsonHistoryEntry {
    id: string;
    timestamp: number;
    jsonText: string;
    parsedOutput: GeneratedOutput;
    label: string;
    isEdited: boolean;
}
