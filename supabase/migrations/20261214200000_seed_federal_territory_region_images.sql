-- Assign hero images to the 12 federal-territory regions that had none.
-- The WebP files were uploaded to the place-images bucket as
-- federal-territories/<slug>.webp. They are AI-generated scenes of each area,
-- not photographs. Keep this conditional so a curated image is never
-- overwritten by the seed.

UPDATE places SET image_url = 'federal-territories/' || slug || '.webp'
WHERE level = 'region'
  AND image_url IS NULL
  AND slug IN (
    'bangsar',
    'brickfields',
    'bukit-nanas',
    'kuala-lumpur-city-centre',
    'layang-layang-labuan',
    'pohon-batu',
    'sungai-labu',
    'victoria-labuan',
    'putrajaya-precinct-1',
    'putrajaya-precinct-15',
    'putrajaya-precinct-2',
    'putrajaya-precinct-5'
  );
