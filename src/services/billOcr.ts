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

  const lums: number[] = [];
  for (let i = 0; i < data.length; i += 16) {
    lums.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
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
      if (lum >= paperLumThreshold && sat <= 42) {
        colPaper[x] += 1;
        rowPaper[y] += 1;
      }
    }
  }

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
  if (cropW < sw * 0.25 || cropH < sh * 0.35 || (cropW >= sw * 0.96 && cropH >= sh * 0.96)) {
    return { x: 0, y: 0, w: fullW, h: fullH };
  }

  const padX = Math.round(fullW * 0.012);
  const padY = Math.round(fullH * 0.01);
  const ox = Math.max(0, Math.floor(x0 / sampleScale) - padX);
  const oy = Math.max(0, Math.floor(y0 / sampleScale) - padY);
  const ow = Math.min(fullW - ox, Math.ceil(cropW / sampleScale) + padX * 2);
  const oh = Math.min(fullH - oy, Math.ceil(cropH / sampleScale) + padY * 2);
  return { x: ox, y: oy, w: ow, h: oh };
}

/**
 * Estimates small receipt skew angle (-6°..+6°) using horizontal dark-ink projection variance.
 * Even a 2°–4° tilt dramatically reduces Tesseract line-alignment accuracy on 4-column receipts.
 */
function estimateDeskewAngle(canvas: HTMLCanvasElement): number {
  const sw = 240;
  const scale = Math.min(1, sw / canvas.width);
  const w = Math.max(16, Math.round(canvas.width * scale));
  const h = Math.max(16, Math.round(canvas.height * scale));

  const probe = document.createElement('canvas');
  probe.width = w;
  probe.height = h;
  const ctx = probe.getContext('2d');
  if (!ctx) return 0;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(canvas, 0, 0, w, h);

  const { data } = ctx.getImageData(0, 0, w, h);
  const inkPoints: Array<[number, number]> = [];
  const cx = w / 2;
  const cy = h / 2;
  // Subsample dark text pixels
  for (let y = 4; y < h - 4; y += 2) {
    for (let x = 4; x < w - 4; x += 2) {
      const idx = (y * w + x) * 4;
      if (data[idx] < 160) {
        inkPoints.push([x - cx, y - cy]);
      }
    }
  }
  if (inkPoints.length < 80) return 0;

  let bestAngle = 0;
  let bestScore = -1;
  const bins = new Int32Array(h + 16);

  for (let deg = -6; deg <= 6; deg += 0.5) {
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    bins.fill(0);

    for (let i = 0; i < inkPoints.length; i += 1) {
      const [dx, dy] = inkPoints[i];
      const ry = Math.round(dx * sinA + dy * cosA + cy) + 8;
      if (ry >= 0 && ry < bins.length) bins[ry] += 1;
    }

    // Sum of squared row densities peaks sharply when text baselines are perfectly horizontal
    let score = 0;
    for (let i = 0; i < bins.length; i += 1) {
      score += bins[i] * bins[i];
    }
    if (score > bestScore) {
      bestScore = score;
      bestAngle = deg;
    }
  }

  return Math.abs(bestAngle) >= 0.5 ? bestAngle : 0;
}

/**
 * Loads image with EXIF orientation, applies user rotation, crops around the white paper,
 * normalizes illumination smoothly, and straightens subtle tilt (-6°..+6°).
 */
