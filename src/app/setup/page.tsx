import { redirect } from 'next/navigation';
import { AuthShell } from '@/components/auth/AuthShell';
import { SetupForm } from '@/components/auth/SetupForm';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { getCurrentSessionUser } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function SetupPage() {
  const [sessionUser, usersExist] = await Promise.all([
    getCurrentSessionUser(),
    hasAnyUsers(),
  ]);

  if (sessionUser) {
    redirect('/');
  }

  if (usersExist) {
    redirect('/login');
  }

  return (
    <AuthShell
      badge="First-Run Bootstrap"
      title="Initialize PingOne AIC Debugger"
      subtitle="Create the initial IAM Engineer administrator account. No SMTP server is required."
      footer="This setup page automatically locks after the first administrator account is created."
    >
      <SetupForm />
    </AuthShell>
  );
}
