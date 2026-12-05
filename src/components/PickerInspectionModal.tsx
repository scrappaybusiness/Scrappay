import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  ImagePlus,
  Trash2,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Scale,
  Package,
  ShieldCheck,
  X,
  UploadCloud,
  RefreshCw,
  FileText
} from 'lucide-react';
import type { Language, PickupBooking, FirebaseUser } from '../App';
import {
  SCRAP_INSPECTION_CATEGORIES,
  SCRAP_CATEGORY_METADATA,
  type ScrapInspectionCategory,
  type ScrapInspectionRecord,
  type ScrapRateConfig
} from '../types/assignment';
import { subscribeAuthoritativeScrapRates } from '../services/walletWithdrawalService';
import {
  markPickerArrivedAtLocation,
  uploadInspectionPhotoToStorage,
  submitScrapInspectionWorkflow,
  declareScrapCollectedWorkflow,
  getPickupInspectionRecords
} from '../services/pickupWorkflowService';

interface LocalPhotoItem {
  id: string;
  file: File;
  previewUrl: string;
  uploadedUrl?: string;
  storagePath?: string;
}

interface PickerInspectionModalProps {
  lang: Language;
  isOpen: boolean;
  pickup: PickupBooking | null;
  currentUser: FirebaseUser;
  onClose: () => void;
  onWorkflowUpdated?: () => void;
}

const CONDITION_OPTIONS = [
  'Clean & Sorted',
  'Standard Household Mix',
  'Industrial / Heavy Scrap',
  'Damp / Requires Sorting'
];

function inferInitialCategory(itemsStr: string | undefined): ScrapInspectionCategory {
  const txt = (itemsStr || '').toLowerCase();
  if (txt.includes('air conditioner') || txt.includes('split ac') || /\bac\b/.test(txt)) return 'Air Conditioner';
  if (txt.includes('refrigerator') || txt.includes('fridge')) return 'Refrigerator';
  if (txt.includes('ceiling fan') || txt.includes('fan')) return 'Ceiling Fan';
  if (txt.includes('microwave')) return 'Microwave Oven';
  if (txt.includes('two-wheeler') || txt.includes('scooter') || txt.includes('bike')) return 'Two-Wheeler Scrap';
  if (txt.includes('battery')) return 'Battery';
  if (txt.includes('brass')) return 'Brass';
  if (txt.includes('hdpe') || txt.includes('bucket') || txt.includes('crate')) return 'HDPE Plastic';
  if (txt.includes('copper')) return 'Copper';
  if (txt.includes('alum')) return 'Aluminium';
  if (txt.includes('steel')) return 'Steel';
  if (txt.includes('iron') || txt.includes('loha')) return 'Iron';
  if (txt.includes('cardboard') || txt.includes('carton')) return 'Cardboard';
  if (txt.includes('paper') || txt.includes('book') || txt.includes('newspaper')) return 'Paper';
  if (txt.includes('plastic') || txt.includes('pet')) return 'Plastic';
  if (txt.includes('ewaste') || txt.includes('e-waste') || txt.includes('cpu') || txt.includes('motherboard') || txt.includes('laptop')) return 'E-waste';
  return 'Other';
}

