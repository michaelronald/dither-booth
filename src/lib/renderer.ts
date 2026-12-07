// A small WebGL2 renderer for Paper's dithering shader. Paper's own ShaderMount only
// takes a loaded <img>; this one also takes a live <video>, and draws each new frame.
import { ShaderFitOptions } from '@paper-design/shaders';
import type { Pattern } from './settings';
import { ditherFragmentShader } from './shader';

export type RenderSettings = {
  readonly pxSize: number;
  readonly pattern: Pattern;
  readonly contrast: number;
  readonly brightness: number;
  readonly inverted: boolean;
  readonly mirrored: boolean;
};

/** A live camera, or a still picture already sized to fit `maxTextureSize`. */
export type Source = HTMLVideoElement | ImageBitmap;

export type Renderer = {
  /** The largest picture side the graphics card takes. Larger photos must be scaled down first. */
  readonly maxTextureSize: number;
  readonly setSource: (source: Source | null) => void;
  readonly update: (settings: RenderSettings) => void;
  /** The current picture as a PNG, scaled up with hard pixel edges to at least `minWidth`. */
  readonly toPng: (minWidth?: number) => Promise<Blob>;
  readonly dispose: () => void;
};

export type RendererOptions = {
  readonly onFps: (fps: number) => void;
  /** The browser took the graphics context away, for example after a GPU reset. */
  readonly onLost: () => void;
};

const PATTERN_INDEX: Record<Pattern, number> = { noise: 1, '2x2': 2, '4x4': 3, '8x8': 4 };

const VERTEX = `#version 300 es
layout(location = 0) in vec4 a_position;
void main() { gl_Position = a_position; }`;

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Could not create a shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader did not compile');
  }
  return shader;
}

const sizeOf = (source: Source) =>
  source instanceof HTMLVideoElement
    ? { width: source.videoWidth, height: source.videoHeight }
    : { width: source.width, height: source.height };

export function createRenderer(canvas: HTMLCanvasElement, { onFps, onLost }: RendererOptions): Renderer {
  // preserveDrawingBuffer keeps the last picture readable after the frame, for anything that
  // reads the canvas outside a draw (tests, screenshots). Without it the canvas reads as empty.
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
  if (!gl) throw new Error('WebGL2 is not available');

  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, ditherFragmentShader);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'Shader program did not link');
  }
  gl.useProgram(program);

  // One quad that covers the canvas. The fragment shader does its own sizing.
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

  const at = (name: string) => gl.getUniformLocation(program, name);
  const u = {
    image: at('u_image'),
    resolution: at('u_resolution'),
    pixelRatio: at('u_pixelRatio'),
    imageAspectRatio: at('u_imageAspectRatio'),
    type: at('u_type'),
    pxSize: at('u_pxSize'),
    inverted: at('u_inverted'),
    contrast: at('u_contrast'),
    brightness: at('u_brightness'),
    mirrored: at('u_mirrored'),
  };
  gl.uniform1i(u.image, 0);
  gl.uniform1f(at('u_fit'), ShaderFitOptions.cover);
  gl.uniform1f(at('u_scale'), 1);
  gl.uniform1f(at('u_rotation'), 0);
  gl.uniform1f(at('u_offsetX'), 0);
  gl.uniform1f(at('u_offsetY'), 0);
  gl.uniform1f(at('u_originX'), 0.5);
  gl.uniform1f(at('u_originY'), 0.5);
  // Two tones only. Bright areas are white, so a face looks like a face in light and dark mode.
  gl.uniform4f(at('u_colorFront'), 1, 1, 1, 1);
  gl.uniform4f(at('u_colorBack'), 0, 0, 0, 1);
  gl.uniform4f(at('u_colorHighlight'), 1, 1, 1, 1);
  gl.uniform1i(at('u_originalColors'), 0);
  gl.uniform1f(at('u_colorSteps'), 1);

  let source: Source | null = null;
  let uploaded = false;
  let settings: RenderSettings | null = null;
  let disposed = false;
  let lost = false;
  let frameHandle = 0;
  let frames = 0;
  let fpsSince = performance.now();
  // Read layout only when the canvas resizes, not on every frame.
  let cssWidth = canvas.clientWidth;
  let cssHeight = canvas.clientHeight;

  const clear = () => {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  const draw = () => {
    if (disposed || lost) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    const size = source ? sizeOf(source) : null;
    if (!source || !settings || !size || size.width === 0 || size.height === 0) return clear();
    // A video needs each new frame. A still picture is uploaded once.
    if (source instanceof HTMLVideoElement || !uploaded) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      uploaded = true;
    }
    gl.uniform2f(u.resolution, width, height);
    gl.uniform1f(u.pixelRatio, dpr);
    gl.uniform1f(u.imageAspectRatio, size.width / size.height);
    gl.uniform1f(u.type, PATTERN_INDEX[settings.pattern]);
    gl.uniform1f(u.pxSize, settings.pxSize);
    gl.uniform1i(u.inverted, settings.inverted ? 1 : 0);
    gl.uniform1f(u.contrast, settings.contrast);
    gl.uniform1f(u.brightness, settings.brightness);
    gl.uniform1i(u.mirrored, settings.mirrored ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  };

  // A live video draws once per new camera frame. A still picture draws only when something changes.
  const stopLoop = () => {
    if (source instanceof HTMLVideoElement) source.cancelVideoFrameCallback(frameHandle);
  };
  const loop = (video: HTMLVideoElement) => {
    const tick = () => {
      if (disposed || source !== video) return;
      draw();
      frames++;
      const now = performance.now();
      if (now - fpsSince >= 1000) {
        onFps(Math.round((frames * 1000) / (now - fpsSince)));
        frames = 0;
        fpsSince = now;
      }
      frameHandle = video.requestVideoFrameCallback(tick);
    };
    frameHandle = video.requestVideoFrameCallback(tick);
  };

  const resize = new ResizeObserver(() => {
    cssWidth = canvas.clientWidth;
    cssHeight = canvas.clientHeight;
    draw();
  });
  resize.observe(canvas);

  const handleLost = (event: Event) => {
    event.preventDefault();
    lost = true;
    stopLoop();
    onLost();
  };
  canvas.addEventListener('webglcontextlost', handleLost);

  return {
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    setSource(next) {
      stopLoop();
      source = next;
      uploaded = false;
      frames = 0;
      fpsSince = performance.now();
      draw();
      if (next instanceof HTMLVideoElement) loop(next);
    },
    update(next) {
      settings = next;
      if (!(source instanceof HTMLVideoElement)) draw();
    },
    async toPng(minWidth = 1600) {
      // Draw and copy in the same task, so the drawing buffer still holds the picture.
      draw();
      const scale = Math.max(1, Math.ceil(minWidth / canvas.width));
      const out = document.createElement('canvas');
      out.width = canvas.width * scale;
      out.height = canvas.height * scale;
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('Could not create a 2D canvas');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(canvas, 0, 0, out.width, out.height);
      return new Promise<Blob>((resolve, reject) =>
        out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the PNG'))), 'image/png'),
      );
    },
    dispose() {
      disposed = true;
      stopLoop();
      resize.disconnect();
      canvas.removeEventListener('webglcontextlost', handleLost);
      if (!lost) {
        gl.deleteTexture(texture);
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        gl.deleteShader(vertex);
        gl.deleteShader(fragment);
      }
    },
  };
}
