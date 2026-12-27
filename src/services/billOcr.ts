import { parseReceiptText, type ParsedReceipt } from '../domain/receiptParser';

export interface OcrProgress {
  stage: string;
  progress: number; // 0..100
}

interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Detects the neutral-white thermal paper receipt bounding box so dark fingers,
 * plates, and table backgrounds are cropped away before OCR.
 */
function detectPaperBounds(canvas: HTMLCanvasElement): CropBox {
  const fullW = canvas.width;
  const fullH = canvas.height;
  const sampleScale = Math.min(1, 260 / Math.max(fullW, fullH));
  const sw = Math.max(1, Math.round(fullW * sampleScale));
  const sh = Math.max(1, Math.round(fullH * sampleScale));

  const probe = document.createElement('canvas');
  probe.width = sw;
  probe.height = sh;
  const pCtx = probe.getContext('2d');
  if (!pCtx) return { x: 0, y: 0, w: fullW, h: fullH };
  pCtx.drawImage(canvas, 0, 0, sw, sh);
  const { data } = pCtx.getImageData(0, 0, sw, sh);

  // Measure luminance distribution so adaptive paper threshold works on dim OR bright rooms
  const lums: number[] = [];
  for (let i = 0; i < data.length; i += 16) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    lums.push(0.299 * r + 0.587 * g + 0.114 * b);
  }
  lums.sort((a, b) => a - b);
  const p80 = lums[Math.min(lums.length - 1, Math.floor(lums.length * 0.8))] ?? 200;
  const paperLumThreshold = Math.max(125, Math.min(195, p80 - 38));

  const colPaper = new Uint16Array(sw);
  const rowPaper = new Uint16Array(sh);

  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      const idx = (y * sw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      // Thermal receipt paper is bright AND low-saturation (rejects warm skin tones / food / wood)
      if (lum >= paperLumThreshold && sat <= 42) {
        colPaper[x] += 1;
        rowPaper[y] += 1;
      }
    }
  }

  // Keep contiguous region spanning at least 22% of opposite dimension
  const minColHits = Math.max(6, Math.round(sh * 0.24));
  const minRowHits = Math.max(6, Math.round(sw * 0.20));

  let x0 = 0;
  let x1 = sw - 1;
  while (x0 < sw && colPaper[x0] < minColHits) x0 += 1;
  while (x1 > x0 && colPaper[x1] < minColHits) x1 -= 1;

  let y0 = 0;
  let y1 = sh - 1;
  while (y0 < sh && rowPaper[y0] < minRowHits) y0 += 1;
  while (y1 > y0 && rowPaper[y1] < minRowHits) y1 -= 1;

  const cropW = x1 - x0 + 1;
  const cropH = y1 - y0 + 1;
  // Sanity check: only crop when detected paper is meaningful (25%..98% of frame)
  if (cropW < sw * 0.25 || cropH < sh * 0.35 || (cropW >= sw * 0.96 && cropH >= sh * 0.96)) {
    return { x: 0, y: 0, w: fullW, h: fullH };
  }

  // Slight inset/outset pad in original coordinates
  const padX = Math.round(fullW * 0.012);
  const padY = Math.round(fullH * 0.01);
  const ox = Math.max(0, Math.floor(x0 / sampleScale) - padX);
  const oy = Math.max(0, Math.floor(y0 / sampleScale) - padY);
  const ow = Math.min(fullW - ox, Math.ceil(cropW / sampleScale) + padX * 2);
  const oh = Math.min(fullH - oy, Math.ceil(cropH / sampleScale) + padY * 2);

  return { x: ox, y: oy, w: ow, h: oh };
}

/**
 * Crops away background clutter around the white thermal receipt, upscales to crisp
 * OCR resolution (~1600px wide), and applies smooth local background normalization
 * so thin dot-matrix thermal fonts stay intact and readable.
 */
async function preprocessReceiptImage(file: File): Promise<Blob | File> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return file;
  }

  try {
    const bitmap = await createImageBitmap(file);
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = bitmap.width;
    fullCanvas.height = bitmap.height;
    const fCtx = fullCanvas.getContext('2d');
    if (!fCtx) {
      bitmap.close();
      return file;
    }
    fCtx.drawImage(bitmap, 0, 0);
    bitmap.close();

    const crop = detectPaperBounds(fullCanvas);

    // Target crisp ~1400-1800px width for cropped paper so small dot-matrix letters shine
    const maxDim = 2400;
    const idealWidth = 1500;
    let scale = 1;
    if (crop.w < idealWidth) {
      scale = Math.min(2.4, idealWidth / crop.w);
    }
    if (Math.max(crop.w * scale, crop.h * scale) > maxDim) {
      scale = maxDim / Math.max(crop.w, crop.h);
    }

    const pad = 28;
    const width = Math.max(1, Math.round(crop.w * scale));
    const height = Math.max(1, Math.round(crop.h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width + pad * 2;
    canvas.height = height + pad * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(fullCanvas, crop.x, crop.y, crop.w, crop.h, pad, pad, width, height);

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;
    const cw = canvas.width;
    const ch = canvas.height;
    const count = cw * ch;
    const gray = new Uint8Array(count);

    for (let i = 0; i < count; i += 1) {
      const idx = i * 4;
      gray[i] = Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
    }

    // Integral image for fast smooth illumination normalization
    const stride = cw + 1;
    const integral = new Float64Array(stride * (ch + 1));
    for (let y = 0; y < ch; y += 1) {
      let rowSum = 0;
      const gRow = y * cw;
      const iRow = (y + 1) * stride;
      const pRow = y * stride;
      for (let x = 0; x < cw; x += 1) {
        rowSum += gray[gRow + x];
        integral[iRow + x + 1] = integral[pRow + x + 1] + rowSum;
      }
    }

    const radius = Math.max(18, Math.min(48, Math.round(cw * 0.032)));
    for (let y = 0; y < ch; y += 1) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(ch - 1, y + radius);
      for (let x = 0; x < cw; x += 1) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(cw - 1, x + radius);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);
        const sum =
          integral[(y1 + 1) * stride + (x1 + 1)] -
          integral[y0 * stride + (x1 + 1)] -
          integral[(y1 + 1) * stride + x0] +
          integral[y0 * stride + x0];
        const localMean = sum / area;
        const val = gray[y * cw + x];

        // Smooth normalization (preserves thin dot-matrix strokes instead of crushing them!)
        const norm = localMean > 15 ? (val / localMean) * 244 : val;
        const out =
          norm >= 224
            ? 255
            : norm <= 140
              ? Math.max(0, Math.round((norm / 140) * 55))
              : Math.round(55 + ((norm - 140) / 84) * 200);

        const idx = (y * cw + x) * 4;
        data[idx] = out;
        data[idx + 1] = out;
        data[idx + 2] = out;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    return blob ?? file;
  } catch {
    return file;
  }
}

