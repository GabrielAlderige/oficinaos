# OficinaOS — Arquitetura

> Fase 0. Documento de decisões. O que está aqui vale até ser trocado
> explicitamente, e cada troca entra na tabela de decisões (§2) com o motivo.

Documentos irmãos: [DATABASE.md](DATABASE.md) (modelo de dados, ERD, RLS) ·
[API.md](API.md) (convenções e endpoints) · [ROADMAP.md](ROADMAP.md) (fases,
integrações, planos).

---

## 1. Visão geral

O OficinaOS é um **monólito modular** multi-tenant: uma API REST, um banco
PostgreSQL com isolamento por oficina **no próprio banco** (RLS), um painel web
(SPA) e uma página pública leve para o cliente aprovar o orçamento pelo celular.

```mermaid
flowchart LR
    subgraph Usuarios[Quem usa]
        B[Painel da oficina<br/>React SPA]
        M[Celular do cliente<br/>página pública do orçamento]
        L[Landing page<br/>Astro estático]
    end
    subgraph Plataforma
        API[API REST v1<br/>Fastify - monólito modular]
        JOBS[Jobs em background<br/>pg-boss - MVP 2]
    end
    subgraph Dados
        PG[(PostgreSQL 17<br/>RLS por oficina)]
        S3[(Object storage S3<br/>fotos e documentos)]
    end
    subgraph Externos
        EM[E-mail transacional]
        WA[WhatsApp<br/>wa.me no MVP 1, Cloud API no V3]
        PP[Providers de peças - MVP 2]
        PAY[Gateway de pagamento - V3]
        FIS[Emissor fiscal - V3]
    end
    B -->|HTTPS + JWT| API
    M -->|HTTPS + token público| API
    B -.->|upload direto por URL pré-assinada| S3
    API --> PG
    API --> S3
    JOBS --> PG
    API --> EM
    API --> PP
    API --> PAY
    API --> FIS
    B -.->|abre link wa.me| WA
```

**Por que monólito modular e não microserviços.** O fluxo central (aprovar o
orçamento → mudar a OS → reservar peça → notificar → auditar) precisa ser **uma
transação**. Quebrar isso em serviços traria sagas, filas e consistência eventual
para um problema que o PostgreSQL resolve com `BEGIN … COMMIT`. Os módulos têm
fronteiras claras (cada um dono das suas tabelas, conversando por serviços e
eventos), então extrair um deles no futuro (ex.: pesquisa de peças/marketplace) é
uma refatoração, não uma reescrita.

---

## 2. Decisões técnicas

