'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import type { UserRole } from '@/db/schema';
import { PasswordInput } from './PasswordInput';
import { TextInput } from './TextInput';
import { validateName, validateNewPassword } from './validation';

interface AcceptInviteFormProps {
  token: string;
  email: string;
  role: UserRole;
}

interface FieldErrors {
  name?: string;
  password?: string;
}

const ROLE_LABELS: Record<UserRole, string> = {
  iam_engineer: 'IAM Engineer',
  tier2_support: 'Tier-2 Support',
};

export function AcceptInviteForm({ token, email, role }: AcceptInviteFormProps) {
  const router = useRouter();
  const nameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<Partial<Record<keyof FieldErrors, boolean>>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function validateField(field: keyof FieldErrors, val: string): string | undefined {
    return field === 'name' ? validateName(val) : validateNewPassword(val);
  }

  function handleBlur(field: keyof FieldErrors, val: string) {
    setTouched((prev) => ({ ...prev, [field]: true }));
    setErrors((prev) => ({ ...prev, [field]: validateField(field, val) }));
  }

  function handleChange(field: keyof FieldErrors, val: string) {
    if (field === 'name') setName(val);
    if (field === 'password') setPassword(val);

    if (touched[field] && errors[field] && !validateField(field, val)) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);

    const nextErrors: FieldErrors = {
      name: validateName(name),
      password: validateNewPassword(password),
    };
    setTouched({ name: true, password: true });
    setErrors(nextErrors);

    if (nextErrors.name) {
      nameRef.current?.focus();
      return;
    }
    if (nextErrors.password) {
      passwordRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/accept-invite', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, name: name.trim(), password }),
      });

      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setSubmitError(data.error ?? 'Unable to accept invite.');
        return;
      }

      router.push('/');
      router.refresh();
    } catch {
      setSubmitError('Network error while activating your account.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm dark:border-slate-800 dark:bg-slate-950/60">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500 dark:text-slate-400">Invited account</span>
          <span className="inline-flex items-center rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-800 dark:bg-slate-800 dark:text-slate-200">
            {ROLE_LABELS[role]}
          </span>
        </div>
        <p className="mt-1 font-medium break-all text-slate-900 dark:text-slate-100">
          {email}
        </p>
      </div>

      {submitError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{submitError}</span>
        </div>
      ) : null}

      <input type="hidden" name="username" value={email} autoComplete="username" />

      <TextInput
        id="invite-name"
        name="name"
        type="text"
        label="Full name"
        value={name}
        onChange={(val) => handleChange('name', val)}
        onBlur={() => handleBlur('name', name)}
        autoComplete="name"
        maxLength={120}
        error={errors.name}
        inputRef={nameRef}
      />

      <PasswordInput
        id="invite-password"
        name="password"
        label="Choose a password"
        value={password}
        onChange={(val) => handleChange('password', val)}
        onBlur={() => handleBlur('password', password)}
        autoComplete="new-password"
        minLength={8}
        hint="At least 8 characters. Password pasting is supported."
        error={errors.password}
        enterKeyHint="done"
        inputRef={passwordRef}
      />

      <button
        type="submit"
        disabled={submitting}
        className="min-h-12 w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? 'Activating Account…' : 'Activate Account'}
      </button>
    </form>
  );
}
