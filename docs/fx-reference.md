<!-- written by tools/abilities.mjs docs; do not edit -->

# Fx reference

Catalogue version 1. Every block, parameter and limit the checker knows, written from the registry in `shared/fx/`.

## The language

- **Units.** Lengths in feet, times in seconds, angles in degrees; the runtime works in metres and radians. 1 ft = 0.3048 m.
- **`at`.** Seconds from the start of the cast, or `"<id>.<event>"` with an optional `+s` or `-s`, such as `"shot.hit+0.1"`. Events: `start`; `hit` on the blocks that have one; `end`, the end of the last instance. Forward references are fine; an unknown id, a missing event, a cycle and a start below zero are errors.
- **Instances.** A block makes F × R instances: R is `repeat` (blocks that repeat), F the number of figurines in `targets` when one of its anchors is `targets`, else 1. Instance (f, r) starts at start + r × every + f × stagger. `every` defaults to 0.12 s and `stagger` to 0.08 s. With no target a fan-out block makes no instance and keeps its events. `off: true` keeps the events and draws nothing.
- **Rhythm by copy.** A block that must keep step with a repeated or fanned-out block starts at its event and copies its `repeat`, `every` and `stagger`.
- **Anchors.** `"<base>"`, `"<base>.<part>"`, or `{ "at": "<base>.<part>", "offset": [right, up, forward] }` in feet (each within ±60). Bases: caster, target (what was aimed at), targets (each affected figurine), point, area (seeded points inside the aimed shape, one per repeat), path (points from the caster to the point). Parts: feet, center, head, top.
- **Palette.** A colour is `#rrggbb` in lower case or `$name`. `$main` is the palette entry `main`, else the icon colour; other names come from `fx.palette`. `color2` left out lets the style choose.
- **Styles.** energy, cursed, fire, lightning, smoke, ink, light, solid.
- **Easings.** linear, in, out, inOut, inBack, outBack, outElastic, inExpo, outExpo, snap.
- **Common keys.** `type`, `id` (`^[a-z][a-z0-9-]{0,23}$`, unique), `at`, `off`, `note` (up to 120 characters, never sent to players); on blocks that repeat also `repeat` (1..24), `every` (0..5 s), `stagger` (0..2 s); `sfx` where the block plays one. A code block has `effect`, `dur` and `params` instead of parameters, and `lasts` when its effect can last on a figurine.
- **Text.** `{name}` is the ability's name and `{caster}` the caster's; both are filled in before a cast is sent.

## Limits

- fx as JSON: at most 16384 bytes (it travels in every cast).
- Blocks: 1..32; `repeat` at most 24; palette at most 8 names; code blocks at most 2, their `params` at most 2048 bytes.
- In the worst case (16 targets for an ability with an area): at most 240 instances, 30 s, 60 draw calls and 3000 particles alive at once. More than 2 lights or 8 sounds at once is a warning.
- At most 3 bright flashes (mode fade or impact with power above 0.3) starting within one second; an impact flash lasts at most 0.2 s; shakes add up to at most 6 s.
- A cast fans out over at most 16 figurines and starts 300 ms after it was requested.

## Blocks

### `projectile` — Снаряд

A head with a trail flies from one place to another in a fixed time. hit: arrival.

- Layer: world.
- Events: start, hit, end; hit = start + dur (arrival).
- `sfx` plays: at start.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: dur + fade.
- Cost of one instance: a draw each for the head (unless shape is none), the trail, the glow and the sparks; sparks particles; one light with light.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `from` (Откуда) | anchor | caster, target, targets, point, area, path; part center; fixed at the start | `"caster"` | Start of the flight; fixed at launch. |
| `to` (Куда) | anchor | caster, target, targets, point, area, path; part center | `"target"` | End of the flight; "targets" sends one per figurine. |
| `dur` (Время полёта) | number | 0.05..5 s | `0.5` | Flight time, whatever the distance. |
| `shape` (Форма) | option | orb, bolt, shard, crescent, none | `"orb"` | Head: ball, stretched bolt, spinning spike, flying cut, or only the trail. |
| `size` (Размер) | number | 0.2..40 ft | `1.2` | Diameter of the head (span of a crescent). |
| `arc` (Дуга) | number | -30..60 ft | `0` | Height of the lob above the straight line; negative dips. |
| `curve` (Изгиб) | number | -40..40 ft | `0` | Sideways bow of the path; flips side on every other instance. |
| `scatter` (Разброс) | number | 0..30 ft | `0` | Seeded random shift of each landing point. |
| `spin` (Вращение) | number | -10..10 turn/s | `0` | Roll of the head around the flight line. |
| `trail` (Шлейф) | number | 0..60 ft | `6` | Length of the ribbon behind the head; 0 removes it. |
| `sparks` (Искры) | integer | 0..60 | `0` | Sparks shed along the flight. |
| `fade` (Затухание) | number | 0..2 s | `0.1` | Time the head and trail take to vanish after arrival. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"energy"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |
| `glow` (Свечение) | number | 0..2 x | `1` | Strength of the soft halo; 0 removes it. |
| `light` (Свет) | flag | true, false | `false` | Carries a light that shines on the surroundings. |
| `ease` (Плавность) | option | linear, in, out, inOut, inBack, outBack, outElastic, inExpo, outExpo, snap | `"linear"` | Easing of the motion. |

Example:

```json
{ "type": "projectile", "id": "shot", "at": 0.5, "dur": 0.45, "shape": "bolt", "style": "cursed", "sfx": "whoosh" }
```

### `beam` — Луч

A line of energy between two places: it shoots out, holds and fades. hit: the front reaches the end.

