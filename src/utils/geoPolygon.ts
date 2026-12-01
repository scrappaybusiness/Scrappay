import type { LatLng, ServiceArea, AreaMatchResult } from '../types/assignment';

/**
 * Standard Ray-Casting algorithm for testing if a point is inside a polygon.
 * Works with any closed polygon of 3 or more vertices.
 */
export function isPointInPolygon(point: LatLng, polygon: LatLng[]): boolean {
  if (!point || typeof point.lat !== 'number' || typeof point.lng !== 'number') {
    return false;
  }
  if (!polygon || polygon.length < 3) {
    return false;
  }

  let inside = false;
  const n = polygon.length;

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].lng;
    const yi = polygon[i].lat;
    const xj = polygon[j].lng;
    const yj = polygon[j].lat;

    // Check if the horizontal ray crosses the edge between (xi, yi) and (xj, yj)
    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;

    if (intersect) {
      inside = !inside;
    }
  }

  return inside;
}

export const isPointInsidePolygon = isPointInPolygon;

/**
 * Geographic coordinates for India and operations centers
 */
export const INDIA_CENTER_COORDS: LatLng = {
  lat: 20.5937,
  lng: 78.9629,
};

export const JAMUI_CENTER_COORDS: LatLng = {
  lat: 24.9261,
  lng: 86.2253,
};

/**
 * Standard Indian City Hubs with coordinates, pincodes, and states
 * Supports instant map navigation and service area adjustments all over India
 */
export interface IndianCityHub {
  city: string;
  state: string;
  pincode: string;
  coords: LatLng;
  popularAreas: string[];
}

