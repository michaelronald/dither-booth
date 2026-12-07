// Paper Shaders' image-dithering fragment shader, with three small additions:
// contrast, brightness and a horizontal mirror. Paper's shader has none of these.
// The package is pinned to an exact version, and `patchShader` throws if an anchor
// line moves, so an upgrade fails loudly instead of rendering wrong.
import { imageDitheringFragmentShader } from '@paper-design/shaders';

const UNIFORM_ANCHOR = 'uniform bool u_inverted;';
const UV_ANCHOR = 'vec2 imageUV = getImageUV(normalizedUV);';
// After Paper's Invert, so Brightness always makes the picture brighter.
const LUM_ANCHOR = 'lum = u_inverted ? (1. - lum) : lum;';

export function patchShader(source: string): string {
  for (const anchor of [UNIFORM_ANCHOR, UV_ANCHOR, LUM_ANCHOR]) {
    if (source.split(anchor).length !== 2) throw new Error(`dither-booth: shader anchor not found once: ${anchor}`);
  }
  return source
    .replace(
      UNIFORM_ANCHOR,
      `${UNIFORM_ANCHOR}\nuniform float u_contrast;\nuniform float u_brightness;\nuniform bool u_mirrored;`,
    )
    .replace(UV_ANCHOR, `${UV_ANCHOR}\n  if (u_mirrored) imageUV.x = 1. - imageUV.x;`)
    .replace(LUM_ANCHOR, `${LUM_ANCHOR}\n  lum = clamp((lum - .5) * u_contrast + .5 + u_brightness, 0., 1.);`);
}

export const ditherFragmentShader = patchShader(imageDitheringFragmentShader);
