'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import { PasswordInput } from './PasswordInput';
import { TextInput } from './TextInput';
import { validateEmail, validateName, validateNewPassword } from './validation';

interface FieldErrors {
  name?: string;
  email?: string;
  password?: string;
}

export function SetupForm() {
  const router = useRouter();
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<Partial<Record<keyof FieldErrors, boolean>>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [alreadySetup, setAlreadySetup] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  function validateField(field: keyof FieldErrors, val: string): string | undefined {
    if (field === 'name') return validateName(val);
    if (field === 'email') return validateEmail(val);
    return validateNewPassword(val);
  }

  function handleBlur(field: keyof FieldErrors, val: string) {
    setTouched((prev) => ({ ...prev, [field]: true }));
    setErrors((prev) => ({ ...prev, [field]: validateField(field, val) }));
  }

  function handleChange(field: keyof FieldErrors, val: string) {
    if (field === 'name') setName(val);
    if (field === 'email') setEmail(val);
    if (field === 'password') setPassword(val);

    if (touched[field] && errors[field] && !validateField(field, val)) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setAlreadySetup(false);

    const nextErrors: FieldErrors = {
      name: validateName(name),
      email: validateEmail(email),
      password: validateNewPassword(password),
    };
    setTouched({ name: true, email: true, password: true });
    setErrors(nextErrors);

    if (nextErrors.name) {
      nameRef.current?.focus();
      return;
    }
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
      const res = await fetch('/api/auth/bootstrap', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), password }),
      });

      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        if (res.status === 403) {
          setAlreadySetup(true);
        }
        setSubmitError(data.error ?? 'Unable to complete initial setup.');
        return;
      }

      router.push('/');
      router.refresh();
    } catch {
      setSubmitError('Network error while creating administrator account.');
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
          <div>
            <p>{submitError}</p>
            {alreadySetup ? (
              <p className="mt-1">
                <Link
                  href="/login"
                  className="font-medium underline underline-offset-2 hover:text-red-900 dark:hover:text-red-200"
                >
                  Continue to Sign In
                </Link>
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <TextInput
        id="setup-name"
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

      <TextInput
        id="setup-email"
        name="email"
        type="email"
        label="Work email"
        value={email}
        onChange={(val) => handleChange('email', val)}
        onBlur={() => handleBlur('email', email)}
        autoComplete="username"
        hint="Used to sign in. Assigned the IAM Engineer administrator role."
        error={errors.email}
        inputRef={emailRef}
      />

      <PasswordInput
        id="setup-password"
        name="password"
        label="Password"
        value={password}
        onChange={(val) => handleChange('password', val)}
        onBlur={() => handleBlur('password', password)}
        autoComplete="new-password"
        minLength={8}
        hint="At least 8 characters. Stored hashed with scrypt."
        error={errors.password}
        enterKeyHint="done"
        inputRef={passwordRef}
      />

      <button
        type="submit"
        disabled={submitting}
        className="min-h-12 w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? 'Creating Administrator Account…' : 'Create Administrator Account'}
      </button>
    </form>
  );
}