| # | Decisão | Escolha | Alternativa considerada | Por quê |
|---|---|---|---|---|
| D1 | Estilo | Monólito modular | Microserviços | Transações do fluxo central; equipe pequena; um deploy |
| D2 | Repositório | Monorepo com **npm workspaces**: `apps/api`, `apps/web`, `packages/shared` | pnpm + Turborepo | O npm já está instalado e basta para 3 pacotes. Turborepo entra se o build ficar lento |
| D3 | Framework HTTP | **Fastify 5** | Express 5 | Validação nativa com Zod (`fastify-type-provider-zod`), OpenAPI gerado dos mesmos schemas, encapsulamento de plugins (rotas públicas × autenticadas × por permissão), TypeScript de primeira. É o "framework equivalente" que o briefing permite, e poupa o boilerplate de validação e erro que o Express exigiria |
| D4 | Banco | **PostgreSQL 17** | MySQL | **RLS é decisivo** para multi-tenant seguro. Também `jsonb`, índice parcial, `pg_trgm`, `timestamptz` |
| D5 | Acesso a dados | **Drizzle ORM** + migrations SQL versionadas | Prisma | Com RLS, cada operação roda numa transação com `set_config`. No Drizzle isso é trivial; no Prisma exige *client extensions* envolvendo cada query. As migrations do Drizzle são SQL legível, onde as policies de RLS e os índices parciais moram naturalmente. Sem engine binária |
| D6 | Contratos | **Zod em `packages/shared`**, usado por API e web | Tipos duplicados | Um schema, quatro usos: validação da API, formulário (React Hook Form), tipo TypeScript, documentação OpenAPI. Front e back não divergem |
| D7 | Regras de cálculo | Totais do orçamento, transições de status e custo médio em **`packages/shared`** | Só no backend | O front mostra o total ao vivo com **o mesmo código** que o back usa para decidir. O back sempre recalcula e nunca confia no total enviado pelo cliente |
| D8 | UI | **Tailwind CSS v4 + shadcn/ui (Radix)**, com tokens próprios | MUI, Ant Design, Chakra | O shadcn copia os componentes para dentro do repositório: dá para dar identidade própria sem brigar com o tema de uma biblioteca. Radix garante acessibilidade (foco, teclado, leitor de tela) |
| D9 | Dados no front | TanStack Query + TanStack Table, React Router 7, React Hook Form | Redux, SWR | Cache, revalidação e *optimistic update* prontos; nada de estado global de servidor feito à mão |
| D10 | Autenticação | **Própria**: JWT de acesso curto + refresh token opaco rotativo em cookie httpOnly | Auth0, Clerk, Supabase Auth | Sem custo por usuário ativo, sem lock-in, e o modelo multi-oficina (um usuário em várias oficinas, papel por oficina) é nosso. É uma área sensível, então segue padrões conhecidos (§6) e tem testes dedicados |
| D11 | Senha | **argon2id** (`@node-rs/argon2`, binário pré-compilado) | bcrypt | Recomendação atual (OWASP); o binário pré-compilado roda no Windows sem toolchain C++ |
| D12 | IDs | UUID v7 + número sequencial por oficina | serial global | Ver DATABASE §1 |
| D13 | Dinheiro | Inteiro em centavos | `numeric`/float no JS | Ver DATABASE §1 |
| D14 | Arquivos | Object storage S3-compatível, **upload direto do navegador** com URL pré-assinada; compressão no aparelho antes de subir | Upload passando pela API | A API não trafega bytes de foto; o mecânico no 4G sobe 300 KB em vez de 5 MB |
| D15 | Jobs | **pg-boss** (fila em cima do Postgres), a partir do MVP 2 | Redis + BullMQ | Nenhuma infra nova até precisar. Lembretes e pós-venda não exigem latência de milissegundos |
| D16 | Cache / Redis | **Nenhum no MVP 1** | Redis desde o início | Uma instância da API aguenta centenas de oficinas. Redis entra junto com a segunda instância (rate limit distribuído, pub/sub) |
| D17 | Busca | Postgres `pg_trgm` + `unaccent` | Meilisearch, Elasticsearch | Placa, nome e telefone dentro de uma oficina são poucos milhares de linhas. Motor de busca externo só se a busca de peças do marketplace exigir |
| D18 | Tempo real | Polling de 20 s nas notificações (MVP 1) → **SSE** com `LISTEN/NOTIFY` (MVP 2) | WebSocket | "Orçamento aprovado" chegar em até 20 s resolve o problema. SSE com LISTEN/NOTIFY funciona com várias instâncias sem Redis |
| D19 | PDF | Página de impressão com CSS de impressão (MVP 1) → PDF no servidor com Chromium headless (MVP 2) | Biblioteca de PDF desenhada à mão | O mesmo componente do orçamento vira tela, impressão e PDF. Um layout só |
| D20 | Agenda | ~~**react-big-calendar** (MIT) estilizado, com visão por mecânico e arrastar e soltar~~ **Revista na E8: ver D28** | FullCalendar | No FullCalendar, as visões **por recurso** (coluna por mecânico) são pagas. A própria D20 já previa a saída que a E8 acabou tomando: "se a customização ficar cara, a visão de dia/semana vira componente próprio" |
| D21 | Landing page ✅ E17 | **Astro** (HTML estático) em `apps/landing`, com os tokens do painel e zero JS de runtime | Mesma SPA React | **Única troca de stack proposta.** A landing precisa de SEO e de carregar instantaneamente; uma SPA entrega um HTML vazio ao Google. O Astro aceita componentes React, então os blocos visuais são reaproveitados |
| D22 | Idioma no código | Entidades, colunas e valores de enum **em inglês**; rótulos e URLs do painel **em pt-BR** | Tudo em português | Consistência com o ecossistema (bibliotecas, logs, erros). O mapa `status → rótulo` fica em `packages/shared/enums` |
| D23 | Testes | Vitest + `fastify.inject` + **Postgres real** de teste; Playwright para o fluxo ponta a ponta | Mock de banco | RLS, lock e constraint só se testam num banco de verdade |
| D24 | Hospedagem (quando for ao ar) | Região **São Paulo** (banco, API e storage) | EUA | Latência para o usuário e conforto regulatório (LGPD). Decisão de fornecedor fica para o fim do MVP 1 |
| D25 | Leitura sem oficina no contexto (E2) | **Policies `FOR SELECT` por capacidade** (`app.user_id`, hash do token) | `SECURITY DEFINER` (previsto na Fase 0) | Com RLS `FORCE`, a função da dona também não enxerga nada; a alternativa seria uma role com BYPASSRLS. As policies ampliam só a leitura (DATABASE §2) |
| D27 | Ordem autorização × validação (E3) | O guard roda em **`preValidation`**: sem permissão = 403 antes de validar o corpo | Guard em `preHandler` (depois da validação) | Quem não pode usar a rota não aprende o formato esperado pelas mensagens de erro (há teste) |
| D26 | Regra de acesso das rotas (E2) | `config.auth` em cada rota, avaliado por um hook global; **sem declaração = exige login** | `preHandler` por rota | Esquecer a marcação nunca abre uma rota (há teste provando isso) |
| D28 | Grade da agenda (E8) | **Componente próprio** em CSS grid, com o instante convertido para o relógio da oficina por `Intl.DateTimeFormat` (`packages/shared/calendar.ts`) | react-big-calendar (D20) | A biblioteca traz junto moment, moment-timezone, luxon, globalize, lodash e dayjs, exige CSS próprio para casar com o Tailwind e **desenha no fuso do navegador** — o fuso da oficina só sairia mexendo no moment global. Como "o fuso da oficina é respeitado" é o critério de pronto da E8, a conversão tinha de ser nossa de qualquer jeito |
| D30 | Conta a receber × OS (E13) | A conta **espelha** a OS: valor = total aprovado, e a baixa é o pagamento do caixa (E7), gravado em `payments` | Lançamento financeiro independente, com baixa própria | Com duas entradas para o mesmo dinheiro, "recebido" viraria dois números que divergem no primeiro fiado. Espelhando, a tela do financeiro registra o pagamento na OS e as parcelas quitam da mais velha para a mais nova. Quem mantém a sincronia é o `applyWorkOrderChange`, por onde **toda** gravação da OS passa — ninguém precisa lembrar de sincronizar nada |
| D31 | "Vencida" não é situação gravada (E13) | `OPEN`, `PARTIAL`, `PAID` e `CANCELED` no banco; vencida = `due_date < hoje` com saldo, calculado na leitura | Status `OVERDUE` gravado | Gravar exigiria um job varrendo a tabela toda madrugada só para o selo da tela ficar certo — e ele ficaria errado entre a meia-noite e o job. É a mesma escolha da cotação vencida (E11). "Hoje" é o dia da **oficina**, não o do servidor |
| D32 | Idempotência de dinheiro (E13) | `client_request_id` (UUID da tela) com UNIQUE por oficina em `payments` e `financial_settlements`: o segundo POST devolve o estado atual, sem cobrar de novo | Só travar o botão no front | Rede ruim de oficina repete POST sem ninguém clicar duas vezes. A regra que já valia para o recebimento de compra (E12) passou a valer para todo dinheiro |
| D33 | Providers de pesquisa de peça (E14) | Todos os providers de hoje leem o banco da própria oficina e rodam **em sequência**, dentro da transação | Rodar em paralelo, como a Fase 0 previa | Eles dividem uma conexão (a da transação) e o Postgres não multiplexa consulta na mesma conexão. O paralelismo com timeout continua sendo o desenho para provider EXTERNO, que não usa o `tx`. Um provider que falha vira "indisponível" e não derruba a busca |
| D34 | Fila de pós-venda sem job (E16) | A fila é **recalculada quando a tela abre**, com `dedupe_key` UNIQUE para não duplicar | Job noturno gerando a fila | Não há fila de jobs ainda (pg-boss é da plataforma), e uma tela que se resolve sozinha não depende de cron configurado. Quando o pg-boss entrar, ele chama exatamente o mesmo `sincronizar` — e a `dedupe_key` continua sendo a trava |
| D35 | Conferência da importação (E17) | O ensaio roda a importação INTEIRA numa transação e dá `rollback` no fim | Validar linha a linha sem gravar, num caminho separado | Validação paralela mente: ela não vê o CPF duplicado que a própria planilha cria, nem o veículo cujo dono só existe depois da linha 300. Rodando de verdade e desfazendo, o que a tela mostra é exatamente o que vai acontecer |
| D36 | Tirar item da OS que já tem história | A peça baixada **volta** ao estoque com movimento `CUSTOMER_RETURN`; orçamento, compra, cotação e foto perdem só o **ponteiro** (`on delete set null (work_order_item_id)`); item com **tempo apontado** não é excluído (409 `ITEM_HAS_TIME_LOGGED`) | Barrar a exclusão sempre que houvesse histórico, ou apagar o histórico junto | A oficina reabre a OS e tira a peça que o cliente desistiu: isso tem que funcionar, senão o saldo do estoque vira ficção e alguém "ajusta" à mão. O orçamento enviado guarda a própria cópia (descrição, quantidade, preço), então perder o ponteiro não apaga prova nenhuma. Tempo apontado é a exceção: é trabalho que alguém fez, conta na produtividade, e some sem deixar rastro — ali a API explica em vez de apagar |
| D37 | Nota fiscal atrás de driver (E18) | `NfseProvider` com um driver só hoje, o **simulador**, que não emite nada e devolve `environment: 'SIMULATOR'`; a chamada ao emissor roda FORA da transação, com a nota nascendo `QUEUED` | Integrar direto com um emissor, ou com a prefeitura | Emissor exige conta, contrato e certificado em nome do CNPJ da oficina — nada disso existe antes da primeira venda. Com o driver, o domínio inteiro (dados fiscais, prévia, ISS, emissão, cancelamento, auditoria) fica pronto e testado, e o dia da credencial é só configuração. O simulador NÃO gera XML nem PDF, e a tela carimba "simulação" em tudo: documento fiscal falso é exatamente o que não se inventa |
| D38 | Segredo fiscal fora do nosso banco (E18) | Guardamos só `provider_company_id`; certificado A1 e senha vão direto para o emissor | Guardar o .pfx cifrado no nosso storage | Certificado é a assinatura da empresa: se não passa pelo nosso banco, não vaza dele. Emissor sério recebe o certificado pelo painel dele e assume a guarda |
| D39 | O que entra na nota (E18) | Só **serviços**, e só o que o cliente paga: aprovado quando houve aprovação, OS inteira quando não houve (a mesma regra do `devidoCents`). O desconto da OS entra rateado pela fração de serviços | Emitir a OS inteira numa nota só | Peça é nota de mercadoria (NF-e/NFC-e), outro imposto e outro órgão. Misturar produziria nota errada, e nota errada custa multa. A tela mostra o valor das peças ao lado, dizendo que ficam de fora |
| D40 | Cobrança × pagamento (E19) | São tabelas diferentes: `charges` é a conta ENVIADA, `payments` é o dinheiro que ENTROU. O aviso do gateway cria o pagamento pelo mesmo caminho do dinheiro da mão (`payments.sync`) | Marcar a cobrança como paga e somar as duas coisas na tela | Somar cobrança paga + pagamento manual daria dois "recebidos" que divergem no primeiro fiado. Com uma fonte só, o saldo da OS, a conta a receber (D30) e o fluxo de caixa continuam saindo do mesmo lugar |
| D41 | Teto da cobrança (E19) | O que já está pendurado em cobrança ABERTA sai do valor que ainda dá para cobrar | Deixar cobrar o saldo inteiro quantas vezes quiser | Dois Pix do valor cheio terminam com o cliente pagando os dois — e a conversa seguinte é sobre devolver dinheiro, a pior que existe. Cancelar a cobrança devolve o valor ao teto |
| D42 | Aviso do gateway (E19) | Rota pública com o token que o gateway repete em todo aviso, capacidade de RLS por `provider_charge_id` para achar a oficina, e `payment_webhook_events` com UNIQUE no id do evento. Responde 200 até quando ignora | Buscar o status no gateway de tempos em tempos | Gateway reenvia o aviso até receber 200; erro nosso vira fila de reenvio e dinheiro atrasado na tela da oficina. A trava do id do evento e a situação da própria cobrança são duas barreiras contra baixa dobrada |
| D43 | "Assinatura bloqueada" é calculado (E20) | `situacaoDaAssinatura` decide na leitura: teste vencido, carência de 7 dias depois do atraso, ou cancelamento passado do período pago | Gravar um status `BLOCKED` com job noturno | Gravar exigiria um job varrendo a tabela toda madrugada só para a tela ficar certa — e ela ficaria errada entre a meia-noite e o job. Mesma escolha da conta vencida (D31) |
| D44 | Bloqueio é só de ESCRITA (E20) | Assinatura vencida barra POST/PATCH/PUT/DELETE com 402 `SUBSCRIPTION_BLOCKED`; leitura continua, e as rotas de pagar e de sair declaram `allowBlocked` | Derrubar o login, ou esconder os dados | A oficina inadimplente continua sendo dona dos dados dela: trancar cliente, OS e histórico por causa de um boleto é sequestro de dado, não cobrança. E bloquear a porta de pagar seria bloquear a própria cobrança |
| D45 | Uma porta só para o aviso do gateway (E20) | `/webhooks/payments/{provider}` lê o aviso uma vez e despacha: com referência de assinatura vai para o SaaS, sem ela vai para a cobrança do cliente | Um webhook para cada coisa | O gateway manda o mesmo tipo de evento para as duas; duas rotas significariam dois lugares para validar token, deduplicar e errar |
| D46 | Fila de jobs no próprio Postgres (E21) | **pg-boss** no esquema `pgboss`, instalado pela DONA junto das migrations (`migrate: false` no runtime) | Redis + BullMQ, ou cron do sistema | Serviço novo é servidor novo para manter, e a oficina não paga por isso. E instalar a fila pela dona mantém a role que atende requisição sem poder de DDL: o isolamento continua sendo permissão, não disciplina |
| D47 | O trabalhador acorda de hora em hora (E21) | Uma volta por hora; quem decide se roda é `deveRodarAgora`, com a hora LOCAL da oficina e a última execução | Um cron por oficina, ou uma volta diária às 3 da manhã | Uma volta diária num horário fixo entrega o resumo às 5 da manhã para quem está em Manaus. Com a volta de hora em hora, cada oficina recebe às 8 DELA — e a trava de "uma vez por dia" mora no registro de execução, não na memória do processo |
| D48 | Automação não fala com o cliente (E21) | Ela deixa pronto: fila do dia, aviso no sino, resumo por e-mail para a OFICINA. Mensagem para o cliente continua saindo por `wa.me`, com uma pessoa apertando enviar | Disparo automático de WhatsApp | É a regra do briefing (nada de API não oficial), e é também o que evita o pior erro possível: mandar mensagem errada, em escala, em nome da oficina. Com a API oficial (E22) isso muda — com o consentimento explícito de cada oficina |
| D49 | A conta da Meta é de cada oficina (E22) | Cada oficina cria o próprio app na Meta e cola `phone_number_id`, token e app secret; o token vai para o banco **cifrado** (AES-256-GCM, `SECRETS_KEY` no ambiente) e nunca volta para a tela | Uma conta nossa revendendo números, ou Embedded Signup | O número que fala com o cliente é o da oficina: o limite de envio, a qualidade e o bloqueio são dela, e se ela sair do OficinaOS o WhatsApp continua sendo dela. Guardar segredo de terceiro é o que evitamos sempre (D38); aqui não há saída, porque quem envia é o servidor — então guardamos cifrado, e vazar o banco não entrega o WhatsApp de ninguém |
| D50 | A janela de 24 h decide o que sai (E22) | Dentro da janela, texto livre; fora dela, só modelo aprovado, com as variáveis na ordem do catálogo. A conta é uma função pura (`shared/messaging.ts`), lida pela tela, pela API e pelo teste | Tentar enviar e deixar a Meta recusar | Erro da Meta chega como código em inglês depois do clique; a regra na tela diz ANTES o que dá para fazer. E é a mesma conta nos três lugares, então não há tela prometendo o que a API recusa |
| D51 | Automático só para mensagem de utilidade **com gatilho** (E22) | Duas condições, as duas no catálogo: `podeSerAutomatica` (só UTILIDADE) e `gatilho` (o evento que dispara — hoje só "veículo pronto", quando a OS é finalizada). A API recusa 422 nos dois casos, com motivos diferentes | Deixar a oficina escolher tudo, ou oferecer o interruptor e ligar o gatilho depois | Marketing disparado em massa é o caminho mais curto para o número ser bloqueado — e aí a oficina perde o WhatsApp com que trabalha. E interruptor sem gatilho é pior do que interruptor nenhum: a oficina liga, acha que avisou o cliente, e ninguém avisou |
| D52 | O aviso da Meta entra pela assinatura do corpo CRU (E22) | `POST /webhooks/whatsapp/:organizationId` com HMAC-SHA256 conferido contra o app secret daquela oficina; o corpo não é reserializado (parser próprio no plugin), e o `phone_number_id` descobre a oficina pela capacidade `app.phone_number_ref` | Token na URL, como o gateway de pagamento | A Meta assina o texto exato: comparar o JSON remontado erra por um espaço. E a oficina no caminho existe porque a Meta usa um endereço só para a verificação (GET) e para os eventos (POST) — o GET chega sem nada que identifique quem é |
| D53 | Menu curto, e o que sobrou saiu de vez (E23) | Fornecedores, compras, contas a pagar, avaliações internas e pesquisa de preço **saíram do painel**; a sugestão de compra virou a aba "Recomendações de pedido" dentro de Peças e estoque, e relatório virou botão no topo. A avaliação passou a ser **no Google**, com o link do Perfil da Empresa | Esconder do menu e deixar as telas acessíveis por link | Foi decisão do dono do produto depois de usar o sistema: "tá muito cheio". Tela que ninguém abre é tela que confunde quem está procurando outra coisa — e cada uma delas custava manutenção, teste e tradução. O que saiu não some do banco: o histórico continua lá, e a entrada de peça com custo (que era o que a compra fazia pelo estoque) já existia no próprio estoque |
| D54 | O aplicativo do celular é o **próprio sistema instalado** (E24) | PWA: manifesto, service worker e ícones. O mecânico instala na tela inicial e abre em tela cheia; a barra de baixo troca o menu lateral; "Minhas OS" é a tela dele; tela larga demais **avisa** em vez de bloquear | App nativo com Expo/React Native nas lojas | Um app nativo seria um SEGUNDO sistema para manter, com contas de loja, revisão a cada versão e telas refeitas do zero — para entregar o que o mecânico precisa, que é abrir a OS e apertar dois botões. O PWA entrega isso hoje, com o mesmo código e o mesmo teste. Se um dia a loja virar exigência de venda, o Expo entra por cima da mesma API |
| D55 | Nenhum dado da oficina vai para o cache do aplicativo (E24) | O service worker guarda só os arquivos do app (HTML/JS/CSS); toda resposta de `/api` passa direto. Sem conexão, o app abre e avisa | Cache de leitura offline das OS e do estoque | Saldo, estoque e OS de ontem mostrados como se fossem de agora é pior do que "sem conexão": ninguém confere o que parece certo. Leitura offline de verdade exige decidir o que fica velho e como avisar — e isso é etapa própria, não um efeito colateral do cache |
| D56 | O painel tem uma ordem, e ela é a do dia (E25) | Pátio agora → o que precisa de gente → dinheiro do período → produção. Peso visual desce nessa ordem, e o pátio não obedece ao seletor de período | Todos os números do mesmo tamanho, como era | Dashboard sem hierarquia é lista de números: o olho não sabe onde pousar e a pessoa aprende a ignorar a tela inteira. E misturar "agora" com "no mês" no mesmo bloco fazia o número do pátio parecer histórico |
| D57 | A comissão tem **três níveis**, e o mais específico vence (E26) | O percentual sai do **serviço** se ele tiver um; senão do **mecânico**; senão da **oficina**. O valor é congelado no item (`commission_bps` + `commission_user_id`) quando a OS é **finalizada** | Um percentual único por oficina | A oficina real paga diferente por tipo de trabalho ("alinhamento é 5%, motor é 15%") e por pessoa ("o Zé é mais experiente"). Um número só obriga a fazer a conta por fora, que é o que a planilha paralela já fazia. Congelar no item impede que mudar o percentual hoje reescreva o que já foi combinado no mês passado |
| D58 | A comissão é **ganha quando o cliente paga** (E26) | O relatório mostra dois números lado a lado: a comissão cheia das OS do período e o **ganho**, proporcional ao que já entrou. O pagamento ao mecânico é uma linha própria (`commission_payouts`), nunca um cálculo | Comissão devida assim que a OS é finalizada | Fiado que não voltou não é dinheiro da oficina, e adiantar comissão sobre ele transfere o risco do cliente para o caixa. E separar "calculado" de "pago" é o que permite adiantamento, vale e acerto parcial sem mentir na conta |
| D59 | O pacote guarda **o que entra**, nunca o preço (E27) | `service_packages` + `service_package_items` só têm item e quantidade. O valor sai do catálogo no dia em que o pacote é usado, e na OS cada linha nasce editável como qualquer outra. Item que saiu do catálogo aparece marcado e **fora da soma** | Preço fechado no pacote ("Revisão por R$ 690") | Preço no pacote é uma segunda tabela de preços para manter — e um pacote esquecido cobrando o valor do ano passado. O pacote existe para adiantar a digitação de seis linhas repetidas, não para amarrar o orçamento: quem negocia é a oficina, na OS |
| D60 | A entrega é um **check-out**, e a prova é opcional (E28) | Assinatura na tela, fotos e km da saída viram uma inspeção `CHECK_OUT` — a mesma tabela do check-in, que já nasceu com `customer_acknowledged_at` e `signature_attachment_id`. Nada é obrigatório; a oficina liga `requireDeliverySignature` e aí a entrega sem assinatura dá 422 | Tabela própria de "comprovante de entrega", ou assinatura obrigatória para todos | Entrada e saída respondem à mesma pergunta — como o carro estava quando trocou de mão —, então moram na mesma lista e na mesma tela. E obrigar todo mundo a assinar transformaria uma melhoria em obstáculo para a oficina que entrega com um aperto de mão: quem vive de discussão sobre avaria liga o interruptor |
| D61 | O e-mail se confirma, mas nada trava (E29) | O cadastro dispara o link (48 h, uso único, só o hash no banco) **fora da transação**: SMTP fora do ar não impede ninguém de criar a conta. Quem não confirmou vê um aviso no topo do painel, com reenvio, e trabalha normalmente | Bloquear o acesso até confirmar | Bloquear no primeiro minuto de uso é perder a oficina antes de ela ver o produto. O que a confirmação protege é a **recuperação de senha**: sem um e-mail que funciona, a conta fica presa ao aparelho que logou — e esse é o argumento que o aviso mostra, em vez de uma ameaça |
| D62 | A OS abre no serviço; dinheiro e histórico ficam a um clique (E30) | Três abas: **Serviço** (itens, quem está com o carro, relato), **Dinheiro** (orçamento, pagamento, cobrança, nota) e **Histórico** (timeline, check-in e entrega). A aba do dinheiro ganha um ponto quando há saldo em aberto | Manter os nove blocos numa tela só, ou recolher os menos usados | Nove blocos numa coluna é uma tela que ninguém lê: o dono do produto testou e disse "está confuso". A aba separa o que se faz NO carro do que se cobra POR ele — que são dois momentos e, muitas vezes, duas pessoas. Nada sumiu: mudou de andar, e o ponto no "Dinheiro" impede que o saldo em aberto se esconda |
| D63 | Preço e total se editam onde estão (E30) | Quantidade e preço são campos na própria linha (gravam no `blur`), e o **Total** é digitável: a diferença até o subtotal vira desconto ou acréscimo, com a linha acima dizendo qual foi | Só o diálogo de edição por item e o desconto em % ou R$ | No balcão a conversa termina num número redondo ("vai sair por oitocentos"), não num percentual — e mudar o preço de um item é o gesto mais comum da OS. Abrir janela para isso trava o atendimento com o cliente na frente |
| D64 | O catálogo de fichas é da PLATAFORMA, e o que não existe é dito (E31) | `catalog_vehicles` e `catalog_vehicle_specs` são tabelas GLOBAIS, sem RLS de tenant: toda oficina lê o mesmo. Escreve quem tem `users.is_platform_admin` — nenhum papel de oficina, nem o dono. Ficha nasce **rascunho** e só aparece publicada; carro que não existe mostra "em desenvolvimento" e um botão de pedir, e o pedido vira fila de prioridade | Catálogo por oficina, ou integrar um catálogo licenciado agora | Catálogo universal de aplicação no Brasil é dado licenciado e caro (Fraga, SUIV), que só se paga com oficinas pagantes. Preencher aos poucos torna o dado **nosso** e, quando um catálogo pago entrar, ele vira camada por cima em vez de substituir. E o "em desenvolvimento" é o que mantém a tela honesta: prometer o que não se tem é o jeito mais rápido de a oficina parar de consultar |
| D65 | A OS diz onde está, o que falta e qual botão é o próximo (E33) | Trilha de quatro degraus (Abertura · Orçamento · Execução · Entrega), uma frase por estado dizendo o **próximo passo**, e só a próxima ação do caminho feliz vem como botão cheio. O caminho feliz mora no shared (`WORK_ORDER_HAPPY_PATH`), porque a ordem da máquina de estados põe "aguardando peça" antes de "finalizar serviço" | Manter a fileira de botões todos iguais | O dono do produto usou e perguntou "como eu termino isso?". Com tudo do mesmo peso, nenhum botão parece o certo — e os DOIS finais se confundem: finalizar o serviço é o trabalho pronto, entregar é o cliente levar o carro. Entre um e outro é onde se recebe, e era justamente isso que ninguém via |
| D66 | O Pix presencial sai da chave da oficina, e a baixa é manual (E32) | Com a chave Pix cadastrada, a OS monta o **BR Code** (EMV do BCB) com o valor e o número da OS, mostra o QR e o copia-e-cola. É Pix de verdade: o dinheiro cai direto na conta da oficina. Como não há gateway, **o banco não avisa o sistema**, e o aviso disso fica ao lado do QR, não num rodapé | Esperar o gateway, ou deixar o simulador inventar um QR | O cliente está no balcão agora, e gateway é contrato que a oficina pode não ter. O BR Code estático resolve hoje, sem intermediário e sem taxa. O preço é a conciliação manual — e escondê-la faria alguém liberar um carro sem o dinheiro ter caído, que é exatamente o erro que o produto existe para evitar. O simulador continua se recusando a forjar Pix |
| D67 | Orçar mora na aba do **serviço**, não na do dinheiro (E33) | O cartão do orçamento fica na aba que abre por padrão, junto dos itens. Na aba "Dinheiro" ficam pagamento, cobrança e nota fiscal | Agrupar orçamento com o resto do dinheiro, por serem todos "valores" | Orçar é o meio do fluxo do serviço — lançar itens, mandar o orçamento, executar —, e não o fim dele. Na primeira versão das abas o orçamento foi para "Dinheiro" e sumiu da vista de quem abria a OS justamente para orçar: a trilha mandava "mande o orçamento" e não havia botão em tela nenhuma. Achado pelo dono do produto usando; hoje o cenário falha se o botão sair da aba inicial |
| D68 | Dá para executar sem orçamento — perguntando antes, e deixando rastro (E34) | Ação `skip-quote` (OPEN/DIAGNOSING/AWAITING_QUOTE → APPROVED): aprova os itens do dia, reserva a peça e grava na timeline quem liberou. A tela confirma dizendo o risco. `complete` também passou a confirmar, porque tira peça do estoque e cria conta a receber | Exigir orçamento aprovado sempre, ou liberar em um clique | Sem esta saída a OS ficava **presa**: de "aguardando orçamento" não havia caminho nenhum para a execução, e serviço pequeno no combinado de boca é metade do movimento de uma oficina de bairro. Mas pular não é só trocar a etiqueta — sem aprovar os itens a OS terminaria com total aprovado zero, sem baixa de estoque e sem conta a receber. E como remove a prova escrita, a confirmação diz isso em vez de pedir um "ok" genérico |
| D69 | A OS aberta se atualiza sozinha (E34) | Consulta a cada 5 s enquanto a aba está à frente, mais recarga ao voltar para ela. Vale para a OS, a timeline e os pagamentos | Empurrão do servidor (SSE/WebSocket), ou recarregar só na troca de aba | Duas pessoas mexem na mesma OS o dia inteiro: o mecânico finaliza no celular, o atendente está com a tela aberta no balcão. Sem isso o balcão via o estado de minutos atrás e clicava num botão que já não valia — o lock otimista devolvia 409 e a pessoa levava a culpa. SSE resolveria com zero espera, mas é canal por usuário, reconexão e autenticação do fluxo: etapa própria, não ajuste. Cinco segundos resolvem o caso real, e nada roda com a aba atrás |
| D70 | Toda especificação da ficha carrega **de onde veio** (E35) | Cada linha tem `source` ("Manual de instruções Gol, ed. 2022, pág. 216"). Sem fonte, a tela da oficina mostra **"Sem fonte — confirme antes de aplicar"**, em laranja, no lugar da origem | Só o valor, confiando em quem preencheu | Catálogo de aplicação sem origem é palpite com cara de certeza, e quem está de macacão não tem como julgar. Na pesquisa que originou isto, uma busca comum devolveu **VW 502.00 e VW 508 88 para o mesmo Gol** — especificações incompatíveis; só o manual oficial resolveu. A fonte é o que separa o dado conferido do copiado de fórum, permite rastrear um erro até a origem e é o que torna possível encher o catálogo aos poucos sem ele apodrecer |
| D71 | Planos com nome de preparação de motor, e preço tirado da conta de custo (E38) | **Turbo R$ 149**, **Supercharger R$ 279** e **Nitro R$ 499** por mês (anual = 10 meses). O `code` do plano mudou junto com o nome, porque a assinatura aponta para o plano por `plan_id` e o código é só texto único. O preço sai de uma conta de custo por oficina: **R$ 55 com 20 oficinas, R$ 17 com 100, R$ 30 com 300 e R$ 39 com 1.000** (o custo por cabeça sobe de novo porque entra gente de suporte). O WhatsApp oficial **não entra nesse custo**: roda na conta Meta da própria oficina (D49) | Manter Starter/Professional/Business a R$ 99/199/399, ou brigar por preço com os sistemas de R$ 79 | Quem compra é dono de oficina, e três estágios de preparação de motor se ordenam sozinhos — ninguém pergunta qual é o maior. No preço, o R$ 99 estava abaixo do que o produto entrega e perto demais dos sistemas básicos do mercado (R$ 79 a R$ 90), enquanto os completos vão de R$ 189 a R$ 499: preço baixo nesta faixa não sinaliza barganha, sinaliza que falta coisa. A conta de custo mostra que a margem não é o gargalo em nenhuma escala — o gargalo é CAC e churn —, então o preço foi posto pelo valor e pela faixa do mercado, não pelo custo |
| D72 | O progresso do tutorial é de cada PESSOA, não da oficina (E39) | `tutorial_views` tem `user_id` além de `organization_id`, e a consulta filtra pelo usuário. As aulas em si são globais, como `catalog_vehicles` | Marcar por oficina (mais simples, uma linha por aula) | A oficina tem seis papéis e a rotatividade no balcão é alta. Se o dono assistisse e isso marcasse para todos, o mecânico que entrou ontem abriria a aba já "completa" e nunca veria a aula. O custo de errar é o contrário do que a aba existe para fazer. A primeira versão do teste NÃO pegava essa troca — usava duas oficinas diferentes, onde filtrar por oficina também isola; só o teste com dono e mecânico da mesma oficina prova a regra |
| D73 | Plano é coisa DIFERENTE de papel, e a API barra pelos dois (E40) | Rotas declaram `config.feature`; o guard checa papel primeiro (403) e plano depois (402, `PLAN_FEATURE_REQUIRED`). A matriz vive em `plan-features.ts` e um teste a compara com a coluna `features` do banco | Só esconder no painel; ou juntar plano e permissão numa matriz só | Antes da E40 a coluna `features` era lida SÓ para desenhar a tela de planos e nunca para decidir nada: quem pagava R$ 149 no Turbo tinha o mesmo sistema de quem pagava R$ 499 no Nitro, menos 5 vagas de usuário. Juntar com permissão seria pior: papel responde "esta pessoa pode", plano responde "esta oficina contratou", e o mecânico no Nitro continua sem ver custo. Separar também separa a resposta — 403 de papel não vira convite para assinar, que não resolveria nada |
| D74 | O que não existe não entra em plano, entra em "em desenvolvimento" (E40) | `ROADMAP_FEATURES` é lista separada de `PLAN_FEATURES`; a tela mostra num bloco próprio, sem o ✓ verde, e um teste recusa qualquer plano que venda item do roadmap | Deixar como estava; ou construir antes de lançar | O Nitro vendia multi-filial, papéis customizados e API pública com visual de incluído, por R$ 499/mês, e nenhuma das três tinha uma linha de código: não há conceito de filial no schema, `ROLES` é um array fixo de 6 e não existe tabela de chave de API. Prometer o futuro é justo; cobrar por ele como se fosse presente não é |
| D75 | O teste de 14 dias entra no plano MAIS ALTO (E40) | `TRIAL_PLAN = 'NITRO'` | Manter no Supercharger (expectativa mais próxima do que a maioria vai assinar) | Enquanto os planos eram enfeite não fazia diferença — todo mundo tinha tudo. Com a API barrando, entrar no Supercharger significaria terminar o teste sem nunca ter visto pesquisa de peças, WhatsApp oficial e automações: exatamente as três coisas que justificam o Nitro. Ninguém paga pelo que não experimentou. A contrapartida — perder funcionalidade ao assinar um plano menor — é honesta e está na tela, que diz em qual plano cada coisa mora |
| D76 | Descer de plano com gente demais é recusado, não resolvido sozinho (E40) | `changePlan` conta as vagas (com convites pendentes) e devolve 409 `PLAN_LIMIT_REACHED` com o caminho | Desativar os excedentes automaticamente; ou deixar passar | O limite só barrava convite NOVO, então bastava montar a equipe de 8 durante o teste e assinar o Turbo para ficar com as 8 por R$ 149. Desativar sozinho seria pior: escolher qual mecânico perde o acesso é decisão do dono, não do sistema |
| D77 | O `X-Forwarded-For` é confiável por ENDEREÇO, nunca por número de saltos (E41) | `TRUST_PROXY=uniquelocal` em produção: confia no cabeçalho vindo de rede privada (o Caddy do compose) e ignora vindo de cliente público | `trustProxy: true`; ou um número de saltos | Sem nada disso, todas as oficinas chegam com o IP do contêiner do proxy: o limite de 300 req/min vira balde compartilhado entre TODOS os clientes, a tela de Sessões ativas mostra sempre o mesmo endereço e a prova de aprovação do orçamento grava um IP interno que não prova nada. `true` resolveria o IP mas deixaria qualquer cliente forjar o próprio endereço e escapar do limite. O número de saltos foi MEDIDO e não faz o que o nome sugere: com `1` o cabeçalho continua ignorado |
| D78 | Teste vencido tem a mesma carência de 7 dias do boleto atrasado (E41) | `situacaoDaAssinatura` aplica `GRACE_DAYS` também ao `TRIALING` vencido: 14 + 7 = 21 dias | Bloquear no minuto seguinte (como era); ou esticar `TRIAL_DAYS` | O bloqueio era imediato e a carência só valia para quem JÁ pagava: a oficina que entrou numa segunda parava de gravar na segunda seguinte, no meio do expediente, e — com o gateway em simulador — sem nenhuma forma de pagar para destravar. Esticar o teste adiaria a decisão de compra; a carência mantém a pressão da data e ainda dá dias úteis para passar o cartão. A leitura nunca é bloqueada, aqui nem lá |
| D79 | A plataforma opera o SaaS por tela, com trilha, e não por SQL em produção (E41) | Políticas de RLS extras liberam leitura de `organizations`/`subscriptions`/`memberships` só sob `app.platform_admin = on`; estender o teste grava `subscription.trial_extended` com dias e MOTIVO | Continuar no `psql`; ou uma policy de UPDATE aberta | Estender um teste exigia abrir o Postgres de produção e escrever SQL na mão, sem registro de quem fez nem por quê — e piloto com preço de fundador precisa de 60 ou 90 dias. O motivo é obrigatório porque, seis meses depois, "estendeu 60 dias" sem motivo não explica nada, e é esse registro que evita o favor virar regra sem ninguém perceber. Os dias contam de HOJE, não do fim vencido: somar ao fim já passado daria menos dias do que quem estendeu quis dar |
| D80 | Interessado do site é tabela GLOBAL, e o formulário público só INSERE (E42) | `prospects` sem `organization_id`, em GLOBAL_TABLES; a migration revoga DELETE de cada role concedida, não do PUBLIC | Amarrar numa oficina; ou deixar o grant padrão | Quem preenche o formulário do site **ainda não tem oficina**, então não existe `organization_id` para amarrar. E `REVOKE ... FROM PUBLIC` seria teatro: o `db-setup` concede DELETE à role da aplicação por ALTER DEFAULT PRIVILEGES, que é grant EXPLÍCITO e não sai com revoke do PUBLIC — é preciso revogar de cada grantee, como o `app_make_append_only` (0001) faz. A rota que insere é aberta para a internet inteira; o pior que o abuso consegue é sujar a lista, nunca apagar os interessados, que são o ativo comercial |
| D81 | Contra robô, campo-armadilha em vez de CAPTCHA (E42) | Campo `website` escondido; preenchido, a API responde 201 e **não grava** | CAPTCHA; ou recusar com erro | CAPTCHA cobra um pedágio de quem é de verdade — e dono de oficina preenchendo formulário no celular, no meio do expediente, é exatamente quem desiste. Responder "recusado" seria pior ainda: ensina o robô a contornar. O silêncio é o que faz a armadilha continuar funcionando |
| D82 | O chassi entrega marca e ano — o modelo, nunca (E43) | `lerChassi` decodifica o WMI (posições 1-3) e o código de ano (posição 10); WMI fora da tabela devolve marca `null` | Adivinhar o modelo pelas posições 4-8; ou contratar consulta veicular paga | As posições 4-8 são definidas por cada montadora e não existe tabela pública que as traduza: qualquer "modelo" saído dali seria chute. Mostrar a ficha do carro errado é pior do que não mostrar ficha nenhuma — o óleo e o torque de roda que a oficina lê na tela vão para um carro de verdade. Por isso o chassi FILTRA a lista em vez de escolher a ficha: de 292 para três ou quatro, e a pessoa decide. Marca desconhecida também não vira chute: a tela diz que não reconheceu |
| D83 | O ano do chassi vale pelos DOIS candidatos do ciclo, não pelo mais recente (E43) | `anosDoCodigo` devolve todos os anos possíveis e a busca casa a ficha que cobrir QUALQUER um deles | Escolher o mais recente que faça sentido; ou ignorar o ano e filtrar só por marca | O código da posição 10 repete de 30 em 30 anos — `V` é 1997 **e** 2027 — e não há nada no chassi que desempate. Chutar o mais recente parece esperto e erra no caso que mais importa: o chassi de um Gol 1997 viraria "2027" e a ficha certa ficaria FORA do filtro, que é justamente o carro velho que chega na oficina. Medido no catálogo: com o chute, a ficha do RAV4 1997-2000 desaparece da busca. Ignorar o ano devolveria a marca inteira e perderia o motivo de digitar o chassi |
| D84 | Atalho de período é resolvido no SERVIDOR, nunca no navegador (E44) | `period=last7` viaja como nome; `periodRange` vira data usando o fuso da oficina. Só "Escolher mês" e "Escolher período" mandam data pronta | Calcular a data no cliente e mandar `from`/`to` sempre | O navegador só conhece o fuso de quem está olhando, e a oficina pode estar em outro. Em São Paulo, depois das 21h, `new Date().toISOString()` já devolve o dia seguinte: "últimos 7 dias" pediria uma janela adiantada e deixaria de fora os lançamentos de hoje — justamente os que a pessoa abriu a tela para ver. Data que a PESSOA digitou não passa por isso: ela escolheu o dia, não há o que interpretar, e por isso `from`/`to` explícitos têm precedência sobre o atalho |
| D85 | O seletor de período emite só o campo que MUDOU (E44) | `PeriodoPatch`: campo ausente é "não mexi", `null` é "apague"; `aplicarPeriodo` junta ao anterior | Emitir o período inteiro a cada troca | Emitir o objeto completo perde dado de verdade: quem digita a data inicial e a final em seguida dispara as duas trocas antes do primeiro render voltar, e a segunda reenvia a data inicial velha por cima da nova — medido no navegador, `01/09` virava `01/10`. Pelo mesmo motivo o MODO (mês ou intervalo) é estado da pessoa, não dedução das datas: deduzir fazia os dois campos sumirem no meio da digitação assim que o intervalo coincidia com um mês inteiro |
| D86 | O PDF é desenhado com pdfkit, não com navegador sem cabeça (E44) | `reports.pdf.ts` monta cabeçalho, tabela, totais e rodapé direto no PDF | Renderizar HTML num Chromium headless; ou mandar a pessoa imprimir pelo navegador | Um Chromium dentro do contêiner da API custa centenas de megabytes e um processo que trava, para desenhar uma tabela. Imprimir pelo navegador seria de graça e entrega um arquivo diferente a cada pessoa — e não serve para o passo seguinte, que é anexar o relatório num e-mail automático. O CSV e o PDF saem dos MESMOS números da tela: o CSV manda número cru para o Excel somar, o PDF formata como a tela formata, porque um é para somar e o outro é para ler |
| D87 | Pacote de relatórios é só uma LISTA dos relatórios que já existem (E44) | `REPORT_PACKS` nomeia as seções; o serviço chama o mesmo `get()` de cada uma, com o mesmo período | Consultas próprias, otimizadas para o pacote | Consulta própria é mais rápida e cria o pior problema possível: dois números para a mesma pergunta. O dono abriria "Faturamento" e o "Financeiro completo" e veria valores diferentes para setembro, sem saber qual acreditar. Reaproveitar o relatório custa algumas consultas a mais num arquivo que se gera uma vez por mês, e garante que o anexo do contador diz exatamente o que a tela diz. Um teste trava isso comparando seção e relatório sozinho |
| D88 | `sr-only` vai na DIV que embrulha a tabela, nunca na tabela (E44) | O quadro de dados do gráfico fica dentro de `<div className="sr-only">` | Pôr a classe no `<table>`, como estava | Tabela ignora `overflow`, então `sr-only` no `<table>` não colapsa o elemento: ele ficava com **304px de largura invisível** e empurrava a rolagem horizontal do painel inteiro — 438px de conteúdo numa tela de 320. O defeito não aparece em revisão de código (a classe está lá, o elemento é invisível) e não aparece em teste de unidade: só medindo `scrollWidth` no navegador. Um e2e agora trava isso em 320px e 390px, nas seis telas do painel |
| D89 | NFS-e de verdade pela Focus NFe, padrão nacional, ligada por oficina | Driver `focus` em `/v2/nfsen`; cada oficina tem o próprio token na Focus, guardado **cifrado** (SECRETS_KEY) em `organization_fiscal_settings.provider_token_enc` e ligado pelo script `nfse-focus` da plataforma; a nota que volta "processando" é consultada logo depois de emitir e a cada leitura enquanto estiver na fila; quem não está ligada segue no simulador | Um token da conta para todas as oficinas; o `/v2/nfse` municipal; webhook da Focus | A Focus dá um token por empresa, e emitir com o token errado seria nota no CNPJ errado. O certificado continua indo direto para a Focus (D38): o que guardamos é só o token, cifrado como o do WhatsApp (D49). O padrão nacional é obrigatório para todo município desde 2026 (LC 214/2025), então um formato só serve para todas as cidades. Consulta em vez de webhook porque webhook exige rota pública autenticada e a autorização costuma sair em segundos; webhook entra se a fila ficar lenta |
| D90 | Avisos de que o sistema vai travar por falta de pagamento | E-mails PRÓPRIOS (`avisos-de-atraso.ts`), na volta do trabalhador: venceu, faltam 2 dias para ficar só leitura, ficou só leitura; o tipo gravado leva a data em que a carência começou, para avisar de novo no próximo atraso. O botão de pagar da tela do plano passa a seguir a fatura EM ABERTO que o aviso do gateway traz | Deixar só os e-mails do Asaas | O Asaas fala do boleto, não do sistema: ninguém avisava que a oficina ia parar de abrir OS. O botão de pagar apontava para a primeira fatura, já paga, na renovação |
| D91 | Quem não paga até o fim da carência | O trabalhador CANCELA a assinatura no gateway (o Asaas apaga as faturas pendentes e vencidas) e grava EXPIRED com motivo INADIMPLENCIA: só consulta. Volta só assinando de novo E pagando; reativar depois do período pago, ou a fatura nova vencer, não abre carência nova. O e-mail do cliente no gateway cai para o do dono quando a oficina não tem e-mail, e o aviso por e-mail é ligado de propósito | Plano grátis; deixar a recorrência viva | A recorrência viva gerava uma fatura por mês para quem já tinha parado. Em produção (15/10/2026) o cliente nasceu no Asaas sem e-mail e com todo aviso desligado: nenhum "vence em 10 dias" chegaria |
| D94 | Franquia do assistente com IA (22/11/2026) | Nitro inclui **600 perguntas por mês** (mês no fuso da oficina); acabou, **pacote pré-pago** de 300 perguntas por R$ 99, que não vence. A vaga é reservada ANTES de chamar a IA (trava por oficina) e devolvida se a chamada falha; toda pergunta grava tokens e custo real em `assistant_usage`. O sino e o e-mail avisam em 80% e quando acaba, uma vez por mês. O pacote é cobrança avulsa no gateway da plataforma e só vale com o aviso de PAGO | Cobrar o excedente na fatura; contar tokens na tela | O dono entende "pergunta", não "token"; e pré-pago nunca vira conta surpresa. O custo real fica medido por dentro para calibrar franquia e preço do pacote com uso de verdade |
| D93 | Vídeo na OS (25/10/2026) | Supercharger e Nitro; 60 s; arquivo no disco da VPS (nuvem externa quando escalar); convertido no servidor com ffmpeg para MP4 H.264 720p; apagado 7 dias depois da resposta do cliente, com botão de baixar para a oficina e para o cliente até lá; sem resposta, 30 dias | Cloudflare R2 já agora; compressão no aparelho (WebCodecs); tocar o arquivo como veio; vídeo em todos os planos | Decisão dele: VPS agora, nuvem quando escalar. HEVC do iPhone não toca no Android nem no Firefox, e o webm do Android não toca no Safari antigo: só o H.264 toca em tudo. Um minuto de celular tem 60 a 400 MB e o cliente abre no 4G; convertido fica em ~8 MB. O prazo de 7 dias é o que mantém o disco da VPS (38 GB) longe do teto |
| D92 | O teste grátis e a oferta "Oficina Pronta" (20/10/2026) | 30 dias no Nitro que começam na implantação feita pela equipe ou no 1º orçamento enviado, o que vier antes; sem nenhum dos dois, começam sozinhos 15 dias depois do cadastro (o cadastro grava o fim desse caso, 45 dias, e a partida só ENCURTA). Tela de boas-vindas com dois caminhos (pedir a implantação pelo WhatsApp ou configurar sozinho), primeiros passos no topo do Início que somem no 1º orçamento, e dados de exemplo sem OS (o histórico da OS é só de acréscimo, então OS de exemplo não sairia mais). Fundadoras: 10 vagas, 90 dias de teste e o Nitro mensal a R$ 279 por 12 meses, marcadas pela plataforma; o preço entra na hora de assinar. Garantia do 1º mês pago nos termos, devolvida à mão pelo Asaas | 14 dias a partir do cadastro; teste com cartão; 1º mês a R$ 49; plano grátis (D91) | A oficina abria o sistema vazio e desistia antes do primeiro orçamento: o relógio corria sem ninguém usar. Teste sem cartão converte de 4% a 6%, e o prazo em si (14, 21 ou 30 dias) não muda o resultado; o que muda é o dono usar de verdade. Os 12 meses de preço contam do fim dos 90 dias grátis. No fim deles o preço sobe sozinho (21/10/2026, migration 0071): e-mail ao dono 30 dias antes, e o valor muda no gateway 20 dias antes, porque o Asaas gera a fatura e o "vence em 10 dias" adiantado; só as faturas que vencem na data ou depois sobem (`reajustarAssinatura`), as do período combinado ficam em R$ 279 |
| D29 | Gráficos do dashboard (E9) | **Componentes próprios** (colunas em HTML/CSS, uma série por vez) | Recharts | As cinco séries do MVP são um total por dia — barra e rótulo, nada que exija biblioteca. O Recharts custaria ~35 kB gzip (ele puxa vários módulos do d3) **no pedaço que carrega logo depois do login**, já que o dashboard é a tela de Início. O gráfico inteiro custou ~1 kB. Vale reavaliar quando chegarem os relatórios do MVP 2, com muitas séries |

