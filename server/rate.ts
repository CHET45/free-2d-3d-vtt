// Limits by rate that belong to no socket: how often anybody may connect, and how often players make characters. A
// connection is dear (a whole snapshot, a line of the chronicle, the sight counted anew), so a page that connects in a
// loop would cost the table its evening; the limits are far above what a full table reconnecting at once needs.

import type { IncomingHttpHeaders } from 'node:http';
import { BlockList, isIP } from 'node:net';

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

/** The addresses a proxy in front of the table connects from, as the GM named them (--proxy, VTT_PROXY). */
export interface Proxies { check(address: string, type?: 'ipv4' | 'ipv6'): boolean }

/**
 * The list of --proxy or VTT_PROXY: addresses and networks (`172.18.0.1`, `172.16.0.0/12`, `fd00::/8`) apart by commas or
 * spaces. Throws on one that is neither, in Russian. An empty list is null.
 */
export function proxiesOf(text: string): Proxies | null {
  const list = new BlockList();
  let any = false;
  for (const item of text.split(/[\s,]+/).filter((s) => s !== '')) {
    const [address, bits, more] = item.split('/');
    const type = isIP(address) === 4 ? 'ipv4' : isIP(address) === 6 ? 'ipv6' : null;
    const prefix = bits === undefined ? null : /^\d{1,3}$/.test(bits) ? Number(bits) : NaN;
    if (!type || more !== undefined || (prefix !== null && !(prefix <= (type === 'ipv4' ? 32 : 128)))) {
      throw new Error(`--proxy: «${item}» — не адрес и не сеть. Пример: --proxy 172.18.0.1 или --proxy 172.16.0.0/12`);
    }
    if (prefix === null) list.addAddress(address, type);
    else list.addSubnet(address, prefix, type);
    any = true;
  }
  return any ? list : null;
}

/** Whether a connection from `remote` (as Node names it: IPv4 may come as ::ffff:a.b.c.d) is of a named proxy. */
function named(remote: string, proxies: Proxies): boolean {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(remote)?.[1];
  if (v4) return proxies.check(v4, 'ipv4');
  const type = isIP(remote);
  return type !== 0 && proxies.check(remote, type === 4 ? 'ipv4' : 'ipv6');
}

/**
 * The address of a web server in front of the table that nobody named (--proxy): its header is not believed, so everybody
 * behind it is one address. null: no header, or one that is believed.
 */
export function unnamedProxy(remote: string, headers: IncomingHttpHeaders, proxies: Proxies | null = null): string | null {
  if (headers['x-forwarded-for'] === undefined || HERE.test(remote) || (proxies && named(remote, proxies))) return null;
  return remote.replace(/^::ffff:(?=\d+\.)/i, '');
}

/**
 * Whose connection it is: behind the tunnel or a proxy everybody comes from one address, and the header tells them
 * apart. A header is believed from this computer, and from the addresses the GM named (`proxies`, --proxy): believed
 * from anybody of the home network, it would let a visitor name himself anew with every connection. The last address of
 * X-Forwarded-For is the one the proxy itself saw. `cloudflare`: the table opened its tunnel, whose edge writes
 * CF-Connecting-IP; any other proxy hands on what a visitor wrote there himself.
 */
export function addressOf(remote: string, headers: IncomingHttpHeaders, { cloudflare, proxies = null }: { cloudflare: boolean; proxies?: Proxies | null }): string {
  if (!HERE.test(remote) && !(proxies && named(remote, proxies))) return remote;
  const cf = headers['cf-connecting-ip'];
  if (cloudflare && typeof cf === 'string' && cf !== '') return cf.slice(0, 64);
  const forwarded = headers['x-forwarded-for'];
  const last = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '').split(',').pop()!.trim();
  return last === '' ? remote : last.slice(0, 64);
}

const HOME = new BlockList();
for (const [net, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]] as const) HOME.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) HOME.addSubnet(net, bits, 'ipv6');
/** What a proxy says of the visitor it lets through, whether the table reads it or not. */
const RELAYED = ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'cf-connecting-ip'];

/**
 * The visitor sits in the home network or at this computer (a private, link-local or loopback address). One who comes
 * through a proxy that is not believed, or that does not say whose connection it is, does not count.
 */
export function atHome(remote: string, headers: IncomingHttpHeaders, o: { cloudflare: boolean; proxies?: Proxies | null }): boolean {
  const address = addressOf(remote, headers, o);
  if (address === remote && RELAYED.some((h) => headers[h] !== undefined)) return false;
  return named(address.replace(/%.*$/, ''), HOME);
}
