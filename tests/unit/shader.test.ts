import { imageDitheringFragmentShader } from '@paper-design/shaders';
import { describe, expect, it } from 'vite-plus/test';
import { ditherFragmentShader, patchShader } from '../../src/lib/shader';

const UNIFORM_ANCHOR = 'uniform bool u_inverted;';
const UV_ANCHOR = 'vec2 imageUV = getImageUV(normalizedUV);';
const LUM_ANCHOR = 'lum = u_inverted ? (1. - lum) : lum;';

describe('patchShader', () => {
  it("patches Paper's image-dithering shader", () => {
    const patched = patchShader(imageDitheringFragmentShader);
    for (const uniform of ['uniform float u_contrast;', 'uniform float u_brightness;', 'uniform bool u_mirrored;']) {
      expect(patched).toContain(uniform);
      expect(imageDitheringFragmentShader).not.toContain(uniform);
    }
    expect(patched).toContain(
      `${UNIFORM_ANCHOR}\nuniform float u_contrast;\nuniform float u_brightness;\nuniform bool u_mirrored;`,
    );
    expect(patched).toContain(`${UV_ANCHOR}\n  if (u_mirrored) imageUV.x = 1. - imageUV.x;`);
    expect(patched).toContain(`${LUM_ANCHOR}\n  lum = clamp((lum - .5) * u_contrast + .5 + u_brightness, 0., 1.);`);
    expect(ditherFragmentShader).toBe(patched);
  });

  it.each([UNIFORM_ANCHOR, UV_ANCHOR, LUM_ANCHOR])('throws when an anchor is missing: %s', (anchor) => {
    const broken = imageDitheringFragmentShader.replace(anchor, '');
    expect(() => patchShader(broken)).toThrow(`shader anchor not found once: ${anchor}`);
  });

  it('throws when an anchor appears twice', () => {
    expect(() => patchShader(`${imageDitheringFragmentShader}\n${UV_ANCHOR}`)).toThrow(UV_ANCHOR);
  });
});
