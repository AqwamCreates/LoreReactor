// src/frontend_src/components/SelectDropdown.tsx
import type React from 'react';
import '../main.css';

export interface DropdownOption<T extends string | number = string> {
    value: T;
    label: string;
    disabled?: boolean;
}

export interface SelectDropdownProps<T extends string | number = string> {
    value: T;
    onChange: (value: string) => void;
    options: ReadonlyArray<DropdownOption<T>>;
    placeholder?: string;
    placeholderDisabled?: boolean;
    emptyMessage?: string;
    isLoading?: boolean;
    loadingMessage?: string;
    disabled?: boolean;
    className?: string;
    style?: React.CSSProperties;
    title?: string;
}

export function SelectDropdown<T extends string | number = string>({
    value,
    onChange,
    options,
    placeholder,
    placeholderDisabled = false,
    emptyMessage,
    isLoading = false,
    loadingMessage = 'Loading...',
    disabled = false,
    className = 'editor-select',
    style,
    title,
}: SelectDropdownProps<T>) {
    const combinedClassName = [
        className,
        isLoading ? 'editor-select-loading' : '',
    ].filter(Boolean).join(' ');

    const isEmpty = !isLoading && options.length === 0;

    return (
        <select
            value={isLoading ? '' : String(value)}
            onChange={(e) => onChange(e.target.value)}
            className={combinedClassName}
            disabled={disabled || isLoading}
            style={style}
            title={title}
        >
            {isLoading && (
                <option value="" disabled>
                    {loadingMessage}
                </option>
            )}
            {!isLoading && placeholder !== undefined && (
                <option value="" disabled={placeholderDisabled}>
                    {placeholder}
                </option>
            )}
            {isEmpty && emptyMessage && (
                <option value="" disabled>
                    {emptyMessage}
                </option>
            )}
            {!isLoading &&
                options.map((opt) => (
                    <option
                        key={String(opt.value)}
                        value={String(opt.value)}
                        disabled={opt.disabled}
                    >
                        {opt.label}
                    </option>
                ))}
        </select>
    );
}

export default SelectDropdown;