import React, { useState, useEffect } from 'react';
import {
  Package,
  MapPin,
  Calendar,
  Clock,
  Phone,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  Navigation,
  Camera,
  User,
  Lock,
  Eye
} from 'lucide-react';
import { auth, onAuthStateChanged } from '../firebase';
import type { Language, PickupBooking, FirebaseUser } from '../App';
import type { InAppNotification, PrivatePickupLocation } from '../types/assignment';
import { rejectAssignedPickup } from '../services/areaAssignmentService';
import {
  acceptPickupOrderAtomic,
  getPrivatePickupLocation,
  markPickerArrivedAtLocation,
  subscribePickerPickups
} from '../services/pickupWorkflowService';
import {
  markNotificationAsRead,
  subscribeUserNotifications
} from '../services/notificationService';

interface PickerAssignedPickupsProps {
  lang: Language;
  currentUser: FirebaseUser;
  onNavigateToPickup?: (pickup: PickupBooking) => void;
  onOpenInspectionForPickup?: (pickup: PickupBooking) => void;
}

const UNLOCKED_STATUSES = new Set([
  'accepted',
  'arrived',
  'inspection_submitted',
  'awaiting_customer_confirmation',
  'completed',
  'disputed'
]);

export const PickerAssignedPickups: React.FC<PickerAssignedPickupsProps> = ({
  lang,
  currentUser,
  onNavigateToPickup,
  onOpenInspectionForPickup
}) => {
  const [pickups, setPickups] = useState<PickupBooking[]>([]);
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [privateLocations, setPrivateLocations] = useState<Record<string, PrivatePickupLocation>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [rejectingPickupId, setRejectingPickupId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string>('');
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [authUid, setAuthUid] = useState<string | null>(() => auth.currentUser?.uid || null);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      setAuthUid(fbUser?.uid || null);
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    const effectiveUid = authUid || (auth.currentUser?.uid ?? null);
    if (!effectiveUid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsubPickups = subscribePickerPickups(effectiveUid, (list) => {
      setPickups(list);
      setLoading(false);
    });
    const unsubNotifs = subscribeUserNotifications(effectiveUid, (notifs) => {
      setNotifications(notifs);
    });
    return () => {
      unsubPickups();
      unsubNotifs();
    };
  }, [authUid, currentUser.uid]);

  // Hydrate unlocked private locations ONLY for pickups accepted by this Picker Boy
  useEffect(() => {
    let active = true;
    pickups.forEach((p) => {
      if (UNLOCKED_STATUSES.has(p.status) && !privateLocations[p.id]) {
        void getPrivatePickupLocation(p.id).then((loc) => {
          if (active && loc) {
            setPrivateLocations((prev) => ({ ...prev, [p.id]: loc }));
          }
        });
      }
    });
    return () => {
      active = false;
    };
  }, [pickups]);

  const showNotice = (type: 'success' | 'error', text: string) => {
    setBanner({ type, text });
    setTimeout(() => setBanner(null), 5000);
  };

  const handleAccept = async (pickup: PickupBooking) => {
    const activePickerUid = auth.currentUser?.uid || currentUser.uid;
    setActionInProgress(pickup.id);
    try {
      const res = await acceptPickupOrderAtomic(
        pickup.id,
        activePickerUid,
        currentUser.displayName || auth.currentUser?.displayName || 'Picker Partner'
      );

      if (res.privateLocation) {
        setPrivateLocations((prev) => ({ ...prev, [pickup.id]: res.privateLocation! }));
      }

      const matchingNotif = notifications.find((n) => n.pickupId === pickup.id && !n.read);
      if (matchingNotif) {
        void markNotificationAsRead(activePickerUid, matchingNotif.id);
      }

      showNotice(
        'success',
        lang === 'hi'
          ? `पिकअप #${pickup.id} स्वीकार किया गया! ग्राहक का स्थान अनलॉक हो गया है।`
          : `Order #${pickup.id} accepted! Doorstep address unlocked — opening navigation.`
      );

      const merged: PickupBooking = {
        ...pickup,
        status: 'accepted',
        assignedPickerUid: activePickerUid,
        ...(res.privateLocation
          ? {
              address: res.privateLocation.address,
              landmark: res.privateLocation.landmark || '',
              customerPhone: res.privateLocation.customerPhone || '',
              gpsCoordinates: res.privateLocation.gpsCoordinates || undefined
            }
          : {})
      };
      onNavigateToPickup?.(merged);
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not accept pickup order.');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleMarkAsReadOnly = async (pickupId: string) => {
    const activePickerUid = auth.currentUser?.uid || currentUser.uid;
    const unread = notifications.filter((n) => n.pickupId === pickupId && !n.read);
    if (unread.length === 0) {
      showNotice(
        'success',
        lang === 'hi'
          ? 'यह अनुरोध पहले से पढ़ा हुआ चिह्नित है (ऑर्डर अभी भी लंबित है)।'
          : 'Notification marked as read. Order remains pending until you click Accept Order.'
      );
      return;
    }
    setActionInProgress(`read_${pickupId}`);
    try {
      await Promise.all(unread.map((n) => markNotificationAsRead(activePickerUid, n.id)));
      showNotice(
        'success',
        lang === 'hi'
          ? 'पढ़ा हुआ चिह्नित किया गया (ऑर्डर स्वीकार नहीं हुआ है)।'
          : 'Marked as read. Order was NOT accepted and remains in your pending queue.'
      );
    } finally {
      setActionInProgress(null);
    }
  };

  const handleArrived = async (pickup: PickupBooking) => {
    const activePickerUid = auth.currentUser?.uid || currentUser.uid;
    setActionInProgress(pickup.id);
    try {
      await markPickerArrivedAtLocation(
        pickup.id,
        activePickerUid,
        currentUser.displayName || auth.currentUser?.displayName || 'Picker Partner'
      );
      showNotice(
        'success',
        lang === 'hi'
          ? `आगमन दर्ज! अब कबाड़ की फोटो लें व निरीक्षण जमा करें।`
          : `Arrival timestamped for #${pickup.id}! Customer notified.`
      );
      onOpenInspectionForPickup?.({ ...pickup, status: 'arrived' });
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not mark arrival.');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleReject = async (pickupId: string) => {
    const activePickerUid = auth.currentUser?.uid || currentUser.uid;
    if (!rejectionReason.trim()) {
      showNotice(
        'error',
        lang === 'hi' ? 'कृपया अस्वीकृति का कारण चुनें या लिखें' : 'Please select or enter a rejection reason.'
      );
      return;
    }
    setActionInProgress(pickupId);
    try {
      await rejectAssignedPickup(
        pickupId,
        activePickerUid,
        currentUser.displayName || auth.currentUser?.displayName || 'Picker Partner',
        rejectionReason
      );
      setRejectingPickupId(null);
      setRejectionReason('');
      showNotice(
        'success',
        lang === 'hi'
          ? `पिकअप #${pickupId} अस्वीकार किया गया — एडमिन को भेजा गया।`
          : `Pickup #${pickupId} rejected and routed to admin for reassignment.`
      );
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not reject pickup.');
    } finally {
      setActionInProgress(null);
    }
  };

  return (
    <div className="space-y-4 max-w-5xl mx-auto">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900 border border-slate-800 p-4 sm:p-5 rounded-3xl text-white shadow-lg">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-amber-500/20 text-amber-400">
              <Package className="w-5 h-5" />
            </span>
            <h2 className="text-lg sm:text-xl font-black font-display">
              {lang === 'hi' ? 'मेरे आवंटित कबाड़ ऑर्डर्स' : 'My Assigned Pickups'}
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {lang === 'hi'
              ? 'ग्राहक का सटीक पता व GPS केवल "Accept Order" के बाद अनलॉक होता है'
              : 'Real-time territory dispatch queue — customer address & GPS unlock strictly after Accept Order'}
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono text-emerald-400 bg-emerald-950/50 border border-emerald-500/30 px-3 py-1.5 rounded-xl">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span>{pickups.length} Live Requests</span>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center gap-2 ${
            banner.type === 'success'
              ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-200'
              : 'bg-rose-950/80 border-rose-500/60 text-rose-200'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Rejection Modal */}
      {rejectingPickupId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-5 text-white space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2 text-rose-400 font-bold text-sm">
                <XCircle className="w-4 h-4" />
                <span>{lang === 'hi' ? 'पिकअप अस्वीकार करें' : 'Reject Pickup Assignment'}</span>
              </div>
              <button onClick={() => setRejectingPickupId(null)} className="text-slate-400 hover:text-white cursor-pointer">
                ✕
              </button>
            </div>

            <div className="space-y-1.5">
              {[
                lang === 'hi' ? 'वाहन खराबी / तकनीकी समस्या' : 'Vehicle breakdown / mechanical issue',
                lang === 'hi' ? 'दूरी बहुत अधिक / क्षेत्र से बाहर' : 'Distance too far / outside immediate zone',
                lang === 'hi' ? 'क्षमता पूरी / गाड़ी फुल' : 'Vehicle capacity full',
                lang === 'hi' ? 'समय स्लॉट में अनुपलब्ध' : 'Unavailable during requested time window'
              ].map((reasonText) => (
                <button
                  key={reasonText}
                  type="button"
                  onClick={() => setRejectionReason(reasonText)}
                  className={`w-full text-left p-2.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                    rejectionReason === reasonText
                      ? 'bg-rose-950/60 border-rose-500 text-rose-200'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {reasonText}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder={lang === 'hi' ? 'या अन्य कारण यहाँ लिखें...' : 'Or enter custom reason...'}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:border-rose-500 focus:outline-none"
            />

            <div className="grid grid-cols-2 gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectingPickupId(null)}
                className="py-2 px-3 rounded-xl bg-slate-800 text-slate-300 font-bold text-xs hover:bg-slate-700 cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => handleReject(rejectingPickupId)}
                disabled={actionInProgress === rejectingPickupId}
                className="py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-md cursor-pointer disabled:opacity-60"
              >
                {actionInProgress === rejectingPickupId
                  ? (lang === 'hi' ? 'प्रोसेसिंग...' : 'Rejecting...')
                  : (lang === 'hi' ? 'अस्वीकार पुष्टि करें' : 'Confirm Reject')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pickups List */}
      {loading ? (
        <div className="p-8 text-center text-slate-400 text-xs">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-amber-400" />
          <span>{lang === 'hi' ? 'आवंटित ऑर्डर्स लोड हो रहे हैं...' : 'Loading assigned pickups...'}</span>
        </div>
      ) : pickups.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-800 text-slate-400 flex items-center justify-center mx-auto text-xl">
            📦
          </div>
          <h4 className="text-sm font-black text-white">
            {lang === 'hi' ? 'कोई नया आर्डर लंबित नहीं है' : 'No Assigned Pickups Yet'}
          </h4>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            {lang === 'hi'
              ? 'जब ग्राहक आपके क्षेत्र से कबाड़ पिकअप बुक करेंगे, वे यहाँ दिखाई देंगे।'
              : 'Pickups scheduled in your assigned service territory will appear here automatically.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {pickups.map((pickup) => {
            const isPendingAcceptance = [
              'assigned',
              'pending',
              'Scheduled',
              'needs_area_review',
              'reassignment_required'
            ].includes(pickup.status);
            const isUnlocked = UNLOCKED_STATUSES.has(pickup.status);
            const privLoc = privateLocations[pickup.id];
            const unreadNotif = notifications.find((n) => n.pickupId === pickup.id && !n.read);

            const resolvedAddress = isUnlocked
              ? privLoc?.address || pickup.address
              : null;
            const resolvedLandmark = isUnlocked
              ? privLoc?.landmark || pickup.landmark
              : null;
            const resolvedPhone = isUnlocked
              ? privLoc?.customerPhone || pickup.customerPhone
              : null;
            const hydratedPickup: PickupBooking = {
              ...pickup,
              address: resolvedAddress || pickup.redactedLocationHint || pickup.finalAreaName || 'Service Area',
              landmark: resolvedLandmark || '',
              customerPhone: resolvedPhone || '',
              gpsCoordinates: isUnlocked ? (privLoc?.gpsCoordinates || pickup.gpsCoordinates) : undefined
            };

            return (
              <div
                key={pickup.id}
                className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-4 relative shadow-sm hover:border-slate-700 transition-all"
              >
                {/* Status Bar */}
                <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-black text-amber-400">#{pickup.id}</span>
                      {!pickup.assignedPickerUid && isPendingAcceptance && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                          OPEN QUEUE
                        </span>
                      )}
                      {unreadNotif && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40">
                          UNREAD
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400 block mt-0.5">
                      Service Area: <strong className="text-slate-200">{pickup.finalAreaName || pickup.selectedAreaName || pickup.detectedAreaName || 'Assigned Zone'}</strong>
                    </span>
                  </div>

                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                      pickup.status === 'completed'
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                        : pickup.status === 'disputed'
                        ? 'bg-rose-950 text-rose-300 border border-rose-700'
                        : isUnlocked
                        ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                        : isPendingAcceptance
                        ? 'bg-amber-950 text-amber-300 border border-amber-800'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {pickup.status}
                  </span>
                </div>

                {/* Part 1 Scoped Fields */}
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between text-slate-200">
                    <div className="flex items-center gap-2">
                      <User className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="font-bold">{pickup.customerName || 'Customer'}</span>
                    </div>
                    {pickup.createdAt && (
                      <span className="text-[10px] text-slate-500 font-mono flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(pickup.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>

                  {/* Location Gate: STRICTLY MASKED BEFORE ACCEPTANCE */}
                  {isUnlocked ? (
                    <div className="flex items-start gap-2 text-slate-200 bg-emerald-950/30 border border-emerald-500/30 p-2.5 rounded-xl">
                      <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold block">
                          {resolvedAddress || pickup.redactedLocationHint || 'Address loaded'}
                        </span>
                        {resolvedLandmark && (
                          <span className="text-slate-400 block text-[11px]">({resolvedLandmark})</span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-slate-400 bg-slate-950 border border-slate-800 p-2.5 rounded-xl">
                      <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="text-[11px]">
                        {lang === 'hi'
                          ? 'सटीक पता, फ़ोन और GPS केवल Accept Order के बाद दिखेंगे।'
                          : 'Private street address, phone & GPS unlock only after Accept Order.'}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-2 text-slate-300">
                    <Calendar className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span>{pickup.date} • {pickup.slot}</span>
                  </div>

                  <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-[11px]">
                    <span className="text-slate-300 font-bold truncate mr-2">📦 {pickup.items}</span>
                    <span className="font-mono font-black text-amber-400 shrink-0">
                      {pickup.estimatedWeight}
                    </span>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="pt-2 border-t border-slate-800 space-y-2">
                  {isPendingAcceptance && (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleAccept(pickup)}
                          disabled={actionInProgress === pickup.id}
                          className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-md cursor-pointer disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{lang === 'hi' ? 'ऑर्डर स्वीकार करें' : 'ACCEPT ORDER'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleMarkAsReadOnly(pickup.id)}
                          disabled={actionInProgress === `read_${pickup.id}`}
                          className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 border border-slate-700 cursor-pointer disabled:opacity-60"
                        >
                          <Eye className="w-3.5 h-3.5 text-amber-400" />
                          <span>{lang === 'hi' ? 'पढ़ा हुआ चिह्नित' : 'MARK AS READ'}</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setRejectingPickupId(pickup.id)}
                        disabled={actionInProgress === pickup.id}
                        className="w-full py-2 px-3 rounded-xl bg-slate-950 hover:bg-rose-950/70 hover:text-rose-300 text-slate-400 font-bold text-[11px] flex items-center justify-center gap-1.5 border border-slate-800 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{lang === 'hi' ? 'अस्वीकार करें (एडमिन पुनरावंटन)' : 'Reject / Request Reassignment'}</span>
                      </button>
                    </>
                  )}

                  {pickup.status === 'accepted' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigateToPickup?.(hydratedPickup)}
                        className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 border border-slate-700 cursor-pointer"
                      >
                        <Navigation className="w-3.5 h-3.5 text-amber-400" />
                        <span>{lang === 'hi' ? 'रूट नेविगेशन' : 'Navigate'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleArrived(hydratedPickup)}
                        disabled={actionInProgress === pickup.id}
                        className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-md disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{lang === 'hi' ? 'मैं पहुँच गया' : 'I HAVE ARRIVED'}</span>
                      </button>
                    </div>
                  )}

                  {(pickup.status === 'arrived' || pickup.status === 'inspection_submitted') && (
                    <button
                      type="button"
                      onClick={() => onOpenInspectionForPickup?.(hydratedPickup)}
                      className="w-full py-2.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center gap-2 cursor-pointer shadow-md"
                    >
                      <Camera className="w-4 h-4" />
                      <span>
                        {pickup.status === 'arrived'
                          ? (lang === 'hi' ? 'फोटो लें व निरीक्षण जमा करें' : 'Take Scrap Photos & Inspect')
                          : (lang === 'hi' ? 'निरीक्षण देखें / SCRAP COLLECTED पुष्टि' : 'Review Inspection / SCRAP COLLECTED')}
                      </span>
                    </button>
                  )}

                  {pickup.status === 'awaiting_customer_confirmation' && (
                    <div className="p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-[11px] font-bold text-center">
                      {lang === 'hi'
                        ? 'ग्राहक द्वारा संग्रहण पुष्टि की प्रतीक्षा है'
                        : 'Scrap collected — awaiting customer confirmation'}
                    </div>
                  )}

                  {isUnlocked && resolvedPhone && (
                    <a
                      href={`tel:${resolvedPhone}`}
                      className="w-full py-2 px-3 rounded-xl bg-slate-950 border border-slate-800 text-emerald-400 font-bold text-xs flex items-center justify-center gap-1.5 hover:border-emerald-500 transition-colors"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? 'ग्राहक को कॉल करें' : 'Call Customer'}: {resolvedPhone}</span>
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

    </div>
  );
};
