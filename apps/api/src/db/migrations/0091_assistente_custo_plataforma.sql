-- Tela de custo do assistente (D94): a PLATAFORMA lê o uso e os pacotes de
-- todas as oficinas. Só LEITURA, só com a capacidade de administrador
-- (`app.platform_admin`), que a API liga apenas nas rotas `platform-admin`.
CREATE POLICY platform_reads_assistant_usage ON assistant_usage
  FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');
--> statement-breakpoint

CREATE POLICY platform_reads_assistant_packs ON assistant_packs
  FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');
