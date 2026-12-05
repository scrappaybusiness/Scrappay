import React, { useState, useEffect } from 'react';
import {
  MapPin,
  Navigation,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  Clock,
  Package,
  RefreshCw,
  X,
  ShieldCheck,
  Plus,
  Home,
  Settings
} from 'lucide-react';
import type { Language, FirebaseUser, PickupBooking, ScrapRate } from '../App';
import type { SavedAddress, ServiceArea } from '../types/assignment';
import { auth } from '../firebase';
import { savePickupToFirestore } from '../services/firestoreService';
import {
  getServiceAreas,
  processPickupAssignment
} from '../services/areaAssignmentService';
import { detectServiceAreaByCoords } from '../utils/geoPolygon';

interface CustomerPickupModalProps {
  lang: Language;
  isOpen: boolean;
  onClose: () => void;
  rates: ScrapRate[];
  currentUser: FirebaseUser | null;
  savedAddresses: SavedAddress[];
  lastUsedAddressId: string | null;
  onSelectAddressAsLastUsed: (addressId: string) => void;
  onOpenSettingsAddresses: () => void;
  isFirstOrderEligible?: boolean;
  onBookingSuccess: (booking: PickupBooking, message: string) => void;
}

function matchAddressToServiceArea(
  addr: SavedAddress,
  areas: ServiceArea[]
): ServiceArea | undefined {
  const activeAreas = areas.filter((a) => a.active);
  if (activeAreas.length === 0) return undefined;

  // 1. Explicit areaId stored on the saved address
  if (addr.areaId) {
    const byId = activeAreas.find((a) => a.id === addr.areaId);
    if (byId) return byId;
  }

  // 2. For Live GPS addresses, match strictly via polygon coordinates (avoid false shared-pincode mismatch)
  if (addr.mode === 'live' && addr.gpsCoordinates) {
    const byCoords = detectServiceAreaByCoords(addr.gpsCoordinates, activeAreas);
    if (byCoords) return byCoords;
    return undefined;
  }

  // 3. For Manual addresses, match by area name / street mention first, then unique pincode, then city
  const fullText = `${addr.streetAddress || ''} ${addr.landmark || ''}`.toLowerCase();
  const addrCity = (addr.city || '').trim().toLowerCase();
  const addrPin = (addr.pincode || '').trim();

  const byAreaName = activeAreas.find((a) => {
    const areaNameLower = (a.areaName || '').trim().toLowerCase();
    const cityMatches = !addrCity || !a.city || a.city.toLowerCase() === addrCity;
    return areaNameLower.length > 0 && cityMatches && fullText.includes(areaNameLower);
  });
  if (byAreaName) return byAreaName;

  if (addrPin) {
    const pinMatches = activeAreas.filter((a) => (a.pincode || '').trim() === addrPin);
    if (pinMatches.length === 1) return pinMatches[0];
    if (pinMatches.length > 1) {
      const streetMatchedInPin = pinMatches.find(
        (a) => a.street && fullText.includes(a.street.toLowerCase().split(',')[0].trim())
      );
      if (streetMatchedInPin) return streetMatchedInPin;
      // Multiple areas share this PIN and user didn't name one: return first active area in same city/PIN
      return pinMatches[0];
    }
  }

  if (addrCity) {
    return activeAreas.find((a) => (a.city || '').trim().toLowerCase() === addrCity);
  }

  return undefined;
}

