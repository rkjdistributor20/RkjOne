-- A STATUS superseded by an old VOID is kept for late callback matching.
-- Never renew that attempt to PREPARED: the supersession constraint permits
-- terminal/callback states only. Reuse another eligible STATUS or let the
-- existing RPC allocate a fresh STATUS identity; do not touch prior evidence.
DO $migration$
DECLARE
  v_rpc regprocedure :=
    'public.claim_pos_fiuu_vt_review_status_lease(uuid,uuid,text,uuid,uuid)'::regprocedure;
  v_definition text := replace(pg_get_functiondef(v_rpc), chr(13) || chr(10), chr(10));
  v_pick constant text := replace($old$    AND op_type = 'STATUS'
    AND state IN ('PREPARED', 'LAUNCHED', 'EXPIRED')
    AND result_fingerprint IS NULL
    AND result_json IS NULL
  ORDER BY created_at DESC, id DESC$old$, chr(13) || chr(10), chr(10));
  v_renew constant text := replace($old$    WHERE id = v_attempt.id
      AND state IN ('PREPARED', 'LAUNCHED', 'EXPIRED')
      AND result_fingerprint IS NULL
      AND result_json IS NULL
    RETURNING * INTO v_attempt;$old$, chr(13) || chr(10), chr(10));
BEGIN
  IF array_length(string_to_array(v_definition, v_pick), 1) IS DISTINCT FROM 2
    OR array_length(string_to_array(v_definition, v_renew), 1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Unexpected Fiuu VT review STATUS function; no replacement made (pick parts: %, renew parts: %)',
      array_length(string_to_array(v_definition, v_pick), 1),
      array_length(string_to_array(v_definition, v_renew), 1);
  END IF;

  v_definition := replace(v_definition, v_pick,
    replace(v_pick, '    AND result_fingerprint IS NULL',
      '    AND superseded_at IS NULL' || chr(10) || '    AND result_fingerprint IS NULL'));
  v_definition := replace(v_definition, v_renew,
    replace(v_renew, '      AND result_fingerprint IS NULL',
      '      AND superseded_at IS NULL' || chr(10) || '      AND result_fingerprint IS NULL'));
  EXECUTE v_definition;
END;
$migration$;
