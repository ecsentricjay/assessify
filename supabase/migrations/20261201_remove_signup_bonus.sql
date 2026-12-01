-- ============================================================================
-- Remove the ₦1000 student signup bonus — run ONCE in the Supabase SQL editor.
-- Safe to re-run. Only affects wallets created from now on; existing balances are untouched.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_wallet_for_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.wallets (
    user_id, balance, total_funded, total_spent,
    lifetime_earned, lifetime_spent, lifetime_withdrawn,
    created_at, updated_at
  ) VALUES (
    NEW.id,
    0, 0,          -- no signup bonus: every new wallet starts empty
    0, 0, 0, 0,
    NOW(), NOW()
  )
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;
