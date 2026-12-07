# dither-booth

Dither Booth is a photo booth for the web browser. It changes a camera image or a photo into a 1-bit image. A 1-bit image has only two colours: black and white.

Dither Booth is a web component: `<dither-booth>`.

## What it does

- It shows the live camera image as a 1-bit image.
- It also changes a photo. Drop the photo on the booth, or choose the photo. The booth accepts JPEG, PNG, WebP and GIF files.
- You can select the pattern: 2×2, 4×4 or 8×8 Bayer, or noise.
- You can set the pixel size, the contrast and the brightness. You can also invert or mirror the image.
- It saves the image as a PNG file. The file shows the same image as the screen, and it is at least 1600 pixels wide. The file has only black pixels and white pixels.

## Privacy

- All work occurs on the device of the user. The booth does not send images to a server.
- The booth has no server and no AI.
- The camera stops when the user stops it, selects a photo, hides the page or closes the page.

## Use it on a web page

1. Install the package:

   ```sh
   bun add github:michaelronald/dither-booth#v0.1.0
   ```

   You can also use `npm install` or `pnpm add`.

2. Add the element and the two imports to the page:

   ```html
   <dither-booth></dither-booth>
   <script type="module">
     import 'dither-booth';
     import 'dither-booth/style.css';
   </script>
   ```

The package contains TypeScript source files. Thus the page must use a bundler that compiles TypeScript, for example Vite or Astro.

The booth uses the font of the page. It also uses the `--ink` and `--paper` colours of the page. If the page does not set these colours, the booth is black on white.

## Requirements

- The browser must support WebGL2 and `requestVideoFrameCallback`. Current versions of Chrome, Edge, Firefox and Safari support them. The tests use Chromium only.
- The page must use HTTPS or `localhost`. Browsers give camera access only to secure pages.
- If the page has a Content Security Policy, the policy must allow `blob:` in `img-src`. The booth opens a photo from a local `blob:` URL.

The booth shows a message when the camera is blocked, missing or stopped. It also shows a message when a file is not a photo, and when the browser cannot draw the image.

## How it works

| Part                                             | Function                                                                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Effect UI](https://github.com/Effect-TS/effect) | Holds the state in one typed model. Gives the controls from its headless kit (`effect/ui/kit`). Starts and stops the camera. The camera stops when the element leaves the page. |
| [Paper Shaders](https://shaders.paper.design)    | Makes the 1-bit image. Its GLSL shader runs on the graphics card. `src/lib/shader.ts` adds contrast, brightness and mirror to the shader.                                       |
| `src/lib/renderer.ts`                            | A small WebGL2 renderer. It sends each new camera frame to the shader. The renderer of Paper Shaders accepts only still images.                                                 |

Effect UI is not stable yet, and Paper Shaders is before version 1.0. Thus `package.json` pins both packages to exact versions. If Paper Shaders changes its shader, `patchShader` stops with an error.

## Project structure

```
src/
  index.ts          Entry. Defines the <dither-booth> element.
  components/       The Effect UI component.
  lib/              The renderer, the shader patch and the settings.
  styles/           The stylesheet. The package exports it as dither-booth/style.css.
tests/
  unit/             Unit tests in Node (Effect UI Story and HtmlScene).
  browser/          Browser tests in headless Chromium with a fake camera.
  fixtures/         Test images.
index.html          The demo page.
```

## Development

You need [Bun](https://bun.sh) 1.4 or later to install packages. You need Node 24 or later to run the tools. The toolchain is [Vite+](https://viteplus.dev). It runs from the project, so you do not need a global installation.

```sh
bun install
bunx playwright install chromium   # Do this one time, for the browser tests.
bun run dev                       # Starts the demo page at http://localhost:5173
bun run check                     # Formats (Oxfmt), lints (Oxlint) and checks types.
bun run test                      # Runs the unit tests and the browser tests.
```

The CI workflow on GitHub runs `bun run check` and `bun run test` for each push and each pull request.

## Licence

MIT. Paper Shaders uses the Apache-2.0 licence.
