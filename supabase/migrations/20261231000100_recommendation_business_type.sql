-- Add optional 7-type business_type column to vendor_recommendations so
-- New recommendation, Vendor invite, and Become a Vendor share the same
-- canonical business category taxonomy while keeping public.categories as the
-- 4 core marketplace categories (food, activity, accommodation, retail).

ALTER TABLE public.vendor_recommendations
  ADD COLUMN IF NOT EXISTS business_type text;

ALTER TABLE public.vendor_recommendations
  DROP CONSTRAINT IF EXISTS vendor_recommendations_business_type_check;

ALTER TABLE public.vendor_recommendations
  ADD CONSTRAINT vendor_recommendations_business_type_check
  CHECK (
    business_type IS NULL
    OR business_type IN (
      'restaurant',
      'tour_operator',
      'accommodation',
      'retail',
      'wellness',
      'adventure',
      'other'
    )
  );

UPDATE public.vendor_recommendations vr
SET business_type = CASE c.slug
  WHEN 'food' THEN 'restaurant'
  WHEN 'activity' THEN 'tour_operator'
  WHEN 'accommodation' THEN 'accommodation'
  WHEN 'retail' THEN 'retail'
  ELSE NULL
END
FROM public.categories c
WHERE vr.category_id = c.id
  AND vr.business_type IS NULL;
