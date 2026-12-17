-- Semilla oficial DOC-06 v1 para CAT-01..CAT-08.
-- Idempotente: no modifica versiones inmutables ni crea aprobaciones humanas implícitas.
DO $$
DECLARE
  v_admin_id uuid;
  v_seed record;
  v_character_id uuid;
  v_asset_id uuid;
BEGIN
  SELECT id INTO v_admin_id
  FROM public.admin_profiles
  WHERE role = 'admin' AND is_active = true
  ORDER BY created_at, id
  LIMIT 1;

  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'La semilla DOC-06 requiere al menos un admin_profiles activo para crear character_versions v1.'
      USING ERRCODE = '23514';
  END IF;

  FOR v_seed IN
    SELECT * FROM (VALUES
      ('CAT-01', 'nWZC6SLR8WZCzq3G5QUN', 'maestros/cat-01/1_michi_gatalina.jpg', '{"primary":"#E6A23C","secondary":"#0B1220","accent":"#F8FAFC"}'::jsonb),
      ('CAT-02', 'vS8gx61s3wgJ2GfbZS9e', 'maestros/cat-02/6_michi_reportero.jpg', '{"primary":"#2563EB","secondary":"#DBEAFE","accent":"#0F172A"}'::jsonb),
      ('CAT-03', 'a15741q1YXGyUPWVqhnI', 'maestros/cat-03/5_michi_garras.jpg', '{"primary":"#7C3AED","secondary":"#EDE9FE","accent":"#111827"}'::jsonb),
      ('CAT-04', 'xEghm3A7XnMx6PRjNkrq', 'maestros/cat-04/3_michi_michelle.jpg', '{"primary":"#DB2777","secondary":"#FCE7F3","accent":"#831843"}'::jsonb),
      ('CAT-05', 'dcJb2yl7Kmp8FyWq8nON', 'maestros/cat-05/7_michi_ronrroneo.jpg', '{"primary":"#92400E","secondary":"#FEF3C7","accent":"#451A03"}'::jsonb),
      ('CAT-06', 'HZFCxk6ltvlvoqHUkt7C', 'maestros/cat-06/2_michi_checadora.jpg', '{"primary":"#059669","secondary":"#D1FAE5","accent":"#064E3B"}'::jsonb),
      ('CAT-07', 'QJPdSXYrFtHhXDnDxHFA', 'maestros/cat-07/4_michi_miaudora.jpg', '{"primary":"#0891B2","secondary":"#CFFAFE","accent":"#164E63"}'::jsonb),
      ('CAT-08', '8ATCrd1TLpRypiJABl8g', 'maestros/cat-08/8_michi_mimoso.jpg', '{"primary":"#DC2626","secondary":"#FEE2E2","accent":"#450A0A"}'::jsonb)
    ) AS seeds(code, voice_id, r2_key, palette)
  LOOP
    SELECT id INTO v_character_id FROM public.characters WHERE code = v_seed.code;
    IF v_character_id IS NULL THEN
      RAISE EXCEPTION 'No existe el personaje oficial %; ejecuta primero la migración 0004.', v_seed.code
        USING ERRCODE = '23503';
    END IF;

    INSERT INTO public.media_assets (
      asset_class, is_original, character_id, manual_tags,
      storage_provider, storage_bucket, storage_key, mime_type,
      byte_size, sha256, retention_class, created_by
    )
    SELECT
      'character_master_image', true, v_character_id, ARRAY[v_seed.code, 'doc06', 'master'],
      'cloudflare_r2', 'media', v_seed.r2_key, 'image/jpeg',
      1, encode(extensions.digest(convert_to(v_seed.r2_key, 'UTF8'), 'sha256'), 'hex'),
      'character_canonical', v_admin_id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.media_assets WHERE storage_provider = 'cloudflare_r2' AND storage_key = v_seed.r2_key
    );

    SELECT id INTO v_asset_id
    FROM public.media_assets
    WHERE storage_provider = 'cloudflare_r2' AND storage_key = v_seed.r2_key;

    UPDATE public.characters
    SET elevenlabs_voice_id = v_seed.voice_id,
        master_image_r2_key = v_seed.r2_key,
        min_duration_sec = 45,
        max_duration_sec = 120,
        target_duration_sec = 90
    WHERE id = v_character_id;

    INSERT INTO public.character_versions (
      character_id, version_number, canonical_colors_hex,
      wardrobe_and_traits, narrative_style, voice_profile_spec,
      visual_ref_asset_id, spec_sha256, approval_gate, change_reason, created_by
    )
    SELECT
      v_character_id, 1, v_seed.palette,
      jsonb_build_object('official', true, 'source', 'DOC-06 v1'),
      jsonb_build_object('official_character_code', v_seed.code),
      jsonb_build_object('provider', 'elevenlabs', 'providerVoiceRef', v_seed.voice_id, 'model', 'eleven_flash_v2_5'),
      v_asset_id,
      encode(extensions.digest(convert_to(v_seed.code || ':DOC-06:v1:' || v_seed.voice_id || ':' || v_seed.r2_key, 'UTF8'), 'sha256'), 'hex'),
      'awaiting_approval', 'Semilla oficial DOC-06 v1; pendiente de aprobación humana de las cuatro áreas.', v_admin_id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.character_versions
      WHERE character_id = v_character_id AND version_number = 1
    );
  END LOOP;
END;
$$;
