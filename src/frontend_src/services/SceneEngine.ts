// src/frontend_src/services/SceneEngine.ts

import { v4 as uuidv4 } from 'uuid';
import type {
    Character,
    ChatMessage,
    Event,
    HistoryMessage,
    ImageGenerationModel,
    ImageGenerationModelStrategy,
    InteractionData,
    Location,
    ModelUsageData,
    NarrationMessage,
    Scene,
    TextMessage,
    ToolExecutionResult,
    Transport,
    VideoGenerationModel,
    VideoGenerationModelStrategy,
    CombinationCache,
} from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { getLanguageModelEngine } from './LanguageModelEngine';
import { getLanguageModelStrategyEngine } from './LanguageModelStrategyEngine';
import { getImageGenerationModelEngine, type ImageRequest } from './ImageGenerationModelEngine';
import { getImageGenerationModelStrategyEngine } from './ImageGenerationModelStrategyEngine';
import { getVideoGenerationModelEngine, type VideoRequest } from './VideoGenerationModelEngine';
import { getVideoGenerationModelStrategyEngine } from './VideoGenerationModelStrategyEngine';
import { getDecisionModelEngine, type DecisionRequest } from './DecisionModelEngine';
import { getSpeechToTextModelEngine } from './SpeechToTextModelEngine';
import { notSafeForWorkEngine } from './NotSafeForWorkEngine';
import { StreamingVoiceTracker, type VoiceLineSelector } from './StreamingVoiceTracker';
import { extractNarratableText } from '../utilities/voiceTextExtractor';
import {
    getActiveFiles,
    isTextFileEntry,
    parseAttachmentDataUrl,
    sliceFileHistoriesUpToTimestamp,
} from '../utilities/fileHistoryLogic';
import {
    detectFormatSegments,
    splitSegmentsPerSentence,
    filterMeaningfulFormatSegments,
} from '../utilities/textDisplayReformatter';
import {
    getStemmedContentWords,
    DIALOGUE_STEMS,
    FAST_PACING_STEMS,
    SLOW_PACING_STEMS,
    AUDIO_ACTION_STEMS,
} from '../utilities/stemmerHelper';
import { getEffectiveCharacterStatistic } from '../utilities/characterLogic';
import { getCurrentLocation, getCurrentLocationId } from '../utilities/locationLogic';
import { getTransportCurrentLocationId } from '../utilities/transportLogic';
import { evaluateEventsForCharacter } from '../utilities/eventLogic';
import { isEntityActiveWithCache } from '../utilities/triggerLogic';
import {
    normalizeTimelineId,
    getCharacterTimelineKey,
    getMaxCharacterTimelineId,
    getCharacterTimelineInstances,
} from '../utilities/timelineLogic';
import { getModelThinkTokenPairs } from '../dictionaries/modelTemplates';
import {
    segmentMarkerStartString,
    segmentMarkerEndString,
    toolCallStartString,
    toolCallEndString,
    toolResultStartString,
    toolResultEndString,
    outputFileStartString,
    outputFileEndString,
    differenceCommandStartString,
    differenceCommandEndString,
    differenceInputStartString,
    differenceInputEndString,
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
    timelineIdSeparator,
} from '../dictionaries/stringList';
import {
    getCharacterImageUrlWithFallback,
    getMultiplayerCharacterImageUrlWithFallback,
    getLocationImageUrl,
    getTransportImageUrl,
    getEventImageUrl,
    getSceneFileUrl,
    uploadSceneFile,
    urlToFile,
    saveRawInteractionData,
    saveRawModelUsageData,
    loadRawFileContent,
} from '../storages/serverStorage';
import { getDecisionModelStrategyEngine } from './DecisionModelStrategyEngine';

// ─── Public Turn Cluster Types ───────────────────────────────────────

export interface TurnCluster {
    startMessageId: string;
    endMessageId: string;
    messages: (TextMessage | NarrationMessage)[];
    rawHistorySlice: HistoryMessage[];
}

export interface SceneGenerationResult {
    scene: Scene;
    endMessageId: string;
    updatedInteractionData: InteractionData;
    durationSeconds: number;
    playedTts: boolean;
}

