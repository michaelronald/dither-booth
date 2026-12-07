// What a user of <dither-booth> sees, driven with an HtmlScene through the real view.
// Nothing runs: the RunBooth mount is recorded with its args, and a test sends what it would report.
import { describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlCommand } from 'effect/ui/html';
import { FileDrop, FileDropEvents, Slider, SliderEvents } from 'effect/ui/kit';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { Booth, BoothMessage, OpenPhoto, PatternRadioGroup, RunBooth } from '../../src/components/booth';
import { DEFAULTS } from '../../src/lib/settings';

// The status line: the booth's only live region.
const status = Locator.and(HtmlLocator.role('status'), Locator.className('db-status'));
const canvas = HtmlLocator.role('img');
const save = HtmlLocator.role('button', { name: 'Save PNG' });
// Controls, found the way a screen reader finds them.
const slider = (name: string) => HtmlLocator.role('slider', { name });
const toggle = (name: string) => HtmlLocator.role('switch', { name });
const pattern = (name: string) => HtmlLocator.role('radio', { name });
// The kit's file drop, sliders and pattern picker are headless children: a scene sends what they emit.
const pick = (file: File) => FileDropEvents.Picked({ files: [file] });
const moved = (value: number) => SliderEvents.Moved({ value });

const initialArgs = {
  source: 'none',
  photoUrl: null,
  pxSize: DEFAULTS.pxSize,
  pattern: DEFAULTS.pattern,
  contrast: DEFAULTS.contrast,
  brightness: DEFAULTS.brightness,
  inverted: DEFAULTS.inverted,
  mirrored: true,
  shots: 0,
} as const;

const photoFile = new File(['jpeg bytes'], 'test-card.jpg', { type: 'image/jpeg' });
const textFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
const photo = { url: 'blob:photo-1', name: 'test-card.jpg' };
// The booth moves focus to the bar after the empty state goes; tests settle that Command.
const focused = { found: true } as const;

// Every scene starts the RunBooth mount on the canvas.
const start = Effect.gen(function* () {
  const s = yield* HtmlScene.make(Booth, {});
  return s.expectMount(canvas, RunBooth(initialArgs));
});

