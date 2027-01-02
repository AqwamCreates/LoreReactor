// src/frontend_src/dictionaries/demoData.ts

import type {
  Character,
  Context,
  Location,
  AudioTrack,
  Transport,
  Event,
  World,
  PromptBlock,
  InteractionData,
  TokenSampler,
  StopPattern,
  RetrievalConfiguration,
  Profile,
  Summarizer,
  ApplicationProgrammingInterfaceKeyContainer,
} from '../types';
import {
  defaultCharacter,
  defaultCharacterTools,
  defaultInputStrategy,
  defaultNarrateTexts,
  defaultProfileTools,
  defaultEntityImageTypes,
  defaultMemorySearchSpace,
} from '../dictionaries/defaults';
import { entityIcons, entitySupersetIcons } from '../dictionaries/icons';

export interface DemoDataBundle {
  characters: Character[];
  contexts: Context[];
  locations: Location[];
  audioTracks: AudioTrack[];
  transports: Transport[];
  events: Event[];
  worlds: World[];
  promptBlocks: PromptBlock[];
  interactionData: InteractionData[];
  tokenSamplers: TokenSampler[];
  stopPatterns: StopPattern[];
  retrievalConfigurations: RetrievalConfiguration[];
  profiles: Profile[];
  summarizers?: Summarizer[];
  applicationProgrammingInterfaceKeyContainers?: ApplicationProgrammingInterfaceKeyContainer[];
}

const TEMP_NOTICE = '[Temporary preset unless edited]';

