// The <dither-booth> app: an Effect UI component, with controls from Effect UI's headless kit.
// State lives in a typed Model. The camera, the renderer and saving run in one mount on the
// canvas, inside a Scope that closes when the element leaves the page, so the camera always stops.
import { Effect, Queue, Schema, Stream } from 'effect';
import { Command, Component, Mount, UiSchema } from 'effect/ui';
import { Html, HtmlCommand, HtmlSubscription } from 'effect/ui/html';
import { Field, FileDrop, FileDropRejectReason, makeRadioGroup, Slider, Switch } from 'effect/ui/kit';
import { createRenderer, type Renderer, type RenderSettings } from '../lib/renderer';
import { clamp, DEFAULTS, LIMITS, PATTERNS, Pattern } from '../lib/settings';

/** The photo types the booth takes. Each one decodes in every current browser and has a size. */
export const ACCEPT: ReadonlyArray<string> = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

// --- Model and messages ---

const Source = Schema.Literals(['none', 'camera', 'photo']);
const CameraProblem = Schema.Literals(['denied', 'missing', 'unavailable', 'ended']);
type CameraProblem = typeof CameraProblem.Type;

export const BoothModel = Schema.Struct({
  source: Source,
  cameraLive: Schema.Boolean,
  photo: Schema.NullOr(Schema.Struct({ url: Schema.String, name: Schema.String })),
  /** The chosen photo is decoded and on the canvas. */
  photoShown: Schema.Boolean,
  /** This browser cannot draw: no WebGL2, or the graphics context was lost. */
  rendererFailed: Schema.Boolean,
  pxSize: Schema.Number,
  pattern: Pattern,
  contrast: Schema.Number,
  brightness: Schema.Number,
  inverted: Schema.Boolean,
  mirrored: Schema.Boolean,
  /** Counts presses of Save. The canvas mount saves a PNG each time it goes up. */
  shots: Schema.Number,
  fps: Schema.Number,
  notice: Schema.NullOr(Schema.String),
});
export type BoothModel = typeof BoothModel.Type;

export const BoothMessage = UiSchema.TaggedEnum({
  ClickedStartCamera: {},
  ClickedStopCamera: {},
  ChoseFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  RejectedFiles: { reason: FileDropRejectReason },
  OpenedPhoto: { url: Schema.String, name: Schema.String },
  ChangedPixelSize: { value: Schema.Number },
  ChangedContrast: { value: Schema.Number },
  ChangedBrightness: { value: Schema.Number },
  ChangedPattern: { value: Pattern },
  ToggledInvert: { value: Schema.Boolean },
  ToggledMirror: { value: Schema.Boolean },
  ClickedReset: {},
  ClickedSave: {},
  ChangedVisibility: { visible: Schema.Boolean },
  // Reported by the canvas mount
  CameraLive: {},
  CameraFailed: { problem: CameraProblem },
  PhotoShown: { url: Schema.String },
  PhotoFailed: { url: Schema.String },
  RendererFailed: {},
  ReportedFps: { fps: Schema.Number },
  Saved: { name: Schema.String },
  SaveFailed: {},
});
type BoothMessage = typeof BoothMessage.Type;

/** Whether a picture is on the canvas, so Save has something to save. */
export const isShowing = (model: BoothModel) =>
  (model.source === 'camera' && model.cameraLive) || (model.source === 'photo' && model.photoShown);

// --- Commands ---

/** Gives the chosen photo a local object URL, and frees the previous one. The photo never leaves the device. */
export const OpenPhoto = Command.make(
  'dither-booth/OpenPhoto',
  { args: { file: Schema.instanceOf(File), previous: Schema.NullOr(Schema.String) } },
  ({ file, previous }) =>
    Effect.sync(() => {
      if (previous) URL.revokeObjectURL(previous);
      return BoothMessage.OpenedPhoto({ url: URL.createObjectURL(file), name: file.name });
    }),
);

// Buttons that keep keyboard focus when the empty state they replace goes away.
export const CameraButton = Html.ref('DitherBooth.cameraButton', 'button');
export const PhotoButton = Html.ref('DitherBooth.photoButton', 'button');
const keepFocusOn = (ref: typeof CameraButton) => HtmlCommand.focus(ref, () => Component.noop);