export const CustomerPickupModal: React.FC<CustomerPickupModalProps> = ({
  lang,
  isOpen,
  onClose,
  rates,
  currentUser,
  savedAddresses,
  lastUsedAddressId,
  onSelectAddressAsLastUsed,
  onOpenSettingsAddresses,
  isFirstOrderEligible = false,
  onBookingSuccess
}) => {
  const [selectedItemId, setSelectedItemId] = useState<string>(rates[0]?.id || '1');
  const [estimatedKg, setEstimatedKg] = useState<string>('15');
  const [bookingDate, setBookingDate] = useState<string>('Today');
  const [bookingSlot, setBookingSlot] = useState<string>('Morning (9:00 AM - 1:00 PM)');

  // Selected saved address (defaults to last-used address)
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [serviceAreas, setServiceAreas] = useState<ServiceArea[]>([]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Refresh configured service areas every time modal opens so newly added Admin areas take effect immediately
  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;
    getServiceAreas().then((areas) => {
      if (isMounted) {
        setServiceAreas(areas);
      }
    });
    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  // Automatically default to the last time used address whenever the modal opens or addresses update
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    if (savedAddresses.length === 0) {
      setSelectedAddressId('');
      return;
    }
    const lastUsedMatch = lastUsedAddressId
      ? savedAddresses.find((a) => a.id === lastUsedAddressId)
      : undefined;
    if (lastUsedMatch) {
      setSelectedAddressId(lastUsedMatch.id);
    } else {
      setSelectedAddressId(savedAddresses[0].id);
    }
  }, [isOpen, savedAddresses, lastUsedAddressId]);

  if (!isOpen) return null;

  const selectedAddress = savedAddresses.find((a) => a.id === selectedAddressId) || null;
  const selectedRateItem = rates.find((r) => r.id === selectedItemId) || rates[0];
  const parsedQty = parseFloat(estimatedKg);
  const qtyValid = !Number.isNaN(parsedQty) && parsedQty > 0;
  const displayQty = qtyValid ? parsedQty : 0;
  const unitType = selectedRateItem?.unit === 'piece' ? 'piece' : 'kg';
  const unitLabel =
    unitType === 'piece'
      ? (lang === 'hi' ? 'पीस' : 'pieces')
      : 'kg';
  const baseEstimatedPayout = Math.round((selectedRateItem ? selectedRateItem.rate : 30) * displayQty);
  const firstOrderBonusAmount = isFirstOrderEligible ? Math.round(baseEstimatedPayout * 0.1) : 0;
  const estimatedPayout = baseEstimatedPayout + firstOrderBonusAmount;
  const previewMatchedArea = selectedAddress
    ? matchAddressToServiceArea(selectedAddress, serviceAreas)
    : undefined;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedAddress) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया पहले सेटिंग्स में जाकर अपना पता जोड़ें और चुनें।'
          : 'Please add and select a saved pickup address from Settings first.'
      );
      return;
    }

    if (!qtyValid) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया 0 से अधिक वैध मात्रा / वजन दर्ज करें।'
          : 'Please enter a valid quantity greater than 0.'
      );
      return;
    }

    setIsSubmitting(true);

    try {
      // Ensure latest areas are loaded before computing assignment
      const latestAreas = serviceAreas.length > 0 ? serviceAreas : await getServiceAreas();
      if (serviceAreas.length === 0 && latestAreas.length > 0) {
        setServiceAreas(latestAreas);
      }

      // Remember this chosen address as the default for next time
      onSelectAddressAsLastUsed(selectedAddress.id);

      const bookingId = `SP-${Math.floor(1000 + Math.random() * 9000)}-${Date.now().toString().slice(-3)}`;
      const customerUid = auth.currentUser?.uid || currentUser?.uid || 'guest_user';
      const customerName = currentUser?.displayName || auth.currentUser?.displayName || 'ScrapPay Member';
      const customerPhone = currentUser?.phone || currentUser?.email || auth.currentUser?.email || '';

      const formattedFullAddress = [
        selectedAddress.streetAddress,
        selectedAddress.city,
        selectedAddress.state,
        selectedAddress.pincode
      ]
        .filter(Boolean)
        .join(', ');

      const matchedArea = matchAddressToServiceArea(selectedAddress, latestAreas);
      const nowIso = new Date().toISOString();

      const safeZoneHint = matchedArea?.areaName
        ? `${matchedArea.areaName}${matchedArea.city ? ` (${matchedArea.city})` : ''}`
        : [
            selectedAddress.city,
            selectedAddress.state,
            selectedAddress.pincode ? `PIN ${selectedAddress.pincode}` : ''
          ]
            .filter(Boolean)
            .join(', ') || 'Doorstep Service Zone';

      const rawBooking: Partial<PickupBooking> = {
        id: bookingId,
        items: `${lang === 'hi' ? selectedRateItem?.nameHi : selectedRateItem?.nameEn} (${displayQty} ${unitLabel})`,
        scrapCategories: [selectedRateItem?.nameEn || 'Scrap'],
        estimatedWeight: `${displayQty} ${unitLabel}`,
        redactedLocationHint: safeZoneHint,
        address: formattedFullAddress || selectedAddress.streetAddress,
        landmark: selectedAddress.landmark || '',
        date: bookingDate,
        slot: bookingSlot,
        etaMinutes: 25,
        totalPayout: estimatedPayout,
        ...(isFirstOrderEligible
          ? {
              promoApplied: 'FIRST10_EXTRA',
              promoBonusAmount: firstOrderBonusAmount
            }
          : {}),
        useGpsForPicker: Boolean(selectedAddress.mode === 'live' && selectedAddress.gpsCoordinates),
        createdAt: nowIso,
        scheduledAt: nowIso
      };

      if (selectedAddress.mode === 'live' && selectedAddress.gpsCoordinates) {
        rawBooking.gpsCoordinates = selectedAddress.gpsCoordinates;
      }
      if (matchedArea?.id || selectedAddress.areaId) {
        rawBooking.selectedAreaId = matchedArea?.id || selectedAddress.areaId;
      }

      const { updatedBooking, assignmentMessage } = await processPickupAssignment(
        rawBooking,
        customerUid,
        customerName,
        customerPhone
      );

      const finalBooking: PickupBooking = {
        ...rawBooking,
        ...updatedBooking,
        id: bookingId,
        customerUid,
        customerName,
        customerPhone,
        address: rawBooking.address || selectedAddress.streetAddress,
        landmark: rawBooking.landmark || '',
        date: bookingDate,
        slot: bookingSlot,
        items: rawBooking.items || 'Scrap Pickup',
        estimatedWeight: rawBooking.estimatedWeight || `${displayQty} ${unitLabel}`,
        totalPayout: estimatedPayout
      } as PickupBooking;

      // Persist full booking document to Cloud Firestore /pickups/{bookingId}
      const savedToCloud = await savePickupToFirestore(finalBooking, customerUid);
      if (!savedToCloud) {
        setIsSubmitting(false);
        setErrorMsg(
          lang === 'hi'
            ? 'पिकअप क्लाउड डेटाबेस (Firestore) में सेव नहीं हो सका। कृपया अपना लॉगिन सत्र और इंटरनेट कनेक्शन जांचें।'
            : 'Could not sync pickup to Firestore database. Please verify you are signed in and try again.'
        );
        return;
      }

      setIsSubmitting(false);
      onBookingSuccess(finalBooking, assignmentMessage);
      onClose();
    } catch (err: any) {
      setIsSubmitting(false);
      setErrorMsg(err?.message || (lang === 'hi' ? 'पिकअप शेड्यूल करने में त्रुटि हुई। कृपया पुनः प्रयास करें।' : 'Could not schedule pickup. Please try again.'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border-2 border-slate-200 space-y-4 my-auto max-h-[95vh] overflow-y-auto">
        
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-600 flex items-center justify-center text-white shadow-xs">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black font-display text-slate-950">
                {lang === 'hi' ? 'डोरस्टेप कबाड़ पिकअप शेड्यूल करें' : 'Schedule Doorstep Pickup'}
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                {lang === 'hi'
                  ? 'अपना वर्तमान पता चुनें और पिकअप कन्फर्म करें'
                  : 'Choose your current pickup address & confirm slot'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 font-bold cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {isFirstOrderEligible && (
          <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs font-bold flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black uppercase">
                10% EXTRA
              </span>
              <span>
                {lang === 'hi'
                  ? 'प्रथम ऑर्डर विशेष ऑफर लागू! (+10% बोनस)'
                  : 'First-Order Special Promo Applied! (+10% Extra Payout)'}
              </span>
            </div>
            <span className="font-mono font-black text-emerald-700 shrink-0">
              +₹{firstOrderBonusAmount}
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          
          {/* 1. Scrap Item & Weight / Quantity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-800 font-bold uppercase mb-1">
                {lang === 'hi' ? 'कबाड़ सामग्री चुनें' : 'Scrap Material Category'}
              </label>
              <select
                value={selectedRateItem?.id || selectedItemId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedItemId(nextId);
                  const nextItem = rates.find((r) => r.id === nextId);
                  if (nextItem?.unit === 'piece' && parseFloat(estimatedKg) > 10) {
                    setEstimatedKg('1');
                  } else if (nextItem?.unit === 'kg' && parseFloat(estimatedKg) < 5) {
                    setEstimatedKg('15');
                  }
                }}
                className="w-full px-3.5 py-2.5 rounded-2xl border-2 border-slate-200 bg-white font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
              >
                {rates.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.icon} {lang === 'hi' ? r.nameHi : r.nameEn} (₹{r.rate}/{r.unit})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-800 font-bold uppercase mb-1 flex items-center justify-between">
                <span>
                  {unitType === 'piece'
                    ? (lang === 'hi' ? 'अनुमानित संख्या (पीस)' : 'Estimated Quantity (pcs)')
                    : (lang === 'hi' ? 'अनुमानित वजन (kg)' : 'Estimated Weight (kg)')}
                </span>
                <span className="text-emerald-700 font-extrabold">Est. ₹{estimatedPayout}</span>
              </label>
              <input
                type="number"
                min="1"
                step={unitType === 'piece' ? '1' : '0.5'}
                value={estimatedKg}
                onChange={(e) => setEstimatedKg(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-2xl border-2 border-slate-200 bg-white font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          {/* 2. SELECT CURRENT SAVED ADDRESS (NO MAP / NO ADDRESS FORM) */}
          <div className="p-4 rounded-3xl bg-slate-50 border-2 border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-emerald-600" />
                <span className="font-extrabold text-slate-900 text-xs uppercase tracking-wide">
                  {lang === 'hi' ? 'वर्तमान पिकअप पता चुनें *' : 'Select Current Pickup Address *'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettingsAddresses();
                }}
                className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-xl border border-emerald-200 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>{lang === 'hi' ? 'पता जोड़ें / बदलें' : 'Add / Edit in Settings'}</span>
              </button>
            </div>

            {savedAddresses.length === 0 ? (
              <div className="bg-white rounded-2xl border-2 border-dashed border-amber-300 p-5 text-center space-y-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-700 mx-auto flex items-center justify-center">
                  <Settings className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-black text-slate-900 text-xs">
                    {lang === 'hi' ? 'अभी कोई पता सहेजा नहीं गया है' : 'No Saved Address Found'}
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5 max-w-sm mx-auto">
                    {lang === 'hi'
                      ? 'पिकअप बुक करने के लिए कृपया पहले सेटिंग्स में जाकर लाइव लोकेशन या मैन्युअल पता जोड़ें।'
                      : 'Please add your Live Location or Manual Address in Settings first to schedule a doorstep pickup.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettingsAddresses();
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-sm cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'सेटिंग्स में पता जोड़ें →' : 'Add Address in Settings →'}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {savedAddresses.map((addr) => {
                  const isSelected = addr.id === selectedAddressId;
                  const isLastUsed = addr.id === lastUsedAddressId;
                  return (
                    <button
                      key={addr.id}
                      type="button"
                      onClick={() => setSelectedAddressId(addr.id)}
                      className={`w-full text-left p-3.5 rounded-2xl border-2 transition-all cursor-pointer flex items-start justify-between gap-3 ${
                        isSelected
                          ? 'border-emerald-600 bg-emerald-50/80 shadow-xs'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                            addr.mode === 'live'
                              ? 'bg-indigo-100 text-indigo-700'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {addr.mode === 'live' ? (
                            <Navigation className="w-4 h-4" />
                          ) : (
                            <Home className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-black text-slate-950 text-xs">{addr.label}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                addr.mode === 'live'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {addr.mode === 'live'
                                ? (lang === 'hi' ? '📡 लाइव लोकेशन' : '📡 Live Location')
                                : (lang === 'hi' ? '✍️ मैन्युअल' : '✍️ Manual')}
                            </span>
                            {isLastUsed && (
                              <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-200">
                                {lang === 'hi' ? 'अंतिम उपयोग (डिफ़ॉल्ट)' : 'Last Used Default'}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-bold text-slate-800 leading-snug">
                            {addr.streetAddress}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {[addr.landmark, addr.city, addr.state, addr.pincode ? `PIN: ${addr.pincode}` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0 pt-1">
                        {isSelected ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                        ) : (
                          <div className="w-5 h-5 rounded-full border-2 border-slate-300" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {selectedAddress && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200 text-[11px]">
                <span className="font-bold text-slate-600">
                  {lang === 'hi' ? 'सर्विस ज़ोन स्थिति:' : 'Dispatch Zone:'}
                </span>
                {previewMatchedArea ? (
                  <span className="font-black text-emerald-700">
                    ✓ {previewMatchedArea.areaName} ({previewMatchedArea.city})
                    {previewMatchedArea.assignedPickerName ? ` · ${previewMatchedArea.assignedPickerName}` : ''}
                  </span>
                ) : (
                  <span className="font-bold text-amber-700">
                    {lang === 'hi'
                      ? 'एडमिन डिस्पैच द्वारा पिकर बॉय असाइन होगा'
                      : 'Will be routed via Admin Dispatch review'}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* 3. Date & Time Slot */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-800 font-bold uppercase mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                <span>{lang === 'hi' ? 'पिकअप तारीख' : 'Pickup Date'}</span>
              </label>
              <select
                value={bookingDate}
                onChange={(e) => setBookingDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-2xl border-2 border-slate-200 bg-white font-bold text-slate-900 focus:outline-none"
              >
                <option value="Today">{lang === 'hi' ? 'आज (Today)' : 'Today'}</option>
                <option value="Tomorrow">{lang === 'hi' ? 'कल (Tomorrow)' : 'Tomorrow'}</option>
                <option value="Day After Tomorrow">{lang === 'hi' ? 'परसों (Day After)' : 'Day After'}</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-800 font-bold uppercase mb-1 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-emerald-600" />
                <span>{lang === 'hi' ? 'समय स्लॉट' : 'Time Slot'}</span>
              </label>
              <select
                value={bookingSlot}
                onChange={(e) => setBookingSlot(e.target.value)}
                className="w-full px-3 py-2.5 rounded-2xl border-2 border-slate-200 bg-white font-bold text-slate-900 focus:outline-none text-xs"
              >
                <option value="Morning (9:00 AM - 1:00 PM)">
                  {lang === 'hi' ? 'सुबह (9:00 AM - 1:00 PM)' : 'Morning (9:00 AM - 1:00 PM)'}
                </option>
                <option value="Afternoon (1:00 PM - 5:00 PM)">
                  {lang === 'hi' ? 'दोपहर (1:00 PM - 5:00 PM)' : 'Afternoon (1:00 PM - 5:00 PM)'}
                </option>
              </select>
            </div>
          </div>

          {/* Submit Button */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting || savedAddresses.length === 0 || !selectedAddress}
              className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm shadow-lg shadow-emerald-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{lang === 'hi' ? 'पिकर बॉय आवंटित हो रहा है...' : 'Assigning Picker Boy...'}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'पिकअप कन्फर्म करें' : 'Confirm & Schedule Pickup'}</span>
                </>
              )}
            </button>
          </div>
        </form>

      </div>
    </div>
  );
};
