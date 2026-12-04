-- ============================================================================
-- 地城雙契 DuoCrypt — Phase 3A Supabase 安全雲端存檔建表腳本（可重複安全執行）
-- 架構：零裸表 RLS 鎖死 + 雙 SECURITY DEFINER RPC（免註冊代號＋通行碼雜湊驗證）
-- 使用方式：貼入 Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

-- 1. 建立玩家存檔資料表（若已存在則略過）
CREATE TABLE IF NOT EXISTS public.duocrypt_profiles (
  handle text PRIMARY KEY,
  pass_hash text NOT NULL,
  save_version int NOT NULL DEFAULT 1,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT duocrypt_handle_len CHECK (char_length(handle) BETWEEN 2 AND 20),
  CONSTRAINT duocrypt_pass_hash_hex CHECK (pass_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT duocrypt_payload_size CHECK (octet_length(payload::text) <= 65536)
);

-- 2. 零裸表防禦：嚴格啟用 RLS 並撤銷 anon / authenticated 對資料表的直接讀寫權限
ALTER TABLE public.duocrypt_profiles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.duocrypt_profiles FROM PUBLIC;
REVOKE ALL ON TABLE public.duocrypt_profiles FROM anon;
REVOKE ALL ON TABLE public.duocrypt_profiles FROM authenticated;

DROP POLICY IF EXISTS duocrypt_profiles_deny_all ON public.duocrypt_profiles;
CREATE POLICY duocrypt_profiles_deny_all
  ON public.duocrypt_profiles
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- 3. RPC 1：建立或驗證通行碼後更新存檔（SECURITY DEFINER + 鎖定 search_path）
CREATE OR REPLACE FUNCTION public.rpc_upsert_profile(
  p_handle text,
  p_pass_hash text,
  p_save_version int,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_handle text;
  v_existing_hash text;
  v_now timestamptz := now();
BEGIN
  IF p_handle IS NULL OR p_pass_hash IS NULL OR p_payload IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_ARGS');
  END IF;

  v_handle := btrim(p_handle);

  -- 驗證代號格式：2~20 碼英數、中文、底線或連字號
  IF v_handle !~ U&'^[a-zA-Z0-9_\4E00-\9FFF-]{2,20}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_HANDLE');
  END IF;

  -- 驗證通行碼雜湊：必須為 64 碼小寫十六進位 SHA-256
  IF p_pass_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_PASS_HASH');
  END IF;

  -- 驗證版本與酬載上限（<= 64 KB）
  IF p_save_version IS NULL OR p_save_version < 1 OR p_save_version > 100 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_VERSION');
  END IF;

  IF jsonb_typeof(p_payload) <> 'object' OR octet_length(p_payload::text) > 65536 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYLOAD_TOO_LARGE');
  END IF;

  SELECT pass_hash
    INTO v_existing_hash
    FROM public.duocrypt_profiles
   WHERE handle = v_handle
   FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.duocrypt_profiles (handle, pass_hash, save_version, payload, updated_at)
    VALUES (v_handle, p_pass_hash, p_save_version, p_payload, v_now);

    RETURN jsonb_build_object(
      'ok', true,
      'created', true,
      'updated_at', v_now
    );
  END IF;

  IF v_existing_hash <> p_pass_hash THEN
    RETURN jsonb_build_object('ok', false, 'error', 'WRONG_PASSCODE');
  END IF;

  UPDATE public.duocrypt_profiles
     SET save_version = p_save_version,
         payload = p_payload,
         updated_at = v_now
   WHERE handle = v_handle;

  RETURN jsonb_build_object(
    'ok', true,
    'created', false,
    'updated_at', v_now
  );
END;
$$;

-- 4. RPC 2：僅於代號與通行碼雜湊完全吻合時回傳存檔（絕不回傳 pass_hash）
CREATE OR REPLACE FUNCTION public.rpc_load_profile(
  p_handle text,
  p_pass_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_handle text;
  v_row record;
BEGIN
  IF p_handle IS NULL OR p_pass_hash IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_ARGS');
  END IF;

  v_handle := btrim(p_handle);

  IF v_handle !~ U&'^[a-zA-Z0-9_\4E00-\9FFF-]{2,20}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_HANDLE');
  END IF;

  IF p_pass_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_PASS_HASH');
  END IF;

  SELECT pass_hash, save_version, payload, updated_at
    INTO v_row
    FROM public.duocrypt_profiles
   WHERE handle = v_handle;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;

  IF v_row.pass_hash <> p_pass_hash THEN
    RETURN jsonb_build_object('ok', false, 'error', 'WRONG_PASSCODE');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'save_version', v_row.save_version,
    'payload', v_row.payload,
    'updated_at', v_row.updated_at
  );
END;
$$;

-- 5. 僅授權 anon / authenticated 執行這兩個 RPC（禁止直接讀寫底層資料表）
REVOKE ALL ON FUNCTION public.rpc_upsert_profile(text, text, int, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_load_profile(text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.rpc_upsert_profile(text, text, int, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_load_profile(text, text) TO anon, authenticated;