// --- The canvas mount: renderer, camera, photo and saving ---

const MountArgs = {
  source: Source,
  photoUrl: Schema.NullOr(Schema.String),
  pxSize: Schema.Number,
  pattern: Pattern,
  contrast: Schema.Number,
  brightness: Schema.Number,
  inverted: Schema.Boolean,
  mirrored: Schema.Boolean,
  shots: Schema.Number,
};
type MountArgs = { readonly [K in keyof typeof MountArgs]: (typeof MountArgs)[K]['Type'] };
type Emit = (message: BoothMessage) => void;

const ENDED = 'ended' as const;

const cameraProblem = (error: unknown): CameraProblem => {
  if (error === ENDED) return 'ended';
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  return 'unavailable';
};

const stopTracks = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop();
};

// Asking for the camera can wait on a permission prompt. Switching to a photo interrupts the wait,
// and a camera that the browser hands over afterwards is stopped at once.
const requestCamera = Effect.callback<MediaStream, unknown>((resume) => {
  let interrupted = false;
  try {
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      .then(
        (stream) => (interrupted ? stopTracks(stream) : resume(Effect.succeed(stream))),
        (error: unknown) => resume(Effect.fail(error)),
      );
  } catch (error) {
    // No navigator.mediaDevices: an insecure page or an old browser.
    resume(Effect.fail(error));
  }
  return Effect.sync(() => {
    interrupted = true;
  });
});

// Fails when the camera stops by itself: unplugged, permission revoked, or taken by the system.
// Stopping a track from code does not fire `ended`, so this never fires on a normal switch.
const cameraEnded = (stream: MediaStream) =>
  Effect.callback<never, typeof ENDED>((resume) => {
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState === 'ended') return resume(Effect.fail(ENDED));
    const onEnded = () => resume(Effect.fail(ENDED));
    track.addEventListener('ended', onEnded);
    return Effect.sync(() => track.removeEventListener('ended', onEnded));
  });

const runCamera = (renderer: Renderer, emit: Emit) =>
  Effect.gen(function* () {
    const stream = yield* Effect.acquireRelease(requestCamera, (stream) => Effect.sync(() => stopTracks(stream)), {
      interruptible: true,
    });
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    yield* Effect.tryPromise({ try: () => video.play(), catch: (error) => error });
    yield* Effect.acquireRelease(
      Effect.sync(() => renderer.setSource(video)),
      () => Effect.sync(() => renderer.setSource(null)),
    );
    emit(BoothMessage.CameraLive());
    return yield* cameraEnded(stream);
  }).pipe(
    Effect.scoped,
    Effect.catch((error) => Effect.sync(() => emit(BoothMessage.CameraFailed({ problem: cameraProblem(error) })))),
  );

/** The longest side a photo keeps. Larger photos are scaled down once, when they open. */
const MAX_PHOTO_SIDE = 4096;

const runPhoto = (renderer: Renderer, url: string, emit: Emit) =>
  Effect.gen(function* () {
    const image = new Image();
    image.src = url;
    yield* Effect.tryPromise({ try: () => image.decode(), catch: (error) => error });
    const { naturalWidth: width, naturalHeight: height } = image;
    if (width === 0 || height === 0) return yield* Effect.fail('The photo has no size');
    const scale = Math.min(1, Math.min(renderer.maxTextureSize, MAX_PHOTO_SIDE) / Math.max(width, height));
    const bitmap = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () =>
          scale < 1
            ? createImageBitmap(image, {
                resizeWidth: Math.max(1, Math.round(width * scale)),
                resizeHeight: Math.max(1, Math.round(height * scale)),
                resizeQuality: 'high',
              })
            : createImageBitmap(image),
        catch: (error) => error,
      }),
      (bitmap) => Effect.sync(() => bitmap.close()),
    );
    yield* Effect.acquireRelease(
      Effect.sync(() => renderer.setSource(bitmap)),
      () => Effect.sync(() => renderer.setSource(null)),
    );
    emit(BoothMessage.PhotoShown({ url }));
    return yield* Effect.never;
  }).pipe(
    Effect.scoped,
    Effect.catch(() => Effect.sync(() => emit(BoothMessage.PhotoFailed({ url })))),
    // Free the photo once it stops showing: replaced, failed, or the element left the page.
    // A photo never shows again under the same URL, because choosing one makes a new URL.
    Effect.ensuring(Effect.sync(() => URL.revokeObjectURL(url))),
  );

