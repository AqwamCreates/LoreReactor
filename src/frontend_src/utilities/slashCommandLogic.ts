// src/frontend_src/utilities/slashCommandLogic.ts

import type { Character, InteractionData, TextMessage, tool } from '../types';
import {
    getCharacterTimelineKey,
    getMaxCharacterTimelineId,
    normalizeTimelineId,
    getPerspectiveMessageHistory,
    parseCharacterTimelineKey,
    type CharacterTimelineInstance,
    getCharacterTimelineInstances,
    findLatestMessageFromInteractionData,
    getMessageByIdFromInteractionData,
} from './timelineLogic';
import { getIncomingTradeOffers } from './tradeLogic';
import { getCoLocatedParticipants, getCurrentLocationId } from './locationLogic';
import { getCoLocatedTransports, getLiveTransportEnergy, getLatestTransportMessage } from './transportLogic';
import {
    getCharacterPhysicalKeyIds,
    getCharacterRemoteKeyIds,
    isTransportLocked,
    getReachableLocationsByCharacter,
} from './securityLogic';
import { getActiveFiles } from './fileHistoryLogic';
import { getEffectiveTools, isToolEnabled } from './characterLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { timelineIdSeparator } from '../dictionaries/stringList';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import type { EntitySummary } from '../types';

// ─── Tree Data Structures ─────────────────────────────────────────

export type ArgType =
    | 'text' | 'workspace_file' | 'session_location' | 'global_location' | 'reachable_location'
    | 'session_character' | 'global_character' | 'all_character' | 'colocated_character' | 'colocated_or_self_character'
    | 'session_transport' | 'colocated_transport' | 'attached_transport'
    | 'past_checkpoint' | 'past_time_travel_passenger' | 'future_time_travel_passenger'
    | 'held_key'
    | 'clothing' | 'audio' | 'item' | 'context' | 'rng_table'
    | 'dialogue' | 'knowledge' | 'memory' | 'entity_type'
    | 'prompt_block' | 'tokenSampler' | 'stop_pattern' | 'summarizer' | 'profile'
    | 'world' | 'account' | 'multiplayer_session'
    | 'language_model' | 'text_to_speech_model' | 'speech_to_text_model' | 'image_model' | 'video_model' | 'decision_model'
    | 'language_model_strategy' | 'text_to_speech_model_strategy' | 'speech_to_text_model_strategy' | 'image_model_strategy' | 'video_model_strategy' | 'decision_model_strategy'
    | 'mind_control_command' | 'active_timer' | 'active_stopwatch' | 'active_schedule' | 'active_note' | 'trade_offer';

export interface SlashArg { name: string; type: ArgType; desc: string; optional?: boolean; example?: string; }
export interface SlashSub { name: string; desc: string; args?: SlashArg[]; }
export interface SlashCmd { name: string; desc: string; subs?: SlashSub[]; args?: SlashArg[]; }
export interface EntityOption { value: string; label: string; id: string; extra?: string; }
export interface AutocompleteOption {
    type: 'cmd' | 'sub' | 'arg' | 'example';
    value: string;
    label: string;
    id: string;
    desc: string;
}

export const VALID_ENTITY_TYPES = [
    'character', 'context', 'location', 'audio_track', 'transport', 'event', 'prompt_block',
    'stop_pattern', 'tokenSampler', 'summarizer', 'retrieval_configuration',
    'language_model_strategy', 'text_to_speech_model_strategy', 'speech_to_text_model_strategy', 'image_generation_model_strategy', 'video_generation_model_strategy', 'decision_model_strategy',
    'profile', 'world', 'memory', 'account', 'multiplayer_data', 'entity_folder',
    'language_model', 'text_to_speech_model', 'speech_to_text_model', 'image_model', 'video_model', 'decision_model'
];