---

## 3. Estrutura de pastas

```text
oficinaos/
├── apps/
│   ├── api/                              # Fastify + Drizzle
│   │   ├── src/
│   │   │   ├── server.ts                 # bootstrap (listen)
│   │   │   ├── app.ts                    # monta plugins e módulos; testável com inject()
│   │   │   ├── config/env.ts             # variáveis validadas com Zod: o boot falha se faltar algo
│   │   │   ├── db/
│   │   │   │   ├── client.ts             # pool conectado como oficinaos_app (sem BYPASSRLS)
│   │   │   │   ├── tenant.ts             # withTenant(ctx, fn): transação + set_config
│   │   │   │   ├── schema/               # tabelas Drizzle, um arquivo por domínio
│   │   │   │   ├── migrations/           # SQL versionado (tabelas, RLS, policies, índices)
│   │   │   │   └── seed/                 # plans, defaults por oficina, demo
│   │   │   ├── core/
│   │   │   │   ├── errors.ts             # AppError → problem+json
│   │   │   │   ├── plugins/              # auth, tenant, rbac, entitlements, rate-limit, request-id, security headers
│   │   │   │   ├── events.ts             # event bus em processo, disparado após o COMMIT
│   │   │   │   ├── audit.ts              # audit.record(tx, {...})
│   │   │   │   └── http.ts               # paginação, idempotência, helpers
│   │   │   ├── modules/                  # um diretório por domínio, sempre o mesmo formato:
│   │   │   │   ├── work-orders/
│   │   │   │   │   ├── work-orders.routes.ts       # HTTP: schema, permissão, chama o service
│   │   │   │   │   ├── work-orders.service.ts      # regras de negócio e transações
│   │   │   │   │   ├── work-orders.repository.ts   # queries Drizzle (nada de SQL fora daqui)
│   │   │   │   │   ├── work-orders.events.ts       # eventos emitidos e consumidos
│   │   │   │   │   └── work-orders.test.ts
│   │   │   │   ├── auth/  organizations/  members/  customers/  vehicles/
│   │   │   │   ├── appointments/  quotes/  public/  catalog/  inventory/
│   │   │   │   ├── payments/  messaging/  notifications/  uploads/
│   │   │   │   └── search/  dashboard/  audit/  billing/
│   │   │   └── integrations/             # tudo que fala com o mundo lá fora, atrás de uma interface
│   │   │       ├── storage/              # StorageProvider: s3.ts, local-disk.ts (dev)
│   │   │       ├── email/                # EmailProvider: smtp.ts, console.ts (dev)
│   │   │       ├── messaging/            # MessagingProvider: whatsapp-link.ts (V1), whatsapp-cloud.ts (V3)
│   │   │       ├── parts-search/         # PartSearchProvider: internal-inventory.ts, mock.ts, ... (MVP 2)
│   │   │       ├── payments/             # PaymentProvider: manual.ts (V1), gateway (V3)
│   │   │       ├── address/              # CEP e CNPJ (dados públicos)
│   │   │       ├── vehicle-data/         # VehicleDataProvider (V3)
│   │   │       └── fiscal/               # FiscalProvider (V3)
│   │   ├── scripts/                      # db-setup.ts (roles, bancos, extensões), migrate.ts
│   │   └── test/                         # setup do banco de teste, factories, helper de 2 oficinas
│   ├── web/                              # React + Vite
│   │   └── src/
│   │       ├── main.tsx
│   │       ├── app/                      # router, providers, layouts (AppShell, AuthLayout)
│   │       ├── components/
│   │       │   ├── ui/                   # primitivos shadcn/Radix com os tokens do OficinaOS
│   │       │   └── …                     # DataTable, PageHeader, PlateBadge, MoneyInput, StatusBadge,
│   │       │                             # EmptyState, CommandMenu (⌘K), ConfirmDialog
│   │       ├── features/                 # espelha os módulos da API
│   │       │   └── work-orders/
│   │       │       ├── api.ts            # hooks TanStack Query (useWorkOrder, useAddItem…)
│   │       │       ├── pages/            # lista, detalhe, assistente "Nova OS"
│   │       │       └── components/
│   │       ├── public/                   # /orcamento/:token: chunk separado, mobile-first
│   │       ├── lib/                      # api-client (refresh single-flight), format (moeda, data, placa, fone), whatsapp
│   │       └── styles/                   # tokens (CSS variables), claro e escuro
│   └── landing/                          # Astro (MVP 2)
├── packages/
│   └── shared/                           # @oficinaos/shared
│       └── src/
│           ├── schemas/                  # Zod: contratos da API
│           ├── enums/                    # status + rótulos pt-BR + cores semânticas
│           ├── permissions.ts            # permissões e matriz por papel
│           ├── state-machines/           # transições válidas: OS, orçamento, agendamento, compra
│           ├── pricing.ts                # cálculo de totais (fonte única front/back)
│           ├── inventory.ts              # custo médio, disponível
│           ├── entitlements.ts           # plano → recursos e limites
│           └── br/                       # CPF/CNPJ, placa (antiga ↔ Mercosul), telefone, CEP
├── e2e/                                  # Playwright: fluxo orçamento → aprovação
├── Dockerfile                            # imagem da API e imagem do web (Caddy)
├── docker-compose.yml                    # produção: postgres, api, web
├── deploy/                               # Caddyfile, .env.example, backup e restore
├── docs/                                 # este documento e os irmãos
├── .env.example
├── package.json                          # workspaces + scripts da raiz
└── tsconfig.base.json
```

