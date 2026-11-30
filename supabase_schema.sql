-- ============================================================================
-- Supabase Schema & Private Storage Setup
-- منصة الاستعلام عن المنحة التكميلية للمنشآت
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. جدول المنشآت (المعرّف = HMAC-SHA256 للرقم الوطني، والحقول مشفرة بـ AES-256-GCM)
CREATE TABLE IF NOT EXISTS public.establishments (
  id text PRIMARY KEY,
  name_enc text NOT NULL,
  commercial_address_enc text NOT NULL,
  region_enc text NOT NULL,
  capital_enc text NOT NULL,
  phone_enc text,
  authorized_person_enc text,
  registry_number_enc text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. جدول عدادات الحد المسموح (Rate Limits) بحسب hash عنوان IP ولكل مسار بشكل منفصل
CREATE TABLE IF NOT EXISTS public.rate_limits (
  id text PRIMARY KEY,
  endpoint text NOT NULL CHECK (endpoint IN ('lookup', 'upload')),
  ip_hash text NOT NULL,
  hour_window_start timestamptz NOT NULL DEFAULT now(),
  hour_count integer NOT NULL DEFAULT 0,
  day_window_start timestamptz NOT NULL DEFAULT now(),
  day_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_updated_at
  ON public.rate_limits (updated_at);

-- 3. جدول سجل طلبات رفع الملفات
CREATE TABLE IF NOT EXISTS public.submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  establishment_id text NOT NULL REFERENCES public.establishments(id) ON DELETE RESTRICT,
  file_path text,
  original_mime_type text,
  file_size_bytes integer,
  contact_phone_enc text,
  phone_source text CHECK (phone_source IN ('registered', 'alternative')),
  email_failed boolean NOT NULL DEFAULT false,
  email_sent_at timestamptz,
  email_retry_attempted boolean NOT NULL DEFAULT false,
  email_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_submissions_establishment_id
  ON public.submissions (establishment_id);

CREATE INDEX IF NOT EXISTS idx_submissions_created_at
  ON public.submissions (created_at DESC);

-- 4. دالة ذرية (Atomic) للتحقق من الحد المسموح وتحديث العداد في قاعدة البيانات
CREATE OR REPLACE FUNCTION public.check_and_increment_rate_limit(
  p_endpoint text,
  p_ip_hash text,
  p_max_per_hour integer DEFAULT 3,
  p_max_per_day integer DEFAULT 10
)
RETURNS TABLE (
  allowed boolean,
  hour_count integer,
  day_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id text := p_endpoint || ':' || p_ip_hash;
  v_now timestamptz := now();
  v_rec public.rate_limits%ROWTYPE;
  v_hour_count integer;
  v_day_count integer;
  v_hour_start timestamptz;
  v_day_start timestamptz;
BEGIN
  IF p_endpoint NOT IN ('lookup', 'upload') THEN
    RAISE EXCEPTION 'Invalid endpoint';
  END IF;

  INSERT INTO public.rate_limits (
    id, endpoint, ip_hash, hour_window_start, hour_count, day_window_start, day_count, updated_at
  )
  VALUES (
    v_id, p_endpoint, p_ip_hash, v_now, 0, v_now, 0, v_now
  )
  ON CONFLICT (id) DO NOTHING;

  SELECT * INTO v_rec
  FROM public.rate_limits
  WHERE id = v_id
  FOR UPDATE;

  IF v_now - v_rec.hour_window_start >= interval '1 hour' THEN
    v_hour_start := v_now;
    v_hour_count := 0;
  ELSE
    v_hour_start := v_rec.hour_window_start;
    v_hour_count := v_rec.hour_count;
  END IF;

  IF v_now - v_rec.day_window_start >= interval '1 day' THEN
    v_day_start := v_now;
    v_day_count := 0;
  ELSE
    v_day_start := v_rec.day_window_start;
    v_day_count := v_rec.day_count;
  END IF;

  IF v_hour_count >= p_max_per_hour OR v_day_count >= p_max_per_day THEN
    UPDATE public.rate_limits
    SET hour_window_start = v_hour_start,
        hour_count = v_hour_count,
        day_window_start = v_day_start,
        day_count = v_day_count,
        updated_at = v_now
    WHERE id = v_id;

    RETURN QUERY SELECT false, v_hour_count, v_day_count;
    RETURN;
  END IF;

  v_hour_count := v_hour_count + 1;
  v_day_count := v_day_count + 1;

  UPDATE public.rate_limits
  SET hour_window_start = v_hour_start,
      hour_count = v_hour_count,
      day_window_start = v_day_start,
      day_count = v_day_count,
      updated_at = v_now
  WHERE id = v_id;

  RETURN QUERY SELECT true, v_hour_count, v_day_count;
END;
$$;

-- 5. تفعيل RLS على جميع الجداول بدون أي سياسة للوصول العام (Deny All)
ALTER TABLE public.establishments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.establishments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.rate_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.submissions FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.establishments TO service_role;
GRANT ALL ON TABLE public.rate_limits TO service_role;
GRANT ALL ON TABLE public.submissions TO service_role;

REVOKE ALL ON FUNCTION public.check_and_increment_rate_limit(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_rate_limit(text, text, integer, integer) TO service_role;

-- 6. إنشاء Bucket خاص (Private) لتخزين الملفات المشفرة بدون وصول عام
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'grant-documents',
  'grant-documents',
  false,
  5500000,
  ARRAY['application/octet-stream']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 5500000,
    allowed_mime_types = ARRAY['application/octet-stream'];