- Layer: world.
- Events: start, hit, end; hit = start + min(extend, dur) (the front reaches the end).
- `sfx` plays: at start.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: dur.
- Cost of one instance: one draw, two more with ends; one light with light.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `from` (Откуда) | anchor | caster, target, targets, point, area, path; part center | `"caster"` | Where the beam starts. |
| `to` (Куда) | anchor | caster, target, targets, point, area, path; part center | `"target"` | Where the beam ends. |
| `dur` (Длительность) | number | 0.05..25 s | `0.8` | Total time on screen. |
| `width` (Толщина) | number | 0.1..40 ft | `1` | Thickness of the beam. |
| `extend` (Выстрел) | number | 0..3 s | `0.08` | Time for the front to reach the end, part of dur. |
| `out` (Исчезание) | number | 0..10 s | `0.25` | Time to vanish, part of dur. |
| `jitter` (Излом) | number | 0..1 x | `0` | Zigzag of the line, re-rolled 18 times a second; 1 is wild lightning. |
| `pulse` (Пульс) | number | 0..30 hz | `0` | Thickness pulsation. |
| `ends` (Концы) | option | flare, ring, none | `"flare"` | Decoration of both ends. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"energy"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |
| `glow` (Свечение) | number | 0..2 x | `1` | Strength of the soft halo; 0 removes it. |
| `light` (Свет) | flag | true, false | `false` | Lights the surroundings at the far end. |

Example:

```json
{ "type": "beam", "id": "ray", "at": 0.4, "to": "point", "width": 2, "jitter": 0.8, "style": "lightning", "sfx": "zap" }
```

### `slash` — Разрез

A crescent cut drawn in the air or on the ground, with a short afterglow.

- Layer: world.
- Events: start, end.
- `sfx` plays: at start.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: dur.
- Cost of one instance: one draw, one more with glow.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | caster, target, targets, point, area, path; part center; fixed at the start | `"target"` | Centre of the cut; fixed when it starts. |
| `dur` (Длительность) | number | 0.05..5 s | `0.3` | Total time on screen. |
| `length` (Длина) | number | 1..120 ft | `8` | Length of the cut. |
| `width` (Ширина) | number | 0.1..20 ft | `1.2` | Widest part of the crescent. |
| `angle` (Наклон) | number | -180..180 deg | `30` | Roll of the cut: 0 is level, 90 is vertical. |
| `randomAngle` (Случайный наклон) | number | 0..180 deg | `0` | Seeded random extra roll of each instance. |
| `curve` (Кривизна) | number | 0..1 x | `0.5` | 0 is a straight line, 1 is a half moon. |
| `facing` (Плоскость) | option | camera, aim, ground | `"camera"` | Faces each camera, stands across the aim line, or lies on the ground. |
| `spread` (Разброс) | number | 0..30 ft | `0` | Seeded random shift of each instance around the anchor. |
| `out` (Исчезание) | number | 0..10 s | `0.15` | Time to vanish, part of dur. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"solid"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |
| `glow` (Свечение) | number | 0..2 x | `1` | Strength of the soft halo; 0 removes it. |

Example:

```json
{ "type": "slash", "at": 0.3, "on": "targets", "length": 7, "randomAngle": 60, "repeat": 3, "every": 0.1, "sfx": "slash" }
```

### `burst` — Взрыв

An explosion at a place: a fireball, a ground ring, a column, a shock wave or a hit star, with sparks.

- Layer: world.
- Events: start, end.
- `sfx` plays: at start.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: max(dur, scorch).
- Cost of one instance: one draw, one more each for sparks, scorch and glow; sparks particles; one light with light.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | caster, target, targets, point, area, path; part center; fixed at the start | `"target"` | Centre of the burst; fixed when it starts. |
| `dur` (Длительность) | number | 0.05..6 s | `0.6` | Total time on screen. |
| `shape` (Форма) | option | sphere, ring, column, shock, star | `"sphere"` | Fireball, flat ground ring, rising pillar, thin shock sphere, or the star of a hit. |
| `radius` (Радиус) | number or "area" | 0.5..150 ft | `5` | Final radius. |
| `height` (Высота) | number | 1..200 ft | auto | Height of a column. Auto: three times the radius. |
| `sparks` (Искры) | integer | 0..200 | `24` | Debris thrown out; 0 removes it. |
| `implode` (Внутрь) | flag | true, false | `false` | Plays backwards: collapses into the centre. |
| `scorch` (След) | number | 0..20 s | `0` | A dark mark stays on the ground for this long, counted from the start. |
| `spread` (Разброс) | number | 0..30 ft | `0` | Seeded random shift of each instance around the anchor. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"energy"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |
| `glow` (Свечение) | number | 0..2 x | `1` | Strength of the soft halo; 0 removes it. |
| `light` (Свет) | flag | true, false | `false` | Flashes a light on the surroundings. |
| `ease` (Плавность) | option | linear, in, out, inOut, inBack, outBack, outElastic, inExpo, outExpo, snap | `"outExpo"` | Easing of the motion. |

Example:

```json
{ "type": "burst", "at": "shot.hit", "radius": 4, "style": "cursed", "sfx": "boom" }
```

### `particles` — Частицы

A cloud of sparks: thrown out, pulled in, rising, falling, circling or streaming to another place.

