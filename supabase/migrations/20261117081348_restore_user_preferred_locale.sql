-- The migration ledger recorded this column as installed, but the live users
-- table is missing it. Restore the additive profile field used by auth/me.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS preferred_locale TEXT;

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_preferred_locale_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_preferred_locale_check
  CHECK (preferred_locale IS NULL OR preferred_locale IN ('en', 'zh-CN', 'ms'));;
