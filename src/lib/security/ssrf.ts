import dns from 'node:dns/promises';
import net from 'node:net';

export interface ValidateTenantFqdnOptions {
  resolveAddresses?: (hostname: string) => Promise<string[]>;
}

const HOSTNAME_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const BLOCKED_IPV4_CIDRS: ReadonlyArray<readonly [number, number]> = [
  [ipv4ToInt('0.0.0.0'), 8], // Current network
  [ipv4ToInt('10.0.0.0'), 8], // RFC1918 private
  [ipv4ToInt('100.64.0.0'), 10], // CGNAT RFC6598
  [ipv4ToInt('127.0.0.0'), 8], // Loopback
  [ipv4ToInt('169.254.0.0'), 16], // Link-local / cloud metadata
  [ipv4ToInt('172.16.0.0'), 12], // RFC1918 private
  [ipv4ToInt('192.0.0.0'), 24], // IETF protocol assignments
  [ipv4ToInt('192.0.2.0'), 24], // TEST-NET-1
  [ipv4ToInt('192.168.0.0'), 16], // RFC1918 private
  [ipv4ToInt('198.18.0.0'), 15], // Benchmarking
  [ipv4ToInt('198.51.100.0'), 24], // TEST-NET-2
  [ipv4ToInt('203.0.113.0'), 24], // TEST-NET-3
  [ipv4ToInt('224.0.0.0'), 4], // Multicast
  [ipv4ToInt('240.0.0.0'), 4], // Reserved / broadcast
];

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
}

function isInCidr(ipInt: number, baseInt: number, prefixBits: number): boolean {
  const mask = prefixBits === 0 ? 0 : (~0 << (32 - prefixBits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function isBlockedIpv4(ip: string): boolean {
  if (net.isIPv4(ip) === false) {
    return true;
  }
  const ipInt = ipv4ToInt(ip);
  return BLOCKED_IPV4_CIDRS.some(([base, prefix]) => isInCidr(ipInt, base, prefix));
}

function parseIpv6Words(ip: string): Uint16Array | null {
  const normalized = ip.toLowerCase();
  if (normalized.includes('%')) {
    return null;
  }

  const doubleColonParts = normalized.split('::');
  if (doubleColonParts.length > 2) {
    return null;
  }

  const parseSegmentList = (segment: string): number[] | null => {
    if (segment === '') {
      return [];
    }
    const tokens = segment.split(':');
    const words: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.includes('.')) {
        if (i !== tokens.length - 1 || !net.isIPv4(token)) {
          return null;
        }
        const octets = token.split('.').map(Number);
        words.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) {
          return null;
        }
        words.push(Number.parseInt(token, 16));
      }
    }
    return words;
  };

  const head = parseSegmentList(doubleColonParts[0]);
  if (!head) {
    return null;
  }

  if (doubleColonParts.length === 1) {
    if (head.length !== 8) {
      return null;
    }
    return Uint16Array.from(head);
  }

  const tail = parseSegmentList(doubleColonParts[1]);
  if (!tail || head.length + tail.length > 7) {
    return null;
  }

  const zerosNeeded = 8 - head.length - tail.length;
  return Uint16Array.from([...head, ...new Array(zerosNeeded).fill(0), ...tail]);
}

function wordsToIpv4(high: number, low: number): string {
  return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
}

