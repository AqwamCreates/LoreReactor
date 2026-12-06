// src/frontend_src/hooks/useEntityModals.ts

import { useState, useCallback } from 'react';
import { useToast } from '../contexts/ToastContext';
import type { entityType, Entity } from '../types';

export interface EntityConfiguration<T = any> {
    saveFunction: (item: T) => Promise<boolean>;
    deleteFunction?: (identifier: string) => Promise<boolean>;
    entityLabel: string;
}

export interface EntityModalController<T = any> {
    isOpen: boolean;
    selectedItem: T | null;
    isReadOnly: boolean;
    onOpen: (selectedItem?: T, isReadOnly?: boolean, onSaveRedirect?: (item: T) => void) => void;
    onClose: () => void;
    onSave: (item: T) => Promise<void>;
    onDelete: (identifier: string, silent?: boolean) => Promise<void>;
}

export function useEntityModals(entityConfigurations: Record<entityType, EntityConfiguration<any> | undefined>) {
    const { addToast } = useToast();
    
    const [activeModal, setActiveModal] = useState<{ 
        entityType: entityType; 
        selectedItem: Entity | null; 
        isReadOnly: boolean;
        onSaveRedirect?: (item: any) => void;
    } | null>(null);

    const onOpenModal = useCallback((
        entityType: entityType,
        selectedItem?: Entity,
        isReadOnly = false,
        onSaveRedirect?: (item: any) => void,
    ) => {
        setActiveModal({ entityType, selectedItem: selectedItem || null, isReadOnly, onSaveRedirect });
    }, []);

    const onCloseModal = useCallback(() => {
        setActiveModal(null);
    }, []);

    const onSave = useCallback(async (item: Entity, entityTypeOverride?: entityType) => {
        const targetEntityType = entityTypeOverride || activeModal?.entityType;
        if (!targetEntityType) return;

        const configuration = entityConfigurations[targetEntityType];
        if (!configuration) return;

        if (activeModal?.entityType === targetEntityType && activeModal.onSaveRedirect) {
            activeModal.onSaveRedirect(item);
            addToast(`Applied ${configuration.entityLabel.toLowerCase()} changes to AI recommendation.`, 'success');
            onCloseModal();
            return;
        }

        const isSuccessful = await configuration.saveFunction(item);
        if (isSuccessful) {
            addToast(`${configuration.entityLabel} saved successfully!`, 'success');
            onCloseModal();
        } else {
            addToast(`Failed to save ${configuration.entityLabel.toLowerCase()}.`, 'error');
        }
    }, [activeModal, entityConfigurations, addToast, onCloseModal]);

    const onDelete = useCallback(async (
        identifier: string,
        entityTypeOverride?: entityType,
        silent = false,
    ) => {
        const targetEntityType = entityTypeOverride || activeModal?.entityType;
        if (!targetEntityType) return;
        const configuration = entityConfigurations[targetEntityType];
        if (!configuration?.deleteFunction) return;

        const isSuccessful = await configuration.deleteFunction(identifier);
        if (isSuccessful) {
            if (!silent) {
                addToast(`${configuration.entityLabel} deleted.`, 'info');
            }
            if (activeModal?.entityType === targetEntityType) {
                onCloseModal();
            }
        } else if (!silent) {
            addToast(`Failed to delete ${configuration.entityLabel.toLowerCase()}.`, 'error');
        }
    }, [activeModal, entityConfigurations, addToast, onCloseModal]);

    const getModalProperties = useCallback(<T = any>(entityType: entityType): EntityModalController<T> => {
        const isCurrent = activeModal?.entityType === entityType;

        return {
            isOpen: isCurrent,
            selectedItem: (isCurrent ? activeModal.selectedItem : null) as T | null,
            isReadOnly: isCurrent ? activeModal.isReadOnly : false,
            onOpen: (selectedItem?: T, isReadOnly?: boolean, onSaveRedirect?: (item: T) => void) =>
                onOpenModal(entityType, selectedItem as Entity | undefined, isReadOnly ?? false, onSaveRedirect),
            onClose: onCloseModal,
            onSave: (item: T) => onSave(item as Entity, entityType),
            onDelete: (identifier: string, silent = false) => onDelete(identifier, entityType, silent),
        };
    }, [activeModal, onOpenModal, onCloseModal, onSave, onDelete]);

    return {
        activeModal,
        onOpenModal,
        onCloseModal,
        onSave,
        onDelete,
        getModalProperties,
    };
}