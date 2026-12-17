import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;

/** Service-role client: bypasses RLS, used only for server-only writes. */
export const admin: SupabaseClient | null =
  url && secret ? createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
