import { createClient } from "@supabase/supabase-js";

// Public values only (the publishable key ships in every client). AI provider keys stay in ZDEP's edge secrets.
export const SUPABASE_URL: string =
  import.meta.env.VITE_SUPABASE_URL ?? "https://jvyyafqclmndtmtosnfk.supabase.co";
export const SUPABASE_KEY: string =
  import.meta.env.VITE_SUPABASE_KEY ?? "sb_publishable_sveM9rpnv-It43lakMPFVw_8OeIH0vV";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: "zdep-cash-auth" },
});

export const DEMO = import.meta.env.VITE_DEMO === "1";