**Regra de dependência:** `routes → service → repository`. As rotas não tocam no
banco; os repositories não tomam decisões de negócio; um módulo não importa o
repository de outro (usa o service dele). `packages/shared` não importa nada de
`apps/`.

---

## 4. Ciclo de vida de uma requisição

```text
HTTP
 → request-id + log estruturado (pino)
 → rate limit (por IP; por usuário depois do auth)
 → auth: valida o JWT de acesso → { userId, orgId, sessionId }
 → tenant: carrega o membership (papel, ativo) com cache de 30 s; sessão revogada → 401
 → rbac: a rota declara a permissão, ex. requirePermission('work_orders:write')
 → entitlements: a rota declara o recurso do plano, se houver, ex. requireFeature('parts_search')
 → validação Zod de params, query e body (400 com os campos)
 → handler → service
     → withTenant({ orgId, userId }, async tx => {
          set_config('app.org_id', orgId, true)
          regras de negócio + repositories
          audit.record(tx, …)   timeline.add(tx, …)
       })                                 ← COMMIT
     → eventos após o commit (notificações, e no MVP 2 jobs)
 → resposta; AppError → problem+json
```

O papel **não vai dentro do JWT**. Ele é lido do banco (com cache curto) a cada
requisição. Rebaixar ou desativar um funcionário vale em até 30 segundos, e não
quando o token dele expirar.

