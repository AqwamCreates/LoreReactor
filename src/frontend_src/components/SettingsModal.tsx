import { useState } from 'react';
import '../main.css';

type SettingsTabId = 'session' | 'assistance' | 'data' | 'multiplayer' | 'miscellaneous';

interface SettingsItem {
    id: string;
    icon: string;
    label: string;
    description: string;
}

const SETTINGS_TABS: { id: SettingsTabId; label: string; icon: string }[] = [
    { id: 'session', label: 'Session', icon: '🎮' },
    { id: 'assistance', label: 'Assistance', icon: '🛡️' },
    { id: 'data', label: 'Data', icon: '💾' },
    { id: 'multiplayer', label: 'Multiplayer', icon: '👥' },
    { id: 'miscellaneous', label: 'Miscellaneous', icon: '🔧' },
];

const SESSION_ITEMS: SettingsItem[] = [
    {
        id: 'model-usage-control',
        icon: '🤖',
        label: 'Model Usage Control',
        description: 'View, edit, reset, and manage persistent model runtime data.',
    },
    {
        id: 'participant-control',
        icon: '🎛️',
        label: 'Participant Control',
        description: 'Force messages and override staminas for participants.',
    },
    {
        id: 'alternate-timelines',
        icon: '🌿',
        label: 'Alternate Timelines',
        description: 'View and manage the timeline tree of the current chat session.',
    },
];

const ASSISTANCE_ITEMS: SettingsItem[] = [
    {
        id: 'prompt-guide',
        icon: '📖',
        label: 'Prompt Template Guide',
        description: 'Syntax, operators, slicing, and live preview for custom prompt blocks.',
    },
    {
        id: 'ai-recommendation',
        icon: '✨',
        label: 'AI Recommendation',
        description: 'Generate new characters, contexts, locations, audio tracks, prompt blocks, and worlds using your loaded model.',
    },
    {
        id: 'voice-generation',
        icon: '🎙️',
        label: 'Voice Generation',
        description: 'Design and synthesize custom character voices from natural language descriptions.',
    },
    {
        id: 'restriction-reduction',
        icon: '🛡️',
        label: 'Restriction Reduction',
        description: 'Analyze and modify character prompts to reduce the likelihood of model censorship or refusal.',
    },
];

const DATA_ITEMS: SettingsItem[] = [
    {
        id: 'import-character-card',
        icon: '🎴',
        label: 'Import Character Card',
        description: 'Import characters with lorebook entries from TavernAI V1/V2/V3 PNG cards.',
    },
    {
        id: 'import-data',
        icon: '📥',
        label: 'Import Data',
        description: 'Restore from a previously exported JSON file. Overwrites matching IDs.',
    },
    {
        id: 'export-data',
        icon: '📦',
        label: 'Export Data',
        description: 'Download everything as a single JSON backup file.',
    },
    {
        id: 'data-manager',
        icon: '🗄️',
        label: 'Data Manager',
        description: 'Storage usage, orphan cleanup, cache purging, integrity checks, and bulk operations.',
    },
];

const MULTIPLAYER_ITEMS: SettingsItem[] = [
    {
        id: 'multiplayer-data',
        icon: '👥',
        label: 'Multiplayer Data',
        description: 'Manage multiplayer session configurations, access control, and account-character mappings.',
    },
    {
        id: 'join-session',
        icon: '🔗',
        label: 'Join Session',
        description: 'Connect to an existing multiplayer session using a session ID and password.',
    },
    {
        id: 'account-data',
        icon: '🔑',
        label: 'Account Data',
        description: 'Manage user accounts for multiplayer sessions.',
    },
];

const MISCELLANEOUS_ITEMS: SettingsItem[] = [
    {
        id: 'super-search',
        icon: '🔎',
        label: 'Super Search',
        description: 'Perform a mass search across multiple entities.',
    },
    {
        id: 'gpu-monitor',
        icon: '🖥️',
        label: 'GPU Monitor',
        description: 'Real-time GPU utilization, memory usage, temperature, and power draw.',
    },
    {
        id: 'model-inference-manager',
        icon: '⚙️',
        label: 'Model Inference Manager',
        description: 'Install, manage, and monitor local inference engines and background downloads.',
    },
];

