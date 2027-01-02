// src/frontend_src/components/CompanionPane.tsx

import React from 'react';
import type { ViewModeProps } from './views/types';
import { CompanionStage } from './views/CompanionStage';

export interface CompanionPaneProps extends ViewModeProps {
  displayedMessage: ViewModeProps['displayMessages'][number] | null;
  currentIndex: number;
  isViewingPastSnapshot: boolean;
  panes: {
    spriteViewer: boolean;
    chatHistory: boolean;
  };
  isTyping?: boolean;
  isExpanded?: boolean;
}

export const CompanionPane = React.memo(function CompanionPane({
  displayedMessage,
  currentIndex,
  isViewingPastSnapshot,
  panes,
  isTyping = false,
  isExpanded = false,
  ...viewProps
}: CompanionPaneProps) {
  if (!panes.spriteViewer && !panes.chatHistory) return null;

  return (
    <div className={`cp-pane ${isExpanded ? 'is-expanded' : ''}`}>
      <CompanionStage
        {...viewProps}
        displayedMessage={displayedMessage}
        currentIndex={currentIndex}
        isViewingPastSnapshot={isViewingPastSnapshot}
        isTyping={isTyping}
        panes={panes}
      />
    </div>
  );
});

export default CompanionPane;