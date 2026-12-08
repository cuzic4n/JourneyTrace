import { redirect } from 'next/navigation';
import { AuthShell } from '@/components/auth/AuthShell';
import { LoginForm } from '@/components/auth/LoginForm';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { getCurrentSessionUser } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const [usersExist, sessionUser] = await Promise.all([
    hasAnyUsers(),
    getCurrentSessionUser(),
  ]);

  if (!usersExist) {
    redirect('/setup');
  }

  if (sessionUser) {
    redirect('/');
  }

  return (
    <AuthShell
      title="PingOne AIC Journey Debugger"
      subtitle="Sign in with your team credentials to inspect authentication journeys and traces."
      footer="Self-signup is disabled. Request an invite link from an IAM Engineer for access."
    >
      <LoginForm />
    </AuthShell>
  );
}
