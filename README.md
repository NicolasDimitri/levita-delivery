# Sistema de Entregas — Setup completo

Guia passo a passo pra colocar o app no ar: Supabase, iFood e Vercel.

---

## 1. Supabase

### 1.1 Criar o projeto
1. Acesse [supabase.com](https://supabase.com) → **New project**
2. Anote a senha do banco (Database password) — você não vai precisar dela pro app, mas guarde por segurança
3. Espere o projeto provisionar (1-2 min)

### 1.2 Rodar o schema
1. No painel do projeto, vá em **SQL Editor** → **New query**
2. Abra o arquivo `supabase/schema.sql` deste projeto, copie todo o conteúdo e cole no editor
3. Clique em **Run** para criar a estrutura inicial. O schema sozinho não inclui as regras atuais. Antes de liberar cadastro ou acesso, siga a ordem de migrações da seção 1.5.

### 1.3 Pegar as chaves de API
Vá em **Project Settings → API**. Você vai precisar de 3 valores:

| Onde aparece no Supabase | Nome na env var | Vai pra onde |
|---|---|---|
| Project URL | `VITE_SUPABASE_URL` | frontend + funções serverless |
| `anon` `public` key | `VITE_SUPABASE_ANON_KEY` | frontend (é segura, protegida pelo RLS) |
| `service_role` `secret` key | `SUPABASE_SERVICE_ROLE_KEY` | **só** funções serverless (`/api`) — nunca no frontend |

⚠️ A `service_role` key ignora todas as regras de RLS. Nunca coloque ela em uma variável que comece com `VITE_` (isso a exporia no navegador).

### 1.4 Criar o usuário administrador
Você é o único admin, e ele não pode ser criado pela tela do app — só manualmente:

1. No Supabase, vá em **Authentication → Users → Add user → Create new user**
2. Preencha e-mail e senha, confirme
3. Copie o **UUID** do usuário criado (aparece na lista de usuários)
4. Vá no **SQL Editor** e rode (troque o UUID e o nome):

```sql
insert into public.profiles (id, role, name)
values ('COLE_O_UUID_AQUI', 'admin', 'Seu Nome');
```

Pronto — esse e-mail/senha já loga como admin no app.

### 1.5 Entregadores
O cadastro em `/cadastro` cria o perfil pelo gatilho do Auth, mas não libera entregas. Após a confirmação do e-mail, quando exigida, o entregador vê **Aguardando aprovação do cadastro** e pode sair. Em **Entregadores**, confira a identidade e clique em **Aprovar cadastro**. A tela do entregador consulta novamente o perfil após a aprovação, ao recuperar a conexão e a cada 15 segundos enquanto aguarda. Falha temporária não equivale a logout. Uma conta sem perfil precisa de correção pelo administrador; não recrie o perfil pelo navegador.

**Atualização de desenvolvimento e produção:** use o mesmo procedimento em projetos separados. Faça backup e confira primeiro numa base descartável; não rode `reset.sql`, seed ou schemas completos sobre bancos existentes. Pause cadastros e operações de pagamento na transição: clientes antigos não leem as novas projeções e as APIs antigas ainda não validam aprovação. Aplique apenas os pré-requisitos ausentes, em seguida as duas migrações incrementais abaixo e publique frontend e APIs compatíveis juntos antes de reabrir o acesso.

1. Em `supabase/`, confira as tabelas e colunas de pedidos, `pix_key`, `subtotal`, benefícios, coordenadas de rota, `route_label`, `manual_navigation_address`, `migration_delivery_confirmation_progress.sql`, `migration_driver_route_earnings.sql` e `migration_driver_balance_adjustments.sql` (esta última **somente se a tabela ainda não existir**). Para uma base nova, aplique também `migration_driver_self_assignment.sql`, `migration_admin_unassign_driver.sql`, `migration_delivery_support.sql`, `migration_driver_order_notifications.sql`, `migration_available_order_directions.sql`, `migration_available_order_metadata.sql`, `migration_order_driver_acceptance_history.sql` e `migration_order_driver_assignment_history.sql`, nessa ordem.
2. Aplique `migration_order_fulfillment.sql` da parte B **antes** da parte A. Ela cria `orders.fulfillment_type` e o gatilho `orders_guard_driver_assignment`. Somente `delivery` entra em aceite, apoio, atribuição, despacho e rotas. Se o apoio fixo ficar inválido, o pedido entra sem entregador.
3. Aplique `migration_driver_access.sql`. Apenas a criação da coluna `profiles.driver_approved` mantém os perfis antigos aprovados. O padrão passa a ser `false`; reaplicar não aprova ninguém. O acesso direto às linhas completas de pedidos e lançamentos fica restrito ao administrador; os entregadores aprovados recebem projeções por RPC. Confira a publicação `supabase_realtime`: `profiles`, `orders`, `delivery_history`, `withdrawals`, `driver_balance_adjustments`, `driver_order_notifications` e `available_order_notifications`. Para o entregador, as duas últimas sinalizam mudanças sem enviar os pedidos nem os lançamentos brutos.
4. Aplique `migration_driver_payments.sql` e depois `migration_delivery_verification_resolution.sql`. A primeira remove somente a função antiga `public.driver_available_balance(uuid)` sem `CASCADE`. Se houver dependência, investigue antes de prosseguir. Não há exclusão de tabelas ou reprocessamento de corridas. Não reaplique `migration_order_fulfillment.sql` após a migração de revisão: ela substituiria a proteção de repasse da função. Não reaplique as antigas de cadastro, permissões, aceite, apoio, notificações, atribuição ou valor fixo.
5. Em banco **descartável**, rode `supabase/tests/driver_access.sql`, `supabase/tests/driver_payments.sql`, `supabase/tests/fulfillment_integration.sql` e `supabase/tests/delivery_verification_resolution.sql` (dados fictícios e `rollback`), além dos testes de apoio, notificações, metadados e aceites. Confira em duas sessões a aprovação, a atribuição e a atualização dos saldos. Se precisar reverter a publicação, mantenha o acesso suspenso até restabelecer um conjunto compatível; não reverta as permissões com scripts legados.

**Pagamento manual:** `get_driver_balances` soma todo o histórico no banco, incluindo créditos anteriores à classificação dos pedidos, mais ajustes assinados e menos pagamentos. Corridas sem valor aparecem como pendentes e não entram na soma. A aba **Finalizadas** e o **Histórico de corridas** do administrador mostram pedido, data e repasse paginados. O saldo pode ficar negativo. Após transferir o valor, use **Marcar como pago**: `pay_driver` bloqueia o perfil, compara o saldo positivo ao valor exibido e grava o ID da conta autenticada. Se o saldo mudou, confira o histórico. Em caso de resposta incerta, use **Reenviar registro** no mesmo navegador e conta: a chave é preservada, inclusive após recarregar. Não limpe o armazenamento, não registre em outro dispositivo nem repita a transferência. A aplicação não faz PIX nem recebe solicitações de saque.

---

## 2. iFood Developer Portal

### 2.1 Criar o aplicativo
1. Acesse [developer.ifood.com.br](https://developer.ifood.com.br) e faça login
2. Vá em **Meus Apps → Novo Aplicativo**
3. **Categoria do aplicativo:** escolha **PDV**
4. **Tipo de aplicativo:** escolha **Centralizado**
5. Preencha nome, slug e descrição (qualquer texto, é só pra você reconhecer o app)
6. **Módulos:** para a operação do app, marque **Order**, **Events** e **Merchant**. O módulo **Catalog** também é necessário para executar a homologação descrita na seção 2.6. Review e Shipping não são usados.

### 2.2 Pegar as credenciais
1. Dentro do app criado, vá na aba **Credenciais**
2. Copie o **Client Id** → variável `IFOOD_CLIENT_ID`
3. Copie o **Client Secret** → variável `IFOOD_CLIENT_SECRET` (esse mesmo valor também é usado pra validar a assinatura do webhook)

### 2.3 Configurar o Webhook
Isso só fica disponível depois de fazer o primeiro deploy (você precisa de uma URL pública). Depois de deployar na Vercel (passo 3):

1. No app do iFood, vá na aba do recurso de **Webhook**
2. Cole a URL: `https://SEU-PROJETO.vercel.app/api/ifood/webhook`
3. Salve

### Widget de chat com clientes

No [Portal do Desenvolvedor iFood](https://developer.ifood.com.br/pt-BR/widget), cadastre um widget, habilite o Chat e copie o `widgetId` do código de incorporação. Configure `VITE_IFOOD_WIDGET_ID` no frontend e `IFOOD_MERCHANT_IDS` no servidor (IDs das lojas separados por vírgula, até 10) para cada ambiente e faça um novo build/deploy. O ID do widget é público: não coloque credenciais nessa variável.

O widget oficial é exibido inicialmente no painel de pedidos do administrador e na tela do entregador. Use **Chat iFood** no painel ou o **Menu** inferior do entregador para mostrá-lo ou ocultá-lo. O próprio iFood solicita a autorização da loja quando necessário. O widget fica oculto ao sair da tela. Para desativá-lo, deixe `VITE_IFOOD_WIDGET_ID` vazio. O chat e sua autenticação são gerenciados pelo iFood, independentemente do login da aplicação; o acesso do widget é por loja, não limitado aos pedidos atribuídos ao entregador.

**Ligação para o cliente:** nos pedidos ativos, o administrador e o entregador vinculado podem abrir o discador com o telefone informado pelo iFood. Quando houver localizador, o link inclui uma espera antes do código: confirme seu envio no discador quando o iFood solicitar. O suporte depende do celular e do aplicativo de ligação. O telefone pode não estar disponível e o localizador expira. O iFood também deixa de fornecer o telefone três horas após a previsão de entrega. Nesses casos, use o chat. Pedidos disponíveis para aceite não exibem o contato antes de serem atribuídos.

Na tela do entregador, o ícone de telefone fica no cartão do pedido. A confirmação de entrega mostra uma mensagem após a validação do código; antes de despachar, um aviso lembra o troco ou a maquininha quando houver pagamentos pendentes nos pedidos ativos.

Após o iFood validar o código, a tela confirma a entrega imediatamente; a gravação do pedido, do código do cliente e do repasse continua em segundo plano. Em caso de falha no processamento, use **Tentar novamente**; o código não é reenviado ao iFood. Confirmações pendentes já salvas podem ser retomadas na tela de entregas. Uma interrupção antes da primeira gravação pode deixar o resultado incerto; nesse caso, confira a situação com o suporte antes de reenviar o código.

O acesso cifrado ao código salvo é carregado junto com as métricas dos pedidos em rota. Se a credencial expirar antes da confirmação, use **Atualizar código salvo** ou digite o código. Se o resultado for incerto, **Sair sem confirmar** não conclui a entrega.

### 2.4 Pegar um token de acesso (app Centralizado usa client_credentials)

⚠️ Correção importante: o fluxo de `userCode` (autorização manual por loja) é exclusivo de apps **Distribuído**. Como nosso app é **Centralizado**, ele não suporta esse grant type — só `client_credentials`. Não tente usar `/oauth/userCode` com esse client_id, vai dar erro "Grant type not authorized for client".

1. Gere um token:
```bash
curl --compressed -X POST "https://merchant-api.ifood.com.br/authentication/v1.0/oauth/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grantType=client_credentials&clientId=SEU_CLIENT_ID&clientSecret=SEU_CLIENT_SECRET"
```

2. Liste as lojas que já estão liberadas pra esse client_id:
```bash
curl --compressed -X GET "https://merchant-api.ifood.com.br/merchant/v1.0/merchants" \
  -H "Authorization: Bearer SEU_ACCESS_TOKEN"
```

No app de teste, a loja de teste já deve aparecer aqui automaticamente, sem nenhum passo manual de autorização.

Pra vincular as 3 lojas reais ao app de produção (depois da homologação), o caminho provavelmente é direto pelo Portal do Parceiro de cada loja — esse passo específico ainda precisa ser confirmado na hora, quando chegarmos lá.

### 2.5 Descobrir o merchantId das suas lojas
Depois de autorizado, gere um token e liste as lojas:
```bash
# 1. gerar token
curl -X POST "https://merchant-api.ifood.com.br/authentication/v1.0/oauth/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grantType=client_credentials&clientId=SEU_CLIENT_ID&clientSecret=SEU_CLIENT_SECRET"

# 2. listar merchants (use o accessToken retornado acima)
curl -X GET "https://merchant-api.ifood.com.br/merchant/v1.0/merchants" \
  -H "Authorization: Bearer SEU_ACCESS_TOKEN"
```
Em produção, anote os 3 `merchantId` retornados para `IFOOD_MERCHANT_IDS`. No ambiente de desenvolvimento, use somente o ID da loja de teste.

### 2.6 Preparar o aplicativo de teste para homologação

A tela **Gestão da loja** existe somente no ambiente de testes. Ela exige duas variáveis explícitas, independentes do modo de build do Vite (o preview também compila em `production`): `VITE_IFOOD_HOMOLOGATION_ENABLED=true` (link e rota no navegador, definida no build) e `IFOOD_HOMOLOGATION_ENABLED=true` (funções `/api`). Não defina nenhuma das duas em produção; sem elas, a rota não é gerada no bundle e o servidor responde 404.

No ambiente de desenvolvimento, use as credenciais do aplicativo de teste em `IFOOD_CLIENT_ID` e `IFOOD_CLIENT_SECRET` e deixe exatamente um `merchantId` de teste em `IFOOD_MERCHANT_IDS`. Mesmo com as flags ativas, mais de um ID bloqueia as operações. Não misture IDs de lojas de produção na configuração de desenvolvimento.

Ao aplicar horários de funcionamento, a tela envia os turnos que leu e o servidor relê os horários atuais no iFood antes de gravar: se a leitura falhar (502) ou os horários tiverem mudado (409), nada é alterado. Atualize a tela e tente novamente.

Os IDs disponíveis podem ser conferidos na tela **Gestão da loja** do painel administrativo. As operações de pausa, horário, categoria, item, preço e disponibilidade alteram os dados da loja selecionada. A interface indica o ambiente de teste; as credenciais permanecem no servidor e não são expostas ao navegador.

No painel administrativo, abra **Gestão da loja** para operar a loja de teste e conferir as respostas da API. Grave cada cenário separadamente, mostrando também o Portal do Parceiro. Envie ao suporte os links dos vídeos, a data/hora e o `client_id` do app de teste, além dos logs de HTTP Requests baixados em **Developer Portal → Logs da API**.

---

## 3. Deploy na Vercel

1. Suba este projeto num repositório no GitHub
2. Em [vercel.com](https://vercel.com) → **Add New → Project** → importe o repositório
3. Em **Environment Variables**, adicione todas as variáveis do `.env.example`:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `IFOOD_CLIENT_ID`
   - `IFOOD_CLIENT_SECRET`
   - `DELIVERY_CONFIRMATION_SECRET` (chave exclusiva, secreta, de 64 caracteres hexadecimais aleatórios)
   - `IFOOD_MERCHANT_IDS`
   - `ORS_API_KEY` (chave privada do openrouteservice, somente no servidor)
4. Clique em **Deploy**
5. Depois do primeiro deploy, volte no passo **2.3** e configure a URL do webhook com o domínio que a Vercel te deu

Antes de publicar a confirmação de entrega, aplique `supabase/migration_delivery_confirmation_progress.sql` ao banco de cada ambiente e configure `DELIVERY_CONFIRMATION_SECRET` apenas no servidor correspondente. Mantenha a chave estável entre execuções: a troca impede a leitura dos comprovantes pendentes cifrados com a chave anterior.

---

## 4. Testes e build

```bash
npm install
npm test        # testes Node (lib/ e src/), sem banco, iFood ou ORS reais
npm run build   # build de produção do Vite
```

Não há servidor local de desenvolvimento: as funções `/api` rodam na Vercel e o webhook na Edge Function do Supabase. Valide mudanças em um deploy de preview ligado ao banco de desenvolvimento.

---

**Despacho sem confirmação:** se o Gestor de Pedidos do iFood mostrar o pedido como despachado/em rota, mas o painel continuar em “Pronto”, use **Sincronizar após confirmar no iFood** no cartão do pedido. Essa ação não chama o iFood nem reenvia o despacho; apenas corrige o status local após a confirmação manual.

**Rotas do entregador:** a navegação é feita pedido a pedido. Cada entrega em rota tem o botão **Iniciar rota** no Google Maps ou no Waze, conforme a preferência escolhida no **Menu**, usando as coordenadas do iFood ou as corrigidas. **Retornar à loja** continua no menu, mesmo sem pedidos ativos. A preferência de GPS fica salva no navegador. O administrador também pode informar um endereço textual diretamente ao GPS; ele não altera as coordenadas usadas no cálculo do repasse. Não há agrupamento de pedidos, sugestão de ordem nem recálculo de distâncias.

As flags mostram somente direção, distância e tempo. A distância exibida usa a Matrix do OpenRouteService, com a preferência padrão; o tempo usa `Directions` com `preference: shortest`. Essa mesma resposta `shortest` fornece a distância usada no repasse, evitando uma segunda chamada Directions. Distância, tempo e coordenadas usadas são salvos em `order_route_metrics` e reutilizados ao recarregar a tela; o ORS só é consultado novamente se os dados não existirem ou se as coordenadas da loja ou do destino mudarem. As cores da distância são verde até 2 km, amarelo acima de 2 até 4 km e vermelho acima de 4 km. A Matrix não aceita `preference: shortest`.

Em **Detalhes e outras ações**, o administrador pode alterar a localização por coordenadas ou pesquisar e confirmar um ponto no mapa. A correção é usada na navegação, nas métricas de rota e no cálculo do repasse; ela substitui o endereço textual manual, se houver. Também é possível restaurar a localização do iFood. A busca envia o endereço ao OpenRouteService e usa mapas do OpenStreetMap. Sem correção, são usadas as coordenadas do iFood.

Antes de publicar as mudanças, execute `supabase/migration_order_route_coordinates.sql`, `supabase/migration_saved_delivery_route_label.sql`, `supabase/migration_available_order_directions.sql` e `supabase/migration_manual_navigation_address.sql` no banco do ambiente correspondente. A correção anterior do último pedido do cliente é reutilizada apenas quando o endereço e as coordenadas originais do iFood coincidem exatamente.

**Saldo do entregador:** antes de publicar, execute `supabase/migration_driver_route_earnings.sql`, `supabase/migration_order_store_route_metrics.sql` e `supabase/migration_claim_order_store_route_metrics.sql` no banco de cada ambiente; configure `ORS_API_KEY` tanto nas variáveis da Vercel quanto nos segredos da Edge Function no Supabase. A entrada de cada pedido persiste a distância padrão para exibição, a duração shortest e a distância shortest usada no repasse. Leituras de tela usam essas métricas salvas. A nova tentativa usa a chave na Vercel; o webhook usa a chave no Supabase. Publique também a Edge Function `ifood-webhook` com o código atualizado. A migração de repasses preserva os valores históricos e exige que não existam registros duplicados de `delivery_history.order_id`; se houver, confira-os e resolva-os antes de executá-la. Não execute novamente a antiga `migration_fix_driver_delivery_earnings.sql`, pois ela sobrescreve os valores históricos.

Ao receber cada pedido de entrega própria, o sistema faz duas consultas ao OpenRouteService: uma distância Matrix padrão para exibição e uma rota Directions `shortest`, cuja duração aparece na tela e cuja distância exata é usada no repasse. Ambas partem da loja (latitude -7.224483, longitude -35.868339) até o destino efetivo e ficam salvas com o pedido; as telas, o aceite e a conclusão não consultam o ORS. O perfil é de carro, não moto. Para o repasse, até 2,5 km são R$ 5; acima de 2,5 até 3,5 km, R$ 6; acima de 3,5 até 4,5 km, R$ 7; acima de 4,5 km, R$ 8. Se ainda não houver métrica salva na conclusão, o repasse fica pendente (sem nova chamada ao ORS) e é preenchido a partir do cache assim que a métrica for salva. Entregas sem coordenadas ou cuja consulta falhe ficam sem crédito, sinalizadas como pendentes na carteira e na aba Entregadores; o administrador pode tentar novamente nessa aba. Para um pedido já concluído sem coordenadas válidas, é necessário corrigir os dados no banco antes de tentar novamente. O saldo mostrado não inclui repasses pendentes.

Na aba **Finalizados**, os pedidos aparecem antes das métricas salvas. A leitura das métricas ocorre em lotes, sem consultar o ORS.

**Ajustes de saldo:** siga a ordem da seção 1.5. Em Entregadores, o administrador pode somar ou subtrair valores informando o motivo. `adjust_driver_balance` grava a conta autenticada como autora sem alterar o valor das corridas. Confira o histórico antes de repetir um ajuste se a resposta for incerta.

**Apoio e aceite de entregas:** antes de publicar, execute `supabase/migration_delivery_support.sql` depois de `supabase/migration_driver_self_assignment.sql` e `supabase/migration_admin_unassign_driver.sql` no banco de cada ambiente. Não execute essas migrações antigas novamente depois da nova, pois elas restauram o limite anterior. O apoio começa aberto: novos pedidos ficam disponíveis para os entregadores. Ao fechar, o administrador escolhe um entregador e os novos pedidos são atribuídos automaticamente a ele; pedidos anteriores não são alterados. Ao reabrir, novos pedidos voltam ao conjunto disponível. A mudança não altera o funcionamento da loja no iFood. Não há limite de pedidos ativos; o despacho continua sendo enviado em lotes de até três.

**Histórico de aceites:** antes de publicar, execute `supabase/migration_order_driver_acceptance_history.sql` no banco de cada ambiente. Os aceites feitos pelos entregadores são registrados a partir da migração, inclusive após desvinculações e novos aceites; atribuições administrativas não são registradas como aceite. Não é possível recuperar os aceites anteriores com segurança.

**Histórico de pedido pronto:** execute `supabase/migration_order_ready_at.sql` em cada ambiente antes de publicar. O horário é registrado quando o pedido passa a pronto, a partir da migração; pedidos anteriores não recebem horário estimado.

**Tempo nos pedidos disponíveis:** execute `supabase/migration_available_order_metadata.sql` em cada ambiente antes de publicar. A consulta disponibiliza os horários e as coordenadas apenas dos pedidos que o entregador pode aceitar.

**Estimativa de repasses:** antes de publicar a funcionalidade, execute `supabase/migration_order_subtotal.sql`, `supabase/migration_weekly_order_estimates.sql` e `supabase/migration_weekly_estimates_service_fee.sql`, nessa ordem, no banco Supabase. A primeira guarda o objeto completo do pedido do iFood em `orders.subtotal`; as demais criam e atualizam a consulta restrita a administradores usada pela aba Repasses. A estimativa usa pedidos concluídos e data original do pedido em horário de Brasília. A base das taxas é o valor dos itens mais entrega própria menos incentivo da loja; são deduzidos 12% de comissão e, no pagamento online, 3,2% de transação, arredondados separadamente. Taxas adicionais e incentivos do iFood não alteram essa base. O valor previsto para pagamento na entrega é abatido do repasse estimado. Pedidos sem dados suficientes, data original, com valores inconsistentes, pagamento parcial ou incentivos não identificados são excluídos e sinalizados. Ajustes do demonstrativo, como o reembolso da taxa de serviço, não estão incluídos; confira o repasse oficial.

Para a aba Saldo, execute também `supabase/migration_order_settlement_history.sql` no banco Supabase. O saldo é a soma dos repasses estimados no histórico de pedidos concluídos, inclusive a semana em andamento; não representa o saldo bancário nem os repasses oficiais. Semanas e lojas com pedidos não calculáveis apresentam valores parciais.

Se `migration_order_service_fee.sql` já tiver sido executada no banco, execute também `supabase/migration_remove_order_service_fee.sql` para remover a coluna não utilizada `service_fee`.

**Estoque:** acesse **Estoque** no painel de pedidos para cadastrar locais e itens, consultar saldos e registrar aumentos ou diminuições com justificativa. Escolha um único local compartilhado para itens usados pelas três lojas. O saldo mostrado pertence ao local selecionado; o cadastro do item não cria estoque automaticamente.

**Lista de compras:** execute `supabase/migration_shopping_list.sql` e depois `supabase/migration_shopping_list_realtime.sql` no banco Supabase de cada ambiente antes de publicar a tela. No painel de pedidos, acesse **Lista de compras** (no celular, pelo menu **Mais**). Use o botão flutuante **Adicionar item** para informar o nome, a quantidade com a unidade e o local de compra. Para excluir, toque na lixeira, selecione os itens e confirme em **Excluir selecionados**. Administradores compartilham os itens e podem marcá-los ou desmarcá-los como comprados. Inclusões, marcações e exclusões são sincronizadas entre dispositivos pelo Supabase Realtime, inclusive ao reconectar. Se a conexão em tempo real cair, a tela avisa e consulta automaticamente o banco a cada 10 segundos.

Antes de usar a tela em cada ambiente, execute `supabase/migration_inventory.sql` uma vez no banco Supabase com o schema existente. A migração foi executada em desenvolvimento e produção. Para um banco novo, rode também essa migração após o schema principal.

Cadastre locais em `inventory_locations` (por exemplo, cozinha central e cada loja), itens em `inventory_items` e fichas técnicas em `inventory_recipes` e `inventory_recipe_ingredients`. Cada item tem uma unidade fixa: gramas (`g`), mililitros (`ml`) ou unidades (`un`), com até três casas decimais. Cadastre cru e preparado como itens distintos: 1 kg de carne crua são 1.000 g e 700 g de carne cozida são outro item. A ficha técnica guarda as quantidades e o rendimento **esperados**, não uma conversão automática.

Administradores autenticados registram movimentos pelas funções RPC, cada uma com um UUID de operação novo:

- `inventory_record_movement`: entrada (`entry`), perda (`loss`) ou ajuste (`adjustment`). Entrada e perda usam quantidade positiva; ajuste aceita valor positivo ou negativo. Perdas e ajustes exigem justificativa em `p_note`.
- `inventory_transfer`: transfere o mesmo item entre dois locais.
- `inventory_produce`: informa a receita, local, quantidade **real** produzida e ingredientes **realmente** utilizados em `p_inputs`, uma lista como `[{"item_id":"UUID-DO-ITEM","quantity":1000}]`. Insumos e produto final devem estar no mesmo local; transfira-os antes ou depois quando necessário. Os ingredientes reais podem diferir da ficha técnica.

Os saldos e movimentos são atualizados juntos; saldo insuficiente cancela a operação inteira. Após uma falha de comunicação, a tela mantém a operação pendente neste navegador e permite reenviá-la com o mesmo UUID, evitando duplicação. Não apague os dados do navegador nem registre a mesma movimentação em outro dispositivo antes de confirmar seu resultado. Não altere saldos diretamente. Os registros reais ficam no histórico de movimentos; a ficha técnica pode ser editada e não é um retrato histórico do rendimento esperado. A execução das RPCs exige sessão de administrador (`auth.uid()`), inclusive durante testes; o SQL Editor sem sessão de usuário não substitui essa autenticação.

Ainda não há telas de receitas, preparo ou transferência, baixa automática por pedidos, vínculo com códigos do iFood, controle de lotes/validade, custos ou pausa automática de produtos. Antes de usá-los, é necessário implementar essas etapas. O arquivo `supabase/tests/inventory.sql` contém testes transacionais para um banco de teste descartável com o schema e a migração aplicados; ele não deve ser executado em produção.

Para manter um histórico de eventos além da retenção dos logs da Vercel, execute `supabase/migration_ifood_webhook_attempts.sql` no SQL Editor de cada projeto Supabase antes de publicar a alteração. Os registros ficam disponíveis por 30 dias na tabela `public.ifood_webhook_attempts`:

```sql
select received_at, event_id, code, order_id, outcome, error_message
from public.ifood_webhook_attempts
where code = 'DSP' or order_id = 'ID_DO_PEDIDO_NO_IFOOD'
order by received_at desc
limit 100;
```

**Clientes problemáticos:** antes de publicar a funcionalidade, execute `supabase/migration_customer_problem_flag.sql` no SQL Editor do Supabase. No painel administrativo, é possível marcar um cliente pelo cartão de qualquer pedido; o alerta e o motivo opcional aparecem nos pedidos seguintes desse cliente. A marcação é apenas informativa e pode ser removida no próprio cartão.

### Webhook no Supabase

A Edge Function `ifood-webhook` reutiliza o processamento e a validação de assinatura do webhook da Vercel. A publicação da função não altera automaticamente a URL cadastrada no iFood.

1. Confirme o **Project Reference ID** do ambiente escolhido e que o banco possui as tabelas e migrações necessárias, incluindo `webhook_events` e `ifood_webhook_attempts`. Aplique `supabase/migration_ifood_webhook_attempts.sql` somente se necessário.
2. Em **Edge Functions → Secrets** do projeto escolhido, configure `IFOOD_CLIENT_ID` e `IFOOD_CLIENT_SECRET` com as credenciais da aplicação iFood correspondente ao ambiente. Não coloque esses valores no repositório. `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` são fornecidos pelo Supabase à função.
3. Após autenticar a CLI do Supabase, publique no projeto escolhido:

   ```sh
   npx supabase@3.2.0 functions deploy ifood-webhook --use-api --remote=ID_DO_PROJETO --no-verify-jwt
   ```

4. Antes de alterar o endereço no iFood, confira a implantação e teste uma requisição sem assinatura: ela deve receber `401`. A função não usa JWT do Supabase porque o iFood não o envia; a assinatura HMAC do iFood continua obrigatória.
5. Configure na aplicação iFood correspondente a URL `https://ID_DO_PROJETO.supabase.co/functions/v1/ifood-webhook`. Antes de migrar produção, valide um pedido completo em desenvolvimento. Na troca de produção, mantenha a URL anterior da Vercel para reversão e acompanhe o recebimento dos eventos e pedidos.

Monitore os logs e o uso de Edge Functions no Supabase e os de CPU na Vercel. Pausar o projeto Supabase de desenvolvimento também interrompe o webhook.

### Reconciliação automática de métricas

O plano Vercel Hobby não permite cron subdiário: `vercel.json` mantém somente a limpeza diária existente. `/api/ifood/cleanup-webhook-events` tem duração máxima de 60 segundos, exige `GET` e `Authorization: Bearer <CRON_SECRET>` e retorna 401 sem segredo configurado. Configure `CRON_SECRET`, `ORS_API_KEY`, URL Supabase e a chave service-role no servidor Vercel do mesmo ambiente do webhook. Não coloque segredos no repositório.

A reconciliação usa a função existente `cleanup-webhook-events` com header `x-maintenance-task: reconcile-route-metrics`, autenticado antes de rotear. Sem esse header, a limpeza diária mantém seu fluxo original; tarefa desconhecida ou vazia retorna 400 sem limpar dados. A tarefa reconhecida exige GET e nunca executa limpeza. O workflow sempre envia esse header; não há endpoint separado nem rewrite. Isso mantém 12 arquivos-função em `api/` (limite Hobby), em vez de criar um 13º. A falha anterior de preview ocorreu em Deploying outputs; o excesso de funções é comprovado pelo diff e compatível com a falha, mas o log não informou a causa explícita.

O roteamento compartilhado e o limite de funções são cobertos por `node --experimental-test-module-mocks --test lib/cronRouting.test.js` (Node com suporte a module mocks), sem banco/ORS reais.

A alternativa preparada é `.github/workflows/reconcile-route-metrics.yml` na branch padrão, com agenda nominal a cada 10 minutos fora do início da hora e disparo manual. Uma matriz chama produção e dev em jobs independentes (`fail-fast: false`), com concorrência serializada por ambiente: erro ou falta de segredo dev não cancela produção. Copiar o workflow apenas para `branch-dev` não ativa a agenda. Em **Settings → Secrets and variables → Actions**, configure os pares de repository secrets:

| Ambiente | URL HTTPS terminada em `/api/ifood/cleanup-webhook-events` | Segredo igual ao `CRON_SECRET` Vercel desse ambiente |
| --- | --- | --- |
| Produção/main | `PRODUCTION_ROUTE_METRICS_RECONCILE_URL` | `PRODUCTION_CRON_SECRET` |
| Dev/branch-dev | `DEV_ROUTE_METRICS_RECONCILE_URL` | `DEV_CRON_SECRET` |

Use URLs e segredos diferentes para os ambientes, apontando cada deployment para seu próprio Supabase. A matriz não escolhe banco por parâmetro: o endpoint usa exclusivamente as credenciais de servidor do deployment de destino. Nenhuma URL é inferida e nenhum segredo ou serviço real é configurado por esta PR. O workflow não faz checkout, não usa credenciais Supabase/ORS, não segue redirecionamentos e não imprime resposta ou segredo; falha explicitamente se faltar configuração ou o endpoint não retornar HTTP 200. Cada requisição tem limite de 70 segundos.

**Acesso protegido:** um GET anterior sem credenciais no endpoint dev retornou HTTP 302 para autenticação Vercel. Verifique o acesso autenticado ao endpoint de cada implantação; não reutilize produção como fallback para desenvolvimento.

Para uma implantação protegida, o workflow suporta os secrets opcionais `DEV_VERCEL_AUTOMATION_BYPASS_SECRET` e `PRODUCTION_VERCEL_AUTOMATION_BYPASS_SECRET` em pares separados. O usuário autorizado precisa criar/configurar [Protection Bypass for Automation](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation) no projeto Vercel e cadastrar o token correspondente no Actions; disponível em todos os planos segundo a documentação. Envia somente o header `x-vercel-protection-bypass`, junto com o bearer `CRON_SECRET` que continua obrigatório no endpoint; não desativa proteção, não usa query/cookie e não imprime tokens. O token Vercel tem alcance de projeto (pode acessar outros deployments desse projeto), não é limitado ao endpoint/ambiente; trate-o como credencial privilegiada, com acesso restrito e rotação/revogação. Nada foi configurado ou testado com credenciais reais. Sem token configurado, o header é omitido e deployments protegidos falham explicitamente, sem seguir o login. Acesso autenticado dev permanece não verificado e exige validação autorizada após rollout, ou um agendador/destino seguro alternativo.

**Dependência de ativação:** o workflow agendado precisa estar na branch padrão, GitHub Actions habilitado e haver quota/minutos disponíveis, inclusive em repositórios privados. Agendas Actions podem atrasar ou ser descartadas; dez minutos não é SLA. Até publicar os endpoints e configurar os quatro segredos, a reconciliação dos dois ambientes não está operacional. Se Actions/quota não estiver disponível, será necessário um agendador externo autenticado ou uma decisão de serviço/plano; não presumir upgrade. Um cron diário Hobby seria compatível, mas não atende recuperação tempestiva de pedidos e não foi adicionado como falsa garantia.

A fila implícita é durável: pedidos no banco com métricas ausentes ou inválidas continuam elegíveis mesmo depois de reiniciar a função, sem depender de reentrega iFood. Cada execução lê no máximo os 200 pedidos mais recentes dos últimos 48 h (ativos ou entregues), excluindo os primeiros 60 s, e tenta no máximo dois destinos com coordenadas válidas. O lote gira entre candidatos para não ficar preso a um destino com falha permanente. Usa o claim RPC já existente, relê o cache antes de ORS e confirma a gravação; métricas válidas não fazem chamadas. Falhas individuais são registradas e retornam 502, sem cancelar as outras tentativas; ficam elegíveis para a próxima agenda. Não há nova migration, nem fila em memória, nem ORS no refresh.

A execução agendada é independente do webhook e não bloqueia ingestão ou gravação de itens. A entrada normal ainda faz Matrix padrão e Directions shortest; tentativas após falhas podem repetir chamadas. HTTP 500 do webhook permite nova submissão, mas não garante reentrega pelo iFood. Sem cache válido, o repasse permanece pendente; sua recuperação explícita ou a reconciliação podem calcular as métricas.

Rollout: verificar as migrations existentes de métricas/claims, configurar os segredos Vercel e Actions, publicar Vercel e conferir execuções Actions/logs Vercel/contadores `scanned`, `attempted`, `persisted`, `pending` e `failures`; publicar separadamente a Edge Function atualizada se ela recebe os pedidos. Nenhum deploy é feito apenas por mesclar o código da função Edge. A recuperação não é garantida se a agenda não executar, ORS/banco continuarem indisponíveis, faltarem coordenadas, o pedido passar de 48 h ou ficar fora dos 200 mais recentes. Volumes acima dessa janela exigem ampliar capacidade ou uma fila dedicada.

Para limpar os registros do banco de desenvolvimento, execute `supabase/migration_dev_webhook_cleanup.sql` **somente no projeto de desenvolvimento**. Ela agenda no Supabase, diariamente às 06:00 UTC, a exclusão de eventos com mais de 48 horas e tentativas com mais de 30 dias. A limpeza de produção continua agendada na Vercel.

---

## 5. Como testar o fluxo de ponta a ponta

1. No Portal do iFood, use a **loja de teste** pra gerar um pedido de teste (tem essa opção dentro do ambiente de homologação)
2. O evento `PLACED` deve chegar no seu webhook e o pedido deve aparecer na tela `/admin`
3. Clique em **Aceitar pedido**
4. Durante o preparo, clique em **Marcar como pronto**; isso informa `readyToPickup` ao iFood antes de atualizar o status local
5. Cadastre um entregador de teste em `/cadastro`, aprove em **Entregadores**, selecione-o e clique em **Despachar**; para entregas próprias, a API informa `deliveredBy: MERCHANT`
6. Faça login como esse entregador em outra aba → o pedido deve aparecer em `/entregas`
7. Clique em **Confirmar entrega** e informe o código de confirmação fornecido para aquele pedido pelo iFood

---

## 6. Pontos de atenção / coisas pra revisar antes de produção

- **Nomes de campos de adicionais**: no arquivo `api/ifood/webhook.js`, a leitura dos adicionais (`item.options`) foi feita com base na documentação pública, mas o iFood às vezes varia esse campo por categoria de pedido. Gere um pedido de teste real e confira o JSON antes de confiar 100% nisso — ajuste se precisar.
- **Prazo de confirmação**: o iFood cancela automaticamente pedidos não confirmados em poucos minutos. Fique de olho na tela de admin com alguma notificação sonora/visual se for usar isso de verdade no dia a dia (não incluído neste MVP).
- **Esse projeto não inclui polling como rede de segurança** — se o webhook falhar ou cair por algum motivo, o pedido só vai aparecer quando o próximo evento (ex: CONCLUDED) chegar. Pra produção séria, vale adicionar um polling de segurança depois.

---

## 7. Tipo de atendimento, repasse e contestação (rollout)

**Ordem das migrações** (em cada ambiente, desenvolvimento antes de produção): `supabase/migration_order_fulfillment.sql` → `supabase/migration_driver_access.sql` → `supabase/migration_driver_payments.sql` → `supabase/migration_delivery_verification_resolution.sql`. Aplique o conjunto antes de publicar a Edge Function `ifood-webhook` e o deploy da Vercel; siga os pré-requisitos e restrições da seção 1.5.

A migração `migration_order_fulfillment.sql`:

- cria `orders.fulfillment_type` (`delivery`, `pickup`, `external`, padrão `delivery`) e preenche os pedidos existentes pelo `subtotal` do iFood: `orderType` diferente de `DELIVERY` vira retirada; `DELIVERY` com `deliveredBy` diferente de `MERCHANT` vira entrega do iFood; sem `orderType`, continua entrega própria. Pagamentos, repasses e históricos existentes não são alterados;
- impede, por gatilho, atribuir entregador a pedido que não seja entrega própria ou que já esteja finalizado, e trocar o entregador quando já existe comprovante de entrega ou verificação de código em andamento de outro entregador;
- cria a reserva curta de verificação do código (RPCs `claim/release/record_delivery_verification*`, só `service_role`);
- cria `order_disputes` e inclui nas consultas de repasse da loja os cancelados com ressarcimento confirmado.

**Comportamento:**

- Retirada no balcão e entrega do iFood aparecem no painel identificadas, sem endereço obrigatório, entregador, despacho, métricas de rota (ORS) ou repasse.
- O crédito do entregador usa o despacho registrado como prova de saída: na conclusão ou no cancelamento, credita o entregador atual de um pedido de entrega própria despachado. Atribuição sozinha não gera crédito. Eventos fora de ordem não regridem o status; um despacho tardio só completa a prova de saída.
- **Registrar repasse manualmente** (detalhes de pedido finalizado) credita quem saiu quando o despacho não foi registrado. Nunca sobrescreve um histórico existente; diferenças seguem por **Ajustar saldo**.
- **Contestar** (pedidos cancelados) é só um registro interno: abra a contestação no portal do iFood. O valor entra no repasse estimado da loja apenas quando marcado como ressarcido, com o valor confirmado.
- O repasse do entregador aparece nos cartões e detalhes como *registrado* (histórico) ou *estimado* (métrica shortest salva); sem um dos dois, aparece como pendente.
- O valor a cobrar usa `payment_raw.pending` quando informado (inclusive zero ou parcial); sem ele, zero para pagamento online e o total nos demais — a mesma regra para administrador e entregador.
- Na confirmação por código, o mesmo código já reprovado pelo iFood para o pedido é recusado sem nova consulta. Falhas incertas (rede, timeout, 429, 5xx) não são memorizadas: a tela consulta a situação do pedido e não reenvia o código automaticamente.

**Uso do ORS:** na entrada do pedido de entrega própria (Matrix padrão para a distância exibida e Directions `shortest` para duração e repasse), na correção explícita de coordenadas, em **Tentar novamente** na aba Entregadores e na reconciliação agendada de falhas. Recarregar telas, aceitar e concluir pedidos não chama o ORS; repasses pendentes são preenchidos a partir das métricas salvas.

**Revisão de legados** (somente leitura; não crie nem estorne créditos automaticamente): a consulta comentada ao final de `migration_order_fulfillment.sql` lista retiradas/entregas do iFood com histórico ou entregador e cancelados despachados com entregador. Revise caso a caso e use **Ajustar saldo** se necessário. Uma reclassificação posterior desvincula o entregador, mas preserva o histórico e os pagamentos já registrados.

**Limitações conhecidas:**

- A reserva impede reatribuição por 60 s; depois, o marcador de resultado incerto impede nova verificação e repasse automático. No pedido sinalizado, o administrador pode registrar a apuração e liberar outra tentativa; isso não afirma que houve entrega nem envia código ao iFood. A revisão guarda responsável, motivo, data e entregadores envolvidos. Mesmo após nova confirmação ou resposta antiga, o repasse automático desse pedido permanece bloqueado definitivamente: se cabível, o administrador deve apurar quem saiu e registrar o repasse manual após a finalização. Não existe reconciliação automática do resultado incerto.
- Para entrega externa com pagamento integral na entrega e frete diferente de zero, a estimativa é excluída para conferência, pois não há divisão confiável do pagamento recebido pela loja. No pagamento online, o frete externo não integra o repasse estimado da loja.
- O ressarcimento entra na semana da data original do pedido.
- Para entregas do iFood, a estimativa de repasse da loja ainda soma a taxa de entrega do pedido.
