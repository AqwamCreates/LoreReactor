// src/frontend_src/components/WorldEditorModal.tsx

import { useState } from 'react';
import type { World } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { useChatStore } from '../hooks/useChatStore';
import { EntitySelectList } from './EntitySelectList';
import { v4 as uuidv4 } from 'uuid';
import '../main.css';

export function WorldEditorModal() {
    const {
        entityModals,
        allCharacters,
        allContexts,
        allLocations,
        allProfiles,
        allAudioTracks,
        allTransports,
        allEvents,
    } = useEntitiesStore();

    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingWorld,
    } = entityModals.getModalProperties<World>('world');

    const interactionData = useChatStore(state => state.interactionData);

    // Derive current session IDs for the "Copy From Chat" shortcuts
    const selectedCharacterIds = interactionData?.participants.map(p => p.id) || [];
    const currentContextIds = interactionData?.contexts?.map(c => c.id) || [];
    const currentLocationIds = interactionData?.locations?.map(l => l.id) || [];
    const currentAudioTrackIds = interactionData?.audioTracks?.map(a => a.id) || [];
    const currentTransportIds = interactionData?.transports?.map(t => t.id) || [];
    const currentEventIds = interactionData?.events?.map(e => e.id) || [];
    const currentProfileId = interactionData?.profile?.id;

    const [name, setName] = useState(existingWorld?.name ?? '');
    const [description, setDescription] = useState(existingWorld?.description ?? '');
    const [charIds, setCharIds] = useState<string[]>(existingWorld ? [...(existingWorld.characterIds || [])] : []);
    const [ctxIds, setCtxIds] = useState<string[]>(existingWorld ? [...(existingWorld.contextIds || [])] : []);
    const [locIds, setLocIds] = useState<string[]>(existingWorld ? [...(existingWorld.locationIds || [])] : []);
    const [audioTrackIds, setAudioTrackIds] = useState<string[]>(existingWorld ? [...(existingWorld.audioTrackIds || [])] : []);
    const [transportIds, setTransportIds] = useState<string[]>(existingWorld ? [...(existingWorld.transportIds || [])] : []);
    const [eventIds, setEventIds] = useState<string[]>(existingWorld ? [...(existingWorld.eventIds || [])] : []);
    const [profileId, setProfileId] = useState(existingWorld?.profileId ?? '');

    const [charSearch, setCharSearch] = useState('');
    const [ctxSearch, setCtxSearch] = useState('');
    const [locSearch, setLocSearch] = useState('');
    const [audioSearch, setAudioSearch] = useState('');
    const [transportSearch, setTransportSearch] = useState('');
    const [eventSearch, setEventSearch] = useState('');

    const toggleInList = (_ids: string[], setIds: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
        setIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    };

    const buildWorld = (isNewClone: boolean): World | null => {
        if (!name) return null;
        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingWorld?.id || uuidv4()),
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            characterIds: charIds,
            contextIds: ctxIds,
            locationIds: locIds,
            audioTrackIds: audioTrackIds,
            transportIds: transportIds,
            eventIds: eventIds,
            profileId: profileId || undefined,
            firstCreatedTimestamp: isNewClone ? now : (existingWorld?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSave = () => {
        const world = buildWorld(false);
        if (!world) return;
        onSave(world);
        onClose();
    };

    const handleClone = () => {
        const clonedWorld = buildWorld(true);
        if (!clonedWorld) return;
        onSave(clonedWorld);
        onClose();
    };

    const copyCharsFromChat = () => setCharIds([...selectedCharacterIds]);
    const copyCtxsFromChat = () => setCtxIds([...currentContextIds]);
    const copyLocsFromChat = () => setLocIds([...currentLocationIds]);
    const copyAudioFromChat = () => setAudioTrackIds([...currentAudioTrackIds]);
    const copyTransportsFromChat = () => setTransportIds([...currentTransportIds]);
    const copyEventsFromChat = () => setEventIds([...currentEventIds]);
    const copyProfileFromChat = () => setProfileId(currentProfileId || '');

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingWorld ? `${isReadOnly ? 'View' : 'Edit'} World` : 'Create New World'}</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>
                            {isReadOnly ? 'Close' : 'Cancel'}
                        </button>
                        {!isReadOnly && existingWorld && (
                            <button type="button" className="editor-button editor-button-cancel" onClick={handleClone} disabled={!name}>Clone</button>
                        )}
                        {!isReadOnly && (
                            <button type="button" className="editor-button editor-button-save" onClick={handleSave} disabled={!name}>Save</button>
                        )}
                    </div>
                </div>

                <div className="modal-body editor-modal-body">
                    <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0 }}>
                        {/* Name & Description */}
                        <div className="editor-section">
                            <span className="editor-section-title">World Info</span>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <div>
                                    <label className="editor-label">Name <span className="context-required-asterisk">*</span></label>
                                    <input 
                                        type="text" 
                                        readOnly={isReadOnly}
                                        className={`editor-input ${!name ? 'error' : ''}`} 
                                        value={name} 
                                        onChange={e => setName(e.target.value)} 
                                        placeholder="e.g., Eldoria Campaign" 
                                    />
                                </div>
                                <div>
                                    <label className="editor-label">Description</label>
                                    <textarea 
                                        className="editor-textarea" 
                                        readOnly={isReadOnly}
                                        rows={2} 
                                        value={description} 
                                        onChange={e => setDescription(e.target.value)} 
                                        placeholder="Optional description..." 
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Characters */}
                        <div className="editor-section">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span className="editor-section-title" style={{ margin: 0 }}>Characters ({charIds.length})</span>
                                {!isReadOnly && selectedCharacterIds.length > 0 && (
                                    <button type="button" className="model-usage-button model-usage-button-active" style={{ fontSize: '0.6rem', padding: '3px 8px', minHeight: '24px' }} onClick={copyCharsFromChat}>
                                        Copy From Chat
                                    </button>
                                )}
                            </div>
                            <EntitySelectList 
                                label="Characters" 
                                items={allCharacters} 
                                selectedIds={charIds}
                                onToggle={id => toggleInList(charIds, setCharIds, id)}
                                searchQuery={charSearch} 
                                onSearchChange={setCharSearch} 
                                disabled={isReadOnly}
                            />
                        </div>

                        {/* Contexts */}
                        <div className="editor-section">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span className="editor-section-title" style={{ margin: 0 }}>Contexts ({ctxIds.length})</span>
                                {!isReadOnly && currentContextIds.length > 0 && (
                                    <button type="button" className="model-usage-button model-usage-button-active" style={{ fontSize: '0.6rem', padding: '3px 8px', minHeight: '24px' }} onClick={copyCtxsFromChat}>
                                        Copy From Chat
                                    </button>
                                )}
                            </div>
                            <EntitySelectList 
                                label="Contexts" 
                                items={allContexts} 
                                selectedIds={ctxIds}
                                onToggle={id => toggleInList(ctxIds, setCtxIds, id)}
                                searchQuery={ctxSearch} 
                                onSearchChange={setCtxSearch} 
                                disabled={isReadOnly}
                            />
                        </div>

                        {/* Locations */}
                        <div className="editor-section">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span className="editor-section-title" style={{ margin: 0 }}>Locations ({locIds.length})</span>
                                {!isReadOnly && currentLocationIds.length > 0 && (
                                    <button type="button" className="model-usage-button model-usage-button-active" style={{ fontSize: '0.6rem', padding: '3px 8px', minHeight: '24px' }} onClick={copyLocsFromChat}>
                                        Copy From Chat
                                    </button>
                                )}
                            </div>
                            <EntitySelectList 
                                label="Locations" 
                                items={allLocations} 
                                selectedIds={locIds}
                                onToggle={id => toggleInList(locIds, setLocIds, id)}
                                searchQuery={locSearch} 
                                onSearchChange={setLocSearch} 
                                disabled={isReadOnly}
                            />
                        </div>

                        {/* Audio Tracks */}
                        <div className="editor-section">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span className="editor-section-title" style={{ margin: 0 }}>Audio Tracks ({audioTrackIds.length})</span>
                                {!isReadOnly && currentAudioTrackIds.length > 0 && (
                                    <button type="button" className="model-usage-button model-usage-button-active" style={{ fontSize: '0.6rem', padding: '3px 8px', minHeight: '24px' }} onClick={copyAudioFromChat}>
                                        Copy From Chat
                                    </button>
                                )}
                            </div>
                            <EntitySelectList 
                                label="Audio Tracks" 
                                items={allAudioTracks} 
                                selectedIds={audioTrackIds}
                                onToggle={id => toggleInList(audioTrackIds, setAudioTrackIds, id)}
                                searchQuery={audioSearch} 
                                onSearchChange={setAudioSearch} 
                                disabled={isReadOnly}
                            />
                        </div>

                        {/* Transports */}
                        <div className="editor-section">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span className="editor-section-title" style={{ margin: 0 }}>Transports ({transportIds.length})</span>
                                {!isReadOnly && currentTransportIds.length > 0 && (
                                    <button type="button" className="model-usage-button model-usage-button-active" style={{ fontSize: '0.6rem', padding: '3px 8px', minHeight: '24px' }} onClick={copyTransportsFromChat}>
                                        Copy From Chat
                                    </button>
                                )}
                            </div>
                            <EntitySelectList 
                                label="Transports" 
                                items={allTransports} 
                                selectedIds={transportIds}
                                onToggle={id => toggleInList(transportIds, setTransportIds, id)}
                                searchQuery={transportSearch} 
                                onSearchChange={setTransportSearch} 
                                disabled={isReadOnly}
                            />
                        </div>

                        {/* Events */}
                        <div className="editor-section">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span className="editor-section-title" style={{ margin: 0 }}>Events ({eventIds.length})</span>
                                {!isReadOnly && currentEventIds.length > 0 && (
                                    <button type="button" className="model-usage-button model-usage-button-active" style={{ fontSize: '0.6rem', padding: '3px 8px', minHeight: '24px' }} onClick={copyEventsFromChat}>
                                        Copy From Chat
                                    </button>
                                )}
                            </div>
                            <EntitySelectList 
                                label="Events" 
                                items={allEvents} 
                                selectedIds={eventIds}
                                onToggle={id => toggleInList(eventIds, setEventIds, id)}
                                searchQuery={eventSearch} 
                                onSearchChange={setEventSearch} 
                                disabled={isReadOnly}
                            />
                        </div>

                        {/* Profile */}
                        <div className="editor-section">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span className="editor-section-title" style={{ margin: 0 }}>Profile</span>
                                {!isReadOnly && currentProfileId && (
                                    <button type="button" className="model-usage-button model-usage-button-active" style={{ fontSize: '0.6rem', padding: '3px 8px', minHeight: '24px' }} onClick={copyProfileFromChat}>
                                        Copy from Chat
                                    </button>
                                )}
                            </div>
                            <select 
                                className="editor-select" 
                                value={profileId} 
                                onChange={e => setProfileId(e.target.value)}
                                disabled={isReadOnly}
                            >
                                <option value="">No profile</option>
                                {allProfiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                        </div>
                    </fieldset>
                </div>
            </div>
        </div>
    );
}