- Layer: world.
- Events: start, end.
- `sfx` plays: at start.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: dur.
- Cost of one instance: one draw; count particles.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | caster, target, targets, point, area, path; part center | `"caster"` | Centre of the cloud (start of a stream). |
| `to` (Куда) | anchor | caster, target, targets, point, area, path; part center | `"target"` | Where a stream flows; other modes ignore it. |
| `dur` (Длительность) | number | 0.05..25 s | `1.1` | Total time on screen. |
| `mode` (Движение) | option | burst, gather, rise, fall, orbit, stream | `"burst"` | Out from the centre, in to the centre, up, down, around, or from "on" to "to". |
| `count` (Количество) | integer | 1..300 | `40` | Number of particles. |
| `radius` (Радиус) | number or "area" | 0.2..150 ft | `4` | Size of the cloud. |
| `inArea` (По области) | flag | true, false | `false` | Spreads the cloud over the aimed shape instead of a disc around the anchor. |
| `speed` (Скорость) | number | 0..200 ft/s | `12` | Speed of a particle. |
| `life` (Жизнь) | number | 0.1..6 s | `0.8` | How long one particle lives. |
| `size` (Размер) | number | 0.05..5 ft | `0.35` | Size of one particle. |
| `gravity` (Тяжесть) | number | -100..100 ft/s2 | `0` | Pull downwards; negative floats up. |
| `stretch` (Вытянутость) | number | 0..1 x | `0` | Stretches particles along their motion into streaks. |
| `sprite` (Вид) | option | dot, spark, flake, smoke, shard | `"dot"` | Picture of one particle. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |
| `glow` (Свечение) | number | 0..2 x | `1` | Strength of the soft halo; 0 removes it. |

Example:

```json
{ "type": "particles", "mode": "gather", "count": 60, "life": 0.5, "dur": 0.9, "sfx": "charge" }
```

### `area` — Область на земле

A mark on the ground: the aimed shape itself, or a circle or ring at a place.

- Layer: world; plays even when effects are switched off.
- Events: start, end.
- `sfx` plays: at start.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: dur.
- Cost of one instance: one draw.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `shape` (Форма) | option | aim, circle, ring | `"aim"` | aim: exactly the aimed shape where it was aimed. circle and ring sit at "on". |
| `on` (Где) | anchor | caster, target, targets, point, area, path; part feet | `"point"` | Centre of a circle or ring; aim ignores it. |
| `dur` (Длительность) | number | 0.05..25 s | `1.5` | Total time on screen. |
| `radius` (Радиус) | number or "area" | 0.5..150 ft | `5` | Radius of a circle or ring. |
| `width` (Ширина кольца) | number | 0.1..30 ft | `1` | Band of a ring. |
| `pattern` (Рисунок) | option | plain, sigil, cracks, ripples, grid, runes, flames, pool | `"plain"` | What fills the shape. |
| `edge` (Контур) | number | 0..1 x | `1` | Brightness of the outline. |
| `fill` (Заливка) | number | 0..1 x | `0.35` | Opacity of the inside. |
| `in` (Появление) | number | 0..10 s | `0.3` | Time to appear, part of dur. |
| `out` (Исчезание) | number | 0..10 s | `0.4` | Time to vanish, part of dur. |
| `appear` (Появление) | option | grow, fade, draw | `"grow"` | Grows from the centre or apex, fades in, or is drawn along the outline. |
| `vanish` (Исчезание) | option | fade, shrink, burn | `"fade"` | Fades, shrinks, or burns away from the edge. |
| `spin` (Вращение) | number | -2..2 turn/s | `0` | Turns the pattern. |
| `pulse` (Пульс) | number | 0..10 hz | `0` | Brightness pulsation. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"energy"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |

Example:

```json
{ "type": "area", "pattern": "sigil", "dur": 2, "spin": 0.2 }
```

### `dome` — Купол

A shell over a place. Cameras inside it see dimmer light and, when closed, nothing outside.

- Layer: world.
- Events: start, end.
- `sfx` plays: at start.
- Repeat and fan-out: no. Common keys: id, at, off, note, sfx.
- Life of one instance: dur.
- Cost of one instance: two draws, one more and 64 particles when it shatters.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | caster, target, point; part feet | `"point"` | Centre of the dome. |
| `dur` (Длительность) | number | 0.05..25 s | `4` | Total time on screen. |
| `radius` (Радиус) | number or "area" | 3..120 ft | `15` | Radius of the shell. |
| `full` (Сфера) | flag | true, false | `false` | A whole sphere instead of a half one. |
| `in` (Появление) | number | 0..10 s | `0.8` | Time to appear, part of dur. |
| `out` (Исчезание) | number | 0..10 s | `0.6` | Time to vanish, part of dur. |
| `appear` (Появление) | option | grow, drop, weave, fade | `"grow"` | Swells from the centre, falls from the top down, is woven in bands, or fades in. |
| `vanish` (Исчезание) | option | fade, shatter, sink | `"fade"` | Fades, breaks into shards, or sinks into the ground. |
| `pattern` (Рисунок) | option | plain, hex, veil, cracks | `"plain"` | Surface of the shell. |
| `opacity` (Плотность) | number | 0..1 x | `0.55` | How solid the shell looks from outside; 1 hides what is inside. |
| `closed` (Замкнут) | flag | true, false | `true` | Cameras inside cannot see out. |
| `dim` (Затемнение) | number | 0..1 x | `0.6` | How much scene brightness is removed for cameras inside. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"cursed"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |

Example:

```json
{ "type": "dome", "id": "dom", "at": 1.6, "on": "caster", "radius": "area", "dur": 12, "pattern": "cracks", "opacity": 0.9 }
```

### `shape` — Фигура

A summoned solid: orb, cube, pillar, spike, wall or hoop. hit: it has finished appearing.

