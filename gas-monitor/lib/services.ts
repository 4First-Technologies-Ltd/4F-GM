/**
 * Services (installation, leak checks, repairs): browsing, booking with a call-out fee, and the
 * provider's side. Mirrors the website's lib/services.ts; backend routes/services.ts and
 * routes/vendorServices.ts.
 */
import { apiRequest } from './api';

export type ServiceCategory = 'INSTALLATION' | 'LEAK_CHECK' | 'CYLINDER_REPAIR' | 'REGULATOR_REPAIR' | 'COOKER_REPAIR' | 'MAINTENANCE' | 'OTHER';
export type ServiceRequestStatus = 'PENDING_PAYMENT' | 'REQUESTED' | 'ACCEPTED' | 'IN_PROGRESS' | 'COMPLETED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';

export const SERVICE_CATEGORY_LABEL: Record<ServiceCategory, string> = {
  INSTALLATION: 'Installation',
  LEAK_CHECK: 'Leak check',
  CYLINDER_REPAIR: 'Cylinder repair',
  REGULATOR_REPAIR: 'Regulator repair',
  COOKER_REPAIR: 'Cooker repair',
  MAINTENANCE: 'Maintenance',
  OTHER: 'Other',
};

export const REQUEST_STATUS_LABEL: Record<ServiceRequestStatus, string> = {
  PENDING_PAYMENT: 'Waiting for payment',
  REQUESTED: 'Waiting for the provider',
  ACCEPTED: 'Accepted',
  IN_PROGRESS: 'Provider on site',
  COMPLETED: 'Completed',
  DECLINED: 'Declined (refund on its way)',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Not paid',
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
  branch: { id: string; name: string; city: string | null; state: string | null } | null;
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
  closeReason: string | null;
  createdAt: string;
  service: { id: string; title: string; category: ServiceCategory; pricingNote: string | null };
  vendor: { id: string; businessName: string; phone: string | null };
}

export interface VendorService {
  id: string;
  category: ServiceCategory;
  title: string;
  description: string | null;
  calloutFee: number;
  pricingNote: string | null;
  areas: string[];
  radiusKm: number | null;
  isActive: boolean;
  /** The branches it is offered from; empty = the whole business. */
  branchIds?: string[];
}

export interface VendorServiceRequest {
  id: string;
  /** The branch serving the visit (nearest the address); null = the business as a whole. */
  branch?: { id: string; name: string } | null;
  status: ServiceRequestStatus;
  address: string;
  preferredTime: string;
  notes: string | null;
  calloutFee: number;
  payout: { gross: number; commission: number; net: number; commissionPercent: number };
  createdAt: string;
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
  /** The branches it is offered from; [] = the whole business. */
  branchIds?: string[];
  isActive?: boolean;
};

export const servicesApi = {
  list(params: { category?: string; q?: string; near?: { lat?: number; lng?: number; state?: string | null } | null }) {
    const q = new URLSearchParams();
    if (params.category) q.set('category', params.category);
    if (params.q?.trim()) q.set('q', params.q.trim());
    if (params.near?.lat != null && params.near?.lng != null) {
      q.set('lat', params.near.lat.toFixed(4));
      q.set('lng', params.near.lng.toFixed(4));
    } else if (params.near?.state) q.set('state', params.near.state);
    return apiRequest<{ services: PublicService[] }>(`/api/services?${q.toString()}`);
  },
  async get(id: string) {
    return (await apiRequest<{ service: PublicService }>(`/api/services/${id}`)).service;
  },
  /** The app intercepts the payment callback in its WebView. */
  book(id: string, input: { address: string; preferredTime: string; notes?: string; paymentProvider?: string }) {
    return apiRequest<{ requestId: string; reference: string; authorizationUrl: string; amount: number }>(`/api/services/${id}/book`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ ...input, platform: 'app' }),
    });
  },
  verify(reference: string) {
    return apiRequest<{ state: 'paid' | 'pending' | 'failed' }>('/api/services/requests/verify', { method: 'POST', auth: true, body: JSON.stringify({ reference }) });
  },
  async mine() {
    return (await apiRequest<{ requests: CustomerServiceRequest[] }>('/api/services/requests/mine', { auth: true })).requests;
  },
  async request(id: string) {
    return (await apiRequest<{ request: CustomerServiceRequest }>(`/api/services/requests/${id}`, { auth: true })).request;
  },
  cancel(id: string) {
    return apiRequest(`/api/services/requests/${id}/cancel`, { method: 'POST', auth: true });
  },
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
  },
};