export interface SceneGenerationOptions {
    playTtsOnImageRoute?: boolean;
    voiceLineSelector?: VoiceLineSelector;
    onVoiceTrackerChange?: (
        tracker: StreamingVoiceTracker | null,
        speaker: Character,
        messageId: string,
        timelineId: number | undefined,
    ) => void;
    onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export interface SceneReferenceImage {
    label: string;
    entityType: 'location' | 'character' | 'transport' | 'event' | 'attachment';
    dataUrl: string;
    base64Data: string;
    mimeType: string;
}

type ResolvedMedia = Pick<SceneReferenceImage, 'dataUrl' | 'base64Data' | 'mimeType'>;

export interface PreviousScene {
    scene: Scene;
    endMessageId: string;
    /** Every new message of the turn is in the location the previous scene was set in. */
    isSameLocation: boolean;
    /** Nothing was said in that location between the previous scene and the new messages. */
    isAdjacent: boolean;
}

// ─── Constants ───────────────────────────────────────────────────────

// DO NOT FUCKING TOUCH THE VIDEO SCENE SUMMARY SYSTEM WHATSOEVER! 
// IT ALSO HAVE AN UNWANTED BUT EXTREMELY GOOD SIDE-EFFECT WHERE THE MODEL WILL ACTUALLY SUBSTITUTE UNTOUCHABLE BODY PARTS WITH THE ONES THAT ARE VIEWABLE FROM PROTAGONIST'S POINT OF VIEW, WHICH INCREASES IMMERSION DESPITE THE MISMATCH IN THE VIDEO AND THE CONVERSATION HISTORY!
// IT LITERALLY GAVE ME A VERY IMMERSIVE VIDEO THAT I AM NOW ADDICTED TO!
// I WILL FUCKING KILL ANYONE INCLUDING MYSELF IF ANYONE TOUCHES THIS STRING!

const DEFAULT_IMAGE_SCENE_SUMMARY_SYSTEM_PROMPT = `You are an anime director writing the prompt for one still keyframe of a first-person playable anime. Turn the conversation turn into an illustration prompt.

1. CAMERA: The camera is the POV character's eyes, so the frame holds only the world in front of the lens: other characters, objects and setting. Take the POV character's position and eye height from the narration and from how the other characters act toward them (a character kneeling beside someone lying on a futon puts the lens low, at bed height). The POV character is a viewpoint and a voice only, and their own body (face, hair, hands, arms, torso, legs, feet, clothing, shadow, reflection) is always outside the frame.

2. SUBJECTS: Show the characters who speak in this turn, appear in the reference images, or are placed there by narration, with the setting, transports and events. Describe each character by name and the appearance details provided, using neutral wording for anything the details leave open. Characters addressing the POV character look at the viewer. A differently numbered timeline version of the POV character is a regular visible character. Reference images show how characters, setting and objects look; the camera position always follows rule 1.

3. INTERACTIONS: Show what the POV character does only through its result: another character's reaction, or an object already in its new place. When a character reaches toward or touches the POV character, show that character close to the lens, with their expression and posture responding to the contact.

4. ONE MOMENT: Choose the most expressive instant of the turn and describe its poses, expressions, clothing, framing, lighting and environment. Convey speech through mouth shape and expression.

5. OBSERVABLE DETAIL: Translate thoughts and feelings into expressions and body language.

6. OUTPUT: Return only the description, in present tense, naming only things inside the frame. Begin with "Eye-level anime illustration."`;

const DEFAULT_VIDEO_SCENE_SUMMARY_SYSTEM_PROMPT = `You are an anime director writing the prompt for one shot of a first-person playable anime. Turn the conversation turn into a video and audio prompt.

1. CAMERA: The camera is the POV character's eyes, in one continuous take, so the frame holds only the world in front of the lens: other characters, objects and setting. Take the POV character's position and eye height from the narration and from how the other characters act toward them (a character kneeling beside someone lying on a futon puts the lens low, at bed height), and keep the lens there from the first frame to the last. The POV character is a viewpoint only, and their own body (face, hair, hands, arms, torso, legs, feet, clothing, shadow, reflection) is outside the frame for the whole shot.

2. SUBJECTS: Show the characters who speak in this turn, appear in the reference images, or are placed there by narration, with the setting, transports and events. Describe each character by name and the appearance details provided, using neutral wording for anything the details leave open. Characters addressing the POV character look into the camera. A differently numbered timeline version of the POV character is a regular visible character. Reference images show how characters, setting and objects look; the camera position always follows rule 1.

3. INTERACTIONS: Show what the POV character does only through its result: another character's reaction or reply, or an object already in its new place. When a character reaches toward or touches the POV character, show that character close to the lens, with their expression and posture responding to the contact.

4. SPEAKERS: Identify each visible speaker by a short, consistent tag drawn from their own appearance details, add the reference image number when one is listed, and describe their voice. The visible characters are the only voices in the shot.

5. CAMERA CHARACTER: The "Camera character's turn" section holds what the POV character says and does. It is the cause of what the visible characters do next, so turn it into their attention, expressions, posture and replies. The shot's sound is the visible characters' voices, the ambient sound and the sound effects.

6. DIALOGUE: Keep every line a visible character speaks word for word, in quotation marks, in message order. Turn narration into visuals and ambient sound.

7. TIMING: Fit the shot length given. Give time to the spoken lines first, then to the one or two movements that matter most.

8. OBSERVABLE DETAIL: Translate thoughts and feelings into expressions, gestures, pauses and tone of voice.

9. OUTPUT: Return only the description, in present tense, naming only things seen inside the frame or heard from the visible characters and the environment. Begin with "Eye-level anime scene."`;

const PARALLEL_CLAUSE_REGEX =
    /\b(?:while|whilst|as\s+(?:he|she|they|it|i|we|you|[a-z]+)\b|at\s+the\s+same\s+time|simultaneously|meanwhile|in\s+unison|together\s+with)\b/i;

// ─── Observable Text Sanitization & Message Guards ───────────────────

const EXCLUDED_SPAN_SENTINEL = '\uE000';

function escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface DelimiterPairRule {
    start: string;
    end: string;
    innerBalancedRegex: RegExp;
    unclosedTailRegex: RegExp;
    strayEndRegex: RegExp;
}

function buildDelimiterPairRule(start: string, end: string): DelimiterPairRule | null {
    if (!start || !end) return null;
    const s = escapeRegex(start);
    const e = escapeRegex(end);
    const innerBalancedRegex =
        start.length === 1 && end.length === 1
            ? new RegExp(`${s}[^${s}${e}]*${e}`, 'g')
            : new RegExp(`${s}(?:(?!${s}|${e})[\\s\\S])*${e}`, 'g');

    return {
        start,
        end,
        innerBalancedRegex,
        unclosedTailRegex: new RegExp(`${s}[\\s\\S]*$`),
        strayEndRegex: new RegExp(e, 'g'),
    };
}

const DRAFT_PAIR_RULE = buildDelimiterPairRule(draftStartString, draftEndString);

const EXCLUDED_DELIMITER_PAIR_RULES: readonly DelimiterPairRule[] = [
    buildDelimiterPairRule(toolCallStartString, toolCallEndString),
    buildDelimiterPairRule(toolResultStartString, toolResultEndString),
    buildDelimiterPairRule(segmentMarkerStartString, segmentMarkerEndString),
    buildDelimiterPairRule(outputFileStartString, outputFileEndString),
    buildDelimiterPairRule(differenceCommandStartString, differenceCommandEndString),
    buildDelimiterPairRule(differenceInputStartString, differenceInputEndString),
    buildDelimiterPairRule(hideStartString, hideEndString),
    buildDelimiterPairRule(silentStartString, silentEndString),
    buildDelimiterPairRule(invisibleStartString, invisibleEndString),
    buildDelimiterPairRule(imperceptibleStartString, imperceptibleEndString),
].filter((r): r is DelimiterPairRule => r !== null);

let cachedThinkStripRegex: { key: string; regex: RegExp } | null = null;

function getThinkStripRegex(): RegExp {
    const pairs = getModelThinkTokenPairs().filter((p) => p.start && p.end);
    const key = pairs.map((p) => `${p.start}\u0000${p.end}`).join('\u0001');
    if (cachedThinkStripRegex && cachedThinkStripRegex.key === key) {
        return cachedThinkStripRegex.regex;
    }
    const patterns = [
        `<think>[\\s\\S]*?(?:<\\/think>|$)`,
        ...pairs.map((p) => `${escapeRegex(p.start)}[\\s\\S]*?(?:${escapeRegex(p.end)}|$)`),
    ];
    const regex = new RegExp(`(?:${patterns.join('|')})`, 'gi');
    cachedThinkStripRegex = { key, regex };
    return regex;
}

function stripPairWithSentinel(text: string, rule: DelimiterPairRule): string {
    if (!text.includes(rule.start) && !text.includes(rule.end)) return text;
    let current = text;
    let prev: string;
    do {
        prev = current;
        current = current.replace(rule.innerBalancedRegex, EXCLUDED_SPAN_SENTINEL);
    } while (current !== prev);

    return current
        .replace(rule.unclosedTailRegex, EXCLUDED_SPAN_SENTINEL)
        .replace(rule.strayEndRegex, EXCLUDED_SPAN_SENTINEL);
}

const EMPTY_WRAPPER_HUSK_REGEXES: readonly RegExp[] = [
    /\(\s*\uE000[\s\uE000]*\)/g,
    /\[\s*\uE000[\s\uE000]*\]/g,
    /\{\s*\uE000[\s\uE000]*\}/g,
    /\u201C\s*\uE000[\s\uE000]*\u201D/g,
    /```(?:[a-zA-Z0-9_+-]+\n)?[\s\uE000]*\uE000[\s\uE000]*(?:```|$)/g,
    /(?<!`)[`][ \t\uE000]*\uE000[ \t\uE000]*[`]?(?!`)/g,
    /(?<=^|[\s([{"\u201C_~>])(?<!\*)\*\*\*\s*\uE000[\s\uE000]*\*\*\*(?!\*)(?=$|[\s)\]}"\u201D_~.,!?;:])/g,
    /(?<=^|[\s([{"\u201C_~>])(?<!\*)\*\*\s*\uE000[\s\uE000]*\*\*(?!\*)(?=$|[\s)\]}"\u201D_~.,!?;:])/g,
    /(?<=^|[\s([{"\u201C_~>])(?<!\*)\*\s*\uE000[\s\uE000]*\*(?!\*)(?=$|[\s)\]}"\u201D_~.,!?;:])/g,
    /(?<=^|[\s([{"\u201C*~>])(?<!_)__\s*\uE000[\s\uE000]*__(?!_)(?=$|[\s)\]}"\u201D*~.,!?;:])/g,
    /(?<=^|[\s([{"\u201C*~>])(?<!_)_\s*\uE000[\s\uE000]*_(?!_)(?=$|[\s)\]}"\u201D*~.,!?;:])/g,
    /(?<=^|[\s([{"\u201C*_>])(?<!~)~~\s*\uE000[\s\uE000]*~~(?!~)(?=$|[\s)\]}"\u201D*_.,!?;:])/g,
    /(?<=^|[\s([{"*_~>])(?<!")"\s*\uE000[\s\uE000]*"(?!")(?=$|[\s)\]}"*_~.,!?;:])/g,
];

function collapseSentinelsAndWrapperHusks(text: string): string {
    if (!text.includes(EXCLUDED_SPAN_SENTINEL)) {
        return text.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    }

    let s = text.replace(/\uE000+/g, EXCLUDED_SPAN_SENTINEL);
    let prev: string;
    do {
        prev = s;
        for (const huskRegex of EMPTY_WRAPPER_HUSK_REGEXES) {
            s = s.replace(huskRegex, EXCLUDED_SPAN_SENTINEL);
        }
        s = s.replace(/\uE000+/g, EXCLUDED_SPAN_SENTINEL);
    } while (s !== prev);

    // Strip block-level prefixes (blockquote, header, list bullet) whose entire line content was excluded
    s = s.replace(
        /^[ \t]*(?:>(?:[ \t]*>)*|#{1,6}|[-*+•]|\d{1,3}[.)])[ \t]*[\uE000 \t]+$/gm,
        EXCLUDED_SPAN_SENTINEL,
    );

    // Remove lines that held only excluded blocks
    s = s.replace(/^[ \t\uE000]*\uE000[ \t\uE000]*\n?/gm, '');

    // Preserve valid markdown boundaries when an excluded block sat right inside an opener or closer
    s = s
        .replace(/(?<=[([{"\u201C])\uE000+[ \t]*/g, '')
        .replace(/[ \t]*\uE000+(?=[)\]}"\u201D])/g, '')
        .replace(/(?<=^|[\s([{"\u201C])(\*{1,3}|_{1,2}|~~|")\uE000+[ \t]*/gm, '$1')
        .replace(/[ \t]*\uE000+(\*{1,3}|_{1,2}|~~|")(?=$|[\s)\]}"\u201D.,!?;:])/gm, '$1');

    // Clean remaining inline sentinels without leaving double spaces or space-before-punctuation
    s = s
        .replace(/[ \t]*\uE000+[ \t]*(?=[.,!?;:])/g, '')
        .replace(/^[ \t]*\uE000+[ \t]*/gm, '')
        .replace(/[ \t]*\uE000+[ \t]*$/gm, '')
        .replace(/[ \t]+\uE000+[ \t]*|[ \t]*\uE000+[ \t]+/g, ' ')
        .replace(/\uE000+/g, '');

    return s
        .replace(/(\S)[ \t]{2,}(?=\S)/g, '$1 ')
        .replace(/\n(?:[ \t]*\n){2,}/g, '\n\n')
        .trim();
}

function cleanObservableTextString(
    rawText: string,
    toolExecutionResults?: ToolExecutionResult[],
): string {
    if (!rawText) return '';

    let text = rawText.replace(/\uE000/g, '').replace(/\r\n?/g, '\n');

    // 1. Strip private draft reasoning first (inside-out) so inner markers cannot swallow real prose
    if (DRAFT_PAIR_RULE) {
        text = stripPairWithSentinel(text, DRAFT_PAIR_RULE);
    }

    // 2. Strip recorded tool execution raw matches if present
    if (toolExecutionResults && toolExecutionResults.length > 0) {
        for (const res of toolExecutionResults) {
            if (res.rawMatch && text.includes(res.rawMatch)) {
                text = text.replace(res.rawMatch, () => EXCLUDED_SPAN_SENTINEL);
            }
        }
    }

    // 3. Strip <think> and model-specific think token blocks
    text = text.replace(getThinkStripRegex(), EXCLUDED_SPAN_SENTINEL);

    // 4. Exclude all non-observable stringList delimiter blocks (including silent, invisible, hide, imperceptible, diffs, files, segments, tools)
    for (const rule of EXCLUDED_DELIMITER_PAIR_RULES) {
        text = stripPairWithSentinel(text, rule);
    }

    // 5. Collapse empty wrapper husks left behind by excluded spans and normalize whitespace
    return collapseSentinelsAndWrapperHusks(text);
}

function isObservableSceneMessage(
    msg: HistoryMessage | undefined,
): msg is TextMessage | NarrationMessage {
    return Boolean(
        msg &&
            (msg.messageType === 'chat' ||
                msg.messageType === 'whisper' ||
                msg.messageType === 'narration'),
    );
}

function isSceneActorMessage(msg: HistoryMessage | undefined): msg is TextMessage {
    return Boolean(
        msg &&
            (msg.messageType === 'chat' || msg.messageType === 'whisper') &&
            msg.character?.id,
    );
}

function isTimelineActorMessage(msg: HistoryMessage | undefined): boolean {
    return Boolean(
        msg &&
            msg.messageType !== 'narration' &&
            msg.messageType !== 'applicationProgrammingInterface' &&
            msg.character?.id,
    );
}

// ─── Shared Message & File Utilities ─────────────────────────────────

function formatSceneCharacterName(name: string, timelineId?: number): string {
    const norm = normalizeTimelineId(timelineId);
    return norm !== undefined ? `${name} (${timelineIdSeparator}${norm})` : name;
}

/** `Scene.text` is saved with the profile's positive prefix in front. Take it off before the text is fed back as context. */
function stripScenePositivePrefix(sceneText: string, positivePrefix: string | undefined): string {
    const text = sceneText.trim();
    const prefix = positivePrefix?.trim();
    if (!prefix) return text;
    const withSeparator = `${prefix}, `;
    return text.startsWith(withSeparator) ? text.slice(withSeparator.length) : text;
}

function cleanObservableMessageText(msg: HistoryMessage | undefined): string {
    if (!isObservableSceneMessage(msg)) {
        return '';
    }
    const execResults =
        msg.messageType === 'narration' ? undefined : (msg as ChatMessage).toolExecutionResults;
    return cleanObservableTextString(msg.text || '', execResults);
}

function buildMaxTimelineMap(
    messages: readonly HistoryMessage[],
): Map<string, number | undefined> {
    const maxMap = new Map<string, number | undefined>();
    for (const msg of messages) {
        if (!isTimelineActorMessage(msg)) continue;
        const cid = msg.character.id;
        const norm = normalizeTimelineId(msg.timelineId);
        const currentMax = maxMap.get(cid);
        if (!maxMap.has(cid)) {
            maxMap.set(cid, norm);
        } else if (norm !== undefined && (currentMax === undefined || norm > currentMax)) {
            maxMap.set(cid, norm);
        }
    }
    return maxMap;
}

interface VisibleSceneCharacter {
    character: Character;
    timelineId: number | undefined;
}

function buildObservableTurnData(
    turn: TurnCluster,
    participants: Character[] = [],
    localProtagonistId: string | null = null,
    localProtagonistMaxTimelineId?: number,
    /** Everyone on screen. Speakers are already covered by the loop below (identical entries collapse in the Sets). */
    visibleCharacters: VisibleSceneCharacter[] = [],
) {
    const participantById = new Map(participants.map((p) => [p.id, p]));
    const lines: string[] = [];
    const sceneLines: string[] = []; // Narration and visible characters only.
    const cameraLines: string[] = []; // The local protagonist's words and actions.
    const appearances = new Set<string>();
    const voices = new Set<string>();

    for (const msg of turn.messages) {
        if (!isObservableSceneMessage(msg)) continue;
        const cleanText = cleanObservableMessageText(msg);
        if (!cleanText) continue;

        if (msg.messageType === 'narration') {
            const line = `[Narration]: ${cleanText}`;
            lines.push(line);
            sceneLines.push(line);
            continue;
        }

        if (!msg.character?.id) continue;

        const baseSpeaker = participantById.get(msg.character.id) || msg.character;
        // Use the transfigured appearance if present, otherwise fall back to the base character
        const speaker = msg.characterAppearance || baseSpeaker;
        const msgTimelineId = normalizeTimelineId(msg.timelineId);
        const isLocalProtagonist = Boolean(
            localProtagonistId &&
                baseSpeaker.id === localProtagonistId &&
                msgTimelineId === localProtagonistMaxTimelineId,
        );

        if (isLocalProtagonist) {
            // Context for the visible characters' reactions only: no appearance and no voice entry.
            lines.push(`[Off-screen POV]: ${cleanText}`);
            cameraLines.push(cleanText);
        } else {
            const speakerLabel = formatSceneCharacterName(baseSpeaker.name, msgTimelineId); // Keep original name for script clarity
            const expr = msg.characterExpression ? ` (expression: ${msg.characterExpression})` : '';
            const line = `[${speakerLabel}${expr}]: ${cleanText}`;
            lines.push(line);
            sceneLines.push(line);
            if (speaker.appearancePrompt) {
                appearances.add(`${speakerLabel} appearance: ${speaker.appearancePrompt}`);
            }
            if (speaker.voicePrompt) {
                voices.add(`${speakerLabel} voice: ${speaker.voicePrompt}`);
            }
        }
    }

    // On screen but silent in these messages: they still need an appearance entry, or the model invents their look.
    // Voices are only needed for characters who speak.
    for (const { character, timelineId } of visibleCharacters) {
        // Inherit the latest transfigured appearance from the turn's messages
        let appearanceChar = character;
        for (let i = turn.messages.length - 1; i >= 0; i--) {
            const m = turn.messages[i];
            if (
                isSceneActorMessage(m) &&
                m.character.id === character.id &&
                normalizeTimelineId(m.timelineId) === timelineId &&
                m.characterAppearance
            ) {
                appearanceChar = m.characterAppearance;
                break;
            }
        }
        if (!appearanceChar.appearancePrompt) continue;
        appearances.add(
            `${formatSceneCharacterName(character.name, timelineId)} appearance: ${appearanceChar.appearancePrompt}`,
        );
    }

    return {
        lines,
        transcript: lines.join('\n'),
        sceneLines,
        sceneTranscript: sceneLines.join('\n'),
        cameraBlock:
            cameraLines.length > 0
                ? `Camera character's turn (the cause of what the visible characters do next):\n${cameraLines.map((l) => `- ${l}`).join('\n')}`
                : '',
        appearanceBlock: Array.from(appearances).join('\n'),
        voiceBlock: Array.from(voices).join('\n'),
    };
}

function getTurnTriggerHistoryArrays(
    turn: TurnCluster,
    data: InteractionData,
): {
    characterIdArray: string[];
    textArray: string[];
    locationIdArray: (string | undefined)[];
    searchSpace: string;
} {
    const msgLocationMap = new Map<string, string>();
    for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
        for (const m of msgs) {
            msgLocationMap.set(m.id, locId);
        }
    }

    const sourceMessages = turn.rawHistorySlice?.length ? turn.rawHistorySlice : turn.messages;
    const characterIdArray: string[] = [];
    const textArray: string[] = [];
    const locArr: (string | undefined)[] = [];

    for (const msg of sourceMessages) {
        if (isObservableSceneMessage(msg)) {
            const cleanText = cleanObservableMessageText(msg);
            if (!cleanText) continue;
            characterIdArray.push(msg.character?.id || '');
            textArray.push(cleanText);
            locArr.push(msgLocationMap.get(msg.id));
        }
    }

    return {
        characterIdArray,
        textArray,
        locationIdArray: locArr,
        searchSpace: textArray.join('\n'),
    };
}

function getActiveTurnTransportsAndEvents(
    turn: TurnCluster,
    data: InteractionData,
    anchorCharacter: Character | undefined,
    anchorTimelineId?: number,
): { activeTransports: Transport[]; activeEvents: Event[] } {
    if (!anchorCharacter) {
        return { activeTransports: [], activeEvents: [] };
    }

    const currentLoc = getCurrentLocation(data, anchorCharacter, anchorTimelineId);
    const currentLocId = currentLoc?.id;
    const { characterIdArray, textArray, locationIdArray, searchSpace } =
        getTurnTriggerHistoryArrays(turn, data);
    const protagonistIds = data.protagonistIds || [];
    const combinationCache: CombinationCache = {};

    const activeTransports = (data.transports || []).filter((tr) => {
        const parkedLocId = getTransportCurrentLocationId(data, tr.id);
        if (currentLocId && parkedLocId && parkedLocId !== currentLocId) {
            return false;
        }
        return isEntityActiveWithCache(
            tr.regularExpressionActivationTriggers,
            tr.regularExpressionDeactivationTriggers,
            tr.regularExpressionExclusionActivationTriggers,
            tr.regularExpressionExclusionDeactivationTriggers,
            characterIdArray,
            textArray,
            anchorCharacter.id,
            protagonistIds,
            searchSpace,
            combinationCache,
        );
    });

    const effectiveContextSensitivity = getEffectiveCharacterStatistic(
        anchorCharacter,
        'contextSensitivity',
        data.profile,
    );

    const eventEvalResult = evaluateEventsForCharacter({
        events: data.events || [],
        characterIdArray,
        textArray,
        locationIdArray,
        selectedCharacterId: anchorCharacter.id,
        protagonistIds,
        currentLocationId: currentLocId,
        sensitivityMultiplier: effectiveContextSensitivity,
    });

    const seenEventIds = new Set<string>();
    const activeEvents: Event[] = [];
    for (const ev of [
        ...eventEvalResult.activeLeafEvents,
        ...eventEvalResult.newlyTriggeredEvents,
    ]) {
        if (!seenEventIds.has(ev.id)) {
            seenEventIds.add(ev.id);
            activeEvents.push(ev);
        }
    }

    return { activeTransports, activeEvents };
}

function inferMimeTypeFromDataOrUrl(input: string): string {
    if (input.startsWith('data:')) {
        const commaIdx = input.indexOf(',');
        if (commaIdx !== -1) {
            const mime = input.slice(5, commaIdx).split(';')[0];
            if (mime) return mime;
        }
    }
    const cleanPath = input.split('?')[0].toLowerCase();
    if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg';
    if (cleanPath.endsWith('.webp')) return 'image/webp';
    if (cleanPath.endsWith('.gif')) return 'image/gif';
    if (cleanPath.endsWith('.png')) return 'image/png';
    if (cleanPath.endsWith('.mp4')) return 'video/mp4';
    if (cleanPath.endsWith('.webm')) return 'video/webm';
    if (input.startsWith('/9j/')) return 'image/jpeg';
    if (input.startsWith('iVBOR')) return 'image/png';
    if (input.startsWith('UklGR')) return 'image/webp';
    if (input.startsWith('R0lGOD')) return 'image/gif';
    return 'image/png';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

async function resolveMediaAsDataUrl(
    urlOrData: string | null | undefined,
    signal?: AbortSignal,
): Promise<{ dataUrl: string; base64Data: string; mimeType: string } | null> {
    if (!urlOrData || typeof urlOrData !== 'string' || signal?.aborted) return null;

    if (urlOrData.startsWith('data:')) {
        const commaIdx = urlOrData.indexOf(',');
        if (commaIdx === -1) return null;
        const base64Data = urlOrData.slice(commaIdx + 1).trim();
        if (!base64Data) return null;
        const mimeType = inferMimeTypeFromDataOrUrl(urlOrData);
        return {
            dataUrl: `data:${mimeType};base64,${base64Data}`,
            base64Data,
            mimeType,
        };
    }

    if (
        !urlOrData.startsWith('http://') &&
        !urlOrData.startsWith('https://') &&
        !urlOrData.startsWith('/') &&
        !urlOrData.startsWith('blob:')
    ) {
        const mimeType = inferMimeTypeFromDataOrUrl(urlOrData);
        return {
            dataUrl: `data:${mimeType};base64,${urlOrData}`,
            base64Data: urlOrData,
            mimeType,
        };
    }

    try {
        const response = await fetch(urlOrData, { cache: 'no-store', signal });
        if (!response.ok || signal?.aborted) return null;

        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('application/json') || contentType.includes('text/plain')) {
            const json = await response.json().catch((error) => { console.warn('[SceneEngine] Could not read the JSON reply:', error); return null; });
            if (json && typeof json.base64 === 'string' && json.base64) {
                const rawB64 = json.base64.includes(',') ? json.base64.split(',')[1] : json.base64;
                const mimeType = inferMimeTypeFromDataOrUrl(
                    json.base64.startsWith('data:') ? json.base64 : urlOrData,
                );
                return {
                    dataUrl: `data:${mimeType};base64,${rawB64}`,
                    base64Data: rawB64,
                    mimeType,
                };
            }
            return null;
        }

        const buffer = await response.arrayBuffer();
        if (!buffer || buffer.byteLength === 0 || signal?.aborted) return null;

        const base64Data = arrayBufferToBase64(buffer);
        const mimeType =
            contentType.startsWith('image/') || contentType.startsWith('video/')
                ? contentType.split(';')[0].trim()
                : inferMimeTypeFromDataOrUrl(urlOrData);

        return {
            dataUrl: `data:${mimeType};base64,${base64Data}`,
            base64Data: base64Data,
            mimeType,
        };
    } catch (error) {
        console.debug('[SceneEngine] Using the fallback in resolveMediaAsDataUrl() after an error:', error);
        return null;
    }
}

function resolveSceneMediaUrlForEngine(fileOrUrl: string | undefined): string | null {
    if (!fileOrUrl) return null;
    if (
        fileOrUrl.startsWith('data:') ||
        fileOrUrl.startsWith('http://') ||
        fileOrUrl.startsWith('https://') ||
        fileOrUrl.startsWith('blob:')
    ) {
        return fileOrUrl;
    }
    return getSceneFileUrl(fileOrUrl) || null;
}

/** FNV-1a mapped to [0, 1): the same seed always gives the same number. */
function stableFraction(seed: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
        hash ^= seed.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0) / 0x1_0000_0000;
}

function selectActiveLocationImageFilename(
    location: Location,
    turnText: string,
    seed: string,
): string | null {
    if (!location.images || location.images.length === 0) return null;

    const regexTriggers = location.backgroundImageRegularExpressionActivationTriggers;
    if (regexTriggers && Object.keys(regexTriggers).length > 0 && turnText) {
        for (const [idxStr, pattern] of Object.entries(regexTriggers)) {
            if (!pattern) continue;
            try {
                const regex = new RegExp(pattern);
                if (regex.test(turnText)) {
                    const idx = Number(idxStr);
                    if (idx >= 0 && idx < location.images.length && location.images[idx]) {
                        return location.images[idx];
                    }
                }
            } catch (error) {
                /* ignore invalid regex */
                console.debug('[SceneEngine] Invalid location image pattern, skipping:', error);
            }
        }
    }

    const weights = location.backgroundImageWeights;
    if (weights && Object.keys(weights).length > 0) {
        const pool: { index: number; weight: number }[] = [];
        let totalWeight = 0;
        for (const [idxStr, w] of Object.entries(weights)) {
            const idx = Number(idxStr);
            if (idx >= 0 && idx < location.images.length && location.images[idx] && w > 0) {
                pool.push({ index: idx, weight: w });
                totalWeight += w;
            }
        }
        if (pool.length > 0 && totalWeight > 0) {
            // Seeded, so the background does not change from one scene of a session to the next.
            let randomValue = stableFraction(seed) * totalWeight;
            for (const entry of pool) {
                randomValue -= entry.weight;
                if (randomValue <= 0) return location.images[entry.index];
            }
            return location.images[pool[pool.length - 1].index];
        }
    }

    return location.images[0] ?? null;
}

function resolveLocationImageCandidateUrl(locationId: string, filename: string): string | null {
    if (!filename) return null;
    if (
        filename.startsWith('data:') ||
        filename.startsWith('http://') ||
        filename.startsWith('https://')
    ) {
        return filename;
    }
    return getLocationImageUrl(locationId, filename);
}

function resolveTransportImageCandidateUrl(transportId: string, filename: string): string | null {
    if (!filename) return null;
    if (
        filename.startsWith('data:') ||
        filename.startsWith('http://') ||
        filename.startsWith('https://')
    ) {
        return filename;
    }
    return getTransportImageUrl(transportId, filename);
}

function resolveEventImageCandidateUrl(eventId: string, filename: string): string | null {
    if (!filename) return null;
    if (
        filename.startsWith('data:') ||
        filename.startsWith('http://') ||
        filename.startsWith('https://')
    ) {
        return filename;
    }
    return getEventImageUrl(eventId, filename);
}

function resolveTurnNotSafeForWorkActionsByInstance(
    turn: TurnCluster,
    data: InteractionData,
    visibleInstances: readonly {
        charId: string;
        timelineId: number | undefined;
        instanceKey: string;
    }[],
): Map<string, string> {
    const resolved = new Map<string, string>();
    if (!notSafeForWorkEngine.getIsEnabled() || visibleInstances.length === 0) {
        return resolved;
    }

    const { messages, indexById, locationByMessageId } = getOrderedHistory(data);
    const turnEndIdx = indexById.get(turn.endMessageId);
    const slice = turnEndIdx !== undefined ? messages.slice(0, turnEndIdx + 1) : turn.messages;

    const activeLocationAction = new Map<
        string,
        { action: string; actorId: string; actorTimelineId?: number } | null
    >();
    const activeWhisperAction = new Map<string, string>();

    for (const msg of slice) {
        if (!isSceneActorMessage(msg)) continue;
        if (msg.messageType === 'whisper') {
            if (msg.characterNotSafeForWorkAction) {
                activeWhisperAction.set(msg.character.id, msg.characterNotSafeForWorkAction);
                for (const targetId of msg.targetCharacterIds || []) {
                    activeWhisperAction.set(targetId, msg.characterNotSafeForWorkAction);
                }
            } else {
                activeWhisperAction.delete(msg.character.id);
                for (const targetId of msg.targetCharacterIds || []) {
                    activeWhisperAction.delete(targetId);
                }
            }
        } else {
            const msgLocId =
                locationByMessageId.get(msg.id) ||
                getCurrentLocationId(data, msg.character, msg.timelineId) ||
                'global';
            if (msg.characterNotSafeForWorkAction) {
                activeLocationAction.set(msgLocId, {
                    action: msg.characterNotSafeForWorkAction,
                    actorId: msg.character.id,
                    actorTimelineId: msg.timelineId,
                });
                activeWhisperAction.delete(msg.character.id);
            } else {
                activeLocationAction.set(msgLocId, null);
                activeWhisperAction.delete(msg.character.id);
            }
        }
    }

    const participantById = new Map((data.participants || []).map((p) => [p.id, p]));

    for (const { charId, timelineId, instanceKey } of visibleInstances) {
        const whisperAct = activeWhisperAction.get(charId);
        if (whisperAct) {
            resolved.set(instanceKey, whisperAct);
            continue;
        }
        const charObj = participantById.get(charId);
        if (!charObj) continue;
        const charLocId = getCurrentLocationId(data, charObj, timelineId) || 'global';
        const locEntry = activeLocationAction.get(charLocId);
        if (!locEntry) continue;
        const actorChar = participantById.get(locEntry.actorId);
        if (actorChar) {
            const actorCurrentLocId =
                getCurrentLocationId(data, actorChar, locEntry.actorTimelineId) || 'global';
            if (actorCurrentLocId !== charLocId) continue;
        }
        resolved.set(instanceKey, locEntry.action);
    }

    return resolved;
}

async function resolveCharacterPortraitMedia(
    character: Character,
    expression?: string,
    notSafeForWorkAction?: string,
    isMultiplayerSession = false,
    signal?: AbortSignal,
): Promise<ResolvedMedia | null> {
    if (signal?.aborted) return null;

    const images = character.images;
    const neutralFilename = images?.neutral || 'neutral';
    const expr = expression || 'neutral';

    const candidates: string[] = [];
    const pushCandidate = (value?: string) => {
        if (value && !candidates.includes(value)) {
            candidates.push(value);
        }
    };

    if (notSafeForWorkAction) {
        pushCandidate(images?.[notSafeForWorkAction]);
    }
    pushCandidate(images?.[expr]);
    pushCandidate(images?.neutral);
    if (candidates.length === 0) {
        pushCandidate(expr);
    }

    const triedUrls = new Set<string>();
    for (const candidate of candidates) {
        if (signal?.aborted) return null;

        if (
            candidate.startsWith('data:') ||
            candidate.startsWith('http://') ||
            candidate.startsWith('https://')
        ) {
            if (triedUrls.has(candidate)) continue;
            triedUrls.add(candidate);
            const media = await resolveMediaAsDataUrl(candidate, signal);
            if (media) return media;
            continue;
        }

        const localUrl = await getCharacterImageUrlWithFallback(
            character.id,
            candidate,
            neutralFilename,
        );
        if (signal?.aborted) return null;
        if (localUrl && !triedUrls.has(localUrl)) {
            triedUrls.add(localUrl);
            const media = await resolveMediaAsDataUrl(localUrl, signal);
            if (media) return media;
        }

        if (isMultiplayerSession) {
            const mpUrl = await getMultiplayerCharacterImageUrlWithFallback(
                character.id,
                candidate,
                neutralFilename,
            );
            if (signal?.aborted) return null;
            if (mpUrl && !triedUrls.has(mpUrl)) {
                triedUrls.add(mpUrl);
                const media = await resolveMediaAsDataUrl(mpUrl, signal);
                if (media) return media;
            }
        }
    }

    return null;
}

async function extractLastVideoFrameAsDataUrl(
    videoUrl: string,
    signal?: AbortSignal,
): Promise<{ dataUrl: string; base64Data: string; mimeType: string } | null> {
    if (!videoUrl || signal?.aborted || typeof document === 'undefined') return null;

    return new Promise((resolve) => {
        const video = document.createElement('video');
        video.muted = true;
        video.preload = 'auto';
        video.playsInline = true;

        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        function onAbort() {
            finish(null);
        }
        function finish(
            result: { dataUrl: string; base64Data: string; mimeType: string } | null,
        ) {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            video.removeAttribute('src');
            video.load();
            if (!result && !signal?.aborted) {
                console.warn(
                    '[SceneEngine] Could not read the last frame of the previous video scene.',
                );
            }
            resolve(result);
        }

        timer = setTimeout(() => finish(null), 15000);
        signal?.addEventListener('abort', onAbort, { once: true });
        video.onerror = () => finish(null);
        video.onloadedmetadata = () => {
            const duration = Number.isFinite(video.duration) ? video.duration : 0;
            // Seeking to the exact end can return a blank frame, so stop slightly short of it.
            video.currentTime = Math.max(0.01, duration - 0.1);
        };
        video.onseeked = () => {
            try {
                const width = video.videoWidth;
                const height = video.videoHeight;
                if (!width || !height) {
                    finish(null);
                    return;
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    finish(null);
                    return;
                }
                ctx.drawImage(video, 0, 0, width, height);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
                finish({
                    dataUrl,
                    base64Data: dataUrl.slice(dataUrl.indexOf(',') + 1),
                    mimeType: 'image/jpeg',
                });
            } catch {
                finish(null); // Canvas read blocked (cross-origin video).
            }
        };

        video.src = videoUrl;
    });
}

// ─── Previous Scene Continuity ───────────────────────────────────────

function getOrderedHistory(data: InteractionData) {
    const locationByMessageId = new Map<string, string>();
    for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
        for (const m of msgs) locationByMessageId.set(m.id, locId);
    }
    const messages = Object.values(data.interactionHistories || {})
        .flat()
        .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    const indexById = new Map(messages.map((m, i) => [m.id, i]));
    return { messages, indexById, locationByMessageId };
}

/**
 * The latest scene that ends before this turn ends. An earlier part of the same turn counts: a turn lasts until the
 * protagonist speaks again, so several scenes can share its start.
 */
export function findPreviousScene(turn: TurnCluster, data: InteractionData): PreviousScene | null {
    const { messages, indexById, locationByMessageId } = getOrderedHistory(data);
    const turnEndIdx = indexById.get(turn.endMessageId);
    if (turnEndIdx === undefined) return null;

    let best: { scene: Scene; endMessageId: string; endIdx: number } | null = null;
    for (const [endMessageId, scene] of Object.entries(data.scenes || {})) {
        const endIdx = indexById.get(endMessageId);
        if (endIdx === undefined || endIdx >= turnEndIdx || !scene.file) continue;
        if (!best || endIdx > best.endIdx) best = { scene, endMessageId, endIdx };
    }
    if (!best) return null;

    const { scene, endMessageId, endIdx } = best;
    const locationId = locationByMessageId.get(endMessageId);
    const newMessages = turn.messages.filter((m) => (indexById.get(m.id) ?? -1) > endIdx);
    if (newMessages.length === 0) return null;

    const isSameLocation = newMessages.every((m) => locationByMessageId.get(m.id) === locationId);
    const isAdjacent = !messages
        .slice(endIdx + 1, indexById.get(newMessages[0].id))
        .some(
            (m) =>
                isObservableSceneMessage(m) &&
                cleanObservableMessageText(m).length > 0 &&
                locationByMessageId.get(m.id) === locationId,
        );

    return { scene, endMessageId, isSameLocation, isAdjacent };
}

/** Leaves out the messages of the turn that the previous scene already showed. */
function trimToNewMessages(turn: TurnCluster, previous: PreviousScene | null): TurnCluster {
    const idx = previous ? turn.messages.findIndex((m) => m.id === previous.endMessageId) : -1;
    const messages = turn.messages.slice(idx + 1);
    return idx === -1 || messages.length === 0
        ? turn
        : { ...turn, startMessageId: messages[0].id, messages };
}

async function resolveSceneLastFrame(
    scene: Scene,
    signal?: AbortSignal,
): Promise<ResolvedMedia | null> {
    const candidateUrl = resolveSceneMediaUrlForEngine(scene.file);
    if (!candidateUrl || signal?.aborted) return null;

    if (scene.type !== 'video') {
        const media = await resolveMediaAsDataUrl(candidateUrl, signal);
        if (!media && !signal?.aborted) {
            console.warn('[SceneEngine] Could not load the previous scene file:', scene.file);
        }
        return media;
    }

    if (candidateUrl.startsWith('data:') || candidateUrl.startsWith('blob:')) {
        return extractLastVideoFrameAsDataUrl(candidateUrl, signal);
    }

    // Fetch into a temporary same-origin Blob URL so <video> + canvas readback stays taint-free
    // without base64-inflating multi-megabyte MP4 buffers on the main thread.
    let tempObjectUrl: string | null = null;
    try {
        const response = await fetch(candidateUrl, { cache: 'no-store', signal });
        if (!response.ok || signal?.aborted) {
            if (!signal?.aborted) {
                console.warn('[SceneEngine] Could not load the previous scene file:', scene.file);
            }
            return null;
        }
        const blob = await response.blob();
        if (!blob || blob.size === 0 || signal?.aborted) return null;

        const videoBlob = blob.type.startsWith('video/')
            ? blob
            : new Blob([blob], { type: 'video/mp4' });
        tempObjectUrl = URL.createObjectURL(videoBlob);
        return await extractLastVideoFrameAsDataUrl(tempObjectUrl, signal);
    } catch {
        if (!signal?.aborted) {
            console.warn('[SceneEngine] Could not load the previous scene file:', scene.file);
        }
        return null;
    } finally {
        if (tempObjectUrl) {
            URL.revokeObjectURL(tempObjectUrl);
        }
    }
}

/** Speakers of the turn and others in the same location, without the active protagonist (the camera). */
function getVisibleCharacterInstances(turn: TurnCluster, data: InteractionData) {
    const localProtagonistId =
        useRuntimeStore.getState().localProtagonist?.id ?? data.protagonistIds?.[0];
    const localProtagonistMaxTimelineId = localProtagonistId
        ? getMaxCharacterTimelineId(data, localProtagonistId)
        : undefined;

    const instances: { charId: string; timelineId: number | undefined; instanceKey: string }[] = [];
    const seenInstanceKeys = new Set<string>();
    const add = (charId: string, timelineId: number | undefined) => {
        const instanceKey = getCharacterTimelineKey(charId, timelineId);
        if (seenInstanceKeys.has(instanceKey)) return;
        seenInstanceKeys.add(instanceKey);
        instances.push({ charId, timelineId, instanceKey });
    };

    for (const msg of turn.messages) {
        if (!isSceneActorMessage(msg) || cleanObservableMessageText(msg).length === 0) continue;
        const normTimeline = normalizeTimelineId(msg.timelineId);
        const isExactActiveProtagonist =
            Boolean(localProtagonistId && msg.character.id === localProtagonistId) &&
            normTimeline === localProtagonistMaxTimelineId;
        if (!isExactActiveProtagonist) add(msg.character.id, normTimeline);
    }

    const firstCharMsg = turn.messages.find(isSceneActorMessage);
    const anchorCharacter = firstCharMsg?.character || data.participants?.[0];
    if (anchorCharacter) {
        const anchorTimelineId = firstCharMsg
            ? normalizeTimelineId(firstCharMsg.timelineId)
            : getMaxCharacterTimelineId(data, anchorCharacter.id);
        const currentLocId = getCurrentLocationId(data, anchorCharacter, anchorTimelineId);
        for (const inst of getCharacterTimelineInstances(data)) {
            if (inst.isProtagonistInstance && inst.character.id === localProtagonistId) continue;
            if (
                currentLocId &&
                getCurrentLocationId(data, inst.character, inst.timelineId) !== currentLocId
            ) {
                continue;
            }
            add(inst.character.id, inst.timelineId);
        }
    }

    return instances;
}

/** A silent character stays in the scene when the decision model scores them at or above this. */
const SILENT_CHARACTER_IN_FRAME_THRESHOLD = 0.5;

interface SceneCharacterCandidate extends VisibleSceneCharacter {
    instanceKey: string;
}

/** Everyone the camera could see in this turn, as characters instead of ids: speakers and silent co-located characters. */
function resolveVisibleSceneCharacters(
    turn: TurnCluster,
    data: InteractionData,
): SceneCharacterCandidate[] {
    const participantById = new Map((data.participants || []).map((p) => [p.id, p]));
    return getVisibleCharacterInstances(turn, data).flatMap(
        ({ charId, timelineId, instanceKey }) => {
            const character = participantById.get(charId);
            return character ? [{ character, timelineId, instanceKey }] : [];
        },
    );
}

/** Instance keys of everyone who writes at least one observable message in this turn. */
function getSpeakerInstanceKeys(turn: TurnCluster): Set<string> {
    const keys = new Set<string>();
    for (const msg of turn.messages) {
        if (!isSceneActorMessage(msg) || cleanObservableMessageText(msg).length === 0) continue;
        keys.add(getCharacterTimelineKey(msg.character.id, normalizeTimelineId(msg.timelineId)));
    }
    return keys;
}

export async function collectTurnReferenceImages(
    turn: TurnCluster,
    data: InteractionData,
    allCharacters: Character[] = useRuntimeStore.getState().assets.characters,
    signal?: AbortSignal,
    previousFrame?: ResolvedMedia | null,
    /** Instances to leave out of the character references (silent characters judged not to be in the shot). */
    excludedInstanceKeys?: ReadonlySet<string>,
): Promise<SceneReferenceImage[]> {
    const profile = data.profile;
    const allowedEntityTypes = new Set(
        profile?.entityImageTypes ?? [
            'promptBlock',
            'context',
            'location',
            'character',
            'transport',
            'event',
        ],
    );

    const mpData = useRuntimeStore.getState().multiplayerData;
    const isMultiplayerSession = Boolean(
        mpData && (mpData.id === data.id || mpData.interactionDataIds?.includes(data.id)),
    );

    const references: SceneReferenceImage[] = [];
    const seenBase64 = new Set<string>();

    const pushUniqueReference = (
        label: string,
        entityType: SceneReferenceImage['entityType'],
        resolved: { dataUrl: string; base64Data: string; mimeType: string } | null,
    ) => {
        if (!resolved || !resolved.base64Data || seenBase64.has(resolved.base64Data)) return;
        seenBase64.add(resolved.base64Data);
        references.push({
            label,
            entityType,
            dataUrl: resolved.dataUrl,
            base64Data: resolved.base64Data,
            mimeType: resolved.mimeType,
        });
    };

    const participantById = new Map<string, Character>();
    for (const c of allCharacters || []) participantById.set(c.id, c);
    for (const p of data.participants || []) participantById.set(p.id, p);

    const firstCharMsg = turn.messages.find(isSceneActorMessage);
    const anchorCharacter =
        (firstCharMsg
            ? participantById.get(firstCharMsg.character.id) || firstCharMsg.character
            : undefined) || data.participants?.[0];
    const anchorTimelineId = firstCharMsg
        ? normalizeTimelineId(firstCharMsg.timelineId)
        : anchorCharacter && getMaxCharacterTimelineId(data, anchorCharacter.id);

    // 1. Location Reference Image
    const currentLoc = anchorCharacter
        ? getCurrentLocation(data, anchorCharacter, anchorTimelineId)
        : undefined;
    if (allowedEntityTypes.has('location') && currentLoc?.images?.length) {
        const turnPlainText = turn.messages
            .map(cleanObservableMessageText)
            .filter(Boolean)
            .join('\n');
        const selectedFilename = selectActiveLocationImageFilename(
            currentLoc,
            turnPlainText,
            `${data.id}:${currentLoc.id}`,
        );
        if (selectedFilename) {
            const candidateUrl = resolveLocationImageCandidateUrl(currentLoc.id, selectedFilename);
            const resolved = await resolveMediaAsDataUrl(candidateUrl, signal);
            pushUniqueReference(`Location '${currentLoc.name}'`, 'location', resolved);
        }
    }

    // ─── Previous Scene Consistency: sent along with the location image ───
    if (allowedEntityTypes.has('location')) {
        const previous = findPreviousScene(turn, data);
        if (previous?.isSameLocation && previous.isAdjacent) {
            const frame =
                previousFrame !== undefined
                    ? previousFrame
                    : await resolveSceneLastFrame(previous.scene, signal);
            pushUniqueReference(
                currentLoc
                    ? `Previous Scene in '${currentLoc.name}' (for video: start from this exact frame; for image: keep this exact setting and lighting while updating pose and expression for the new turn)`
                    : 'Previous Scene (for video: start from this exact frame; for image: keep this exact setting and lighting while updating pose and expression for the new turn)',
                'location',
                frame,
            );
        }
    }

    if (signal?.aborted) return references;

    // 2. Character Reference Images (Tracked per (character.id, timelineId) instance, excluding ONLY the active POV protagonist instance)
    if (allowedEntityTypes.has('character')) {
        const latestExpressionByInstanceKey = new Map<string, string>();
        for (const msg of turn.messages) {
            if (!isSceneActorMessage(msg) || !msg.characterExpression) continue;
            const instanceKey = getCharacterTimelineKey(
                msg.character.id,
                normalizeTimelineId(msg.timelineId),
            );
            latestExpressionByInstanceKey.set(instanceKey, msg.characterExpression);
        }

        const visibleInstances = getVisibleCharacterInstances(turn, data);
        const activeNsfwActionsByInstance = resolveTurnNotSafeForWorkActionsByInstance(
            turn,
            data,
            visibleInstances,
        );

        for (const { charId, timelineId, instanceKey } of visibleInstances) {
            if (signal?.aborted) break;
            if (excludedInstanceKeys?.has(instanceKey)) continue;

            const baseChar = participantById.get(charId);
            if (!baseChar || baseChar.doNotInjectCharacterImage) continue;

            // Inherit the latest transfigured appearance from the turn's messages
            let appearanceChar = baseChar;
            for (let i = turn.messages.length - 1; i >= 0; i--) {
                const m = turn.messages[i];
                if (
                    isSceneActorMessage(m) &&
                    m.character.id === charId &&
                    normalizeTimelineId(m.timelineId) === timelineId &&
                    m.characterAppearance
                ) {
                    appearanceChar = m.characterAppearance;
                    break;
                }
            }

            const expr = latestExpressionByInstanceKey.get(instanceKey) || 'neutral';
            const nsfwAct = activeNsfwActionsByInstance.get(instanceKey);
            const resolvedCharImage = await resolveCharacterPortraitMedia(
                appearanceChar,
                expr,
                nsfwAct,
                isMultiplayerSession,
                signal,
            );

            if (resolvedCharImage) {
                const exprUsed = latestExpressionByInstanceKey.get(instanceKey);
                const charLabel = formatSceneCharacterName(baseChar.name, timelineId);
                const label = exprUsed
                    ? `Character '${charLabel}' (${exprUsed})`
                    : `Character '${charLabel}'`;
                pushUniqueReference(label, 'character', resolvedCharImage);
            }
        }
    }

    if (signal?.aborted) return references;

    // 3. Transport & Event Reference Images
    if (
        (allowedEntityTypes.has('transport') || allowedEntityTypes.has('event')) &&
        anchorCharacter
    ) {
        const { activeTransports, activeEvents } = getActiveTurnTransportsAndEvents(
            turn,
            data,
            anchorCharacter,
            anchorTimelineId,
        );

        if (allowedEntityTypes.has('transport')) {
            for (const tr of activeTransports) {
                if (signal?.aborted) break;
                if (!tr.images || tr.images.length === 0) continue;
                let localIdx = 1;
                for (const filename of tr.images) {
                    if (signal?.aborted) break;
                    const candidateUrl = resolveTransportImageCandidateUrl(tr.id, filename);
                    const resolved = await resolveMediaAsDataUrl(candidateUrl, signal);
                    if (resolved) {
                        const label =
                            tr.images.length > 1
                                ? `Transport '${tr.name}' Image ${localIdx}`
                                : `Transport '${tr.name}'`;
                        pushUniqueReference(label, 'transport', resolved);
                        localIdx++;
                    }
                }
            }
        }

        if (allowedEntityTypes.has('event')) {
            for (const ev of activeEvents) {
                if (signal?.aborted) break;
                if (!ev.images || ev.images.length === 0) continue;
                let localIdx = 1;
                for (const filename of ev.images) {
                    if (signal?.aborted) break;
                    const candidateUrl = resolveEventImageCandidateUrl(ev.id, filename);
                    const resolved = await resolveMediaAsDataUrl(candidateUrl, signal);
                    if (resolved) {
                        const label = trOrEvLabel(ev.name, ev.images.length, localIdx);
                        pushUniqueReference(label, 'event', resolved);
                        localIdx++;
                    }
                }
            }
        }
    }

    if (signal?.aborted) return references;

    // 4. Turn Active Workspace Images (from fileHistories up to turn end)
    const lastTurnMsg = turn.messages[turn.messages.length - 1];
    const turnCutoff = lastTurnMsg?.lastUpdatedTimestamp ?? lastTurnMsg?.firstCreatedTimestamp;
    const scopedData: InteractionData =
        turnCutoff !== undefined && data.fileHistories
            ? {
                  ...data,
                  fileHistories: sliceFileHistoriesUpToTimestamp(data.fileHistories, turnCutoff, {
                      inclusive: true,
                  }),
              }
            : data;

    for (const activeFile of getActiveFiles(scopedData)) {
        if (signal?.aborted) break;
        if (isTextFileEntry(activeFile.path, activeFile.mimeType)) continue;
        const rawContent = await loadRawFileContent(activeFile.id);
        if (!rawContent || signal?.aborted) continue;
        const parsed = parseAttachmentDataUrl(
            rawContent,
            activeFile.path || `file_${activeFile.fileIndex}`,
        );
        if (parsed && parsed.isImage && parsed.base64Data) {
            pushUniqueReference(
                `Attached Image #${activeFile.fileIndex} '${activeFile.path}'`,
                'attachment',
                {
                    dataUrl: `data:${parsed.mimeType};base64,${parsed.base64Data}`,
                    base64Data: parsed.base64Data,
                    mimeType: parsed.mimeType,
                },
            );
        }
    }

    return references;
}

function trOrEvLabel(name: string, total: number, idx: number): string {
    return total > 1 ? `Event '${name}' Image ${idx}` : `Event '${name}'`;
}

function base64ToFile(base64OrDataUrl: string, filename: string, defaultMime: string): File {
    let base64 = base64OrDataUrl;
    let mime = defaultMime;
    if (base64OrDataUrl.startsWith('data:')) {
        const commaIdx = base64OrDataUrl.indexOf(',');
        if (commaIdx !== -1) {
            mime = base64OrDataUrl.slice(5, commaIdx).split(';')[0] || defaultMime;
            base64 = base64OrDataUrl.slice(commaIdx + 1);
        }
    }
    const byteString = atob(base64);
    const bytes = new Uint8Array(byteString.length);
    for (let i = 0; i < byteString.length; i++) {
        bytes[i] = byteString.charCodeAt(i);
    }
    return new File([bytes], filename, { type: mime });
}

async function persistMediaToSceneFile(
    rawMediaUrlOrBase64: string,
    extension: 'png' | 'mp4',
    defaultMime: string,
): Promise<string> {
    const targetName = `${uuidv4()}.${extension}`;

    // ─── Handle Local Blob URLs (Bypasses COEP/CORS) ───────────────
    if (rawMediaUrlOrBase64.startsWith('blob:')) {
        try {
            const response = await fetch(rawMediaUrlOrBase64);
            const blob = await response.blob();
            const fileObj = new File([blob], targetName, { type: blob.type || defaultMime });
            return await uploadSceneFile(fileObj);
        } catch (e) {
            console.error('[SceneEngine] Failed to convert blob to file:', e);
            return rawMediaUrlOrBase64;
        }
    }
    // ────────────────────────────────────────────────────────────────

    const isRemoteHttp =
        rawMediaUrlOrBase64.startsWith('http://') || rawMediaUrlOrBase64.startsWith('https://');
    const fileObj = isRemoteHttp
        ? await urlToFile(rawMediaUrlOrBase64, targetName)
        : base64ToFile(rawMediaUrlOrBase64, targetName, defaultMime);

    return fileObj ? await uploadSceneFile(fileObj) : rawMediaUrlOrBase64;
}

function syncStrategyUsageData(updatedMud: ModelUsageData | null): void {
    if (!updatedMud) return;
    useRuntimeStore.setState({ modelUsageData: updatedMud });
    saveRawModelUsageData(updatedMud).catch((error) => console.warn('[SceneEngine] Failed to save model usage data:', error));
}

async function runSceneDecisionRequest(
    request: DecisionRequest,
    metadata?: { numberOfMessages?: number; numberOfImages?: number },
) {
    const state = useRuntimeStore.getState();
    const activeStrategy = state.activeDecisionModelStrategy;
    if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
        try {
            const dmse = getDecisionModelStrategyEngine();
            dmse.setStrategy(activeStrategy);
            dmse.setRunningDecisionModels(state.runningDecisionModels);
            const res = await dmse.decide(request);
            if (
                typeof (dmse as { getModelUsageData?: () => ModelUsageData }).getModelUsageData ===
                'function'
            ) {
                syncStrategyUsageData(dmse.getModelUsageData());
            }
            return res;
        } catch {
            if (!getDecisionModelEngine().isReady()) {
                return null;
            }
        }
    }
    if (!getDecisionModelEngine().isReady()) return null;
    return getDecisionModelEngine().decide(request, metadata ? { metadata } : undefined);
}

// ─── Helpers: Turn Clustering ────────────────────────────────────────

export function groupMessagesIntoTurns(
    displayMessages: (TextMessage | NarrationMessage)[],
    protagonistIds: string[],
    allHistoryMessages?: HistoryMessage[],
): TurnCluster[] {
    const validDisplayMessages = (displayMessages || []).filter(isObservableSceneMessage);
    if (!validDisplayMessages.length) return [];

    const protagonistSet = new Set(protagonistIds || []);
    const maxTimelineByCharId = buildMaxTimelineMap(
        allHistoryMessages && allHistoryMessages.length > 0
            ? allHistoryMessages
            : validDisplayMessages,
    );

    const clusters: TurnCluster[] = [];
    let currentMessages: (TextMessage | NarrationMessage)[] = [];

    const pushCluster = (msgs: (TextMessage | NarrationMessage)[]) => {
        const startId = msgs[0].id;
        const endId = msgs[msgs.length - 1].id;
        const startIdx = allHistoryMessages?.findIndex((m) => m.id === startId) ?? -1;
        const endIdx = allHistoryMessages?.findIndex((m) => m.id === endId) ?? -1;
        const rawHistorySlice =
            allHistoryMessages && startIdx !== -1 && endIdx !== -1 && endIdx >= startIdx
                ? allHistoryMessages.slice(startIdx, endIdx + 1)
                : (msgs as HistoryMessage[]);
        clusters.push({
            startMessageId: startId,
            endMessageId: endId,
            messages: msgs,
            rawHistorySlice,
        });
    };

    for (const msg of validDisplayMessages) {
        const isProtagonistMsg =
            isSceneActorMessage(msg) &&
            protagonistSet.has(msg.character.id) &&
            normalizeTimelineId(msg.timelineId) === maxTimelineByCharId.get(msg.character.id);

        if (isProtagonistMsg && currentMessages.length > 0) {
            pushCluster(currentMessages);
            currentMessages = [msg];
        } else {
            currentMessages.push(msg);
        }
    }
    if (currentMessages.length > 0) {
        pushCluster(currentMessages);
    }

    return clusters;
}

export function findSceneForTurn(
    scenes: Record<string, Scene> | undefined,
    turn: TurnCluster,
): Scene | null {
    if (!scenes) return null;
    return (
        scenes[turn.endMessageId] ??
        Object.values(scenes).find((s) => s.startMessageId === turn.startMessageId) ??
        null
    );
}

// ─── Helpers: Active Capabilities & Cost Metrics ─────────────────────

export function hasActiveImageCapability(): boolean {
    const s = useRuntimeStore.getState();
    return Boolean(
        s.selectedImageGenerationModel ||
            s.activeImageGenerationModelStrategy?.imageGenerationModelIds.length,
    );
}

export function hasActiveVideoCapability(): boolean {
    const s = useRuntimeStore.getState();
    return Boolean(
        s.selectedVideoGenerationModel ||
            s.activeVideoGenerationModelStrategy?.videoGenerationModelIds.length,
    );
}

export function hasAnySceneGenerationCapability(): boolean {
    return hasActiveImageCapability() || hasActiveVideoCapability();
}

function computeImageCostMetrics(
    model: ImageGenerationModel | null,
    strategy: ImageGenerationModelStrategy | null,
    usageData: ModelUsageData | null,
    megapixels: number,
) {
    const estimatedCost =
        (model?.costPerImage ?? 0) +
        (model?.costPerMegapixel ?? 0) * megapixels +
        (model?.costPerOperation ?? 0);

    return {
        modelName: model?.name || 'Image Model',
        costTier: (model && strategy?.imageGenerationModelCostTiers?.[model.id]) ?? 0,
        estimatedCost,
        totalBudgetSpent: usageData?.totalImageGenerationModelBudgetSpent ?? 0,
        maximumBudget: strategy?.maximumBudget ?? 0,
    };
}

function computeVideoCostMetrics(
    model: VideoGenerationModel | null,
    strategy: VideoGenerationModelStrategy | null,
    usageData: ModelUsageData | null,
    megapixels: number,
    minDurationSec: number,
    maxDurationSec: number,
) {
    const costPerSecondRate =
        (model?.costPerSecond ?? 0) + (model?.costPerMegapixelSecond ?? 0) * megapixels;

    return {
        modelName: model?.name || 'Video Model',
        costTier: (model && strategy?.videoGenerationModelCostTiers?.[model.id]) ?? 0,
        costPerSecondRate,
        minVideoCost: costPerSecondRate * Math.ceil(minDurationSec),
        maxVideoCost: costPerSecondRate * Math.ceil(maxDurationSec),
        totalBudgetSpent: usageData?.totalVideoGenerationModelBudgetSpent ?? 0,
        maximumBudget: strategy?.maximumBudget ?? 0,
    };
}

// ─── Helpers: Stem-Based State Change & Pacing Analysis ──────────────

function analyzeSegmentStems(segmentText: string) {
    const stems = getStemmedContentWords(segmentText);
    let fastCount = 0;
    let slowCount = 0;
    let audioCount = 0;

    for (const s of stems) {
        if (FAST_PACING_STEMS.has(s)) {
            fastCount++;
        } else if (SLOW_PACING_STEMS.has(s)) {
            slowCount++;
        } else if (AUDIO_ACTION_STEMS.has(s) || DIALOGUE_STEMS.has(s)) {
            audioCount++;
        }
    }

    return {
        hasStateChange: fastCount + slowCount + audioCount > 0,
        fastCount,
        slowCount,
        audioCount,
        isParallel: PARALLEL_CLAUSE_REGEX.test(segmentText),
    };
}

export function evaluateTurnTextStateChangesAndPacing(turn: TurnCluster): {
    maxSequentialStateChangesPerEntity: number;
    shouldUseVideo: boolean;
    durationFactor: number;
} {
    const sequentialChangesByEntity: Record<string, number> = {};
    let totalFastWeight = 0;
    let totalSlowWeight = 0;
    let totalAudioWeight = 0;

    for (const msg of turn.messages) {
        if (!isObservableSceneMessage(msg)) continue;
        const cleanText = cleanObservableMessageText(msg);
        if (!cleanText) continue;

        const entityKey =
            msg.messageType === 'narration'
                ? '__narrator_environment__'
                : msg.character?.id
                  ? getCharacterTimelineKey(msg.character.id, msg.timelineId)
                  : '__unknown_entity__';

        const sentenceSegments = filterMeaningfulFormatSegments(
            splitSegmentsPerSentence(cleanText, detectFormatSegments(cleanText)),
        );

        let entityActiveInCurrentStep = false;

        for (const seg of sentenceSegments) {
            const inner = seg.innerText.trim();
            const analysis = analyzeSegmentStems(inner);
            if (!analysis.hasStateChange) continue;

            totalFastWeight += analysis.fastCount;
            totalSlowWeight += analysis.slowCount;
            totalAudioWeight += analysis.audioCount;

            if (analysis.isParallel && entityActiveInCurrentStep) {
                continue;
            }

            sequentialChangesByEntity[entityKey] = (sequentialChangesByEntity[entityKey] || 0) + 1;
            entityActiveInCurrentStep = true;
        }
    }

    const counts = Object.values(sequentialChangesByEntity);
    const maxSequentialStateChangesPerEntity = counts.length > 0 ? Math.max(...counts) : 0;

    const totalModifiers = totalFastWeight + totalSlowWeight + totalAudioWeight;
    const durationFactor =
        totalModifiers > 0
            ? (totalSlowWeight * 1.0 + totalAudioWeight * 0.5) / totalModifiers
            : 0.5;

    return {
        maxSequentialStateChangesPerEntity,
        shouldUseVideo: maxSequentialStateChangesPerEntity > 1,
        durationFactor,
    };
}

// ─── Main Scene Engine ───────────────────────────────────────────────

class SceneEngine {
    private isEnabled = false;
    private isGeneratingScene = false;
    private activeGenerationCount = 0;
    private sceneStatusText = '';
    private listeners = new Set<() => void>();

    public setIsEnabled(enabled: boolean): void {
        if (this.isEnabled === enabled) return;
        this.isEnabled = enabled;
        for (const l of this.listeners) l();
    }

    public getIsEnabled(): boolean {
        return this.isEnabled;
    }

    public subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    public getIsGeneratingScene(): boolean {
        return this.isGeneratingScene;
    }

    public getSceneStatusText(): string {
        return this.sceneStatusText;
    }

    private setStatus(isGenerating: boolean, statusText = ''): void {
        if (this.isGeneratingScene === isGenerating && this.sceneStatusText === statusText) {
            return;
        }
        this.isGeneratingScene = isGenerating;
        this.sceneStatusText = statusText;
        for (const l of this.listeners) l();
    }

    private async predictDurationFactorWithDecisionModel(
        stateContext: string,
        minSec: number,
        maxSec: number,
        fallbackFactor: number,
        signal?: AbortSignal,
    ): Promise<number> {
        if (!getDecisionModelEngine().isReady() || signal?.aborted) return fallbackFactor;

        try {
            const res = await runSceneDecisionRequest({
                state: stateContext,
                signal,
                questions: {
                    duration: {
                        type: 'noul',
                        instructions: `Determine the normalized video length (0.0 to 1.0) for this conversation turn (where 0 = shortest duration ${minSec}s and 1 = longest duration ${maxSec}s).`,
                        trueDescription: `Longest video duration (${maxSec}s) for slow-paced or multi-step turn`,
                        falseDescription: `Shortest video duration (${minSec}s) for fast or brief turn`,
                    },
                },
            });
            const ans = res?.answers?.duration;
            if (ans && ans.type === 'noul' && Number.isFinite(ans.noul)) {
                return ans.noul;
            }
        } catch (e) {
            console.warn('[SceneEngine] Decision model duration query failed, using stem pacing:', e);
        }

        return fallbackFactor;
    }

    /**
     * Of the characters who are in the location but say nothing in these messages, keeps the ones the decision model
     * judges to be in the shot. Without a ready decision model, or when it fails, every candidate is kept.
     */
    private async selectSilentCharactersInFrame(
        candidates: SceneCharacterCandidate[],
        turn: TurnCluster,
        data: InteractionData,
        previousSceneText: string | undefined,
        signal?: AbortSignal,
    ): Promise<SceneCharacterCandidate[]> {
        if (candidates.length === 0) return [];

        if (!getDecisionModelEngine().isReady() || signal?.aborted) return candidates;

        const profile = data.profile;
        const storeState = useRuntimeStore.getState();
        const localProtagonistId =
            storeState.localProtagonist?.id ?? data.protagonistIds?.[0] ?? null;
        const localProtagonistMaxTimelineId = localProtagonistId
            ? getMaxCharacterTimelineId(data, localProtagonistId)
            : undefined;

        const { sceneTranscript, cameraBlock } = buildObservableTurnData(
            turn,
            data.participants || [],
            localProtagonistId,
            localProtagonistMaxTimelineId,
        );

        const firstCharMsg = turn.messages.find(isSceneActorMessage);
        const anchor = firstCharMsg?.character ?? data.participants?.[0];
        const location = anchor
            ? getCurrentLocation(data, anchor, firstCharMsg ? normalizeTimelineId(firstCharMsg.timelineId) : getMaxCharacterTimelineId(data, anchor.id))
            : undefined;
        const previousShot = previousSceneText
            ? stripScenePositivePrefix(previousSceneText, profile?.scenePositivePrompt)
            : '';

        const labels = candidates.map((c) =>
            formatSceneCharacterName(c.character.name, c.timelineId),
        );
        const state = [
            location
                ? `Setting (${location.name}): ${location.text || location.description || location.name}`
                : '',
            previousShot ? `Previous shot:\n${previousShot}` : '',
            cameraBlock,
            `Messages of this shot:\n${sceneTranscript || '(none)'}`,
            `Characters in the same location who say nothing in these messages:\n${labels.map((l) => `- ${l}`).join('\n')}`,
        ]
            .filter(Boolean)
            .join('\n\n');

        const questions: Record<
            string,
            {
                type: 'noul';
                instructions: string;
                trueDescription: string;
                falseDescription: string;
            }
        > = {};
        labels.forEach((label, i) => {
            questions[`c${i}`] = {
                type: 'noul',
                instructions: `Is ${label} inside the camera's view during this shot? The camera is the POV character's eyes. A character who was in the previous shot, or who is simply in the setting, stays in view unless the messages or the previous shot show them leaving, going out of view or being somewhere else.`,
                trueDescription: `${label} is in front of the camera during this shot`,
                falseDescription: `${label} has left, is out of view, or is not part of this shot`,
            };
        });

        try {
            const res = await runSceneDecisionRequest(
                { state, signal, questions },
                { numberOfMessages: turn.messages.length },
            );
            if (signal?.aborted) return candidates;
            return candidates.filter((_, i) => {
                const answer = res?.answers?.[`c${i}`];
                // No usable answer (decision unavailable, refusal, truncated state): keep the character.
                return answer?.type === 'noul'
                    ? answer.noul >= SILENT_CHARACTER_IN_FRAME_THRESHOLD
                    : true;
            });
        } catch (e) {
            if (!signal?.aborted) {
                console.warn(
                    '[SceneEngine] Decision model could not judge who is in frame, keeping everyone:',
                    e,
                );
            }
            return candidates;
        }
    }

    public async synthesizeObservableScenePrompt(
        turn: TurnCluster,
        data: InteractionData,
        signal?: AbortSignal,
        referenceImages: SceneReferenceImage[] = [],
        modality: 'image' | 'video' = 'image',
        durationSeconds?: number,
        previousSceneText?: string,
        /** Silent on-screen characters to describe. Left undefined, every co-located character is described. */
        silentVisibleCharacters?: VisibleSceneCharacter[],
    ): Promise<string> {
        if (signal?.aborted) return '';

        const profile = data.profile;
        const storeState = useRuntimeStore.getState();
        const localProtagonistId =
            storeState.localProtagonist?.id ?? data.protagonistIds?.[0] ?? null;
        const localProtagonistMaxTimelineId = localProtagonistId
            ? getMaxCharacterTimelineId(data, localProtagonistId)
            : undefined;

        const visibleCharacters =
            silentVisibleCharacters ?? resolveVisibleSceneCharacters(turn, data);
        const {
            lines,
            transcript,
            sceneLines,
            sceneTranscript,
            cameraBlock,
            appearanceBlock,
            voiceBlock,
        } = buildObservableTurnData(
            turn,
            data.participants || [],
            localProtagonistId,
            localProtagonistMaxTimelineId,
            visibleCharacters,
        );
        if (!sceneTranscript) return '';

        const firstCharMsg = turn.messages.find(isSceneActorMessage);
        const firstSpeaker = firstCharMsg?.character || data.participants?.[0];
        const firstSpeakerTimeline = firstCharMsg
            ? normalizeTimelineId(firstCharMsg.timelineId)
            : firstSpeaker && getMaxCharacterTimelineId(data, firstSpeaker.id);
        const currentLoc = firstSpeaker
            ? getCurrentLocation(data, firstSpeaker, firstSpeakerTimeline)
            : undefined;
        const locationDesc = currentLoc
            ? `Setting (${currentLoc.name}): ${currentLoc.text || currentLoc.description || currentLoc.name}`
            : '';

        const { activeTransports, activeEvents } = getActiveTurnTransportsAndEvents(
            turn,
            data,
            firstSpeaker,
            firstSpeakerTimeline,
        );

        const transportsBlock =
            activeTransports.length > 0
                ? `Active Transports:\n${activeTransports
                      .map((tr) => `- ${tr.name}${tr.description ? `: ${tr.description}` : ''}`)
                      .join('\n')}`
                : '';

        const eventsBlock =
            activeEvents.length > 0
                ? `Active Events:\n${activeEvents
                      .map((ev) => `- ${ev.name}: ${ev.text || ev.description || ev.name}`)
                      .join('\n')}`
                : '';

        const referenceImageIndexBlock =
            referenceImages.length > 0
                ? `Visual Reference Images:\n${referenceImages
                      .map((ref, idx) => `Image ${idx + 1} - ${ref.label}`)
                      .join('\n')}`
                : '';

        const previousSceneBody = previousSceneText
            ? stripScenePositivePrefix(previousSceneText, profile?.scenePositivePrompt)
            : '';
        const previousSceneBlock = previousSceneBody
            ? modality === 'video'
                ? `Previous Scene Prompt (begin the shot from the ending state shown in the Opening Frame reference image before moving into the new turn's actions, and keep the exact same setting details, speaker tags, and voice descriptions for returning characters):\n${previousSceneBody}`
                : `Previous Scene Prompt (keep the exact same setting details, lighting, and character outfit/appearance from the Previous Scene reference image, but update the character's pose, expression, and camera framing to show the most expressive moment of the new turn):\n${previousSceneBody}`
            : '';

        const baseSystemPrompt =
            modality === 'video'
                ? DEFAULT_VIDEO_SCENE_SUMMARY_SYSTEM_PROMPT
                : DEFAULT_IMAGE_SCENE_SUMMARY_SYSTEM_PROMPT;

        const customInstructions = (
            modality === 'video' ? profile?.sceneVideoInstructions : profile?.sceneImageInstructions
        )?.trim();

        const systemPrompt = customInstructions || baseSystemPrompt;
        const closingInstruction =
            modality === 'video'
                ? 'Write the complete exterior-only visual and auditory video scene description covering the entire turn in sequence:'
                : 'Write the exterior-only static anime keyframe illustration description for this turn:';

        const povCharacter =
            (data.participants || []).find((p) => p.id === localProtagonistId) ??
            storeState.localProtagonist;
        const povBlock = povCharacter
            ? `Camera (POV character): ${formatSceneCharacterName(povCharacter.name, localProtagonistMaxTimelineId)}`
            : '';
        const shotLengthBlock =
            modality === 'video' && durationSeconds ? `Shot length: ${durationSeconds} seconds` : '';

        const userPrompt = [
            povBlock,
            shotLengthBlock,
            locationDesc,
            transportsBlock,
            eventsBlock,
            appearanceBlock,
            modality === 'video' ? voiceBlock : '',
            referenceImageIndexBlock,
            previousSceneBlock,
            cameraBlock,
            `Observable Conversation Turn (${sceneLines.length} message${sceneLines.length !== 1 ? 's' : ''}):\n${sceneTranscript}`,
            closingInstruction,
        ]
            .filter(Boolean)
            .join('\n\n');

        const dynamicMaxTokens = Math.min(
            2048,
            Math.max(512, Math.ceil(transcript.length / 3) + lines.length * 128),
        );

        const imageDataPayload =
            referenceImages.length > 0
                ? referenceImages.map((ref, idx) => ({ id: idx + 1, data: ref.base64Data }))
                : undefined;

        let synthesized = '';
        try {
            const state = useRuntimeStore.getState();

            const requestBody: Record<string, unknown> = {
                prompt: `${systemPrompt}\n\n${userPrompt}`,
                n_predict: dynamicMaxTokens,
                temperature: 0.4,
                stop: ['\n\n\n', '<think>'],
                thinking_level: 0,
                ...(imageDataPayload ? { image_data: imageDataPayload } : {}),
            };

            if (state.activeLanguageModelStrategy) {
                try {
                    const res = await getLanguageModelStrategyEngine().generateCompletion(
                        requestBody,
                        signal,
                        {
                            numberOfMessages: lines.length,
                            numberOfImages: referenceImages.length,
                        },
                    );
                    synthesized = res.text;
                } catch {
                    if (state.selectedLanguageModel) {
                        const lmEngine = getLanguageModelEngine();
                        lmEngine.setRunningModels(state.runningLanguageModels);
                        lmEngine.setContext(state.selectedLanguageModel);
                        const res = await lmEngine.generateCompletion(requestBody, signal);
                        synthesized = res.text;
                    }
                }
            } else if (state.selectedLanguageModel) {
                const lmEngine = getLanguageModelEngine();
                lmEngine.setRunningModels(state.runningLanguageModels);
                lmEngine.setContext(state.selectedLanguageModel);
                const res = await lmEngine.generateCompletion(requestBody, signal);
                synthesized = res.text;
            }
        } catch (e) {
            if (!signal?.aborted) {
                console.warn('[SceneEngine] LLM scene synthesis fallback triggered:', e);
            }
        }

        if (signal?.aborted) return '';

        const fallbackPrompt = [
            modality === 'video' ? 'Eye-level anime scene.' : 'Eye-level anime illustration.',
            locationDesc,
            appearanceBlock,
            ...sceneLines,
        ]
            .filter(Boolean)
            .join('\n');

        const cleanedSummary = cleanObservableTextString(synthesized || '') || fallbackPrompt;
        const positivePrefix = profile?.scenePositivePrompt?.trim();
        return positivePrefix ? `${positivePrefix}, ${cleanedSummary}` : cleanedSummary;
    }

    public async decideSceneRoute(
        turn: TurnCluster,
        sceneText: string,
        data: InteractionData,
        signal?: AbortSignal,
        inputReferences?: string[],
    ): Promise<{ modality: 'image' | 'video'; durationSeconds: number }> {
        const profile = data.profile;
        const minSec = (profile?.sceneVideoMinimumDurationMs ?? 1000) / 1000;
        const maxSec = (profile?.sceneVideoMaximumDurationMs ?? 10000) / 1000;

        const imgWidth = profile?.sceneImageWidth ?? 1280;
        const imgHeight = profile?.sceneImageHeight ?? 720;
        const imgMegapixels = (imgWidth * imgHeight) / 1_000_000;

        const vidWidth = profile?.sceneVideoWidth ?? 854;
        const vidHeight = profile?.sceneVideoHeight ?? 480;
        const vidMegapixels = (vidWidth * vidHeight) / 1_000_000;

        const hasImage = hasActiveImageCapability();
        const hasVideo = hasActiveVideoCapability();
        const isDmReady = getDecisionModelEngine().isReady();

        const storeState = useRuntimeStore.getState();
        const localProtagonistId =
            storeState.localProtagonist?.id ?? data.protagonistIds?.[0] ?? null;
        const localProtagonistMaxTimelineId = localProtagonistId
            ? getMaxCharacterTimelineId(data, localProtagonistId)
            : undefined;

        const { transcript } = buildObservableTurnData(
            turn,
            data.participants || [],
            localProtagonistId,
            localProtagonistMaxTimelineId,
        );
        const summaryOrTranscript = sceneText || transcript;
        const textAnalysis = evaluateTurnTextStateChangesAndPacing(turn);

        // 1. Image Only Active
        if (hasImage && !hasVideo) {
            return { modality: 'image', durationSeconds: Math.ceil(minSec) };
        }

        // 2. Video Only Active
        if (hasVideo && !hasImage) {
            const u = await this.predictDurationFactorWithDecisionModel(
                `Observable Scene:\n${summaryOrTranscript}\n\nConversation Turn Messages:\n${transcript}`,
                minSec,
                maxSec,
                textAnalysis.durationFactor,
                signal,
            );
            return {
                modality: 'video',
                durationSeconds: Math.ceil(minSec + u * (maxSec - minSec)),
            };
        }

        // 3. Both Active + Decision System Ready
        if (hasImage && hasVideo && isDmReady && !signal?.aborted) {
            const state = useRuntimeStore.getState();
            const requestMetadata = {
                numberOfMessages: turn.messages.length,
                numberOfImages: inputReferences?.length ?? 0,
            };

            let candidateImageModel = state.selectedImageGenerationModel;
            if (!candidateImageModel && state.activeImageGenerationModelStrategy) {
                try {
                    const imgSelection = await getImageGenerationModelStrategyEngine()
                        .selectImageGenerationModelForRequest(
                            {
                                positivePrompt: summaryOrTranscript,
                                width: imgWidth,
                                height: imgHeight,
                                ...(inputReferences?.length ? { inputReferences } : {}),
                            },
                            requestMetadata,
                        )
                        .catch((error) => { console.warn('[SceneEngine] Image model selection failed:', error); return null; });
                    candidateImageModel = imgSelection?.model ?? null;
                } catch {
                    candidateImageModel = null;
                }
            }

            let candidateVideoModel = state.selectedVideoGenerationModel;
            if (!candidateVideoModel && state.activeVideoGenerationModelStrategy) {
                try {
                    const vidSelection = await getVideoGenerationModelStrategyEngine()
                        .selectVideoGenerationModelForRequest(
                            {
                                positivePrompt: summaryOrTranscript,
                                width: vidWidth,
                                height: vidHeight,
                                ...(inputReferences?.length ? { inputReferences } : {}),
                            },
                            requestMetadata,
                        )
                        .catch((error) => { console.warn('[SceneEngine] Video model selection failed:', error); return null; });
                    candidateVideoModel = vidSelection?.model ?? null;
                } catch {
                    candidateVideoModel = null;
                }
            }

            const imgCosts = computeImageCostMetrics(
                candidateImageModel,
                state.activeImageGenerationModelStrategy,
                state.modelUsageData,
                imgMegapixels,
            );
            const vidCosts = computeVideoCostMetrics(
                candidateVideoModel,
                state.activeVideoGenerationModelStrategy,
                state.modelUsageData,
                vidMegapixels,
                minSec,
                maxSec,
            );

            const u = await this.predictDurationFactorWithDecisionModel(
                [
                    `Observable Scene Summary:\n${summaryOrTranscript}`,
                    `Conversation Turn Messages:\n${transcript}`,
                    `Video Duration Range: minimum = ${minSec}s (0.0), maximum = ${maxSec}s (1.0)`,
                    `Video Cost Range (${vidWidth}x${vidHeight}): minCost = $${vidCosts.minVideoCost.toFixed(4)}, maxCost = $${vidCosts.maxVideoCost.toFixed(4)}, costTier = ${vidCosts.costTier}`,
                ].join('\n\n'),
                minSec,
                maxSec,
                textAnalysis.durationFactor,
                signal,
            );

            const durationSeconds = Math.ceil(minSec + u * (maxSec - minSec));
            const projectedVideoCost = vidCosts.costPerSecondRate * durationSeconds;

            try {
                const choiceRes = await runSceneDecisionRequest(
                    {
                        state: [
                            `Observable Scene Summary:\n${summaryOrTranscript}`,
                            `Conversation Turn Messages:\n${transcript}`,
                            `Image Metrics (${imgWidth}x${imgHeight}): model = ${imgCosts.modelName}, costTier = ${imgCosts.costTier}, totalCost = $${imgCosts.estimatedCost.toFixed(4)}, budget = $${imgCosts.totalBudgetSpent.toFixed(4)}/$${imgCosts.maximumBudget.toFixed(2)}`,
                            `Video Metrics (${vidWidth}x${vidHeight}): model = ${vidCosts.modelName}, costTier = ${vidCosts.costTier}, duration = ${durationSeconds}s, totalCost = $${projectedVideoCost.toFixed(4)} (min $${vidCosts.minVideoCost.toFixed(4)}, max $${vidCosts.maxVideoCost.toFixed(4)}), budget = $${vidCosts.totalBudgetSpent.toFixed(4)}/$${vidCosts.maximumBudget.toFixed(2)}`,
                        ].join('\n\n'),
                        signal,
                        questions: {
                            modality: {
                                type: 'choice',
                                instructions:
                                    'Based on the conversation turn messages, cost tiers, and total generation costs (including minimum, maximum, and duration-adjusted video cost), should this turn use an image or a video?',
                                criteria: {
                                    image: `Static scene image (${imgWidth}x${imgHeight}, cost tier ${imgCosts.costTier}, total cost $${imgCosts.estimatedCost.toFixed(4)})`,
                                    video: `${durationSeconds}s animated video scene (${vidWidth}x${vidHeight}, cost tier ${vidCosts.costTier}, total cost $${projectedVideoCost.toFixed(4)}, range $${vidCosts.minVideoCost.toFixed(4)}-$${vidCosts.maxVideoCost.toFixed(4)})`,
                                },
                            },
                        },
                    },
                    requestMetadata,
                );

                const choiceAns = choiceRes?.answers?.modality;
                if (
                    choiceAns &&
                    choiceAns.type === 'choice' &&
                    (choiceAns.choice === 'video' || choiceAns.choice === 'image')
                ) {
                    return { modality: choiceAns.choice, durationSeconds };
                }
            } catch (e) {
                console.warn(
                    '[SceneEngine] Decision model modality choice failed, falling back to stem heuristic:',
                    e,
                );
            }
        }

        // 4. Both Active + Decision Model NOT Used (Stem State-Change & Pacing Heuristic)
        return {
            modality: textAnalysis.shouldUseVideo ? 'video' : 'image',
            durationSeconds: Math.ceil(minSec + textAnalysis.durationFactor * (maxSec - minSec)),
        };
    }

    private async executeVideoGeneration(
        req: VideoRequest,
        messageCount: number,
        imageCount: number,
        signal?: AbortSignal,
    ): Promise<{ videoUrl?: string; error?: string; warnings?: string[] }> {
        const state = useRuntimeStore.getState();
        const runningVideoModels = state.runningVideoGenerationModels;

        const callbacks = {
            onProgress: (status: string) => {
                if (!signal?.aborted && this.activeGenerationCount > 0) {
                    this.setStatus(true, status);
                }
            },
        };

        if (state.activeVideoGenerationModelStrategy) {
            try {
                const stratEngine = getVideoGenerationModelStrategyEngine();
                stratEngine.setStrategy(state.activeVideoGenerationModelStrategy);
                stratEngine.setRunningVideoGenerationModels(runningVideoModels);
                const res = await stratEngine.generate(req, signal, callbacks, {
                    numberOfMessages: messageCount,
                    numberOfImages: imageCount,
                });
                syncStrategyUsageData(stratEngine.getModelUsageData());
                return {
                    videoUrl: res.videoUrl,
                    error: res.error,
                    warnings: (res as { warnings?: string[] }).warnings,
                };
            } catch (e) {
                if (!state.selectedVideoGenerationModel) {
                    return {
                        error:
                            e instanceof Error
                                ? e.message
                                : 'Video generation strategy engine is not initialized.',
                    };
                }
            }
        }

        if (state.selectedVideoGenerationModel) {
            const engine = getVideoGenerationModelEngine();
            engine.setRunningModels(runningVideoModels);
            engine.setContext(state.selectedVideoGenerationModel);
            const res = await engine.generate(req, signal, callbacks);
            return { videoUrl: res.videoUrl, error: res.error, warnings: res.warnings };
        }

        return { error: 'No active video generation model or strategy configured.' };
    }

    private async executeImageGeneration(
        req: ImageRequest,
        messageCount: number,
        imageCount: number,
        signal?: AbortSignal,
    ): Promise<{ imageUrl?: string; error?: string }> {
        const state = useRuntimeStore.getState();
        const runningImageModels = state.runningImageGenerationModels;

        const callbacks = {
            onProgress: (status: string) => {
                if (!signal?.aborted && this.activeGenerationCount > 0) {
                    this.setStatus(true, status);
                }
            },
        };

        if (state.activeImageGenerationModelStrategy) {
            try {
                const stratEngine = getImageGenerationModelStrategyEngine();
                stratEngine.setStrategy(state.activeImageGenerationModelStrategy);
                stratEngine.setRunningImageGenerationModels(runningImageModels);
                const res = await stratEngine.generate(req, signal, callbacks, {
                    numberOfMessages: messageCount,
                    numberOfImages: imageCount,
                });
                syncStrategyUsageData(stratEngine.getModelUsageData());
                return { imageUrl: res.images?.[0], error: res.error };
            } catch (e) {
                if (!state.selectedImageGenerationModel) {
                    return {
                        error:
                            e instanceof Error
                                ? e.message
                                : 'Image generation strategy engine is not initialized.',
                    };
                }
            }
        }

        if (state.selectedImageGenerationModel) {
            const engine = getImageGenerationModelEngine();
            engine.setRunningModels(runningImageModels);
            engine.setContext(state.selectedImageGenerationModel);
            const res = await engine.generate(req, signal, callbacks);
            return { imageUrl: res.images?.[0], error: res.error };
        }

        return { error: 'No active image generation model or strategy configured.' };
    }

    public async generateSceneForLatestTurn(
        data: InteractionData,
        allCharacters: Character[] = useRuntimeStore.getState().assets.characters,
        signal?: AbortSignal,
        options?: SceneGenerationOptions,
    ): Promise<SceneGenerationResult | null> {
        if (!hasAnySceneGenerationCapability() || signal?.aborted) return null;
        const allMessages = Object.values(data.interactionHistories || {})
            .flat()
            .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
        const displayMessages = allMessages.filter(isObservableSceneMessage);
        const turns = groupMessagesIntoTurns(
            displayMessages,
            data.protagonistIds || [],
            allMessages,
        );
        return turns.length > 0
            ? this.generateSceneForTurn(
                  turns[turns.length - 1],
                  data,
                  allCharacters,
                  signal,
                  options,
              )
            : null;
    }

    public async generateSceneForTurn(
        turn: TurnCluster,
        data: InteractionData,
        allCharacters: Character[] = useRuntimeStore.getState().assets.characters,
        signal?: AbortSignal,
        options?: SceneGenerationOptions,
    ): Promise<SceneGenerationResult | null> {
        const expectedSessionId = data.id;
        const isSuperseded = () =>
            Boolean(signal?.aborted) ||
            useRuntimeStore.getState().interactionData?.id !== expectedSessionId;

        if (!hasAnySceneGenerationCapability() || isSuperseded()) return null;

        const previous = findPreviousScene(turn, data);
        // The new scene covers only what the previous one did not. `turn` is still used to file the scene.
        const newTurn = trimToNewMessages(turn, previous);
        // Continue from the previous scene only when it is in the same location and nothing was said there since.
        const continuing =
            previous && previous.isSameLocation && previous.isAdjacent ? previous : null;

        // ─── "Meaningful Turn" Guard (Dual-Gated by (character.id, maxTimelineId) + Non-Empty Observable Text) ───
        const protagonistSet = new Set(data.protagonistIds || []);
        const aiOrNarrationMessages = newTurn.messages.filter((msg) => {
            if (!isObservableSceneMessage(msg)) return false;
            if (cleanObservableMessageText(msg).length === 0) return false;
            if (msg.messageType === 'narration') return true;
            if (!msg.character?.id) return false;
            if (!protagonistSet.has(msg.character.id)) return true;
            const protagMaxTimeline = getMaxCharacterTimelineId(data, msg.character.id);
            return normalizeTimelineId(msg.timelineId) !== protagMaxTimeline;
        });

        if (aiOrNarrationMessages.length === 0) return null;
        // ─────────────────────────────────────────────────────────────────────────────────────────────────────────

        this.activeGenerationCount++;
        let releasedGenerationSlot = false;
        const releaseGenerationSlot = () => {
            if (releasedGenerationSlot) return;
            releasedGenerationSlot = true;
            this.activeGenerationCount = Math.max(0, this.activeGenerationCount - 1);
            if (this.activeGenerationCount === 0) {
                this.setStatus(false, '');
            }
        };

        this.setStatus(true, 'Collecting character & location references...');

        try {
            const previousFrame = continuing
                ? await resolveSceneLastFrame(continuing.scene, signal)
                : null;

            // Characters who are in the location but say nothing observable in these messages: the decision model (when ready) says
            // who is actually in the shot. The answer drives the reference images and the appearance text, so the two agree.
            const speakerKeys = getSpeakerInstanceKeys(newTurn);
            const silentCandidates = resolveVisibleSceneCharacters(newTurn, data).filter(
                (c) => !speakerKeys.has(c.instanceKey),
            );
            this.setStatus(true, 'Checking who is in frame...');
            const silentInFrame = await this.selectSilentCharactersInFrame(
                silentCandidates,
                newTurn,
                data,
                continuing?.scene.text,
                signal,
            );
            if (isSuperseded()) return null;
            const inFrameKeys = new Set(silentInFrame.map((c) => c.instanceKey));
            const excludedInstanceKeys = new Set(
                silentCandidates
                    .filter((c) => !inFrameKeys.has(c.instanceKey))
                    .map((c) => c.instanceKey),
            );

            this.setStatus(true, 'Collecting character & location references...');
            const referenceImages = await collectTurnReferenceImages(
                newTurn,
                data,
                allCharacters,
                signal,
                previousFrame,
                excludedInstanceKeys,
            );
            if (isSuperseded()) return null;

            const inputReferences =
                referenceImages.length > 0 ? referenceImages.map((r) => r.dataUrl) : undefined;

            this.setStatus(true, 'Evaluating scene modality & duration...');
            const { modality, durationSeconds } = await this.decideSceneRoute(
                newTurn,
                '',
                data,
                signal,
                inputReferences,
            );
            if (isSuperseded()) return null;

            this.setStatus(true, `Synthesizing observable ${modality} scene...`);
            const sceneText = await this.synthesizeObservableScenePrompt(
                newTurn,
                data,
                signal,
                referenceImages,
                modality,
                durationSeconds,
                continuing?.scene.text,
                silentInFrame,
            );
            if (!sceneText || isSuperseded()) return null;

            const profile = data.profile;
            const negativePrompt = profile?.sceneNegativePrompt?.trim() || undefined;

            let savedFileName = '';

            if (modality === 'video') {
                const videoWidth = profile?.sceneVideoWidth ?? 854;
                const videoHeight = profile?.sceneVideoHeight ?? 480;

                this.setStatus(true, `Generating ${durationSeconds}s anime video scene...`);
                const vidRes = await this.executeVideoGeneration(
                    {
                        positivePrompt: sceneText,
                        negativePrompt,
                        width: videoWidth,
                        height: videoHeight,
                        duration: durationSeconds,
                        generateAudio: true,
                        ...(inputReferences ? { inputReferences } : {}),
                    },
                    newTurn.messages.length,
                    referenceImages.length,
                    signal,
                );

                if (isSuperseded()) return null;
                for (const warning of vidRes.warnings ?? []) {
                    console.warn('[SceneEngine] Video scene:', warning);
                    options?.onToast?.(`🎬 ${warning}`, 'info');
                }
                if (!vidRes.videoUrl) {
                    const detailedErr =
                        vidRes.error || 'Video scene generation failed or returned no video.';
                    options?.onToast?.(`🎬 ${detailedErr}`, 'error');
                    return null;
                }

                savedFileName = await persistMediaToSceneFile(vidRes.videoUrl, 'mp4', 'video/mp4');
            } else {
                const imageWidth = profile?.sceneImageWidth ?? 1280;
                const imageHeight = profile?.sceneImageHeight ?? 720;

                this.setStatus(true, 'Generating anime scene illustration...');
                const imgRes = await this.executeImageGeneration(
                    {
                        positivePrompt: sceneText,
                        negativePrompt,
                        width: imageWidth,
                        height: imageHeight,
                        outputFormat: 'png',
                        ...(inputReferences ? { inputReferences } : {}),
                    },
                    newTurn.messages.length,
                    referenceImages.length,
                    signal,
                );

                if (isSuperseded()) return null;
                if (!imgRes.imageUrl) {
                    const detailedErr =
                        imgRes.error || 'Image scene generation failed or returned no image.';
                    options?.onToast?.(`🎨 ${detailedErr}`, 'error');
                    return null;
                }

                savedFileName = await persistMediaToSceneFile(imgRes.imageUrl, 'png', 'image/png');
            }

            if (!savedFileName || isSuperseded()) return null;

            const newScene: Scene = {
                text: sceneText,
                startMessageId: turn.startMessageId,
                file: savedFileName,
                type: modality,
            };

            const latestStoreData = useRuntimeStore.getState().interactionData;
            const baseData =
                latestStoreData && latestStoreData.id === expectedSessionId
                    ? latestStoreData
                    : data;

            let updatedInteractionData: InteractionData = {
                ...baseData,
                scenes: {
                    ...(baseData.scenes || {}),
                    [turn.endMessageId]: newScene,
                },
                lastUpdatedTimestamp: Date.now(),
            };

            // Commit & persist the generated scene immediately so the illustration appears alongside
            // deferred TTS playback and is never lost if the user barges in mid-speech.
            if (useRuntimeStore.getState().interactionData?.id === expectedSessionId) {
                useRuntimeStore.setState({ interactionData: updatedInteractionData });
                saveRawInteractionData(updatedInteractionData).catch(console.warn);
            }

            let playedTts = false;
            if (modality === 'image' && options?.playTtsOnImageRoute && !isSuperseded()) {
                playedTts = await this.playTurnDialoguesTts(
                    newTurn,
                    updatedInteractionData,
                    allCharacters,
                    signal,
                    options,
                    releaseGenerationSlot,
                );
            } else {
                releaseGenerationSlot();
            }

            releaseGenerationSlot();
            if (isSuperseded()) return null;

            const postTtsStoreData = useRuntimeStore.getState().interactionData;
            if (postTtsStoreData && postTtsStoreData.id === expectedSessionId) {
                updatedInteractionData = {
                    ...postTtsStoreData,
                    scenes: {
                        ...(postTtsStoreData.scenes || {}),
                        [turn.endMessageId]: newScene,
                    },
                };
            }

            return {
                scene: newScene,
                endMessageId: turn.endMessageId,
                updatedInteractionData,
                durationSeconds: modality === 'video' ? durationSeconds : 0,
                playedTts,
            };
        } finally {
            releaseGenerationSlot();
        }
    }

    public async playTurnDialoguesTts(
        turn: TurnCluster,
        data: InteractionData,
        allCharacters: Character[] = useRuntimeStore.getState().assets.characters,
        signal?: AbortSignal,
        options?: Pick<SceneGenerationOptions, 'voiceLineSelector' | 'onVoiceTrackerChange'>,
        onFirstTrackerArmed?: () => void,
    ): Promise<boolean> {
        const expectedSessionId = data.id;
        const narrateTexts = data.profile?.narrateTexts;
        const isVoiceEnabled = narrateTexts ? Object.values(narrateTexts).some(Boolean) : false;
        if (!isVoiceEnabled) {
            onFirstTrackerArmed?.();
            return false;
        }

        const protagonistSet = new Set(data.protagonistIds || []);
        const participantById = new Map((data.participants || []).map((p) => [p.id, p]));
        const sttEngine = getSpeechToTextModelEngine();
        const allowBargeIn =
            (data.profile?.textGenerationBehaviourOnNarration ?? 'wait') !== 'continue';
        let anyPlayed = false;
        let armedCallbackFired = false;
        const fireArmedOnce = () => {
            if (armedCallbackFired) return;
            armedCallbackFired = true;
            onFirstTrackerArmed?.();
        };

        if (allowBargeIn) {
            sttEngine.setBargeInMode(true);
        }
        try {
            for (const msg of turn.messages) {
                if (
                    signal?.aborted ||
                    useRuntimeStore.getState().interactionData?.id !== expectedSessionId
                ) {
                    break;
                }
                if (!isSceneActorMessage(msg)) {
                    continue;
                }

                const msgTimelineId = normalizeTimelineId(msg.timelineId);
                const isActiveProtagonist =
                    protagonistSet.has(msg.character.id) &&
                    msgTimelineId === getMaxCharacterTimelineId(data, msg.character.id);
                if (isActiveProtagonist) {
                    continue;
                }

                // Sanitize <think>, <draft>, <silent>, <hide>, and tool syntax so hidden blocks are never spoken aloud
                const cleanText = cleanObservableMessageText(msg);
                if (!cleanText || extractNarratableText(cleanText, narrateTexts).length === 0) {
                    continue;
                }

                const speaker = participantById.get(msg.character.id) || msg.character;
                if (msg.characterExpression) {
                    useGenerationStore.setState({
                        currentCharacterExpression: msg.characterExpression,
                    });
                }

                const tracker = new StreamingVoiceTracker(
                    speaker,
                    allCharacters,
                    options?.voiceLineSelector,
                );
                const onAbort = () => tracker.stopImmediate();
                signal?.addEventListener('abort', onAbort, { once: true });
                options?.onVoiceTrackerChange?.(tracker, speaker, msg.id, msgTimelineId);

                try {
                    tracker.feed(cleanText);
                    const started = await tracker.start();
                    if (
                        !started ||
                        signal?.aborted ||
                        useRuntimeStore.getState().interactionData?.id !== expectedSessionId
                    ) {
                        tracker.stopImmediate();
                        if (signal?.aborted) break;
                        continue;
                    }
                    // Release `isGeneratingScene` only AFTER `tracker.start()` has armed `isNarrating`
                    fireArmedOnce();
                    await tracker.waitForPlaybackCompletion();
                    if (tracker.hasPlayedAudio()) {
                        anyPlayed = true;
                    }
                } catch (e) {
                    console.warn('[SceneEngine] Turn TTS playback failed:', e);
                } finally {
                    signal?.removeEventListener('abort', onAbort);
                    options?.onVoiceTrackerChange?.(null, speaker, msg.id, msgTimelineId);
                }
            }
        } finally {
            fireArmedOnce();
            if (allowBargeIn) {
                sttEngine.setBargeInMode(false);
            }
        }

        return anyPlayed;
    }
}

export const sceneEngine = new SceneEngine();