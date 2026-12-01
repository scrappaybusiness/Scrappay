import React, { useState, useEffect } from 'react';
import { APIProvider, Map as GoogleMap, AdvancedMarker, InfoWindow } from '@vis.gl/react-google-maps';
import {
  Navigation,
  Phone,
  MessageSquare,
  ShieldCheck,
  Scale,
  Clock,
  MapPin,
  RefreshCw,
  Plus,
  Calendar,
  Package,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import type { PickupBooking } from '../App';
import { HELPLINE_PHONE, HELPLINE_FORMATTED } from '../App';

interface CustomerTrackingMapProps {
  lang: 'hi' | 'en';
  pickups?: PickupBooking[];
  userAddress?: string;
  userName?: string;
  userPhone?: string;
  onSchedulePickup?: () => void;
  onCallSupport?: () => void;
}

// Fallback center if GPS is disabled or unavailable (Central Bihar / Patna Operations Center)
const DEFAULT_FALLBACK_LOCATION = { lat: 25.5941, lng: 85.1376 };

export const CustomerTrackingMap: React.FC<CustomerTrackingMapProps> = ({
  lang,
  pickups = [],
  userAddress = '',
  userName = 'ScrapPay Member',
  userPhone = '',
  onSchedulePickup,
  onCallSupport,
}) => {
  const [apiKey] = useState<string>(() => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '');
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number }>(DEFAULT_FALLBACK_LOCATION);
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [isInfoWindowOpen, setIsInfoWindowOpen] = useState<boolean>(true);

  // Retrieve actual user device GPS location
  const detectLiveLocation = () => {
    if (!navigator.geolocation) {
      setGpsError(lang === 'hi' ? 'ब्राउज़र में GPS उपलब्ध नहीं है' : 'Geolocation is not supported by your browser');
      return;
    }

    setIsLocating(true);
    setGpsError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coords = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        setUserLocation(coords);
        setIsLocating(false);
      },
      (error) => {
        setIsLocating(false);
        // Fallback gracefully without blocking the view
        setGpsError(
          lang === 'hi'
            ? 'सटीक GPS प्राप्त नहीं हुआ, डिफ़ॉल्ट क्षेत्र दिखाया जा रहा है'
            : 'Could not access device GPS. Showing default service zone.'
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  };

  useEffect(() => {
    detectLiveLocation();
  }, []);

  // Filter actual active pickup from real user bookings
  const activePickup = pickups.find(
    (p) =>
      p.status === 'Scheduled' ||
      p.status === 'En Route' ||
      p.status === 'Arrived' ||
      p.status === 'assigned' ||
      p.status === 'accepted' ||
      p.status === 'arrived' ||
      p.status === 'inspection_submitted' ||
      p.status === 'awaiting_customer_confirmation'
  );

  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      {/* Top Header Card */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/90 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
              <Navigation className="w-5 h-5" />
            </span>
            <h2 className="text-lg sm:text-xl font-black font-display text-slate-950">
              {lang === 'hi' ? 'लाइव पिकअप व लोकेशन मैप' : 'Live Pickup & Location Map'}
            </h2>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            {activePickup
              ? (lang === 'hi'
                  ? `सक्रिय पिकअप #${activePickup.id} का वास्तविक समय स्थिति और पता विवरण`
                  : `Real-time location and status for active pickup #${activePickup.id}`)
              : (lang === 'hi'
                  ? 'आपके दरवाजे का जीपीएस स्थान और स्क्रैपपे सेवा क्षेत्र'
                  : 'Your doorstep GPS coordinates and ScrapPay collection coverage zone')}
          </p>
        </div>

        <div className="flex items-center gap-2 self-stretch sm:self-auto">
          <button
            onClick={detectLiveLocation}
            disabled={isLocating}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 transition-colors cursor-pointer"
            title="Refresh GPS Coordinates"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLocating ? 'animate-spin' : ''}`} />
            <span>
              {isLocating
                ? (lang === 'hi' ? 'जीपीएस लोड हो रहा है...' : 'Locating GPS...')
                : (lang === 'hi' ? 'जीपीएस रिफ्रेश करें' : 'Refresh GPS')}
            </span>
          </button>
        </div>
      </div>

      {gpsError && (
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>{gpsError}</span>
        </div>
      )}

      {/* Main Map + Real Status Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        
        {/* Interactive Google Map Container */}
        <div className="lg:col-span-2 bg-slate-100 rounded-3xl border border-slate-200 overflow-hidden shadow-md relative min-h-[420px] sm:min-h-[500px] flex flex-col">
          
          {/* Top Floating Badge */}
          <div className="absolute top-3 left-3 right-3 sm:right-auto z-10 flex items-center gap-2 bg-slate-950/90 text-white backdrop-blur-md px-3.5 py-2.5 rounded-2xl shadow-lg border border-slate-700">
            <span className={`w-2.5 h-2.5 rounded-full ${activePickup ? 'bg-emerald-400 animate-ping' : 'bg-blue-400'}`}></span>
            <div className="text-xs">
              <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">
                {lang === 'hi' ? 'पिकअप स्थिति' : 'Pickup Dispatch Status'}
              </span>
              <span className="font-extrabold text-white text-sm">
                {activePickup
                  ? `${activePickup.status}: ${activePickup.slot || 'Scheduled'}`
                  : (lang === 'hi' ? 'कोई सक्रिय पिकअप नहीं' : 'No Active Pickup Scheduled')}
              </span>
            </div>
          </div>

          {/* The Google Map View */}
          <div className="w-full h-full flex-1 min-h-[420px] sm:min-h-[500px]">
            <APIProvider apiKey={apiKey} language={lang} region="IN">
              <GoogleMap
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={['gmp_git_agentskills_v1']}
                style={{ width: '100%', height: '100%', minHeight: '420px' }}
                center={userLocation}
                defaultCenter={DEFAULT_FALLBACK_LOCATION}
                defaultZoom={15}
                gestureHandling="greedy"
                disableDefaultUI={false}
              >
                {/* Real Doorstep / User Location Pin */}
                <AdvancedMarker
                  position={userLocation}
                  title={userAddress || userName}
                  onClick={() => setIsInfoWindowOpen(true)}
                >
                  <div className="relative group cursor-pointer transition-transform hover:scale-110">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-600 to-emerald-500 text-white flex items-center justify-center text-xl shadow-xl border-2 border-white ring-4 ring-emerald-500/30">
                      🏠
                    </div>
                    <div className="absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap bg-emerald-900 text-white text-[10px] font-black px-2 py-0.5 rounded-full shadow-md">
                      {lang === 'hi' ? 'मेरा कबाड़ पिकअप स्थान' : 'My Doorstep'}
                    </div>
                  </div>
                </AdvancedMarker>

                {/* Active InfoWindow */}
                {isInfoWindowOpen && (
                  <InfoWindow
                    position={userLocation}
                    onCloseClick={() => setIsInfoWindowOpen(false)}
                  >
                    <div className="p-1 space-y-1 text-slate-900 max-w-[220px]">
                      <div className="font-bold text-xs flex items-center gap-1 text-emerald-800">
                        <span>🏠</span>
                        <span>{userName}</span>
                      </div>
                      <p className="text-[11px] text-slate-600">
                        {userAddress || (lang === 'hi' ? 'स्थान: जीपीएस सत्यापित' : 'Location: GPS Verified')}
                      </p>
                      {activePickup && (
                        <div className="pt-1 border-t border-slate-200 text-[10px] font-bold text-emerald-700">
                          📦 {activePickup.items} ({activePickup.estimatedWeight})
                        </div>
                      )}
                    </div>
                  </InfoWindow>
                )}
              </GoogleMap>
            </APIProvider>
          </div>
        </div>

        {/* Right Info Sidebar: Real Booking State */}
        <div className="space-y-4">
          
          {activePickup ? (
            /* Active Pickup Card */
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  {lang === 'hi' ? 'सक्रिय आर्डर विवरण' : 'Active Order Details'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                  {activePickup.status}
                </span>
              </div>

              <div className="space-y-3">
                <div className="flex items-start gap-2.5">
                  <Package className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="block text-[11px] text-slate-500 font-bold">
                      {lang === 'hi' ? 'कबाड़ सामग्री' : 'Scrap Materials'}
                    </span>
                    <span className="text-xs font-black text-slate-900">
                      {activePickup.items}
                    </span>
                    <span className="block text-[11px] text-emerald-700 font-bold mt-0.5">
                      Est. {activePickup.estimatedWeight}
                    </span>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Calendar className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="block text-[11px] text-slate-500 font-bold">
                      {lang === 'hi' ? 'तारीख व समय स्लॉट' : 'Date & Time Slot'}
                    </span>
                    <span className="text-xs font-bold text-slate-900">
                      {activePickup.date} • {activePickup.slot}
                    </span>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="block text-[11px] text-slate-500 font-bold">
                      {lang === 'hi' ? 'डोरस्टेप पता' : 'Doorstep Pickup Address'}
                    </span>
                    <span className="text-xs text-slate-800 font-medium">
                      {activePickup.address} {activePickup.landmark ? `(${activePickup.landmark})` : ''}
                    </span>
                  </div>
                </div>
              </div>

              {/* Official Support Call Button */}
              <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
                <a
                  href={`tel:${HELPLINE_PHONE}`}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'हेल्पलाइन कॉल' : 'Helpline'}</span>
                </a>
                <button
                  onClick={onCallSupport}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs border border-slate-300 transition-colors cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-slate-600" />
                  <span>{lang === 'hi' ? 'सहायता केंद्र' : 'Support Desk'}</span>
                </button>
              </div>
            </div>
          ) : (
            /* No Active Pickup Card */
            <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto text-2xl shadow-xs">
                📦
              </div>
              <div>
                <h3 className="text-base font-black text-slate-950 font-display">
                  {lang === 'hi' ? 'कोई सक्रिय पिकअप नहीं है' : 'No Active Pickup Scheduled'}
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                  {lang === 'hi'
                    ? 'जब आप कबाड़ पिकअप आर्डर बुक करेंगे, आपके दरवाजे पर आने वाले पिकर बॉय की लाइव ट्रैकिंग यहाँ दिखेगी।'
                    : 'When you schedule a scrap collection, your assigned collector dispatch progress will appear here in real-time.'}
                </p>
              </div>

              {onSchedulePickup && (
                <div className="space-y-2 pt-1">
                  <button
                    onClick={onSchedulePickup}
                    className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-md shadow-emerald-600/30 transition-all cursor-pointer"
                  >
                    <Navigation className="w-4 h-4" />
                    <span>{lang === 'hi' ? '📍 वर्तमान लोकेशन से पिकअप बुक करें' : '📍 Use Current Location to Schedule Pickup'}</span>
                  </button>
                  <p className="text-[11px] text-slate-500 font-medium">
                    {lang === 'hi'
                      ? 'यह सटीक GPS लोकेशन सीधे पिकर बॉय को भेजी जाएगी ताकि वह बिना देरी आपके घर पहुंचे।'
                      : 'This live doorstep GPS pin will be shared with the assigned picker boy for direct arrival.'}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Genuine CleanTech Security Guarantee Box */}
          <div className="bg-slate-900 text-white rounded-3xl p-5 shadow-xs space-y-3">
            <h4 className="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
              <Scale className="w-4 h-4" />
              <span>{lang === 'hi' ? 'सत्यापित डिजिटल कांटा व ऑनलाइन भुगतान' : 'Certified Scale & Online Settlement'}</span>
            </h4>
            
            <ul className="text-xs text-slate-300 space-y-2 font-medium">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{lang === 'hi' ? 'सरकारी प्रमाणित डिजिटल कांटे से सटीक वजन' : 'Certified digital scale with 100% visible precision weighing'}</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{lang === 'hi' ? 'भुगतान केवल ऑनलाइन: तत्काल UPI या बैंक ट्रांसफर' : 'Payments strictly online: Instant UPI or Direct Bank Transfer'}</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{lang === 'hi' ? 'आधिकारिक हेल्पलाइन: ' + HELPLINE_FORMATTED : 'Official ScrapPay Helpline: ' + HELPLINE_FORMATTED}</span>
              </li>
            </ul>
          </div>

        </div>

      </div>
    </div>
  );
};
