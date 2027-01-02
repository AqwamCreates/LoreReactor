// src/frontend_src/hooks/useMessageActions.ts
import { useCallback } from 'react';
import type { InteractionData } from '../types';
import { useUIStore } from './useUIStore'; // ✅ Updated Import
import { learnFromManualEdits } from '../utilities/textDisplayReformatter';
import { editChatMessageInInteractionData, massDeleteMessagesInInteractionData } from '../utilities/interactionDataLogic';
import type { HistoryMessage } from '../types';

interface UseMessageActionsOptions {
    interactionData: InteractionData | null;
    isModelReady: boolean | undefined;
    isLoading: boolean;
    setInteractionData: (data: InteractionData) => void;
    regenerateFromMessage: (id: string, protagonistIds: string[]) => Promise<void>;
    addToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function useMessageActions(options: UseMessageActionsOptions) {
    const {
        interactionData, isModelReady, isLoading,
        setInteractionData, regenerateFromMessage, addToast,
    } = options;

    const handleSaveEdit = useCallback(async () => {
        // ✅ Reaches into UI Store
        const { editingId, editDraft, setEditingState } = useUIStore.getState();
        if (!interactionData || !editingId) return;
        
        try {
            let oldMsg: Extract<HistoryMessage, { text?: unknown }> | null = null;
            for (const msgs of Object.values(interactionData.interactionHistories || {})) {
                const found = msgs.find(m => m.id === editingId);
                if (found && 'text' in found) {
                    oldMsg = found;
                    break;
                }
            }
            
            if (oldMsg?.text !== undefined) learnFromManualEdits(oldMsg.text, editDraft);

            const updated = await editChatMessageInInteractionData(interactionData, editingId, editDraft);
            
            setInteractionData(updated);
            setEditingState(null, '');
            addToast('Message edited.', 'success');
        } catch (e) {
            addToast((e as Error).message, 'error');
        }
    }, [interactionData, setInteractionData, addToast]);

    const handleRegenerateFromEdit = useCallback(async () => {
        const { editingId, editDraft, setEditingState } = useUIStore.getState();
        if (!interactionData || !editingId) return;
        if (!isModelReady || isLoading) return;
        
        try {
            const updatedData = await editChatMessageInInteractionData(interactionData, editingId, editDraft);
            
            setInteractionData(updatedData);
            setEditingState(null, '');
            
            await regenerateFromMessage(editingId, updatedData.protagonistIds || []);
        } catch (e) {
            addToast((e as Error).message, 'error');
        }
    }, [interactionData, isModelReady, isLoading, setInteractionData, regenerateFromMessage, addToast]);

    const handleConfirmMassDelete = useCallback(async () => {
        const { massDeleteId, setMassDeleteId } = useUIStore.getState();
        if (!interactionData || !massDeleteId) return;

        try {
            const updatedData = await massDeleteMessagesInInteractionData(interactionData, massDeleteId);
            setInteractionData(updatedData);
            setMassDeleteId(null);
            addToast('Messages deleted.', 'success');
        } catch (e) {
            addToast((e as Error).message, 'error');
        }
    }, [interactionData, setInteractionData, addToast]);

    return {
        handleSaveEdit,
        handleRegenerateFromEdit,
        handleConfirmMassDelete,
    };
}