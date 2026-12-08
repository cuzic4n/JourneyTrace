import { describe, expect, it } from 'vitest';
import { getTrackingIdShortSuffix, splitTrackingId } from '@/lib/replay/tracking-id';

describe('tracking ID helpers', () => {
  it('splits PingOne AIC trackingIds into shared pod UUID prefix and unique trailing suffix', () => {
    expect(splitTrackingId('75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-376038')).toEqual({
      prefix: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-',
      suffix: '376038',
    });
    expect(getTrackingIdShortSuffix('75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-376038')).toBe(
      '376038',
    );
  });

  it('handles demo tracking IDs, hyphen-less IDs, and short/empty strings cleanly', () => {
    expect(splitTrackingId('trk-demo-script-fail-001')).toEqual({
      prefix: 'trk-demo-script-fail-',
      suffix: '001',
    });
    expect(splitTrackingId('abcdefghijklmnop')).toEqual({
      prefix: 'abcdefgh',
      suffix: 'ijklmnop',
    });
    expect(splitTrackingId('shortid')).toEqual({
      prefix: '',
      suffix: 'shortid',
    });
    expect(splitTrackingId('   ')).toEqual({
      prefix: '',
      suffix: '',
    });
    expect(getTrackingIdShortSuffix('')).toBe('');
  });
});
