// The roster of the campaign's players (campaign/players.json), the GM's alone: a name and a personal key per player.
// No issue ever quotes a key: problems reach the console and the GM's screen.

import { asString } from '../checkers.ts';
import { cleanName, joinName, nameKey } from '../ids.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { HelpWhat, PlayerKey, PlayerRoster, TvKey } from '../model.ts';
import { at, FILE_KEYS, finish, listOf, oneOf, readObject, refuse, warn } from './common.ts';
import type { Read, Shape } from './common.ts';

const KEY_RE = /^[A-Za-z0-9_-]{22}$/;

/** 22 characters of base64url: what a link carries after `#key=`. */
export function isPlayerKey(v: unknown): v is string {
  return typeof v === 'string' && KEY_RE.test(v);
}

/** 128 random bits as 22 characters of base64url. */
export function newPlayerKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A player's name as the table shows it; never cut: a roster name too long is the GM's typo to fix. */
const playerName: Read<string> = (v, path, out) => {
  const typed = asString(v, LIMITS.playerName, path, out);
  if (typed === null) return undefined;
  const name = cleanName(typed);
  if (name === '') return refuse(out, path, 'format', 'имя пустое или зарезервировано');
  // his sheet and the journal keep things under his name, and no file with such a key is read back (FORBIDDEN_KEYS): the
  // line stays for the GM to remove, its key opens nothing (server/player-keys.ts), and the others play on
  if (joinName(name) === '') warn(out, path, 'format', `имя «${name}» занято самой программой, и этот игрок не войдёт: удалите его из списка и впишите под другим именем`);
  return name;
};

const playerKey: Read<string> = (v, path, out) =>
  isPlayerKey(v) ? v : refuse(out, path, 'format', 'ключ: 22 знака из A-Z, a-z, 0-9, - и _', 'новый ключ даёт кнопка «Новый ключ» в разделе «Игроки»');

/** Which of the GM's things a player may do for him. */
export const helpList: Read<HelpWhat[]> = listOf(oneOf('music', 'turns'), { max: 2, unique: true });
const PLAYER_FILE: Shape<PlayerKey> = { name: { read: playerName }, key: { read: playerKey }, helps: { read: helpList, optional: true } };

const playersList: Read<PlayerKey[]> = (v, path, out) => {
  if (!Array.isArray(v)) return refuse(out, path, 'type', 'ожидался список [ … ]');
  if (v.length > LIMITS.players) return refuse(out, path, 'count', `не больше ${LIMITS.players} игроков, а здесь ${v.length}`);
  const list: PlayerKey[] = [];
  const names = new Set<string>();
  const keys = new Set<string>();
  let failed = false;
  for (let i = 0; i < v.length; i++) {
    const where = at(path, i);
    const p = readObject(v[i], where, out, PLAYER_FILE, 'file');
    if (p === undefined) {
      failed = true;
      continue;
    }
    // the repeated value is named by its place only: a key in a message would land in the console
    if (names.has(nameKey(p.name))) {
      refuse(out, at(where, 'name'), 'invariant', `имя «${p.name}» уже есть в списке`);
      failed = true;
    }
    if (keys.has(p.key)) {
      refuse(out, at(where, 'key'), 'invariant', 'этот ключ уже есть у другого игрока');
      failed = true;
    }
    names.add(nameKey(p.name));
    keys.add(p.key);
    list.push(p);
  }
  return failed ? undefined : list;
};

const TV_FILE: Shape<TvKey> = { key: { read: playerKey }, sound: { read: (v, path, out) => (v === true ? true : refuse(out, path, 'type', 'ожидалось true; без звука строки «sound» нет')), optional: true } };

const PLAYERS_FILE: Shape<PlayerRoster> = {
  players: { read: playersList, fallback: () => [] }, tv: { read: (v, path, out) => readObject(v, path, out, TV_FILE, 'file'), optional: true },
};

export function parsePlayersFile(raw: unknown): Result<PlayerRoster> {
  const out: Issue[] = [];
  const roster = readObject(raw, '', out, PLAYERS_FILE, 'file', FILE_KEYS);
  // one key may not open the table both as a player and as the screen of them all
  if (roster?.tv !== undefined && roster.players.some((p) => p.key === roster.tv?.key)) refuse(out, '/tv/key', 'invariant', 'этот ключ уже есть у игрока');
  return finish(roster, out);
}
