import React, { useState, useEffect, useRef } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  InfoWindow,
  useMap,
  useMapsLibrary
} from '@vis.gl/react-google-maps';
import {
  Navigation,
  MapPin,
  Phone,
  Camera,
  CheckCircle2,
  Clock,
  Compass,
  RefreshCw,
  AlertCircle,
  LocateFixed,
  Route as RouteIcon,
  ExternalLink
} from 'lucide-react';
import type { PickupBooking, FirebaseUser } from '../App';
import type { PrivatePickupLocation, LatLng } from '../types/assignment';
import {
  getPrivatePickupLocation,
  markPickerArrivedAtLocation
} from '../services/pickupWorkflowService';
import { JAMUI_CENTER_COORDS } from '../utils/geoPolygon';

interface PickerRouteMapProps {
  lang: 'hi' | 'en';
  currentUser: FirebaseUser;
  pickups?: PickupBooking[];
  initialSelectedPickupId?: string | null;
  onOpenInspectionForPickup?: (pickup: PickupBooking) => void;
}

const ACCEPTED_NAV_STATUSES = new Set([
  'accepted',
  'arrived',
  'inspection_submitted',
  'awaiting_customer_confirmation'
]);

interface ComputedRouteStats {
  distanceText: string;
  durationText: string;
  source: 'routes_api' | 'unavailable';
  errorNote?: string;
}

