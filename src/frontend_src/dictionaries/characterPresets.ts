// src/frontend_src/dictionaries/characterPresets.ts

export type emotion = 'neutral'| 'admiration'| 'amusement'| 'anger'| 'annoyance'| 'approval'|
    'caring'| 'confusion'| 'curiosity'| 'desire'| 'disappointment'|
    'disapproval'| 'disgust'| 'embarrassment'| 'excitement'| 'fear'|
    'gratitude'| 'grief'| 'joy'| 'love'| 'nervousness'|
    'optimism'| 'pride'| 'realization'| 'relief'| 'remorse'|
    'sadness'| 'surprise'

export const emotions: emotion[] = [
    'neutral', 'admiration', 'amusement', 'anger', 'annoyance', 'approval',
    'caring', 'confusion', 'curiosity', 'desire', 'disappointment',
    'disapproval', 'disgust', 'embarrassment', 'excitement', 'fear',
    'gratitude', 'grief', 'joy', 'love', 'nervousness',
    'optimism', 'pride', 'realization', 'relief', 'remorse',
    'sadness', 'surprise',
] as const;

export type notSafeForWorkAction = 'vaginal sex'| 'oral sex'| 'anal sex'| 'hand jobs'| 'fingering'| 'humping'| 'grinding'

export const notSafeForWorkActions: notSafeForWorkAction[] = [
    'vaginal sex', 'oral sex', 'anal sex', 'hand jobs',
    'fingering', 'humping', 'grinding',
] as const;