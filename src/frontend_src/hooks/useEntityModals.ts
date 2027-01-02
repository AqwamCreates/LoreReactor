// src/frontend_src/hooks/useEntityModals.ts

import { useState, useCallback } from 'react';
import { useToast } from '../contexts/ToastContext';
import type { entityType, Entity, EntityByType } from '../types';

export interface EntityConfiguration<T = Entity> {
    // Method syntax on purpose: lets a config for one entity kind be used where `Entity` is expected.
    saveFunction(item: T): Promise<boolean>;
    deleteFunction?: (identifier: string) => Promise<boolean>;
    entityLabel: string;
}

export interface EntityModalController<T = Entity> {
    isOpen: boolean;
    selectedItem: T | null;
    isReadOnly: boolean;
    onOpen: (selectedItem?: T, isReadOnly?: boolean, onSaveRedirect?: (item: T) => void) => void;
    onClose: () => void;
    onSave: (item: T) => Promise<void>;
    onDelete: (identifier: string, silent?: boolean) => Promise<void>;
}

export function useEntityModals(entityConfigurations: { [K in entityType]: EntityConfiguration<EntityByType[K]> | undefined }) {
    const { addToast } = useToast();
    
    const [activeModal, setActiveModal] = useState<{ 
        entityType: entityType; 
        selectedItem: Entity | null; 
        isReadOnly: boolean;
        onSaveRedirect?: (item: Entity) => void;
    } | null>(null);

    const onOpenModal = useCallback(<T extends Entity>(
        entityType: entityType,
        selectedItem?: T,
        isReadOnly = false,
        onSaveRedirect?: (item: T) => void,
    ) => {
        setActiveModal({
            entityType,
            selectedItem: selectedItem || null,
            isReadOnly,
            // The modal only ever saves the kind of entity it was opened with.
            onSaveRedirect: onSaveRedirect as ((item: Entity) => void) | undefined,
        });
    }, []);

    const onCloseModal = useCallback(() => {
        setActiveModal(null);
    }, []);

    const onSave = useCallback(async (item: Entity, entityTypeOverride?: entityType) => {
        const targetEntityType = entityTypeOverride || activeModal?.entityType;
        if (!targetEntityType) return;

        const configuration: EntityConfiguration | undefined = entityConfigurations[targetEntityType];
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

    const getModalProperties = useCallback(<T extends Entity = Entity>(entityType: entityType): EntityModalController<T> => {
        const isCurrent = activeModal?.entityType === entityType;

        return {
            isOpen: isCurrent,
            selectedItem: (isCurrent ? activeModal.selectedItem : null) as T | null,
            isReadOnly: isCurrent ? activeModal.isReadOnly : false,
            onOpen: (selectedItem?: T, isReadOnly?: boolean, onSaveRedirect?: (item: T) => void) =>
                onOpenModal(entityType, selectedItem, isReadOnly ?? false, onSaveRedirect),
            onClose: onCloseModal,
            onSave: (item: T) => onSave(item, entityType),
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