const TAB_ITEMS: Record<SettingsTabId, SettingsItem[]> = {
    session: SESSION_ITEMS,
    assistance: ASSISTANCE_ITEMS,
    data: DATA_ITEMS,
    multiplayer: MULTIPLAYER_ITEMS,
    miscellaneous: MISCELLANEOUS_ITEMS,
};

interface SettingsModalProps {
    onClose: () => void;
    // Session tab
    onOpenModelUsageControl: () => void;
    onOpenParticipantControl: () => void;
    onOpenAlternateTimelines: () => void;
    // Assistance tab
    onOpenPromptGuide: () => void;
    onOpenAIRecommendation: () => void;
    onOpenVoiceGeneration: () => void;
    onOpenRestrictionReduction: () => void;
    // Data tab
    onOpenImportCharacterCard: () => void;
    onOpenImportData: () => void;
    onOpenExportData: () => void;
    onOpenDataManager: () => void;
    // Multiplayer tab
    onOpenMultiplayerData: () => void;
    onOpenJoinSession: () => void;
    onOpenAccountData: () => void;
    // Miscellaneous tab
    onOpenSuperSearch: () => void;
    onOpenGpuMonitor: () => void;
    onOpenModelInferenceManager: () => void;
}

export function SettingsModal({
    onClose,
    // Session tab
    onOpenModelUsageControl,
    onOpenParticipantControl,
    onOpenAlternateTimelines,
    // Assistance tab
    onOpenPromptGuide,
    onOpenAIRecommendation,
    onOpenVoiceGeneration,
    onOpenRestrictionReduction,
    // Data tab
    onOpenImportCharacterCard,
    onOpenImportData,
    onOpenExportData,
    onOpenDataManager,
    // Multiplayer tab
    onOpenMultiplayerData,
    onOpenJoinSession,
    onOpenAccountData,
    // Miscellaneous tab
    onOpenSuperSearch,
    onOpenGpuMonitor,
    onOpenModelInferenceManager,
}: SettingsModalProps) {
    const [activeTab, setActiveTab] = useState<SettingsTabId>('session');

    const handleItemClick = (id: string) => {
        switch (id) {
            // Session tab
            case 'model-usage-control': onOpenModelUsageControl(); break;
            case 'participant-control': onOpenParticipantControl(); break;
            case 'alternate-timelines': onOpenAlternateTimelines(); break;
            // Assistance tab
            case 'prompt-guide': onOpenPromptGuide(); break;
            case 'ai-recommendation': onOpenAIRecommendation(); break;
            case 'voice-generation': onOpenVoiceGeneration(); break;
            case 'restriction-reduction': onOpenRestrictionReduction(); break;
            // Data tab
            case 'import-character-card': onOpenImportCharacterCard(); break;
            case 'import-data': onOpenImportData(); break;
            case 'export-data': onOpenExportData(); break;
            case 'data-manager': onOpenDataManager(); break;
            // Multiplayer tab
            case 'multiplayer-data': onOpenMultiplayerData(); break;
            case 'join-session': onOpenJoinSession(); break;
            case 'account-data': onOpenAccountData(); break;
            // Miscellaneous tab
            case 'super-search': onOpenSuperSearch(); break;
            case 'gpu-monitor': onOpenGpuMonitor(); break;
            case 'model-inference-manager': onOpenModelInferenceManager(); break;
        }
    };

    const currentItems = TAB_ITEMS[activeTab];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content modal-content-manager" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>Settings</h2>
                    <div className="modal-header-actions">
                        <button type="button" className="close-button close-button-spaced" onClick={onClose}>×</button>
                    </div>
                </div>

                <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                    {SETTINGS_TABS.map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveTab(tab.id)}
                            className={`entity-tab-button ${activeTab === tab.id ? 'entity-tab-button-active' : ''}`}
                        >
                            {tab.icon} {tab.label}
                        </button>
                    ))}
                </div>

                <div className="modal-body">
                    <ul className="manager-list settings-list">
                        {currentItems.map(item => (
                            <li key={item.id} className="manager-item settings-item">
                                <div
                                    className="manager-item-main manager-item-main-clickable settings-item-main"
                                    onClick={() => handleItemClick(item.id)}
                                >
                                    <div className="settings-item-info">
                                        <span className="settings-item-icon">{item.icon}</span>
                                        <div className="settings-item-title">{item.label}</div>
                                        <div className="settings-item-desc">{item.description}</div>
                                    </div>
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        </div>
    );
}

export default SettingsModal;