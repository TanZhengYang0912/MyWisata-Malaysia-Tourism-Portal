-- Trip times must respect an outlet's one-off days ("2026-12-25" keys in operating_hours), as the
-- customer pages do: a one-off day replaces the weekly hours of its date.
DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app_private.trip_hours_available(jsonb,date,time)'::regprocedure) <> 'e69e1edd03584b0161925a9fbcaffee9' THEN
    RAISE EXCEPTION 'trip_hours_available_drift';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION app_private.trip_hours_available(p_hours jsonb, p_date date, p_time time without time zone)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  WITH days AS (
    SELECT offset_day,COALESCE(
      p_hours->to_char(p_date+offset_day,'YYYY-MM-DD'),
      p_hours->(ARRAY['sun','mon','tue','wed','thu','fri','sat'])[extract(dow FROM p_date+offset_day)::int+1]) AS day_hours
    FROM generate_series(-1,1) offset_day
  ), periods AS (
    SELECT offset_day,period FROM days CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN (day_hours->>'closed')::boolean THEN '[]'::jsonb
        WHEN (day_hours->>'allDay')::boolean THEN '[{"open":"00:00","close":"24:00"}]'::jsonb
        WHEN jsonb_typeof(day_hours->'periods')='array' AND jsonb_array_length(day_hours->'periods')>0 THEN day_hours->'periods'
        ELSE jsonb_build_array(day_hours) END) period
  ), ranges AS (
    SELECT offset_day,split_part(period->>'open',':',1)::int*60+split_part(period->>'open',':',2)::int a,
      split_part(period->>'close',':',1)::int*60+split_part(period->>'close',':',2)::int b
    FROM periods WHERE period->>'open' ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$' AND period->>'close' ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$'
  ) SELECT EXISTS(SELECT 1 FROM ranges WHERE extract(epoch FROM p_time)/60>=offset_day*1440+a
    AND extract(epoch FROM p_time)/60<offset_day*1440+b+CASE WHEN b<=a THEN 1440 ELSE 0 END);
$function$;

REVOKE ALL ON FUNCTION app_private.trip_hours_available(jsonb,date,time) FROM PUBLIC, anon, authenticated;