---

## 5. Estratégia multi-tenant

**Modelo: banco único, schema único, `organization_id` em toda tabela de tenant.**

| Opção | Veredito |
|---|---|
| Banco por oficina | Custo e operação inviáveis para milhares de oficinas pequenas |
| Schema por oficina | Migration rodando em milhares de schemas; pool de conexões explode |
| **Schema compartilhado + RLS** | Padrão de SaaS para PMEs. Barato, uma migration, e o isolamento é garantido pelo banco |

**Quatro camadas de defesa (qualquer uma sozinha já barraria um vazamento):**

1. **Contexto só do token.** O `organization_id` vem do JWT validado, **nunca** do
   body, da URL ou de um header. Não existe `?orgId=`.
2. **Repositories exigem o contexto.** Toda função de repository recebe o `tx` que
   saiu de `withTenant`. Não existe acesso ao banco "solto" nos módulos de tenant.
3. **RLS no PostgreSQL** (DATABASE §2). Se um `WHERE organization_id` for esquecido,
   o banco filtra mesmo assim. Sem contexto definido, não retorna nada.
4. **FK compostas** `(organization_id, id)` (DATABASE §1.2). Uma referência cruzada
   entre oficinas é impossível no nível do banco.

**Recurso de outra oficina responde 404, nunca 403**, para não revelar que o ID existe.

**Testes obrigatórios de isolamento** (`test/tenant-isolation.test.ts`): cria as
oficinas A e B e, para cada recurso, verifica que o usuário de A recebe 404 ao
ler, editar, apagar ou referenciar (ex.: criar uma OS de A com o veículo de B) algo
de B. Mais o teste de guarda do CI, que falha se alguma tabela de tenant estiver
sem RLS.

**Backoffice da plataforma** (MVP 2): `users.is_platform_admin` acessa uma área
separada, `/api/v1/platform/*`, para suporte (ver oficinas, suspender, entrar como
a oficina). "Entrar como" define o contexto de tenant explicitamente, é registrado
na auditoria **da própria oficina** e mostra uma faixa na tela.

---

## 6. Autenticação e sessão

| Peça | Como funciona |
|---|---|
| **Access token** | JWT HS256, validade de **15 min**. Claims: `sub` (usuário), `org` (oficina ativa), `sid` (sessão). Sem nome, e-mail nem papel. Fica **só em memória** no front (nunca em `localStorage`, que qualquer XSS lê) |
| **Refresh token** | 256 bits aleatórios, opaco. Vai em cookie `httpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`. O banco guarda **só o hash SHA-256**. Validade de 30 dias, deslizante |
| **Rotação** | Cada `/auth/refresh` troca o refresh token. Se o token **anterior** reaparecer fora da janela de tolerância, alguém o roubou: a sessão inteira é revogada |
| **Janela de tolerância** | 30 s para o token anterior (duas abas renovando juntas). No front, a renovação é *single-flight* e coordenada entre abas com a Web Locks API (`navigator.locks`), para não gerar falso alarme de roubo |
| **Recarregar a página** | O front chama `/auth/refresh` no boot; o cookie traz a sessão de volta |
| **CSRF** | O cookie só vai para `/api/v1/auth/*` com `SameSite=Strict`; o refresh também confere o header `Origin`. As outras rotas usam `Authorization: Bearer`, imune a CSRF |
| **Controle de sessões** | O usuário vê as sessões (aparelho, IP, último uso) e encerra qualquer uma. Trocar a senha encerra todas as outras. Desativar um membership encerra as sessões naquela oficina |
| **Várias oficinas** | Um usuário pode ter membership em várias oficinas (consultor, dono de duas unidades). `POST /auth/switch-organization` emite tokens para a outra oficina |
| **Senha** | argon2id; mínimo de 8 caracteres e checagem contra lista de senhas comuns (orientação NIST 800-63B). Sem "precisa de símbolo" |
| **Recuperação** | Token aleatório de 30 min, uso único, só o hash é gravado. Resposta **idêntica** exista ou não o e-mail (não revela quem tem conta). Usar o token encerra todas as sessões |
| **Força bruta** | Rate limit no login por IP e por e-mail (5/min), com atraso crescente; sem bloqueio definitivo de conta (que viraria arma para travar o dono da oficina) |
| **Convite** | O OWNER/ADMIN convida por e-mail com papel; o link cria a conta ou vincula uma existente |
| **Verificação de e-mail** | Enviada no cadastro; não bloqueia o uso (ativação primeiro). Passa a ser obrigatória para ações sensíveis (trocar e-mail, cobrança). *Adiada até existir um driver de e-mail real* |
| **Papel e acesso na tela** | A API barra na hora; o painel relê `/auth/me` ao voltar para a aba e a cada 5 min, para quem mudou de papel ver os botões certos e quem foi desativado cair para o login |

