// The sky of a page: its colour and the haze's, by the time of day, and a dome that darkens towards the zenith. A
// scene with a colour of its own (`SceneDef.sky`) has no dome: that colour is what its author wanted all around, and it
// only grows darker or warmer with the time, as much as the sky of the presets does. Without a haze it stays as it is:
// what lies around a room or around a map on the table is no sky.
//
// The weather (weather.ts) takes the sky to grey; what lies around a room or a map goes to the haze's colour as far as
// the haze is thick, so that the far edge and what is behind it are one.

import * as THREE from 'three';
import { mixed, type LightPreset, type TimeMix } from './time.ts';
import { WEATHER_OF, type WeatherMix } from './weather.ts';

/** The colour at the horizon, which is the haze's as well, and at the zenith. */
const SKY: Record<LightPreset, { horizon: number; zenith: number }> = {
  day: { horizon: 0xd2dbdb, zenith: 0x8fb2cc },
  dusk: { horizon: 0xc9a48c, zenith: 0x5a5c80 },
  night: { horizon: 0x10151d, zenith: 0x04060b },
};

const linear = (hex: number): [number, number, number] => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
const HORIZON = { day: linear(SKY.day.horizon), dusk: linear(SKY.dusk.horizon), night: linear(SKY.night.horizon) };
const ZENITH = { day: linear(SKY.day.zenith), dusk: linear(SKY.dusk.zenith), night: linear(SKY.night.zenith) };

const sum = (out: THREE.Color, mix: TimeMix, of: Record<LightPreset, [number, number, number]>): THREE.Color =>
  out.setRGB(mixed(mix, (t) => of[t][0]), mixed(mix, (t) => of[t][1]), mixed(mix, (t) => of[t][2]));

/** The colour behind everything at this mix. `sky`: the scene's own colour, at its own time `own`; `open`: it has a haze. */
export function skyColor(out: THREE.Color, mix: TimeMix, own: LightPreset, sky: number | undefined, open: boolean): THREE.Color {
  sum(out, mix, HORIZON);
  if (sky === undefined) return out;
  if (!open) return out.setHex(sky);
  const [r, g, b] = linear(sky);
  const [or, og, ob] = HORIZON[own];
  return out.setRGB(Math.min(1, (r * out.r) / or), Math.min(1, (g * out.g) / og), Math.min(1, (b * out.b) / ob));
}

/** The colour of a haze where there is no sky, by the time of day. */
const HAZE = { day: linear(0xb9c1c4), dusk: linear(0x8d7b78), night: linear(0x1c232e) };
/** A clouded sky is this much darker than the clear one. */
const OVERCAST = 0.72;

/** A colour of the sky under clouds: as far to its own grey as they are thick. */
export function clouded(c: THREE.Color, grey: number): THREE.Color {
  if (grey <= 0) return c;
  const light = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) * OVERCAST;
  return c.setRGB(c.r + (light - c.r) * grey, c.g + (light - c.g) * grey, c.b + (light * 1.04 - c.b) * grey);
}

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * mat4( mat3( viewMatrix ) ) * vec4( position, 1.0 );
  gl_Position = p.xyww;
}`;
// mixed as the screen shows them, like the haze of three.js: no tone mapping on either
const FRAGMENT = /* glsl */ `
uniform vec3 horizon;
uniform vec3 zenith;
varying vec3 vDir;
void main() {
  gl_FragColor = vec4( mix( horizon, zenith, smoothstep( 0.06, 0.7, normalize( vDir ).y ) ), 1.0 );
}`;

export interface Sky {
  apply(mix: TimeMix, weather?: WeatherMix): void;
}

export function createSky(scene: THREE.Scene, o: { own: LightPreset; sky: number | undefined; mix: TimeMix }): Sky {
  /** An effect may dim it in place meanwhile (fx/grade.ts). */
  const background = new THREE.Color();
  scene.background = background;
  /** The zenith over the horizon, so that whatever dims the background dims the dome with it. */
  const over = new THREE.Color(1, 1, 1);
  /** The scene has a haze of its own; one the weather brings does not make a sky of what lies around. */
  const open = scene.fog !== null;
  const haze = new THREE.Color();

  // no haze, no horizon: such a scene is a room or a map on a table
  if (o.sky === undefined && open) {
    const horizon = { value: new THREE.Color() };
    const zenith = { value: new THREE.Color() };
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 24, 16),
      new THREE.ShaderMaterial({ uniforms: { horizon, zenith }, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false }),
    );
    dome.name = 'sky';
    dome.frustumCulled = false;
    // after what is solid, so that only the open sky is shaded
    dome.renderOrder = 1e6;
    dome.raycast = () => {};
    dome.onBeforeRender = () => {
      background.getRGB(horizon.value, THREE.SRGBColorSpace);
      zenith.value.copy(background).multiply(over);
      zenith.value.getRGB(zenith.value, THREE.SRGBColorSpace);
    };
    scene.add(dome);
  }

  const apply = (mix: TimeMix, weather: WeatherMix = WEATHER_OF.clear): void => {
    skyColor(background, mix, o.own, o.sky, open);
    if (open) clouded(background, weather.grey);
    else background.lerp(sum(haze, mix, HAZE), weather.mist * 0.7);
    if (scene.fog) scene.fog.color.copy(open ? background : haze);
    clouded(sum(over, mix, ZENITH), weather.grey);
    over.setRGB(over.r / background.r, over.g / background.g, over.b / background.b);
  };
  apply(o.mix);
  return { apply };
}
