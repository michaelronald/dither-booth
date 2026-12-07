// <dither-booth> in headless Chromium (Vitest browser mode, Playwright provider),
// with Chrome's fake camera and software WebGL. Each test mounts a fresh element.
import { page, userEvent } from 'vite-plus/test/browser/context';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test';
import '../../src/index';
import '../../src/styles/booth.css';

const realGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
let streams: MediaStream[] = [];
let element: HTMLElement;

/** Every stream the page got from the camera, recorded so a test can count calls and check tracks. */
const recordStreams = (delay = 0) => {
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const stream = await realGetUserMedia(constraints);
    streams.push(stream);
    return stream;
  };
};
const trackStates = () => streams.flatMap((stream) => stream.getTracks().map((track) => track.readyState));

const mount = async () => {
  element = document.createElement('dither-booth');
  document.body.append(element);
  await expect.element(status()).toHaveTextContent('Nothing leaves your device.');
};

beforeEach(async () => {
  streams = [];
  recordStreams();
  await mount();
});

afterEach(() => {
  element.remove();
  for (const stream of streams) for (const track of stream.getTracks()) track.stop();
  navigator.mediaDevices.getUserMedia = realGetUserMedia;
});

const status = () => page.elementLocator(element).getByRole('status');
/** The exact status text, for checks that must not match a longer message. */
const statusText = () => element.querySelector('[role=status]')?.textContent;
const button = (name: string) => page.elementLocator(element).getByRole('button', { name, exact: true });
const save = () => button('Save PNG');
const mirror = () => page.elementLocator(element).getByRole('switch', { name: 'Mirror' });
const invert = () => page.elementLocator(element).getByRole('switch', { name: 'Invert' });
/** Stands in for the browser's file picker: the next picker that opens gets `file`. */
const nextPick = (file: File) => {
  const picker = vi.spyOn(HTMLInputElement.prototype, 'showPicker').mockImplementation(function (
    this: HTMLInputElement,
  ) {
    picker.mockRestore();
    const files = new DataTransfer();
    files.items.add(file);
    this.files = files.files;
    queueMicrotask(() => this.dispatchEvent(new Event('change')));
  });
};

/** Chooses `file` through a "choose" button, "Photo" by default. */
const choose = async (file: File, trigger = 'Photo') => {
  nextPick(file);
  await button(trigger).click();
};

/** Drops `files` on the booth, as a user dragging them from the desktop would. */
const drop = (...files: File[]) => {
  const data = new DataTransfer();
  for (const file of files) data.items.add(file);
  const root = element.querySelector('.db');
  if (!root) throw new Error('no booth root');
  for (const type of ['dragenter', 'dragover', 'drop']) {
    root.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  }
};

const startCamera = async () => {
  await button('Start camera').click();
  await expect.poll(statusText, { timeout: 10_000 }).toBe('Camera on');
  await expect.poll(() => element.querySelector('.db-fps')?.textContent, { timeout: 10_000 }).toMatch(/^[1-9]\d* fps$/);
};

const photo = async () => {
  const response = await fetch(new URL('../fixtures/test-card.jpg', import.meta.url));
  return new File([await response.blob()], 'test-card.jpg', { type: 'image/jpeg' });
};

const BLACK_AND_WHITE = ['0,0,0,255', '255,255,255,255'];

/** The distinct RGBA values of an image. */
const coloursOf = async (src: string) => {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2D context');
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const colours = new Set<string>();
  for (let i = 0; i < data.length; i += 4) colours.add(`${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`);
  return { width: image.naturalWidth, colours: [...colours].sort() };
};
const canvasColours = async () => {
  const canvas = element.querySelector<HTMLCanvasElement>('canvas.db-canvas');
  if (!canvas) throw new Error('no canvas');
  return (await coloursOf(canvas.toDataURL('image/png'))).colours;
};

