// Where a pid means something: this very computer since it started, and on Linux this very container. A name says less, two
// computers or containers may share it. The lock of the campaign (lock.ts) writes it down: a lock written in the same place by
// a process that is no more needs no watching.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readlink } from 'node:fs/promises';
import path from 'node:path';

/** A system too busy to answer sooner says nothing; the lock is watched then. */
const ASK_MS = 5_000;

const ask = (program: string, args: string[]) => new Promise<string>((resolve) => {
  execFile(program, args, { windowsHide: true, timeout: ASK_MS }, (error, out) => resolve(error ? '' : out));
});
const system32 = (...at: string[]) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...at);

async function whatIsHere(): Promise<string | null> {
  switch (process.platform) {
    case 'linux': {
      // the first is the same in every container of a computer, the second is of the container
      const [boot, pids] = await Promise.all([readFile('/proc/sys/kernel/random/boot_id', 'utf8'), readlink('/proc/self/ns/pid')]);
      return boot.trim() && pids ? `${boot.trim()} ${pids}` : null;
    }
    case 'win32': return /MachineGuid\s+REG_SZ\s+(\S+)/.exec(await ask(system32('reg.exe'), ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64']))?.[1] ?? null;
    case 'darwin': return (await ask('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'])).trim() || null;
    default: return null;
  }
}

let place: Promise<string | null> | undefined;
/** A mark of the place, or null when the system does not say. Asked for once; the id of the computer itself is not written anywhere. */
export const thisPlace = (): Promise<string | null> => (place ??= whatIsHere().then((id) => (id === null ? null : createHash('sha256').update(`vtt ${id}`).digest('hex').slice(0, 32)), () => null));

/** When a process started, in ms, or null. Of Windows alone, which soon gives the pid of a dead process to another. */
export async function startedAt(pid: number): Promise<number | null> {
  if (process.platform !== 'win32') return null;
  const out = await ask(system32('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `([DateTimeOffset](Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CreationDate).ToUnixTimeMilliseconds()`]);
  return /^\d+\s*$/.test(out) ? Number(out) : null;
}
