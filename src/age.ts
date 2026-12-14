import type { RegistrationLookup } from './types.js';
import { packageVersion } from './version.js';

/** Domains younger than this are reported as `new_domain`. */
export const NEW_DOMAIN_DAYS = 30;

/** Public RDAP bootstrap; redirects to the registry that owns the TLD. */
const RDAP_BASE = 'https://rdap.org/domain/';
/** `mail.acme.co.uk` → try it, then `acme.co.uk`, then stop. */
const MAX_ATTEMPTS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

interface RdapEvent {
  eventAction?: unknown;
  eventDate?: unknown;
}

/** The `registration` event of an RDAP domain object, or null. */
export function parseRegistrationDate(payload: unknown): Date | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const events = (payload as { events?: unknown }).events;
  if (!Array.isArray(events)) return null;
  for (const event of events as RdapEvent[]) {
    if (event?.eventAction !== 'registration' || typeof event.eventDate !== 'string') continue;
    const date = new Date(event.eventDate);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
}

/** Whole days between `registered` and `now`, never negative. */
export function domainAgeDays(registered: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - registered.getTime()) / DAY_MS));
}

/**
 * RDAP over HTTPS. Only the domain is sent. Never rejects: any failure,
 * rate limit or unknown TLD resolves to null, which changes no verdict.
 */
export function createRdapLookup(timeoutMs: number): RegistrationLookup {
  return async (domain: string) => {
    let labels = domain.toLowerCase().replace(/\.$/, '').split('.');
    for (let attempt = 0; attempt < MAX_ATTEMPTS && labels.length >= 2; attempt += 1) {
      try {
        const response = await fetch(`${RDAP_BASE}${labels.join('.')}`, {
          // rdap.org's CDN refuses Node's default client identity (HTTP 403).
          headers: {
            accept: 'application/rdap+json, application/json',
            'user-agent': `verimail/${packageVersion()}`,
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status === 404) {
          // Probably a subdomain: ask for the parent.
          labels = labels.slice(1);
          continue;
        }
        if (!response.ok) return null;
        return parseRegistrationDate(await response.json());
      } catch {
        return null;
      }
    }
    return null;
  };
}

/** Wrap a caller-supplied lookup so it can never reject or return junk. */
export function safeRegistrationLookup(lookup: RegistrationLookup): RegistrationLookup {
  return async (domain: string) => {
    try {
      const date = await lookup(domain);
      return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
    } catch {
      return null;
    }
  };
}
