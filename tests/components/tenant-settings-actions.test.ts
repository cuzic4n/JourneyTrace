import { describe, expect, it, vi } from 'vitest';
import {
  performDeleteTenant,
  performToggleTenantActive,
  type SerializedTenant,
} from '@/lib/tenants/client-actions';

const SAMPLE_TENANT: SerializedTenant = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Chico Dev Tenant',
  fqdn: 'openam-chico.forgeblocks.com',
  realm: 'alpha',
  serviceAccountId: 'sa-123',
  hasServiceAccountJwk: true,
  logApiKey: 'log-key-123',
  hasLogApiSecret: true,
  managedUserObject: null,
  usernameAttribute: null,
  emailAttribute: null,
  isActive: true,
  schedule: null,
  logSources: ['am-everything', 'idm-everything'],
  createdBy: null,
  createdAt: '2026-12-07T00:00:00.000Z',
  updatedAt: '2026-12-07T00:00:00.000Z',
};

describe('tenant settings client actions', () => {
  describe('performToggleTenantActive', () => {
    it('returns updated tenant when PATCH succeeds', async () => {
      const updated = { ...SAMPLE_TENANT, isActive: false };
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ tenant: updated }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const result = await performToggleTenantActive(SAMPLE_TENANT, fetchMock);
      expect(result).toEqual({ ok: true, tenant: updated });
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/tenants/${SAMPLE_TENANT.id}`,
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ isActive: false }),
        }),
      );
    });

    it('returns server error message when PATCH returns a JSON error response', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Insufficient permissions for this action' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const result = await performToggleTenantActive(SAMPLE_TENANT, fetchMock);
      expect(result).toEqual({
        ok: false,
        error: 'Insufficient permissions for this action',
      });
    });

    it('returns fallback error message when PATCH returns non-JSON error status', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response('Internal Server Error', { status: 500 }),
      );

      const result = await performToggleTenantActive(SAMPLE_TENANT, fetchMock);
      expect(result).toEqual({
        ok: false,
        error: 'Unable to pause "Chico Dev Tenant" (HTTP 500).',
      });
    });

    it('returns network error message when PATCH rejects', async () => {
      const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));

      const result = await performToggleTenantActive(SAMPLE_TENANT, fetchMock);
      expect(result).toEqual({
        ok: false,
        error: 'Network error while updating "Chico Dev Tenant".',
      });
    });
  });

  describe('performDeleteTenant', () => {
    it('returns deletedId when DELETE succeeds', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ deleted: true, id: SAMPLE_TENANT.id }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const result = await performDeleteTenant(SAMPLE_TENANT, fetchMock);
      expect(result).toEqual({ ok: true, deletedId: SAMPLE_TENANT.id });
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/tenants/${SAMPLE_TENANT.id}`,
        expect.objectContaining({ method: 'DELETE' }),
      );
    });

    it('returns server error message when DELETE fails with JSON error', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Tenant not found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const result = await performDeleteTenant(SAMPLE_TENANT, fetchMock);
      expect(result).toEqual({
        ok: false,
        error: 'Tenant not found',
      });
    });

    it('returns fallback error message when DELETE fails with non-JSON status', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response('Bad Gateway', { status: 502 }),
      );

      const result = await performDeleteTenant(SAMPLE_TENANT, fetchMock);
      expect(result).toEqual({
        ok: false,
        error: 'Unable to delete "Chico Dev Tenant" (HTTP 502).',
      });
    });

    it('returns network error message when DELETE throws', async () => {
      const fetchMock = vi.fn().mockRejectedValueOnce(new Error('Network down'));

      const result = await performDeleteTenant(SAMPLE_TENANT, fetchMock);
      expect(result).toEqual({
        ok: false,
        error: 'Network error while deleting "Chico Dev Tenant".',
      });
    });
  });
});
