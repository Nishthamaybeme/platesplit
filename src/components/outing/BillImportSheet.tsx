import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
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
import {
  getSavedGeminiApiKey,
  parseStructuredBillJson,
  RECEIPT_EXTRACTION_PROMPT,
  saveGeminiApiKey,
  scanReceiptWithGemini,
  testGeminiApiKey,
} from '../../services/geminiBillScanner';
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
  const [mode, setMode] = useState<ImportMode>('upload');
  const serverAiAvailable = isSupabaseConfigured();

  // OCR / Upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [showPhotoInReview, setShowPhotoInReview] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgress | null>(null);
  const [scanError, setScanError] = useState('');
  const [rawText, setRawText] = useState('');
  const [showRawText, setShowRawText] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);

  // Optional Server AI (Supabase Edge) or BYOK Gemini Vision API key
  const [geminiKey, setGeminiKey] = useState<string>(() => getSavedGeminiApiKey());
  const [scanEngine, setScanEngine] = useState<'server' | 'ai' | 'ocr'>(() =>
    isSupabaseConfigured() ? 'server' : getSavedGeminiApiKey() ? 'ai' : 'ocr',
  );
  const [showKeyEditor, setShowKeyEditor] = useState(false);
  const [keyDraft, setKeyDraft] = useState<string>(() => getSavedGeminiApiKey());
  const [keyStatus, setKeyStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingKey, setTestingKey] = useState(false);

  // Review state
  const [review, setReview] = useState<ParsedReceipt | null>(null);
  const [items, setItems] = useState<ParsedBillItem[]>([]);
  const [discounts, setDiscounts] = useState<ParsedDiscount[]>([]);
  const [applyTax, setApplyTax] = useState(true);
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
    setKeyStatus(null);
    setPromptCopied(false);
    onClose();
  };

  const loadParsedIntoReview = (parsed: ParsedReceipt, sourceText: string) => {
    setRawText(sourceText);
    setReview(parsed);
    setItems(parsed.items);
    setDiscounts(parsed.discounts);
    setApplyTax(parsed.taxPaise > 0);
    setApplyFees(parsed.deliveryFeePaise + parsed.serviceFeePaise + parsed.packagingFeePaise > 0);
    setApplyDiscounts(parsed.discounts.length > 0);
    setApplyOverride(parsed.roundOffPaise !== 0 && parsed.detectedGrandTotalPaise !== null);
    setShowPhotoInReview(Boolean(previewUrl));
  };

  const handleSaveGeminiKey = () => {
    const trimmed = keyDraft.trim();
    saveGeminiApiKey(trimmed);
    setGeminiKey(trimmed);
    setScanEngine(trimmed ? 'ai' : 'ocr');
    setShowKeyEditor(false);
    setKeyStatus(null);
    setScanError('');
  };

  const handleTestKey = async () => {
    setTestingKey(true);
    setKeyStatus(null);
    const result = await testGeminiApiKey(keyDraft);
    setKeyStatus({ ok: result.ok, message: result.message });
    setTestingKey(false);
  };

  const handleCopyPromptForAiApp = async () => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(RECEIPT_EXTRACTION_PROMPT);
      } else {
        const el = document.createElement('textarea');
        el.value = RECEIPT_EXTRACTION_PROMPT;
        el.style.position = 'fixed';
        el.style.top = '-9999px';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        el.remove();
      }
      setPromptCopied(true);
      setMode('paste');
      setRawText('');
      setScanError('');
      window.setTimeout(() => setPromptCopied(false), 3500);
    } catch {
      setScanError('Could not copy automatically. Switch to Paste Text after reading your bill.');
    }
  };

  const runScanOnFile = async (file: File, nextRotation: number, engine: 'server' | 'ai' | 'ocr') => {
    setScanError('');
    setScanning(true);

    if (engine === 'server') {
      setOcrProgress({ stage: 'Scanning bill via Server AI (no key needed)…', progress: 45 });
      try {
        const { parsed, rawJson } = await scanReceiptViaSupabaseEdge(file);
        setOcrProgress({ stage: 'Done!', progress: 100 });
        loadParsedIntoReview(parsed, rawJson);
      } catch (err) {
        setScanError(
          err instanceof Error
            ? err.message
            : 'Server AI scan failed. Ensure scan-receipt Edge Function is deployed.',
        );
      } finally {
        setScanning(false);
      }
      return;
    }

    if (engine === 'ai' && geminiKey) {
      setOcrProgress({ stage: 'Reading bill with Gemini Vision AI…', progress: 45 });
      try {
        const { parsed, rawJson } = await scanReceiptWithGemini(file, geminiKey, nextRotation);
        setOcrProgress({ stage: 'Done!', progress: 100 });
        loadParsedIntoReview(parsed, rawJson);
      } catch (err) {
        setScanError(
          err instanceof Error
            ? err.message
            : 'AI bill scan failed. Try On-Device OCR or Copy AI Prompt.',
        );
      } finally {
        setScanning(false);
      }
      return;
    }

    setOcrProgress({ stage: 'Cropping, straightening & enhancing bill…', progress: 5 });

    try {
      const text = await scanReceiptImage(file, (update) => setOcrProgress(update), nextRotation);
      if (!text.trim()) {
        setScanError('Could not read text from this photo. Try rotating, AI Scan, or Copy AI Prompt.');
        setScanning(false);
        return;
      }
      const parsed = parseReceiptText(text);
      loadParsedIntoReview(parsed, text);
    } catch {
      setScanError(
        'On-device OCR failed to load. Check your internet connection for the first-time OCR engine download, or use AI Scan / Paste Text.',
      );
    } finally {
      setScanning(false);
    }
  };

  const handleImageSelected = async (file: File) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const nextUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setRotationDeg(0);
    setPreviewUrl(nextUrl);
    const chosenEngine: 'server' | 'ai' | 'ocr' =
      scanEngine === 'server' && serverAiAvailable
        ? 'server'
        : scanEngine === 'ai' && geminiKey
          ? 'ai'
          : 'ocr';
    await runScanOnFile(file, 0, chosenEngine);
  };

  const handleParsePaste = () => {
    setScanError('');
    if (!rawText.trim()) {
      setScanError('Paste receipt text or a JSON reply from ChatGPT / Gemini first.');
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

  const updateItem = (id: string, patch: Partial<ParsedBillItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const addBlankReviewItem = () => {
    setItems((prev) => [
      ...prev,
      {
        id: createId('scan_i'),
        name: 'New item',
        qty: 1,
        unitPricePaise: 0,
        allocation: 'all',
        included: true,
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
    if (applyTax && review.taxPaise > 0) charges.taxPaise = review.taxPaise;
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
      title={review ? 'Review Scanned Bill' : 'Upload or Scan Bill'}
      subtitle={
        review
          ? 'Verify prices and check Veg / Non-Veg / All tags before importing.'
          : scanEngine === 'ai' && geminiKey && mode === 'upload'
            ? 'Sent directly to Google Gemini with your own key (no PlateSplit backend).'
            : '100% private on-device OCR — your bill photo never leaves your browser.'
      }
    >
      {!review ? (
        <div className="space-y-4">
          {/* Mode selector */}
          <div className="grid grid-cols-3 gap-1 rounded-2xl border border-[#E6DFD5] bg-stone-100 p-1">
            {(
              [
                { id: 'upload', label: 'Photo OCR', Icon: Camera },
                { id: 'paste', label: 'Paste Text', Icon: ClipboardPaste },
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
              {/* Engine toggle: Free On-Device OCR, Server AI (no key if Supabase wired), or BYOK Gemini AI */}
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E6DFD5] bg-stone-50 p-1.5">
                <div className={`grid flex-1 gap-1 ${serverAiAvailable ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <button
                    type="button"
                    onClick={() => setScanEngine('ocr')}
                    className={`rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                      scanEngine === 'ocr'
                        ? 'bg-white text-stone-900 shadow-xs'
                        : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    On-Device
                  </button>
                  {serverAiAvailable && (
                    <button
                      type="button"
                      onClick={() => setScanEngine('server')}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                        scanEngine === 'server'
                          ? 'bg-emerald-700 text-white shadow-xs'
                          : 'text-emerald-800 hover:bg-emerald-50'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      Server AI
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (geminiKey) setScanEngine('ai');
                      else setShowKeyEditor(true);
                    }}
                    className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                      scanEngine === 'ai' && geminiKey
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-teal-800 hover:bg-teal-50'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" />
                    AI {geminiKey ? '✓' : '(Key)'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setKeyDraft(geminiKey);
                    setShowKeyEditor((v) => !v);
                  }}
                  aria-label="Configure Gemini API key"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                </button>
              </div>

              {showKeyEditor && (
                <div className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-xs">
                  <p className="font-bold text-teal-950">
                    Optional: Free Gemini Vision API Key (best for paper bills)
                  </p>
                  <p className="text-[11px] leading-relaxed text-teal-900/80">
                    Tesseract OCR works without a key on crisp screenshots, but hand-held thermal paper bills scan far better with Gemini Vision. Your key stays strictly in your browser&apos;s localStorage (no backend) — get a free key at{' '}
                    <a
                      href="https://aistudio.google.com/apikey"
                      target="_blank"
                      rel="noreferrer"
                      className="font-bold underline"
                    >
                      aistudio.google.com/apikey
                    </a>
                    .
                  </p>
                  <input
                    type="password"
                    value={keyDraft}
                    onChange={(e) => {
                      setKeyDraft(e.target.value);
                      if (keyStatus) setKeyStatus(null);
                    }}
                    placeholder="AIza..."
                    className="w-full rounded-lg border border-teal-300 bg-white px-3 py-2 font-mono text-xs text-stone-900 focus:border-teal-600 focus:outline-none"
                  />
                  {keyStatus && (
                    <p
                      className={`text-[11px] font-semibold ${
                        keyStatus.ok ? 'text-green-800' : 'text-red-700'
                      }`}
                    >
                      {keyStatus.message}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={testingKey || !keyDraft.trim()}
                      onClick={() => void handleTestKey()}
                      className="rounded-lg border border-teal-300 bg-white px-2.5 py-1.5 text-xs font-bold text-teal-800 disabled:opacity-50"
                    >
                      {testingKey ? 'Testing…' : 'Test Key'}
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveGeminiKey}
                      className="flex-1 rounded-lg bg-teal-700 py-1.5 text-xs font-bold text-white"
                    >
                      {keyDraft.trim() ? 'Save & Use AI Scan' : 'Clear Key'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowKeyEditor(false)}
                      className="rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-600"
                    >
                      Close
                    </button>
                  </div>
                </div>
              )}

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

              <button
                type="button"
                disabled={scanning}
                onClick={() => fileRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-teal-400 bg-teal-50/50 px-5 py-7 text-center transition hover:bg-teal-50 disabled:opacity-60"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-sm">
                  {scanning ? <Loader2 className="h-6 w-6 animate-spin" /> : <Upload className="h-6 w-6" />}
                </span>
                <span className="text-sm font-bold text-teal-950">
                  {scanning
                    ? ocrProgress?.stage ?? 'Scanning bill…'
                    : scanEngine === 'ai' && geminiKey
                      ? 'Upload bill photo for AI Vision Scan'
                      : 'Upload bill screenshot or take photo'}
                </span>
                <span className="text-xs text-teal-800/80">
                  {scanEngine === 'ai' && geminiKey
                    ? 'Reads thermal paper bills, Telugu/regional dish names, GST & round-off'
                    : 'Free in-browser OCR — works best on flat, bright screenshots & POS bills'}
                </span>
              </button>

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
                        onClick={() =>
                          void runScanOnFile(
                            selectedFile,
                            rotationDeg,
                            scanEngine === 'server' && serverAiAvailable
                              ? 'server'
                              : scanEngine === 'ai' && geminiKey
                                ? 'ai'
                                : 'ocr',
                          )
                        }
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
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] font-semibold text-stone-600">
                    <span>{ocrProgress.stage}</span>
                    <span className="tabular-nums">{ocrProgress.progress}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-stone-200">
                    <div
                      className="h-full rounded-full bg-teal-600 transition-all duration-200"
                      style={{ width: `${ocrProgress.progress}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-stone-400">
                    First OCR scan downloads the English pack once (~10 MB) and stays cached offline.
                  </p>
                </div>
              )}

              {/* Zero-key high-accuracy fallback via free Gemini/ChatGPT app */}
              {!geminiKey && (
                <div className="rounded-xl border border-[#E6DFD5] bg-stone-50 p-3 text-xs">
                  <p className="font-bold text-stone-900">
                    Getting inaccurate reads on crumpled paper bills?
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-stone-600">
                    Free browser OCR struggles with tilted thermal receipts. Pick the fastest 99% accurate option:
                  </p>
                  <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setShowKeyEditor(true)}
                      className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 text-[11px] font-bold text-white hover:bg-teal-800"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Add Free Gemini Key (1-time)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyPromptForAiApp()}
                      className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#DFD7CC] bg-white px-3 text-[11px] font-bold text-stone-800 hover:bg-stone-100"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy Prompt (ChatGPT / Gemini App)
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === 'paste' && (
            <div className="space-y-3">
              {promptCopied && (
                <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-[11px] font-semibold text-green-900">
                  Prompt copied! Send it with your bill photo to ChatGPT, Gemini, or Claude app, then paste the JSON reply below.
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="paste-bill-text" className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  Bill Text or AI JSON
                </label>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyPromptForAiApp()}
                    className="inline-flex items-center gap-1 text-xs font-bold text-stone-600 hover:underline"
                  >
                    <Copy className="h-3 w-3" />
                    Copy prompt
                  </button>
                  <button
                    type="button"
                    onClick={() => setRawText(SAMPLE_BILL_TEXT)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:underline"
                  >
                    <Sparkles className="h-3 w-3" />
                    Example
                  </button>
                </div>
              </div>
              <textarea
                id="paste-bill-text"
                rows={7}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  if (scanError) setScanError('');
                }}
                placeholder={'Paste receipt text OR JSON from ChatGPT / Gemini app:\n2 x Paneer Butter Masala ₹560\nButter Chicken ₹390\nGST ₹55.50'}
                className="w-full rounded-xl border border-[#DFD7CC] bg-white p-3 font-mono text-xs leading-relaxed text-stone-800 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
              <button
                type="button"
                onClick={handleParsePaste}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800"
              >
                <ScanLine className="h-4 w-4" />
                Parse Items & Taxes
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
            {(subtotalDiffPaise !== null && subtotalDiffPaise !== 0) ||
            (review.detectedQtyTotal !== null && includedQtySum !== review.detectedQtyTotal) ||
            review.missingSerials.length > 0 ? (
              <p className="mt-1 text-[11px] font-semibold text-amber-900">
                {review.missingSerials.length > 0
                  ? `Bill numbering skipped item #${review.missingSerials.join(', #')}! `
                  : ''}
                Looks like Tesseract missed or misread a line — tap &ldquo;Add missed&rdquo; below, or use{' '}
                <strong>AI Scan (Key)</strong> on Photo OCR for ~99% accuracy on paper receipts.
              </p>
            ) : null}
          </div>

          {/* Detected items list */}
          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="min-w-0 truncate text-xs font-bold uppercase tracking-wider text-stone-500">
                Detected Food Items
              </h4>
              <button
                type="button"
                onClick={addBlankReviewItem}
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
                          {item.unitPricePaise > 0
                            ? `Auto-recovered from bill serial #${item.serial} & subtotal gap — please double-check`
                            : `Bill serial #${item.serial} was missed by OCR — enter price from bill`}
                        </p>
                        {item.gapHint && (
                          <p className="mt-0.5 truncate font-mono text-[10px] font-normal text-amber-800/80">
                            OCR saw: {item.gapHint}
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

          {/* Detected charges & discounts */}
          {(review.taxPaise > 0 ||
            review.deliveryFeePaise + review.serviceFeePaise + review.packagingFeePaise > 0 ||
            discounts.length > 0 ||
            review.detectedGrandTotalPaise !== null) && (
            <div className="space-y-2 rounded-xl border border-[#E6DFD5] bg-stone-50 p-3 text-xs">
              <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                Detected Charges & Offers
              </p>

              {review.taxPaise > 0 && (
                <label className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-semibold text-stone-800">
                    <input
                      type="checkbox"
                      checked={applyTax}
                      onChange={(e) => setApplyTax(e.target.checked)}
                      className="h-4 w-4 rounded accent-teal-700"
                    />
                    Apply GST / Tax
                  </span>
                  <span className="font-bold tabular-nums">{formatMoney(review.taxPaise, currency, { showDecimals: 'always' })}</span>
                </label>
              )}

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
          )}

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
