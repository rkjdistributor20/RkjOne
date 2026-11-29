import { NextResponse } from 'next/server';

import { AUTH_UNAVAILABLE_MESSAGE, isTemporaryAuthFailure } from '@/lib/auth/errors';
import { enforceRateLimit } from '@/lib/security/rate-limit';
import { createLoginClient } from '@/lib/supabase/server';

type LoginBody = {
  email?: unknown;
  password?: unknown;
};

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      Pragma: 'no-cache',
    },
  });
}

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, {
    key: 'auth-login',
    limit: 10,
    windowMs: 10 * 60 * 1000,
  });
  if (limited) return limited;

  const rawBody: unknown = await request.json().catch(() => null);
  const body: LoginBody = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
    ? rawBody as LoginBody
    : {};
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !password || email.length > 254 || password.length > 4096) {
    return json({ error: 'Email atau kata laluan tidak sah.' }, 400);
  }

  try {
    const { supabase, commitSession } = await createLoginClient();
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (isTemporaryAuthFailure(authError)) {
      return json({ error: AUTH_UNAVAILABLE_MESSAGE, code: 'AUTH_SERVICE_UNAVAILABLE' }, 503);
    }
    if (authError?.status === 429) {
      return json({ error: 'Terlalu banyak percubaan. Cuba semula selepas beberapa minit.' }, 429);
    }
    if (authError || !authData.user || !authData.session) {
      return json({
        error: authError?.code === 'email_not_confirmed'
          ? 'Email belum disahkan. Hubungi admin HQ.'
          : 'Email atau kata laluan tidak betul.',
      }, 401);
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, status')
      .eq('id', authData.user.id)
      .maybeSingle();

    // An unsuccessful profile lookup is not a missing or inactive account.
    // Leave incoming cookies and any other device sessions untouched.
    if (profileError) {
      return json({ error: AUTH_UNAVAILABLE_MESSAGE, code: 'PROFILE_SERVICE_UNAVAILABLE' }, 503);
    }
    if (!profile) return json({ error: 'Profil pengguna tidak ditemui.' }, 403);
    if (profile.status !== 'ACTIVE') return json({ error: 'Akaun tidak aktif.' }, 403);

    commitSession();
    return json({ success: true, role: profile.role });
  } catch {
    return json({ error: AUTH_UNAVAILABLE_MESSAGE, code: 'AUTH_SERVICE_UNAVAILABLE' }, 503);
  }
}
