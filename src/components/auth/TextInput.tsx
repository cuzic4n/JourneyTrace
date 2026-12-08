import type { Ref } from 'react';
import { AlertCircle } from 'lucide-react';

interface TextInputProps {
  id: string;
  name: string;
  type: 'text' | 'email';
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  autoComplete: 'name' | 'username' | 'email';
  maxLength?: number;
  hint?: string;
  error?: string;
  enterKeyHint?: 'done' | 'next';
  inputRef?: Ref<HTMLInputElement>;
}

export function TextInput({
  id,
  name,
  type,
  label,
  value,
  onChange,
  onBlur,
  autoComplete,
  maxLength,
  hint,
  error,
  enterKeyHint = 'next',
  inputRef,
}: TextInputProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  const isIdentifier = type === 'email';

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="text-sm font-medium text-slate-800 dark:text-slate-200"
      >
        {label}{' '}
        <span aria-hidden="true" className="text-red-600 dark:text-red-400">
          *
        </span>
      </label>

      {hint ? (
        <span id={hintId} className="text-xs text-slate-500 dark:text-slate-400">
          {hint}
        </span>
      ) : null}

      <input
        ref={inputRef}
        id={id}
        name={name}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        required
        maxLength={maxLength}
        autoComplete={autoComplete}
        spellCheck={isIdentifier ? false : undefined}
        autoCapitalize={isIdentifier ? 'none' : undefined}
        autoCorrect={isIdentifier ? 'off' : undefined}
        enterKeyHint={enterKeyHint}
        aria-invalid={error ? 'true' : 'false'}
        aria-describedby={describedBy}
        className={`min-h-12 w-full rounded-lg border bg-white px-3 py-2.5 text-base text-slate-900 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:bg-slate-950 dark:text-slate-100 ${
          error
            ? 'border-red-600 dark:border-red-500'
            : 'border-slate-300 dark:border-slate-700'
        }`}
      />

      {error ? (
        <p
          id={errorId}
          className="flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
