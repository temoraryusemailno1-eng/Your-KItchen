/* ------------------------------------------------------------------
   YOUR KITCHEN - the ONLY file you must edit.
   Supabase dashboard -> Project Settings -> API
     SUPABASE_URL      = "Project URL"
     SUPABASE_ANON_KEY = "anon public" key (the long one that starts with eyJ...)
   NEVER paste the "service_role" key here.

   AUTH_MODE
     "otp" = login with a phone OTP (needs an SMS provider in Supabase, see SETUP.md Step 3)
     "pin" = phone + PIN (free, no SMS). Use only while testing, then switch to "otp".
------------------------------------------------------------------- */
window.YK_CONFIG = {
  SUPABASE_URL: "https://phudfdkeplxmsfrtabts.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBodWRmZGtlcGx4bXNmcnRhYnRzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNjUyOTIsImV4cCI6MjExMTk0MTI5Mn0.TYiKAEaIiGrsMLSpvRdjl2Poy2BkWFFOPSNLb89oDcI",
  AUTH_MODE: "pin"
};
