import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';
import type { Database } from '@/types/database';

export async function createClient() {
 const cookieStore = await cookies();

 return createServerClient<Database>(
 process.env.NEXT_PUBLIC_SUPABASE_URL!,
 process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
 {
 cookies: {
 getAll() {
 return cookieStore.getAll();
 },
 setAll(cookiesToSet) {
 try {
 cookiesToSet.forEach(({ name, value, options }) =>
 cookieStore.set(name, value, options));
 } catch {
 // Called from Server Component - middleware handles refresh
 }
 },
 },
 });
}

/** Do not replace browser cookies until the newly authenticated profile is verified. */
export async function createLoginClient() {
 const cookieStore = await cookies();
 const staged = new Map<string, { name: string; value: string; options: CookieOptions }>();
 const budget = AbortSignal.timeout(12_000);
 const supabase = createServerClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  {
   global: {
    fetch(input, init) {
     const inherited = init?.signal ?? (input instanceof Request ? input.signal : undefined);
     const signal = inherited ? AbortSignal.any([budget, inherited]) : budget;
     return fetch(input, { ...init, signal });
    },
   },
   cookies: {
    getAll() {
     const values = new Map(cookieStore.getAll().map(({ name, value }) => [name, value]));
     for (const { name, value } of staged.values()) values.set(name, value);
     return Array.from(values, ([name, value]) => ({ name, value }));
    },
    setAll(changes) {
     for (const change of changes) staged.set(change.name, change);
    },
   },
  },
 );

 return {
  supabase,
  commitSession() {
   for (const { name, value, options } of staged.values()) {
    cookieStore.set(name, value, options);
   }
  },
 };
}

export async function createServiceClient() {
 const cookieStore = await cookies();

 return createServerClient<Database>(
 process.env.NEXT_PUBLIC_SUPABASE_URL!,
 process.env.SUPABASE_SERVICE_ROLE_KEY!,
 {
 cookies: {
 getAll() {
 return cookieStore.getAll();
 },
 setAll(cookiesToSet) {
 try {
 cookiesToSet.forEach(({ name, value, options }) =>
 cookieStore.set(name, value, options));
 } catch {
 // Server Component context
 }
 },
 },
 });
}
