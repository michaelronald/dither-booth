// Update logic of <dither-booth>, driven with a Story: messages in, Model and Commands out.
// Nothing runs: no camera, no renderer, no object URLs.
import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlCommand } from 'effect/ui/html';
import { Story } from 'effect/ui/testing';
import { Booth, BoothMessage, type BoothModel, OpenPhoto } from '../../src/components/booth';
import { DEFAULTS, LIMITS } from '../../src/lib/settings';

const photoFile = new File(['jpeg bytes'], 'test-card.jpg', { type: 'image/jpeg' });
const photo = { url: 'blob:photo-1', name: 'test-card.jpg' };
// The booth moves focus to the bar after the empty state goes; tests settle that Command.
const focused = { found: true } as const;

const onCamera = (model: BoothModel): BoothModel => ({ ...model, source: 'camera', cameraLive: true, mirrored: true });
const onPhoto = (model: BoothModel): BoothModel => ({
  ...model,
  source: 'photo',
  photo,
  photoShown: true,
  mirrored: false,
});

describe('Booth update', () => {
  it.effect('starts with no source, default settings and the mirror on', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Booth, {});
      assert.deepStrictEqual(s.model, {
        source: 'none',
        cameraLive: false,
        photo: null,
        photoShown: false,
        rendererFailed: false,
        pxSize: DEFAULTS.pxSize,
        pattern: DEFAULTS.pattern,
        contrast: DEFAULTS.contrast,
        brightness: DEFAULTS.brightness,
        inverted: DEFAULTS.inverted,
        mirrored: true,
        shots: 0,
        fps: 0,
        notice: null,
      });
    }),
  );

  describe('camera', () => {
    it.effect('starting the camera sets the source to camera and turns the mirror on', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given((model) => ({ ...model, mirrored: false, notice: 'old notice' }))
          .send(BoothMessage.ClickedStartCamera())
          .resolve(HtmlCommand.Focus, focused);
        assert.strictEqual(s.model.source, 'camera');
        assert.isTrue(s.model.mirrored);
        assert.isFalse(s.model.cameraLive);
        assert.isNull(s.model.notice);
        s.expectNone();
      }),
    );

    it.effect('CameraLive marks the camera live only while the source is camera', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.CameraLive());
        assert.isFalse(s.model.cameraLive);
        s.send(BoothMessage.ClickedStartCamera()).resolve(HtmlCommand.Focus, focused).send(BoothMessage.CameraLive());
        assert.isTrue(s.model.cameraLive);
      }),
    );

    it.effect('ReportedFps stores the frame rate', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onCamera).send(BoothMessage.ReportedFps({ fps: 30 }));
        assert.strictEqual(s.model.fps, 30);
      }),
    );

    for (const [problem, notice] of [
      ['denied', 'Camera access is blocked. Allow it in your browser settings, or choose a photo.'],
      ['missing', 'No camera found. Choose a photo instead.'],
      ['unavailable', 'The camera could not start. It may be in use by another app. Choose a photo instead.'],
    ] as const) {
      it.effect(`CameraFailed (${problem}) shows its notice and returns to source none`, () =>
        Effect.gen(function* () {
          const s = yield* Story.make(Booth, {});
          s.send(BoothMessage.ClickedStartCamera())
            .resolve(HtmlCommand.Focus, focused)
            .send(BoothMessage.CameraFailed({ problem }));
          assert.strictEqual(s.model.source, 'none');
          assert.isFalse(s.model.cameraLive);
          assert.strictEqual(s.model.notice, notice);
        }),
      );
    }

    it.effect('a late CameraFailed after switching to a photo is ignored', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.ClickedStartCamera())
          .resolve(HtmlCommand.Focus, focused)
          .send(BoothMessage.ChoseFiles({ files: [photoFile] }))
          .resolve(OpenPhoto, BoothMessage.OpenedPhoto(photo));
        const before = s.model;
        s.send(BoothMessage.CameraFailed({ problem: 'denied' }));
        assert.deepStrictEqual(s.model, before);
        assert.strictEqual(s.model.source, 'photo');
        assert.isNull(s.model.notice);
      }),
    );

    it.effect('stopping the camera returns to source none', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onCamera).send(BoothMessage.ClickedStopCamera()).resolve(HtmlCommand.Focus, focused);
        assert.strictEqual(s.model.source, 'none');
        assert.isFalse(s.model.cameraLive);
      }),
    );
  });

  describe('photo', () => {
    it.effect('choosing a file issues OpenPhoto with no previous URL the first time', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.ChoseFiles({ files: [photoFile] })).expectExact(
          OpenPhoto.make({ file: photoFile, previous: null }),
        );
        s.resolve(OpenPhoto, BoothMessage.OpenedPhoto(photo)).resolve(HtmlCommand.Focus, focused);
      }),
    );

    it.effect('opening a photo moves focus only when the empty state goes away', () =>
      Effect.gen(function* () {
        // From the empty state: its "Choose photo" button goes away, so focus moves to the bar's Photo button.
        const empty = yield* Story.make(Booth, {});
        empty.send(BoothMessage.OpenedPhoto(photo)).resolve(HtmlCommand.Focus, focused);
        // With a picture showing (here the camera), a dropped photo leaves focus where it is.
        const live = yield* Story.make(Booth, {});
        live.given(onCamera).send(BoothMessage.OpenedPhoto(photo)).expectNone();
      }),
    );

    it.effect('choosing another file passes the previous URL, so OpenPhoto can free it', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        const next = new File(['png bytes'], 'next.png', { type: 'image/png' });
        s.given(onPhoto)
          .send(BoothMessage.ChoseFiles({ files: [next] }))
          .expectExact(OpenPhoto.make({ file: next, previous: photo.url }))
          .resolve(OpenPhoto, BoothMessage.OpenedPhoto({ url: 'blob:photo-2', name: 'next.png' }));
        assert.deepStrictEqual(s.model.photo, { url: 'blob:photo-2', name: 'next.png' });
      }),
    );

    it.effect('choosing no file does nothing', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        const before = s.model;
        s.send(BoothMessage.ChoseFiles({ files: [] })).expectNone();
        assert.deepStrictEqual(s.model, before);
      }),
    );

    it.effect('OpenedPhoto sets the source to photo and turns the mirror off', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onCamera).send(BoothMessage.OpenedPhoto(photo));
        assert.strictEqual(s.model.source, 'photo');
        assert.deepStrictEqual(s.model.photo, photo);
        assert.isFalse(s.model.mirrored);
        assert.isFalse(s.model.cameraLive);
      }),
    );

    it.effect('a refused file says why', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.RejectedFiles({ reason: 'invalid-type' }));
        assert.strictEqual(s.model.notice, 'That file is not a photo. Choose a JPEG, PNG, WebP or GIF.');
        s.send(BoothMessage.RejectedFiles({ reason: 'too-many-files' }));
        assert.strictEqual(s.model.notice, 'Drop one photo at a time.');
      }),
    );

    it.effect('PhotoFailed shows its notice and returns to source none', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onPhoto).send(BoothMessage.PhotoFailed({ url: photo.url }));
        assert.strictEqual(s.model.source, 'none');
        assert.isNull(s.model.photo);
        assert.strictEqual(s.model.notice, 'That photo could not be opened.');
      }),
    );

    it.effect('a late PhotoFailed after switching to the camera is ignored', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onPhoto).send(BoothMessage.ClickedStartCamera()).resolve(HtmlCommand.Focus, focused);
        const before = s.model;
        s.send(BoothMessage.PhotoFailed({ url: photo.url }));
        assert.deepStrictEqual(s.model, before);
        assert.strictEqual(s.model.source, 'camera');
      }),
    );

    it.effect('PhotoShown and PhotoFailed for an older photo are ignored', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.OpenedPhoto(photo)).resolve(HtmlCommand.Focus, focused);
        s.send(BoothMessage.PhotoShown({ url: 'blob:older' }));
        assert.isFalse(s.model.photoShown);
        s.send(BoothMessage.PhotoFailed({ url: 'blob:older' }));
        assert.strictEqual(s.model.source, 'photo');
        assert.deepStrictEqual(s.model.photo, photo);
      }),
    );

    it.effect('a lost renderer stops the camera and blocks new sources', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onCamera).send(BoothMessage.RendererFailed());
        assert.strictEqual(s.model.source, 'none');
        assert.isTrue(s.model.rendererFailed);
        s.send(BoothMessage.ClickedStartCamera()).expectNone();
        assert.strictEqual(s.model.source, 'none');
        s.send(BoothMessage.ChoseFiles({ files: [photoFile] })).expectNone();
      }),
    );

    it.effect('hiding the page turns the camera off, and only the camera', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onCamera).send(BoothMessage.ChangedVisibility({ visible: true }));
        assert.strictEqual(s.model.source, 'camera');
        s.send(BoothMessage.ChangedVisibility({ visible: false }));
        assert.strictEqual(s.model.source, 'none');
        assert.isFalse(s.model.cameraLive);
        assert.strictEqual(
          s.model.notice,
          'The camera turned off while the page was hidden. Start it again to continue.',
        );

        const p = yield* Story.make(Booth, {});
        p.given(onPhoto).send(BoothMessage.ChangedVisibility({ visible: false }));
        assert.strictEqual(p.model.source, 'photo');
        assert.isNull(p.model.notice);
      }),
    );

    it.effect('a camera that stops by itself shows its notice', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onCamera).send(BoothMessage.CameraFailed({ problem: 'ended' }));
        assert.strictEqual(s.model.source, 'none');
        assert.strictEqual(s.model.notice, 'The camera stopped. Start it again, or choose a photo.');
      }),
    );
  });

  describe('settings', () => {
    it.effect('pixel size rounds and clamps to its limits', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.ChangedPixelSize({ value: 4.6 }));
        assert.strictEqual(s.model.pxSize, 5);
        s.send(BoothMessage.ChangedPixelSize({ value: 99 }));
        assert.strictEqual(s.model.pxSize, LIMITS.pxSize.max);
        s.send(BoothMessage.ChangedPixelSize({ value: -3 }));
        assert.strictEqual(s.model.pxSize, LIMITS.pxSize.min);
      }),
    );

    it.effect('contrast clamps to its limits', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.ChangedContrast({ value: 1.7 }));
        assert.strictEqual(s.model.contrast, 1.7);
        s.send(BoothMessage.ChangedContrast({ value: 10 }));
        assert.strictEqual(s.model.contrast, LIMITS.contrast.max);
        s.send(BoothMessage.ChangedContrast({ value: 0 }));
        assert.strictEqual(s.model.contrast, LIMITS.contrast.min);
      }),
    );

    it.effect('brightness clamps to its limits', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.ChangedBrightness({ value: -0.25 }));
        assert.strictEqual(s.model.brightness, -0.25);
        s.send(BoothMessage.ChangedBrightness({ value: 3 }));
        assert.strictEqual(s.model.brightness, LIMITS.brightness.max);
        s.send(BoothMessage.ChangedBrightness({ value: -3 }));
        assert.strictEqual(s.model.brightness, LIMITS.brightness.min);
      }),
    );

    it.effect('picking a pattern sets it', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.ChangedPattern({ value: 'noise' }));
        assert.strictEqual(s.model.pattern, 'noise');
      }),
    );

    it.effect('invert and mirror follow their switches', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.ToggledInvert({ value: true })).send(BoothMessage.ToggledMirror({ value: false }));
        assert.isTrue(s.model.inverted);
        assert.isFalse(s.model.mirrored);
      }),
    );

    it.effect('Reset restores the defaults but keeps the source and the mirror', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onPhoto)
          .send(BoothMessage.ChangedPixelSize({ value: 9 }))
          .send(BoothMessage.ChangedPattern({ value: '2x2' }))
          .send(BoothMessage.ChangedContrast({ value: 2 }))
          .send(BoothMessage.ChangedBrightness({ value: 0.3 }))
          .send(BoothMessage.ToggledInvert({ value: true }))
          .send(BoothMessage.ToggledMirror({ value: true }))
          .send(BoothMessage.RejectedFiles({ reason: 'invalid-type' }))
          .send(BoothMessage.ClickedReset());
        assert.deepStrictEqual(
          {
            pxSize: s.model.pxSize,
            pattern: s.model.pattern,
            contrast: s.model.contrast,
            brightness: s.model.brightness,
            inverted: s.model.inverted,
          },
          { ...DEFAULTS },
        );
        assert.strictEqual(s.model.source, 'photo');
        assert.deepStrictEqual(s.model.photo, photo);
        assert.isTrue(s.model.mirrored);
        assert.isNull(s.model.notice);
      }),
    );
  });

  describe('saving', () => {
    it.effect('Save does nothing while there is no source', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.send(BoothMessage.ClickedSave());
        assert.strictEqual(s.model.shots, 0);
      }),
    );

    it.effect('Save counts a shot with a camera or a photo', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onCamera).send(BoothMessage.ClickedSave()).send(BoothMessage.ClickedSave());
        assert.strictEqual(s.model.shots, 2);
        // A photo counts only once it is drawn, so an early Save cannot make an empty PNG.
        s.send(BoothMessage.OpenedPhoto(photo)).send(BoothMessage.ClickedSave());
        assert.strictEqual(s.model.shots, 2);
        s.send(BoothMessage.PhotoShown({ url: photo.url })).send(BoothMessage.ClickedSave());
        assert.strictEqual(s.model.shots, 3);
      }),
    );

    it.effect('Saved and SaveFailed show their notices', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(Booth, {});
        s.given(onCamera).send(BoothMessage.Saved({ name: 'dither-booth-20261206-120000.png' }));
        assert.strictEqual(s.model.notice, 'Downloading dither-booth-20261206-120000.png');
        s.send(BoothMessage.SaveFailed());
        assert.strictEqual(s.model.notice, 'The picture could not be saved.');
      }),
    );
  });
});
