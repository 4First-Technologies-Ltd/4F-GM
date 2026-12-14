'use client';

/**
 * Services (installation, leak checks, repairs): browsing, booking with a call-out fee, and the
 * provider's side. Backend routes/services.ts and routes/vendorServices.ts, rules in lib/services.ts.
 */
import { API_BASE_URL, apiRequest } from './api';

export type ServiceCategory = 'INSTALLATION' | 'LEAK_CHECK' | 'CYLINDER_REPAIR' | 'REGULATOR_REPAIR' | 'COOKER_REPAIR' | 'MAINTENANCE' | 'OTHER';
export type ServiceRequestStatus = 'PENDING_PAYMENT' | 'REQUESTED' | 'ACCEPTED' | 'IN_PROGRESS' | 'COMPLETED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';

export const SERVICE_CATEGORY_LABEL: Record<ServiceCategory, string> = {
  INSTALLATION: 'Installation',
  LEAK_CHECK: 'Leak check',
  CYLINDER_REPAIR: 'Cylinder repair',
  REGULATOR_REPAIR: 'Regulator repair',
  COOKER_REPAIR: 'Cooker repair',
  MAINTENANCE: 'Maintenance',
  OTHER: 'Other'
};

export const REQUEST_STATUS_LABEL: Record<ServiceRequestStatus, string> = {
  PENDING_PAYMENT: 'Waiting for payment',
  REQUESTED: 'Waiting for the provider',
  ACCEPTED: 'Accepted',
  IN_PROGRESS: 'Provider on site',
  COMPLETED: 'Completed',
  DECLINED: 'Declined (refund on its way)',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Not paid'
};

export interface PublicService {
  id: string;
  category: ServiceCategory;
  categoryLabel: string;
  title: string;
  description: string | null;
  calloutFee: number;
  pricingNote: string | null;
  areas: string[];
  radiusKm: number | null;
  imageUrl: string | null;
  distanceKm: number | null;
  rating: { average: number; count: number };
  /** Featured by 4FG or by the business's plan. */
  featured?: boolean;
  /** The branch nearest the visitor (else the first); null = the whole business. */
  branch: { id: string; name: string; isMain: boolean; city: string | null; state: string | null } | null;
  /** Every branch it is offered from (empty = the whole business). */
  branches?: { id: string; name: string; isMain: boolean; city: string | null; state: string | null }[];
  vendor: { id: string; businessName: string; city: string | null; state: string | null; logoUrl: string | null; verified: boolean };
}

export interface CustomerServiceRequest {
  id: string;
  status: ServiceRequestStatus;
  address: string;
  preferredTime: string;
  notes: string | null;
  calloutFee: number;
  completionPin: string;
  paidAt: string | null;
  acceptedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  closedAt: string | null;
  closeReason: string | null;
  createdAt: string;
  service: { id: string; title: string; category: ServiceCategory; pricingNote: string | null };
  vendor: { id: string; businessName: string; phone: string | null };
}

export interface VendorService {
  id: string;
  /** LEGACY: the first branch. */
  branchId: string | null;
  /** The branches it is offered from; empty = the whole business. */
  branchIds?: string[];
  /** False for staff when it also covers branches they do not work on. */
  canEdit?: boolean;
  category: ServiceCategory;
  title: string;
  description: string | null;
  calloutFee: number;
  pricingNote: string | null;
  areas: string[];
  radiusKm: number | null;
  imageUrl: string | null;
  isActive: boolean;
}

export interface VendorServiceRequest {
  id: string;
  /** The branch serving the visit (nearest the address); null = the business as a whole. */
  branch?: { id: string; name: string } | null;
  /** Staff never see the customer's name (vendor staff roles); `customer.name` is then a placeholder. */
  customerHidden?: boolean;
  status: ServiceRequestStatus;
  address: string;
  preferredTime: string;
  notes: string | null;
  calloutFee: number;
  payout: { gross: number; commission: number; net: number; commissionPercent: number };
  createdAt: string;
  closeReason: string | null;
  service: { id: string; title: string; category: ServiceCategory };
  customer: { name: string; phone: string | null };
}

export type ServicePayload = {
  category: ServiceCategory;
  title: string;
  description?: string;
  calloutFee: number;
  pricingNote?: string;
  areas?: string[];
  radiusKm?: number | null;
  branchId?: string | null;
  /** The branches it is offered from; [] = the whole business. Wins over branchId. */
  branchIds?: string[];
  isActive?: boolean;
};

/** Public browsing works without an account (no auth header). */
export async function fetchServices(params: { category?: string; q?: string; near?: { lat?: number; lng?: number; state?: string } | null }) {
  const q = new URLSearchParams();
  if (params.category) q.set('category', params.category);
  if (params.q?.trim()) q.set('q', params.q.trim());
  if (params.near?.lat != null && params.near?.lng != null) {
    q.set('lat', params.near.lat.toFixed(4));
    q.set('lng', params.near.lng.toFixed(4));
  } else if (params.near?.state) q.set('state', params.near.state);
  const res = await fetch(`${API_BASE_URL}/api/services?${q.toString()}`);
  if (!res.ok) throw new Error('Could not load services');
  return (await res.json()) as { categories: { id: ServiceCategory; label: string }[]; services: PublicService[] };
}

export async function fetchService(id: string): Promise<PublicService | null> {
  const res = await fetch(`${API_BASE_URL}/api/services/${encodeURIComponent(id)}`);
  if (!res.ok) return null;
  return ((await res.json()) as { service: PublicService }).service;
}

export const servicesApi = {
  book(id: string, input: { address: string; preferredTime: string; notes?: string; paymentProvider?: string }) {
    return apiRequest<{ requestId: string; reference: string; authorizationUrl: string; amount: number }>(`/api/services/${id}/book`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ ...input, platform: 'web' })
    });
  },
  verify(reference: string) {
    return apiRequest<{ state: 'paid' | 'pending' | 'failed' }>('/api/services/requests/verify', { method: 'POST', auth: true, body: JSON.stringify({ reference }) });
  },
  async mine() {
    return (await apiRequest<{ requests: CustomerServiceRequest[] }>('/api/services/requests/mine', { auth: true })).requests;
  },
  async request(id: string) {
    return (await apiRequest<{ request: CustomerServiceRequest & { paymentRef: string | null } }>(`/api/services/requests/${id}`, { auth: true })).request;
  },
  cancel(id: string) {
    return apiRequest(`/api/services/requests/${id}/cancel`, { method: 'POST', auth: true });
  }
};

export const vendorServicesApi = {
  async list() {
    return (await apiRequest<{ services: VendorService[] }>('/api/vendor/services', { auth: true })).services;
  },
  async create(p: ServicePayload) {
    return (await apiRequest<{ service: VendorService }>('/api/vendor/services', { method: 'POST', auth: true, body: JSON.stringify(p) })).service;
  },
  async update(id: string, p: Partial<ServicePayload>) {
    return (await apiRequest<{ service: VendorService }>(`/api/vendor/services/${id}`, { method: 'PATCH', auth: true, body: JSON.stringify(p) })).service;
  },
  async requests() {
    return (await apiRequest<{ requests: VendorServiceRequest[] }>('/api/vendor/services/requests', { auth: true })).requests;
  },
  act(id: string, action: 'accept' | 'start' | 'decline' | 'cancel' | 'complete', body?: Record<string, unknown>) {
    return apiRequest(`/api/vendor/services/requests/${id}/${action}`, { method: 'POST', auth: true, body: JSON.stringify(body ?? {}) });
  }
};