- Layer: world.
- Events: start, hit, end; hit = start + min(in, dur) (fully appeared).
- `sfx` plays: at hit.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: dur.
- Cost of one instance: one draw, one more each for glow and shatter; 24 particles when it shatters.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | caster, target, targets, point, area, path; part feet; fixed at the start | `"point"` | Where it stands; fixed when it starts. |
| `dur` (Длительность) | number | 0.05..25 s | `1.5` | Total time on screen. |
| `form` (Форма) | option | sphere, cube, pillar, spike, slab, ring | `"sphere"` | Which solid. |
| `size` (Размер) | number | 0.2..150 ft | `4` | Width. |
| `height` (Высота) | number | 0.2..200 ft | auto | Auto: by form (a pillar or spike is 3 x size, others equal size). |
| `thick` (Толщина) | number | 0.1..50 ft | auto | Depth of a slab, tube of a ring. Auto: a tenth of size. |
| `lift` (Подъём) | number | 0..100 ft | `0` | Height above the anchor. |
| `yaw` (Поворот) | number | -180..180 deg | `0` | Turn relative to the aim direction. |
| `tilt` (Наклон) | number | -180..180 deg | `0` | Lean forward along the aim direction. |
| `spin` (Вращение) | number | -5..5 turn/s | `0` | Keeps turning around the vertical axis. |
| `bob` (Покачивание) | number | 0..10 ft | `0` | Floats up and down by this much. |
| `spread` (Разброс) | number | 0..60 ft | `0` | Seeded random shift of each instance around the anchor. |
| `in` (Появление) | number | 0..10 s | `0.3` | Time to appear, part of dur. |
| `out` (Исчезание) | number | 0..10 s | `0.4` | Time to vanish, part of dur. |
| `appear` (Появление) | option | grow, rise, drop, fade, snap | `"grow"` | Grows, rises out of the ground, drops from above, fades in, or pops in. |
| `vanish` (Исчезание) | option | fade, shrink, sink, shatter | `"fade"` | Fades, shrinks, sinks into the ground, or breaks into shards. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"energy"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |
| `glow` (Свечение) | number | 0..2 x | `1` | Strength of the soft halo; 0 removes it. |

Example:

```json
{ "type": "shape", "id": "spike", "on": "area", "form": "spike", "in": 0.2, "appear": "drop", "repeat": 6, "every": 0.1, "sfx": "thud" }
```

### `light` — Свет

A light at a place that shines on the scene and the figurines for a moment.

- Layer: world.
- Events: start, end.
- `sfx` plays: not accepted.
- Repeat and fan-out: no. Common keys: id, at, off, note.
- Life of one instance: dur.
- Cost of one instance: one light.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | caster, target, point; part center | `"target"` | Where the light is. |
| `dur` (Длительность) | number | 0.05..25 s | `0.4` | Total time on screen. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `power` (Сила) | number | 0..10 x | `3` | Brightness; 6 equals the fireplace of the example scene. |
| `radius` (Радиус) | number | 5..200 ft | `30` | How far it reaches. |
| `in` (Появление) | number | 0..10 s | `0.05` | Time to appear, part of dur. |
| `out` (Исчезание) | number | 0..10 s | `0.3` | Time to vanish, part of dur. |
| `flicker` (Мерцание) | number | 0..1 x | `0` | Seeded flicker. |

Example:

```json
{ "type": "light", "at": "shot.hit", "power": 4, "dur": 0.5 }
```

### `aura` — Аура

Energy around a figurine: a flame shell, a ring under the feet, rising motes.

- Layer: actor.
- Events: start, end.
- `sfx` plays: at start.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: dur.
- Cost of one instance: a draw each for shell, ring, motes and glow; motes particles.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (На ком) | anchor | caster, target, targets; part feet; a figurine | `"caster"` | Which figurine. |
| `dur` (Длительность) | number | 0.05..25 s | `1` | Total time on screen. |
| `size` (Размер) | number | 0.5..4 x | `1` | Relative to the figurine. |
| `shell` (Оболочка) | flag | true, false | `true` | Flame shell hugging the body. |
| `ring` (Кольцо) | flag | true, false | `true` | Ring on the ground under the feet. |
| `motes` (Искры) | integer | 0..60 | `12` | Rising motes. |
| `in` (Появление) | number | 0..10 s | `0.2` | Time to appear, part of dur. |
| `out` (Исчезание) | number | 0..10 s | `0.3` | Time to vanish, part of dur. |
| `pulse` (Пульс) | number | 0..10 hz | `0` | Brightness pulsation. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"cursed"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |
| `glow` (Свечение) | number | 0..2 x | `1` | Strength of the soft halo; 0 removes it. |

Example:

```json
{ "type": "aura", "motes": 6, "dur": 0.8 }
```

### `strike` — Удар

The caster pulls back, lunges at a target and recoils to its place. hit: contact.

- Layer: actor.
- Events: start, hit, end; hit = start + windup + lunge (contact).
- `sfx` plays: at hit.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: windup + lunge + recoil.
- Cost of one instance: one draw unless swing is none.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `to` (По кому) | anchor | target, targets, point; part center | `"target"` | What is struck. |
| `windup` (Замах) | number | 0..2 s | `0.12` | Pull-back time before the lunge. |
| `lunge` (Выпад) | number | 0.03..2 s | `0.1` | Time of the lunge. |
| `recoil` (Возврат) | number | 0..3 s | `0.3` | Time to return. |
| `reach` (Дальность выпада) | number | 0..30 ft | `6` | Longest lunge; the figurine stops when the bases touch. |
| `back` (Отвод) | number | 0..5 ft | `0.8` | How far it pulls back first. |
| `hop` (Прыжок) | number | 0..10 ft | `0` | Height of the jump during the lunge. |
| `swing` (Взмах) | option | arc, thrust, slam, none | `"arc"` | Trace drawn at contact: sideways arc, straight thrust, overhead slam. |
| `knock` (Отдача цели) | number | 0..10 ft | `1` | How far the struck figurine jolts back before returning. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"energy"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |
| `ease` (Плавность) | option | linear, in, out, inOut, inBack, outBack, outElastic, inExpo, outExpo, snap | `"inExpo"` | Easing of the motion. |