function formatDistanceMeters(meters: number | undefined): string {
  if (!meters || !Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDurationMillis(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  const totalMinutes = Math.max(1, Math.round(ms / 60000));
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${hrs} hr ${mins} min`;
}

/**
 * Modern Google Maps Routes SDK road polyline renderer (Route.computeRoutes -> createPolylines).
 * Never draws straight-line Euclidean polylines as a driving route.
 */
const RoadRouteLayer: React.FC<{
  origin: LatLng | null;
  destination: LatLng | null;
  onRouteCalculated: (stats: ComputedRouteStats) => void;
}> = ({ origin, destination, onRouteCalculated }) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<any[]>([]);

  useEffect(() => {
    const clearPolylines = () => {
      polylinesRef.current.forEach((p) => {
        try {
          p?.setMap?.(null);
        } catch {}
      });
      polylinesRef.current = [];
    };

    if (!map || !routesLib || !origin || !destination) {
      clearPolylines();
      return;
    }

    let cancelled = false;

    const computeRoadRoute = async () => {
      try {
        const RouteClass = (routesLib as any).Route;
        if (!RouteClass || typeof RouteClass.computeRoutes !== 'function') {
          if (!cancelled) {
            onRouteCalculated({
              distanceText: '—',
              durationText: '—',
              source: 'unavailable',
              errorNote: 'Google Maps Routes SDK unavailable — use Turn-by-Turn Maps link below.'
            });
          }
          return;
        }

        const response = await RouteClass.computeRoutes({
          origin: { lat: origin.lat, lng: origin.lng },
          destination: { lat: destination.lat, lng: destination.lng },
          travelMode: 'DRIVING',
          routingPreference: 'TRAFFIC_AWARE',
          fields: ['path', 'distanceMeters', 'durationMillis', 'viewport']
        });

        if (cancelled) return;
        clearPolylines();

        const route = response?.routes?.[0];
        if (!route) {
          onRouteCalculated({
            distanceText: '—',
            durationText: '—',
            source: 'unavailable',
            errorNote: 'No drivable road route returned for coordinates. Use saved address navigation.'
          });
          return;
        }

        if (typeof route.createPolylines === 'function') {
          const created = route.createPolylines({
            polylineOptions: {
              strokeColor: '#f59e0b',
              strokeOpacity: 0.95,
              strokeWeight: 6
            }
          });
          const list = Array.isArray(created) ? created : created ? [created] : [];
          list.forEach((poly: any) => poly?.setMap?.(map));
          polylinesRef.current = list;
        }

        if (route.viewport) {
          map.fitBounds(route.viewport, 48);
        } else {
          const mapsGoogle = (globalThis as any).google;
          if (mapsGoogle?.maps?.LatLngBounds) {
            const bounds = new mapsGoogle.maps.LatLngBounds();
            bounds.extend(origin);
            bounds.extend(destination);
            map.fitBounds(bounds, 64);
          }
        }

        onRouteCalculated({
          distanceText: formatDistanceMeters(route.distanceMeters),
          durationText: formatDurationMillis(route.durationMillis),
          source: 'routes_api'
        });
      } catch (err: any) {
        if (!cancelled) {
          onRouteCalculated({
            distanceText: '—',
            durationText: '—',
            source: 'unavailable',
            errorNote: err?.message || 'Routes API unavailable — use Turn-by-Turn Google Maps navigation.'
          });
        }
      }
    };

    void computeRoadRoute();

    return () => {
      cancelled = true;
      clearPolylines();
    };
  }, [map, routesLib, origin?.lat, origin?.lng, destination?.lat, destination?.lng]);

  return null;
};

export const PickerRouteMap: React.FC<PickerRouteMapProps> = ({
  lang,
  currentUser,
  pickups = [],
  initialSelectedPickupId = null,
  onOpenInspectionForPickup
}) => {
  const [apiKey] = useState<string>(() => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '');
  const [pickerGps, setPickerGps] = useState<LatLng | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'requesting' | 'active' | 'denied' | 'unavailable'>('requesting');
  const [gpsError, setGpsError] = useState<string | null>(null);

  const [privateLocations, setPrivateLocations] = useState<Record<string, PrivatePickupLocation>>({});
  const [selectedPickupId, setSelectedPickupId] = useState<string | null>(initialSelectedPickupId);
  const [infoWindowPickupId, setInfoWindowPickupId] = useState<string | null>(null);
  const [routeStats, setRouteStats] = useState<ComputedRouteStats>({
    distanceText: '—',
    durationText: '—',
    source: 'unavailable'
  });
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [markingArrived, setMarkingArrived] = useState<boolean>(false);

  // Strict privacy filter: ONLY pickups accepted by this authenticated Picker Boy
  const activeAcceptedPickups = pickups.filter(
    (p) =>
      ACCEPTED_NAV_STATUSES.has(p.status) &&
      (!p.assignedPickerUid || p.assignedPickerUid === currentUser.uid)
  );

  useEffect(() => {
    if (initialSelectedPickupId) {
      setSelectedPickupId(initialSelectedPickupId);
      setInfoWindowPickupId(initialSelectedPickupId);
    } else if (!selectedPickupId && activeAcceptedPickups.length > 0) {
      setSelectedPickupId(activeAcceptedPickups[0].id);
    }
  }, [initialSelectedPickupId, activeAcceptedPickups.length]);

  // Hydrate unlocked private locations from /pickups/{id}/private/location
  useEffect(() => {
    let active = true;
    activeAcceptedPickups.forEach((p) => {
      if (!privateLocations[p.id]) {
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
  }, [activeAcceptedPickups]);

  // Request GPS permission & continuously track Picker Boy's live coordinates while pickups are active
  const requestAndWatchGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('unavailable');
      setGpsError(
        lang === 'hi'
          ? 'इस डिवाइस ब्राउज़र में GPS समर्थित नहीं है। सहेजे गए पते से नेविगेट करें।'
          : 'GPS is not supported on this browser. Use the saved customer address for navigation.'
      );
      return () => {};
    }

    setGpsStatus('requesting');
    setGpsError(null);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setPickerGps({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude
        });
        setGpsStatus('active');
        setGpsError(null);
      },
      (err) => {
        setGpsStatus(err.code === 1 ? 'denied' : 'unavailable');
        setGpsError(
          err.code === 1
            ? (lang === 'hi'
                ? 'स्थान अनुमति अस्वीकृत है। कृपया ब्राउज़र में GPS अनुमति दें या सहेजे गए पते से नेविगेट करें।'
                : 'Location permission denied. Enable location access in your browser or use manual address navigation.')
            : (lang === 'hi'
                ? 'GPS सिग्नल उपलब्ध नहीं है — सहेजे गए ग्राहक पते से नेविगेट करें।'
                : 'Live GPS signal unavailable — manual address navigation active below.')
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  };

  useEffect(() => {
    const stopWatch = requestAndWatchGps();
    return () => stopWatch();
  }, []);

  const selectedPickup =
    activeAcceptedPickups.find((p) => p.id === selectedPickupId) || activeAcceptedPickups[0] || null;

  const resolvedLocationFor = (p: PickupBooking): { address: string; landmark: string; phone: string; coords: LatLng | null } => {
    const priv = privateLocations[p.id];
    const coords =
      priv?.gpsCoordinates && typeof priv.gpsCoordinates.lat === 'number'
        ? priv.gpsCoordinates
        : p.gpsCoordinates && typeof p.gpsCoordinates.lat === 'number'
        ? p.gpsCoordinates
        : null;
    return {
      address: priv?.address || p.address || p.redactedLocationHint || '',
      landmark: priv?.landmark || p.landmark || '',
      phone: priv?.customerPhone || p.customerPhone || '',
      coords
    };
  };

  const selectedResolved = selectedPickup ? resolvedLocationFor(selectedPickup) : null;
  const mapCenter = pickerGps || selectedResolved?.coords || JAMUI_CENTER_COORDS;

  const getTurnByTurnHref = (pickup: PickupBooking) => {
    const loc = resolvedLocationFor(pickup);
    const destinationParam = loc.coords
      ? `${loc.coords.lat},${loc.coords.lng}`
      : encodeURIComponent(`${loc.address} ${loc.landmark}`.trim());
    const originParam = pickerGps ? `&origin=${pickerGps.lat},${pickerGps.lng}` : '';
    return `https://www.google.com/maps/dir/?api=1&destination=${destinationParam}${originParam}&travelmode=driving`;
  };

  const handleMarkArrivedFromMap = async (pickup: PickupBooking) => {
    setMarkingArrived(true);
    setActionMsg(null);
    try {
      await markPickerArrivedAtLocation(
        pickup.id,
        currentUser.uid,
        currentUser.displayName || 'Picker Partner'
      );
      setActionMsg(
        lang === 'hi'
          ? `आगमन दर्ज (#${pickup.id})! अब निरीक्षण व फोटो अपलोड खोलें।`
          : `Arrival recorded for #${pickup.id}! Customer notified — proceed to inspection & photos.`
      );
      onOpenInspectionForPickup?.({ ...pickup, status: 'arrived' });
    } catch (err: any) {
      setActionMsg(err?.message || 'Could not update arrival status.');
    } finally {
      setMarkingArrived(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl mx-auto">
      
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-slate-900 border border-slate-800 p-4 sm:p-5 rounded-3xl shadow-lg text-white">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-amber-500/20 text-amber-400">
              <Compass className="w-5 h-5" />
            </span>
            <h2 className="text-lg sm:text-xl font-black font-display text-white">
              {lang === 'hi' ? 'स्वीकृत पिकअप व लाइव रोड नेविगेशन' : 'Accepted Pickups & Live Road Navigation'}
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {lang === 'hi'
              ? 'स्वीकृत ऑर्डर्स के लिए सड़क मार्ग दूरी, अनुमानित समय और टर्न-बाई-टर्न नेविगेशन'
              : 'Road driving route, live device GPS tracking, distance & ETA for your accepted orders only'}
          </p>
        </div>

        <div className="flex items-center gap-3 bg-slate-950 px-4 py-2 rounded-2xl border border-slate-800 self-stretch sm:self-auto justify-between">
          <div>
            <span className="block text-[10px] text-slate-500 font-bold uppercase">Accepted Orders</span>
            <span className="text-base font-black text-amber-400 font-mono">
              {activeAcceptedPickups.length}
            </span>
          </div>
          <div className="w-px h-8 bg-slate-800" />
          <button
            type="button"
            onClick={requestAndWatchGps}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
          >
            <LocateFixed className={`w-3.5 h-3.5 ${gpsStatus === 'active' ? 'text-emerald-400' : 'text-amber-400'}`} />
            <span>{gpsStatus === 'requesting' ? 'Locating...' : (lang === 'hi' ? 'GPS अनुमति / रिफ्रेश' : 'Locate / Refresh GPS')}</span>
          </button>
        </div>
      </div>

      {gpsError && (
        <div className="p-3 rounded-2xl bg-amber-950/60 border border-amber-500/50 text-amber-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{gpsError}</span>
          </div>
          {selectedPickup && (
            <a
              href={getTurnByTurnHref(selectedPickup)}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-black text-[11px] whitespace-nowrap inline-flex items-center gap-1"
            >
              <Navigation className="w-3 h-3" />
              <span>Address Directions</span>
            </a>
          )}
        </div>
      )}

      {actionMsg && (
        <div className="p-3 rounded-2xl bg-emerald-950/70 border border-emerald-500/60 text-emerald-200 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {/* Active Route Metrics Strip */}
      {selectedPickup && selectedResolved && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-center text-xs">
          <div className="md:col-span-2">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              Active Destination (#{selectedPickup.id})
            </span>
            <p className="font-bold text-white text-sm truncate">
              {selectedPickup.customerName} — {selectedResolved.address}
            </p>
          </div>
          <div className="flex items-center gap-4 bg-slate-950 px-3.5 py-2 rounded-xl border border-slate-800">
            <div>
              <span className="text-[10px] text-slate-500 font-bold uppercase block">Road Distance</span>
              <span className="text-sm font-black font-mono text-amber-400">{routeStats.distanceText}</span>
            </div>
            <div className="w-px h-7 bg-slate-800" />
            <div>
              <span className="text-[10px] text-slate-500 font-bold uppercase block">Est. Drive ETA</span>
              <span className="text-sm font-black font-mono text-emerald-400">{routeStats.durationText}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={getTurnByTurnHref(selectedPickup)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-md"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Turn-by-Turn</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      )}

      {/* Main Map + Accepted Orders Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        
        {/* Interactive Google Map */}
        <div className="lg:col-span-2 bg-slate-900 rounded-3xl border border-slate-800 overflow-hidden shadow-xl relative min-h-[460px] flex flex-col">
          <div className="absolute top-3 left-3 z-10 flex items-center gap-2 bg-slate-950/90 text-white backdrop-blur-md px-3.5 py-2 rounded-2xl shadow-lg border border-slate-800 text-xs">
            <span className={`w-2.5 h-2.5 rounded-full ${gpsStatus === 'active' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
            <span className="font-bold">
              {gpsStatus === 'active'
                ? `Live Picker GPS Active • ${activeAcceptedPickups.length} Accepted`
                : `Manual / Address Mode • ${activeAcceptedPickups.length} Accepted`}
            </span>
          </div>

          {!apiKey ? (
            <div className="flex-1 min-h-[460px] flex flex-col items-center justify-center p-6 text-center space-y-4 bg-slate-950/60">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center">
                <RouteIcon className="w-7 h-7" />
              </div>
              <div className="max-w-md space-y-1.5">
                <h3 className="text-base font-black text-white">
                  {lang === 'hi' ? 'Google Maps API कुंजी सेट नहीं है' : 'Interactive Map Requires Google Maps API Key'}
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Add <code className="text-amber-300">VITE_GOOGLE_MAPS_API_KEY</code> (with Maps JS API &amp; Routes API enabled) to render live embedded road routing. You can still launch Turn-by-Turn navigation using the saved customer address.
                </p>
              </div>
              {selectedPickup && selectedResolved && (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 max-w-md w-full space-y-2 text-left text-xs">
                  <div className="font-bold text-amber-300">Saved Pickup Address (#{selectedPickup.id}):</div>
                  <p className="text-slate-200">{selectedResolved.address} {selectedResolved.landmark ? `(${selectedResolved.landmark})` : ''}</p>
                  <a
                    href={getTurnByTurnHref(selectedPickup)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-2"
                  >
                    <Navigation className="w-4 h-4" />
                    <span>Open Turn-by-Turn in Google Maps</span>
                  </a>
                </div>
              )}
            </div>
          ) : (
            <div className="w-full h-full flex-1 min-h-[460px]">
              <APIProvider apiKey={apiKey} language={lang} region="IN" libraries={['routes', 'marker']}>
                <GoogleMap
                  mapId="DEMO_MAP_ID"
                  internalUsageAttributionIds={['gmp_git_agentskills_v1']}
                  style={{ width: '100%', height: '100%', minHeight: '460px' }}
                  defaultCenter={mapCenter}
                  defaultZoom={13}
                  gestureHandling="greedy"
                  disableDefaultUI={false}
                >
                  {/* Picker Boy's Live Device Position */}
                  {pickerGps && (
                    <AdvancedMarker position={pickerGps} title="Your Live Location">
                      <div className="w-11 h-11 rounded-2xl bg-amber-500 text-slate-950 flex items-center justify-center text-xl shadow-2xl border-2 border-white ring-4 ring-amber-400/40">
                        🚚
                      </div>
                    </AdvancedMarker>
                  )}

                  {/* Accepted Customer Location Pins */}
                  {activeAcceptedPickups.map((pickup, idx) => {
                    const loc = resolvedLocationFor(pickup);
                    if (!loc.coords) return null;
                    const isSelected = selectedPickup?.id === pickup.id;

                    return (
                      <AdvancedMarker
                        key={pickup.id}
                        position={loc.coords}
                        title={`${pickup.customerName || 'Customer'} - ${loc.address}`}
                        onClick={() => {
                          setSelectedPickupId(pickup.id);
                          setInfoWindowPickupId(pickup.id);
                        }}
                      >
                        <div className={`cursor-pointer transition-transform ${isSelected ? 'scale-115' : 'hover:scale-105'}`}>
                          <div
                            className={`px-2.5 py-1.5 rounded-2xl text-xs font-black shadow-xl flex items-center gap-1.5 border-2 ${
                              isSelected
                                ? 'bg-emerald-600 text-white border-white ring-4 ring-emerald-400/50'
                                : 'bg-slate-900 text-amber-300 border-amber-500'
                            }`}
                          >
                            <span>🏠</span>
                            <span className="whitespace-nowrap font-mono">
                              #{idx + 1} {(pickup.customerName || 'Customer').split(' ')[0]}
                            </span>
                          </div>
                        </div>
                      </AdvancedMarker>
                    );
                  })}

                  {/* Official Road Driving Route via Google Maps Routes SDK */}
                  {pickerGps && selectedResolved?.coords && (
                    <RoadRouteLayer
                      origin={pickerGps}
                      destination={selectedResolved.coords}
                      onRouteCalculated={setRouteStats}
                    />
                  )}

                  {/* InfoWindow */}
                  {infoWindowPickupId && (() => {
                    const target = activeAcceptedPickups.find((p) => p.id === infoWindowPickupId);
                    if (!target) return null;
                    const loc = resolvedLocationFor(target);
                    if (!loc.coords) return null;
                    return (
                      <InfoWindow position={loc.coords} onCloseClick={() => setInfoWindowPickupId(null)}>
                        <div className="p-2 space-y-2 text-slate-900 max-w-[240px]">
                          <h4 className="font-extrabold text-sm text-slate-950">{target.customerName}</h4>
                          <p className="text-xs text-slate-700">{loc.address}</p>
                          {routeStats.source === 'routes_api' && (
                            <div className="text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-1 rounded">
                              🚗 {routeStats.distanceText} • {routeStats.durationText}
                            </div>
                          )}
                          <a
                            href={getTurnByTurnHref(target)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full bg-emerald-700 hover:bg-emerald-800 text-white py-1.5 px-2 rounded-lg font-bold text-[11px] flex items-center justify-center gap-1"
                          >
                            <Navigation className="w-3 h-3" />
                            <span>Start Turn-by-Turn</span>
                          </a>
                        </div>
                      </InfoWindow>
                    );
                  })()}
                </GoogleMap>
              </APIProvider>
            </div>
          )}
        </div>

        {/* Right Panel: Accepted Pickups Queue */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-400 font-bold px-1">
            <span>Accepted Customer Stops ({activeAcceptedPickups.length})</span>
            <span className="text-emerald-400 text-[11px]">Address Unlocked</span>
          </div>

          {activeAcceptedPickups.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-800 flex items-center justify-center mx-auto text-2xl">
                🧭
              </div>
              <h4 className="text-sm font-black text-white">
                {lang === 'hi' ? 'कोई स्वीकृत पिकअप सक्रिय नहीं' : 'No Accepted Pickups Active'}
              </h4>
              <p className="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed">
                {lang === 'hi'
                  ? 'ग्राहक का पता, लाइव GPS और रोड रूट देखने के लिए पहले "My Assigned Pickups" में ऑर्डर ACCEPT करें।'
                  : 'Accept an order in "My Assigned Pickups" first to unlock the customer location and road navigation.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[580px] overflow-y-auto pr-1">
              {activeAcceptedPickups.map((pickup, idx) => {
                const isSelected = selectedPickup?.id === pickup.id;
                const loc = resolvedLocationFor(pickup);

                return (
                  <div
                    key={pickup.id}
                    onClick={() => {
                      setSelectedPickupId(pickup.id);
                      setInfoWindowPickupId(pickup.id);
                    }}
                    className={`p-4 rounded-2xl border transition-all cursor-pointer space-y-2.5 ${
                      isSelected
                        ? 'bg-slate-800 border-amber-400 ring-2 ring-amber-400/20 shadow-lg'
                        : 'bg-slate-900 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-7 h-7 rounded-xl font-mono text-xs font-black flex items-center justify-center shrink-0 ${
                            isSelected ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          #{idx + 1}
                        </span>
                        <div>
                          <h4 className="font-black text-white text-sm leading-tight">
                            {pickup.customerName || 'Customer'}
                          </h4>
                          <span className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
                            <Clock className="w-3 h-3 text-amber-400" />
                            {pickup.date} • {pickup.slot}
                          </span>
                        </div>
                      </div>

                      <span className="font-mono text-[10px] font-black text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded-lg border border-emerald-800/60 uppercase">
                        {pickup.status}
                      </span>
                    </div>

                    <p className="text-xs text-slate-200 font-medium">
                      <MapPin className="w-3.5 h-3.5 text-emerald-400 inline mr-1" />
                      {loc.address} {loc.landmark ? `(${loc.landmark})` : ''}
                    </p>

                    {!loc.coords && (
                      <div className="text-[10px] text-amber-300 bg-amber-950/40 px-2 py-1 rounded-lg border border-amber-500/30">
                        Address-based Turn-by-Turn navigation available (no GPS pin stored).
                      </div>
                    )}

                    <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2">
                      <a
                        href={getTurnByTurnHref(pickup)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="flex-1 py-2 px-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-white font-bold text-xs flex items-center justify-center gap-1.5"
                      >
                        <Navigation className="w-3.5 h-3.5 text-amber-400" />
                        <span>Turn-by-Turn</span>
                      </a>

                      {loc.phone && (
                        <a
                          href={`tel:${loc.phone}`}
                          onClick={(e) => e.stopPropagation()}
                          className="p-2 rounded-xl bg-slate-950 border border-slate-700 text-emerald-400 hover:border-emerald-500"
                          title="Call Customer"
                        >
                          <Phone className="w-3.5 h-3.5" />
                        </a>
                      )}

                      {pickup.status === 'accepted' ? (
                        <button
                          type="button"
                          disabled={markingArrived}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleMarkArrivedFromMap(pickup);
                          }}
                          className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {markingArrived ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>{lang === 'hi' ? 'मैं पहुँच गया (I HAVE ARRIVED)' : 'I HAVE ARRIVED'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenInspectionForPickup?.({
                              ...pickup,
                              address: loc.address,
                              landmark: loc.landmark,
                              customerPhone: loc.phone
                            });
                          }}
                          className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>{lang === 'hi' ? 'निरीक्षण व फोटो खोलें' : 'Open Inspection & Photos'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

      </div>
    </div>
  );
};