Segredos (`JWT_SECRET`, credenciais do banco e do storage) ficam só em variáveis
de ambiente da API. **O front não recebe segredo nenhum**; as variáveis `VITE_*`
são públicas por definição e só levam URLs.

---

## 7. Papéis e permissões (RBAC)

As permissões são constantes em `packages/shared/permissions.ts`. A API usa para
barrar; o front usa **a mesma matriz** para esconder menus e botões (o front esconde,
quem garante é a API).

| Permissão | OWNER | ADMIN | MANAGER | ATTENDANT | MECHANIC | FINANCE |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `dashboard:view` (operacional) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `dashboard:view_financial` (faturamento, ticket, margem) | ✓ | ✓ | ✓ | — | — | ✓ |
| `customers:read` | ✓ | ✓ | ✓ | ✓ | ✓ ¹ | ✓ |
| `customers:view_contact` (telefone, documento, e-mail e endereço sem máscara) | ✓ | ✓ | ✓ | ✓ | — ¹ | ✓ |
| `customers:write` / `vehicles:write` | ✓ | ✓ | ✓ | ✓ | — ² | — |
| `customers:delete` / `vehicles:delete` | ✓ | ✓ | ✓ | — | — | — |
| `appointments:read` | ✓ | ✓ | ✓ | ✓ | ✓ ³ | — |
| `appointments:write` | ✓ | ✓ | ✓ | ✓ | — | — |
| `work_orders:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `work_orders:write` (itens, diagnóstico, fotos, check-in) | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| `work_orders:change_status` | ✓ | ✓ | ✓ | ✓ | ✓ ⁴ | — |
| `work_orders:deliver` (entregar o veículo ao cliente) | ✓ | ✓ | ✓ | ✓ | — | — |
| `work_orders:cancel` / `work_orders:reopen` | ✓ | ✓ | ✓ | — | — | — |
| `work_orders:discount` (até o limite do papel) | ✓ | ✓ | ✓ | ✓ | — | — |
| `work_orders:discount_unlimited` | ✓ | ✓ | ✓ | — | — | — |
| `work_orders:edit_approved` (mexer em item já aprovado) | ✓ | ✓ | ✓ | — | — | — |
| `quotes:send` | ✓ | ✓ | ✓ | ✓ | — | — |
| `quotes:record_manual_approval` (telefone/presencial) | ✓ | ✓ | ✓ | ✓ | — | — |
| `catalog:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `catalog:write` (serviços, peças, preços) | ✓ | ✓ | ✓ | — | — | — |
| `parts:view_cost` (custo e margem) | ✓ | ✓ | ✓ | — | — | ✓ |
| `inventory:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `inventory:adjust` (entrada, ajuste, devolução) | ✓ | ✓ | ✓ | — | — | — |
| `payments:record` | ✓ | ✓ | ✓ | ✓ ⁵ | — | ✓ |
| `payments:cancel` | ✓ | ✓ | — | — | — | ✓ |
| `finance:read` / `finance:write` (MVP 2) | ✓ | ✓ | leitura | — | — | ✓ |
| `reports:read` | ✓ | ✓ | ✓ | — | — | ✓ |
| `team:manage` | ✓ | ✓ | — | — | — | — |
| `organization:manage` (dados, logo, templates, checklist) | ✓ | ✓ | — | — | — | — |
| `audit:read` | ✓ | ✓ | — | — | — | — |
| `billing:manage` | ✓ | — | — | — | — | — |

1. O mecânico vê nome e veículo; telefone, CPF e endereço vêm mascarados.
2. O mecânico atualiza a quilometragem no check-in, que é parte da OS.
3. O mecânico vê a própria agenda.
4. O mecânico pode: iniciar diagnóstico, iniciar execução, marcar aguardando peça
   e finalizar. Não pode entregar nem cancelar. Entregar tem permissão própria
   (`work_orders:deliver`) em vez de uma exceção por papel, porque os guards
   verificam permissão e nunca papel.
5. O atendente costuma ser o caixa da oficina pequena: **registra** o pagamento na
   entrega, mas não acessa o módulo financeiro.

O **limite de desconto por papel** é configuração da oficina
(`organizations.settings.discountLimitBps`, padrão 1000 bps = 10%, e vale para quem
tem `work_orders:discount` sem `work_orders:discount_unlimited`; na prática, o
atendente). Acima dele, a API responde 403 com código `DISCOUNT_ABOVE_LIMIT`, e a UI diz
"peça a um gerente". O pedido de aprovação de desconto no próprio sistema é MVP 2.

Papéis customizados por oficina (plano Business, V3) serão um conjunto de
permissões salvo no banco; os guards não mudam, porque já verificam permissões e
não papéis.

---

## 8. Fluxos principais

### 8.1 O fluxo que precisa ser excepcional: orçamento → link → cliente → aprovação → OS

```mermaid
sequenceDiagram
    autonumber
    actor A as Atendente
    participant W as Painel web
    participant API as API
    participant DB as PostgreSQL
    actor C as Cliente no celular
    participant P as Página pública

    A->>W: Enviar orçamento da OS 182
    W->>API: POST /work-orders/{id}/quotes
    API->>DB: congela itens DRAFT em quote_items, itens viram PENDING, OS vira AWAITING_APPROVAL, gera token
    API-->>W: orçamento + link + mensagem pronta
    A->>C: botão Enviar pelo WhatsApp abre wa.me com a mensagem e o link
    C->>P: abre o link
    P->>API: GET /public/quotes/{token}
    API->>DB: resolve o token, registra visualização, evento na timeline
    API-->>P: orçamento sem dados sensíveis + fotos com URL temporária
    C->>P: desmarca um item recomendado e toca APROVAR
    P->>C: confirmação explícita com itens, total, nome e aceite
    C->>P: confirma
    P->>API: POST /public/quotes/{token}/approve com Idempotency-Key e contentHash
    API->>DB: transação única, detalhada abaixo
    API-->>P: aprovado
    W->>API: polling de notificações a cada 20 s
    API-->>W: Orçamento 45 aprovado, R$ 1.240,00
```

**O que acontece na transação da aprovação:**

1. `SELECT … FOR UPDATE` no orçamento.
2. Valida: status `SENT`, dentro da validade, `contentHash` igual ao do servidor (o
   cliente aprovou **esta** versão) e os itens obrigatórios presentes.
3. Grava `quote_approvals` (decisão, itens, total, nome digitado, IP, user agent, hash).
4. Itens do orçamento aprovados → `APPROVED`; desmarcados → `REJECTED`.
5. OS → `APPROVED`, com `approved_total_cents` recalculado pelo `pricing.ts`.
6. Reserva o estoque das peças aprovadas (§10).
7. Timeline, auditoria (`actor_type = CUSTOMER`) e notificação para atendente,
   gerente e dono.

Se o orçamento tiver mudado nesse meio-tempo, a resposta é **409** e a página
mostra a versão nova. Um segundo toque em "Aprovar" devolve a mesma resposta
(idempotência), sem aprovar duas vezes.

**Aprovação sem link.** Muito cliente responde "pode fazer" no WhatsApp ou por
telefone. O atendente registra a aprovação manual (canal, itens, observação); a
auditoria grava **quem** registrou. Há também a **aprovação presencial em um
toque** (gera o orçamento e registra a aprovação juntos) para o serviço rápido de
balcão.

**Valor jurídico, sem exagero.** A aprovação pelo link é uma **assinatura eletrônica
simples** (Lei 14.063/2020): data e hora, IP, aparelho, nome digitado, aceite
explícito e hash do conteúdo aprovado. Serve como prova de que o cliente autorizou
aquele serviço por aquele valor, que é o que resolve a discussão na hora da
entrega. Não equivale a certificado ICP-Brasil, e a interface não promete isso.

### 8.2 Página pública do orçamento

- Mobile-first, **chunk JavaScript separado** do painel (meta: menos de 100 KB de JS
  comprimido), rápida em 3G e em celular de entrada.
- Cabeçalho com logo, nome e telefone da oficina. Título **"Orçamento para seu
  veículo"**, placa no estilo Mercosul, modelo e ano.
- Itens agrupados em **Necessários** e **Recomendados** (os recomendados podem ser
  desmarcados; o total se atualiza na hora).
- Fotos junto do item: **"Identificamos este problema no seu veículo."**
- Barra inferior fixa: total, **[APROVAR ORÇAMENTO]**, **[RECUSAR]**, **[FAZER PERGUNTA]**.
- A confirmação é um *bottom sheet*: resumo ("Você está aprovando 3 itens, total de
  R$ 1.240,00"), nome, caixa de aceite ("Autorizo a execução dos serviços
  descritos") e o botão final.
- Estados: aprovado, recusado, expirado ("peça um novo orçamento à oficina", com
  botão de WhatsApp), substituído (vai para a versão atual) e revogado.
- Não mostra CPF, endereço nem custo das peças. `noindex`, sem cookies de
  terceiros e sem analytics de terceiros.
- "Fazer pergunta" grava a mensagem, notifica a oficina e oferece falar pelo
  WhatsApp. O chat dentro da página é MVP 2.

### 8.3 Estados da OS

```mermaid
stateDiagram-v2
    [*] --> OPEN
    OPEN --> DIAGNOSING
    DIAGNOSING --> AWAITING_QUOTE: diagnóstico concluído
    OPEN --> AWAITING_APPROVAL: orçamento enviado
    DIAGNOSING --> AWAITING_APPROVAL: orçamento enviado
    AWAITING_QUOTE --> AWAITING_APPROVAL: orçamento enviado
    AWAITING_APPROVAL --> APPROVED: aprovado total ou parcial
    AWAITING_APPROVAL --> AWAITING_QUOTE: recusado, revisar
    APPROVED --> IN_PROGRESS
    APPROVED --> WAITING_PARTS
    IN_PROGRESS --> WAITING_PARTS
    WAITING_PARTS --> IN_PROGRESS: peça chegou
    IN_PROGRESS --> COMPLETED: baixa de estoque
    COMPLETED --> IN_PROGRESS: reabrir, só gerente
    COMPLETED --> DELIVERED
    DELIVERED --> [*]
    CANCELED --> [*]
