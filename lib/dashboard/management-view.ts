import { isGroupOwnerMetadata } from '@/lib/hr/group-owner';

export function managementView(role: string, metadata: unknown) {
 if (role === 'SUPER_ADMIN') return isGroupOwnerMetadata(metadata) ? 'owner' : 'admin';
 if (role === 'ADMIN') return 'admin';
 return null;
}

export function managementDashboardReturn(value: unknown) {
 if (typeof value !== 'string') return null;
 const [path, query, ...extra] = value.split('?');
 if (path !== '/dashboard' || extra.length || value.length > 300 || value.includes('#')) return null;
 const params = new URLSearchParams(query);
 const allowed = new Set(['hq_region', 'hq_branch', 'hq_period','store_area','store_branch','store_status']);
 if ([...params.keys()].some(key => !allowed.has(key) || params.getAll(key).length !== 1)) return null;
 for (const key of ['hq_region', 'hq_branch','store_branch']) {
  const id = params.get(key);
  if (id && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return null;
 }
 const period = params.get('hq_period');
 if (period && !['today','week','month'].includes(period)) return null;
 const storeStatus=params.get('store_status');
 if (storeStatus && !['open','cover','risk'].includes(storeStatus)) return null;
 const storeArea=params.get('store_area');
 if (storeArea && !/^[\p{L}\p{N} .-]{1,80}$/u.test(storeArea)) return null;
 return params.size ? `/dashboard?${params}` : '/dashboard';
}
