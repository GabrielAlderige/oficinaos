-- Franquia do assistente com IA: isolamento por oficina e a capacidade do
-- aviso do gateway para o pacote extra.
SELECT app_enable_tenant_rls('assistant_usage');
--> statement-breakpoint
SELECT app_enable_tenant_rls('assistant_packs');
--> statement-breakpoint
SELECT app_enable_tenant_rls('assistant_alerts');
--> statement-breakpoint

-- O aviso de "pago" do pacote chega SEM oficina: quem diz de quem é o pacote é
-- o id da cobrança no gateway. Mesmo desenho da assinatura (0047) e da
-- cobrança do cliente (0044): quem apresenta a referência lê EXATAMENTE aquele
-- pacote, e nada mais.
CREATE OR REPLACE FUNCTION app_current_assistant_pack_ref() RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.assistant_pack_ref', true), '')
$$;
--> statement-breakpoint

CREATE POLICY assistant_pack_by_provider_ref ON assistant_packs FOR SELECT
  USING (provider_charge_id IS NOT NULL
         AND provider_charge_id = (SELECT app_current_assistant_pack_ref()));
