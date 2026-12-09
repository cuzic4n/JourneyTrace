import { redirect } from 'next/navigation';
import { AuthShell } from '@/components/auth/AuthShell';
import { LoginForm } from '@/components/auth/LoginForm';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { getEffectivePublicOidcConfig } from '@/lib/auth/oidc';
import { getCurrentSessionUser } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

interface LoginPageProps {
  searchParams?: Promise<{ sso_error?: string; sso_hint?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const [oidc, usersExist, sessionUser, resolvedParams] = await Promise.all([
    getEffectivePublicOidcConfig(),
    hasAnyUsers(),
    getCurrentSessionUser(),
    searchParams ?? Promise.resolve<{ sso_error?: string; sso_hint?: string }>({}),
  ]);

  if (!usersExist && !oidc.enabled) {
    redirect('/setup');
  }

  if (sessionUser) {
    redirect('/');
  }

  return (
    <AuthShell
      title="JourneyTrace"
      subtitle="Sign in with your team credentials to inspect authentication journeys and traces."
      footer="Self-signup is disabled. Request an invite link from an IAM Engineer for access."
    >
      <LoginForm
        oidc={oidc}
        initialSsoError={resolvedParams.sso_error ?? null}
        initialSsoHint={resolvedParams.sso_hint ?? null}
      />
    </AuthShell>
  );
}