const fileName = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `dither-booth-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
};

const download = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

const save = (renderer: Renderer, emit: Emit) =>
  Effect.tryPromise({ try: () => renderer.toPng(), catch: (error) => error }).pipe(
    Effect.andThen((blob) =>
      Effect.sync(() => {
        const name = fileName();
        download(blob, name);
        emit(BoothMessage.Saved({ name }));
      }),
    ),
    Effect.catch(() => Effect.sync(() => emit(BoothMessage.SaveFailed()))),
  );

const sourceKey = (args: MountArgs) =>
  args.source === 'camera' ? 'camera' : args.source === 'photo' && args.photoUrl ? `photo:${args.photoUrl}` : 'none';

const settingsOf = (args: MountArgs): RenderSettings => ({
  pxSize: args.pxSize,
  pattern: args.pattern,
  contrast: args.contrast,
  brightness: args.brightness,
  inverted: args.inverted,
  mirrored: args.mirrored,
});

export const RunBooth = Mount.makeStream(
  'dither-booth/RunBooth',
  { args: MountArgs },
  (canvas: HTMLCanvasElement, _args, changes) =>
    Stream.callback<BoothMessage>(
      Effect.fnUntraced(
        function* (queue) {
          const emit: Emit = (message) => {
            Queue.offerUnsafe(queue, message);
          };
          const renderer = yield* Effect.acquireRelease(
            Effect.try({
              try: () =>
                createRenderer(canvas, {
                  onFps: (fps) => emit(BoothMessage.ReportedFps({ fps })),
                  onLost: () => emit(BoothMessage.RendererFailed()),
                }),
              catch: (error) => error,
            }),
            (renderer) => Effect.sync(() => renderer.dispose()),
          );
          // Settings flow into the running renderer. The camera is not restarted.
          yield* Stream.runForEach(changes, (args) => Effect.sync(() => renderer.update(settingsOf(args)))).pipe(
            Effect.forkScoped,
          );
          // Switching source interrupts the previous one, which stops the camera.
          yield* changes.pipe(
            Stream.map(sourceKey),
            Stream.changes,
            Stream.switchMap((key) =>
              Stream.fromEffect(
                key === 'camera'
                  ? runCamera(renderer, emit)
                  : key.startsWith('photo:')
                    ? runPhoto(renderer, key.slice('photo:'.length), emit)
                    : Effect.void,
              ),
            ),
            Stream.runDrain,
            Effect.forkScoped,
          );
          // Each new shot saves a PNG. The first value is the current count, so skip it.
          // Presses faster than a save can finish may join into one save.
          yield* changes.pipe(
            Stream.map((args) => args.shots),
            Stream.changes,
            Stream.drop(1),
            Stream.runForEach(() => save(renderer, emit)),
            Effect.forkScoped,
          );
        },
        // Only the renderer can fail here: no WebGL2, or the shader did not compile.
        (effect, queue) =>
          effect.pipe(Effect.catch(() => Effect.sync(() => Queue.offerUnsafe(queue, BoothMessage.RendererFailed())))),
      ),
    ),
);

// --- The component ---

const CAMERA_NOTICE: Record<CameraProblem, string> = {
  denied: 'Camera access is blocked. Allow it in your browser settings, or choose a photo.',
  missing: 'No camera found. Choose a photo instead.',
  unavailable: 'The camera could not start. It may be in use by another app. Choose a photo instead.',
  ended: 'The camera stopped. Start it again, or choose a photo.',
};
const CAMERA_PAUSED = 'The camera turned off while the page was hidden. Start it again to continue.';
const NOT_A_PHOTO = 'That file is not a photo. Choose a JPEG, PNG, WebP or GIF.';
const RENDERER_NOTICE = 'This browser cannot draw the picture: WebGL2 is turned off or missing.';

const resetSettings = {
  pxSize: DEFAULTS.pxSize,
  pattern: DEFAULTS.pattern,
  contrast: DEFAULTS.contrast,
  brightness: DEFAULTS.brightness,
  inverted: DEFAULTS.inverted,
};

const formatSigned = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)}`;
// What screen readers hear for each value: words, not symbols such as × or −, which some skip.
const spokenSigned = (value: number) =>
  `${value > 0 ? 'plus ' : value < 0 ? 'minus ' : ''}${Math.abs(value).toFixed(2)}`;