describe('Booth view', () => {
  it.effect('shows an empty picture, a disabled Save and the privacy line at first', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.expect(status)
        .toHaveText('Nothing leaves your device.')
        .expect(canvas)
        .toHaveAccessibleName('Empty picture')
        .expect(save)
        .toBeDisabled()
        .expect(Locator.text('3 px'))
        .toExist()
        .expect(toggle('Mirror'))
        .toBeChecked()
        .expect(toggle('Invert'))
        .toBeChecked(false)
        .expect(pattern('8×8'))
        .toBeChecked()
        .expect(slider('Pixel size'))
        .toHaveAttribute('aria-valuetext', '3 pixels');
    }),
  );

  it.effect('starts the camera, then shows the live frame rate', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.click(HtmlLocator.role('button', { name: 'Start camera' }))
        .resolve(HtmlCommand.Focus, focused)
        .expect(status)
        .toHaveText('Starting camera…')
        .expectMount(canvas, RunBooth({ ...initialArgs, source: 'camera' }))
        .expect(HtmlLocator.role('button', { name: 'Stop camera' }))
        .toExist()
        .mounted(RunBooth, BoothMessage.CameraLive())
        .mounted(RunBooth, BoothMessage.ReportedFps({ fps: 24 }))
        // The live region says only "Camera on"; the changing frame rate sits outside it.
        .expect(status)
        .toHaveText('Camera on')
        .expect(Locator.text('24 fps'))
        .toExist()
        .expect(canvas)
        .toHaveAccessibleName('Your picture in two tones')
        .expect(save)
        .toBeDisabled(false);
    }),
  );

  for (const [problem, notice] of [
    ['denied', 'Camera access is blocked. Allow it in your browser settings, or choose a photo.'],
    ['missing', 'No camera found. Choose a photo instead.'],
    ['unavailable', 'The camera could not start. It may be in use by another app. Choose a photo instead.'],
  ] as const) {
    it.effect(`shows why the camera failed (${problem}) and offers it again`, () =>
      Effect.gen(function* () {
        const s = yield* start;
        s.click(HtmlLocator.role('button', { name: 'Start camera' }))
          .resolve(HtmlCommand.Focus, focused)
          .mounted(RunBooth, BoothMessage.CameraFailed({ problem }))
          .expect(status)
          .toHaveText(notice)
          .expectMount(canvas, RunBooth(initialArgs))
          .expect(HtmlLocator.role('button', { name: 'Start camera' }))
          .toExist();
      }),
    );
  }

  it.effect('stopping the camera passes source none to the mount', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.click(HtmlLocator.role('button', { name: 'Start camera' }))
        .resolve(HtmlCommand.Focus, focused)
        .mounted(RunBooth, BoothMessage.CameraLive())
        .click(HtmlLocator.role('button', { name: 'Stop camera' }))
        .resolve(HtmlCommand.Focus, focused)
        .expectMount(canvas, RunBooth(initialArgs))
        .expect(status)
        .toHaveText('Nothing leaves your device.');
    }),
  );

  it.effect('choosing a photo opens it and shows its name, with the mirror off', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.childEmit(FileDrop, 'photo', pick(photoFile))
        .expectExact(OpenPhoto.make({ file: photoFile, previous: null }))
        .resolve(OpenPhoto, BoothMessage.OpenedPhoto(photo))
        .resolve(HtmlCommand.Focus, focused)
        .expect(status)
        .toHaveText('Opening test-card.jpg…')
        .expect(save)
        .toBeDisabled()
        .mounted(RunBooth, BoothMessage.PhotoShown({ url: photo.url }))
        .expect(status)
        .toHaveText('test-card.jpg')
        .expectMount(canvas, RunBooth({ ...initialArgs, source: 'photo', photoUrl: photo.url, mirrored: false }))
        .expect(toggle('Mirror'))
        .toBeChecked(false)
        .expect(save)
        .toBeDisabled(false);
    }),
  );

  it.effect('a file that is not a photo is refused with a notice', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.childEmit(FileDrop, 'photo', FileDropEvents.Rejected({ files: [textFile], reason: 'invalid-type' }))
        .expect(status)
        .toHaveText('That file is not a photo. Choose a JPEG, PNG, WebP or GIF.');
    }),
  );

  it.effect('a photo that fails to decode shows its notice', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.childEmit(FileDrop, 'photo', pick(photoFile))
        .resolve(OpenPhoto, BoothMessage.OpenedPhoto(photo))
        .resolve(HtmlCommand.Focus, focused)
        .mounted(RunBooth, BoothMessage.PhotoFailed({ url: photo.url }))
        .expect(status)
        .toHaveText('That photo could not be opened.')
        .expectMount(canvas, RunBooth({ ...initialArgs, mirrored: false }));
    }),
  );

  it.effect('settings flow into the mount args and the shown values', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.childEmit(Slider, 'pixel-size', moved(7.4))
        .expect(slider('Pixel size'))
        .toHaveAttribute('aria-valuetext', '7 pixels')
        .childEmit(Slider, 'contrast', moved(9))
        .expect(Locator.text('2.5×'))
        .toExist()
        .childEmit(Slider, 'brightness', moved(-0.25))
        .expect(Locator.text('−0.25'))
        .toExist()
        .childEmit(PatternRadioGroup, 'pattern', { _tag: 'Picked', value: 'noise' })
        .expect(pattern('Noise'))
        .toBeChecked()
        .click(toggle('Invert'))
        .expect(toggle('Invert'))
        .toBeChecked()
        .expectMount(
          canvas,
          RunBooth({ ...initialArgs, pxSize: 7, contrast: 2.5, brightness: -0.25, pattern: 'noise', inverted: true }),
        )
        .click(HtmlLocator.role('button', { name: 'Reset' }))
        .expectMount(canvas, RunBooth(initialArgs));
    }),
  );

  it.effect('Save passes the next shot to the mount, which reports the file name', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.click(HtmlLocator.role('button', { name: 'Start camera' }))
        .resolve(HtmlCommand.Focus, focused)
        .mounted(RunBooth, BoothMessage.CameraLive())
        .click(save)
        .expectMount(canvas, RunBooth({ ...initialArgs, source: 'camera', shots: 1 }))
        .mounted(RunBooth, BoothMessage.Saved({ name: 'dither-booth-20261206-120000.png' }))
        .expect(status)
        .toHaveText('Downloading dither-booth-20261206-120000.png');
    }),
  );

  it.effect('reports a browser without WebGL2', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.mounted(RunBooth, BoothMessage.RendererFailed())
        .expect(status)
        .toHaveText('This browser cannot draw the picture: WebGL2 is turned off or missing.')
        // Nothing can be drawn, so every control is off and the drop hint is gone.
        .expect(HtmlLocator.role('button', { name: 'Start camera' }))
        .toBeDisabled()
        .expect(HtmlLocator.role('button', { name: 'Choose photo' }))
        .toBeDisabled()
        .expect(HtmlLocator.role('button', { name: 'Photo' }))
        .toBeDisabled()
        .expect(HtmlLocator.role('button', { name: 'Reset' }))
        .toBeDisabled()
        .expect(slider('Contrast'))
        .toBeDisabled()
        .expect(toggle('Invert'))
        .toBeDisabled()
        .expect(pattern('Noise'))
        .toBeDisabled()
        .expect(Locator.text('Or drop a photo here. Everything runs on your device.'))
        .toBeAbsent();
    }),
  );
});