Example:

```json
{ "type": "strike", "id": "punch", "at": 0.25, "sfx": "thud" }
```

### `react` — Реакция фигурки

A figurine flares, shudders, is pushed, pulled, lifted, squashed, spun or hidden for a moment and returns.

- Layer: actor.
- Events: start, end.
- `sfx` plays: at start.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger, sfx.
- Life of one instance: dur.
- Cost of one instance: one draw with flash.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Кто) | anchor | caster, target, targets; part feet; a figurine | `"targets"` | Which figurine. |
| `from` (От чего) | anchor | caster, target, point; part feet | `"caster"` | Pushes are measured from here. |
| `dur` (Длительность) | number | 0.05..5 s | `0.35` | Total time on screen. |
| `flash` (Вспышка) | number | 0..1 x | `0.8` | Brightness of the glow that flares over the figurine at the peak; 0 removes it. |
| `color` (Цвет вспышки) | colour | #rrggbb, $name | `"#ffffff"` | Colour of the flare. |
| `shake` (Дрожь) | number | 0..1 ft | `0.15` | Shudder amplitude. |
| `push` (Толчок) | number | -15..15 ft | `0` | Knock away from "from"; negative pulls towards it. Returns by the end. |
| `lift` (Подброс) | number | 0..10 ft | `0` | Lift at the peak. |
| `squash` (Сжатие) | number | -0.5..0.5 x | `0` | Change of height at the peak; negative squashes. |
| `spin` (Оборот) | number | 0..3 x | `0` | Full turns over the duration. |
| `hide` (Скрыть) | flag | true, false | `false` | Invisible for the whole duration. |
| `ease` (Плавность) | option | linear, in, out, inOut, inBack, outBack, outElastic, inExpo, outExpo, snap | `"out"` | Easing of the motion. |

Example:

```json
{ "type": "react", "at": "punch.hit", "on": "target", "push": 2 }
```

### `dash` — Рывок заклинателя

The caster moves to the aimed place and stays there (needs target.relocate "caster"). hit: arrival.

- Layer: actor; plays even when effects are switched off.
- Events: start, hit, end; hit = start + dur (arrival).
- `sfx` plays: at start.
- Repeat and fan-out: no. Common keys: id, at, off, note, sfx.
- Life of one instance: dur + ghostFade.
- Cost of one instance: a draw for the trail, one per ghost, one for the puffs; 32 particles with puff.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `dur` (Время) | number | 0.03..3 s | `0.25` | Travel time; for blink the gap between vanishing and appearing. |
| `mode` (Как) | option | run, blink | `"run"` | Slides along the path, or vanishes and appears. |
| `arc` (Прыжок) | number | 0..40 ft | `0` | Height of the jump; 0 keeps it on the ground. |
| `ghosts` (Послеобразы) | integer | 0..8 | `3` | Afterimages left along the path. |
| `ghostFade` (Затухание образов) | number | 0.05..3 s | `0.4` | How long the afterimages linger after arrival. |
| `trail` (Шлейф) | number | 0..60 ft | `8` | Length of the streak behind the figurine; 0 removes it. |
| `puff` (Хлопки) | flag | true, false | `true` | Small bursts where it leaves and where it lands. |
| `style` (Стиль) | option | energy, cursed, fire, lightning, smoke, ink, light, solid | `"energy"` | Look of the glow: pattern, blending and colour ramp. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Core or second colour. Auto: chosen by the style (white-hot for bright styles, near black for cursed and ink). |
| `ease` (Плавность) | option | linear, in, out, inOut, inBack, outBack, outElastic, inExpo, outExpo, snap | `"inOut"` | Easing of the motion. |

Example:

```json
{ "type": "dash", "id": "step", "at": 0.15, "mode": "blink", "dur": 0.12, "ghosts": 5, "sfx": "whoosh" }
```

### `banner` — Название приёма

The name of the technique in big letters across the screen.

- Layer: screen; plays even when effects are switched off.
- Events: start, end.
- `sfx` plays: not accepted.
- Repeat and fan-out: no. Common keys: id, at, off, note.
- Life of one instance: dur.
- Cost of one instance: nothing in the world.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `text` (Текст) | text | 1..60 characters | `"{name}"` | Main line. {name} is the ability name, {caster} the caster. |
| `sub` (Подпись) | text | 0..80 characters | `""` | Smaller second line; empty hides it. |
| `dur` (Длительность) | number | 0.05..8 s | `1.6` | Total time on screen. |
| `look` (Подача) | option | slam, brush, cutin, vertical, plain | `"slam"` | Stamps in, is brushed in, slides in on a dark band, stands as a vertical column, or just fades. |
| `place` (Место) | option | center, top, bottom, left, right | `"center"` | Where on the screen. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Обводка) | colour | #rrggbb, $name | auto | Outline and shadow. Auto: near black. |
| `size` (Размер) | number | 0.5..2 x | `1` | Relative size of the letters. |
| `in` (Появление) | number | 0..10 s | `0.18` | Time to appear, part of dur. |
| `out` (Исчезание) | number | 0..10 s | `0.3` | Time to vanish, part of dur. |
| `bar` (Плашка) | flag | true, false | `true` | Dark band behind the letters. |
| `caps` (Прописные) | flag | true, false | `true` | Upper case. |

