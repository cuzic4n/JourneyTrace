import type { TenantScheduleEvaluation } from '@/lib/tenants/schedule';

export const AIC_SUCCESS_NODE_ID = '70e691a5-1e33-4ac3-a356-e7b6d60d92e0';
export const AIC_FAILURE_NODE_ID = 'e301438c-0bd0-429c-ab0c-66126501069a';

export const DEMO_TENANT_ID = 'demo-sandbox';

export const DEMO_SCHEDULE_STATUS: TenantScheduleEvaluation = {
  status: 'active',
  label: 'Synthetic Demo',
  detail: 'Offline synthetic fixture dataset (read-only)',
};
