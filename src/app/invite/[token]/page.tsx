import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { AcceptInviteForm } from '@/components/auth/AcceptInviteForm';
import { AuthShell } from '@/components/auth/AuthShell';
import { getInvitePreviewByToken } from '@/lib/auth/invites';

export const dynamic = 'force-dynamic';

interface InvitePageProps {
  params: Promise<{ token: string }>;
}

export default async function InvitePage({ params }: InvitePageProps) {
  const { token } = await params;
  const preview = await getInvitePreviewByToken(token);

  if (preview.status !== 'valid') {
    const messages = {
      invalid: {
        title: 'Invalid Invite Link',
        detail: 'This invite link is unrecognized or malformed. Ask an IAM Engineer for a new link.',
      },
      used: {
        title: 'Invite Already Used',
        detail: 'This invite link has already been redeemed to create an account.',
      },
      expired: {
        title: 'Invite Expired',
        detail: 'This invite link has expired. Ask an IAM Engineer to generate a fresh invite.',
      },
    }[preview.status];

    return (
      <AuthShell
        badge="Invite-Only Onboarding"
        title={messages.title}
        subtitle="Unable to activate an account from this link."
      >
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">{messages.detail}</p>
          <Link
            href="/login"
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            Go to Sign In
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      badge="Invite-Only Onboarding"
      title="Accept Your Team Invite"
      subtitle="Set your name and password to access the PingOne AIC Journey Replay & AI Debugger."
      footer="Your assigned role is enforced by the invite and cannot be changed during onboarding."
    >
      <AcceptInviteForm token={token} email={preview.email} role={preview.role} />
    </AuthShell>
  );
}
