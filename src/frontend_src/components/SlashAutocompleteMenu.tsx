// src/frontend_src/components/SlashAutocompleteMenu.tsx
//
// Presentational slash-command dropdown, shared by ChatInput and CompanionOverlay.
// State and keyboard handling live in hooks/useSlashAutocomplete.ts; styling in the "SLASH COMMAND AUTOCOMPLETE" CSS block.

import type React from 'react';
import { memo } from 'react';
import type { SlashMenuProps } from '../hooks/useSlashAutocomplete';

/** Wraps the first case-insensitive occurrence of `query` in <mark> so the user sees why a row matched. */
function renderHighlighted(text: string, query: string): React.ReactNode {
    if (!query) return text;
    const at = text.toLowerCase().indexOf(query.toLowerCase());
    if (at === -1) return text;
    return (
        <>
            {text.slice(0, at)}
            <mark className="slash-autocomplete-match">{text.slice(at, at + query.length)}</mark>
            {text.slice(at + query.length)}
        </>
    );
}

function SlashAutocompleteMenuImpl({
    id, listRef, crumbs, options, selectedIndex, highlight, activeArg, getOptionId, onPick, onHover,
}: SlashMenuProps) {
    return (
        // Keep focus in the text field while the menu is clicked or its scrollbar is dragged.
        <div className="slash-autocomplete" onMouseDown={e => e.preventDefault()}>
            <div className="slash-autocomplete-breadcrumbs" aria-hidden="true">
                {crumbs.map((c, i) => (
                    <span key={i} className="slash-breadcrumb">
                        <span className="slash-breadcrumb-label">{c.label}</span>
                        {c.meta && <span className="slash-breadcrumb-meta">{c.meta}</span>}
                        {i < crumbs.length - 1 && <span className="slash-breadcrumb-sep">›</span>}
                    </span>
                ))}
            </div>

            <div ref={listRef} id={id} role="listbox" className="slash-autocomplete-list">
                {options.length === 0 && (
                    <div className="slash-autocomplete-no-results">
                        {activeArg?.type === 'text'
                            ? <><strong>{activeArg.name}</strong> {activeArg.desc}</>
                            : 'No matches'}
                        <span className="slash-autocomplete-no-results-hint"> · Enter to send as typed</span>
                    </div>
                )}

                {options.map((opt, i) => {
                    const isExample = opt.type === 'example';
                    const chip = isExample ? 'example' : opt.id;
                    // Example rows repeat the argument's own description instead of the "e.g. …" sentence.
                    const desc = isExample && activeArg ? activeArg.desc : opt.desc;
                    return (
                        <div
                            key={`${opt.type}-${opt.value}-${opt.id}-${i}`}
                            id={getOptionId(i)}
                            role="option"
                            aria-selected={i === selectedIndex}
                            data-slash-index={i}
                            data-slash-type={opt.type}
                            className={`slash-autocomplete-item${i === selectedIndex ? ' slash-autocomplete-item-selected' : ''}`}
                            onClick={() => onPick(opt)}
                            onMouseMove={e => onHover(i, e)}
                        >
                            <span className="slash-autocomplete-label" title={opt.label}>
                                {renderHighlighted(opt.label, highlight)}
                            </span>
                            {chip && (
                                <span
                                    className={`slash-autocomplete-id${isExample ? ' slash-autocomplete-id-example' : ''}`}
                                    title={chip}
                                >
                                    {chip}
                                </span>
                            )}
                            {desc && <span className="slash-autocomplete-desc" title={desc}>{desc}</span>}
                        </div>
                    );
                })}
            </div>

            <div className="slash-autocomplete-hint" aria-hidden="true">
                <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
                <span><kbd>Enter</kbd> select</span>
                <span><kbd>Esc</kbd> close</span>
            </div>
        </div>
    );
}

export const SlashAutocompleteMenu = memo(SlashAutocompleteMenuImpl);