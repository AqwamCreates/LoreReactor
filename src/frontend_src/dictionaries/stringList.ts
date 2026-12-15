// src/frontend_src/dictionaries/stringList.ts

// Segment / Position marker delimiters: ⟦ ... ⟧ (U+27E6 / U+27E7)
export const segmentMarkerStartString = '⟦';
export const segmentMarkerEndString = '⟧';

// Tool Call delimiters: ⟪ ... ⟫ (U+27EA / U+27EB)
export const toolCallStartString = '⟪';
export const toolCallEndString = '⟫';

// Tool Observation / Result delimiters: ⟬ ... ⟭ (U+27EC / U+27ED)
export const toolResultStartString = '⟬';
export const toolResultEndString = '⟭';

// In-Place Generated File / Media delimiters: ⟮ ... ⟯ (U+27EE / U+27EF)
export const outputFileStartString = '⟮';
export const outputFileEndString = '⟯';

// Hidden Content delimiters: ⦃ ... ⦄ (U+2983 / U+2984)
export const hideStartString = '⦃';
export const hideEndString = '⦄';

// Silent Content delimiters: ⦅ ... ⦆ (U+2985 / U+2986)
export const silentStartString = '⦅';
export const silentEndString = '⦆';

// Invisible Content delimiters: ⦇ ... ⦈ (U+2987 / U+2988)
export const invisibleStartString = '⦇';
export const invisibleEndString = '⦈';

// Imperceptible Content delimiters: ⦉ ... ⦊ (U+2989 / U+298A)
export const imperceptibleStartString = '⦉';
export const imperceptibleEndString = '⦊';

// Timeline Separator
export const timelineIdSeparator = '.';