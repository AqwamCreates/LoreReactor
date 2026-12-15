// src/frontend_src/components/AddDropdown.tsx

import type React from 'react';
import type { DropdownOption } from './SelectDropdown';
import '../main.css';

export interface AddDropdownProps<T extends string | number = string> {
    placeholder: string;
    options: ReadonlyArray<DropdownOption<T>>;
    onAdd: (value: T) => void;
    emptyMessage?: string;
    disabled?: boolean;
    className?: string;
    style?: React.CSSProperties;
    title?: string;
}

export function AddDropdown<T extends string | number = string>({
    placeholder,
    options,
    onAdd,
    emptyMessage,
    disabled = false,
    className = 'editor-select',
    style,
    title,
}: AddDropdownProps<T>) {
    const isEmpty = options.length === 0;

    const handleAddChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const raw = e.target.value;
        if (raw === '') return;
        const matched = options.find(opt => String(opt.value) === raw);
        onAdd(matched !== undefined ? matched.value : (raw as unknown as T));
    };

    return (
        <select
            value=""
            onChange={handleAddChange}
            className={className}
            disabled={disabled || isEmpty}
            style={style}
            title={title}
        >
            <option value="" disabled>
                {isEmpty && emptyMessage ? emptyMessage : placeholder}
            </option>
            {options.map((opt) => (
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

export default AddDropdown;