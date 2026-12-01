-- Run in the Supabase SQL editor and send the result rows back.
-- 1) Functions that mention wallets and a 1000 amount (the signup-bonus trigger function)
SELECT n.nspname AS schema, p.proname AS function_name, p.prosrc AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'auth')
  AND p.prokind = 'f'
  AND p.prosrc ILIKE '%wallet%'
  AND (p.prosrc ILIKE '%1000%' OR p.prosrc ILIKE '%bonus%');

-- 2) Triggers that call them
SELECT event_object_schema, event_object_table, trigger_name, action_timing, event_manipulation, action_statement
FROM information_schema.triggers
WHERE action_statement ILIKE '%wallet%' OR action_statement ILIKE '%new_user%' OR action_statement ILIKE '%bonus%';

-- 3) A column default of 1000 on the wallets table?
SELECT column_name, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'wallets' AND column_default IS NOT NULL;