function isBlockedIpv6(ip: string): boolean {
  const w = parseIpv6Words(ip);
  if (!w) {
    return true;
  }

  const prefixZeros5 = w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0;

  // ::/96 (unspecified ::, loopback ::1, deprecated IPv4-compatible)
  if (prefixZeros5 && w[5] === 0) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (prefixZeros5 && w[5] === 0xffff) {
    return isBlockedIpv4(wordsToIpv4(w[6], w[7]));
  }

  // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
  if (w[0] === 0x0064 && w[1] === 0xff9b && (w[2] === 0x0001 || (w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0))) {
    return true;
  }

  // Discard-only 100::/64
  if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) {
    return true;
  }

  // Documentation 2001:db8::/32 and Teredo 2001::/32
  if (w[0] === 0x2001 && (w[1] === 0x0db8 || w[1] === 0x0000)) {
    return true;
  }

  // 6to4 2002::/16 carrying embedded IPv4
  if (w[0] === 0x2002 && isBlockedIpv4(wordsToIpv4(w[1], w[2]))) {
    return true;
  }

  // Unique local fc00::/7
  if ((w[0] & 0xfe00) === 0xfc00) {
    return true;
  }

  // Link-local fe80::/10 and deprecated site-local fec0::/10
  if ((w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xffc0) === 0xfec0) {
    return true;
  }

  // Multicast ff00::/8
  if ((w[0] & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

function isBlockedAddress(address: string): boolean {
  const trimmed = address.trim();
  const kind = net.isIP(trimmed);
  if (kind === 4) {
    return isBlockedIpv4(trimmed);
  }
  if (kind === 6) {
    return isBlockedIpv6(trimmed);
  }
  return true;
}

async function defaultResolveAddresses(hostname: string): Promise<string[]> {
  const records = await dns.lookup(hostname, { all: true });
  return records.map((record) => record.address);
}

function assertValidHostname(hostname: string): void {
  if (!hostname || hostname.length > 253) {
    throw new Error('Invalid tenant hostname');
  }

  const bareHost =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (net.isIP(bareHost) !== 0) {
    throw new Error('IP literals are not allowed for tenant FQDN');
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error(`Unsafe internal hostname rejected: ${hostname}`);
  }

  const labels = hostname.split('.');
  if (labels.length < 2) {
    throw new Error('Tenant FQDN must be a fully-qualified domain name');
  }

  for (const label of labels) {
    if (!HOSTNAME_LABEL_RE.test(label)) {
      throw new Error(`Invalid hostname label: ${label}`);
    }
  }

  const tld = labels[labels.length - 1];
  if (/^\d+$/.test(tld)) {
    throw new Error('Numeric top-level domains are not allowed');
  }

  const allowedSuffixesRaw = process.env.TENANT_ALLOWED_DOMAIN_SUFFIXES?.trim();
  if (allowedSuffixesRaw) {
    const allowedSuffixes = allowedSuffixesRaw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (allowedSuffixes.length > 0) {
      const matched = allowedSuffixes.some((suffix) => {
        const cleanSuffix = suffix.startsWith('.') ? suffix.slice(1) : suffix;
        return hostname === cleanSuffix || hostname.endsWith(`.${cleanSuffix}`);
      });
      if (!matched) {
        throw new Error(`Tenant hostname ${hostname} is not within allowed domain suffixes`);
      }
    }
  }
}

/**
 * Validates and normalizes an AIC tenant FQDN or HTTPS origin, enforcing HTTPS-only
 * URLs without paths/userinfo/custom ports and rejecting private, loopback, CGNAT,
 * link-local, metadata, and internal DNS targets.
 */
export async function validateTenantFqdn(
  fqdnOrUrl: string,
  opts?: ValidateTenantFqdnOptions,
): Promise<{ hostname: string; origin: string }> {
  if (typeof fqdnOrUrl !== 'string') {
    throw new Error('Tenant FQDN must be a string');
  }

  const trimmed = fqdnOrUrl.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.startsWith('/') || trimmed.includes('\\')) {
    throw new Error('Invalid tenant FQDN');
  }

  const hasScheme = trimmed.includes('://');
  if (hasScheme && !/^https:\/\//i.test(trimmed)) {
    throw new Error('Only HTTPS tenant URLs are permitted');
  }

  let parsed: URL;
  try {
    parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error('Malformed tenant URL or FQDN');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS tenant URLs are permitted');
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Userinfo credentials are not permitted in tenant URLs');
  }

  if (parsed.port !== '' && parsed.port !== '443') {
    throw new Error('Custom ports are not permitted in tenant URLs');
  }

  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    throw new Error('Paths, queries, and fragments are not permitted in tenant FQDNs');
  }

  const hostname = parsed.hostname.toLowerCase();
  assertValidHostname(hostname);

  const resolver = opts?.resolveAddresses ?? defaultResolveAddresses;
  const addresses = await resolver(hostname);
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error(`Tenant hostname ${hostname} resolved to no IP addresses`);
  }

  for (const address of addresses) {
    if (isBlockedAddress(address)) {
      throw new Error(`Tenant hostname ${hostname} resolved to blocked address ${address}`);
    }
  }

  return {
    hostname,
    origin: `https://${hostname}`,
  };
}

/**
 * Validates an arbitrary outbound HTTPS URL (e.g., OIDC metadata/JWKS endpoints or Slack/Teams
 * alert webhooks), enforcing HTTPS, blocking userinfo/custom ports/IP literals/internal DNS,
 * and verifying resolved DNS addresses against all private/loopback/metadata IP ranges.
 */
export async function validateOutboundHttpsUrl(
  rawUrl: string,
  opts?: ValidateTenantFqdnOptions,
): Promise<{ url: string; hostname: string }> {
  if (typeof rawUrl !== 'string') {
    throw new Error('URL must be a string');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new Error('Invalid outbound HTTPS URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Malformed outbound URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS URLs are permitted');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Userinfo credentials are not permitted in URLs');
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new Error('Custom ports are not permitted in outbound URLs');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname.length > 253) {
    throw new Error('Invalid hostname');
  }
  const bareHost =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (net.isIP(bareHost) !== 0) {
    throw new Error('IP literals are not allowed in outbound URLs');
  }
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error(`Unsafe internal hostname rejected: ${hostname}`);
  }
  const labels = hostname.split('.');
  if (labels.length < 2 || labels.some((label) => !HOSTNAME_LABEL_RE.test(label))) {
    throw new Error('Hostname must be a valid fully-qualified domain name');
  }
  if (/^\d+$/.test(labels[labels.length - 1] ?? '')) {
    throw new Error('Numeric top-level domains are not allowed');
  }

  const resolver = opts?.resolveAddresses ?? defaultResolveAddresses;
  const addresses = await resolver(hostname);
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error(`Hostname ${hostname} resolved to no IP addresses`);
  }
  for (const address of addresses) {
    if (isBlockedAddress(address)) {
      throw new Error(`Hostname ${hostname} resolved to blocked address ${address}`);
    }
  }

  return {
    url: parsed.toString(),
    hostname,
  };
}
