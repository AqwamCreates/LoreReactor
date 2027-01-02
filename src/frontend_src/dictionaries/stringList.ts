// src/frontend_src/dictionaries/stringList.ts

// Segment / Position marker delimiters: ⟦ ... ⟧ (U+27E6 / U+27E7)
export const segmentMarkerStartString = '⟦';
export const segmentMarkerEndString = '⟧';

// Tool Call delimiters: ⟨ ... ⟩ (U+27E8 / U+27E9)
export const toolCallStartString = '⟨';
export const toolCallEndString = '⟩';

// Tool Observation / Result delimiters: ⟪ ... ⟫ (U+27EA / U+27EB)
export const toolResultStartString = '⟪';
export const toolResultEndString = '⟫';

// In-Place Generated File / Media delimiters: ⟬ ... ⟭ (U+27EC / U+27ED)
export const outputFileStartString = '⟬';
export const outputFileEndString = '⟭';

// Difference Command delimiters: ⟮ ... ⟯ (U+27EE / U+27EF)
export const differenceCommandStartString = '⟮';
export const differenceCommandEndString = '⟯';

// Difference Input delimiters: ⦃ ... ⦄ (U+2983 / U+2984)
export const differenceInputStartString = '⦃';
export const differenceInputEndString = '⦄';

// Hidden Content delimiters: ⦅ ... ⦆ (U+2985 / U+2986)
export const hideStartString = '⦅';
export const hideEndString = '⦆';

// Silent Content delimiters: ⦇ ... ⦈ (U+2987 / U+2988)
export const silentStartString = '⦇';
export const silentEndString = '⦈';

// Invisible Content delimiters: ⦉ ... ⦊ (U+2989 / U+298A)
export const invisibleStartString = '⦉';
export const invisibleEndString = '⦊';

// Imperceptible Content delimiters: ⦋ ... ⦌ (U+298B / U+298C)
export const imperceptibleStartString = '⦋';
export const imperceptibleEndString = '⦌';

// Scratch Content delimiters: ⦍ ... ⦐ (U+298D / U+2990)
// Private reasoning only: stripped from the model output the moment generation completes,
// so it is never stored, displayed, or fed back into later prompts.
export const draftStartString = '⦍';
export const draftEndString = '⦐';

// Interrupted Content delimiters: ⦑ ... ⦒ (U+2991 / U+2992)
// The unsaid rest of a cut-off sentence: stored with the message, never displayed in the UI.
export const interruptStartString = '⦑';
export const interruptEndString = '⦒';

export const timelineIdSeparator = '.';