export const PickerInspectionModal: React.FC<PickerInspectionModalProps> = ({
  lang,
  isOpen,
  pickup,
  currentUser,
  onClose,
  onWorkflowUpdated
}) => {
  const [authoritativeRates, setAuthoritativeRates] = useState<ScrapRateConfig[]>([]);
  const [category, setCategory] = useState<ScrapInspectionCategory>('Plastic');
  const [actualWeightKg, setActualWeightKg] = useState<string>('10');
  const [quantityCount, setQuantityCount] = useState<string>('1');
  const [condition, setCondition] = useState<string>(CONDITION_OPTIONS[0]);
  const [notes, setNotes] = useState<string>('');

  const [photos, setPhotos] = useState<LocalPhotoItem[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [existingInspection, setExistingInspection] = useState<ScrapInspectionRecord | null>(null);
  const [confirmCollectOpen, setConfirmCollectOpen] = useState<boolean>(false);
  const [localStatus, setLocalStatus] = useState<PickupBooking['status']>('accepted');

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = subscribeAuthoritativeScrapRates(setAuthoritativeRates, 'picker');
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!isOpen || !pickup) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setConfirmCollectOpen(false);
    setLocalStatus(pickup.status);
    setCategory(inferInitialCategory(pickup.items));
    const parsedEst = parseFloat(String(pickup.estimatedWeight || '').replace(/[^0-9.]/g, ''));
    setActualWeightKg(!Number.isNaN(parsedEst) && parsedEst > 0 ? String(parsedEst) : '10');
    setNotes('');
    setPhotos([]);
    setExistingInspection(null);

    void getPickupInspectionRecords(pickup.id).then((records) => {
      if (records.length > 0) {
        const latest = records[0];
        setExistingInspection(latest);
        setCategory(latest.category);
        setActualWeightKg(String(latest.actualWeightKg));
        setQuantityCount(String(latest.quantityCount || 1));
        setCondition(latest.condition || CONDITION_OPTIONS[0]);
        setNotes(latest.notes || '');
      }
    });
  }, [isOpen, pickup?.id]);

  if (!isOpen || !pickup) return null;

  const rateObj = authoritativeRates.find((r) => r.category === category);
  const unitLabel = SCRAP_CATEGORY_METADATA[category]?.unit || 'kg';
  const approvedRatePerKg = rateObj?.pricePerKg ?? 20;
  const parsedWeight = parseFloat(actualWeightKg);
  const validWeight = !Number.isNaN(parsedWeight) && parsedWeight > 0 ? parsedWeight : 0;
  const parsedQty = Math.max(1, parseInt(quantityCount, 10) || 1);
  const baseValue = Math.round((unitLabel === 'piece' ? parsedQty : validWeight) * approvedRatePerKg);
  const promoBonus = pickup.promoApplied === 'FIRST10_EXTRA' ? Math.round(baseValue * 0.1) : 0;
  const calculatedTotal = baseValue + promoBonus;

  const canInspect = ['arrived', 'inspection_submitted'].includes(localStatus);
  const canConfirmCollected = localStatus === 'inspection_submitted' || Boolean(existingInspection);

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const additions: LocalPhotoItem[] = [];
    Array.from(fileList).forEach((file, idx) => {
      if (!file.type.startsWith('image/')) return;
      const previewUrl = URL.createObjectURL(file);
      additions.push({
        id: `ph_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        file,
        previewUrl
      });
    });

    setPhotos((prev) => [...prev, ...additions].slice(0, 6));
    e.target.value = '';
  };

  const handleRemovePhoto = (id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleMarkArrived = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsProcessing(true);
    try {
      await markPickerArrivedAtLocation(
        pickup.id,
        currentUser.uid,
        currentUser.displayName || 'Picker Partner'
      );
      setLocalStatus('arrived');
      setSuccessMsg(
        lang === 'hi'
          ? 'आगमन दर्ज हो गया! अब कबाड़ की फोटो लें और निरीक्षण विवरण भरें।'
          : 'Arrival recorded! Camera and scrap inspection workflow unlocked.'
      );
      onWorkflowUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not record arrival.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSubmitInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!canInspect) {
      setErrorMsg(
        lang === 'hi'
          ? 'निरीक्षण से पहले "I HAVE ARRIVED" पर क्लिक करें।'
          : 'Please click "I HAVE ARRIVED" at the doorstep before submitting inspection.'
      );
      return;
    }

    if (photos.length === 0 && (!existingInspection || existingInspection.photoUrls.length === 0)) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया कबाड़ की कम से कम एक फोटो कैप्चर या अपलोड करें।'
          : 'Please capture or upload at least one photograph of the scrap before submitting.'
      );
      return;
    }

    if (validWeight <= 0) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया 0 से अधिक वास्तविक वजन (kg) दर्ज करें।'
          : 'Actual weight must be greater than 0 kg.'
      );
      return;
    }

    setIsProcessing(true);
    setUploadProgress(5);

    try {
      const photoUrls: string[] = [...(existingInspection?.photoUrls || [])];
      const storagePaths: string[] = [...(existingInspection?.storagePaths || [])];

      for (let i = 0; i < photos.length; i++) {
        const item = photos[i];
        if (item.uploadedUrl && item.storagePath) {
          photoUrls.push(item.uploadedUrl);
          storagePaths.push(item.storagePath);
          continue;
        }
        const uploaded = await uploadInspectionPhotoToStorage(pickup.id, item.file, i, (pct) => {
          const overall = Math.round(((i + pct / 100) / Math.max(photos.length, 1)) * 100);
          setUploadProgress(overall);
        });
        photoUrls.push(uploaded.downloadUrl);
        storagePaths.push(uploaded.storagePath);
      }

      const saved = await submitScrapInspectionWorkflow({
        pickupId: pickup.id,
        pickerUid: currentUser.uid,
        pickerName: currentUser.displayName || 'Picker Partner',
        category,
        actualWeightKg: validWeight,
        quantityCount: Math.max(1, parseInt(quantityCount, 10) || 1),
        condition,
        approvedRatePerKg,
        promoApplied: pickup.promoApplied,
        photoUrls,
        storagePaths,
        notes
      });

      setExistingInspection(saved);
      setLocalStatus('inspection_submitted');
      setPhotos([]);
      setUploadProgress(100);
      setSuccessMsg(
        lang === 'hi'
          ? 'निरीक्षण व फ़ोटो सफलतापूर्वक जमा! अब "SCRAP COLLECTED" की पुष्टि करें।'
          : 'Inspection & photos submitted! Customer notified. Click SCRAP COLLECTED after loading.'
      );
      onWorkflowUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to upload photos or submit inspection.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfirmCollected = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsProcessing(true);
    try {
      await declareScrapCollectedWorkflow(pickup.id, currentUser.uid);
      setLocalStatus('awaiting_customer_confirmation');
      setConfirmCollectOpen(false);
      setSuccessMsg(
        lang === 'hi'
          ? 'संग्रहण दर्ज हो गया! ग्राहक की पुष्टि के बाद उनके वॉलेट में राशि स्वतः क्रेडिट होगी।'
          : 'Collection declared! Customer has been notified to review & confirm collection before wallet credit.'
      );
      onWorkflowUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not declare scrap collected.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-xs overflow-y-auto">
      <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-2xl w-full p-5 sm:p-6 text-white shadow-2xl space-y-5 my-auto max-h-[94vh] overflow-y-auto">
        
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black font-display text-white">
                {lang === 'hi' ? 'डोरस्टेप निरीक्षण व फोटो अपलोड' : 'Doorstep Scrap Inspection & Collection'}
              </h3>
              <p className="text-xs text-slate-400 font-mono">
                #{pickup.id} • {pickup.customerName || 'Customer'} • Status:{' '}
                <span className="text-amber-400 font-bold uppercase">{localStatus}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Error / Success Banners */}
        {errorMsg && (
          <div className="p-3 rounded-2xl bg-rose-950/70 border border-rose-500/60 text-rose-200 text-xs font-bold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div className="p-3 rounded-2xl bg-emerald-950/70 border border-emerald-500/60 text-emerald-200 text-xs font-bold flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* PART 3: Arrival Gate */}
        {localStatus === 'accepted' && (
          <div className="p-5 rounded-3xl bg-slate-950 border border-amber-500/40 space-y-3 text-center">
            <h4 className="text-sm font-black text-white">
              {lang === 'hi' ? 'क्या आप ग्राहक के दरवाजे पर पहुंच गए हैं?' : 'Have You Reached the Customer Location?'}
            </h4>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              {lang === 'hi'
                ? 'कबाड़ की फोटो खींचने और वजन दर्ज करने के लिए पहले अपने आगमन की पुष्टि करें।'
                : 'Tap I HAVE ARRIVED once at the doorstep to timestamp arrival, notify the customer, and unlock scrap photography.'}
            </p>
            <button
              type="button"
              onClick={handleMarkArrived}
              disabled={isProcessing}
              className="px-6 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs uppercase tracking-wider inline-flex items-center gap-2 shadow-lg cursor-pointer disabled:opacity-60"
            >
              {isProcessing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              <span>{lang === 'hi' ? 'मैं पहुँच गया हूँ (I HAVE ARRIVED)' : 'I HAVE ARRIVED'}</span>
            </button>
          </div>
        )}

        {/* Awaiting Customer Confirmation State */}
        {localStatus === 'awaiting_customer_confirmation' && (
          <div className="p-5 rounded-3xl bg-emerald-950/40 border border-emerald-500/50 space-y-2 text-center">
            <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
            <h4 className="text-sm font-black text-emerald-200">
              {lang === 'hi' ? 'ग्राहक पुष्टि की प्रतीक्षा है' : 'Awaiting Customer Confirmation'}
            </h4>
            <p className="text-xs text-slate-300 max-w-md mx-auto">
              {lang === 'hi'
                ? 'ग्राहक को कबाड़ की फोटो व राशि भेज दी गई है। उनकी पुष्टि के बाद ही वॉलेट क्रेडिट होगा।'
                : 'Inspection photos and weight breakdown have been sent to the customer. Wallet credit executes automatically upon their confirmation.'}
            </p>
          </div>
        )}

        {/* PART 4: Photography + Admin-Controlled Rate Inspection Form */}
        {canInspect && (
          <form onSubmit={handleSubmitInspection} className="space-y-4 text-xs">
            
            {/* Camera & Gallery Upload Box */}
            <div className="p-4 rounded-3xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-black text-white text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-amber-400" />
                    <span>{lang === 'hi' ? 'कबाड़ की तस्वीरें लें / अपलोड करें *' : 'Scrap Photographs (Required) *'}</span>
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {lang === 'hi'
                      ? 'कैमरा खोलें या गैलरी से 1–6 फोटो चुनें। सबमिट करने से पहले पूर्वावलोकन करें या बदलें।'
                      : 'Capture live camera photos or pick images. Preview, retake, or remove before submission.'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {/* Direct Mobile Camera Input */}
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    multiple
                    onChange={handleFilesSelected}
                    className="hidden"
                  />
                  {/* Gallery File Picker */}
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleFilesSelected}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'कैमरा खोलें' : 'Open Camera'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs border border-slate-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{lang === 'hi' ? 'गैलरी' : 'Upload'}</span>
                  </button>
                </div>
              </div>

              {/* Previously Uploaded Storage Photos */}
              {existingInspection && existingInspection.photoUrls.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-emerald-400">
                    Uploaded Inspection Photos ({existingInspection.photoUrls.length})
                  </span>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {existingInspection.photoUrls.map((url, idx) => (
                      <a
                        key={url + idx}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="relative aspect-square rounded-xl overflow-hidden border border-emerald-500/40 bg-slate-900"
                      >
                        <img src={url} alt={`Scrap inspection ${idx + 1}`} className="w-full h-full object-cover" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* New Local Photo Previews */}
              {photos.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                  {photos.map((ph, idx) => (
                    <div
                      key={ph.id}
                      className="relative rounded-2xl overflow-hidden border border-slate-700 bg-slate-900 aspect-square group"
                    >
                      <img src={ph.previewUrl} alt={`Preview ${idx + 1}`} className="w-full h-full object-cover" />
                      <div className="absolute inset-x-0 bottom-0 p-1.5 bg-slate-950/80 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            handleRemovePhoto(ph.id);
                            cameraInputRef.current?.click();
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-amber-300 flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Retake</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemovePhoto(ph.id)}
                          className="p-1 rounded-lg bg-rose-950 hover:bg-rose-800 text-rose-300 cursor-pointer"
                          title="Remove photo"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                !existingInspection?.photoUrls?.length && (
                  <div className="p-4 rounded-2xl border border-dashed border-slate-700 text-center text-[11px] text-slate-400">
                    {lang === 'hi'
                      ? 'अभी कोई फोटो नहीं चुनी गई। मोबाइल कैमरा खोलने के लिए ऊपर "Open Camera" दबाएँ।'
                      : 'No scrap photos captured yet. Tap "Open Camera" or "Upload" above.'}
                  </div>
                )
              )}
            </div>

            {/* Category, Weight, Quantity, Condition */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase mb-1">
                  {lang === 'hi' ? 'कबाड़ श्रेणी *' : 'Scrap Category *'}
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ScrapInspectionCategory)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-bold focus:border-amber-500 focus:outline-none"
                >
                  {SCRAP_INSPECTION_CATEGORIES.map((cat) => {
                    const r = authoritativeRates.find((item) => item.category === cat);
                    const u = SCRAP_CATEGORY_METADATA[cat]?.unit || 'kg';
                    return (
                      <option key={cat} value={cat}>
                        {cat} — ₹{r?.pricePerKg ?? 20}/{u} (Admin Rate)
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase mb-1 flex items-center justify-between">
                  <span>
                    {lang === 'hi'
                      ? 'स्वीकृत दर (एडमिन नियंत्रित)'
                      : `Approved Rate / ${unitLabel} (Locked)`}
                  </span>
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                </label>
                <div className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/60 border border-emerald-500/40 text-emerald-300 font-mono font-black">
                  ₹{approvedRatePerKg} / {unitLabel}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase mb-1">
                  {lang === 'hi' ? 'वास्तविक वजन (kg) *' : 'Actual Weight (kg) *'}
                </label>
                <input
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={actualWeightKg}
                  onChange={(e) => setActualWeightKg(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono font-bold focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase mb-1">
                  {lang === 'hi' ? 'आइटम की संख्या / मात्रा' : 'Quantity / Item Count'}
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={quantityCount}
                  onChange={(e) => setQuantityCount(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono font-bold focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase mb-1">
                  {lang === 'hi' ? 'कबाड़ की स्थिति / गुणवत्ता' : 'Condition / Quality'}
                </label>
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-bold focus:border-amber-500 focus:outline-none"
                >
                  {CONDITION_OPTIONS.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase mb-1">
                  {lang === 'hi' ? 'निरीक्षण नोट (वैकल्पिक)' : 'Optional Inspection Notes'}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={lang === 'hi' ? 'अतिरिक्त विवरण...' : 'Scale reading note or item details...'}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Live Authoritative Valuation Box */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5">
              <div className="flex justify-between text-slate-400">
                <span>{lang === 'hi' ? 'आधार राशि:' : 'Calculated Base (' + validWeight + ' kg × ₹' + approvedRatePerKg + '):'}</span>
                <span className="font-mono font-bold text-white">₹{baseValue}</span>
              </div>
              {promoBonus > 0 && (
                <div className="flex justify-between text-emerald-400">
                  <span>First-Order 10% Extra Bonus:</span>
                  <span className="font-mono font-bold">+₹{promoBonus}</span>
                </div>
              )}
              <div className="flex justify-between items-baseline pt-2 border-t border-slate-800">
                <span className="font-black text-white uppercase tracking-wide">
                  {lang === 'hi' ? 'कुल अनुमानित मूल्य:' : 'Total Estimated Value:'}
                </span>
                <span className="text-2xl font-black font-mono text-emerald-400">₹{calculatedTotal}</span>
              </div>
            </div>

            {isProcessing && uploadProgress > 0 && uploadProgress < 100 && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-amber-300 font-bold">
                  <span>Uploading inspection photos...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full bg-amber-500 transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="submit"
                disabled={isProcessing}
                className="flex-1 py-3 px-4 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg cursor-pointer disabled:opacity-60"
              >
                {isProcessing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}
                <span>
                  {existingInspection
                    ? (lang === 'hi' ? 'निरीक्षण अपडेट करें' : 'Update Inspection & Photos')
                    : (lang === 'hi' ? 'निरीक्षण और फोटो जमा करें' : 'Submit Inspection & Photos')}
                </span>
              </button>

              {/* PART 5A: SCRAP COLLECTED button unlocked strictly after inspection submission */}
              {canConfirmCollected && (
                <button
                  type="button"
                  onClick={() => setConfirmCollectOpen(true)}
                  disabled={isProcessing}
                  className="flex-1 py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg cursor-pointer disabled:opacity-60"
                >
                  <Package className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'कबाड़ एकत्रित (SCRAP COLLECTED)' : 'SCRAP COLLECTED'}</span>
                </button>
              )}
            </div>
          </form>
        )}

        {/* Explicit Collection Declaration Confirmation Prompt */}
        {confirmCollectOpen && (
          <div className="p-4 rounded-2xl bg-amber-950/60 border border-amber-500/60 space-y-3">
            <h4 className="text-sm font-black text-amber-300 flex items-center gap-2">
              <Scale className="w-4 h-4" />
              <span>{lang === 'hi' ? 'संग्रहण की पुष्टि करें' : 'Confirm Scrap Collection Handover?'}</span>
            </h4>
            <p className="text-xs text-slate-200 leading-relaxed">
              {lang === 'hi'
                ? `क्या आपने #${pickup.id} से ${validWeight} kg ${category} (₹${calculatedTotal}) एकत्रित कर लिया है? ग्राहक को समीक्षा व पुष्टि के लिए नोटिफिकेशन भेजा जाएगा।`
                : `Confirm you have physically collected ${validWeight} kg of ${category} (₹${calculatedTotal}) for pickup #${pickup.id}. The customer will be notified to confirm before wallet payout.`}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmCollectOpen(false)}
                className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleConfirmCollected}
                disabled={isProcessing}
                className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs cursor-pointer disabled:opacity-60"
              >
                {isProcessing
                  ? (lang === 'hi' ? 'सहेजा जा रहा है...' : 'Confirming...')
                  : (lang === 'hi' ? 'हाँ, संग्रहण कन्फर्म करें' : 'Yes, Confirm Scrap Collected')}
              </button>
            </div>
          </div>
        )}

      </div>
    </div>
  );
};