/** Catches the next download the booth starts, instead of letting the browser save it. */
const nextDownload = () =>
  new Promise<{ name: string; blob: Blob }>((resolve) => {
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      spy.mockRestore();
      const name = this.download;
      void fetch(this.href)
        .then((response) => response.blob())
        .then((blob) => resolve({ name, blob }));
    });
  });

describe('with a fake camera', () => {
  test('the camera shows a live picture in pure black and white', async () => {
    await startCamera();
    await expect
      .element(page.elementLocator(element).getByRole('img', { name: 'Your picture in two tones' }))
      .toBeVisible();
    await expect.poll(canvasColours, { timeout: 10_000 }).toEqual(BLACK_AND_WHITE);
    await expect.element(save()).toBeEnabled();
    await expect.element(mirror()).toBeChecked();
    expect(streams).toHaveLength(1);
  });

  test('changing settings updates the controls without restarting the camera', async () => {
    await startCamera();
    const noise = page.elementLocator(element).getByRole('radio', { name: 'Noise' });
    await noise.click();
    await expect.element(noise).toHaveAttribute('aria-checked', 'true');

    const pixelSize = page.elementLocator(element).getByRole('slider', { name: 'Pixel size' });
    (pixelSize.element() as HTMLElement).focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(() => element.querySelector('.db-value')?.textContent).toBe('4 px');

    await invert().click();
    await expect.element(invert()).toBeChecked();

    await expect.poll(statusText).toBe('Camera on');
    await expect.poll(canvasColours).toEqual(BLACK_AND_WHITE);
    expect(streams).toHaveLength(1);
    expect(trackStates()).toEqual(['live']);
  });

  test('Stop camera ends every track', async () => {
    await startCamera();
    await button('Stop camera').click();
    await expect.element(status()).toHaveTextContent('Nothing leaves your device.');
    await expect.poll(trackStates).toEqual(['ended']);
  });

  test('removing the element while the camera is on ends every track', async () => {
    await startCamera();
    element.remove();
    await expect.poll(trackStates).toEqual(['ended']);
  });

  test('hiding the page turns the camera off', async () => {
    await startCamera();
    const hide = (hidden: boolean) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (hidden ? 'hidden' : 'visible'),
      });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      hide(true);
      await expect.poll(trackStates).toEqual(['ended']);
      await expect
        .element(status())
        .toHaveTextContent('The camera turned off while the page was hidden. Start it again to continue.');
    } finally {
      hide(false);
      Reflect.deleteProperty(document, 'visibilityState');
      Reflect.deleteProperty(document, 'hidden');
    }
    await expect.element(button('Start camera')).toBeVisible();
  });

  test('choosing a photo shows it, stops the camera and turns the mirror off', async () => {
    await startCamera();
    await choose(await photo());
    await expect.poll(statusText).toBe('test-card.jpg');
    await expect.poll(trackStates).toEqual(['ended']);
    await expect.element(mirror()).not.toBeChecked();
    await expect.element(save()).toBeEnabled();
    await expect.poll(canvasColours).toEqual(BLACK_AND_WHITE);
  });

  test('Save PNG makes a large two-colour PNG with a dated name', async () => {
    drop(await photo());
    await expect.poll(statusText).toBe('test-card.jpg');
    await expect.poll(canvasColours).toEqual(BLACK_AND_WHITE);

    const download = nextDownload();
    await save().click();
    const { name, blob } = await download;
    expect(name).toMatch(/^dither-booth-\d{8}-\d{6}\.png$/);
    await expect.element(status()).toHaveTextContent(`Downloading ${name}`);
    expect(blob.type).toBe('image/png');
    const png = await coloursOf(URL.createObjectURL(blob));
    expect(png.width).toBeGreaterThanOrEqual(1600);
    expect(png.colours).toEqual(BLACK_AND_WHITE);
  });

  test('Save PNG works with the live camera too', async () => {
    await startCamera();
    await expect.poll(canvasColours).toEqual(BLACK_AND_WHITE);
    const download = nextDownload();
    await save().click();
    const { blob } = await download;
    expect((await coloursOf(URL.createObjectURL(blob))).colours).toEqual(BLACK_AND_WHITE);
  });

  test('keyboard focus stays in the booth when the empty state goes away', async () => {
    (button('Start camera').element() as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(statusText, { timeout: 10_000 }).toBe('Camera on');
    await expect.element(button('Stop camera')).toHaveFocus();
  });

  test('choosing a photo from the start screen by keyboard keeps focus in the booth', async () => {
    nextPick(await photo());
    (button('Choose photo').element() as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(statusText).toBe('test-card.jpg');
    await expect.element(button('Photo')).toHaveFocus();
  });

  test('a photo dropped while a picture shows leaves focus where it is', async () => {
    await choose(await photo(), 'Choose photo');
    await expect.poll(statusText).toBe('test-card.jpg');
    (button('Reset').element() as HTMLElement).focus();
    drop(new File([await (await photo()).arrayBuffer()], 'second.jpg', { type: 'image/jpeg' }));
    await expect.poll(statusText).toBe('second.jpg');
    await expect.element(button('Reset')).toHaveFocus();
  });

  test('dragging a photo over the booth outlines it, and leaving clears the outline', async () => {
    const root = element.querySelector('.db');
    if (!root) throw new Error('no booth root');
    const data = new DataTransfer();
    data.items.add(await photo());
    root.dispatchEvent(new DragEvent('dragenter', { dataTransfer: data, bubbles: true, cancelable: true }));
    await expect.poll(() => root.hasAttribute('data-drag-over')).toBe(true);
    expect(getComputedStyle(element.querySelector('.db-stage') as Element).outlineStyle).toBe('dashed');
    root.dispatchEvent(new DragEvent('dragleave', { dataTransfer: data, bubbles: true, cancelable: true }));
    await expect.poll(() => root.hasAttribute('data-drag-over')).toBe(false);
  });

  test('a camera that stops by itself shows a notice and releases the camera', async () => {
    await startCamera();
    // The browser fires `ended` when a camera is unplugged or its permission is revoked.
    streams[0]?.getVideoTracks()[0]?.dispatchEvent(new Event('ended'));
    await expect.element(status()).toHaveTextContent('The camera stopped. Start it again, or choose a photo.');
    await expect.poll(trackStates).toEqual(['ended']);
    await expect.element(save()).toBeDisabled();
  });

  test('a file that is not a photo is refused', async () => {
    await choose(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    await expect.element(status()).toHaveTextContent('That file is not a photo. Choose a JPEG, PNG, WebP or GIF.');
    await expect.element(save()).toBeDisabled();
  });

  test('dropping two photos asks for one', async () => {
    drop(await photo(), await photo());
    await expect.element(status()).toHaveTextContent('Drop one photo at a time.');
    await expect.element(save()).toBeDisabled();
  });

  test('an image file that cannot be decoded shows a notice', async () => {
    await choose(new File(['not an image'], 'broken.png', { type: 'image/png' }));
    await expect.element(status()).toHaveTextContent('That photo could not be opened.');
    await expect.element(save()).toBeDisabled();
  });
});

test('a blocked camera shows how to allow it', async () => {
  navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  await button('Start camera').click();
  await expect
    .element(status())
    .toHaveTextContent('Camera access is blocked. Allow it in your browser settings, or choose a photo.');
  await expect.element(button('Start camera')).toBeVisible();
});

test('a slow camera permission prompt does not block choosing a photo', async () => {
  // The permission prompt stays open for 3 seconds, then the camera arrives.
  recordStreams(3000);
  await button('Start camera').click();
  await expect.element(status()).toHaveTextContent('Starting camera…');
  await choose(await photo());
  // The photo shows while the prompt is still open.
  await expect.poll(statusText, { timeout: 2000 }).toBe('test-card.jpg');
  await expect.element(save()).toBeEnabled();
  // The camera that arrives late is stopped at once.
  await expect.poll(trackStates, { timeout: 6000 }).toEqual(['ended']);
  await expect.poll(statusText).toBe('test-card.jpg');
});