async function preprocessReceiptImage(file: File, rotationDeg = 0): Promise<Blob | File> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return file;
  }

  try {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      bitmap = await createImageBitmap(file);
    }

    const normalizedRot = ((rotationDeg % 360) + 360) % 360;
    const swap = normalizedRot === 90 || normalizedRot === 270;
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = swap ? bitmap.height : bitmap.width;
    fullCanvas.height = swap ? bitmap.width : bitmap.height;
    const fCtx = fullCanvas.getContext('2d');
    if (!fCtx) {
      bitmap.close();
      return file;
    }
    fCtx.fillStyle = '#ffffff';
    fCtx.fillRect(0, 0, fullCanvas.width, fullCanvas.height);
    fCtx.translate(fullCanvas.width / 2, fullCanvas.height / 2);
    fCtx.rotate((normalizedRot * Math.PI) / 180);
    fCtx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    bitmap.close();

    const crop = detectPaperBounds(fullCanvas);

    const maxDim = 2400;
    const idealWidth = 1550;
    let scale = 1;
    if (crop.w < idealWidth) {
      scale = Math.min(2.4, idealWidth / crop.w);
    }
    if (Math.max(crop.w * scale, crop.h * scale) > maxDim) {
      scale = maxDim / Math.max(crop.w, crop.h);
    }

    const pad = 32;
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

    // Deskew subtle tilt (-6°..+6°) on the cleaned receipt
    const skewDeg = estimateDeskewAngle(canvas);
    let finalCanvas = canvas;
    if (skewDeg !== 0) {
      const deskewed = document.createElement('canvas');
      deskewed.width = cw;
      deskewed.height = ch;
      const dCtx = deskewed.getContext('2d');
      if (dCtx) {
        dCtx.fillStyle = '#ffffff';
        dCtx.fillRect(0, 0, cw, ch);
        dCtx.translate(cw / 2, ch / 2);
        dCtx.rotate((skewDeg * Math.PI) / 180);
        dCtx.drawImage(canvas, -cw / 2, -ch / 2);
        finalCanvas = deskewed;
      }
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      finalCanvas.toBlob((b) => resolve(b), 'image/png'),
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
 * Multi-pass on-device OCR using lazily imported tesseract.js:
 *  - EXIF-safe load + optional user rotation + white-paper crop
 *  - Smooth local illumination normalization + automatic deskew (-6°..+6°)
 *  - Runs PSM.SINGLE_BLOCK (6), then PSM.SINGLE_COLUMN (4), and PSM.AUTO (3) fallback if low score,
 *    automatically keeping the highest-scoring parse!
 */
export async function scanReceiptImage(
  file: File,
  onProgress?: (update: OcrProgress) => void,
  rotationDeg = 0,
): Promise<string> {
  onProgress?.({ stage: 'Cropping, straightening & enhancing bill…', progress: 5 });
  const prepared = await preprocessReceiptImage(file, rotationDeg);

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
          progress: 15 + Math.round(pct * 18),
        });
      } else if (message.status === 'recognizing text') {
        const base = activePass === 1 ? 33 : activePass === 2 ? 58 : 80;
        const span = activePass === 1 ? 24 : activePass === 2 ? 21 : 18;
        onProgress({
          stage: `Reading receipt (pass ${activePass}/3)…`,
          progress: base + Math.round(pct * span),
        });
      }
    },
  });

  try {
    const runPass = async (psm: typeof PSM[keyof typeof PSM]) => {
      await worker.setParameters({
        tessedit_pageseg_mode: psm,
        preserve_interword_spaces: '1',
      });
      const res = await worker.recognize(prepared);
      const text = res.data.text ?? '';
      return { text, parsed: parseReceiptText(text) };
    };

    const p1 = await runPass(PSM.SINGLE_BLOCK);
    let bestText = p1.text;
    let bestScore = scoreParsedReceipt(p1.parsed);

    const isExactMatch = (parsed: ParsedReceipt) =>
      parsed.items.length >= 2 &&
      parsed.missingSerials.length === 0 &&
      parsed.detectedSubtotalPaise !== null &&
      parsed.itemsSumPaise === parsed.detectedSubtotalPaise &&
      (parsed.detectedQtyTotal === null || parsed.itemsQtySum === parsed.detectedQtyTotal);

    if (isExactMatch(p1.parsed)) {
      onProgress?.({ stage: 'Exact match found!', progress: 100 });
      return bestText;
    }

    activePass = 2;
    const p2 = await runPass(PSM.SINGLE_COLUMN);
    const score2 = scoreParsedReceipt(p2.parsed);
    if (score2 > bestScore) {
      bestScore = score2;
      bestText = p2.text;
    }
    if (isExactMatch(p2.parsed)) {
      onProgress?.({ stage: 'Exact match found!', progress: 100 });
      return bestText;
    }

    // Only run pass 3 (PSM.AUTO) if neither pass achieved a strong match
    if (bestScore < 140) {
      activePass = 3;
      const p3 = await runPass(PSM.AUTO);
      if (scoreParsedReceipt(p3.parsed) > bestScore) {
        bestText = p3.text;
      }
    }

    onProgress?.({ stage: 'Selecting best scan…', progress: 100 });
    return bestText;
  } finally {
    await worker.terminate();
  }
}
