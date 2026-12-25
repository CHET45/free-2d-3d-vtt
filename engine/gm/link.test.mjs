// The players' link in «Игроки»: what the GM is told about whom it works for.
import '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { linkText } = await import('./link.ts');

test('a home network link and a table closed to others say so, a public link needs no words', () => {
  const url = 'http://192.168.1.5:3000';
  assert.equal(linkText({ url: 'https://a-b.trycloudflare.com', reach: 'web' }), '');
  assert.match(linkText({ url: null, reach: 'here' }), /только на этом компьютере/);
  assert.match(linkText({ url: null, reach: 'offline' }), /не подключён к сети/);
  assert.match(linkText({ url, reach: 'home' }), /домашней сети.*cloudflared/);
  assert.match(linkText({ url, reach: 'home', cloudflared: 'brew install cloudflared' }), /Через интернет стол не открыть.*нет программы cloudflared\.$/);
  assert.doesNotMatch(linkText({ url, reach: 'soon' }), /cloudflared/, 'the tunnel is on its way already');
  assert.match(linkText({ url, reach: 'soon' }), /готовится.*через интернет она не откроется/);
  assert.doesNotMatch(linkText({ url: null, reach: 'soon' }), /домашней/);
  assert.match(linkText({ url, reach: 'home', others: ['http://10.0.0.2:3000'] }), /другой адрес этого компьютера: http:\/\/10\.0\.0\.2:3000\./);
});
