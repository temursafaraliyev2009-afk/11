-- Additive migration: backfill metadata.stockGrams (and default unitWeightGrams)
-- for legacy gram-unit products that were created before stockGrams tracking.
-- Safe and idempotent: only touches gram-unit rows missing metadata.stockGrams.

UPDATE public.products
SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
  'unitWeightGrams',
  CASE
    WHEN (metadata->>'unitWeightGrams') ~ '^[0-9]+(\.[0-9]+)?$'
         AND (metadata->>'unitWeightGrams')::numeric > 0
      THEN round((metadata->>'unitWeightGrams')::numeric, 3)
    ELSE 1000
  END,
  'stockGrams',
  GREATEST(
    0,
    round(
      COALESCE(stock, 0)::numeric *
      CASE
        WHEN (metadata->>'unitWeightGrams') ~ '^[0-9]+(\.[0-9]+)?$'
             AND (metadata->>'unitWeightGrams')::numeric > 0
          THEN (metadata->>'unitWeightGrams')::numeric
        ELSE 1000
      END,
      3
    )
  )
)
WHERE lower(trim(COALESCE(unit, ''))) IN ('gramm', 'gram', 'g', 'gr')
  AND (
    metadata IS NULL
    OR NOT (metadata ? 'stockGrams')
    OR metadata->>'stockGrams' IS NULL
  );
