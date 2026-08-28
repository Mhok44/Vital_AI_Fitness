import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// The anon key is designed to be public — it's safe to ship in the browser bundle.
// Real security comes from Row Level Security policies on the database tables
// (see supabase/schema.sql), not from hiding this key.
export const supabaseConfigured = Boolean(url && anonKey);

export const supabase = supabaseConfigured
  ? createClient(url, anonKey)
  : null;
