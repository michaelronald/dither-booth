import { Schema } from 'effect';

export const Pattern = Schema.Literals(['2x2', '4x4', '8x8', 'noise']);
export type Pattern = typeof Pattern.Type;

export const PATTERNS: ReadonlyArray<{ readonly value: Pattern; readonly label: string }> = [
  { value: '2x2', label: '2×2' },
  { value: '4x4', label: '4×4' },
  { value: '8x8', label: '8×8' },
  { value: 'noise', label: 'Noise' },
];

export const LIMITS = {
  pxSize: { min: 1, max: 12, step: 1 },
  contrast: { min: 0.5, max: 2.5, step: 0.1 },
  brightness: { min: -0.5, max: 0.5, step: 0.05 },
} as const;

export const DEFAULTS = {
  pxSize: 3,
  pattern: '8x8' as Pattern,
  contrast: 1.2,
  brightness: 0,
  inverted: false,
} as const;

export const clamp = (value: number, { min, max }: { readonly min: number; readonly max: number }) =>
  Math.min(max, Math.max(min, value));
