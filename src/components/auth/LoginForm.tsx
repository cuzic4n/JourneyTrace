'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, KeyRound, Lightbulb } from 'lucide-react';
import type { PublicOidcConfig } from '@/lib/auth/oidc';
import { PasswordInput } from './PasswordInput';
import { TextInput } from './TextInput';
import { validateEmail, validateRequiredPassword } from './validation';

interface FieldErrors {
  email?: string;
  password?: string;
}

interface LoginFormProps {
  oidc?: PublicOidcConfig;
  initialSsoError?: string | null;
  initialSsoHint?: string | null;
}

export function LoginForm({
  oidc,
  initialSsoError = null,
  initialSsoHint = null,
}: LoginFormProps = {}) {
  const router = useRouter();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<Partial<Record<keyof FieldErrors, boolean>>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(initialSsoError);
  const [ssoHint, setSsoHint] = useState<string | null>(initialSsoHint);
  const [submitting, setSubmitting] = useState(false);

  function validateField(field: keyof FieldErrors, val: string): string | undefined {
    return field === 'email' ? validateEmail(val) : validateRequiredPassword(val);
  }

  function handleBlur(field: keyof FieldErrors, val: string) {
    setTouched((prev) => ({ ...prev, [field]: true }));
    setErrors((prev) => ({ ...prev, [field]: validateField(field, val) }));
  }

  function handleChange(field: keyof FieldErrors, val: string) {
    if (field === 'email') setEmail(val);
    if (field === 'password') setPassword(val);

    if (touched[field] && errors[field] && !validateField(field, val)) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setSsoHint(null);

    const nextErrors: FieldErrors = {
      email: validateEmail(email),
      password: validateRequiredPassword(password),
    };
    setTouched({ email: true, password: true });
    setErrors(nextErrors);

    if (nextErrors.email) {
      emailRef.current?.focus();
      return;
    }
    if (nextErrors.password) {
      passwordRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });

      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setSubmitError(data.error ?? 'Invalid email or password.');
        return;
      }

      router.push('/');
      router.refresh();
    } catch {
      setSubmitError('Network error while signing in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
      {oidc?.enabled ? (
        <>
          <a
            href="/api/auth/oidc/login"
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            <span>Sign in with {oidc.providerLabel}</span>
          </a>

          <div className="relative flex items-center py-0.5">
            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
            <span className="mx-3 shrink-0 text-[11px] font-medium uppercase tracking-wider text-slate-400">
              or sign in with email
            </span>
            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
          </div>
        </>
      ) : null}

      {submitError ? (
        <div role="alert" className="flex flex-col gap-2">
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{submitError}</span>
          </div>
          {ssoHint ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200">
              <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div>
                <span className="font-semibold">Federation Hint: </span>
                <span>{ssoHint}</span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <TextInput
        id="login-email"
        name="email"
        type="email"
        label="Email"
        value={email}
        onChange={(val) => handleChange('email', val)}
        onBlur={() => handleBlur('email', email)}
        autoComplete="username"
        error={errors.email}
        inputRef={emailRef}
      />

      <PasswordInput
        id="login-password"
        name="password"
        label="Password"
        value={password}
        onChange={(val) => handleChange('password', val)}
        onBlur={() => handleBlur('password', password)}
        autoComplete="current-password"
        error={errors.password}
        enterKeyHint="done"
        inputRef={passwordRef}
      />

      <button
        type="submit"
        disabled={submitting}
        className="min-h-12 w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? 'Signing In…' : 'Sign In'}
      </button>
    </form>
  );
}
