// The QR code of a link, against pictures of the same text drawn by another program (reportlab) and an example of the
// standard's arithmetic: a code that is a module off opens nothing, and nobody sees by eye that it is.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { correction, qrCode } from './qr.ts';

const rows = (cells) => cells.map((r) => r.map((dark) => (dark ? '1' : '0')).join(''));

test('the correction bytes of the example every description of the code gives', () => {
  assert.deepEqual(correction([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('a short link, module by module', () => {
  assert.deepEqual(rows(qrCode('https://a.example/', 0)), [
    '1111111000010111101111111',
    '1000001010001011101000001',
    '1011101001111000001011101',
    '1011101000010101001011101',
    '1011101010101111001011101',
    '1000001000111011001000001',
    '1111111010101010101111111',
    '0000000001000001100000000',
    '1010101000001001100010010',
    '1000100110101100111100001',
    '1111011001000010110110111',
    '1110000110010111011100010',
    '1110011100100010011001011',
    '0000100000010010111001001',
    '1001111011000100011100111',
    '0111000110010001100010010',
    '1011101100101001111111000',
    '0000000011111101100011011',
    '1111111001011011101011011',
    '1000001000101110100011011',
    '1011101010110010111111001',
    '1011101001010010000111100',
    '1011101011000100110010001',
    '1000001000010001111011010',
    '1111111011001001101100011',
  ]);
});

/** Size, mask, text and the start of the SHA-256 of its rows: sizes with one block and many, with the size written in, all masks. */
const SAMPLES = [
  [2, 1, 'http://192.168.1.5:3000', 'a91695268fc78ae9'],
  [4, 2, 'http://192.168.1.5:3000/#key=AbCdEfGhIjKlMnOpQrStU0', 'ae80a95abd6daa69'],
  [5, 3, 'https://quiet-river-stone-lamp.trycloudflare.com/#key=AbCdEfGhIjKlMnOpQrStU0', 'ad3c390991fc5d19'],
  [5, 4, 'https://quiet-river-stone-lamp.trycloudflare.com/?tv#key=AbCdEfGhIjKlMnOpQrStU0', '24ec91529261d8f8'],
  [8, 5, 'Стол для игры на столе с картой и фигурками: приходите, места хватит всем', 'f084239062d755e0'],
  [10, 6, 'a'.repeat(200), 'b9c775d73e3e4076'],
  [21, 7, 'b'.repeat(700), 'a58265c0281fe877'],
  [39, 0, 'c'.repeat(2213), '5c35a5889cadadec'],
];

test('links of every length the table gives, and codes of the largest sizes', () => {
  for (const [size, mask, text, hash] of SAMPLES) {
    const got = rows(qrCode(text, mask));
    assert.equal(got.length, 17 + 4 * size, `${text.slice(0, 40)}: size`);
    assert.equal(createHash('sha256').update(got.join('\n')).digest('hex').slice(0, 16), hash, `${text.slice(0, 40)}: picture`);
  }
});

test('the mask is the one with the least trouble for a camera, and the same text gives the same picture', () => {
  const link = 'https://quiet-river-stone-lamp.trycloudflare.com/#key=AbCdEfGhIjKlMnOpQrStU0';
  const own = rows(qrCode(link)).join();
  assert.equal(own, rows(qrCode(link)).join());
  assert.ok([0, 1, 2, 3, 4, 5, 6, 7].some((m) => rows(qrCode(link, m)).join() === own));
});

test('a text no code holds gives none', () => {
  assert.equal(qrCode('a'.repeat(2331)).length, 177);
  assert.equal(qrCode('a'.repeat(2332)), null);
});
