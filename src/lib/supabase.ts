// Portfolio demo runs on a localStorage-backed mock adapter (see ./demoDb.ts).
// In production, this module initializes @supabase/supabase-js with env keys.
export const isDemoMode = true;
export const isSupabaseConfigured = true;
export const isDiscordOAuthEnabled = false;
export const supabase = null;
