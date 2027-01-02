import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RotateCw,
  ScanLine,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import {
  getAvailableAllocationModes,
  hasMixedDiet as checkHasMixedDiet,
} from '../../domain/calculator';
import { formatMoney, type CurrencyCode } from '../../domain/currency';
import { createId } from '../../domain/id';
import { computeItemSubtotalPaise } from '../../domain/money';
import {
  diagnoseBillGap,
  parseReceiptText,
  type ParsedBillItem,
  type ParsedDiscount,
  type ParsedReceipt,
} from '../../domain/receiptParser';
import type {
  AllocationMode,
  CustomSplitStrategy,
  DietaryTag,
  Discount,
  DiscountScope,
  FoodItem,
  Friend,
} from '../../domain/types';
import { scanReceiptImage, type OcrProgress } from '../../services/billOcr';
import { parseStructuredBillJson } from '../../services/geminiBillScanner';
import { isSupabaseConfigured, scanReceiptViaSupabaseEdge } from '../../services/supabaseSync';
import { AmountInput } from '../AmountInput';
import { CustomAttendeesModal } from '../CustomAttendeesModal';
import { DietDot } from '../DietBadge';
import { ModalSheet } from '../ModalSheet';

type ImportMode = 'upload' | 'paste' | 'quick';

export interface BillImportPayload {
  items: FoodItem[];
  replaceExisting: boolean;
  sourceFile?: File | null;
  charges?: {
    taxPaise?: number;
    autoTaxPercent?: number | null;
    deliveryFeePaise?: number;
    serviceFeePaise?: number;
    packagingFeePaise?: number;
    discounts?: Discount[];
    finalPaidOverridePaise?: number | null;
  };
}

interface BillImportSheetProps {
  open: boolean;
  onClose: () => void;
  existingItemCount: number;
  attendeeIds: string[];
  friends: Friend[];
  dietaryOverrides?: Record<string, DietaryTag>;
  currency?: CurrencyCode;
  onApplyImport: (payload: BillImportPayload) => void;
}

const SAMPLE_BILL_TEXT = `2 x Paneer Butter Masala ₹560.00
1 x Butter Chicken ₹390.00
Garlic Naan x4 ₹260.00
Veg Combo Offer -₹100.00
Item Total ₹1,210.00
Delivery Fee ₹49.00
Packaging Charge ₹35.00
CGST @ 2.5% ₹27.75
SGST @ 2.5% ₹27.75
Coupon HDFC10 -₹150.00
Grand Total ₹1,209.50`;

