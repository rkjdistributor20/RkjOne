import type { ApprovalRequest } from './types';

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
 const res = await fetch(url, {
 ...options,
 cache: 'no-store',
 headers: { 'Content-Type': 'application/json' },
 });
 const data = await res.json();
 if (!res.ok) throw new Error(data.error ?? 'Request failed');
 return data;
}

export async function fetchApprovals(status = 'PENDING', branch?: string, requestId?: string) {
 const params = new URLSearchParams();
 if (status) params.set('status',status);
 if (branch) params.set('branch',branch);
 if (requestId) params.set('request',requestId);
 return fetchJson<{ approvals: ApprovalRequest[] }>(`/api/approvals${params.size ? `?${params}` : ''}`);
}

export async function approveRequest(id: string) {
 return fetchJson<{ result: unknown }>(`/api/approvals/${id}/approve`, { method: 'POST' });
}

export async function rejectRequest(id: string, reason?: string) {
 return fetchJson<{ result: unknown }>(`/api/approvals/${id}/reject`, {
 method: 'POST',
 body: JSON.stringify({ reason }),
 });
}