```

| Código | Rótulo na UI |
|---|---|
| `OPEN` | Aberta |
| `DIAGNOSING` | Em diagnóstico |
| `AWAITING_QUOTE` | Aguardando orçamento |
| `AWAITING_APPROVAL` | Aguardando aprovação |
| `APPROVED` | Aprovada |
| `IN_PROGRESS` | Em execução |
| `WAITING_PARTS` | Aguardando peça |
| `COMPLETED` | Finalizada |
| `DELIVERED` | Entregue |
| `CANCELED` | Cancelada |

- `CANCELED` é alcançável de qualquer estado antes de `DELIVERED` (fora do diagrama
  para não poluir), exige motivo e libera as reservas de estoque.
- As transições automáticas (enviar orçamento, aprovar, recusar) são feitas pelo
  sistema; as outras são ações com permissão (§7). A tabela de transições mora em
  `packages/shared/state-machines` e é testada.
- **O orçamento complementar não muda o status da OS.** O carro continua
  `IN_PROGRESS` nos itens já aprovados, e a OS mostra o selo "complementar aguardando
  aprovação".
- **Pagamento é independente do status**: `payment_status` (a pagar, parcial, pago).
  Entregar com saldo em aberto é permitido (o "fiado" existe), mas pede
  confirmação e aparece em "Atenção necessária".

### 8.4 "Nova OS" com o mínimo de cliques

Um assistente numa tela só, com etapas que se abrem na sequência, sem trocar de página:

1. **Cliente:** um campo que busca por placa, nome ou telefone. Digitou uma placa
   que existe, cliente e veículo já vêm preenchidos (pula a etapa 2). Não achou, cria
   ali mesmo com o mínimo: nome e WhatsApp.
2. **Veículo:** os carros do cliente em cartões, ou "novo" com placa, marca, modelo e ano.
3. **Problema:** relato do cliente (texto livre, com ditado por voz do próprio
   teclado do celular) e quilometragem.
4. **Serviços e peças:** busca no catálogo com preço automático; item avulso em uma linha.
5. **Revisão:** totais, desconto, itens recomendados, fotos.
6. **Enviar:** WhatsApp, copiar link ou imprimir. Ou **salvar como aberta** e
   orçar depois do diagnóstico.

Atalhos: `N` abre a Nova OS em qualquer tela, `⌘K`/`Ctrl+K` abre a busca global.

---

## 9. Cálculo do orçamento (`packages/shared/pricing.ts`)

```text
bruto_da_linha    = arredonda( quantidade_em_milésimos × preço_unitário_centavos / 1000 )
total_da_linha    = bruto_da_linha − desconto_da_linha         (nunca negativo)
subtotal          = Σ total_da_linha                           (peças e serviços separados)
desconto_geral    = PERCENT ? arredonda(subtotal × bps / 10000) : valor   (limitado ao subtotal)
total             = subtotal − desconto_geral + acréscimo
```

- Arredondamento **meio para cima** (o comercial), na linha, antes de somar. O total
  impresso sempre bate com a soma das linhas impressas.
- **Aprovação parcial:** desconto percentual se aplica ao que foi aprovado;
  desconto em **valor** é **proporcional** à fração aprovada do subtotal, e a página
  pública mostra o total recalculado antes da confirmação. Ninguém é surpreendido.
- Serviço com `pricing_mode = HOURLY`: preço = hora técnica da oficina × tempo
  padrão (editável na linha).
- Preço sugerido de peça = custo × (1 + margem). A margem vem da peça, senão da
  oficina. O valor é sempre editável.
- A API **recalcula tudo** a cada gravação e ignora totais enviados pelo front.
- A suíte de testes cobre: quantidade fracionada, desconto maior que o subtotal,
  aprovação parcial com os dois tipos de desconto, arredondamento de centavo e item
  de valor zero (cortesia).

---

## 10. Estoque: reserva e baixa

| Momento | Efeito |
|---|---|
| Peça entra na OS (rascunho ou pendente) | Nenhum. A tela mostra o disponível (`em estoque − reservado`) e avisa **"Peça não disponível"** |
| Item aprovado, origem `STOCK` | **Reserva** `min(quantidade, disponível)` → `RESERVED` ou `PARTIAL`. Faltou peça? A OS ganha o alerta, o botão **[Pesquisar fornecedores]** (MVP 2) e sugere `WAITING_PARTS` |
| Origem `CUSTOMER_PROVIDED` (peça do cliente) ou `TO_ORDER` | Não mexe no estoque. `TO_ORDER` vira sugestão de compra no MVP 2 |
| OS finalizada (`COMPLETED`) | **Baixa**: movimento `WORK_ORDER_OUT` da quantidade inteira, consome a reserva e atualiza o saldo |
| OS cancelada / item removido antes da baixa | Libera a reserva (`RELEASED`) |
| Item removido depois da baixa | Movimento de devolução (`CUSTOMER_RETURN`) |
| Entrada manual ou compra | `MANUAL_IN`/`PURCHASE_IN` com custo; recalcula o custo médio móvel |

**Estoque insuficiente na baixa não trava a finalização.** Oficina pequena raramente
tem o estoque do sistema 100% certo, e travar a entrega do carro por isso faria o
dono abandonar o sistema. Por padrão (configurável), a baixa acontece, o saldo fica
negativo, a auditoria registra, e "Atenção necessária" mostra "3 peças com estoque
negativo: ajuste necessário". A regra de ouro do briefing (resolver o problema real
antes do bonito) decide aqui.

Todas as alterações de saldo usam `SELECT … FOR UPDATE` nas peças em ordem de ID,
dentro da transação da operação.

---

## 11. Fotos e arquivos

1. O front **comprime no aparelho** (lado maior de 1600 px, JPEG/WebP ~80%) e gera
   a miniatura. Uma foto de celular de 4 a 6 MB vira ~300 KB.
2. `POST /uploads` → a API valida tipo, tamanho e cota do plano, cria o
   `attachment` como `PENDING_UPLOAD` e devolve uma URL pré-assinada de PUT (5 min).
3. O navegador envia **direto para o storage**, com retry; a fila de envio sobrevive
   à perda de sinal enquanto a aba estiver aberta.
4. `POST /uploads/{id}/complete` → a API confere o objeto (tamanho e tipo) e marca
   `READY`.
5. Leitura: bucket **privado**, URL pré-assinada de GET com validade curta. A página
   pública só recebe URL das fotos com `visible_to_customer = true` daquele orçamento.

Em dev, o `StorageProvider` grava em disco local, sem MinIO.

### 11.1 Vídeo na OS (E45, 25/10/2026, D93)

O mecânico grava o defeito, o vídeo vai junto no orçamento, e o cliente vê o
que a oficina viu. Só nos planos Supercharger e Nitro (`work_order_video`).

1. `POST /uploads/videos` (barrada pelo plano) cria o anexo `VIDEO` como
   `PENDING_UPLOAD`, com a chave em `videos/<oficina>/<os>/<id>.original`.
2. O navegador envia o arquivo **como o aparelho gravou** (HEVC `.mov` do iPhone,
   `mp4`/`3gpp` do Android, `webm` do computador), por XHR, com barra de
   progresso. A rota do objeto grava **em fluxo** direto no disco, contando os
   bytes (teto `VIDEO_UPLOAD_MAX_BYTES`, 500 MB): o original nunca passa inteiro
   pela memória. Só chaves de `videos/` aceitam fluxo.
3. `complete` confere e marca `PROCESSING`. Uma fila **dentro do processo da
   API**, um vídeo por vez, chama o `VideoTranscoder` (`ffmpeg`, prioridade
   baixa, 2 threads): corta em **60 s**, lado maior em **1280**, 30 quadros,
   H.264 High + AAC, `+faststart`, e uma capa JPEG. Um minuto fica em ~8 MB. O
   original sai do disco. Falhou: `FAILED`. A API reiniciou no meio: `retomar()`
   devolve à fila o que ficou em `PROCESSING`.
4. Leitura com **Range** (206): o Safari do iPhone não toca vídeo sem isso. Com
   `download=1`, a mesma URL responde como anexo (o botão "Baixar").
5. O orçamento leva o vídeo `READY` **ou** `PROCESSING` (ele aparece para o
   cliente quando fica pronto); a página pública mostra os vídeos antes dos
   itens, com `playsInline` e a capa.
6. **Prazo:** quando o cliente aprova, aprova em parte ou recusa (pelo link ou
   registrado pela oficina), os vídeos daquele orçamento ganham
   `expires_at = resposta + 7 dias`, na mesma transação da decisão; um vídeo que
   já tinha prazo não ganha mais tempo. A volta de hora em hora das automações
   apaga o arquivo e a capa e marca `EXPIRED`: a linha fica, e a página do
   cliente diz até quando o vídeo ficou. Vídeo sem resposta nenhuma sai em
   30 dias; envio que nunca terminou, em 1 dia. Apagar pelo painel libera o
   disco na hora.
7. A pasta `videos/` fica fora do backup diário.

Por que converter no servidor e não no aparelho: o WebCodecs ainda não grava
áudio em todo Safari, e um vídeo que toca no iPhone do mecânico e não toca no
Android do cliente é exatamente o defeito que a etapa existe para evitar. A
conversão no servidor custa CPU, por isso é um vídeo por vez e 60 s no máximo.
Quando o disco ou a CPU da VPS apertarem, o storage vira R2/S3 (é trocar o
driver: o conversor já baixa o original quando ele não está em disco local).

---

## 12. Integrações: interfaces e mocks

Tudo que depende de terceiros fica atrás de uma interface em
`apps/api/src/integrations`. O domínio conhece a interface, nunca o fornecedor.
Quando não houver integração real, existe um **mock declarado como mock**: o nome
tem `Mock`, os dados trazem `isMock: true` e a interface mostra um selo
"DADOS DE DEMONSTRAÇÃO".

```ts
// pesquisa de peças (MVP 2)
interface PartSearchProvider {
  readonly id: string;                    // 'internal-inventory' | 'supplier-rfq' | 'mercado-livre' | 'mock'
  readonly isMock: boolean;
  readonly capabilities: { price: boolean; shipping: boolean; stock: boolean; fitment: boolean };
  searchParts(query: PartQuery, vehicle?: VehicleRef, signal?: AbortSignal): Promise<PartOffer[]>;
}

// pagamentos (V3; no MVP 1 existe só o ManualPaymentProvider, que registra o que já foi pago)
interface PaymentProvider {
  createCharge(input: { amountCents: number; method: 'PIX' | 'CARD' | 'BOLETO'; customer: PayerRef;
                        reference: string; idempotencyKey: string }): Promise<Charge>;
  getCharge(providerId: string): Promise<Charge>;
  refund(providerId: string, amountCents?: number): Promise<Refund>;
  parseWebhook(headers: Headers, rawBody: string): Promise<PaymentEvent>;   // valida a assinatura
}

// mensagens (E22). Dois drivers para a MESMA mensagem: `link` (o wa.me de
// sempre — devolve a URL e uma pessoa aperta enviar) e `cloud-api` (a API
// oficial da Meta, com a credencial da própria oficina — D49). Nenhuma
// biblioteca não oficial entra aqui, em nenhuma hipótese: número bloqueado é a
// oficina sem o canal com que ela trabalha.
interface WhatsAppProvider {
  readonly driver: string;                                  // 'link' | 'cloud-api'
  enviar(mensagem: { para: string; texto: string;
                     modelo?: { nome: string; idioma: string; variaveis: string[] } | null }):
    Promise<{ providerMessageId: string | null; status: MessageStatus;   // LINK_OPENED | SENT | FAILED
              whatsappUrl: string | null; raw: Record<string, unknown> }>;
}
// e, fora da interface, as duas funções que tratam o aviso da Meta (D52):
// assinaturaConfere(corpoCru, cabecalho, appSecret) e lerAviso(corpoCru)

// nota fiscal de serviço (V3, E18). Hoje existe um driver só: `simulador`, que
// NÃO emite nada e devolve environment 'SIMULATOR' — a tela carimba "simulação"
// em tudo que vem dele. Um emissor real (agregador de NFS-e) implementa a mesma
// interface; a conta, o token e o certificado A1 ficam do lado dele (D37, D38).
interface NfseProvider {
  readonly driver: string;
  readonly environment: 'SIMULATOR' | 'HOMOLOGATION' | 'PRODUCTION';
  emitir(pedido: PedidoDeNfse): Promise<RespostaDoEmissor>;   // AUTHORIZED | QUEUED | REJECTED
  cancelar(input: { providerRef: string | null; invoiceId: string; reason: string }): Promise<RespostaDeCancelamento>;
}

// cobrança online (V3, E19). Dois drivers: `simulador` (padrão; não cobra
// ninguém) e `asaas` (Pix, boleto e cartão). Quem confirma o dinheiro é o
// aviso do gateway, nunca a tela (D40, D42).
interface PaymentGateway {
  readonly driver: string;
  readonly environment: 'SIMULATOR' | 'SANDBOX' | 'PRODUCTION';
  criar(pedido: PedidoDeCobranca): Promise<RespostaDaCobranca>;
  cancelar(providerChargeId: string): Promise<{ raw: Record<string, unknown> }>;
  estornar(providerChargeId: string, amountCents: number): Promise<{ raw: Record<string, unknown> }>;
  lerAviso(headers, rawBody: string): AvisoDeCobranca | null;   // lança se o token não confere
}