Example:

```json
{ "type": "banner", "at": "open.start", "sub": "Купол закрыт", "look": "vertical", "place": "left" }
```

### `text` — Текст над фигуркой

A short word that pops over a figurine or a place.

- Layer: screen; plays even when effects are switched off.
- Events: start, end.
- `sfx` plays: not accepted.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger.
- Life of one instance: dur.
- Cost of one instance: nothing in the world.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | caster, target, targets, point, area, path; part top | `"target"` | What it floats over. |
| `text` (Текст) | text | 1..40 characters | `"{name}"` | The word. {name} is the ability name, {caster} the caster. |
| `dur` (Длительность) | number | 0.05..8 s | `1.2` | Total time on screen. |
| `look` (Подача) | option | pop, rise, shake, stamp | `"pop"` | Pops, floats up, trembles, or stamps in. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `size` (Размер) | number | 0.5..3 x | `1` | Relative size; 1 is 20 px. |
| `rise` (Всплытие) | number | 0..20 ft | `2` | How far it floats up. |

Example:

```json
{ "type": "text", "at": "punch.hit", "text": "в цель" }
```

### `flash` — Вспышка экрана

The whole screen flashes: a colour that fades, an inverted impact frame, or darkened edges.

- Layer: screen.
- Events: start, end.
- `sfx` plays: not accepted.
- Repeat and fan-out: no. Common keys: id, at, off, note.
- Life of one instance: dur.
- Cost of one instance: nothing in the world.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `mode` (Вид) | option | fade, impact, vignette | `"fade"` | Colour over the picture, inverted high-contrast frames (at most 0.2 s), or only the edges of the screen. |
| `dur` (Длительность) | number | 0.05..30 s | `0.25` | Total time on screen. |
| `color` (Цвет) | colour | #rrggbb, $name | `"#ffffff"` | Colour of the flash. |
| `power` (Сила) | number | 0..1 x | `0.8` | Peak opacity. |
| `in` (Появление) | number | 0..10 s | `0.02` | Time to appear, part of dur. |
| `out` (Исчезание) | number | 0..10 s | `0.2` | Time to vanish, part of dur. |

Example:

```json
{ "type": "flash", "at": "hit.hit", "mode": "impact", "dur": 0.12 }
```

### `shake` — Тряска

The picture shakes and settles.

- Layer: screen.
- Events: start, end.
- `sfx` plays: not accepted.
- Repeat and fan-out: no. Common keys: id, at, off, note.
- Life of one instance: dur.
- Cost of one instance: nothing in the world.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `dur` (Длительность) | number | 0.05..3 s | `0.4` | Total time on screen. |
| `power` (Сила) | number | 0..1 x | `0.4` | 1 moves the picture by 2% of the smaller screen side. |
| `freq` (Частота) | number | 5..60 hz | `28` | Speed of the shaking. |
| `decay` (Затухает) | flag | true, false | `true` | Dies away over the duration instead of staying constant. |

Example:

```json
{ "type": "shake", "at": "shot.hit", "power": 0.3, "dur": 0.25 }
```

### `grade` — Затемнение мира

Daylight dims while the effects stay bright.

- Layer: screen.
- Events: start, end.
- `sfx` plays: not accepted.
- Repeat and fan-out: no. Common keys: id, at, off, note.
- Life of one instance: dur.
- Cost of one instance: nothing in the world.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `dur` (Длительность) | number | 0.05..25 s | `1.5` | Total time on screen. |
| `dim` (Затемнение) | number | 0..1 x | `0.6` | How much of the scene brightness is removed. |
| `sky` (Небо) | flag | true, false | `true` | The sky darkens too. |
| `in` (Появление) | number | 0..10 s | `0.25` | Time to appear, part of dur. |
| `out` (Исчезание) | number | 0..10 s | `0.4` | Time to vanish, part of dur. |

Example:

```json
{ "type": "grade", "dim": 0.7, "dur": 2 }
```

### `sound` — Звук

A synthesised sound.

- Layer: audio; plays even when effects are switched off.
- Events: start, end.
- `sfx` plays: not accepted.
- Repeat and fan-out: yes. Common keys: id, at, off, note, repeat, every, stagger.
- Life of one instance: dur, else the length of the preset.
- Cost of one instance: one voice.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `name` (Звук) | option | whoosh, slash, thud, pop, boom, zap, crackle, charge, hum, rumble, shatter, chime, gong | `"boom"` | Which preset. |
| `gain` (Громкость) | number | 0..1 x | `0.7` | Volume. |
| `pitch` (Высота) | number | -24..24 st | `0` | Shift in semitones. |
| `dur` (Длительность) | number | 0.05..25 s | auto | Length of crackle, charge, hum and rumble. Auto: the preset length. |

Example:

```json
{ "type": "sound", "at": "open.start", "name": "gong", "pitch": -9 }
```

### `beat` — Момент

A named moment with no picture. Needs an id; other blocks start at "<id>.start".

- Layer: meta; plays even when effects are switched off.
- Events: start, end.
- `sfx` plays: not accepted.
- Repeat and fan-out: no. Common keys: id, at, off, note.
- Life of one instance: 0.
- Cost of one instance: nothing.

No parameters.

Example:

```json
{ "type": "beat", "id": "open", "at": 1.6 }
```

### `code` — Особый эффект

A code effect from engine/fx/code, chosen by "effect". Its own parameters go into "params"; the range of "dur" comes from its descriptor.

