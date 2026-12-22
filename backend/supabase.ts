import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

// Shares the one browser client singleton with components/providers/auth.tsx
// so there's a single GoTrue instance and one session for RLS checks.
export const supabase = createClient();

// Public discovery must use the anon role even when the visitor has a session.
let publicSupabase: ReturnType<typeof createSupabaseClient> | undefined;

export function getPublicSupabaseClient() {
  if (publicSupabase) return publicSupabase;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) throw new Error("Supabase public client is not configured");

  publicSupabase = createSupabaseClient(supabaseUrl, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
      storageKey: "mywisata-public-anon",
    },
  });
  return publicSupabase;
}