/** The pattern picker: the kit's radio group, typed to the four patterns. */
export const PatternRadioGroup = makeRadioGroup({ value: Pattern });

export const Booth = Html.component({
  name: 'DitherBooth',
  model: BoothModel,
  message: BoothMessage,
}).make({
  init: (): BoothModel => ({
    source: 'none',
    cameraLive: false,
    photo: null,
    photoShown: false,
    rendererFailed: false,
    ...resetSettings,
    mirrored: true,
    shots: 0,
    fps: 0,
    notice: null,
  }),
  update: {
    ClickedStartCamera: ($) =>
      $.model.rendererFailed
        ? $.model
        : $.evolve({ source: 'camera', cameraLive: false, mirrored: true, fps: 0, notice: null }).run(
            keepFocusOn(CameraButton),
          ),
    ClickedStopCamera: ($) =>
      $.evolve({ source: 'none', cameraLive: false, notice: null }).run(keepFocusOn(CameraButton)),
    ChoseFiles: ($, { files: [file] }) =>
      file === undefined || $.model.rendererFailed
        ? $.model
        : $.run(OpenPhoto.make({ file, previous: $.model.photo?.url ?? null })),
    RejectedFiles: ($, { reason }) =>
      $.evolve({ notice: reason === 'too-many-files' ? 'Drop one photo at a time.' : NOT_A_PHOTO }),
    OpenedPhoto: ($, { url, name }) => {
      const opened = $.evolve({
        source: 'photo',
        cameraLive: false,
        photo: { url, name },
        photoShown: false,
        mirrored: false,
        notice: null,
      });
      // The empty state's "Choose photo" button goes away, so keep focus in the booth. A photo dropped
      // while a picture already shows leaves focus where it is.
      return $.model.source === 'none' ? opened.run(keepFocusOn(PhotoButton)) : opened;
    },
    ChangedPixelSize: ($, { value }) => $.evolve({ pxSize: clamp(Math.round(value), LIMITS.pxSize), notice: null }),
    ChangedContrast: ($, { value }) => $.evolve({ contrast: clamp(value, LIMITS.contrast), notice: null }),
    ChangedBrightness: ($, { value }) => $.evolve({ brightness: clamp(value, LIMITS.brightness), notice: null }),
    ChangedPattern: ($, { value }) => $.evolve({ pattern: value, notice: null }),
    ToggledInvert: ($, { value }) => $.evolve({ inverted: value, notice: null }),
    ToggledMirror: ($, { value }) => $.evolve({ mirrored: value, notice: null }),
    ClickedReset: ($) => $.evolve({ ...resetSettings, notice: null }),
    ClickedSave: ($) => (isShowing($.model) ? $.evolve({ shots: $.model.shots + 1 }) : $.model),
    // The camera turns off while the page is hidden, for privacy and battery. Starting it again is one press.
    ChangedVisibility: ($, { visible }) =>
      !visible && $.model.source === 'camera'
        ? $.evolve({ source: 'none', cameraLive: false, notice: CAMERA_PAUSED })
        : $.model,
    CameraLive: ($) => ($.model.source === 'camera' ? $.evolve({ cameraLive: true }) : $.model),
    CameraFailed: ($, { problem }) =>
      $.model.source === 'camera'
        ? $.evolve({ source: 'none', cameraLive: false, notice: CAMERA_NOTICE[problem] })
        : $.model,
    PhotoShown: ($, { url }) => ($.model.photo?.url === url ? $.evolve({ photoShown: true }) : $.model),
    PhotoFailed: ($, { url }) =>
      $.model.source === 'photo' && $.model.photo?.url === url
        ? $.evolve({ source: 'none', photo: null, photoShown: false, notice: 'That photo could not be opened.' })
        : $.model,
    RendererFailed: ($) => $.evolve({ rendererFailed: true, source: 'none', cameraLive: false, photoShown: false }),
    ReportedFps: ($, { fps }) => $.evolve({ fps }),
    Saved: ($, { name }) => $.evolve({ notice: `Downloading ${name}` }),
    SaveFailed: ($) => $.evolve({ notice: 'The picture could not be saved.' }),
  },
  view: (h, model) => {
    const showing = isShowing(model);
    const blocked = model.rendererFailed;

    const slider = (
      key: string,
      label: string,
      value: number,
      limits: { readonly min: number; readonly max: number; readonly step: number },
      shown: string,
      spoken: string,
      toMessage: (value: number) => BoothMessage,
    ) =>
      Field(h, {
        key,
        props: { disabled: blocked },
        view: (field) =>
          field.root(h.div.class('db-field')).children(
            field.label(h.label.class('db-label')).children(label),
            Slider(h, {
              key,
              props: { value, min: limits.min, max: limits.max, step: limits.step, disabled: blocked },
              onEmit: {
                Moved: ({ value }) => toMessage(value as number),
                Committed: () => undefined,
              },
              view: (slider) =>
                slider.root(h.div.class('db-slider')).children(
                  slider.control(h.div.class('db-slider-control')).children(
                    slider.track(h.div.class('db-slider-track')).children(
                      slider.indicator(h.div.class('db-slider-indicator')),
                      slider.thumb({
                        element: h.div.class('db-slider-thumb'),
                        // Screen readers hear the value in words, such as "3 pixels".
                        input: field.control(h.input).attr('aria-valuetext', spoken),
                      }),
                    ),
                  ),
                ),
            }),
            // Visual only: the range input already gives screen readers its value.
            h.span.class('db-value').attr('aria-hidden', 'true').children(shown),
          ),
      });

    const toggle = (label: string, checked: boolean, toMessage: (value: boolean) => BoothMessage) =>
      Switch(h, {
        props: { checked, disabled: blocked },
        onToggle: ({ checked }) => toMessage(checked),
        view: (parts) =>
          h.label
            .class('db-toggle')
            .children(
              parts.root(h.button.class('db-switch')).children(parts.thumb(h.span.class('db-switch-thumb'))),
              label,
            ),
      });

    const status = blocked
      ? RENDERER_NOTICE
      : (model.notice ??
        (model.source === 'camera'
          ? model.cameraLive
            ? 'Camera on'
            : 'Starting camera…'
          : model.source === 'photo' && model.photo
            ? model.photoShown
              ? model.photo.name
              : `Opening ${model.photo.name}…`
            : 'Nothing leaves your device.'));

    // The whole booth takes a dropped photo. The two "choose" buttons open the file picker.
    return FileDrop(h, {
      key: 'photo',
      props: { accept: ACCEPT, disabled: blocked },
      onEmit: {
        Picked: ({ files }) => BoothMessage.ChoseFiles({ files }),
        Rejected: ({ reason }) => BoothMessage.RejectedFiles({ reason }),
      },
      view: (drop) =>
        drop.root(h.div.class('db')).children(
          h.div
            .class('db-stage')
            .attr('data-source', model.source)
            .children(
              h.canvas
                .class('db-canvas')
                .attr('role', 'img')
                .attr('aria-label', showing ? 'Your picture in two tones' : 'Empty picture')
                .onMount(
                  RunBooth({
                    source: model.source,
                    photoUrl: model.photo?.url ?? null,
                    pxSize: model.pxSize,
                    pattern: model.pattern,
                    contrast: model.contrast,
                    brightness: model.brightness,
                    inverted: model.inverted,
                    mirrored: model.mirrored,
                    shots: model.shots,
                  }),
                ),
              showing
                ? null
                : h.div.class('db-empty').children(
                    h.p
                      .class('db-empty-title')
                      .children(
                        model.source === 'camera'
                          ? 'Starting camera…'
                          : model.source === 'photo'
                            ? 'Opening photo…'
                            : 'Your picture, in two tones.',
                      ),
                    model.source === 'none'
                      ? h.div.class('db-actions').children(
                          h.button
                            .class('db-button')
                            .attr('type', 'button')
                            .disabled(blocked)
                            .on('click', () => BoothMessage.ClickedStartCamera())
                            .children('Start camera'),
                          drop.trigger(h.button.class('db-button')).children('Choose photo'),
                        )
                      : null,
                    blocked
                      ? null
                      : h.p.class('db-hint').children('Or drop a photo here. Everything runs on your device.'),
                  ),
            ),
          h.div.class('db-bar').children(
            model.source === 'camera'
              ? h.button
                  .ref(CameraButton)
                  .class('db-button')
                  .attr('type', 'button')
                  .on('click', () => BoothMessage.ClickedStopCamera())
                  .children('Stop camera')
              : h.button
                  .ref(CameraButton)
                  .class('db-button')
                  .attr('type', 'button')
                  .disabled(blocked)
                  .on('click', () => BoothMessage.ClickedStartCamera())
                  .children('Camera'),
            drop.trigger(h.button.ref(PhotoButton).class('db-button')).children('Photo'),
            h.button
              .class('db-button db-save')
              .attr('type', 'button')
              .disabled(!showing)
              .on('click', () => BoothMessage.ClickedSave())
              .children('Save PNG'),
          ),
          h.div.class('db-controls').children(
            // The visible "Pattern" label names the group, through the field's legend.
            Field(h, {
              key: 'pattern-field',
              props: { disabled: blocked },
              view: (field) =>
                field.root(h.div.class('db-field')).children(
                  field.legend(h.span.class('db-label')).children('Pattern'),
                  PatternRadioGroup(h, {
                    key: 'pattern',
                    props: { value: model.pattern, items: PATTERNS.map(({ value }) => ({ value })), disabled: blocked },
                    onEmit: { Picked: ({ value }) => BoothMessage.ChangedPattern({ value }) },
                    view: (group) =>
                      group
                        .root(field.group(h.div.class('db-segmented')))
                        .children(
                          PATTERNS.map(({ value, label }) =>
                            group.radio({ element: field.member(h.button.class('db-segment')), value }).children(label),
                          ),
                        ),
                  }),
                ),
            }),
            slider(
              'pixel-size',
              'Pixel size',
              model.pxSize,
              LIMITS.pxSize,
              `${model.pxSize} px`,
              `${model.pxSize} pixel${model.pxSize === 1 ? '' : 's'}`,
              (value) => BoothMessage.ChangedPixelSize({ value }),
            ),
            slider(
              'contrast',
              'Contrast',
              model.contrast,
              LIMITS.contrast,
              `${model.contrast.toFixed(1)}×`,
              `${model.contrast.toFixed(1)} times`,
              (value) => BoothMessage.ChangedContrast({ value }),
            ),
            slider(
              'brightness',
              'Brightness',
              model.brightness,
              LIMITS.brightness,
              formatSigned(model.brightness),
              spokenSigned(model.brightness),
              (value) => BoothMessage.ChangedBrightness({ value }),
            ),
            h.div.class('db-toggles').children(
              toggle('Invert', model.inverted, (value) => BoothMessage.ToggledInvert({ value })),
              toggle('Mirror', model.mirrored, (value) => BoothMessage.ToggledMirror({ value })),
              h.button
                .class('db-button db-reset')
                .attr('type', 'button')
                .disabled(blocked)
                .on('click', () => BoothMessage.ClickedReset())
                .children('Reset'),
            ),
          ),
          h.div.class('db-footer').children(
            h.p.class('db-status').attr('role', 'status').children(status),
            // The frame rate changes every second, so it stays out of the live region.
            model.source === 'camera' && model.cameraLive && model.fps > 0
              ? h.span.class('db-fps').attr('aria-hidden', 'true').children(`${model.fps} fps`)
              : null,
          ),
        ),
    });
  },
  subscriptions: () => [HtmlSubscription.onVisibility((visible) => BoothMessage.ChangedVisibility({ visible }))],
});