- Layer: world.
- Events: start, end.
- `sfx` plays: at start.
- Repeat and fan-out: no. Common keys: id, at, off, note, sfx.
- Life of one instance: dur of the block, within the range of its effect.
- Cost of one instance: fixed by the effect.

No parameters.

Example:

```json
{ "type": "code", "at": 1, "effect": "gate-ring", "dur": 10, "params": { "radius": 25 } }
```

## Sounds

| sound | length |
|---|---|
| `whoosh` | 0.45 s |
| `slash` | 0.25 s |
| `thud` | 0.3 s |
| `pop` | 0.15 s |
| `boom` | 1.1 s |
| `zap` | 0.35 s |
| `crackle` | 0.8 s |
| `charge` | 1 s |
| `hum` | 2 s |
| `rumble` | 1.5 s |
| `shatter` | 0.7 s |
| `chime` | 1.4 s |
| `gong` | 3 s |

crackle, charge, hum and rumble stretch to the `dur` of a sound block.

## Code effects

### `spectral-claw` — Когтистая лапа

A small drawn clawed paw rises from a rift beside the target, rakes across it leaving three glowing scratches, and sinks back.

- `dur`: 0.8..4 s, default 1.2.
- Cost: 5 draws, 0 particles, 0 lights, 0 voices.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | target, targets, point; part center | `"target"` | Centre of the creature being struck. |
| `from` (Откуда) | anchor | caster; part center | `"caster"` | The caster determines the direction of the strike. |
| `body` (Лапа) | colour | #rrggbb, $name | `"#3d182a"` | Ink colour of the paw. |
| `color` (Энергия) | colour | #rrggbb, $name | `"#e04a78"` | Colour of the outline, the rift and the scratches. |
| `size` (Размер) | number | 0.5..3 x | `1` | Size of the paw; 1 is about 0.7 m from the rift to the claw tips. |
| `strike` (Удар) | number | 0.25..2 s | `0.55` | Moment when the claw reaches the target after the block starts. |

Example:

```json
{ "type": "code", "id": "claw", "effect": "spectral-claw", "dur": 1.2, "params": { "strike": 0.55 } }
```

### `gate-ring` — Кольцо врат

Gate frames rise from the ground in a ring around a place and sink back at the end.

- `dur`: 1..30 s, default 8.
- Cost: 2 draws, 0 particles, 0 lights, 0 voices.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | caster, target, point; part feet | `"point"` | Centre of the ring. |
| `radius` (Радиус) | number or "area" | 5..120 ft | `20` | Radius of the ring. |
| `count` (Количество) | integer | 3..16 | `8` | Number of gates. |
| `height` (Высота) | number | 4..60 ft | `14` | Height of a gate. |
| `rise` (Подъём) | number | 0.1..10 s | `1.2` | Time each gate takes to rise. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |

Example:

```json
{ "type": "code", "at": 1, "effect": "gate-ring", "dur": 10, "params": { "radius": 25, "count": 12 } }
```

### `contour` — Контур

Energy flows along the silhouette of a figurine and follows it: a rim from the alpha edge of a picture figurine, a fresnel shell around a 3D one.

- `dur`: 1..30 s, default 6.
- Cost: 6 draws, 0 particles, 0 lights, 0 voices.
- `lasts` (optional): after a real cast (not a preview) the effect stays on the figurine `on` names, past `dur`, and every screen, a late one too, plays its loop. `{ "until": "turn" }` (the default) keeps it for `"turns"` rounds of the table (1..10, default 1), the round of the cast counted, and «Следующий раунд» of the GM counts them; `"until": "gm"` keeps it until it is taken off. `"turns": 2` lasts the round of the cast and the next (an ability with `does` `extend` can renew it). The GM, and the owner of the bearer or of the caster, can take it off early. `"defense"`: what Защита shows added while it lasts, a whole number -10..10 or `"ce"` (the modifier of the stat of cursed energy of its bearer); the sheet itself never changes. `"count"`: a short name (up to 24 characters) for an effect that counts its rounds of activity instead of an end, its chip reading «Молитва: 3-й раунд» (usually with `"until": "gm"`); `"stages"`: up to 8 lines of what it has reached, line N shown in its details from its N-th round on, the last one staying. The effect of a hidden figurine, and one of a cast only the GM saw, never reach players.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Кто) | anchor | caster, target; part feet; a figurine | `"caster"` | Figurine whose silhouette glows. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Colour of the brightest streaks. Auto: the main colour mixed towards white. |
| `width` (Ширина) | number | 0.1..3 ft | `0.6` | How far the energy reaches out from the silhouette. |
| `power` (Яркость) | number | 0.1..4 x | `1` | Brightness of the energy. |
| `speed` (Скорость) | number | 0..5 x | `1` | How fast the energy flows up along the silhouette; 0 holds it still. |
| `pulse` (Пульс) | number | 0..4 hz | `0.6` | Breaths of the brightness per second; 0 keeps it steady. |
| `in` (Появление) | number | 0..5 s | `0.4` | Time to flare up. |
| `out` (Угасание) | number | 0..5 s | `0.8` | Time to fade at the end. |

Example:

```json
{ "type": "code", "effect": "contour", "lasts": { "defense": "ce" }, "params": { "width": 0.8 } }
```

### `dance` — Танец

The figurine dances to a beat in a loop: it bobs on every beat, sways from side to side and spins on each phrase, while a ring pulses at its feet and sparks rise around it.