export const MAJOR_INDIAN_CITIES: IndianCityHub[] = [
  // Bihar & Eastern India
  { city: 'Jamui', state: 'Bihar', pincode: '811307', coords: { lat: 24.9261, lng: 86.2253 }, popularAreas: ['Amrath', 'Mahisaurhi', 'Jamui Town Central', 'Station Road'] },
  { city: 'Patna', state: 'Bihar', pincode: '800001', coords: { lat: 25.5941, lng: 85.1376 }, popularAreas: ['Boring Road', 'Kankarbagh', 'Bailey Road', 'Patliputra', 'Danapur'] },
  { city: 'Gaya', state: 'Bihar', pincode: '823001', coords: { lat: 24.7914, lng: 85.0002 }, popularAreas: ['Civil Lines', 'Bodhgaya Road', 'Rampur', 'Chandauti'] },
  { city: 'Bhagalpur', state: 'Bihar', pincode: '812001', coords: { lat: 25.2425, lng: 87.0143 }, popularAreas: ['Tilkamanjhi', 'Zero Mile', 'Khanjarpur'] },
  { city: 'Muzaffarpur', state: 'Bihar', pincode: '842001', coords: { lat: 26.1209, lng: 85.3647 }, popularAreas: ['Mithanpura', 'Aghoria Bazar', 'Kalambagh Road'] },
  { city: 'Ranchi', state: 'Jharkhand', pincode: '834001', coords: { lat: 23.3441, lng: 85.3096 }, popularAreas: ['Main Road', 'Harmu', 'Lalpur', 'Doranda'] },
  { city: 'Kolkata', state: 'West Bengal', pincode: '700001', coords: { lat: 22.5726, lng: 88.3639 }, popularAreas: ['Salt Lake', 'New Town', 'Park Street', 'Howrah', 'Ballygunge'] },
  
  // Northern India
  { city: 'Delhi / New Delhi', state: 'Delhi', pincode: '110001', coords: { lat: 28.6139, lng: 77.2090 }, popularAreas: ['Connaught Place', 'Dwarka', 'Rohini', 'Lajpat Nagar', 'Karol Bagh'] },
  { city: 'Noida', state: 'Uttar Pradesh', pincode: '201301', coords: { lat: 28.5355, lng: 77.3910 }, popularAreas: ['Sector 18', 'Sector 62', 'Sector 137', 'Greater Noida'] },
  { city: 'Gurugram', state: 'Haryana', pincode: '122001', coords: { lat: 28.4595, lng: 77.0266 }, popularAreas: ['Cyber City', 'Golf Course Road', 'Sohna Road', 'DLF Phase 3'] },
  { city: 'Lucknow', state: 'Uttar Pradesh', pincode: '226001', coords: { lat: 26.8467, lng: 80.9462 }, popularAreas: ['Hazratganj', 'Gomti Nagar', 'Aliganj', 'Indira Nagar'] },
  { city: 'Jaipur', state: 'Rajasthan', pincode: '302001', coords: { lat: 26.9124, lng: 75.7873 }, popularAreas: ['Malviya Nagar', 'Vaishali Nagar', 'Mansarovar', 'C-Scheme'] },
  { city: 'Chandigarh', state: 'Chandigarh', pincode: '160017', coords: { lat: 30.7333, lng: 76.7794 }, popularAreas: ['Sector 17', 'Sector 35', 'Sector 22', 'Industrial Area'] },

  // Western India
  { city: 'Mumbai', state: 'Maharashtra', pincode: '400001', coords: { lat: 19.0760, lng: 72.8777 }, popularAreas: ['Andheri', 'Bandra', 'Borivali', 'Dadar', 'Navi Mumbai', 'Thane'] },
  { city: 'Pune', state: 'Maharashtra', pincode: '411001', coords: { lat: 18.5204, lng: 73.8567 }, popularAreas: ['Kothrud', 'Hinjewadi', 'Viman Nagar', 'Baner', 'Wakad'] },
  { city: 'Ahmedabad', state: 'Gujarat', pincode: '380001', coords: { lat: 23.0225, lng: 72.5714 }, popularAreas: ['Navrangpura', 'SG Highway', 'Bopal', 'Maninagar'] },

  // Southern India
  { city: 'Bengaluru', state: 'Karnataka', pincode: '560001', coords: { lat: 12.9716, lng: 77.5946 }, popularAreas: ['Indiranagar', 'Koramangala', 'Whitefield', 'HSR Layout', 'Jayanagar'] },
  { city: 'Hyderabad', state: 'Telangana', pincode: '500001', coords: { lat: 17.3850, lng: 78.4867 }, popularAreas: ['Hitec City', 'Gachibowli', 'Banjara Hills', 'Jubilee Hills', 'Kukatpally'] },
  { city: 'Chennai', state: 'Tamil Nadu', pincode: '600001', coords: { lat: 13.0827, lng: 80.2707 }, popularAreas: ['T. Nagar', 'Anna Nagar', 'Adyar', 'Velachery', 'OMR'] },

  // Central India
  { city: 'Indore', state: 'Madhya Pradesh', pincode: '452001', coords: { lat: 22.7196, lng: 75.8577 }, popularAreas: ['Vijay Nagar', 'Palasia', 'Rajwada', 'Bhawarkua'] },
  { city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001', coords: { lat: 23.2599, lng: 77.4126 }, popularAreas: ['MP Nagar', 'Arera Colony', 'Kolar Road'] }
];

/**
 * Generates an adjustable boundary box (closed polygon) around any center point in India.
 * @param center - Latitude and longitude of center
 * @param radiusKm - Coverage radius in kilometers (default: 2 km)
 */
export function generateBoundaryBox(center: LatLng, radiusKm = 2): LatLng[] {
  const latDelta = radiusKm / 111;
  const lngDelta = radiusKm / (111 * Math.cos((center.lat * Math.PI) / 180));

  return [
    { lat: Number((center.lat + latDelta).toFixed(5)), lng: Number((center.lng - lngDelta).toFixed(5)) },
    { lat: Number((center.lat + latDelta).toFixed(5)), lng: Number((center.lng + lngDelta).toFixed(5)) },
    { lat: Number((center.lat - latDelta).toFixed(5)), lng: Number((center.lng + lngDelta).toFixed(5)) },
    { lat: Number((center.lat - latDelta).toFixed(5)), lng: Number((center.lng - lngDelta).toFixed(5)) },
  ];
}

/**
 * Searches for an Indian city, state, or PIN code and returns matching coordinates
 */
export function findIndianLocation(query: string): IndianCityHub | null {
  if (!query || query.trim().length === 0) return null;
  const q = query.trim().toLowerCase();

  // Try exact or prefix pincode match
  const pinMatch = MAJOR_INDIAN_CITIES.find(c => c.pincode === q || (q.length >= 3 && c.pincode.startsWith(q)));
  if (pinMatch) return pinMatch;

  // Try city or state name match
  const cityMatch = MAJOR_INDIAN_CITIES.find(
    c => c.city.toLowerCase().includes(q) || c.state.toLowerCase().includes(q)
  );
  if (cityMatch) return cityMatch;

  // Try area match
  const areaMatch = MAJOR_INDIAN_CITIES.find(c =>
    c.popularAreas.some(a => a.toLowerCase().includes(q))
  );
  return areaMatch || null;
}

/**
 * Real Service Area Boundaries in Jamui, Bihar:
 * 1. Amrath: North-Western Jamui block/panchayat (~24.9544° N, 86.1832° E)
 * 2. Mahisaurhi: Western Jamui Town near Bypass & Sikandra Road (~24.9200° N, 86.2200° E)
 * 3. Jamui Town Central: District HQ, Main Market & Kachhari (~24.9261° N, 86.2280° E)
 */
export const DEFAULT_JAMUI_SERVICE_AREAS: ServiceArea[] = [
  {
    id: 'jamui-amrath',
    areaName: 'Amrath',
    street: 'Amrath Panchayat, Main Road',
    areaCode: 'JAM-AMRATH-811307',
    active: true,
    city: 'Jamui',
    state: 'Bihar',
    pincode: '811307',
    assignedPickerUid: null,
    assignedPickerName: null,
    assignedPickerCode: null,
    assignedPickerPhone: null,
    boundary: [
      { lat: 24.9650, lng: 86.1700 },
      { lat: 24.9650, lng: 86.1980 },
      { lat: 24.9430, lng: 86.1980 },
      { lat: 24.9430, lng: 86.1700 },
    ],
    createdAt: '2026-11-10T00:00:00.000Z',
    updatedAt: '2026-11-10T00:00:00.000Z',
  },
  {
    id: 'jamui-mahisaurhi',
    areaName: 'Mahisaurhi',
    street: 'Mahisaurhi Chowk, Sikandra Road',
    areaCode: 'JAM-MAHISAURHI-811307',
    active: true,
    city: 'Jamui',
    state: 'Bihar',
    pincode: '811307',
    assignedPickerUid: null,
    assignedPickerName: null,
    assignedPickerCode: null,
    assignedPickerPhone: null,
    boundary: [
      { lat: 24.9310, lng: 86.2100 },
      { lat: 24.9310, lng: 86.2260 },
      { lat: 24.9120, lng: 86.2260 },
      { lat: 24.9120, lng: 86.2100 },
    ],
    createdAt: '2026-11-10T00:00:00.000Z',
    updatedAt: '2026-11-10T00:00:00.000Z',
  },
  {
    id: 'jamui-town',
    areaName: 'Jamui Town',
    street: 'Station Road / Kachhari Road',
    areaCode: 'JAM-TOWN-811307',
    active: true,
    city: 'Jamui',
    state: 'Bihar',
    pincode: '811307',
    assignedPickerUid: null,
    assignedPickerName: null,
    assignedPickerCode: null,
    assignedPickerPhone: null,
    boundary: [
      { lat: 24.9380, lng: 86.2265 },
      { lat: 24.9380, lng: 86.2480 },
      { lat: 24.9150, lng: 86.2480 },
      { lat: 24.9150, lng: 86.2265 },
    ],
    createdAt: '2026-11-10T00:00:00.000Z',
    updatedAt: '2026-11-10T00:00:00.000Z',
  },
];

/**
 * Evaluates given coordinates against configured service areas.
 * Returns the matching active service area, or null if outside.
 */
export function detectServiceAreaByCoords(
  coords: LatLng | null | undefined,
  areas: ServiceArea[]
): ServiceArea | null {
  if (!coords) return null;

  const activeAreas = areas.filter((a) => a.active && a.boundary && a.boundary.length >= 3);

  for (const area of activeAreas) {
    if (isPointInPolygon(coords, area.boundary)) {
      return area;
    }
  }

  return null;
}

/**
 * Resolves the hybrid area selection logic:
 * Handles:
 * 1. GPS area and selected area match -> Confirmed
 * 2. GPS area and selected area differ -> Flagged for review
 * 3. GPS unavailable -> Manual selection
 * 4. Outside all configured areas -> Needs admin review
 */
export function resolveHybridAreaSelection(
  coords: LatLng | null | undefined,
  selectedAreaId: string | null | undefined,
  areas: ServiceArea[]
): AreaMatchResult {
  const detectedArea = detectServiceAreaByCoords(coords, areas);
  const selectedArea = areas.find((a) => a.id === selectedAreaId) || null;

  // Case 1: GPS Detected & Customer has selected an area
  if (detectedArea && selectedArea) {
    if (detectedArea.id === selectedArea.id) {
      return {
        detectedAreaId: detectedArea.id,
        detectedAreaName: detectedArea.areaName,
        selectedAreaId: selectedArea.id,
        selectedAreaName: selectedArea.areaName,
        finalAreaId: detectedArea.id,
        finalAreaName: detectedArea.areaName,
        assignmentMethod: 'gps_confirmed',
        isMismatch: false,
        isOutsideAllAreas: false,
        requiresAdminReview: false,
      };
    } else {
      // Mismatch between GPS detection and manual customer selection
      return {
        detectedAreaId: detectedArea.id,
        detectedAreaName: detectedArea.areaName,
        selectedAreaId: selectedArea.id,
        selectedAreaName: selectedArea.areaName,
        finalAreaId: selectedArea.id, // Honor confirmed manual selection, but flag for review
        finalAreaName: selectedArea.areaName,
        assignmentMethod: 'mismatch_flagged',
        isMismatch: true,
        isOutsideAllAreas: false,
        requiresAdminReview: true,
        reviewReason: `GPS detected "${detectedArea.areaName}" but customer selected "${selectedArea.areaName}". Requires verification.`,
      };
    }
  }

  // Case 2: GPS Detected but customer didn't manually pick
  if (detectedArea && !selectedArea) {
    return {
      detectedAreaId: detectedArea.id,
      detectedAreaName: detectedArea.areaName,
      selectedAreaId: null,
      selectedAreaName: null,
      finalAreaId: detectedArea.id,
      finalAreaName: detectedArea.areaName,
      assignmentMethod: 'gps_confirmed',
      isMismatch: false,
      isOutsideAllAreas: false,
      requiresAdminReview: false,
    };
  }

  // Case 3: GPS Unavailable, but customer picked manual area
  if (!detectedArea && selectedArea) {
    return {
      detectedAreaId: null,
      detectedAreaName: null,
      selectedAreaId: selectedArea.id,
      selectedAreaName: selectedArea.areaName,
      finalAreaId: selectedArea.id,
      finalAreaName: selectedArea.areaName,
      assignmentMethod: 'manual_selection',
      isMismatch: false,
      isOutsideAllAreas: Boolean(coords), // If coords were provided but outside, flag
      requiresAdminReview: Boolean(coords), // If coords outside all areas, needs review
      reviewReason: coords
        ? `Coordinates (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}) fall outside active Jamui polygons.`
        : undefined,
    };
  }

  // Case 4: No GPS match and no manual selection
  return {
    detectedAreaId: null,
    detectedAreaName: null,
    selectedAreaId: null,
    selectedAreaName: null,
    finalAreaId: null,
    finalAreaName: null,
    assignmentMethod: 'unassigned',
    isMismatch: false,
    isOutsideAllAreas: true,
    requiresAdminReview: true,
    reviewReason: 'No valid service area detected or selected. Requires admin triage.',
  };
}
