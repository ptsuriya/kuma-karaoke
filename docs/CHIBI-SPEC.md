# Chibi singer character: drawing spec

The singer character is an anime-chibi figure assembled from SVG parts. The
code lives in `apps/user-panel/src/chibi/` and is copied to
`apps/desktop/ui/src/chibi/` (run `node apps/user-panel/scripts/sync-chibi.mjs`).
The look travels between the apps as part ids only, so every id must be
stable once shipped.

## Canvas and anchors

- `viewBox="0 0 200 300"`. The figure stands on y = 288; its shadow is at y = 292.
- Head: centred on x = 100. Face fills roughly x 46-154, y 40-156. Forehead top is y = 40.
- Eyes: centres at (78, 100) and (122, 100). An eye fits in a 24 x 28 box around its centre.
- Brows: above each eye, y 80-88.
- Nose: around (100, 118). Mouth: centred on (100, 130), at most 28 wide.
- Cheeks: (66, 120) and (134, 120).
- Ears: (46, 104) and (154, 104), drawn by the face, behind the hair.
- Neck and torso: shirt from y = 154 to y = 242, shoulders at (66, 168) and (134, 168).
- Arms are drawn by the core and turn around the shoulders; outfits only colour them (sleeve colour).
- Legs: x 84 and 116, from y = 238 to y = 278; shoes at y = 282.
- Logo slot: centre (100, 204), fits in a 26 x 26 box.

## Layers, back to front

1. shadow
2. hair back (`hairBack`): long hair, ponytails, twin tails. Must not cross the face: stay outside x 60-140 below y = 110.
3. legs and shoes
4. torso (`outfit`), then the logo
5. arms (core)
6. ears, face shape (core)
7. cheeks, eyes, brows, nose, mouth, facial hair
8. hair front (`hairFront`): fringe and top. Must leave the eyes visible: nothing below y = 90 between x 64 and 136, except thin strands under 4 px wide.
9. glasses
10. headwear (`hat`): hats, headphones, bows, hair clips. May hide hair front.
11. mic hand (core, shown only in the sing pose)

## Style rules

- No black outlines. A line is `stroke="<shade of its own fill>"` with `stroke-width="1.6"`; use `ctx.line(fill)`.
- Flat fills plus at most one darker shade (`ctx.shade(fill, 0.15)`) and one highlight (white at 20-35 % opacity) per part.
- Rounded joins (`stroke-linejoin="round"`, `stroke-linecap="round"`).
- Colours come from `ctx` (hair, hairShade, skin, shirt, eye, accent); fixed colours only for things that are always that colour (white of the eye, mic grey).
- Every path is static SVG markup built from numbers and ctx colours. No user text reaches the SVG.
- Cute, friendly, readable at 40 px (badge) and at 400 px (stage). Avoid detail thinner than 1.5 px.
- Original designs only: no copies of characters, brands or logos from games, anime or companies.

## Scope

Only the head has many options (face shape, hair, eyes, brows, mouth, nose,
facial hair, glasses, headwear). The body stays simple: one shirt shape in
the chosen colour with a logo, plain legs and shoes, drawn by the core.

## Part modules

Each module exports an array of parts:

```ts
export type Part = { id: string; label: string; draw: (ctx: DrawCtx) => string }
```

`id` is lowercase ASCII (`^[a-z0-9]{1,12}$`), `label` is short Thai shown in
the phone maker. The first entry of each list is the default. A `none` entry
(empty drawing) is allowed where it makes sense (glasses, hat, facial hair).
`DrawCtx` is defined in `chibi/core.ts`.
