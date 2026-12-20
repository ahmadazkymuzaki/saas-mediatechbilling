-- 015 — Fitur premium baru yang kini digerbang (mikrotik_snmp, auto_wireguard, whatsapp_ai) diset AKTIF pada paket yang sudah ada
-- agar workspace berbayar tidak kehilangan akses yang selama ini sudah dimiliki. Superadmin dapat mematikannya per paket/per workspace.
-- Hanya menambah kunci yang belum ada (nilai yang sudah diset superadmin tidak ditimpa). Idempotent.
UPDATE public.saas_plans
   SET features = jsonb_build_object('mikrotik_snmp', true, 'auto_wireguard', true, 'whatsapp_ai', true) || COALESCE(features, '{}'::jsonb),
       updated_at = now()
 WHERE NOT (COALESCE(features, '{}'::jsonb) ?& ARRAY['mikrotik_snmp', 'auto_wireguard', 'whatsapp_ai']);