interface StorageProvider  { presignPut(...): Promise<PresignedUrl>; presignGet(...): Promise<string>; head(key: string): Promise<ObjectInfo> }
interface EmailProvider    { send(msg: EmailMessage): Promise<void> }   // console | memory | smtp (E21)
interface VehicleDataProvider { lookupByPlate(plate: string): Promise<VehicleInfo | null> }   // V3, só fonte licenciada
// CEP (E17): não tem interface no back — a consulta é do navegador (apps/web/src/lib/cep.ts),
// com BrasilAPI e ViaCEP de reserva. Dado público, sem chave, e o formulário não trava se cair
interface FiscalProvider   { issueServiceInvoice(...): Promise<FiscalDocument>; issueProductInvoice(...): Promise<FiscalDocument> }   // V3
```

A pesquisa de peças consulta os providers **em paralelo**, com timeout por provider;
um provider lento ou fora do ar não derruba a busca, só aparece como "indisponível
agora". Os resultados são gravados com `fetched_at` (preço é sempre "consultado às 14:32").

**Pontos de extensão para IA (V3), sem a V1 depender deles.** Os eventos de domínio
(`quote.approved`, `work_order.completed`…) e os dados que já guardamos
(`odometer_readings`, `services.interval_km`, histórico de preços) são a matéria-prima.
A IA entra como **provider opcional** atrás de interfaces (`DiagnosisAssistant`,
`MessageComposer`, `DemandForecaster`) e sempre como **sugestão** que uma pessoa
aceita. Com a IA desligada, a tela simplesmente não mostra a sugestão.

---

## 13. Front-end e design

### 13.1 Rotas

| Área | Rotas |
|---|---|
| Autenticação | `/entrar`, `/criar-conta`, `/esqueci-senha`, `/redefinir-senha/:token`, `/convite/:token` |
| Painel | `/` (Início: dashboard + atalhos), `/minhas-os` (a tela do mecânico no celular), `/agenda`, `/ordens`, `/ordens/nova`, `/ordens/:numero`, `/ordens/:numero/imprimir`, `/orcamentos`, `/conversas`, `/clientes`, `/clientes/:id`, `/veiculos`, `/veiculos/:id`, `/pos-venda`, `/funil`, `/servicos`, `/pecas`, `/pecas/recomendacoes`, `/pecas/:id`, `/financeiro/receber`, `/financeiro/caixa`, `/notas`, `/configuracoes/*` (conferido com `apps/web/src/app/router.tsx` em 25/09/2026) |
| Público | `/orcamento/:token` (MVP 1), `/cotacao/:token` para fornecedor (MVP 2), `/acompanhar/:token` (E17) |

**O menu é curto de propósito** (D53). Ele tem quatro blocos — o dia de
trabalho, as pessoas, o catálogo e o dinheiro — e nada que a oficina use uma
vez por mês. Relatório é um **botão no topo** que abre por cima, de qualquer
tela: ninguém "vai aos relatórios", a pessoa está no meio de outra coisa e quer
conferir um número.

A OS usa o **número** na URL (`/ordens/182`), que é o que a equipe fala e digita.

### 13.2 Identidade visual

- **Base neutra grafite** (cinzas levemente quentes) com um **acento laranja de
  sinalização** (faixa de `#F26B1D`, a validar em contraste), usado com
  parcimônia: botão principal, foco, o **+ Nova OS**. Status usam cores semânticas
  próprias (âmbar aguardando, azul em execução, verde finalizada), nunca o acento.
- Tipografia: Inter (ou Geist) com **números tabulares** em valores e tabelas; mono
  para placa e códigos de peça.
- **PlateBadge**: a placa desenhada como placa Mercosul (faixa azul, fonte de placa).
  O olho acha o carro na lista antes de ler.
- Densidade de ERP moderno (Linear, Stripe): tabela compacta, grid de 8 px, sidebar
  recolhível, breadcrumbs, drawer para editar sem perder a lista, toasts, skeletons,
  estados vazios que ensinam o próximo passo e confirmação antes de toda ação destrutiva.
- **Modo escuro** por CSS variables (custo baixo com os tokens) e respeitando o
  sistema. A página pública do orçamento é sempre clara: é um documento.
- **Celular** (E24): o sistema **instala** como aplicativo (manifesto + service
  worker + ícones; `npm run pwa:check -w @oficinaos/web` prova que instala). A
  sidebar vira gaveta, uma **barra de atalhos embaixo** troca o menu (alvos de
  56 px, respeitando a `safe-area` do iPhone), e o mecânico entra direto em
  **"Minhas OS"**: os carros dele, o cronômetro correndo no topo e um botão só
  — a próxima ação do serviço. Tela larga demais (financeiro, nota fiscal,
  importação, fiscal, WhatsApp) **avisa** que fica melhor no computador e deixa
  abrir mesmo assim, pela rota (`handle.desktop`).
- **Acessibilidade**: foco visível, navegação por teclado (Radix), contraste AA e
  alvos de toque de 44 px.

### 13.3 Dados

- TanStack Query com chaves por recurso; **paginação e filtros no servidor**; nada
  de baixar a lista inteira.
- *Optimistic update* nos itens da OS (adicionar ou remover peça fica instantâneo).
- Rotas carregadas sob demanda (`lazy`); a página pública é um chunk isolado.
- O cliente HTTP renova o token automaticamente (single-flight) e trata o 409 de
  versão com "Esta OS foi alterada por outra pessoa. Recarregar?".

---

## 14. Segurança: checklist

| Item | Como |
|---|---|
| Senha | argon2id |
| Tokens | JWT de 15 min + refresh rotativo com detecção de reuso (§6) |
| Validação | Zod em toda entrada (params, query, body); tamanho máximo de body |
| SQL injection | Só queries parametrizadas (Drizzle); SQL cru apenas com template `sql` parametrizado |
| XSS | React escapa por padrão; nada de `dangerouslySetInnerHTML` com dado do usuário; CSP restritiva |
| Headers | `@fastify/helmet`: HSTS, CSP, `X-Content-Type-Options`, `Referrer-Policy` (o token do orçamento não vaza por Referer) |
| CORS | Lista explícita de origens por ambiente; credenciais só para a origem do painel |
| Rate limit | Login, recuperação e convite (estritos); rotas públicas por IP; rotas autenticadas por usuário |
| Tenant | 4 camadas (§5) + testes |
| RBAC | Guard por rota + testes por papel |
| Link público | 256 bits de entropia, expira, pode ser revogado, rate limit, sem dados sensíveis |
| Uploads | Tipo e tamanho validados no presign e conferidos no complete; bucket privado |
| Auditoria | `activity_logs` append-only (sem UPDATE/DELETE para a role da aplicação) |
| Logs | pino estruturado, **sem** senha, token, CPF completo ou corpo de requisição sensível (redação automática) |
| Segredos | Só em variáveis de ambiente da API; `.env` fora do git; `.env.example` sem valores reais |
| Dependências | `npm audit` no CI; lockfile versionado |
| LGPD | Oficina = controladora, OficinaOS = operadora (termo de uso e acordo de tratamento de dados); exportação dos dados do cliente; anonimização sob pedido (preserva OS e valores, remove os dados pessoais); opt-in para mensagens de pós-venda; IP guardado só na aprovação, com finalidade de prova |

---

## 15. Performance

- Toda listagem paginada no servidor (máximo de 100 por página); filtros e ordenação no SQL.
- Índices começando por `organization_id`, desenhados para as consultas reais (DATABASE §7).
- Detalhe da OS em **uma** chamada que traz o agregado (OS + itens + resumo),
  sem N+1; timeline e fotos em chamadas separadas, carregadas sob demanda.
- Dashboard: agregações no SQL com cache de 60 s por oficina (em memória no MVP 1).
- Busca global: no máximo 5 resultados por tipo, com `LIMIT` em cada consulta.
- Front: code splitting por rota, imagens comprimidas no upload, miniaturas nas listas.
- Metas iniciais: p95 da API abaixo de 200 ms nas rotas de leitura; página pública
  interativa em menos de 2 s em 4G.

---

## 16. Observabilidade e operação

- Logs pino em JSON com `requestId`, `orgId` e `userId` em toda linha.
- Sentry (erros de front e back) a partir do primeiro deploy.
- `/health` (processo) e `/ready` (banco) para o orquestrador.
- Backups do Postgres com recuperação para um ponto no tempo, e **restauração
  testada** antes de ter cliente pagante.
- Migrations rodam no deploy como `oficinaos_owner`; a API roda como `oficinaos_app`.
- Ambientes: `development`, `test` (CI), `staging` (dados demo) e `production`.

---

## 17. Ambiente de desenvolvimento

**Decisão (10/09/2026): PostgreSQL 17 nativo** no lugar do Docker. API e web
rodam no host com hot reload. O único serviço externo exigido em dev é o Postgres:

| Necessidade | Em desenvolvimento | Em produção |
|---|---|---|
| Banco | PostgreSQL 17 instalado no Windows (serviço `postgresql-x64-17`) | Postgres gerenciado |
| Arquivos | `STORAGE_DRIVER=local` (grava em `storage/`) | S3/R2 |
| E-mail | `EMAIL_DRIVER=console` (o e-mail aparece no terminal da API) | SES/Resend |

`npm run db:setup` cria as roles `oficinaos_owner` e `oficinaos_app`, os bancos
`oficinaos_dev` e `oficinaos_test` (UTF-8, ordenação ICU pt-BR), as extensões e os
privilégios padrão. É idempotente, e com `--prod` prepara só o banco de
produção (sem o de teste).

**Em produção** (docs/DEPLOY.md) é Docker: `Dockerfile` com uma imagem para a
API e outra para o Caddy — que serve o painel, as quatro páginas públicas e a
landing, e faz proxy de `/api` na MESMA origem, para não existir CORS nem
cookie de terceiro. As migrations e a preparação do banco rodam **à mão**
(`docker compose run --rm migrate`): migration é decisão de quem publica, não
efeito colateral de reiniciar um container.

Os comandos estão no README.

---

## 18. Estratégia de testes

| Camada | Ferramenta | O que cobre |
|---|---|---|
| Regras puras (`packages/shared`) | Vitest | Cálculo de orçamento, transições de status, custo médio, CPF/CNPJ, placa antiga ↔ Mercosul, telefone |
| API (integração) | Vitest + `fastify.inject` + Postgres de teste | Autenticação (login, refresh, reuso de token, reset), **isolamento entre oficinas**, permissões por papel, criação de OS, aprovação (total, parcial, dupla, versão velha, expirada), reserva e baixa de estoque, pagamento, auditoria |
| Guarda do schema | Vitest | Toda tabela com `organization_id` tem RLS; a role da aplicação não tem BYPASSRLS |
| Ponta a ponta | Playwright | Os 11 passos do fluxo prioritário, incluindo a aprovação num viewport de celular |

Cada etapa só termina com `typecheck`, `lint`, testes e `build` passando, e com o
fluxo verificado rodando no navegador.

---

## 19. Riscos técnicos

| # | Risco | Impacto | Mitigação |
|---|---|---|---|
| R1 | **Vazamento de dados entre oficinas** | Fatal para o negócio | 4 camadas (§5), testes de isolamento por recurso, teste de guarda do RLS no CI, role sem BYPASSRLS |
| R2 | **Fonte de preço de peças.** APIs oficiais de marketplace têm acesso restrito, termos que podem proibir comparação e limites de uso; scraping está fora de questão | Alto: é o módulo 14/15 | A fonte principal passa a ser o que a oficina já usa: **cotação por link com os fornecedores dela** (RFQ) e listas de preço importadas. Marketplace entra só onde a API oficial e os termos permitirem. Mock sempre rotulado |
| R3 | **Aplicação da peça errada** (peça não serve no carro) | Prejuízo e retrabalho | O resultado mostra aplicação como "referência"; a confirmação é humana; catálogo de aplicação licenciado no futuro (ROADMAP) |
| R4 | **Nota fiscal obrigatória** (NFS-e do serviço, NF-e/NFC-e da peça), e a transição da reforma tributária (CBS/IBS) mudando layouts | Bloqueio comercial: muita oficina não troca de sistema sem emitir nota | Nunca construir emissor próprio. `FiscalProvider` sobre um emissor terceirizado; recomendo antecipar para logo depois do MVP 2 |
| R5 | **Disputa sobre o orçamento aprovado** | Perda de confiança e dinheiro | Snapshot imutável + hash + IP/aparelho/hora + nome + auditoria (§8.1) |
| R6 | **Concorrência**: estoque, numeração, aprovação dupla, duas pessoas editando a OS | Dados errados | Locks de linha, `UNIQUE`, idempotência, versão otimista (DATABASE §7) |
| R7 | **Conexão ruim na oficina**, celular de entrada | Mecânico desiste de fotografar | Compressão no aparelho, upload com retry, chunk leve na página pública; modo offline de leitura (PWA) no V3 |
| R8 | **Custo de armazenamento** de fotos e vídeos | Margem do plano | Compressão, cota por plano, política de ciclo de vida para anexos antigos |
| R9 | **LGPD** | Multa e reputação | §14; política de privacidade e acordo de tratamento de dados antes do primeiro cliente pagante |
| R10 | **WhatsApp**: link wa.me depende de alguém tocar "enviar"; a API oficial cobra por mensagem de template e exige aprovação dos templates; bibliotecas não oficiais violam os termos e levam a banimento do número | Automação limitada no V1; custo recorrente no V3 | V1 honesto (link + registro); V3 com a API oficial ou um provedor autorizado; **nenhuma biblioteca não oficial** |
| R11 | **Fuso horário** | Agenda errada fora de Brasília | `timestamptz` + fuso IANA da oficina; nunca offset fixo (a regra de horário de verão pode voltar a mudar) |
| R12 | **Escopo** (50 seções de briefing) | Nada fica pronto | Fases rígidas, critério de pronto por etapa, "fora de escopo" explícito (ROADMAP) |
| R13 | **Adoção**: dados presos em planilha e outro sistema, equipe pouco digital | Oficina não ativa | Importação por CSV (MVP 2), onboarding curto, busca por placa, telas com poucos campos obrigatórios |
| R14 | **Crescimento de tabelas de histórico** | Lentidão com o tempo | Índices por oficina, paginação, particionamento mensal quando necessário |
| R15 | **Pool de conexões + contexto de tenant** | Vazamento de contexto entre requisições | `set_config(…, true)` (local à transação), nunca `SET` de sessão; compatível com PgBouncer em modo transaction |
| R16 | **Ambiente desta máquina**: sem Docker; WSL na versão 1 | Atrasa a etapa 1 | O hypervisor está ativo, então WSL2 + Docker Desktop funcionam. Alternativa: Postgres nativo (§17) |
