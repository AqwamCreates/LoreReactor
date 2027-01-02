// src/frontend_src/components/views/viewRegistry.ts

import type React from 'react';
import type { ViewModeProps } from './types';
import { MessageApplicationView } from './MessagingApplicationView';
import { CinematicView } from './CinematicView';
import { VisualNovelView } from './VisualNovelView';
import { InteractiveView } from './InteractiveView';
import { CardView } from './CardView';
import { VideoChatView } from './VideoChatView';
import { CodeEditorView } from './CodeEditorView';
import { JobBrowserView } from './JobBrowserView';
import { CanvasView } from './CanvasView';
import { BrowserView } from './BrowserView';
import type { viewMode } from '../../types';

export interface ViewModeDefinition {
    id: viewMode;
    label: string;
    icon: string;
    description: string;
    component: React.ComponentType<ViewModeProps>;
    /** CSS class(es) added to the root .chat-container */
    containerClass: string;
    /** If true, the view renders its own stage background instead of using the root --location-bg CSS variable */
    managesOwnBackground: boolean;
    /** If true, activates SceneEngine for post-turn scene synthesis & synchronized TTS */
    usesSceneEngine: boolean;
    /** Option A: Allows user to manually toggle all UI chrome + dialogue box via ▼ / ▲ */
    supportsManualChromeHide: boolean;
    /** Option B: Automatically fades header & bottom controls after inactivity or during cutscenes */
    autoHideChromeOnIdle: boolean;
    /** Built on WorkspaceShell: the bottom dock auto-hides, while the header stays */
    usesWorkspaceShell?: boolean;
}

export const VIEW_MODE_REGISTRY: readonly ViewModeDefinition[] = [
    {
        id: 'messaging application',
        label: 'Message Application',
        icon: '💬',
        description: 'Chat message bubbles',
        component: MessageApplicationView,
        containerClass: 'mode-messaging-application',
        managesOwnBackground: false,
        usesSceneEngine: false,
        supportsManualChromeHide: false,
        autoHideChromeOnIdle: false,
    },
    {
        id: 'cinematic',
        label: 'Cinematic',
        icon: '🎥',
        description: 'Spotlight character avatar',
        component: CinematicView,
        containerClass: 'mode-cinematic',
        managesOwnBackground: false,
        usesSceneEngine: false,
        supportsManualChromeHide: false,
        autoHideChromeOnIdle: false,
    },
    {
        id: 'visual novel',
        label: 'Visual Novel',
        icon: '📖',
        description: 'Sprite stage & dialogue box',
        component: VisualNovelView,
        containerClass: 'mode-visual-novel',
        managesOwnBackground: true,
        usesSceneEngine: false,
        supportsManualChromeHide: true,
        autoHideChromeOnIdle: true,
    },
    {
        id: 'card',
        label: 'Card',
        icon: '🎴',
        description: 'Stacked fate decree cards',
        component: CardView,
        containerClass: 'mode-card',
        managesOwnBackground: false,
        usesSceneEngine: false,
        supportsManualChromeHide: false,
        autoHideChromeOnIdle: false,
    },
    {
        id: 'video chat',
        label: 'Video Chat',
        icon: '📹',
        description: 'Hands-free interaction',
        component: VideoChatView,
        containerClass: 'mode-visual-novel mode-video-chat',
        managesOwnBackground: true,
        usesSceneEngine: false,
        supportsManualChromeHide: false,
        autoHideChromeOnIdle: true,
    },
    {
        id: 'interactive',
        label: 'Interactive',
        icon: '🎬',
        description: 'Playable scenes & stage',
        component: InteractiveView,
        containerClass: 'mode-visual-novel mode-interactive',
        managesOwnBackground: true,
        usesSceneEngine: true,
        supportsManualChromeHide: true,
        autoHideChromeOnIdle: true,
    },
    {
        id: 'code editor',
        label: 'Code Editor',
        icon: '💻',
        description: 'Collaborative coding',
        component: CodeEditorView,
        containerClass: 'mode-code-editor',
        managesOwnBackground: false,
        usesSceneEngine: false,
        supportsManualChromeHide: false,
        autoHideChromeOnIdle: false,
        usesWorkspaceShell: true,
    },
    {
        id: 'canvas',
        label: 'Canvas',
        icon: '🎨',
        description: 'Shared drawing board',
        component: CanvasView,
        containerClass: 'mode-canvas',
        managesOwnBackground: false,
        usesSceneEngine: false,
        supportsManualChromeHide: false,
        autoHideChromeOnIdle: false,
        usesWorkspaceShell: true,
    },
    {
        id: 'web browser',
        label: 'Web Browser',
        icon: '🌐',
        description: 'Browse together',
        component: BrowserView,
        containerClass: 'mode-web-browser',
        managesOwnBackground: false,
        usesSceneEngine: false,
        supportsManualChromeHide: false,
        autoHideChromeOnIdle: false,
        usesWorkspaceShell: true,
    },
    {
        id: 'job browser',
        label: 'Job Browser',
        icon: '💼',
        description: 'Gamified job search',
        component: JobBrowserView,
        containerClass: 'mode-job-browser',
        managesOwnBackground: true,
        usesSceneEngine: false,
        supportsManualChromeHide: false,
        autoHideChromeOnIdle: false,
    },
] as const;

export const VIEW_MODE_MAP: Record<viewMode, ViewModeDefinition> = Object.fromEntries(
    VIEW_MODE_REGISTRY.map((def) => [def.id, def])
) as Record<viewMode, ViewModeDefinition>;

export function getViewModeDefinition(mode: viewMode): ViewModeDefinition {
    return VIEW_MODE_MAP[mode] || VIEW_MODE_REGISTRY[0];
}