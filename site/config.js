// Public, non-secret runtime config for rfps.gjh-inc.com. The anon/publishable key is designed to be public; RLS on schema `rfps`
// (allowlist rfps.app_users) protects the data. NEVER put the service/secret key here.
window.RFPS_CONFIG = {
  supabaseUrl: 'https://ocfumwfeqccdwoawqlmg.supabase.co',   // project gjhtest
  supabaseAnonKey: 'REPLACE_WITH_ANON_OR_PUBLISHABLE_KEY',    // set at deploy time (scripts/check-site.mjs fails on secret-looking keys)
  schema: 'rfps',
};
