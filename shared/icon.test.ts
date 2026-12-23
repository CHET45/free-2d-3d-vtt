import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ICON_FRAMES, emblemIssue, frameOf, iconSvg, iconUrl } from './icon.ts';

const DOT = "<circle cx='32' cy='32' r='12' fill='currentColor'/>";

test('a plain emblem of shapes and gradients is accepted', () => {
  assert.equal(emblemIssue(DOT), null);
  assert.equal(emblemIssue(`<defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#fff'/>`
    + `<stop offset='1' stop-color='currentColor'/></linearGradient></defs><g transform='rotate(20 32 32)'>`
    + `<path d='M10 10L54 54' stroke='url(#g)' stroke-width='5' stroke-linecap='round'/></g>`), null);
  assert.equal(emblemIssue(`<polygon points="1,2 3,4 5,6" fill="#fff" opacity=".5"/>`), null);
});

test('colours, transforms and a gradient of its own may stand with brackets', () => {
  assert.equal(emblemIssue(`<g transform='translate(2 3) rotate(45) scale(1.5)'><circle cx='1' cy='1' r='1' fill='rgba(1,2,3,.5)' stroke='hsl(10 20% 30%)'/></g>`), null);
});

test('an emblem that could run, fetch or break the picture is refused', () => {
  for (const bad of [
    '<script>alert(1)</script>',
    `<circle cx='1' cy='1' r='1' onload='alert(1)'/>`,
    `<image href='http://x/y.png'/>`,
    `<use href='#a'/>`,
    `<foreignObject><div/></foreignObject>`,
    `<circle cx='1' cy='1' r='1' fill='url(http://x/y)'/>`,
    `<circle cx='1' cy='1' r='1' style='fill:red'/>`,
    `<circle cx='1' cy='1' r='1' fill='u\\72l(http://x/y)'/>`,
    `<circle cx='1' cy='1' r='1' fill='image-set("http://x/y" 1x)'/>`,
    `<circle cx='1' cy='1' r='1' fill='var(--x)'/>`,
    `<g><circle cx='1' cy='1' r='1'/>`,
    `<circle cx='1' cy='1' r='1'></g>`,
    `text <circle cx='1' cy='1' r='1'/>`,
    `<circle cx='1' cy='1' r='1' fill='&amp;'/>`,
    '<!-- a -->',
    `<circle cx=1 cy='1' r='1'/>`,
    `<circle cx='1' cx='2' r='1'/>`,
    '',
  ]) assert.notEqual(emblemIssue(bad), null, bad);
  assert.notEqual(emblemIssue(`<g>${DOT.repeat(400)}</g>`), null, 'too long');
});

test('the frame defaults to technique, an unknown one too', () => {
  assert.equal(frameOf({ glyph: 'x', color: '#ffffff' }), 'technique');
  assert.equal(frameOf({ glyph: 'x', color: '#ffffff', frame: 'curse' }), 'curse');
  assert.equal(frameOf({ glyph: 'x', color: '#ffffff', frame: 'nope' as never }), 'technique');
});

test('an icon without an emblem has no picture: the glyph stands in', () => {
  assert.equal(iconSvg({ glyph: '拳', color: '#4aa3ff' }), null);
  assert.equal(iconUrl({ glyph: '拳', color: '#4aa3ff' }), null);
  // a broken emblem is never drawn, whatever let it through
  assert.equal(iconSvg({ glyph: '拳', color: '#4aa3ff', svg: '<script/>' }), null);
});

test('every frame draws a whole picture with the emblem in the colour of the icon', () => {
  for (const frame of ICON_FRAMES) {
    const svg = iconSvg({ glyph: 'x', color: '#4aa3ff', frame, svg: DOT });
    assert.ok(svg, frame);
    assert.match(svg, /^<svg xmlns='http:\/\/www\.w3\.org\/2000\/svg' viewBox='0 0 64 64'/);
    assert.match(svg, /color='#4aa3ff'/);
    assert.ok(svg.includes(DOT), frame);
    assert.ok(svg.endsWith('</svg>'));
    // the frame's own markup passes the same rule as an emblem
    assert.equal(emblemIssue(svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '').replaceAll("id='f-", "id='x-")), null, frame);
  }
  // two frames differ
  assert.notEqual(iconSvg({ glyph: 'x', color: '#4aa3ff', frame: 'attack', svg: DOT }), iconSvg({ glyph: 'x', color: '#4aa3ff', frame: 'curse', svg: DOT }));
});

test('a broken colour never reaches the picture', () => {
  const svg = iconSvg({ glyph: 'x', color: "#fff' onload='x", svg: DOT });
  assert.ok(svg);
  assert.ok(!svg.includes('onload'));
});

test('a dark colour is lifted so the tile and the emblem stay readable; a bright one is kept', () => {
  const colorOf = (c: string) => /color='(#[0-9a-f]{6})'/.exec(iconSvg({ glyph: 'x', color: c, svg: DOT }) ?? '')?.[1];
  assert.equal(colorOf('#4aa3ff'), '#4aa3ff');
  const lifted = colorOf('#1a1a2e');
  assert.ok(lifted && lifted !== '#1a1a2e');
  const light = (hex: string) => Math.max(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  assert.ok(light(lifted) >= 0x80, lifted);
  // the hue stays: blue-violet stays bluer than red
  assert.ok(parseInt(lifted.slice(5, 7), 16) > parseInt(lifted.slice(1, 3), 16));
});

test('the url is a data url of the picture, the same string for the same icon', () => {
  const icon = { glyph: 'x', color: '#4aa3ff', frame: 'attack' as const, svg: DOT };
  const url = iconUrl(icon);
  assert.ok(url?.startsWith('data:image/svg+xml,'));
  assert.equal(decodeURIComponent(url!.slice('data:image/svg+xml,'.length)), iconSvg(icon));
  assert.equal(iconUrl({ ...icon }), url);
});
