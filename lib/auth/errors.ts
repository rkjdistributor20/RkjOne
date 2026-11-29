const AUTH_ERROR_BM: Record<string, string> = {
 'Invalid login credentials': 'Email atau kata laluan tidak betul.',
 'Email not confirmed': 'Email belum disahkan - hubungi admin HQ.',
 'Too many requests': 'Terlalu banyak percubaan - cuba lagi sebentar.',
};

export function mapAuthError(message: string): string {
 return AUTH_ERROR_BM[message] ?? message;
}

export const AUTH_UNAVAILABLE_MESSAGE =
 'Perkhidmatan log masuk terganggu sementara. Cuba sebentar lagi; tidak perlu tukar kata laluan.';

export function isTemporaryAuthFailure(error: {
 name?: string;
 code?: string;
 status?: number;
 } | null | undefined): boolean {
 return Boolean(error && (
  error.name === 'AuthRetryableFetchError'
  || error.code === 'request_timeout'
  || error.code === 'unexpected_failure'
  || error.status === 0
  || (typeof error.status === 'number' && error.status >= 500)
 ));
}

export function safeRedirectPath(path: string | null): string {
 const redirect = path ?? '/dashboard';
 if (redirect.startsWith('/') && !redirect.startsWith('//') && !redirect.includes('://')) {
 return redirect;
 }
 return '/dashboard';
}
