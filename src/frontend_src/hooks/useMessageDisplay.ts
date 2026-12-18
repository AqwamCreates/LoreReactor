// src/frontend_src/hooks/useMessageDisplay.ts
import { useMemo } from 'react';
import type { Character, TextMessage } from '../types';
import { compileMessageDisplayText } from '../utilities/textDisplayCompiler';

/**
 * Centralized hook to compile a single message's display text.
 * Accepts either a TextMessage object or a raw string (e.g., streaming text).
 */
export function useCompiledMessageText(
    target: TextMessage | string | null | undefined,
    characterOverride?: Character
): string {

    return useMemo(() => {
        return compileMessageDisplayText(target, characterOverride);
    }, [target, characterOverride]);
}