export function scoreParsedReceipt(parsed: ParsedReceipt): number {
  const cleanItems = parsed.items.filter((i) => !i.needsReview && i.unitPricePaise > 0);
  const flaggedItems = parsed.items.filter((i) => i.needsReview);
  let score = cleanItems.length * 14 - flaggedItems.length * 20;

  if (parsed.detectedSubtotalPaise !== null && parsed.itemsSumPaise > 0) {
    const diff = Math.abs(parsed.itemsSumPaise - parsed.detectedSubtotalPaise);
    if (diff === 0) score += 120;
    else if (diff <= 500) score += 60;
    else score += Math.max(0, 30 - Math.floor(diff / 5000));
  }

  if (parsed.detectedQtyTotal !== null && parsed.itemsQtySum === parsed.detectedQtyTotal) {
    score += 45;
  }
  if (parsed.detectedItemCount !== null && cleanItems.length === parsed.detectedItemCount) {
    score += 45;
  }
  if (parsed.taxPaise > 0) score += 25;
  if (parsed.detectedGrandTotalPaise !== null) score += 20;
  if (parsed.missingSerials.length === 0 && parsed.maxSerial !== null) score += 25;

  return score;
}

/**
 * Dual-pass on-device OCR using lazily imported tesseract.js:
 *  1) Automatically crops around the white paper receipt (removes hands/table clutter)
 *  2) Smoothly normalizes uneven thermal-paper illumination
 *  3) Runs PSM.SINGLE_BLOCK (6) and, if not already an exact subtotal+qty match,
 *     also runs PSM.SINGLE_COLUMN (4), keeping whichever parse scores higher!
 */
export async function scanReceiptImage(
  file: File,
  onProgress?: (update: OcrProgress) => void,
): Promise<string> {
  onProgress?.({ stage: 'Cropping receipt & enhancing contrast…', progress: 5 });
  const prepared = await preprocessReceiptImage(file);

  onProgress?.({ stage: 'Loading on-device OCR engine…', progress: 15 });
  const { createWorker, PSM } = await import('tesseract.js');

  let activePass = 1;
  const worker = await createWorker('eng', 1, {
    logger: (message) => {
      if (!onProgress) return;
      const pct = typeof message.progress === 'number' ? message.progress : 0;
      if (
        message.status === 'loading tesseract core' ||
        message.status === 'loading language traineddata'
      ) {
        onProgress({
          stage: 'Loading OCR language pack (first time only)…',
          progress: 15 + Math.round(pct * 20),
        });
      } else if (message.status === 'recognizing text') {
        const base = activePass === 1 ? 35 : 70;
        onProgress({
          stage:
            activePass === 1
              ? 'Reading receipt layout (pass 1/2)…'
              : 'Double-checking with alternate layout (pass 2/2)…',
          progress: base + Math.round(pct * 28),
        });
      }
    },
  });

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: '1',
    });
    const pass1 = await worker.recognize(prepared);
    const text1 = pass1.data.text ?? '';
    const parsed1 = parseReceiptText(text1);
    const score1 = scoreParsedReceipt(parsed1);

    const exactHit =
      parsed1.items.length >= 2 &&
      parsed1.missingSerials.length === 0 &&
      parsed1.detectedSubtotalPaise !== null &&
      parsed1.itemsSumPaise === parsed1.detectedSubtotalPaise &&
      (parsed1.detectedQtyTotal === null || parsed1.itemsQtySum === parsed1.detectedQtyTotal);

    if (exactHit) {
      onProgress?.({ stage: 'Exact match found!', progress: 100 });
      return text1;
    }

    activePass = 2;
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_COLUMN,
      preserve_interword_spaces: '1',
    });
    const pass2 = await worker.recognize(prepared);
    const text2 = pass2.data.text ?? '';
    const parsed2 = parseReceiptText(text2);
    const score2 = scoreParsedReceipt(parsed2);

    onProgress?.({ stage: 'Selecting best scan…', progress: 100 });
    return score2 > score1 ? text2 : text1;
  } finally {
    await worker.terminate();
  }
}
