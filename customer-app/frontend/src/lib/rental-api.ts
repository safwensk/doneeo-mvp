import { api } from './api';

export type RentalCondition = 'ready' | 'inspection_due' | 'maintenance';
export type RentalRateUnit = 'day' | 'hour';
export type RentalWindow = { start: string; end: string };
export type RentalSupplier = {
  id: string;
  name: string;
  type: 'owned' | 'partner';
  address: string;
  area: string;
  contact: string;
  hours: string;
  latitude: number | null;
  longitude: number | null;
  active: boolean;
};

export type RentalListingInput = {
  supplierId?: string | null;
  name: string;
  category: string;
  specs: string;
  condition: RentalCondition;
  quantity: number;
  rateCents: number;
  rateUnit: RentalRateUnit;
  depositCents: number;
  pickupAddress: string;
  pickupContact?: string;
  area: string;
  latitude: number | null;
  longitude: number | null;
  availableFrom: string | null;
  availableUntil: string | null;
  blackouts: RentalWindow[];
  active: boolean;
};

export type RentalListing = RentalListingInput & {
  id: string;
  supplierId: string | null;
  ownerAccountId: string | null;
  ownerName: string;
  pickupContact: string;
};

export type RentalBookingStatus = 'held' | 'confirmed' | 'picked_up' | 'returned' | 'cancelled' | 'expired';
export type RentalSourceType = 'individual' | 'partner' | 'owned';
export type RentalBooking = {
  customerApproved?: boolean | null;
  id: string;
  workCaseId: string;
  workOrderReference: string;
  listingId: string;
  itemName: string;
  quantity: number;
  pickupAt: string;
  returnAt: string;
  collector: string;
  collectorAccountId: string | null;
  status: RentalBookingStatus;
  holdExpiresAt: string | null;
  rateTotalCents: number;
  depositTotalCents: number;
  pickupAddress: string | null;
  pickupContact: string | null;
  pickupCondition: string;
  returnCondition: string;
  note: string;
  pickedUpAt: string | null;
  returnedAt: string | null;
  overdue: boolean;
  sourceName?: string | null;
  sourceType?: RentalSourceType | null;
};

export type RentalOverview = {
  suppliers: RentalSupplier[];
  listings: RentalListing[];
  bookings: RentalBooking[];
};

export const rentalConditions: Record<RentalCondition, string> = {
  ready: 'Ready to rent', inspection_due: 'Inspection due', maintenance: 'In maintenance',
};

export const rentalCategories = [
  'Power tools', 'Hand tools', 'Measuring & testing', 'Moving & material handling',
  'Cleaning & floor care', 'Lawn & garden', 'Ladders & access', 'Building & renovation',
  'Safety equipment', 'Trailers & transport', 'Event equipment',
];

export const rentalBookingStatuses: Record<RentalBookingStatus, string> = {
  held: 'On hold', confirmed: 'Confirmed', picked_up: 'Picked up', returned: 'Returned', cancelled: 'Cancelled', expired: 'Expired',
};

const ownerRentalPath = '/api/rentals/owner';
function saveOwnerListing(listing: RentalListingInput, id?: string) {
  return api<RentalListing>(ownerRentalPath + '/listings' + (id ? '/' + encodeURIComponent(id) : ''), listing);
}

export const ownerRentalsApi = {
  overview: () => api<RentalOverview>(ownerRentalPath),
  save: saveOwnerListing,
  setActive: ({ id, ownerAccountId: _ownerId, ownerName: _ownerName, ...fields }: RentalListing, active: boolean) =>
    saveOwnerListing({ ...fields, active }, id),
};

export function rentalInputDate(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.valueOf())) return '';
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function rentalIsoDate(local: string): string | null {
  if (!local) return null;
  const date = new Date(local);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

export function rentalDate(iso?: string | null, timeZone?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.valueOf()) ? '—' : new Intl.DateTimeFormat('en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone,
  }).format(date);
}
