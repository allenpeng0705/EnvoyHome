// Screenshot diff for browser visual QA. Adapted from the DSH Oasis plugin's
// lib/visual-diff.js (pixelmatch diffMask + transparent-background diff PNG).
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";

type PngImage = { width: number; height: number; data: Uint8Array };
type PngCodec = {
  PNG: (new (input?: { width?: number; height?: number; data?: Uint8Array }) => PngImage) & {
    sync: { read(input: Uint8Array): PngImage; write(image: PngImage): Uint8Array };
  };
};
type Pixelmatch = (
  img1: Uint8Array,
  img2: Uint8Array,
  output: Uint8Array | null,
  width: number,
  height: number,
  options?: { threshold?: number; includeAA?: boolean; diffMask?: boolean },
) => number;

const req = createRequire(import.meta.url);
const { PNG } = req("pngjs") as PngCodec;
const pixelmatch = (req("pixelmatch") as { default: Pixelmatch }).default;

function boundsOf(diff: PngImage) {
  let minX = diff.width;
  let minY = diff.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < diff.height; y++) {
    for (let x = 0; x < diff.width; x++) {
      if (diff.data[(y * diff.width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Compare two PNG files and optionally write a transparent-background diff PNG. */
export async function comparePngFiles(input: {
  baselinePath: string;
  currentPath: string;
  diffPath?: string;
  threshold?: number;
  includeAA?: boolean;
}) {
  let baseline: PngImage;
  let current: PngImage;
  try {
    baseline = PNG.sync.read(await readFile(input.baselinePath));
    current = PNG.sync.read(await readFile(input.currentPath));
  } catch (error) {
    return {
      ok: false as const,
      reason: "invalid-png",
      message: `Could not decode PNG input: ${String(error)}`,
    };
  }
  if (baseline.width !== current.width || baseline.height !== current.height) {
    return {
      ok: false as const,
      reason: "dimensions-mismatch",
      message: `Image dimensions differ: baseline ${baseline.width}x${baseline.height}, current ${current.width}x${current.height}.`,
      baseline: { width: baseline.width, height: baseline.height },
      current: { width: current.width, height: current.height },
    };
  }
  const width = baseline.width;
  const height = baseline.height;
  const threshold = input.threshold ?? 0.1;
  const includeAA = input.includeAA === true;
  const diff = new PNG({ width, height, data: Buffer.alloc(width * height * 4) }) as PngImage;
  const changedPixels = pixelmatch(baseline.data, current.data, diff.data, width, height, {
    threshold,
    includeAA,
    diffMask: true,
  });
  const bounds = changedPixels > 0 ? boundsOf(diff) : null;
  if (input.diffPath) await writeFile(input.diffPath, PNG.sync.write(diff));
  return {
    ok: true as const,
    width,
    height,
    changedPixels,
    totalPixels: width * height,
    percent: Math.round((changedPixels / (width * height)) * 10000) / 100,
    identical: changedPixels === 0,
    bounds,
    threshold,
    includeAA,
    ...(input.diffPath ? { diffPath: input.diffPath } : {}),
  };
}
