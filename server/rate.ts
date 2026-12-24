// Limits by rate that belong to no socket: how often anybody may connect, and how often players make characters. A
// connection is dear (a whole snapshot, a line of the chronicle, the sight counted anew), so a page that connects in a
// loop would cost the table its evening; the limits are far above what a full table reconnecting at once needs.

import type { IncomingHttpHeaders } from 'node:http';

export interface Rate { burst: number; perSec: number }

export interface Bucket {
  /** Whether one more may pass now; nothing is taken. */
  has(): boolean;
  /** Takes one; false when none is left. */
  take(): boolean;
  /** Nothing was taken for so long that it is as good as new. */
  full(): boolean;
}

export function createBucket(rate: Rate, clock: () => number): Bucket {
  let tokens = rate.burst;
  let at = clock();
  const fill = () => {
    const now = clock();
    tokens = Math.min(rate.burst, tokens + (Math.max(0, now - at) / 1000) * rate.perSec);
    at = now;
  };
  return {
    has: () => (fill(), tokens >= 1),
    take() {
      fill();
      if (tokens < 1) return false;
      tokens--;
      return true;
    },
    full: () => (fill(), tokens >= rate.burst),
  };
}

/**
 * One address: a house of players behind one router is one address too. All together: whatever addresses there are. The
 * crowd: the addresses past `ADDRESSES`, which are made up, so that they cannot use up what the players connect by.
 */
export const CONNECTS: { each: Rate; all: Rate; crowd: Rate } = { each: { burst: 160, perSec: 2 }, all: { burst: 400, perSec: 10 }, crowd: { burst: 40, perSec: 2 } };
/** Characters all the players together make: a table of new players at the start, then one now and then. */
export const MAKES: Rate = { burst: 24, perSec: 1 / 30 };
const ADDRESSES = 1_000;

export interface ConnectRate { admit(address: string): boolean }

export function createConnectRate(clock: () => number, rates = CONNECTS): ConnectRate {
  const all = createBucket(rates.all, clock);
  const crowd = createBucket(rates.crowd, clock);
  const each = new Map<string, Bucket>();
  return {
    admit(address) {
      let b = each.get(address);
      if (b === undefined) {
        if (each.size >= ADDRESSES) for (const [key, x] of each) if (x.full()) each.delete(key);
        // that many addresses at work at once are made up
        if (each.size >= ADDRESSES) return crowd.take() && all.take();
        each.set(address, (b = createBucket(rates.each, clock)));
      }
      return b.take() && all.take();
    },
  };
}

/** This computer: the tunnel, or a proxy beside the table. */
const HERE = /^(?:::1$|(?:::ffff:)?127\.)/i;
/** This computer, or a network of its own (a container's bridge, the house): where a proxy in front of the table connects from. */
const NEAR = /^(?:::1|(?:::ffff:)?(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)|f[cd][0-9a-f]{2}:)/i;

/**
 * Whose connection it is: behind the tunnel or a proxy everybody comes from one address, and the header tells them
 * apart. A header is believed from this computer only, and from a network of its own when the table was told of a proxy
 * (`proxied`, --public-url): a visitor of the same network would name himself anew with every connection. The last
 * address of X-Forwarded-For is the one the proxy itself saw. `cloudflare`: the table opened its tunnel, whose edge writes
 * CF-Connecting-IP; any other proxy hands on what a visitor wrote there himself.
 */
export function addressOf(remote: string, headers: IncomingHttpHeaders, { cloudflare, proxied }: { cloudflare: boolean; proxied: boolean }): string {
  if (!(proxied ? NEAR : HERE).test(remote)) return remote;
  const cf = headers['cf-connecting-ip'];
  if (cloudflare && typeof cf === 'string' && cf !== '') return cf.slice(0, 64);
  const forwarded = headers['x-forwarded-for'];
  const last = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '').split(',').pop()!.trim();
  return last === '' ? remote : last.slice(0, 64);
}
