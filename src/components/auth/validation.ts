const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateName(value: string): string | undefined {
  if (value.trim().length === 0) {
    return 'Enter your full name.';
  }
  if (value.trim().length > 120) {
    return 'Name must be at most 120 characters.';
  }
  return undefined;
}

export function validateEmail(value: string): string | undefined {
  if (!EMAIL_RE.test(value.trim())) {
    return 'Enter an email address in the format you@example.com.';
  }
  return undefined;
}

export function validateNewPassword(value: string): string | undefined {
  if (value.length < 8) {
    return 'Password must be at least 8 characters.';
  }
  if (value.length > 128) {
    return 'Password must be at most 128 characters.';
  }
  return undefined;
}

export function validateRequiredPassword(value: string): string | undefined {
  if (value.length === 0) {
    return 'Enter your password.';
  }
  return undefined;
}