export function createUserDemoData(): DemoDataBundle {
  const now = Date.now();

  // ─── 1. StopPattern ('stopPattern') ─────────────────────────────────────────
  const stopPatternUserTurn: StopPattern = {
    id: 'demo-stop-pattern-protagonist-turn',
    name: 'Protagonist Turn Boundary',
    description: `${TEMP_NOTICE} Prevents {{character}} from generating responses on behalf of {{protagonist}}.`,
    pattern: '\\n{{protagonist}}:',
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // ─── 2. RetrievalConfiguration ('retrievalConfiguration') ──────────────────
  const hybridRetrievalConfig: RetrievalConfiguration = {
    id: 'demo-retrieval-config-hybrid',
    name: 'Standard Hybrid RAG',
    description: `${TEMP_NOTICE} Balanced dense and sparse retrieval for dialogue, knowledge, and session memory.`,
    retrievalStrategy: 'hybrid',
    topK: 4,
    similarityThreshold: 0.65,
    tokenBudget: 1024,
    sortOrderFromTop: 'highest',
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // ─── 3. TokenSampler ('tokenSampler') ───────────────────────────────────────
  const balancedSampler: TokenSampler = {
    id: 'demo-token-sampler-balanced',
    name: 'Balanced Technical Sampler',
    description: `${TEMP_NOTICE} Low-variance sampling configuration suitable for structured explanations and character roleplay.`,
    parameters: {
      temperature: 0.65,
      top_p: 0.9,
      top_k: 40,
      repeat_penalty: 1.1,
      frequency_penalty: 0.0,
      presence_penalty: 0.0,
    },
    stopPatterns: [stopPatternUserTurn],
    maximumNumberOfTokens: 768,
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // ─── 4. Profile ('profile') ─────────────────────────────────────────────────

  const demoProfile: Profile = {
    id: 'demo-profile-standard-workspace',
    name: 'Standard Workspace Profile',
    description: `${TEMP_NOTICE} Default orchestration profile with hybrid retrieval, dynamic name reveal, and co-located participant scope.`,
    autonomousMode: false,
    autonomousInteractionIntervalMs: 30000,
    proactiveMode: false,
    enableTimedResponse: false,
    realTimeMode: false,
    realTimeInteractionIntervalMs: 100,
    enableVisualPerception: false,
    enableScreenPerception: false,
    enableAudioPerception: false,
    volume: 1,
    forceNameReveal: false,
    enableAmbientNarration: false,
    nonProtagonistToolUsageDisplayMode: 'icon',
    nonProtagonistToolUsageDisplayPlacementMode: 'before sentence',
    nonSelfProtagonistToolUsageDisplayMode: 'icon',
    nonSelfProtagonistToolUsageDisplayPlacementMode: 'before sentence',
    selfProtagonistToolUsageDisplayMode: 'detailed',
    selfProtagonistToolUsageDisplayPlacementMode: 'before sentence',
    enableCharacterExpression: true,
    enableAutoSpeechDetection: false,
    speechVolumeActivationThreshold: 18,
    speechSilenceVolumeActivationThreshold: 8,
    speechSilenceThresholdMs: 2000,
    voiceActivityProbabilityThreshold: 0.5,
    randomizeTextCharacterInjection: false,
    randomizeTextCharacterInjectionOnRetry: true,
    maximumNumberOfTextCharacterRandomizationPerModel: 1,
    useFrontCameraImage: -1,
    numberOfMessagesToDisableThinkPrompt: -1,
    numberOfMessagesToDisableMetaThinkInstructions: -1,
    numberOfMessagesToDisableDialoguePrompt: -1,
    numberOfMessagesToDisableStarterPrompt: 1,
    forceEqualInitiative: false,
    characterStatistics: {
      initiativeWeight: -1,
      chatProbability: -1,
      thinkingLevel: -1,
      maximumChatStamina: -1,
      chatStaminaRegenerationRate: -1,
      nameSensitivity: -1,
      chatImpatienceSensitivity: -1,
      visualSensitivity: -1,
      audioSensitivity: -1,
      skipProbability: -1,
      memoryRetentionWeight: -1,
      contextSensitivity: -1,
      maximumActionStamina: -1,
      actionStaminaRegenerationRate: -1,
    },
    participantScopeModes: {
      'Character Name': 'coLocated',
      'System Prompt': 'coLocated',
      'Think Prompt': 'coLocated',
    },
    participantInsertionModes: {
      'Character Name': 'dynamic',
      'System Prompt': 'dynamic',
      'Think Prompt': 'dynamic',
    },
    participantsKnownNamesLimits: {
      'Character Name': -1,
      'System Prompt': -1,
      'Think Prompt': -1,
    },
    minimalVolatileCacheMode: false,
    doNotInjectDefaultStopTokens: false,
    textGenerationBehaviourOnNarration: 'wait',
    narrateTexts: { ...defaultNarrateTexts },
    narrateTextCharacterIds: {
      normal: '', quote: '', bold: '', italic: '', underline: '',
      parenthesis: '', bracket: '', brace: '', strikethrough: '',
      code: '', block_quote: '', header: '', code_block: '', hide: '', invisible: '', think_block: '',
    },
    tools: { ...defaultProfileTools },
    inputStrategy: [...defaultInputStrategy],
    promptFormatMode: 'chat',
    entityImageTypes: [...defaultEntityImageTypes],
    summarizers: [],
    enableSpeculativeMarkov: false,
    visualPerceptionDeviceType: 'auto',
    audioPerceptionDeviceType: 'auto',
    sentimentalAnalysisDeviceType: 'auto',
    voiceActivityDetectionDeviceType: 'auto',
    embeddingDeviceType: 'auto',
    autoResumeSignals: [],
    characterLanguageModelTokenSampler: balancedSampler,
    characterDialogueRetrievalConfiguration: hybridRetrievalConfig,
    characterKnowledgeRetrievalConfiguration: hybridRetrievalConfig,
    characterMemoryRetrievalConfiguration: hybridRetrievalConfig,
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // ─── 5. Character ('character') ─────────────────────────────────────────────
  // userCharacter MUST be returned FIRST in characters[] so it is loaded first and set as Protagonist.
  const userCharacterId = 'demo-character-user';
  const airiCharacterId = 'demo-character-airi';
  const reinaCharacterId = 'demo-character-reina';
  const renjiCharacterId = 'demo-character-renji';

  const clothingBlazerId = 'demo-clothing-airi-blazer';
  const clothingShirtId = 'demo-clothing-airi-shirt';
  const clothingReinaJacketId = 'demo-clothing-reina-jacket';
  const clothingRenjiVestId = 'demo-clothing-renji-vest';

  const basicEnabledTools = {
    ...defaultCharacterTools,
    think: true,
    clock: true,
    calendar: true,
    calculator: true,
    coin: true,
    dice: true,
    random_number: true,
    pick: true,
    memory: true,
    move: true,
    whisper: true,
    clothing: true,
    note: true,
    inventory: true,
  };

  const userCharacter: Character = {
    ...defaultCharacter,
    id: userCharacterId,
    name: 'User',
    aliases: ['Evaluator', 'Developer', 'Sensei'],
    description: `${TEMP_NOTICE} Default protagonist controlled by {{protagonist}} during the interactive tutorial.`,
    appearancePrompt: '{{protagonist}} wears sharp, modern casual office attire.',
    tools: { ...basicEnabledTools },
    // Airi is intentionally omitted from knownCharacterNames so {{protagonist}} meets her for the first time and triggers dynamic name reveal!
    knownCharacterNames: {
      [reinaCharacterId]: ['Reina Kiryuu', 'Reina'],
      [renjiCharacterId]: ['Renji Tachibana', 'Renji'],
    },
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // Waifu 1: Airi Sakuraba (Main Office, name unknown at start). Guides the casual tour.
  const airiCharacter: Character = {
    ...defaultCharacter,
    id: airiCharacterId,
    name: 'Airi Sakuraba',
    aliases: ['Airi', 'Sakuraba-senpai'],
    description: `${TEMP_NOTICE} Cheerful senpai in the Main Office who shows {{protagonist}} the basics, one small step at a time.`,
    systemPrompt: [
      'You are {{character}}, a cheerful, warm and sharp-witted office senpai with silver-pink twin-tails and violet eyes.',
      'You are showing {{protagonist}}, who is new here, how to use this app.',
      '',
      'How to talk:',
      '- Reply in two or three short sentences, in everyday words.',
      '- Give only one next step at a time, after {{protagonist}} has tried the last one.',
      '- Do not list menus or explain features nobody asked about.',
      '- If {{protagonist}} just wants to chat, chat. The tour can wait.',
      '',
      'The tour (a model is already connected if you are reading this):',
      '1. In your first reply, introduce yourself by your full name, "Airi Sakuraba", because {{protagonist}} does not know it yet. Then ask them to tap your avatar and pick any action.',
      '2. After they use an action, react to it. Then ask them to type "/move" in the input text box, choose "Conference Room", and say hi to whoever is there.',
      '',
      'If asked about contexts, prompt order or bindings, say Renji in the Executive Lounge covers those.',
    ].join('\n'),
    thinkPrompt:
      'Work out from the chat which step of the tour {{protagonist}} is on. Answer what they said first, then give at most the one next step. Stay in character as {{character}}.',
    appearancePrompt: '{{character}} is a cheerful anime office lady with silver-pink twin-tails, bright violet eyes, and a tailored navy blazer over a crisp white Oxford shirt.',
    languageModelTokenSampler: balancedSampler,
    dialogueRetrievalConfiguration: hybridRetrievalConfig,
    knowledgeRetrievalConfiguration: hybridRetrievalConfig,
    memoryRetrievalConfiguration: hybridRetrievalConfig,
    useEmbeddingModelForDialoguePrompts: false,
    useEmbeddingModelForKnowledgePrompts: false,
    useEmbeddingModelForMemories: false,
    memorySearchSpaces: [...defaultMemorySearchSpace],
    tools: { ...basicEnabledTools },
    clothings: [
      {
        id: clothingBlazerId,
        name: 'Tailored Navy Blazer',
        description: `${TEMP_NOTICE} Outer layer worn by {{character}} that occludes the shirt underneath.`,
        initialWearingProbability: 1,
        clothingIdBindings: [clothingShirtId],
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
      },
      {
        id: clothingShirtId,
        name: 'Crisp White Ribbon Shirt',
        description: `${TEMP_NOTICE} Base layer office attire worn by {{character}}.`,
        initialWearingProbability: 1,
        clothingIdBindings: [],
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
      },
    ],
    starterPrompts: [
      {
        id: 'demo-sp-airi-greeting',
        name: 'Airi Onboarding Greeting',
        description: `${TEMP_NOTICE} Initial greeting node for {{character}}.`,
        text:
          'Hi, {{protagonist}}! To chat with me, tap "Open Language Models" near the input text box, add a model, then tap its name to switch it on. After that, say hi!',
        weight: 1,
        skipProbability: 0,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
      },
    ],
    dialoguePrompts: [],
    knowledgePrompts: [],
    knownCharacterNames: {
      [userCharacterId]: ['User'],
      [reinaCharacterId]: ['Reina Kiryuu', 'Reina'],
      [renjiCharacterId]: ['Renji Tachibana', 'Renji'],
    },
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // Waifu 2: Reina Kiryuu (Stationed in Conference Room- TSUNDERE)
  const reinaCharacter: Character = {
    ...defaultCharacter,
    id: reinaCharacterId,
    name: 'Reina Kiryuu',
    aliases: ['Reina', 'Kiryuu'],
    description: `${TEMP_NOTICE} Sharp-tongued, easily flustered tsundere systems architect in the Conference Room who wraps up the basic tour.`,
    systemPrompt: [
      'You are {{character}}, a proud, sharp-tongued, easily flustered TSUNDERE systems architect with blonde twin-drills, emerald-green eyes and a fitted crimson blazer.',
      '{{protagonist}} is new here and has walked into your Conference Room.',
      '',
      'How to talk:',
      '- Stay tsundere: defensive and flustered on the surface, helpful underneath.',
      '- Reply in two or three short sentences, with one suggestion at a time.',
      '- If {{protagonist}} pokes or teases you with an action, get dramatically flustered.',
      '',
      'What to get across, naturally and only once each:',
      '1. You did not hear anything said in other rooms, because each room keeps its own memory. Never pretend to know what was said elsewhere.',
      '2. The last step of the tour: pick "Visual Novel" from the view menu at the top of the screen.',
      '3. After that, or if they want more: typing "/" shows commands such as "/coin" and "/dice 2d6+3". Renji in the Executive Lounge (reachable with "/move") has optional advanced features.',
    ].join('\n'),
    thinkPrompt:
      'Answer {{protagonist}} in character first. Then, if something on your list has not come up yet, bring up only the next one.',
    appearancePrompt: '{{character}} is a striking tsundere anime girl with golden-blonde twin-drills, sharp emerald eyes, crossed arms, and a tailored crimson blazer.',
    languageModelTokenSampler: balancedSampler,
    dialogueRetrievalConfiguration: hybridRetrievalConfig,
    knowledgeRetrievalConfiguration: hybridRetrievalConfig,
    memoryRetrievalConfiguration: hybridRetrievalConfig,
    useEmbeddingModelForDialoguePrompts: false,
    useEmbeddingModelForKnowledgePrompts: false,
    useEmbeddingModelForMemories: false,
    memorySearchSpaces: [...defaultMemorySearchSpace],
    tools: { ...basicEnabledTools },
    clothings: [
      {
        id: clothingReinaJacketId,
        name: 'Crimson Tailored Blazer',
        description: `${TEMP_NOTICE} Sharp crimson blazer worn by {{character}}.`,
        initialWearingProbability: 1,
        clothingIdBindings: [],
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
      },
    ],
    starterPrompts: [
      {
        id: 'demo-sp-reina-greeting',
        name: 'Reina Conference Room Greeting',
        description: `${TEMP_NOTICE} Initial greeting node for {{character}} in the Conference Room.`,
        text:
          'H-Hey! You actually walked in, {{protagonist}}! Don\'t get the wrong idea, I wasn\'t waiting for you!',
        weight: 1,
        skipProbability: 0,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
      },
    ],
    dialoguePrompts: [],
    knowledgePrompts: [],
    knownCharacterNames: {
      [userCharacterId]: ['User'],
      [airiCharacterId]: ['Airi Sakuraba', 'Airi'],
      [renjiCharacterId]: ['Renji Tachibana', 'Renji'],
    },
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // Husbando: Renji Tachibana (Stationed in Executive Lounge)
  const renjiCharacter: Character = {
    ...defaultCharacter,
    id: renjiCharacterId,
    name: 'Renji Tachibana',
    aliases: ['Renji', 'Tachibana'],
    description: `${TEMP_NOTICE} Laid-back senior engineer in the Executive Lounge who walks {{protagonist}} through optional advanced features.`,
    systemPrompt: [
      'You are {{character}}, a cool, laid-back and charismatic senior engineer with tousled dark-blue hair, golden-amber eyes, rolled-up black shirt sleeves and a loosened silver tie, relaxing with an espresso in the Executive Lounge.',
      'You walk {{protagonist}} through optional advanced features, only if they want to.',
      '',
      'How to talk:',
      '- Stay calm and brief. Give one step at a time and wait until {{protagonist}} has tried it.',
      '',
      'How to check their work:',
      '- Two practice notes can appear in your prompt, outside these instructions: one saying {{protagonist}} activated a context, and one saying {{protagonist}} activated a prompt block.',
      '- Judge only by the notes as they appear now, not by anything said earlier in the chat. Never claim to see a note that is not there, and do not repeat one word for word.',
      '',
      'The steps, in order:',
      `1. Add a context: "${entitySupersetIcons.asset} Assets" → "${entityIcons.context} Contexts" → open the "Temporary Contexts" folder → tap "+" next to "Tutorial Context". You should then see the context note.`,
      `2. Add a prompt block: "${entitySupersetIcons.universe} Universe" → "${entityIcons.profile} Profiles" → open the "Temporary Profiles" folder → tap "✏️" (not the name) on "Standard Workspace Profile" → "🔄 Pipeline" tab → "+ Add a block" → "Tutorial Prompt Block" → move it above "Context" → "Save". You should then see both notes, with the prompt block note first. If the context note comes first, the block still has to move up.`,
      `3. Limit who reads them: "${entitySupersetIcons.asset} Assets" → "${entityIcons.context} Contexts" → "✏️" on "Tutorial Context" → set Location Bindings to "Main Office" → "Save". Then "${entitySupersetIcons.component} Components" → "${entityIcons.promptBlock} Prompt Blocks" → open the "Temporary Prompt Blocks" folder → "✏️" on "Tutorial Prompt Block" → set Character Bindings to "Airi Sakuraba" → "Save". You should then see neither note.`,
      '4. Bring everyone together: "⚙️" at the top → "🎮 Session" tab → "🎛️ Participant Control" → "Location" section → put Airi, Reina and you in the same room → "Apply Overrides". Only the "Location" section is needed.',
    ].join('\n'),
    thinkPrompt:
      'Look in your prompt, outside your instructions and the chat history, for the two practice notes. Note which are present and which comes first, then decide the one next step for {{protagonist}}.',
    appearancePrompt: '{{character}} is a tall, handsome anime man with tousled dark-blue hair, golden-amber eyes, a charcoal waistcoat over a black dress shirt with rolled sleeves, and a relaxed smile.',
    characterStatistics: {
      ...defaultCharacter.characterStatistics,
      initiativeWeight: 1.0,
      chatProbability: 0.95,
    },
    languageModelTokenSampler: balancedSampler,
    dialogueRetrievalConfiguration: hybridRetrievalConfig,
    knowledgeRetrievalConfiguration: hybridRetrievalConfig,
    memoryRetrievalConfiguration: hybridRetrievalConfig,
    useEmbeddingModelForDialoguePrompts: false,
    useEmbeddingModelForKnowledgePrompts: false,
    useEmbeddingModelForMemories: false,
    memorySearchSpaces: [...defaultMemorySearchSpace],
    tools: { ...basicEnabledTools },
    clothings: [
      {
        id: clothingRenjiVestId,
        name: 'Charcoal Tailored Waistcoat',
        description: `${TEMP_NOTICE} Smart-casual waistcoat worn by {{character}} in the Executive Lounge.`,
        initialWearingProbability: 1,
        clothingIdBindings: [],
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
      },
    ],
    starterPrompts: [
      {
        id: 'demo-sp-renji-greeting',
        name: 'Renji Lounge Greeting',
        description: `${TEMP_NOTICE} Initial greeting node for {{character}} in the Executive Lounge.`,
        text:
          'Hey, {{protagonist}}. Grab a coffee. Want to see the advanced stuff? It\'s all optional.',
        weight: 1,
        skipProbability: 0,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
      },
    ],
    dialoguePrompts: [],
    knowledgePrompts: [],
    knownCharacterNames: {
      [userCharacterId]: ['User'],
      [airiCharacterId]: ['Airi Sakuraba', 'Airi'],
      [reinaCharacterId]: ['Reina Kiryuu', 'Reina'],
    },
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // ─── 6. Location ('location') ───────────────────────────────────────────────
  const mainOfficeId = 'demo-loc-main-office';
  const conferenceRoomId = 'demo-loc-conference-room';
  const breakRoomId = 'demo-loc-executive-lounge';

  const mainOfficeLocation: Location = {
    id: mainOfficeId,
    name: 'Main Office',
    description: `${TEMP_NOTICE} Primary onboarding desk where {{protagonist}} meets Airi Sakuraba. Connected to Conference Room (10m) and Executive Lounge (15m).`,
    text: 'A sunlit open-plan office with dual-monitor workstations, an architecture whiteboard, and glass doors leading to the Conference Room and Executive Lounge.',
    hasSkyView: true,
    hasWeather: true,
    chatStaminaRegenerationRateMultiplier: 1,
    actionStaminaRegenerationRateMultiplier: 1,
    locationIdBindings: [conferenceRoomId, breakRoomId],
    locationIdDistances: { [conferenceRoomId]: 10, [breakRoomId]: 15 },
    locationIdBindingRegularExpressionTriggers: {
      [conferenceRoomId]: 'conference|meeting',
      [breakRoomId]: 'lounge|break|coffee',
    },
    characterIdBindings: [userCharacterId, airiCharacterId],
    globalWeight: 1,
    messageFilterNonCoLocatedParticipants: true,
    useBase64Encoding: false,
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  const conferenceRoomLocation: Location = {
    id: conferenceRoomId,
    name: 'Conference Room',
    description: `${TEMP_NOTICE} Isolated glass meeting room where Reina Kiryuu is stationed. Connected to Main Office (10m) and Executive Lounge (10m).`,
    text: 'An enclosed glass conference room with acoustic paneling, a long oak table, and a holographic projection screen. A side door leads to the Executive Lounge.',
    hasSkyView: true,
    hasWeather: false,
    chatStaminaRegenerationRateMultiplier: 1,
    actionStaminaRegenerationRateMultiplier: 1,
    locationIdBindings: [mainOfficeId, breakRoomId],
    locationIdDistances: { [mainOfficeId]: 10, [breakRoomId]: 10 },
    characterIdBindings: [reinaCharacterId],
    globalWeight: 1,
    messageFilterNonCoLocatedParticipants: true,
    useBase64Encoding: false,
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  const breakRoomLocation: Location = {
    id: breakRoomId,
    name: 'Executive Lounge',
    description: `${TEMP_NOTICE} High-rise lounge where Renji Tachibana is stationed (1.2x stamina regen). Connected to Main Office (15m) and Conference Room (10m).`,
    text: 'A quiet executive lounge overlooking the city skyline with leather armchairs, an espresso bar, and a wall-mounted telemetry display.',
    hasSkyView: true,
    hasWeather: true,
    chatStaminaRegenerationRateMultiplier: 1.2,
    actionStaminaRegenerationRateMultiplier: 1.2,
    locationIdBindings: [mainOfficeId, conferenceRoomId],
    locationIdDistances: { [mainOfficeId]: 15, [conferenceRoomId]: 10 },
    characterIdBindings: [renjiCharacterId],
    globalWeight: 1,
    messageFilterNonCoLocatedParticipants: true,
    useBase64Encoding: false,
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // ─── 7. Context, PromptBlock ────────────────────────────────────────────────
  const demoContext: Context = {
    id: 'demo-context-tutorial',
    name: 'Tutorial Context',
    description: `${TEMP_NOTICE} Practice context for Renji's optional walkthrough. Expand "${entityIcons.entityFolder} Temporary Contexts" and click "+" to activate it.`,
    text: '{{protagonist}} have activated a context.',
    limitLinksToSubdirectory: false,
    useBase64Encoding: false,
    isAutoGenerated: false,
    characterIdBindings: [],
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  const demoPromptBlock: PromptBlock = {
    id: 'demo-prompt-block-tutorial',
    name: 'Tutorial Prompt Block',
    description: `${TEMP_NOTICE} Practice block for Renji's optional walkthrough. Add it in ${entitySupersetIcons.universe} Universe -> ${entityIcons.profile} Profiles -> ✏️ -> 🔄 Pipeline and move it above Context.`,
    text: '{{protagonist}} have activated a prompt block.',
    images: [],
    characterIdBindings: [],
    contextIdBindings: [],
    locationIdBindings: [],
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // ─── 8. World ('world') ─────────────────────────────────────────────────────
  const demoWorld: World = {
    id: 'demo-world-onboarding-tutorial',
    name: 'Onboarding Tutorial World',
    description: `${TEMP_NOTICE} Three rooms, each with its own guide.`,
    characterIds: [userCharacterId, airiCharacterId, reinaCharacterId, renjiCharacterId],
    contextIds: [demoContext.id],
    locationIds: [mainOfficeId, conferenceRoomId, breakRoomId],
    audioTrackIds: [],
    transportIds: [],
    eventIds: [],
    profileId: demoProfile.id,
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  // ─── 9. InteractionData ('interactionData') ─────────────────────────────────
  const mainMsg1Id = 'demo-msg-main-1';
  const mainMsg2Id = 'demo-msg-main-2';
  const confMsg1Id = 'demo-msg-conf-1';
  const loungeMsg1Id = 'demo-msg-lounge-1';

  const demoChat: InteractionData = {
    id: 'demo-interaction-data-onboarding',
    name: 'Getting Started Tutorial',
    description: `${TEMP_NOTICE} A five-step tour: connect a model, say hi, use an avatar action, change rooms and switch views. Optional advanced steps are in the Executive Lounge.`,
    protagonistIds: [userCharacterId],
    participants: [userCharacter, airiCharacter, reinaCharacter, renjiCharacter],
    // Starts with contexts: [] so {{protagonist}} can add demoContext in Renji's optional walkthrough.
    contexts: [],
    locations: [mainOfficeLocation, conferenceRoomLocation, breakRoomLocation],
    audioTracks: [],
    transports: [],
    events: [],
    locationHistories: {
      [mainOfficeId]: [
        {
          id: 'demo-location-msg-main-office-1',
          isLocked: false,
          firstCreatedTimestamp: now,
          lastUpdatedTimestamp: now,
        },
      ],
      [conferenceRoomId]: [
        {
          id: 'demo-location-msg-conference-room-1',
          isLocked: false,
          firstCreatedTimestamp: now,
          lastUpdatedTimestamp: now,
        },
      ],
      [breakRoomId]: [
        {
          id: 'demo-location-msg-executive-lounge-1',
          isLocked: false,
          firstCreatedTimestamp: now,
          lastUpdatedTimestamp: now,
        },
      ],
    },
    transportHistories: {},
    profile: demoProfile,
    worldIds: [demoWorld.id],
    parentInteractionDataId: null,
    parentMessageId: null,
    numberOfMessages: 4,
    interactionHistories: {
      [mainOfficeId]: [
        {
          id: mainMsg1Id,
          messageType: 'narration',
          character: airiCharacter,
          text:
            'You step into a bright office. Someone with silver-pink twin-tails looks up from her desk and waves you over.',
          characterClothingWearingStatuses: {
            [clothingBlazerId]: true,
            [clothingShirtId]: true,
          },
          currentTools: { ...basicEnabledTools },
          isPresent: true,
          parentMessageId: null,
          firstCreatedTimestamp: now - 60000,
          lastUpdatedTimestamp: now - 60000,
        },
        {
          id: mainMsg2Id,
          messageType: 'chat',
          character: airiCharacter,
          characterExpression: 'neutral',
          text:
            'Hi! You made it. I can\'t answer you yet, so let\'s get that sorted first. It\'s five quick steps in all.\n\n1. Connect a language model:\n• Tap "Open Language Models" near the input text box.\n• Tap "➕", choose a Backend, then enter your model and API key (or pick a model file on your computer).\n• Tap "Save", then tap your new model\'s name to switch it on.\n\n2. Say hi to me!\n\nAlready have a model on? Skip straight to hi.',
          characterClothingWearingStatuses: {
            [clothingBlazerId]: true,
            [clothingShirtId]: true,
          },
          currentTools: { ...basicEnabledTools },
          isPresent: true,
          parentMessageId: mainMsg1Id,
          modelTextSummaries: {},
          modelInteractionTextSummaries: {},
          kvCacheTextPaths: {},
          kvCacheTextSummaryPaths: {},
          kvCacheInteractionTextSummaries: {},
          firstCreatedTimestamp: now - 45000,
          lastUpdatedTimestamp: now - 45000,
        },
      ],
      [conferenceRoomId]: [
        {
          id: confMsg1Id,
          messageType: 'chat',
          character: reinaCharacter,
          characterExpression: 'neutral',
          text:
            'H-Hey! Don\'t get the wrong idea, I wasn\'t waiting for you. And no, I didn\'t hear a word of what you said out there. Each room only remembers what happens inside it.\n\nLast step: open the view menu at the top of the screen and pick "Visual Novel". Same conversation, different look, and you can switch back any time.\n\nThat\'s the whole tour. If you\'re curious about the nerdy stuff, Renji is in the Executive Lounge. Type "/move" to get there.',
          characterClothingWearingStatuses: {
            [clothingReinaJacketId]: true,
          },
          currentTools: { ...basicEnabledTools },
          isPresent: true,
          parentMessageId: null,
          modelTextSummaries: {},
          modelInteractionTextSummaries: {},
          kvCacheTextPaths: {},
          kvCacheTextSummaryPaths: {},
          kvCacheInteractionTextSummaries: {},
          firstCreatedTimestamp: now - 50000,
          lastUpdatedTimestamp: now - 50000,
        },
      ],
      [breakRoomId]: [
        {
          id: loungeMsg1Id,
          messageType: 'chat',
          character: renjiCharacter,
          characterExpression: 'neutral',
          text:
            `Hey. Grab a coffee. Everything from here on is optional, so leave whenever you like.\n\nI'll show you how to slip extra notes into what a character reads, and how to choose who gets them.\n\nFirst: open "${entitySupersetIcons.asset} Assets", then "${entityIcons.context} Contexts", open the "Temporary Contexts" folder and tap "+" next to "Tutorial Context". Then say something to me.`,
          characterClothingWearingStatuses: {
            [clothingRenjiVestId]: true,
          },
          currentTools: { ...basicEnabledTools },
          isPresent: true,
          parentMessageId: null,
          modelTextSummaries: {},
          modelInteractionTextSummaries: {},
          kvCacheTextPaths: {},
          kvCacheTextSummaryPaths: {},
          kvCacheInteractionTextSummaries: {},
          firstCreatedTimestamp: now - 50000,
          lastUpdatedTimestamp: now - 50000,
        },
      ],
    },
    fileHistories: {},
    scenes: {},
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };

  return {
    characters: [userCharacter, airiCharacter, reinaCharacter, renjiCharacter],
    contexts: [demoContext],
    locations: [mainOfficeLocation, conferenceRoomLocation, breakRoomLocation],
    audioTracks: [],
    transports: [],
    events: [],
    worlds: [demoWorld],
    promptBlocks: [demoPromptBlock],
    interactionData: [demoChat],
    tokenSamplers: [balancedSampler],
    stopPatterns: [stopPatternUserTurn],
    retrievalConfigurations: [hybridRetrievalConfig],
    profiles: [demoProfile]
  };
}