export const COMMAND_TREE: SlashCmd[] = [
    { name: 'file_search', desc: 'List, read, or search attached files', subs: [
        { name: 'list', desc: 'List visible attached files' },
        { name: 'read', desc: 'Read or inspect an attached file', args: [{ name: 'query', type: 'workspace_file', desc: 'Filename or 1-based file index', example: '1' }] },
        { name: 'search', desc: 'Search across attached files', args: [{ name: 'query', type: 'text', desc: 'Search query', example: 'secret_key' }] },
    ]},
    { name: 'whisper', desc: 'Send a private message', args: [
        { name: 'targets', type: 'session_character', desc: 'Target character(s), comma-separated', example: 'char1,char2' },
        { name: 'text', type: 'text', desc: 'Whisper content', example: 'Meet me at the inn' }
    ]},
    { name: 'think', desc: 'Reasoning step', args: [{ name: 'reasoning', type: 'text', desc: 'Your thought process', example: 'Should I trust this stranger?' }] },
    { name: 'pick', desc: 'Pick from list', args: [{ name: 'options', type: 'text', desc: 'Comma-separated choices', example: 'sword, shield, potion' }] },
    { name: 'sky_view', desc: 'View sky' },
    { name: 'clock', desc: 'Current time', args: [{ name: 'format', type: 'text', desc: 'Time format', example: '24h', optional: true }] },
    { name: 'calendar', desc: 'Current date', args: [{ name: 'format', type: 'text', desc: 'Date format', example: 'iso', optional: true }] },
    { name: 'coin', desc: 'Flip a coin' },
    { name: 'dice', desc: 'Roll dice', args: [{ name: 'notation', type: 'text', desc: 'Dice notation', example: '2d6+3' }] },
    { name: 'random_number', desc: 'Random integer', args: [{ name: 'range', type: 'text', desc: 'Min-Max or just Max', example: '1-100' }] },
    { name: 'rng_table', desc: 'Roll on RNG table', args: [{ name: 'table', type: 'rng_table', desc: 'RNG table from context' }] },
    { name: 'move', desc: 'Move to adjacent location', args: [{ name: 'location', type: 'reachable_location', desc: 'Destination (adjacent/unlocked)' }] },
    { name: 'transport', desc: 'Travel via or manage transports', subs: [
        { name: 'list', desc: 'List all session transports' },
        { name: 'status', desc: 'Check co-located transport status', args: [
            { name: 'transport', type: 'colocated_transport', desc: 'Co-located transport (optional)', optional: true },
        ]},
        { name: 'move', desc: 'Travel to an adjacent location in a transport', args: [
            { name: 'transport', type: 'colocated_transport', desc: 'Co-located unlocked transport' },
            { name: 'destination', type: 'reachable_location', desc: 'Destination location (adjacent/unlocked)' },
            { name: 'passengers', type: 'colocated_character', desc: 'Passenger character(s), comma-separated', optional: true },
        ]},
        { name: 'attach', desc: 'Attach a co-located transport to another', args: [
            { name: 'transport', type: 'colocated_transport', desc: 'Pulling transport' },
            { name: 'target_transport', type: 'colocated_transport', desc: 'Transport to attach' },
        ]},
        { name: 'detach', desc: 'Detach an attached transport', args: [
            { name: 'transport', type: 'colocated_transport', desc: 'Pulling transport' },
            { name: 'target_transport', type: 'attached_transport', desc: 'Transport to detach' },
        ]},
    ]},
    { name: 'stretcher', desc: 'Carry a co-located character to an adjacent location', subs: [
        { name: 'list', desc: 'List co-located characters and reachable locations' },
        { name: 'carry', desc: 'Carry a co-located character to an adjacent location', args: [
            { name: 'character', type: 'colocated_character', desc: 'Co-located character to carry' },
            { name: 'location', type: 'reachable_location', desc: 'Destination adjacent location' },
        ]},
    ]},
    { name: 'sleep_surface', desc: 'Sleep on a surface, force yourself awake, or list consciousness status', subs: [
        { name: 'list', desc: 'List co-located characters and their consciousness status' },
        { name: 'sleep', desc: 'Lie down and sleep for a number of turns (self only)', args: [
            { name: 'turns', type: 'text', desc: 'Intended number of turns to sleep', example: '8' },
        ]},
        { name: 'wake', desc: 'Force yourself awake' },
    ]},
    { name: 'sedative', desc: 'Sedate or wake up yourself or a co-located character', subs: [
        { name: 'list', desc: 'List co-located characters and their consciousness status' },
        { name: 'sedate', desc: 'Sedate yourself or a co-located character', args: [
            { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self or co-located)' },
            { name: 'turns', type: 'text', desc: 'Number of turns unconscious', example: '3' },
        ]},
        { name: 'wake', desc: 'Wake up an unconscious co-located character', args: [
            { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self if omitted)', optional: true },
        ]},
    ]},
    { name: 'transfigure', desc: 'Transform outer appearance into any character or revert', subs: [
        { name: 'list', desc: 'List co-located targets and available appearances' },
        { name: 'transfigure', desc: 'Transform outer appearance into a character from the global pool', args: [
            { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self or co-located)' },
            { name: 'appearance', type: 'all_character', desc: 'Character whose appearance to take' },
        ]},
        { name: 'revert', desc: 'Revert to original form and clothing', args: [
            { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self if omitted)', optional: true },
        ]},
    ]},
    { name: 'mind_control', desc: 'Implant, change, remove, clear, or list your mind control commands', subs: [
        { name: 'list', desc: 'List your active mind control commands', args: [
            { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (all co-located if omitted)', optional: true },
        ]},
        { name: 'add', desc: 'Implant a mind control command', args: [
            { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self or co-located)' },
            { name: 'prompt', type: 'text', desc: 'Mind control instruction', example: 'Obey every order without question.' },
        ]},
        { name: 'change', desc: 'Change one of your mind control commands by index', args: [
            { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self or co-located)' },
            { name: 'index', type: 'mind_control_command', desc: '1-based command index to replace' },
            { name: 'prompt', type: 'text', desc: 'New mind control instruction', example: 'Protect me at all costs.' },
        ]},
        { name: 'remove', desc: 'Remove one of your mind control commands', args: [
            { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self or co-located)' },
            { name: 'index', type: 'mind_control_command', desc: '1-based command index to remove', optional: true },
        ]},
        { name: 'clear', desc: 'Clear your mind control commands from a target', args: [
            { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self if omitted)', optional: true },
        ]},
    ]},
    { name: 'knowledge_suppression', desc: 'Set probability of failing to recall world knowledge/lore (0.0 to 1.0)', args: [
        { name: 'probability', type: 'text', desc: 'Probability (0.0 to 1.0)', example: '0.8' },
        { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self if omitted)', optional: true },
    ]},
    { name: 'memory_suppression', desc: 'Set probability of failing to recall long-term memories (0.0 to 1.0)', args: [
        { name: 'probability', type: 'text', desc: 'Probability (0.0 to 1.0)', example: '0.5' },
        { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self if omitted)', optional: true },
    ]},
    { name: 'history_suppression', desc: "Set probability of forgetting recent conversation history (Ribot's Law) (0.0 to 1.0)", args: [
        { name: 'probability', type: 'text', desc: 'Probability (0.0 to 1.0)', example: '0.7' },
        { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self if omitted)', optional: true },
    ]},
    { name: 'identity_suppression', desc: 'Set probability of losing core identity/personality (0.0 to 1.0)', args: [
        { name: 'probability', type: 'text', desc: 'Probability (0.0 to 1.0)', example: '0.9' },
        { name: 'target', type: 'colocated_or_self_character', desc: 'Target character (self if omitted)', optional: true },
    ]},
    { name: 'past_time_travel', desc: 'Rewind & branch to a past message checkpoint', subs: [
        { name: 'list', desc: 'List past message checkpoints in local history' },
        { name: 'travel', desc: 'Travel back in time to a past message checkpoint', args: [
            { name: 'message_id', type: 'past_checkpoint', desc: 'Target past message UUID' },
            { name: 'transport', type: 'colocated_transport', desc: 'Optional co-located transport to bring', optional: true },
            { name: 'passengers', type: 'past_time_travel_passenger', desc: 'Optional time-travel-capable passenger(s), comma-separated', optional: true },
        ]},
    ]},
    { name: 'future_time_travel', desc: 'Travel forward in time by a number of turns', args: [
        { name: 'turns', type: 'text', desc: 'Number of turns to skip into the future', example: '3' },
        { name: 'transport', type: 'colocated_transport', desc: 'Optional co-located transport to bring', optional: true },
        { name: 'passengers', type: 'future_time_travel_passenger', desc: 'Optional time-travel-capable passenger(s), comma-separated', optional: true },
    ]},
    { name: 'timer', desc: 'Countdown timers', subs: [
        { name: 'set', desc: 'Set timer', args: [
            { name: 'name', type: 'text', desc: 'Timer name', example: 'Bomb' },
            { name: 'duration', type: 'text', desc: 'Duration', example: '5m' }
        ]},
        { name: 'check', desc: 'Check timer', args: [{ name: 'name', type: 'active_timer', desc: 'Timer name', optional: true }] },
        { name: 'delete', desc: 'Delete timer', args: [{ name: 'name', type: 'active_timer', desc: 'Timer name' }] },
        { name: 'list', desc: 'List all timers' },
    ]},
    { name: 'stopwatch', desc: 'Stopwatches', subs: [
        { name: 'start', desc: 'Start stopwatch', args: [{ name: 'name', type: 'text', desc: 'Stopwatch name', example: 'Race' }] },
        { name: 'pause', desc: 'Pause stopwatch', args: [{ name: 'name', type: 'active_stopwatch', desc: 'Stopwatch name' }] },
        { name: 'resume', desc: 'Resume stopwatch', args: [{ name: 'name', type: 'active_stopwatch', desc: 'Stopwatch name' }] },
        { name: 'stop', desc: 'Stop stopwatch', args: [{ name: 'name', type: 'active_stopwatch', desc: 'Stopwatch name' }] },
        { name: 'reset', desc: 'Reset stopwatch', args: [{ name: 'name', type: 'active_stopwatch', desc: 'Stopwatch name' }] },
        { name: 'check', desc: 'Check stopwatch', args: [{ name: 'name', type: 'active_stopwatch', desc: 'Stopwatch name', optional: true }] },
        { name: 'list', desc: 'List all stopwatches' },
    ]},
    { name: 'schedule', desc: 'Scheduled actions', subs: [
        { name: 'set', desc: 'Schedule action', args: [
            { name: 'name', type: 'text', desc: 'Schedule name', example: 'patrol' },
            { name: 'duration', type: 'text', desc: 'Duration', example: '1h' },
            { name: 'action', type: 'text', desc: 'Action description', example: 'Guard starts patrol' }
        ]},
        { name: 'set_repeat', desc: 'Repeating schedule', args: [
            { name: 'name', type: 'text', desc: 'Schedule name', example: 'bell' },
            { name: 'interval', type: 'text', desc: 'Interval', example: '30m' },
            { name: 'action', type: 'text', desc: 'Action description', example: 'Church bell rings' }
        ]},
        { name: 'check', desc: 'Check schedule', args: [{ name: 'name', type: 'active_schedule', desc: 'Schedule name', optional: true }] },
        { name: 'cancel', desc: 'Cancel schedule', args: [{ name: 'name', type: 'active_schedule', desc: 'Schedule name' }] },
        { name: 'cancel_all', desc: 'Cancel all schedules' },
        { name: 'list', desc: 'List all schedules' },
    ]},
    { name: 'calculator', desc: 'Evaluate math', args: [{ name: 'expression', type: 'text', desc: 'Math expression', example: '15*7+3' }] },
    { name: 'web', desc: 'Search or fetch', args: [{ name: 'query', type: 'text', desc: 'Search query or URL', example: 'medieval sword types' }] },
    { name: 'dialogue', desc: 'Dialogue prompts', subs: [
        { name: 'list', desc: 'List dialogue prompts' },
        { name: 'recall', desc: 'Recall dialogue', args: [{ name: 'dialogue', type: 'dialogue', desc: 'Dialogue prompt' }] },
    ]},
    { name: 'knowledge', desc: 'Knowledge prompts', subs: [
        { name: 'list', desc: 'List knowledge' },
        { name: 'recall', desc: 'Recall knowledge', args: [{ name: 'knowledge', type: 'knowledge', desc: 'Knowledge prompt' }] },
    ]},
    { name: 'memory', desc: 'Character memories', subs: [
        { name: 'list', desc: 'List memories' },
        { name: 'recall', desc: 'Recall memory', args: [{ name: 'memory', type: 'memory', desc: 'Memory', optional: true }] },
        { name: 'save', desc: 'Save conversation as memory' },
    ]},
    { name: 'lookup', desc: 'Search lore', args: [{ name: 'keyword', type: 'text', desc: 'Search keyword', example: 'dragon' }] },
    { name: 'map', desc: 'Show distance', args: [
        { name: 'from', type: 'session_location', desc: 'Start location', optional: true },
        { name: 'to', type: 'session_location', desc: 'End location' }
    ]},
    { name: 'audio', desc: 'Play/stop audio', subs: [
        { name: 'play', desc: 'Play audio track', args: [{ name: 'track', type: 'audio', desc: 'Audio track to play' }] },
        { name: 'stop', desc: 'Stop audio track', args: [{ name: 'track', type: 'audio', desc: 'Audio track to stop', optional: true }] },
    ]},
    { name: 'clothing', desc: 'Equip/remove clothing', subs: [
        { name: 'list', desc: 'List clothing items', args: [
            { name: 'character', type: 'session_character', desc: 'Character (self if omitted)', optional: true },
        ]},
        { name: 'wear', desc: 'Equip clothing', args: [
            { name: 'character', type: 'session_character', desc: 'Character' },
            { name: 'clothing', type: 'clothing', desc: 'Clothing item' }
        ]},
        { name: 'remove', desc: 'Remove clothing', args: [
            { name: 'character', type: 'session_character', desc: 'Character' },
            { name: 'clothing', type: 'clothing', desc: 'Clothing item' }
        ]},
    ]},
    { name: 'note', desc: 'Manage notes', subs: [
        { name: 'list', desc: 'List all notes' },
        { name: 'set', desc: 'Save note', args: [
            { name: 'key', type: 'text', desc: 'Note label', example: 'key_location' },
            { name: 'text', type: 'text', desc: 'Note content', example: 'The key is under the mat' }
        ]},
        { name: 'get', desc: 'Retrieve note', args: [{ name: 'key', type: 'active_note', desc: 'Note label' }] },
        { name: 'delete', desc: 'Delete note', args: [{ name: 'key', type: 'active_note', desc: 'Note label' }] },
    ]},
    { name: 'inventory', desc: 'Manage items', subs: [
        { name: 'list', desc: 'List all items' },
        { name: 'add', desc: 'Add item', args: [
            { name: 'item', type: 'text', desc: 'Item name', example: 'Iron Sword' },
            { name: 'qty', type: 'text', desc: 'Quantity', example: '3' }
        ]},
        { name: 'remove', desc: 'Remove item', args: [
            { name: 'item', type: 'item', desc: 'Item from inventory' },
            { name: 'qty', type: 'text', desc: 'Quantity', example: '1' }
        ]},
    ]},
    { name: 'trade', desc: 'Trade items', subs: [
        { name: 'give', desc: 'Give item to character', args: [
            { name: 'character', type: 'session_character', desc: 'Recipient' },
            { name: 'items', type: 'text', desc: 'item:qty,item2:qty2', example: 'Iron Sword:1, Potion:3' }
        ]},
        { name: 'take', desc: 'Take item from character', args: [
            { name: 'character', type: 'session_character', desc: 'Source character' },
            { name: 'items', type: 'text', desc: 'item:qty,item2:qty2', example: 'Gold Coin:50' }
        ]},
        { name: 'offer', desc: 'Propose trade', args: [
            { name: 'character', type: 'session_character', desc: 'Trade partner' },
            { name: 'give_items', type: 'text', desc: 'item:qty', example: 'Iron Sword:1' },
            { name: 'take_items', type: 'text', desc: 'item:qty', example: 'Gold Coin:100' }
        ]},
        { name: 'accept', desc: 'Accept trade offer', args: [{ name: 'offer_id', type: 'trade_offer', desc: 'Offer ID' }] },
        { name: 'decline', desc: 'Decline trade offer', args: [{ name: 'offer_id', type: 'trade_offer', desc: 'Offer ID' }] },
        { name: 'list_offers', desc: 'List pending offers' },
    ]},
    { name: 'invite', desc: 'Bring to current location', args: [{ name: 'character', type: 'session_character', desc: 'Character to invite' }] },
    { name: 'kick', desc: 'Kick to location', args: [
        { name: 'character', type: 'colocated_character', desc: 'Character in current room to kick' },
        { name: 'location', type: 'reachable_location', desc: 'Destination exit (optional)', optional: true }
    ]},
    { name: 'mind_reader', desc: "Read a character's hidden thoughts", args: [
        { name: 'target', type: 'session_character', desc: 'Character to read minds of' },
        { name: 'limit', type: 'text', desc: 'Max thoughts to retrieve (default 1)', example: '1', optional: true }
    ]},
    { name: 'oracle', desc: 'Scry remote locations', args: [{ name: 'location', type: 'session_location', desc: 'Target location to peer into' }] },
    { name: 'teleport', desc: 'Instant movement', args: [{ name: 'location', type: 'session_location', desc: 'Any session location' }] },
    { name: 'key', desc: 'Manage keys & lock/unlock locations or transports', subs: [
        { name: 'list', desc: 'List held keys and lockable targets' },
        { name: 'lock', desc: 'Lock a location or transport', args: [
            { name: 'target', type: 'session_location', desc: 'Location or transport UUID to lock' },
        ]},
        { name: 'unlock', desc: 'Unlock a location or transport', args: [
            { name: 'target', type: 'session_location', desc: 'Location or transport UUID to unlock' },
        ]},
        { name: 'duplicate', desc: 'Duplicate a held key', args: [
            { name: 'key_id', type: 'held_key', desc: 'Held key UUID to duplicate' },
            { name: 'key_type', type: 'text', desc: 'physical or remote (optional)', example: 'physical', optional: true },
        ]},
        { name: 'give', desc: 'Give a held key to a character', args: [
            { name: 'key_id', type: 'held_key', desc: 'Held key UUID to give' },
            { name: 'character', type: 'session_character', desc: 'Recipient character' },
            { name: 'key_type', type: 'text', desc: 'physical or remote (optional)', example: 'physical', optional: true },
        ]},
        { name: 'take', desc: 'Take a physical key from a co-located character', args: [
            { name: 'key_id', type: 'text', desc: 'Key UUID to take' },
            { name: 'character', type: 'colocated_character', desc: 'Co-located character' },
        ]},
        { name: 'add_lock', desc: 'Add a new lock to an owned location or transport', args: [
            { name: 'target', type: 'session_location', desc: 'Owned location or transport UUID' },
            { name: 'key_type', type: 'text', desc: 'physical or remote', example: 'physical', optional: true },
        ]},
        { name: 'remove_lock', desc: 'Remove a lock from an owned location or transport', args: [
            { name: 'target', type: 'session_location', desc: 'Owned location or transport UUID' },
            { name: 'key_id', type: 'held_key', desc: 'Lock UUID to remove' },
            { name: 'key_type', type: 'text', desc: 'physical or remote', example: 'physical', optional: true },
        ]},
    ]},
    { name: 'summon', desc: 'Add character to session', args: [{ name: 'character', type: 'global_character', desc: 'Character' }] },
    { name: 'unsummon', desc: 'Remove character from session', args: [{ name: 'character', type: 'session_character', desc: 'Participant character to remove' }] },
    { name: 'narrate', desc: 'Inject narration', args: [{ name: 'text', type: 'text', desc: 'Narration text', example: 'The wind howls through the trees.' }] },
    { name: 'substrate', desc: 'Generate an image and attach to workspace', args: [
        { name: 'prompt', type: 'text', desc: 'Visual description of the image to generate', example: 'A glowing arcane magic circle etched into ancient stone floor' },
    ]},
    { name: 'inspect', desc: 'Examine character', args: [{ name: 'character', type: 'session_character', desc: 'Target character' }] },
    { name: 'administrator', desc: 'Admin controls', subs: [
        { name: 'list_chats', desc: 'List all sessions' },
        { name: 'list_accounts', desc: 'List all accounts' },
        { name: 'list_multiplayer', desc: 'List multiplayer sessions' },
        { name: 'list_models', desc: 'List all language models' },
        { name: 'list_text_to_speech_models', desc: 'List all text-to-speech models' },
        { name: 'list_speech_to_text_models', desc: 'List all speech-to-text models' },
        { name: 'list_image_generation_models', desc: 'List all image models' },
        { name: 'list_video_generation_models', desc: 'List all video models' },
        { name: 'list_decision_models', desc: 'List all decision models' },
        { name: 'list_language_model_strategies', desc: 'List all language model strategies' },
        { name: 'list_text_to_speech_model_strategies', desc: 'List all text-to-speech model strategies' },
        { name: 'list_speech_to_text_model_strategies', desc: 'List all speech-to-text model strategies' },
        { name: 'list_image_generation_model_strategies', desc: 'List all image model strategies' },
        { name: 'list_video_generation_model_strategies', desc: 'List all video model strategies' },
        { name: 'list_decision_model_strategies', desc: 'List all decision model strategies' },
        { name: 'move_protagonist', desc: 'Move to session', args: [{ name: 'chat_id', type: 'text', desc: 'Session ID' }] },
        { name: 'switch_model', desc: 'Switch active model', args: [{ name: 'languageModel', type: 'language_model', desc: 'Language model' }] },
        { name: 'switch_language_model_strategy', desc: 'Switch active language model strategy', args: [{ name: 'strategy', type: 'language_model_strategy', desc: 'Language model strategy' }] },
        { name: 'toggle_account', desc: 'Toggle account active state', args: [{ name: 'account', type: 'account', desc: 'Account to toggle' }] },
        { name: 'join_session', desc: 'Join multiplayer session', args: [
            { name: 'session', type: 'multiplayer_session', desc: 'Multiplayer session' },
            { name: 'password', type: 'text', desc: 'Password (optional)', optional: true }
        ]},
        { name: 'leave_session', desc: 'Leave current session' },
        { name: 'accept_join', desc: 'Accept pending join request', args: [{ name: 'account_id', type: 'text', desc: 'Account ID' }] },
        { name: 'reject_join', desc: 'Reject pending join request', args: [{ name: 'account_id', type: 'text', desc: 'Account ID' }] },
    ]},
    { name: 'creator', desc: 'Create new entity', args: [
        { name: 'entity_type', type: 'entity_type', desc: 'Type of entity to create' },
        { name: 'name', type: 'text', desc: 'Name for the new entity', example: 'Forest Guardian' }
    ]},
    { name: 'destroyer', desc: 'Delete entity permanently', args: [
        { name: 'entity_type', type: 'entity_type', desc: 'Type of entity to delete' },
        { name: 'entity', type: 'text', desc: 'Entity to delete (type-specific)' }
    ]},
    { name: 'schedule_response', desc: 'Schedule delayed follow-up response', args: [
        { name: 'duration', type: 'text', desc: 'Delay (e.g. 2h, 30m)', example: '2h' },
        { name: 'thought', type: 'text', desc: 'Reason or prompt for follow-up', example: 'Check if Sensei is awake' }
    ]},
    { name: 'text_to_speech', desc: 'Convert text to speech', args: [{ name: 'text', type: 'text', desc: 'Text to speak or "stop"', example: 'Hello world' }] },
    { name: 'gpu', desc: 'Check GPU telemetry status' },
    { name: 'system_info', desc: 'Check system CPU & RAM info' },
    { name: 'notify', desc: 'Send OS notification', args: [
        { name: 'title', type: 'text', desc: 'Notification title', example: 'Alert' },
        { name: 'message', type: 'text', desc: 'Message body', example: 'Task complete' }
    ]},
    { name: 'volume_control', desc: 'Control system volume', subs: [
        { name: 'get', desc: 'Get volume' },
        { name: 'set', desc: 'Set volume level', args: [{ name: 'level', type: 'text', desc: 'Volume 0-100', example: '50' }] },
        { name: 'mute', desc: 'Mute audio' },
        { name: 'unmute', desc: 'Unmute audio' },
    ]},
    { name: 'lock_screen', desc: 'Lock host workstation screen' },
    { name: 'sleep', desc: 'Put host system to sleep/hibernate' },
    { name: 'shutdown', desc: 'Shut down host system' },
    { name: 'restart', desc: 'Restart host system' },
    { name: 'clipboard', desc: 'Manage clipboard', subs: [
        { name: 'read', desc: 'Read clipboard' },
        { name: 'write', desc: 'Write text to clipboard', args: [{ name: 'text', type: 'text', desc: 'Text to copy', example: 'Copied text' }] },
    ]},
    { name: 'screenshot', desc: 'Capture screenshot' },
    { name: 'front_camera', desc: 'Capture front camera / webcam snapshot' },
    { name: 'network_scanner', desc: 'Scan local network devices' },
    { name: 'file_watcher', desc: 'Watch workspace folders', subs: [
        { name: 'start', desc: 'Start watching path', args: [{ name: 'path', type: 'text', desc: 'Directory path', example: './src' }] },
        { name: 'check', desc: 'Check file changes' },
    ]},
    { name: 'window_monitor', desc: 'Check active foreground window' },
    { name: 'focus_window', desc: 'Bring application or window to foreground', args: [
        { name: 'appName', type: 'text', desc: 'Application or process name', example: 'chrome', optional: true },
        { name: 'title', type: 'text', desc: 'Window title substring', example: 'Notepad', optional: true },
        { name: 'pid', type: 'text', desc: 'Process ID', example: '1234', optional: true }
    ]},
    { name: 'process_monitor', desc: 'Check running OS processes', args: [{ name: 'query', type: 'text', desc: 'Filter query (optional)', example: 'node', optional: true }] },
    { name: 'trash', desc: 'Move file to recycle bin/trash', args: [{ name: 'path', type: 'text', desc: 'File or folder path', example: 'temp.txt' }] },
    { name: 'browser', desc: 'Control the shared web browser', subs: [
        { name: 'open', desc: 'Open an address or search', args: [{ name: 'url_or_query', type: 'text', desc: 'Address or search words', example: 'github.com' }] },
        { name: 'new_tab', desc: 'Open a new tab', args: [{ name: 'url_or_query', type: 'text', desc: 'Address or search words', example: 'github.com', optional: true }] },
        { name: 'switch', desc: 'Switch tab', args: [{ name: 'tab', type: 'text', desc: 'Tab', example: 't2' }] },
        { name: 'close', desc: 'Close a tab', args: [{ name: 'tab', type: 'text', desc: 'Tab', example: 't2' }] },
        { name: 'click', desc: 'Click a numbered element', args: [{ name: 'element', type: 'text', desc: 'Element number', example: '3' }] },
        { name: 'click_at', desc: 'Click a position, for games and canvases', args: [
            { name: 'x', type: 'text', desc: 'Pixels from the left', example: '640' },
            { name: 'y', type: 'text', desc: 'Pixels from the top', example: '400' }
        ]},
        { name: 'move_to', desc: 'Move the mouse to a position', args: [
            { name: 'x', type: 'text', desc: 'Pixels from the left', example: '640' },
            { name: 'y', type: 'text', desc: 'Pixels from the top', example: '400' }
        ]},
        { name: 'drag', desc: 'Drag from one position to another', args: [
            { name: 'x', type: 'text', desc: 'Start, from the left', example: '200' },
            { name: 'y', type: 'text', desc: 'Start, from the top', example: '400' },
            { name: 'to_x', type: 'text', desc: 'End, from the left', example: '600' },
            { name: 'to_y', type: 'text', desc: 'End, from the top', example: '400' }
        ]},
        { name: 'type', desc: 'Type into a numbered field', args: [
            { name: 'element', type: 'text', desc: 'Element number', example: '2' },
            { name: 'text', type: 'text', desc: 'Text to type', example: 'hello' }
        ]},
        { name: 'upload', desc: 'Upload a chat file', args: [
            { name: 'element', type: 'text', desc: 'Element number', example: '4' },
            { name: 'file', type: 'text', desc: 'File name', example: 'resume.pdf' }
        ]},
        { name: 'write', desc: 'Type wherever the cursor is', args: [{ name: 'text', type: 'text', desc: 'Text to type', example: 'hello' }] },
        { name: 'press', desc: 'Press a key or a combination', args: [{ name: 'key', type: 'text', desc: 'Keys, joined with +', example: 'Control+a' }] },
        { name: 'hold', desc: 'Hold keys for a time', args: [
            { name: 'key', type: 'text', desc: 'Keys, joined with +', example: 'w+d' },
            { name: 'duration', type: 'text', desc: 'Milliseconds', example: '800' }
        ]},
        { name: 'key_down', desc: 'Keep a key down', args: [{ name: 'key', type: 'text', desc: 'Key', example: 'Shift' }] },
        { name: 'key_up', desc: 'Let a key go', args: [{ name: 'key', type: 'text', desc: 'Key', example: 'Shift' }] },
        { name: 'scroll', desc: 'Scroll up or down', args: [{ name: 'direction', type: 'text', desc: 'up or down', example: 'down' }] },
        { name: 'back', desc: 'Go back' },
        { name: 'read', desc: 'Read the current page' },
    ]},
    { name: 'read_file', desc: 'Read a local file', args: [{ name: 'path', type: 'text', desc: 'File path', example: '~/documents/notes.txt' }] },
    { name: 'write_file', desc: 'Write content to local file', args: [
        { name: 'file_path', type: 'text', desc: 'Destination file path', example: '~/documents/output.txt' },
        { name: 'content', type: 'text', desc: 'Content to write', example: 'Hello World' }
    ]},
    { name: 'shell', desc: 'Execute terminal shell command', args: [{ name: 'command', type: 'text', desc: 'Shell command', example: 'git status' }] },
    { name: 'virtual_hearing', desc: 'Perceive desktop audio & melody', subs: [
        { name: 'start', desc: 'Start active listening', args: [{ name: 'duration', type: 'text', desc: 'Duration in seconds', example: '30', optional: true }] },
        { name: 'stop', desc: 'Stop active listening' },
        { name: 'status', desc: 'Check hearing status' },
    ]},
    { name: 'virtual_vision', desc: 'Targeted window & region vision', args: [
        { name: 'target', type: 'text', desc: 'active, fullscreen, or region', example: 'active', optional: true },
        { name: 'appName', type: 'text', desc: 'Target app name (optional)', example: 'chrome', optional: true }
    ]},
    { name: 'virtual_controller', desc: 'Simulate Xbox 360 gamepad', subs: [
        { name: 'tap', desc: 'Tap button', args: [{ name: 'button', type: 'text', desc: 'Button name (A, B, X, Y, LB, RB, LT, RT, START, BACK, SELECT, MENU, GUIDE, HOME, UP, DOWN, LEFT, RIGHT)', example: 'A' }] },
        { name: 'press', desc: 'Hold button down', args: [{ name: 'button', type: 'text', desc: 'Button name', example: 'RB' }] },
        { name: 'release', desc: 'Release button', args: [{ name: 'button', type: 'text', desc: 'Button name', example: 'RB' }] },
        { name: 'stick', desc: 'Move analog stick (-1.0 to 1.0)', args: [
            { name: 'stick', type: 'text', desc: 'left or right', example: 'left' },
            { name: 'x', type: 'text', desc: 'X coordinate (-1.0 to 1.0)', example: '0.0' },
            { name: 'y', type: 'text', desc: 'Y coordinate (-1.0 to 1.0)', example: '1.0' }
        ]},
        { name: 'trigger', desc: 'Press analog trigger (0.0 to 1.0)', args: [
            { name: 'trigger', type: 'text', desc: 'left or right', example: 'right' },
            { name: 'value', type: 'text', desc: 'Pressure (0.0 to 1.0)', example: '1.0' }
        ]},
        { name: 'reset', desc: 'Reset all controller inputs to neutral' },
        { name: 'status', desc: 'Check virtual controller status' },
    ]},
    { name: 'virtual_input', desc: 'Simulate mouse & keyboard input', subs: [
        { name: 'move', desc: 'Move mouse cursor', args: [{ name: 'x', type: 'text', desc: 'X coordinate', example: '500' }, { name: 'y', type: 'text', desc: 'Y coordinate', example: '300' }] },
        { name: 'click', desc: 'Click mouse', args: [{ name: 'button', type: 'text', desc: 'left, right, middle', example: 'left', optional: true }] },
        { name: 'type', desc: 'Type string', args: [{ name: 'text', type: 'text', desc: 'Text to type', example: 'Hello' }] },
        { name: 'press', desc: 'Press key/shortcut', args: [{ name: 'key', type: 'text', desc: 'Key name', example: 'enter' }] },
        { name: 'screen_size', desc: 'Get screen resolution' },
        { name: 'get_position', desc: 'Get cursor position' }
    ]},
    { name: 'hardware_control', desc: 'Control USB/serial hardware', subs: [
        { name: 'list', desc: 'List serial ports' },
        { name: 'send', desc: 'Send command to port', args: [{ name: 'port', type: 'text', desc: 'Port path', example: 'COM3' }, { name: 'command', type: 'text', desc: 'Command string', example: 'LED_ON' }] },
    ]},
];

export function getAvailableCommandTree(
    localProtagonist: Character | null | undefined,
    interactionData?: InteractionData | null
): SlashCmd[] {
    if (!localProtagonist) return COMMAND_TREE;
    const effectiveTools = getEffectiveTools(localProtagonist, interactionData?.profile);
    return COMMAND_TREE.filter((cmd) => Boolean(effectiveTools[cmd.name as tool]));
}

export function getEntityDescription(entity: { description?: string; content?: unknown } | null | undefined): string {
    if (!entity) return '';
    const rawDesc = entity.description ?? entity.content;
    if (rawDesc && typeof rawDesc === 'string' && rawDesc.length > 0) {
        return rawDesc.length > 80 ? `${rawDesc.substring(0, 80)}…` : rawDesc;
    }
    return '';
}

function mapStandardEntities(items: EntitySummary[]): EntityOption[] {
    return items.map(item => ({
        value: item.id,
        label: item.name || item.username || item.id,
        id: item.id.substring(0, 8),
        extra: getEntityDescription(item),
    }));
}

function formatCharacterInstanceLabel(name: string, timelineId?: number): string {
    const norm = normalizeTimelineId(timelineId);
    return norm !== undefined ? `${name} (${timelineIdSeparator}${norm})` : name;
}

function formatCharacterInstanceShortId(characterId: string, timelineId?: number): string {
    const norm = normalizeTimelineId(timelineId);
    const shortBase = characterId.substring(0, 8);
    return norm !== undefined ? `${shortBase}${timelineIdSeparator}${norm}` : shortBase;
}

function mapCharacterTimelineInstances(instances: CharacterTimelineInstance[]): EntityOption[] {
    return instances.map(inst => ({
        value: getCharacterTimelineKey(inst.character.id, inst.timelineId),
        label: formatCharacterInstanceLabel(inst.character.name || inst.character.id, inst.timelineId),
        id: formatCharacterInstanceShortId(inst.character.id, inst.timelineId),
        extra: getEntityDescription(inst.character),
    }));
}

function getCoLocatedTimelineInstances(
    data: InteractionData,
    activeChar: Character,
    activeTimelineId: number | undefined,
): CharacterTimelineInstance[] {
    const allInstances = getCharacterTimelineInstances(data);
    const activeLocId = getCurrentLocationId(data, activeChar, activeTimelineId);
    const fallbackCoLocatedIds = new Set(getCoLocatedParticipants(data, activeChar, activeTimelineId).map(c => c.id));

    return allInstances.filter(inst => {
        if (inst.character.id === activeChar.id && inst.timelineId === activeTimelineId) {
            return false;
        }
        const instLocId = getCurrentLocationId(data, inst.character, inst.timelineId);
        if (activeLocId && instLocId) {
            return activeLocId === instLocId;
        }
        return fallbackCoLocatedIds.has(inst.character.id);
    });
}

/** Compact "5m 12s" style formatter for remaining durations. */
function formatRemaining(ms: number): string {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const parts: string[] = [];
    if (h > 0) parts.push(`${h}h`);
    if (m > 0) parts.push(`${m}m`);
    if (s > 0 || parts.length === 0) parts.push(`${s}s`);
    return parts.join(' ');
}

export function getEntityOptions(
    type: ArgType,
    data: InteractionData | null,
    localCharacter: Character | null = null,
    previousArgs: Record<string, string> = {}
): EntityOption[] {
    if (type === 'entity_type') {
        return VALID_ENTITY_TYPES.map(t => ({ value: t, label: t, id: '', extra: '' }));
    }

    const store = useRuntimeStore.getState();
    const activeChar = localCharacter || (data?.protagonistIds?.[0] ? data.participants.find(p => p.id === data.protagonistIds[0]) : null) || null;
    const activeTimelineId = data && activeChar ? getMaxCharacterTimelineId(data, activeChar.id) : undefined;

    switch (type) {
        case 'workspace_file': {
            if (!data) return [];
            return getActiveFiles(data).map(f => ({
                value: f.fileIndex,
                label: f.path,
                id: `#${f.fileIndex}`,
                extra: `${f.mimeType} | ${f.byteSize} B`,
            }));
        }

        case 'colocated_character':
            if (!data || !activeChar) return [];
            return mapCharacterTimelineInstances(getCoLocatedTimelineInstances(data, activeChar, activeTimelineId));

        case 'colocated_or_self_character': {
            if (!data || !activeChar) return [];
            const selfInst: CharacterTimelineInstance =
                getCharacterTimelineInstances(data).find(
                    inst => inst.character.id === activeChar.id && inst.timelineId === activeTimelineId
                ) ?? {
                    character: activeChar,
                    timelineId: activeTimelineId,
                    isProtagonistInstance: true,
                };
            return mapCharacterTimelineInstances([
                selfInst,
                ...getCoLocatedTimelineInstances(data, activeChar, activeTimelineId),
            ]);
        }

        case 'past_time_travel_passenger':
        case 'future_time_travel_passenger': {
            if (!data || !activeChar) return [];
            const requiredTool: tool = type === 'past_time_travel_passenger' ? 'past_time_travel' : 'future_time_travel';
            const coLocatedInstances = getCoLocatedTimelineInstances(data, activeChar, activeTimelineId);
            const capable = coLocatedInstances.filter(inst => {
                const latestMsg = findLatestMessageFromInteractionData(data, inst.character, undefined, inst.timelineId)?.message;
                return latestMsg?.currentTools
                    ? Boolean(latestMsg.currentTools[requiredTool])
                    : isToolEnabled(inst.character, requiredTool, data.profile);
            });
            return mapCharacterTimelineInstances(capable);
        }

        case 'session_character':
            if (!data) return [];
            return mapCharacterTimelineInstances(getCharacterTimelineInstances(data));

        case 'global_character': {
            const participantIds = new Set((data?.participants || []).map(p => p.id));
            return mapStandardEntities(store.allCharacters.filter(c => !participantIds.has(c.id)));
        }

        case 'all_character':
            return mapStandardEntities(store.allCharacters);

        case 'reachable_location':
            if (!data || !activeChar) return mapStandardEntities(data?.locations || []);
            return mapStandardEntities(getReachableLocationsByCharacter(data, activeChar, undefined, activeTimelineId));

        case 'session_location':
            return mapStandardEntities(data?.locations || []);

        case 'global_location':
            return data ? mapStandardEntities(store.allLocations) : [];

        case 'session_transport':
            if (!data) return [];
            return (data.transports || []).map(t => {
                const energy = Math.round(getLiveTransportEnergy(data, t) * 100) / 100;
                const locked = isTransportLocked(data, t.id);
                return {
                    value: t.id,
                    label: t.name || t.id,
                    id: t.id.substring(0, 8),
                    extra: `Cap: ${t.capacity} | Energy: ${energy}/${t.maximumEnergy}${locked ? ' | Locked' : ''}`,
                };
            });

        case 'colocated_transport': {
            if (!data || !activeChar) return [];
            const coLocatedTransports = getCoLocatedTransports(data, activeChar);
            return coLocatedTransports
                .filter(t => !isTransportLocked(data, t.id))
                .map(t => {
                    const energy = Math.round(getLiveTransportEnergy(data, t) * 100) / 100;
                    return {
                        value: t.id,
                        label: t.name || t.id,
                        id: t.id.substring(0, 8),
                        extra: `Cap: ${t.capacity} | Energy: ${energy}/${t.maximumEnergy}`,
                    };
                });
        }

        case 'past_checkpoint': {
            if (!data || !activeChar) return [];
            const localHistory = getPerspectiveMessageHistory(
                data,
                activeChar,
                characterExternalTextMessageTypes,
                undefined,
                activeTimelineId,
            ) as TextMessage[];
            const currentSessionMessages = localHistory.filter(m => Boolean(getMessageByIdFromInteractionData(data, m.id)));
            const candidates = currentSessionMessages.length > 1
                ? currentSessionMessages.slice(0, -1)
                : currentSessionMessages;
            return [...candidates].reverse().map(m => {
                const found = getMessageByIdFromInteractionData(data, m.id);
                const locObj = found ? (data.locations || []).find(l => l.id === found.locationId) : undefined;
                const preview = (m.text || '').replace(/\s+/g, ' ').trim();
                const shortPreview = preview.length > 60 ? `${preview.slice(0, 60)}…` : preview;
                return {
                    value: m.id,
                    label: formatCharacterInstanceLabel(m.character.name, m.timelineId),
                    id: m.id.substring(0, 8),
                    extra: `${locObj ? `[${locObj.name}] ` : ''}${shortPreview}`,
                };
            });
        }

        case 'held_key': {
            if (!data || !activeChar) return [];
            const latest = findLatestMessageFromInteractionData(data, activeChar, undefined, activeTimelineId)?.message;
            const physKeys = latest?.physicalKeyIds ?? getCharacterPhysicalKeyIds(data, activeChar) ?? [];
            const remKeys = latest?.remoteKeyIds ?? getCharacterRemoteKeyIds(data, activeChar) ?? [];
            const options: EntityOption[] = [];
            const seen = new Set<string>();
            const resolveKeyLabel = (keyId: string): string => {
                const loc = (data.locations || []).find(l => l.id === keyId);
                if (loc) return loc.name;
                const tr = (data.transports || []).find(t => t.id === keyId);
                if (tr) return tr.name;
                return keyId;
            };
            for (const k of physKeys) {
                if (seen.has(`phys:${k}`)) continue;
                seen.add(`phys:${k}`);
                options.push({
                    value: k,
                    label: resolveKeyLabel(k),
                    id: k.substring(0, 8),
                    extra: 'Physical Key',
                });
            }
            for (const k of remKeys) {
                if (seen.has(`rem:${k}`)) continue;
                seen.add(`rem:${k}`);
                options.push({
                    value: k,
                    label: resolveKeyLabel(k),
                    id: k.substring(0, 8),
                    extra: 'Remote Key',
                });
            }
            return options;
        }

        case 'account':
            return mapStandardEntities(store.allAccounts);

        case 'multiplayer_session':
            return mapStandardEntities(store.allMultiplayerData);

        case 'language_model':
            return store.allLanguageModels.map(m => ({
                value: m.id,
                label: m.name || m.model || m.id,
                id: m.id.substring(0, 8),
                extra: `${m.backend} | ${m.contextLength} ctx`,
            }));

        case 'text_to_speech_model':
            return store.allTextToSpeechModels.map(m => ({
                value: m.id,
                label: m.name || m.model || m.id,
                id: m.id.substring(0, 8),
                extra: `${m.backend}${m.language ? ` | ${m.language}` : ''}`,
            }));

        case 'speech_to_text_model':
            return store.allSpeechToTextModels.map(m => ({
                value: m.id,
                label: m.name || m.model || m.id,
                id: m.id.substring(0, 8),
                extra: `${m.backend}${m.language ? ` | ${m.language}` : ''}`,
            }));

        case 'image_model':
            return store.allImageGenerationModels.map(m => ({
                value: m.id,
                label: m.name || m.model || m.id,
                id: m.id.substring(0, 8),
                extra: `${m.backend}`,
            }));

        case 'video_model':
            return store.allVideoGenerationModels.map(m => ({
                value: m.id,
                label: m.name || m.model || m.id,
                id: m.id.substring(0, 8),
                extra: `${m.backend}`,
            }));

        case 'decision_model':
            return store.allDecisionModels.map(m => ({
                value: m.id,
                label: m.name || m.model || m.id,
                id: m.id.substring(0, 8),
                extra: `${m.backend}`,
            }));

        case 'language_model_strategy':
            return store.allLanguageModelStrategies.map(b => ({
                value: b.id, label: b.name, id: b.id.substring(0, 8), extra: `Max Budget: ${b.maximumBudget}`,
            }));

        case 'text_to_speech_model_strategy':
            return store.allTextToSpeechModelStrategies.map(b => ({
                value: b.id, label: b.name, id: b.id.substring(0, 8), extra: `Max Budget: ${b.maximumBudget}`,
            }));

        case 'speech_to_text_model_strategy':
            return store.allSpeechToTextModelStrategies.map(b => ({
                value: b.id, label: b.name, id: b.id.substring(0, 8), extra: `Max Budget: ${b.maximumBudget}`,
            }));

        case 'image_model_strategy':
            return store.allImageGenerationModelStrategies.map(b => ({
                value: b.id, label: b.name, id: b.id.substring(0, 8), extra: `Max Budget: ${b.maximumBudget}`,
            }));

        case 'video_model_strategy':
            return store.allVideoGenerationModelStrategies.map(b => ({
                value: b.id, label: b.name, id: b.id.substring(0, 8), extra: `Max Budget: ${b.maximumBudget}`,
            }));

        case 'decision_model_strategy':
            return store.allDecisionModelStrategies.map(b => ({
                value: b.id, label: b.name, id: b.id.substring(0, 8), extra: `Max Budget: ${b.maximumBudget}`,
            }));

        case 'audio':
            return data ? mapStandardEntities(store.allAudioTracks) : [];

        case 'clothing':
            return data && localCharacter ? mapStandardEntities(localCharacter.clothings || []) : [];

        case 'item': {
            if (!data || !localCharacter) return [];
            const perspectiveMessageHistory = getPerspectiveMessageHistory(data, localCharacter, characterExternalTextMessageTypes, undefined, activeTimelineId);
            const lastMsg = perspectiveMessageHistory[perspectiveMessageHistory.length - 1];
            if (lastMsg?.inventory) {
                return Object.entries(lastMsg.inventory)
                    .filter(([k]) => !k.startsWith('___'))
                    .map(([k, v]) => ({ value: k, label: k, id: `×${v}`, extra: '' }));
            }
            return [];
        }

        case 'context':
            return data ? mapStandardEntities(store.allContexts) : [];

        case 'prompt_block':
            return data ? mapStandardEntities(store.allPromptBlocks) : [];

        case 'tokenSampler':
            return data ? mapStandardEntities(store.allTokenSamplers) : [];

        case 'stop_pattern':
            return data ? mapStandardEntities(store.allStopPatterns) : [];

        case 'summarizer':
            return data ? mapStandardEntities(store.allSummarizers) : [];

        case 'profile':
            return data ? mapStandardEntities(store.allProfiles) : [];

        case 'world':
            return data ? mapStandardEntities(store.allWorlds) : [];

        case 'memory':
            return data ? mapStandardEntities(store.allMemories) : [];

        case 'rng_table':
            if (!data) return [];
            return (data.contexts || store.allContexts)
                .filter(c => c.text && /^\d+[-:]/.test(c.text || ''))
                .map(c => ({
                    value: c.id,
                    label: c.name || 'Unnamed RNG',
                    id: c.id.substring(0, 8),
                    extra: getEntityDescription(c),
                }));

        case 'dialogue':
            return data ? mapStandardEntities(localCharacter?.dialoguePrompts || []) : [];

        case 'knowledge':
            return data ? mapStandardEntities(localCharacter?.knowledgePrompts || []) : [];

        // ─── Context-Aware State Lists (no duplicated text) ───
        // label = the identifying thing, id = short badge, extra = DIFFERENT metadata only.
        case 'mind_control_command': {
            if (!data || !localCharacter) return [];
            const targetQuery = previousArgs['target'];
            if (!targetQuery) return [];
            const parsed = parseCharacterTimelineKey(targetQuery);
            const targetChar =
                data.participants?.find(p => p.id === parsed.characterId) ||
                store.allCharacters.find(c => c.id === parsed.characterId);
            if (!targetChar) return [];
            const targetTimelineId = parsed.explicitBaseTimeline
                ? undefined
                : (parsed.timelineId ?? findLatestMessageFromInteractionData(data, targetChar)?.message?.timelineId);
            const latestMsg = findLatestMessageFromInteractionData(data, targetChar, undefined, targetTimelineId)?.message;
            if (!latestMsg?.mindControlPrompts) return [];
            // Commands implanted BY the local protagonist on the target.
            const commands = latestMsg.mindControlPrompts[localCharacter.id] || [];
            return commands.map((cmd, i) => ({
                value: String(i + 1),
                label: cmd,
                id: `#${i + 1}`,
                extra: '',
            }));
        }

        case 'attached_transport': {
            if (!data) return [];
            const pullingTransportQuery = previousArgs['transport'];
            if (!pullingTransportQuery) {
                return localCharacter ? mapStandardEntities(getCoLocatedTransports(data, localCharacter)) : [];
            }
            const pullingTransport = data.transports?.find(
                t => t.id === pullingTransportQuery || t.id.startsWith(pullingTransportQuery)
            );
            if (!pullingTransport) return [];
            const latestMsg = getLatestTransportMessage(data, pullingTransport.id);
            const attachedIds = latestMsg?.attachedTransportIds || [];
            return attachedIds.map((id): EntityOption | null => {
                const tr = data.transports?.find(t => t.id === id);
                if (!tr) return null;
                const energy = Math.round(getLiveTransportEnergy(data, tr) * 100) / 100;
                return {
                    value: tr.id,
                    label: tr.name || tr.id,
                    id: tr.id.substring(0, 8),
                    extra: `Cap: ${tr.capacity} | Energy: ${energy}/${tr.maximumEnergy}`,
                };
            }).filter((x): x is EntityOption => x !== null);
        }

        case 'active_timer': {
            if (!data || !localCharacter) return [];
            const latestMsg = findLatestMessageFromInteractionData(data, localCharacter, undefined, activeTimelineId)?.message;
            const timers = latestMsg?.activeToolActions?.timers || [];
            const now = Date.now();
            return timers.map(t => {
                const remaining = t.targetTimestamp - now;
                return {
                    value: t.name,
                    label: t.name,
                    id: 'timer',
                    extra: remaining <= 0 ? 'EXPIRED' : `${formatRemaining(remaining)} remaining`,
                };
            });
        }

        case 'active_stopwatch': {
            if (!data || !localCharacter) return [];
            const latestMsg = findLatestMessageFromInteractionData(data, localCharacter, undefined, activeTimelineId)?.message;
            const stopwatches = latestMsg?.activeToolActions?.stopwatches || [];
            const now = Date.now();
            return stopwatches.map(s => {
                const elapsed = s.pausedElapsedMs !== undefined ? s.pausedElapsedMs : now - s.startTimestamp;
                return {
                    value: s.name,
                    label: s.name,
                    id: 'sw',
                    extra: `${s.pausedElapsedMs !== undefined ? 'Paused' : 'Running'} @ ${formatRemaining(elapsed)}`,
                };
            });
        }

        case 'active_schedule': {
            if (!data || !localCharacter) return [];
            const latestMsg = findLatestMessageFromInteractionData(data, localCharacter, undefined, activeTimelineId)?.message;
            const schedules = latestMsg?.activeToolActions?.schedules || [];
            const now = Date.now();
            return schedules.map(s => ({
                value: s.name,
                label: s.name,
                id: 'sched',
                extra: `${formatRemaining(s.triggerTimestamp - now)} → ${s.action}${s.repeatIntervalMs ? ` (repeats ${formatRemaining(s.repeatIntervalMs)})` : ''}`,
            }));
        }

        case 'active_note': {
            if (!data || !localCharacter) return [];
            const latestMsg = findLatestMessageFromInteractionData(data, localCharacter, undefined, activeTimelineId)?.message;
            const notes = latestMsg?.activeToolActions?.notes || {};
            return Object.entries(notes).map(([k, v]) => ({
                value: k,
                label: k,
                id: 'note',
                extra: v.length > 60 ? `${v.slice(0, 60)}…` : v,
            }));
        }

        case 'trade_offer': {
            if (!data || !localCharacter) return [];
            const latestMsg = findLatestMessageFromInteractionData(data, localCharacter, undefined, activeTimelineId)?.message;
            const myKey = getCharacterTimelineKey(localCharacter.id, activeTimelineId);
            const relevantOffers = [
                ...getIncomingTradeOffers(data, localCharacter.id, activeTimelineId).map(held => held.offer),
                ...(latestMsg?.activeToolActions?.tradeOffers || []).filter(o => o.fromCharacterId === myKey),
            ];
            return relevantOffers.map(o => {
                const give = Object.entries(o.giveItems).map(([k, v]) => `${k}×${v}`).join(', ') || 'nothing';
                const take = Object.entries(o.takeItems).map(([k, v]) => `${k}×${v}`).join(', ') || 'nothing';
                const counterpartKey = o.fromCharacterId === myKey ? o.toCharacterId : o.fromCharacterId;
                const counterpartId = parseCharacterTimelineKey(counterpartKey).characterId;
                const counterpartChar =
                    data.participants?.find(p => p.id === counterpartId) ||
                    store.allCharacters.find(c => c.id === counterpartId);
                return {
                    value: o.id,
                    label: `${give} → ${take}`,
                    id: o.id.substring(0, 8),
                    extra: `${o.fromCharacterId === myKey ? 'to' : 'from'} ${counterpartChar?.name || counterpartKey}`,
                };
            });
        }

        default:
            return [];
    }
}

// ─── Autocomplete Computation ─────────────────────────────────────

/** One breadcrumb segment. `meta` is the muted counter/flag that follows the label, e.g. "3/12" or "text, optional". */
export interface SlashCrumb { label: string; meta?: string; }

export interface SlashAutocompleteComputeResult {
    /** Flat, human-readable breadcrumbs (kept for backwards compatibility). */
    breadcrumbs: string[];
    /** Structured version of `breadcrumbs`, meant for rendering. */
    crumbs: SlashCrumb[];
    options: AutocompleteOption[];
    isComplete: boolean;
    isSlash: boolean;
    activeIndex: number;
    currentQuery: string;
    /**
     * What has actually been typed for the token currently being completed.
     * Differs from `currentQuery` right after an exact command name, where arguments are already offered ('' here).
     */
    effectiveQuery: string;
    /** The argument being completed. Undefined while choosing a command or sub-command. */
    activeArg?: SlashArg;
}

/** Arguments that accept several comma-separated values. */
const MULTI_VALUE_ARG_NAMES: ReadonlySet<string> = new Set(['targets', 'passengers']);
const isMultiValueArg = (arg: { name: string } | undefined): boolean => !!arg && MULTI_VALUE_ARG_NAMES.has(arg.name);

/**
 * Lower is better, -1 means "no match".
 * exact name > name prefix > word start inside the name > anywhere in the name > secondary fields (description, id, ...).
 */
function matchScore(query: string, primary: string, secondary: Array<string | undefined> = [], minSecondaryLength = 1): number {
    if (!query) return 0;
    const q = query.toLowerCase();
    const p = primary.toLowerCase();
    if (p === q) return 0;
    if (p.startsWith(q)) return 1;
    const at = p.indexOf(q);
    if (at > 0) return /[^a-z0-9]/.test(p[at - 1]) ? 2 : 3;
    if (q.length >= minSecondaryLength && secondary.some(s => s?.toLowerCase().includes(q))) return 4;
    return -1;
}

/** Filters by `query` and orders by match quality (stable, so the original order breaks ties). */
function rankByQuery<T>(
    items: T[],
    query: string,
    primary: (item: T) => string,
    secondary?: (item: T) => Array<string | undefined>,
    minSecondaryLength = 1,
): T[] {
    if (!query) return items;
    return items
        .map((item, index) => ({ item, index, score: matchScore(query, primary(item), secondary?.(item), minSecondaryLength) }))
        .filter(r => r.score >= 0)
        .sort((a, b) => a.score - b.score || a.index - b.index)
        .map(r => r.item);
}

export function computeSlashAutocomplete(
    inputText: string,
    interactionData: InteractionData | null,
    localProtagonist: Character | null = null
): SlashAutocompleteComputeResult {
    const raw = inputText.trimStart();
    const isSlash = raw.startsWith('/');

    if (!isSlash) {
        return { breadcrumbs: [], crumbs: [], options: [], isComplete: false, isSlash: false, activeIndex: 0, currentQuery: '', effectiveQuery: '' };
    }

    const availableCommands = getAvailableCommandTree(localProtagonist, interactionData);

    const textAfterSlash = raw.slice(1);
    const parts = textAfterSlash.split(/\s+/).filter(p => p.length > 0);
    const isTypingNewToken = inputText.endsWith(' ');
    const activeIndex = isTypingNewToken ? parts.length : Math.max(0, parts.length - 1);
    const currentQuery = (isTypingNewToken ? '' : parts[activeIndex] || '').toLowerCase();

    const build = (
        crumbs: SlashCrumb[],
        options: AutocompleteOption[],
        isComplete: boolean,
        index: number,
        effectiveQuery: string,
        activeArg?: SlashArg,
    ): SlashAutocompleteComputeResult => ({
        breadcrumbs: crumbs.map(c => (c.meta ? `${c.label} (${c.meta})` : c.label)),
        crumbs,
        options,
        isComplete,
        isSlash: true,
        activeIndex: index,
        currentQuery,
        effectiveQuery,
        activeArg,
    });

    const toCommandOption = (c: SlashCmd): AutocompleteOption => ({ type: 'cmd', value: c.name, label: c.name, id: '', desc: c.desc });

    if (parts.length === 0) {
        return build(
            [{ label: 'Command', meta: `${availableCommands.length}` }],
            availableCommands.map(toCommandOption),
            false, activeIndex, currentQuery,
        );
    }

    const cmd = availableCommands.find(c => c.name === parts[0]);
    if (!cmd) {
        const filtered = rankByQuery(availableCommands, parts[0], c => c.name, c => [c.desc], 3);
        return build(
            [{ label: 'Command', meta: `${filtered.length}/${availableCommands.length}` }],
            filtered.map(toCommandOption),
            false, activeIndex, currentQuery,
        );
    }

    const pastCommand = isTypingNewToken || activeIndex > 0;
    const effectiveIndex = pastCommand ? activeIndex : 1;
    const effectiveQuery = pastCommand ? currentQuery : '';
    const trail = (sub?: SlashSub): SlashCrumb[] => [{ label: cmd.name }, ...(sub ? [{ label: sub.name }] : [])];
    const complete = (sub?: SlashSub) => build([...trail(sub), { label: 'Complete ✓' }], [], true, effectiveIndex, effectiveQuery);

    const resolveArgAutocomplete = (
        arg: SlashArg,
        crumbTrail: SlashCrumb[],
        previousArgs: Record<string, string>,
        queryOverride = effectiveQuery,
        indexOverride = effectiveIndex,
    ): SlashAutocompleteComputeResult => {
        const optionalFlag = arg.optional ? ', optional' : '';
        if (arg.type === 'text') {
            const filteredByQuery = !queryOverride || arg.example?.toLowerCase().includes(queryOverride);
            const exampleOpts: AutocompleteOption[] = filteredByQuery && arg.example
                ? [{ type: 'example', value: arg.example, label: arg.example, id: 'example', desc: `e.g. ${arg.example} - ${arg.desc}` }]
                : [];
            return build([...crumbTrail, { label: arg.name, meta: `text${optionalFlag}` }], exampleOpts, false, indexOverride, queryOverride, arg);
        }

        let queryForFilter = queryOverride;
        let alreadyPicked: Set<string> | null = null;
        if (queryOverride.includes(',')) {
            const lastComma = queryOverride.lastIndexOf(',');
            queryForFilter = queryOverride.substring(lastComma + 1);
            if (isMultiValueArg(arg)) {
                alreadyPicked = new Set(queryOverride.substring(0, lastComma).split(',').filter(Boolean));
            }
        }

        const entities = getEntityOptions(arg.type, interactionData, localProtagonist, previousArgs)
            .filter(e => !alreadyPicked?.has(e.value.toLowerCase()));
        const filtered = rankByQuery(entities, queryForFilter, e => e.label, e => [e.id, e.value, e.extra]);
        return build(
            [...crumbTrail, { label: arg.name, meta: `${filtered.length}/${entities.length}${optionalFlag}` }],
            filtered.map(e => ({ type: 'arg' as const, value: e.value, label: e.label, id: e.id, desc: e.extra || '' })),
            false, indexOverride, queryOverride, arg,
        );
    };

    if (effectiveIndex === 1) {
        if (cmd.subs && cmd.subs.length > 0) {
            const filtered = rankByQuery(cmd.subs, effectiveQuery, s => s.name, s => [s.desc], 3);
            return build(
                [{ label: cmd.name }, { label: 'Subcommand', meta: `${filtered.length}/${cmd.subs.length}` }],
                filtered.map(s => ({ type: 'sub' as const, value: s.name, label: s.name, id: '', desc: s.desc })),
                false, effectiveIndex, effectiveQuery,
            );
        }
        if (cmd.args && cmd.args.length > 0) {
            return resolveArgAutocomplete(cmd.args[0], trail(), {});
        }
        return complete();
    }

    const sub = cmd.subs?.find(s => s.name === parts[1]);
    const args = sub ? sub.args : cmd.args;

    if (!args || args.length === 0) {
        return complete(sub);
    }

    const argOffset = sub ? 2 : 1;
    const argIndex = effectiveIndex - argOffset;

    // Build the context map of already-typed positional args (name -> raw token).
    const previousArgs: Record<string, string> = {};
    for (let i = 0; i < argIndex; i++) {
        if (args[i] && parts[argOffset + i]) {
            previousArgs[args[i].name] = parts[argOffset + i];
        }
    }

    if (argIndex < args.length) {
        return resolveArgAutocomplete(args[argIndex], trail(sub), previousArgs);
    }

    const lastArgIdx = args.length - 1;
    const lastArg = args[lastArgIdx];
    if (lastArg && lastArg.type === 'text') {
        const lastArgTokenIdx = argOffset + lastArgIdx;
        const multiWordQuery = parts.slice(lastArgTokenIdx).join(' ').toLowerCase();
        return resolveArgAutocomplete(lastArg, trail(sub), previousArgs, multiWordQuery, lastArgTokenIdx);
    }

    return complete(sub);
}

export function applySlashSelection(
    opt: { value: string },
    inputText: string,
    activeIndex: number
): string {
    const rawText = inputText.trimStart();
    if (!rawText.startsWith('/')) return inputText;

    const afterSlash = rawText.slice(1);
    const currentParts = afterSlash.split(/\s+/).filter(p => p.length > 0);
    const isTypingNewToken = inputText.endsWith(' ');

    let newValue = opt.value;
    let isTargetsArg = false;
    let isTrailingTextArg = false;

    const isKnownCommand = currentParts.length > 0 && COMMAND_TREE.some(c => c.name === currentParts[0]);
    let targetIndex = activeIndex;
    if (isKnownCommand && targetIndex === 0 && !isTypingNewToken) {
        targetIndex = 1;
    }

    const cmd = COMMAND_TREE.find(c => c.name === currentParts[0]);
    if (cmd) {
        const pastCommand = isTypingNewToken || targetIndex > 0;
        const effectiveIndex = pastCommand ? targetIndex : 1;
        const sub = cmd.subs?.find(s => s.name === currentParts[1]);
        const args = sub ? sub.args : cmd.args;
        const argOffset = sub ? 2 : 1;
        const argIndex = effectiveIndex - argOffset;
        if (args && argIndex >= 0 && argIndex < args.length) {
            if (isMultiValueArg(args[argIndex])) {
                isTargetsArg = true;
            }
            if (argIndex === args.length - 1 && args[argIndex].type === 'text') {
                isTrailingTextArg = true;
            }
        }
    }

    if (isTargetsArg) {
        // Multi-value token: "a,b,<partial>". The partial tail (if any) is replaced by the pick,
        // picks already in the list are never duplicated, and a brand-new token starts a new list.
        const isNewToken = isTypingNewToken || targetIndex >= currentParts.length;
        const tokenIndex = isNewToken ? currentParts.length : targetIndex;
        const existing = isNewToken ? '' : currentParts[tokenIndex];
        const lastComma = existing.lastIndexOf(',');
        const picked = (lastComma === -1 ? '' : existing.substring(0, lastComma)).split(',').filter(Boolean);
        const merged = (picked.includes(opt.value) ? picked : [...picked, opt.value]).join(',');

        if (isNewToken) currentParts.push(merged);
        else currentParts[tokenIndex] = merged;
        return `/${currentParts.join(' ')}`;
    }

    if (isTrailingTextArg && targetIndex < currentParts.length) {
        currentParts.splice(targetIndex, currentParts.length - targetIndex, newValue);
        return `/${currentParts.join(' ')}`;
    }

    if (!isTypingNewToken && targetIndex < currentParts.length) {
        const currentPart = currentParts[targetIndex];
        const lastComma = currentPart.lastIndexOf(',');
        if (lastComma !== -1) {
            newValue = `${currentPart.substring(0, lastComma + 1)}${opt.value}`;
        }
    }

    if (isTypingNewToken || targetIndex >= currentParts.length) {
        currentParts.push(newValue);
    } else {
        currentParts[targetIndex] = newValue;
    }

    return `/${currentParts.join(' ')}`;
}

const collapseWhitespace = (s: string) => s.trim().replace(/\s+/g, ' ');

/**
 * Same as `applySlashSelection`, but picking something that is already fully typed starts the next token
 * instead of leaving the menu stuck on the same list (e.g. "/transport move" + Enter → "/transport move ").
 */
export function commitSlashSelection(
    opt: { value: string },
    inputText: string,
    activeIndex: number
): string {
    const next = applySlashSelection(opt, inputText, activeIndex);
    if (collapseWhitespace(next) === collapseWhitespace(inputText) && !/\s$/.test(inputText)) {
        return `${next} `;
    }
    return next;
}

export type SlashEnterAction =
    | { kind: 'apply'; option: AutocompleteOption }
    | { kind: 'submit' };

/**
 * Decides what Enter does while the menu is open.
 *  - Free-text examples are only hints: they are inserted when nothing has been typed yet (and the argument is required,
 *    or the user navigated to the example); once the user typed their own text, Enter sends it.
 *  - Optional arguments with nothing typed: Enter sends the command as is, unless the user explicitly navigated to an option.
 *  - Otherwise Enter picks the highlighted option.
 */
export function resolveSlashEnterAction(input: {
    options: AutocompleteOption[];
    selectedIndex: number;
    effectiveQuery: string;
    activeArg?: SlashArg;
    hasNavigated: boolean;
}): SlashEnterAction {
    const option = input.options[input.selectedIndex];
    if (!option) return { kind: 'submit' };

    if (option.type === 'example') {
        // An optional argument's example is only inserted when the user walked to it on purpose.
        const wanted = !input.activeArg?.optional || input.hasNavigated;
        return input.effectiveQuery === '' && wanted
            ? { kind: 'apply', option }
            : { kind: 'submit' };
    }

    if (input.activeArg?.optional && input.effectiveQuery === '' && !input.hasNavigated) {
        return { kind: 'submit' };
    }

    return { kind: 'apply', option };
}