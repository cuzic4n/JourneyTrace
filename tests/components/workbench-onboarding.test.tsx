import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { DEMO_SAFE_TENANT, DEMO_SCHEDULE_STATUS } from '@/lib/fixtures/demo-data';
import type { SerializedTenant } from '@/lib/tenants/client-actions';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/replay/JourneyCanvas', () => ({
  JourneyCanvas: () => <div data-testid="mock-journey-canvas" />,
}));

vi.mock('@/components/ai/AiDebuggerPanel', () => ({
  AiDebuggerPanel: () => <div data-testid="mock-ai-debugger-panel" />,
}));

import { WorkbenchClient } from '@/components/replay/WorkbenchClient';

const DEMO_TENANT: SerializedTenant = {
  ...DEMO_SAFE_TENANT,
  createdAt: DEMO_SAFE_TENANT.createdAt.toISOString(),
  updatedAt: DEMO_SAFE_TENANT.updatedAt.toISOString(),
  scheduleStatus: DEMO_SCHEDULE_STATUS,
};

const REAL_TENANT: SerializedTenant = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Prod AIC Tenant',
  fqdn: 'openam-prod.forgeblocks.com',
  realm: 'alpha',
  serviceAccountId: 'sa-prod',
  hasServiceAccountJwk: true,
  logApiKey: 'log-key-prod',
  hasLogApiSecret: true,
  managedUserObject: 'alpha_user',
  usernameAttribute: 'userName',
  emailAttribute: 'mail',
  isActive: true,
  schedule: null,
  logSources: ['am-everything', 'idm-everything'],
  createdBy: null,
  createdAt: '2026-12-07T00:00:00.000Z',
  updatedAt: '2026-12-07T00:00:00.000Z',
  isDemo: false,
};

const IAM_ENGINEER_USER: SessionUser = {
  id: 'user-eng-1',
  email: 'engineer@example.com',
  name: 'Alex Engineer',
  role: 'iam_engineer',
};

const TIER2_USER: SessionUser = {
  id: 'user-t2-1',
  email: 'support@example.com',
  name: 'Sam Support',
  role: 'tier2_support',
};

describe('WorkbenchClient first-run onboarding cue', () => {
  it('highlights the Tenants nav link with a Start here pill and shows the onboarding banner for iam_engineer when only Demo Sandbox exists', () => {
    const html = renderToStaticMarkup(
      <WorkbenchClient user={IAM_ENGINEER_USER} initialTenants={[DEMO_TENANT]} />,
    );

    expect(html).toContain('href="/settings/tenants"');
    expect(html).toContain('Tenants');
    expect(html).toContain('Start here');
    expect(html).toContain('data-testid="first-tenant-onboarding-banner"');
    expect(html).toContain('Connect your first AIC tenant.');
    expect(html).toContain('Connect AIC Tenant');
    expect(html).toContain('aria-label="Dismiss first-run onboarding banner"');
  });

  it('does not render Tenants nav link, Start here badge, or onboarding banner for tier2_support', () => {
    const html = renderToStaticMarkup(
      <WorkbenchClient user={TIER2_USER} initialTenants={[DEMO_TENANT]} />,
    );

    expect(html).not.toContain('href="/settings/tenants"');
    expect(html).not.toContain('Start here');
    expect(html).not.toContain('data-testid="first-tenant-onboarding-banner"');
  });

  it('auto-hides Start here pill and onboarding banner once any real tenant exists', () => {
    const html = renderToStaticMarkup(
      <WorkbenchClient user={IAM_ENGINEER_USER} initialTenants={[REAL_TENANT, DEMO_TENANT]} />,
    );

    expect(html).toContain('href="/settings/tenants"');
    expect(html).toContain('Tenants');
    expect(html).not.toContain('Start here');
    expect(html).not.toContain('data-testid="first-tenant-onboarding-banner"');
  });
});
