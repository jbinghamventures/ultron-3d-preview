# Flash Ultron v3 — Web Embed Guide

Date: 2026-12-22
Status: Preview deployed to GitHub Pages. Not yet embedded in the live Flash homepage or Herdr.

## Files

| File | Size | Notes |
|---|---|---|
| `Flash_Ultron_3D_Final_Web_2026-12-22.glb` | 7.70 MB (master 36.70 MB) | Draco geometry + WebP 4K textures. Same 14-bone `Ultron_Rig`, 4 materials, 28 always-on LED eye dots, 0 animations, 0 morph targets. |
| `Flash_Glass_Console_3Pane_Web_2026-12-22.glb` | 0.37 MB (source 2.06 MB) | 3-pane smoked-glass console: `Pane_Boardroom`, `Pane_ContentFactory`, `Pane_Results`. Carbon textures lossless WebP, pane screens WebP q92. |

Local copies: `/workspace/ultron-3d/web/`. The untouched master stays at `/workspace/ultron-3d/Flash_Ultron_3D_Final_Master_2026-12-22.glb`.

Loader requirement: the web GLB needs a Draco decoder (`KHR_draco_mesh_compression`) and WebP texture support (`EXT_texture_webp`). Three.js `GLTFLoader` + `DRACOLoader`, and current Chrome, Safari, Firefox and Edge, handle both. Spline imports Draco GLBs; if a Spline import fails, import the 36.7 MB master instead.

## Live preview (GitHub Pages)

- Base: https://jbinghamventures.github.io/ultron-3d-preview/
- Flash Homepage Hero (AutoPilot 1A): https://jbinghamventures.github.io/ultron-3d-preview/?mode=flash-hero
- Herdr Side Tab: https://jbinghamventures.github.io/ultron-3d-preview/?mode=herdr-tab
- Embed versions (scene only, no preview controls): add `&embed=1`
  - https://jbinghamventures.github.io/ultron-3d-preview/?mode=flash-hero&embed=1
  - https://jbinghamventures.github.io/ultron-3d-preview/?mode=herdr-tab&embed=1
- Optional: `&idle=0` turns idle breathing off (default ON).

## URL parameters

| Parameter | Values | Effect |
|---|---|---|
| `mode` | `flash-hero` (default), `herdr-tab` | Widescreen hero framing vs compact vertical side-tab framing (look range scaled to 70%) |
| `embed` | `1` | Hides HUD, buttons and captions for iframe use |
| `idle` | `0` / `off` | Disables subtle idle breathing |

## Interactions (locked set)

- Cursor-tracking head follow: Neck 35% + Head 65%, damped spring, returns to center when the pointer leaves.
- Subtle idle breathing ON: Torso rise/fall at 0.22 Hz with gentle shoulder lift.
- Tap on Ultron: right arm/hand acknowledgment gesture + brief nod (0.9 s), within bone clamps.
- Deck taps: clicking a console pane (or the Boardroom / Content Factory / Results buttons) makes Ultron glance toward that pane and gesture at it (1.6 s), with an emissive highlight on that pane and its LED.
- Mode toggle in the preview UI switches between the two framings.

## iframe embed — Flash Homepage Hero (AutoPilot 1A)

```html
<iframe
  src="https://jbinghamventures.github.io/ultron-3d-preview/?mode=flash-hero&embed=1"
  title="Flash Ultron"
  style="width:100%;aspect-ratio:16/9;border:0;background:#07090d"
  loading="lazy" allow="autoplay"></iframe>
```

## iframe embed — Herdr Side Tab

```html
<iframe
  src="https://jbinghamventures.github.io/ultron-3d-preview/?mode=herdr-tab&embed=1"
  title="Flash Ultron — Herdr"
  style="width:100%;max-width:400px;height:100%;min-height:640px;border:0;background:#07090d"
  loading="lazy"></iframe>
```

## Driving the embed from the host page (optional)

Herdr UI buttons can trigger deck reactions through `postMessage`:

```js
const frame = document.querySelector('iframe[title^="Flash Ultron"]');
frame.contentWindow.postMessage({ type: 'ultron:deck', deck: 'Boardroom' }, '*'); // 'Boardroom' | 'ContentFactory' | 'Results'
frame.contentWindow.postMessage({ type: 'ultron:tap' }, '*');
frame.contentWindow.postMessage({ type: 'ultron:idle', enabled: true }, '*');
```

## React snippet (iframe wrapper)

```jsx
export function UltronHero({ mode = 'flash-hero', style }) {
  const src = `https://jbinghamventures.github.io/ultron-3d-preview/?mode=${mode}&embed=1`;
  const base = mode === 'herdr-tab'
    ? { width: '100%', maxWidth: 400, height: '100%', minHeight: 640 }
    : { width: '100%', aspectRatio: '16 / 9' };
  return (
    <iframe
      src={src}
      title={mode === 'herdr-tab' ? 'Flash Ultron — Herdr' : 'Flash Ultron'}
      style={{ border: 0, background: '#07090d', ...base, ...style }}
      loading="lazy"
    />
  );
}
// <UltronHero mode="flash-hero" />   Flash homepage hero (AutoPilot 1A)
// <UltronHero mode="herdr-tab" />    Herdr side tab
```

## React Three Fiber (native, no iframe)

The preview is plain Three.js; the same controller has an R3F adapter in `/workspace/ultron-3d/interactive_scaffold/r3f/UltronInteractiveRig.js`. In R3F, load the web GLB with `useGLTF(url, '/draco/')` (drei enables Draco by default) and add the console GLB as a second primitive. Note the deck names are now `Boardroom`, `ContentFactory`, `Results`.

## Spline 2.5 import (if desired)

1. In Spline, choose Import and select `Flash_Ultron_3D_Final_Web_2026-12-22.glb` (or the 36.7 MB master if the Draco file does not import).
2. Import `Flash_Glass_Console_3Pane_Web_2026-12-22.glb`. Its root `Flash_Glass_Console_Root` already carries the placement transform (position 0, 0.265, 0.305; tilt 24 degrees), so keep it unchanged.
3. Keep hierarchy names: `Ultron_Rig` and the 14 bones (`Root`, `Torso`, `Neck`, `Head`, `Shoulder_L/R`, `UpperArm_L/R`, `Elbow_L/R`, `Wrist_L/R`, `Hand_L/R`).
4. Deck reactions can be Spline States (Boardroom, ContentFactory, Results) triggered by Mouse Down on each pane. Spline "Look At" on the head does not split rotation 35/65 between Neck and Head; the Three.js preview does.
5. Spline import of this file has not been tested in this pass.

## Notes and limits

- Nothing is wired into the live Flash homepage or Herdr yet; embedding there is a separate step for the Flash developers / Joshua.
- `prefers-reduced-motion` disables cursor follow and breathing.
- The preview repo still contains the older v2/v3 viewer assets; they are no longer referenced by `index.html`.