export function BillImportSheet({
  open,
  onClose,
  existingItemCount,
  attendeeIds,
  friends,
  dietaryOverrides,
  currency = 'INR',
  onApplyImport,
}: BillImportSheetProps) {
  const friendsById = useMemo(() => new Map(friends.map((f) => [f.id, f])), [friends]);
  const vegAttendeeCount = useMemo(
    () =>
      attendeeIds.filter(
        (id) => (dietaryOverrides?.[id] ?? friendsById.get(id)?.dietaryTag ?? 'veg') === 'veg',
      ).length,
    [attendeeIds, dietaryOverrides, friendsById],
  );
  const nonVegAttendeeCount = attendeeIds.length - vegAttendeeCount;
  const hasMixedDiet = checkHasMixedDiet(vegAttendeeCount, nonVegAttendeeCount);
  const [customPickerItemId, setCustomPickerItemId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraFileRef = useRef<HTMLInputElement>(null);
  const scanRunIdRef = useRef(0);
  const [mode, setMode] = useState<ImportMode>('upload');
  const serverAiAvailable = isSupabaseConfigured();

  // Upload & scan state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [showPhotoInReview, setShowPhotoInReview] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgress | null>(null);
  const [scanError, setScanError] = useState('');
  const [rawText, setRawText] = useState('');
  const [showRawText, setShowRawText] = useState(false);

  // Review state
  const [review, setReview] = useState<ParsedReceipt | null>(null);
  const [items, setItems] = useState<ParsedBillItem[]>([]);
  const [discounts, setDiscounts] = useState<ParsedDiscount[]>([]);
  const [applyTax, setApplyTax] = useState(true);
  const [taxChoice, setTaxChoice] = useState<'detected' | 0 | 5 | 12 | 18>(5);
  const [applyFees, setApplyFees] = useState(true);
  const [applyDiscounts, setApplyDiscounts] = useState(true);
  const [applyOverride, setApplyOverride] = useState(false);
  const [replaceExisting, setReplaceExisting] = useState(existingItemCount === 0);

  useEffect(() => {
    if (open) {
      setReplaceExisting(existingItemCount === 0);
    }
  }, [open, existingItemCount]);

  // Quick totals state
  const [quickVegPaise, setQuickVegPaise] = useState(0);
  const [quickNonVegPaise, setQuickNonVegPaise] = useState(0);
  const [quickAllPaise, setQuickAllPaise] = useState(0);

  const resetAndClose = () => {
    scanRunIdRef.current += 1;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setRotationDeg(0);
    setPreviewUrl(null);
    setShowPhotoInReview(false);
    setScanning(false);
    setOcrProgress(null);
    setScanError('');
    setReview(null);
    setShowRawText(false);
    onClose();
  };

  const loadParsedIntoReview = (parsed: ParsedReceipt, sourceText: string) => {
    setRawText(sourceText);
    setReview(parsed);
    setItems(parsed.items);
    setDiscounts(parsed.discounts);
    setApplyTax(true);
    setTaxChoice(parsed.taxPaise > 0 ? 'detected' : 5);
    setApplyFees(parsed.deliveryFeePaise + parsed.serviceFeePaise + parsed.packagingFeePaise > 0);
    setApplyDiscounts(parsed.discounts.length > 0);
    setApplyOverride(parsed.roundOffPaise !== 0 && parsed.detectedGrandTotalPaise !== null);
    setShowPhotoInReview(Boolean(previewUrl));
  };

  const runScanOnFile = async (file: File, nextRotation: number) => {
    const runId = ++scanRunIdRef.current;
    setScanError('');
    setScanning(true);
    setOcrProgress({ stage: 'Reading your bill…', progress: 20 });

    // Gently advance progress during fast server scan so the bar never looks frozen at 25%
    let progressTimer: ReturnType<typeof setInterval> | undefined;
    if (serverAiAvailable) {
      let pct = 20;
      progressTimer = setInterval(() => {
        if (scanRunIdRef.current !== runId) return;
        pct = Math.min(82, pct + 12);
        setOcrProgress({ stage: 'Reading your bill…', progress: pct });
      }, 1100);
      try {
        const { parsed, rawJson } = await scanReceiptViaSupabaseEdge(file, nextRotation);
        if (scanRunIdRef.current !== runId) return;
        if (parsed.items.length > 0 || parsed.taxPaise > 0 || parsed.detectedGrandTotalPaise !== null) {
          setOcrProgress({ stage: 'Done!', progress: 100 });
          loadParsedIntoReview(parsed, rawJson);
          setScanning(false);
          return;
        }
      } catch (err) {
        console.warn('[PlateSplit scan] fallback:', err instanceof Error ? err.message : 'unavailable');
        // Silently fall back to on-device reading if unavailable or timed out
      } finally {
        if (progressTimer !== undefined) clearInterval(progressTimer);
      }
    }

    if (scanRunIdRef.current !== runId) return;

    // 2. Seamless automatic fallback to on-device reading.
    try {
      const text = await scanReceiptImage(
        file,
        (update) => {
          if (scanRunIdRef.current === runId) {
            setOcrProgress({ stage: 'Reading your bill…', progress: update.progress });
          }
        },
        nextRotation,
      );
      if (scanRunIdRef.current !== runId) return;
      if (!text.trim()) {
        setScanError('Could not read text from this photo. Try rotating, uploading a clearer shot, or pasting bill text.');
        setScanning(false);
        return;
      }
      const parsed = parseReceiptText(text);
      loadParsedIntoReview(parsed, text);
    } catch {
      if (scanRunIdRef.current !== runId) return;
      setScanError('Could not read this photo right now. Check your connection or try Paste / Quick Totals.');
    } finally {
      if (scanRunIdRef.current === runId) setScanning(false);
    }
  };

  const handleCancelScan = () => {
    scanRunIdRef.current += 1;
    setScanning(false);
    setOcrProgress(null);
  };

  const handleImageSelected = async (file: File) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const nextUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setRotationDeg(0);
    setPreviewUrl(nextUrl);
    await runScanOnFile(file, 0);
  };

  const handleParsePaste = () => {
    setScanError('');
    if (!rawText.trim()) {
      setScanError('Paste the bill text first.');
      return;
    }
    const jsonParsed = parseStructuredBillJson(rawText);
    if (jsonParsed) {
      loadParsedIntoReview(jsonParsed, rawText);
      return;
    }
    const parsed = parseReceiptText(rawText);
    loadParsedIntoReview(parsed, rawText);
  };

  const includedItems = useMemo(() => items.filter((i) => i.included && i.unitPricePaise > 0), [items]);
  const includedItemsSumPaise = useMemo(
    () => includedItems.reduce((sum, i) => sum + computeItemSubtotalPaise(i.qty, i.unitPricePaise), 0),
    [includedItems],
  );
  const includedQtySum = useMemo(
    () => includedItems.reduce((sum, i) => sum + i.qty, 0),
    [includedItems],
  );
  const includedDiscounts = useMemo(
    () => (applyDiscounts ? discounts.filter((d) => d.included && d.amountPaise > 0) : []),
    [applyDiscounts, discounts],
  );

  const subtotalDiffPaise =
    review?.detectedSubtotalPaise != null
      ? includedItemsSumPaise - review.detectedSubtotalPaise
      : null;

  const gapDiagnosis = useMemo(
    () =>
      review
        ? diagnoseBillGap({
            items: includedItems,
            detectedSubtotalPaise: review.detectedSubtotalPaise,
            detectedQtyTotal: review.detectedQtyTotal,
            missingSerials: review.missingSerials,
            formatAmount: (paise) => formatMoney(paise, currency, { showDecimals: 'always' }),
          })
        : null,
    [review, includedItems, currency],
  );

  const updateItem = (id: string, patch: Partial<ParsedBillItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const addBlankReviewItem = (prefill?: { qty?: number; unitPricePaise?: number; name?: string }) => {
    setItems((prev) => [
      ...prev,
      {
        id: createId('scan_i'),
        name: prefill?.name ?? 'Missed item',
        qty: prefill?.qty && prefill.qty > 0 ? prefill.qty : 1,
        unitPricePaise: prefill?.unitPricePaise && prefill.unitPricePaise > 0 ? prefill.unitPricePaise : 0,
        allocation: 'all',
        included: true,
        ...(prefill?.unitPricePaise ? { needsReview: true } : {}),
      },
    ]);
  };

  const handleConfirmImport = () => {
    if (!review) return;
    const foodItems: FoodItem[] = includedItems.map((it) => ({
      id: createId('i'),
      name: it.name.trim() || 'Item',
      qty: Math.max(0.1, it.qty),
      unitPricePaise: it.unitPricePaise,
      allocation: it.allocation,
      customAttendeeIds:
        it.allocation === 'custom'
          ? (it.customAttendeeIds && it.customAttendeeIds.length > 0
              ? it.customAttendeeIds
              : [...attendeeIds])
          : [],
      ...(it.allocation === 'custom' && it.customSplitStrategy && it.customSplitStrategy !== 'equal'
        ? { customSplitStrategy: it.customSplitStrategy, customSplitValues: it.customSplitValues ?? {} }
        : {}),
    }));

    const charges: BillImportPayload['charges'] = {};
    if (!applyTax) {
      charges.autoTaxPercent = 0;
      charges.taxPaise = 0;
    } else if (taxChoice === 'detected' && review.taxPaise > 0) {
      charges.taxPaise = review.taxPaise;
      charges.autoTaxPercent = null;
    } else {
      const pct = taxChoice === 'detected' ? 5 : taxChoice;
      charges.autoTaxPercent = pct;
      charges.taxPaise = Math.round((includedItemsSumPaise * pct) / 100);
    }
    if (applyFees) {
      if (review.deliveryFeePaise > 0) charges.deliveryFeePaise = review.deliveryFeePaise;
      if (review.serviceFeePaise > 0) charges.serviceFeePaise = review.serviceFeePaise;
      if (review.packagingFeePaise > 0) charges.packagingFeePaise = review.packagingFeePaise;
    }
    if (includedDiscounts.length > 0) {
      charges.discounts = includedDiscounts.map((d) => ({
        id: createId('d'),
        label: d.label.trim() || 'Discount',
        amountPaise: d.amountPaise,
        scope: d.scope,
      }));
    }
    if (applyOverride && review.detectedGrandTotalPaise !== null) {
      charges.finalPaidOverridePaise = review.detectedGrandTotalPaise;
    }

    onApplyImport({ items: foodItems, replaceExisting, charges, sourceFile: selectedFile });
    resetAndClose();
  };

  const handleApplyQuickTotals = (e: React.FormEvent) => {
    e.preventDefault();
    const quickItems: FoodItem[] = [];
    if (quickVegPaise > 0) {
      quickItems.push({
        id: createId('i'),
        name: 'Veg items (bill total)',
        qty: 1,
        unitPricePaise: quickVegPaise,
        allocation: 'veg',
        customAttendeeIds: [],
      });
    }
    if (quickNonVegPaise > 0) {
      quickItems.push({
        id: createId('i'),
        name: 'Non-Veg items (bill total)',
        qty: 1,
        unitPricePaise: quickNonVegPaise,
        allocation: 'non-veg',
        customAttendeeIds: [],
      });
    }
    if (quickAllPaise > 0) {
      quickItems.push({
        id: createId('i'),
        name: 'Shared items (bill total)',
        qty: 1,
        unitPricePaise: quickAllPaise,
        allocation: 'all',
        customAttendeeIds: [],
      });
    }
    if (quickItems.length === 0) return;

    onApplyImport({ items: quickItems, replaceExisting });
    setQuickVegPaise(0);
    setQuickNonVegPaise(0);
    setQuickAllPaise(0);
    resetAndClose();
  };

  const totalQuickPaise = quickVegPaise + quickNonVegPaise + quickAllPaise;

  return (
    <>
    <ModalSheet
      open={open}
      onClose={resetAndClose}
      title={review ? 'Review Bill' : 'Scan Bill'}
      subtitle={
        review
          ? 'Double-check items and how to split them before adding.'
          : 'Upload a photo, paste text, or enter totals.'
      }
    >
      {!review ? (
        <div className="space-y-4">
          {/* Mode selector */}
          <div className="grid grid-cols-3 gap-1 rounded-2xl border border-[#E6DFD5] bg-stone-100 p-1">
            {(
              [
                { id: 'upload', label: 'Photo', Icon: Camera },
                { id: 'paste', label: 'Paste', Icon: ClipboardPaste },
                { id: 'quick', label: 'Quick Totals', Icon: Zap },
              ] as Array<{ id: ImportMode; label: string; Icon: typeof Camera }>
            ).map(({ id, label, Icon }) => {
              const active = mode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setMode(id);
                    setScanError('');
                  }}
                  className={`flex min-h-[38px] items-center justify-center gap-1 rounded-xl px-2 text-xs font-bold transition ${
                    active ? 'bg-white text-teal-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>

          {mode === 'upload' && (
            <div className="space-y-3">
              <input
                ref={cameraFileRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImageSelected(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImageSelected(file);
                  e.target.value = '';
                }}
                className="hidden"
              />

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => cameraFileRef.current?.click()}
                  className="flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-2xl bg-teal-700 px-3 py-5 text-center text-white shadow-sm transition hover:bg-teal-800 active:scale-[0.98] disabled:opacity-60"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/20">
                    {scanning ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />}
                  </span>
                  <span className="text-sm font-bold leading-tight">
                    {scanning ? 'Reading…' : 'Take Picture'}
                  </span>
                  <span className="text-[11px] text-teal-100">Use camera</span>
                </button>

                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => fileRef.current?.click()}
                  className="flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-teal-400 bg-teal-50/50 px-3 py-5 text-center transition hover:bg-teal-50 active:scale-[0.98] disabled:opacity-60"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-100 text-teal-800">
                    {scanning ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
                  </span>
                  <span className="text-sm font-bold leading-tight text-teal-950">
                    {scanning ? 'Reading…' : 'Upload from Gallery'}
                  </span>
                  <span className="text-[11px] text-teal-800/80">Photo or screenshot</span>
                </button>
              </div>
              <p className="text-center text-[11px] text-stone-500">
                GST defaults to 5% if not shown on the bill — you can change it before importing.
              </p>

              {previewUrl && (
                <div className="space-y-2 overflow-hidden rounded-xl border border-[#E6DFD5] bg-white p-2">
                  <div className="flex max-h-48 items-center justify-center overflow-hidden rounded-lg bg-stone-50">
                    <img
                      src={previewUrl}
                      alt="Uploaded bill preview"
                      className="max-h-48 w-full object-contain transition-transform duration-200"
                      style={{ transform: `rotate(${rotationDeg}deg)` }}
                    />
                  </div>
                  {selectedFile && !scanning && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setRotationDeg((r) => (r + 90) % 360)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#DFD7CC] bg-stone-50 px-2.5 text-[11px] font-bold text-stone-700 hover:bg-stone-100"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                        Rotate 90°
                      </button>
                      <button
                        type="button"
                        onClick={() => void runScanOnFile(selectedFile, rotationDeg)}
                        className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg bg-teal-700 px-3 text-[11px] font-bold text-white hover:bg-teal-800"
                      >
                        <ScanLine className="h-3.5 w-3.5" />
                        Re-scan Photo
                      </button>
                    </div>
                  )}
                </div>
              )}

              {scanning && ocrProgress && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-stone-600">
                    <span>Reading your bill…</span>
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums">{ocrProgress.progress}%</span>
                      <button
                        type="button"
                        onClick={handleCancelScan}
                        className="font-bold text-teal-700 hover:underline"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-stone-200">
                    <div
                      className="h-full rounded-full bg-teal-600 transition-all duration-300"
                      style={{ width: `${ocrProgress.progress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === 'paste' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="paste-bill-text" className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  Bill Text
                </label>
                <button
                  type="button"
                  onClick={() => setRawText(SAMPLE_BILL_TEXT)}
                  className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:underline"
                >
                  <Sparkles className="h-3 w-3" />
                  Example
                </button>
              </div>
              <textarea
                id="paste-bill-text"
                rows={7}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  if (scanError) setScanError('');
                }}
                placeholder={'Paste receipt text here:\n2 x Paneer Butter Masala ₹560\nButter Chicken ₹390\nGST ₹55.50'}
                className="w-full rounded-xl border border-[#DFD7CC] bg-white p-3 font-mono text-xs leading-relaxed text-stone-800 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
              <button
                type="button"
                onClick={handleParsePaste}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800"
              >
                <ScanLine className="h-4 w-4" />
                Extract Items &amp; Taxes
              </button>
            </div>
          )}

          {mode === 'quick' && (
            <form onSubmit={handleApplyQuickTotals} className="space-y-3.5">
              <p className="text-xs text-stone-600">
                {hasMixedDiet
                  ? 'Don’t want to list every dish? Just drop in the Veg, Non-Veg, and Shared totals from the bill — GST, fees & discounts still split proportionally!'
                  : 'Just drop in the food bill total to split equally across everyone — GST, fees & discounts still apply proportionally!'}
              </p>

              <div className="space-y-2.5">
                {hasMixedDiet && (
                  <>
                    <div>
                      <label htmlFor="quick-veg" className="mb-1 flex items-center gap-1.5 text-xs font-bold text-green-900">
                        <DietDot tag="veg" size="xs" /> Veg Dishes Total
                      </label>
                      <AmountInput id="quick-veg" currency={currency} ariaLabel="Veg dishes total" valuePaise={quickVegPaise} onChangePaise={setQuickVegPaise} />
                    </div>

                    <div>
                      <label htmlFor="quick-nv" className="mb-1 flex items-center gap-1.5 text-xs font-bold text-red-900">
                        <DietDot tag="non-veg" size="xs" /> Non-Veg Dishes Total
                      </label>
                      <AmountInput id="quick-nv" currency={currency} ariaLabel="Non-Veg dishes total" valuePaise={quickNonVegPaise} onChangePaise={setQuickNonVegPaise} />
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="quick-all" className="mb-1 block text-xs font-bold text-sky-900">
                    {hasMixedDiet ? 'Shared / All Dishes Total (breads, drinks, etc.)' : 'Food Bill Total (Split Equally)'}
                  </label>
                  <AmountInput id="quick-all" currency={currency} ariaLabel="Shared dishes total" valuePaise={quickAllPaise} onChangePaise={setQuickAllPaise} />
                </div>
              </div>

              {existingItemCount > 0 && (
                <label className="flex items-center gap-2 text-xs font-semibold text-stone-600">
                  <input
                    type="checkbox"
                    checked={replaceExisting}
                    onChange={(e) => setReplaceExisting(e.target.checked)}
                    className="h-4 w-4 rounded accent-teal-700"
                  />
                  Replace existing {existingItemCount} item(s)
                </label>
              )}

              <button
                type="submit"
                disabled={totalQuickPaise <= 0}
                className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-50"
              >
                Add Quick Totals ({formatMoney(totalQuickPaise, currency)})
              </button>
            </form>
          )}

          {scanError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <span>{scanError}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="min-w-0 space-y-4">
          {/* Collapsible bill photo reference right inside Review so users can verify prices side-by-side */}
          {previewUrl && (
            <div className="overflow-hidden rounded-xl border border-[#E6DFD5] bg-white">
              <button
                type="button"
                onClick={() => setShowPhotoInReview((v) => !v)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50"
              >
                <span className="flex items-center gap-1.5">
                  {showPhotoInReview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {showPhotoInReview ? 'Hide bill photo' : 'Show bill photo to double-check'}
                </span>
                <span className="text-[11px] font-semibold text-teal-700">
                  {rotationDeg > 0 ? `${rotationDeg}°` : 'Original'}
                </span>
              </button>
              {showPhotoInReview && (
                <div className="border-t border-stone-100 bg-stone-50 p-2">
                  <img
                    src={previewUrl}
                    alt="Original uploaded bill"
                    className="max-h-64 w-full rounded-lg object-contain transition-transform duration-200"
                    style={{ transform: `rotate(${rotationDeg}deg)` }}
                  />
                </div>
              )}
            </div>
          )}

          {/* Top match audit bar */}
          <div
            className={`min-w-0 overflow-hidden rounded-xl border px-3 py-2.5 text-xs ${
              subtotalDiffPaise === 0
                ? 'border-green-200 bg-green-50 text-green-900'
                : subtotalDiffPaise !== null && Math.abs(subtotalDiffPaise) > 0
                  ? 'border-amber-200 bg-amber-50 text-amber-950'
                  : 'border-[#E6DFD5] bg-stone-50 text-stone-700'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
              <span className="flex min-w-0 items-center gap-1.5">
                {subtotalDiffPaise === 0 ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-green-700" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                )}
                <span className="truncate">
                  {includedItems.length} item(s) · Sum {formatMoney(includedItemsSumPaise, currency, { showDecimals: 'always' })}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setReview(null)}
                className="shrink-0 text-xs font-bold text-teal-700 hover:underline"
              >
                Rescan
              </button>
            </div>
            {review.detectedSubtotalPaise !== null && (
              <p className="mt-0.5 text-[11px] opacity-85">
                Bill subtotal detected: {formatMoney(review.detectedSubtotalPaise, currency, { showDecimals: 'always' })}
                {subtotalDiffPaise === 0
                  ? ' (exact match!)'
                  : ` · difference ${formatMoney(subtotalDiffPaise ?? 0, currency, { signed: true, showDecimals: 'always' })}`}
                {review.detectedQtyTotal !== null
                  ? ` · Qty ${includedQtySum}/${review.detectedQtyTotal}${includedQtySum === review.detectedQtyTotal ? ' ✓' : ''}`
                  : ''}
              </p>
            )}
            {gapDiagnosis && gapDiagnosis.kind !== 'ok' && (
              <div className="mt-1.5 space-y-1.5">
                <p className="text-[11px] font-semibold leading-snug text-amber-950">
                  {gapDiagnosis.reason}
                </p>
                {gapDiagnosis.kind === 'missing_items' && gapDiagnosis.missingAmountPaise > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {gapDiagnosis.matchedItemId && gapDiagnosis.matchedNewQty !== null && (
                      <button
                        type="button"
                        onClick={() =>
                          updateItem(gapDiagnosis.matchedItemId!, { qty: gapDiagnosis.matchedNewQty! })
                        }
                        className="rounded-lg border border-amber-400 bg-white px-2 py-1 text-[11px] font-bold text-amber-950 hover:bg-amber-100"
                      >
                        Set Qty {gapDiagnosis.matchedNewQty} on matched dish
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        addBlankReviewItem({
                          name: 'Missed item (check photo)',
                          qty: gapDiagnosis.missingQty || 1,
                          unitPricePaise: gapDiagnosis.missingUnitPaise,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-900 px-2 py-1 text-[11px] font-bold text-white hover:bg-amber-800"
                    >
                      <Plus className="h-3 w-3" />
                      Add missed ({formatMoney(gapDiagnosis.missingUnitPaise, currency, { showDecimals: 'always' })})
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Detected items list */}
          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="min-w-0 truncate text-xs font-bold uppercase tracking-wider text-stone-500">
                Detected Food Items
              </h4>
              <button
                type="button"
                onClick={() => addBlankReviewItem()}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-stone-100 px-2 py-1 text-[11px] font-bold text-stone-700 hover:bg-teal-100 hover:text-teal-900"
              >
                <Plus className="h-3 w-3" /> Add missed
              </button>
            </div>

            {items.length === 0 ? (
              <p className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-3 py-4 text-center text-xs text-stone-500">
                No line items detected. Add missed items manually or click Rescan.
              </p>
            ) : (
              <ul className="space-y-2">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className={`rounded-xl border p-2.5 transition ${
                      !item.included
                        ? 'border-stone-200 bg-stone-50 opacity-55'
                        : item.needsReview
                          ? 'border-amber-400 bg-amber-50/70'
                          : 'border-[#E6DFD5] bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={item.included}
                        onChange={(e) => updateItem(item.id, { included: e.target.checked })}
                        aria-label={`Include ${item.name}`}
                        className="h-4 w-4 shrink-0 rounded accent-teal-700"
                      />
                      {item.serial !== undefined && (
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                            item.needsReview
                              ? 'bg-amber-200 text-amber-950'
                              : 'bg-stone-100 text-stone-500'
                          }`}
                          title={item.needsReview ? 'Missing or auto-recovered from bill numbering' : `Receipt item #${item.serial}`}
                        >
                          #{item.serial}
                        </span>
                      )}
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) => updateItem(item.id, { name: e.target.value })}
                        className="min-w-0 flex-1 rounded-lg border border-transparent bg-stone-50 px-2 py-1 text-xs font-bold text-stone-900 focus:border-teal-500 focus:bg-white focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((it) => it.id !== item.id))}
                        aria-label={`Remove ${item.name}`}
                        className="rounded-lg p-1 text-stone-400 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {item.needsReview && (
                      <div className="mt-1 pl-6 text-[10px] font-semibold text-amber-900">
                        <p>
                          {item.serial !== undefined
                            ? item.unitPricePaise > 0
                              ? `Auto-filled from bill item #${item.serial} — please double-check`
                              : `Item #${item.serial} needs a price — enter it from the bill`
                            : item.unitPricePaise > 0
                              ? 'Pre-filled with the missing amount — enter the dish name from the bill'
                              : 'Enter the missed dish name and price from the bill'}
                        </p>
                        {item.gapHint && (
                          <p className="mt-0.5 truncate font-mono text-[10px] font-normal text-amber-800/80">
                            Found: {item.gapHint}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="mt-2 flex min-w-0 items-center gap-1.5 pl-6">
                      <input
                        type="number"
                        step="any"
                        min="0.1"
                        aria-label={`Quantity for ${item.name}`}
                        value={item.qty}
                        onChange={(e) =>
                          updateItem(item.id, { qty: Math.max(0.1, Number.parseFloat(e.target.value) || 1) })
                        }
                        className="w-12 shrink-0 rounded-lg border border-[#DFD7CC] bg-white px-1.5 py-1.5 text-center text-xs font-bold tabular-nums text-stone-900"
                      />
                      <span className="shrink-0 text-xs text-stone-400">×</span>
                      <div className="min-w-0 flex-1">
                        <AmountInput
                          currency={currency}
                          ariaLabel={`Unit price for ${item.name}`}
                          valuePaise={item.unitPricePaise}
                          onChangePaise={(paise) => updateItem(item.id, { unitPricePaise: paise })}
                          className="py-1.5 text-xs"
                        />
                      </div>
                      <span className="shrink-0 text-right text-xs font-extrabold tabular-nums text-stone-700">
                        {formatMoney(computeItemSubtotalPaise(item.qty, item.unitPricePaise), currency)}
                      </span>
                    </div>

                    {/* One-tap split mode toggle (smart Veg/Non-Veg only when group is mixed) */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-6">
                      {getAvailableAllocationModes(
                        vegAttendeeCount,
                        nonVegAttendeeCount,
                        item.allocation,
                      ).map((tag: AllocationMode) => {
                        const selected = item.allocation === tag;
                        const customCount = item.customAttendeeIds?.length ?? 0;
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => {
                              if (tag === 'custom') {
                                setCustomPickerItemId(item.id);
                              } else {
                                updateItem(item.id, { allocation: tag });
                              }
                            }}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                              selected
                                ? tag === 'veg'
                                  ? 'border-green-600 bg-green-50 text-green-900'
                                  : tag === 'non-veg'
                                    ? 'border-red-600 bg-red-50 text-red-900'
                                    : tag === 'custom'
                                      ? 'border-violet-600 bg-violet-50 text-violet-900'
                                      : 'border-sky-600 bg-sky-50 text-sky-900'
                                : 'border-stone-200 bg-white text-stone-500'
                            }`}
                          >
                            {(tag === 'veg' || tag === 'non-veg') && <DietDot tag={tag} size="xs" />}
                            {tag === 'veg'
                              ? 'Veg'
                              : tag === 'non-veg'
                                ? 'Non-Veg'
                                : tag === 'custom'
                                  ? customCount > 0 && selected
                                    ? `Custom · ${customCount}`
                                    : 'Custom'
                                  : 'Split Equally'}
                          </button>
                        );
                      })}
                      {item.allocation === 'custom' && (item.customAttendeeIds?.length ?? 0) > 0 && (
                        <span className="truncate text-[10px] font-medium text-violet-800">
                          {item.customAttendeeIds!.map((id) => friendsById.get(id)?.name ?? '?').join(', ')}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Detected charges & discounts (GST always shown; defaults to 5% if not on bill) */}
          <div className="space-y-2 rounded-xl border border-[#E6DFD5] bg-stone-50 p-3 text-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              GST, Charges & Offers
            </p>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-semibold text-stone-800">
                  <input
                    type="checkbox"
                    checked={applyTax}
                    onChange={(e) => setApplyTax(e.target.checked)}
                    className="h-4 w-4 rounded accent-teal-700"
                  />
                  Apply GST / Tax
                </label>
                <span className="font-bold tabular-nums">
                  {!applyTax
                    ? formatMoney(0, currency, { showDecimals: 'always' })
                    : taxChoice === 'detected' && review.taxPaise > 0
                      ? formatMoney(review.taxPaise, currency, { showDecimals: 'always' })
                      : formatMoney(
                          Math.round((includedItemsSumPaise * (taxChoice === 'detected' ? 5 : taxChoice)) / 100),
                          currency,
                          { showDecimals: 'always' },
                        )}
                </span>
              </div>
              {applyTax && (
                <div className="flex flex-wrap gap-1.5 pl-6">
                  {review.taxPaise > 0 && (
                    <button
                      type="button"
                      onClick={() => setTaxChoice('detected')}
                      className={`rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                        taxChoice === 'detected'
                          ? 'bg-teal-700 text-white'
                          : 'bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-teal-50'
                      }`}
                    >
                      Bill ({formatMoney(review.taxPaise, currency)})
                    </button>
                  )}
                  {([0, 5, 12, 18] as const).map((pct) => {
                    const active = taxChoice === pct;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setTaxChoice(pct)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                          active
                            ? 'bg-teal-700 text-white'
                            : 'bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-teal-50'
                        }`}
                      >
                        {pct === 0 ? '0%' : `${pct}%`}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

              {review.deliveryFeePaise + review.serviceFeePaise + review.packagingFeePaise > 0 && (
                <label className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-semibold text-stone-800">
                    <input
                      type="checkbox"
                      checked={applyFees}
                      onChange={(e) => setApplyFees(e.target.checked)}
                      className="h-4 w-4 rounded accent-teal-700"
                    />
                    Apply Fees (del/srv/pkg)
                  </span>
                  <span className="font-bold tabular-nums">
                    {formatMoney(
                      review.deliveryFeePaise + review.serviceFeePaise + review.packagingFeePaise,
                      currency,
                      { showDecimals: 'always' },
                    )}
                  </span>
                </label>
              )}

              {discounts.length > 0 && (
                <div className="space-y-1.5 border-t border-stone-200 pt-2">
                  <label className="flex items-center gap-2 font-semibold text-stone-800">
                    <input
                      type="checkbox"
                      checked={applyDiscounts}
                      onChange={(e) => setApplyDiscounts(e.target.checked)}
                      className="h-4 w-4 rounded accent-teal-700"
                    />
                    Apply Detected Discounts ({discounts.length})
                  </label>
                  {applyDiscounts &&
                    discounts.map((d) => (
                      <div key={d.id} className="flex items-center justify-between gap-2 pl-6">
                        <span className="truncate text-[11px] font-medium text-stone-700">{d.label}</span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <select
                            aria-label={`Scope for ${d.label}`}
                            value={d.scope}
                            onChange={(e) =>
                              setDiscounts((prev) =>
                                prev.map((it) =>
                                  it.id === d.id
                                    ? { ...it, scope: e.target.value as DiscountScope }
                                    : it,
                                ),
                              )
                            }
                            className="rounded border border-stone-300 bg-white px-1.5 py-0.5 text-[10px] font-bold"
                          >
                            <option value="all">Whole bill</option>
                            <option value="veg">Veg only</option>
                            <option value="non-veg">NV only</option>
                          </select>
                          <span className="font-bold tabular-nums text-green-700">
                            -{formatMoney(d.amountPaise, currency)}
                          </span>
                        </div>
                      </div>
                    ))}
                </div>
              )}

              {review.roundOffPaise !== 0 && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-stone-600">
                  <span>Bill round-off (reconciled via override)</span>
                  <span className="font-bold tabular-nums">
                    {formatMoney(review.roundOffPaise, currency, { showDecimals: 'always', signed: true })}
                  </span>
                </div>
              )}

              {review.detectedGrandTotalPaise !== null && (
                <label className="flex items-center justify-between gap-2 border-t border-stone-200 pt-2">
                  <span className="flex items-center gap-2 font-semibold text-stone-800">
                    <input
                      type="checkbox"
                      checked={applyOverride}
                      onChange={(e) => setApplyOverride(e.target.checked)}
                      className="h-4 w-4 rounded accent-teal-700"
                    />
                    Lock final paid override
                  </span>
                  <span className="font-bold tabular-nums">
                    {formatMoney(review.detectedGrandTotalPaise, currency, { showDecimals: 'always' })}
                  </span>
                </label>
              )}
          </div>

          {/* Raw OCR text debugger */}
          <button
            type="button"
            onClick={() => setShowRawText((v) => !v)}
            className="text-[11px] font-semibold text-stone-500 hover:text-stone-800 hover:underline"
          >
            {showRawText ? 'Hide raw extracted text' : 'Show raw extracted text'}
          </button>
          {showRawText && (
            <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded-xl border border-stone-200 bg-stone-50 p-2.5 font-mono text-[10px] text-stone-600">
              {rawText}
            </pre>
          )}

          {existingItemCount > 0 && (
            <label className="flex items-center gap-2 text-xs font-semibold text-stone-600">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
                className="h-4 w-4 rounded accent-teal-700"
              />
              Replace existing {existingItemCount} item(s) instead of appending
            </label>
          )}

          <button
            type="button"
            disabled={includedItems.length === 0}
            onClick={handleConfirmImport}
            className="min-h-[48px] w-full rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-50"
          >
            Import {includedItems.length} {includedItems.length === 1 ? 'Item' : 'Items'} to Outing
          </button>
        </div>
      )}
    </ModalSheet>

    <CustomAttendeesModal
      open={customPickerItemId !== null}
      itemName={items.find((it) => it.id === customPickerItemId)?.name ?? ''}
      attendeeIds={attendeeIds}
      friendsById={friendsById}
      initialSelectedIds={
        items.find((it) => it.id === customPickerItemId)?.customAttendeeIds ?? attendeeIds
      }
      initialStrategy={
        items.find((it) => it.id === customPickerItemId)?.customSplitStrategy ?? 'equal'
      }
      initialValues={items.find((it) => it.id === customPickerItemId)?.customSplitValues}
      lineSubtotalPaise={(() => {
        const target = items.find((it) => it.id === customPickerItemId);
        return target ? computeItemSubtotalPaise(target.qty, target.unitPricePaise) : 0;
      })()}
      currency={currency}
      onClose={() => setCustomPickerItemId(null)}
      onConfirm={(selectedIds, strategy: CustomSplitStrategy, values) => {
        if (customPickerItemId) {
          updateItem(customPickerItemId, {
            allocation: 'custom',
            customAttendeeIds: selectedIds,
            customSplitStrategy: strategy,
            customSplitValues: values,
          });
        }
        setCustomPickerItemId(null);
      }}
    />
    </>
  );
}
