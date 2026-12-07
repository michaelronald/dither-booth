# dither-booth

A photo booth that turns your camera into a 1-bit dithered portrait, live in the browser.

- Start the camera, or drop or choose a photo (JPEG, PNG, WebP or GIF).
- Pick a pattern (2×2, 4×4 or 8×8 Bayer, or noise). Set pixel size, contrast and brightness. Invert or mirror it.
- Save the picture as a PNG with two colours only, pure black and pure white. The PNG is what you see, mirror included, scaled up with hard pixel edges to at least 1600 px wide.

Everything runs on your device. Nothing is uploaded. There is no server and no AI. The camera stops when you stop it, switch to a photo, hide the page, or leave it.

## Use it on a page

`<dither-booth>` is a web component. It renders in the light DOM, so it takes the page's font, and the `--ink` and `--paper` colours when the page sets them. Without them it is black on white.

```sh
bun add github:michaelronald/dither-booth#v0.1.0   # or npm install, pnpm add
```

```html
<dither-booth></dither-booth>
<script type="module">
  import 'dither-booth';
  import 'dither-booth/style.css';
</script>
```

The package ships its TypeScript source, so the page needs a bundler that compiles TypeScript, such as Vite or Astro.

## Browser support

- WebGL2 and `requestVideoFrameCallback`. Current Chrome, Edge, Firefox and Safari have both. The tests run in Chromium only.
- HTTPS (or `localhost`), because browsers only give camera access to secure pages.
- A strict Content Security Policy must allow `blob:` in `img-src`, because a chosen photo opens from a local `blob:` URL.

The booth tells the visitor when the camera is blocked, missing or stopped, when a file is not a photo, and when the browser cannot draw.

## How it works

| Part                                             | Does                                                                                                                                                                                                                                                                        |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Effect UI](https://github.com/Effect-TS/effect) | The state, as one typed Model with messages, and the controls, from its headless kit (`effect/ui/kit`): sliders, switches, the pattern picker and the photo drop zone. The camera runs in a Scope that closes when the element leaves the page, so the camera always stops. |
| [Paper Shaders](https://shaders.paper.design)    | The dithering. Its image-dithering GLSL shader runs on the graphics card. `src/lib/shader.ts` adds contrast, brightness and mirror to it.                                                                                                                                   |
| `src/lib/renderer.ts`                            | A small WebGL2 renderer. Paper's own renderer only takes still images, so this one also uploads each new camera frame.                                                                                                                                                      |

Effect UI is marked unstable, and Paper Shaders is before 1.0. Both are pinned to exact versions. `patchShader` throws if Paper's shader changes where the patch goes.

## Project layout

```
src/
  index.ts          entry: defines <dither-booth>
  components/       the Effect UI component
  lib/              renderer, shader patch, settings
  styles/           the stylesheet (exported as dither-booth/style.css)
tests/
  unit/             Node: Effect UI Story and HtmlScene
  browser/          headless Chromium with a fake camera
  fixtures/         test images
index.html          demo page
```

## Develop

You need [Bun](https://bun.sh) 1.4 or later, which installs packages, and Node 24 or later, which runs the tools. The toolchain is [Vite+](https://viteplus.dev), run from the project (no global install needed).

```sh
bun install
bunx playwright install chromium   # once, for the browser tests
bun run dev                       # demo page at http://localhost:5173
bun run check                     # format (Oxfmt), lint (Oxlint) and type-check
bun run test                      # unit tests in Node, browser tests in headless Chromium with a fake camera
```

## Licence

MIT. Paper Shaders is Apache-2.0.
