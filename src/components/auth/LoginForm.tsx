'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import { PasswordInput } from './PasswordInput';
import { TextInput } from './TextInput';
import { validateEmail, validateRequiredPassword } from './validation';

interface FieldErrors {
  email?: string;
  password?: string;
}

export function LoginForm() {
  const router = useRouter();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<Partial<Record<keyof FieldErrors, boolean>>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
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
      {submitError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{submitError}</span>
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
