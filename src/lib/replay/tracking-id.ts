/**
 * Splits a PingOne AIC `trackingId` into its shared prefix and distinguishing
 * trailing segment (e.g. `75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-` + `376038`)
 * so UI badges can highlight the unique suffix at a glance.
 */
export function splitTrackingId(trackingId: string): { prefix: string; suffix: string } {
  const trimmed = trackingId.trim();
  if (!trimmed) {
    return { prefix: '', suffix: '' };
  }

  const lastDash = trimmed.lastIndexOf('-');
  if (lastDash > 0 && lastDash < trimmed.length - 1) {
    return {
      prefix: trimmed.slice(0, lastDash + 1),
      suffix: trimmed.slice(lastDash + 1),
    };
  }

  if (trimmed.length > 10) {
    return {
      prefix: trimmed.slice(0, -8),
      suffix: trimmed.slice(-8),
    };
  }

  return { prefix: '', suffix: trimmed };
}

/**
 * Returns the distinguishing trailing segment of `trackingId` for compact labels.
 */
export function getTrackingIdShortSuffix(trackingId: string): string {
  return splitTrackingId(trackingId).suffix || trackingId;
}