- `dur`: 1..30 s, default 6.
- Cost: 2 draws, 0 particles, 0 lights, 0 voices.
- `lasts` (optional): after a real cast (not a preview) the effect stays on the figurine `on` names, past `dur`, and every screen, a late one too, plays its loop. `{ "until": "turn" }` (the default) keeps it for `"turns"` rounds of the table (1..10, default 1), the round of the cast counted, and «Следующий раунд» of the GM counts them; `"until": "gm"` keeps it until it is taken off. `"turns": 2` lasts the round of the cast and the next (an ability with `does` `extend` can renew it). The GM, and the owner of the bearer or of the caster, can take it off early. `"defense"`: what Защита shows added while it lasts, a whole number -10..10 or `"ce"` (the modifier of the stat of cursed energy of its bearer); the sheet itself never changes. `"count"`: a short name (up to 24 characters) for an effect that counts its rounds of activity instead of an end, its chip reading «Молитва: 3-й раунд» (usually with `"until": "gm"`); `"stages"`: up to 8 lines of what it has reached, line N shown in its details from its N-th round on, the last one staying. The effect of a hidden figurine, and one of a cast only the GM saw, never reach players.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Кто) | anchor | caster, target; part feet; a figurine | `"caster"` | Figurine that dances. |
| `color` (Цвет) | colour | #rrggbb, $name | `"$main"` | Main colour: #rrggbb or a palette name such as $main. |
| `color2` (Цвет 2) | colour | #rrggbb, $name | auto | Colour of the rising sparks. Auto: the main colour mixed towards white. |
| `tempo` (Темп) | number | 0.5..4 hz | `1.8` | Beats per second. |
| `bounce` (Подскок) | number | 0..3 ft | `0.5` | How high the figurine bobs on a beat. |
| `sway` (Наклон) | number | 0..30 deg | `10` | How far it leans from side to side, once every two beats. |
| `spin` (Вращение) | integer | 0..32 | `8` | Beats from one spin to the next; 0: it never spins. |
| `ring` (Кольцо) | number or "area" | 1..20 ft | `4` | Radius of the ring at its feet. |
| `sparks` (Искры) | integer | 0..24 | `8` | Sparks rising around it. |
| `in` (Появление) | number | 0..5 s | `0.6` | Time to reach the full dance. |
| `out` (Угасание) | number | 0..5 s | `0.8` | Time to come to rest at the end. |

Example:

```json
{ "type": "code", "effect": "dance", "lasts": { "turns": 2, "defense": 2 }, "params": { "tempo": 2 } }
```

### `handgun` — Пистолет

A pistol appears in the hand of the figurine, comes up to the aim, fires (a flash at the muzzle, a tracer, sparks where it hits, a kick of recoil) and goes down and away.

- `dur`: 0.4..4 s, default 1.2.
- Cost: 5 draws, 0 particles, 0 lights, 0 voices.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Кто) | anchor | caster; part feet; a figurine | `"caster"` | Figurine that shoots. |
| `to` (Куда) | anchor | target, targets, point; part center | `"target"` | What the shot hits. |
| `color` (Вспышка) | colour | #rrggbb, $name | `"#ffd27a"` | Colour of the muzzle flash, the tracer and the sparks. |
| `body` (Пистолет) | colour | #rrggbb, $name | `"#2a2b30"` | Colour of the pistol. |
| `fire` (Выстрел) | number | 0.1..3 s | `0.45` | Moment of the first shot after the start; the pistol is up by then. |
| `shots` (Выстрелы) | integer | 1..3 | `1` | Shots one after another. |
| `every` (Пауза) | number | 0.08..1 s | `0.18` | Time between two shots. |
| `size` (Размер) | number | 0.5..4 x | `1.4` | Size of the pistol against a real one, so it reads at the scale of the table. |

Example:

```json
{ "type": "code", "effect": "handgun", "params": { "fire": 0.45 } }
```

### `ink-portal` — Портал-рисунок

A painting drawn in cursed ink spreads open like a blot into a grey sub-dimension, upright and turned to the camera; a figurine can step into it or out of it, or, small at the hand, a thing comes out of it or goes in. It closes at the end.

- `dur`: 0.6..10 s, default 2.4.
- Cost: 1 draws, 0 particles, 0 lights, 0 voices.

| parameter | type | range | default | description |
|---|---|---|---|---|
| `on` (Где) | anchor | caster, target, point; part feet; a figurine | `"caster"` | Where the painting stands; a figurine here is the one that steps through. |
| `width` (Ширина) | number | 0.5..20 ft | `5` | Width of the painting. |
| `tall` (Вытянутость) | number | 0.5..3 x | `1.4` | Height of the painting against its width. |
| `back` (Позади) | number | 0..10 ft | `1.5` | How far behind the figurine, away from the camera, the painting stands. |
| `hand` (У руки) | flag | true, false | `false` | Centred on the hand of the figurine, where a thing given into the hand is held, instead of standing on the ground. |
| `frame` (Рамка) | flag | true, false | `true` | A thin ink frame is drawn round the painting as it opens. |
| `pass` (Проход) | option | none, in, out | `"none"` | The figurine steps into the painting and is gone until the end, steps out of it, or stays. |
| `open` (Открытие) | number | 0.1..3 s | `0.6` | Time the ink takes to spread open. |
| `close` (Закрытие) | number | 0.1..3 s | `0.5` | Time it takes to close at the end. |
| `walk` (Шаг) | number | 0.2..3 s | `0.7` | Time the figurine takes to step through. |
| `color` (Тушь) | colour | #rrggbb, $name | `"#151515"` | Colour of the ink of the rim and the frame. |
| `color2` (Серый) | colour | #rrggbb, $name | `"#8c8c8c"` | Colour of the grey space inside. |

Example:

```json
{ "type": "code", "effect": "ink-portal", "dur": 2.4, "params": { "pass": "in" } }
```
