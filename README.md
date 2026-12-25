# Ateliê · Gestão de Costura

MVP para um único alfaiate acompanhar clientes, serviços, preços e pedidos. A interface está em português do Brasil. O frontend é React + TypeScript + Vite; os dados ficam no Supabase PostgreSQL, com login Supabase Auth e RLS em todas as tabelas. A hospedagem está preparada para Netlify.

## Rodar localmente

Requer Node.js 22.12+ (ou 24+) e npm.

1. Instale as dependências com `npm install`.
2. Copie `.env.example` para `.env` e configure `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` com os valores públicos do seu projeto Supabase.
3. Rode `npm run dev` e abra o endereço impresso pelo Vite.

Os scripts `npm test`, `npm run typecheck` e `npm run build` executam testes, verificação de tipos e compilação de produção.

## Configurar Supabase

1. Crie um projeto Supabase e guarde a senha do banco em um gerenciador de senhas. Escolha a região mais próxima dos usuários.
2. No SQL Editor do projeto, execute o arquivo `supabase/migrations/202612120001_initial_schema.sql`.
3. Em Authentication → Providers → Email, habilite login por e-mail e senha e desabilite **Allow new users to sign up**. Desabilite também provedores de login que não serão usados.
4. Crie o único usuário em Authentication → Users → Add user. Defina um e-mail controlado pelo alfaiate e uma senha forte. Não publique a chave de service role nem a senha do banco.
5. Em Authentication → URL Configuration, defina a URL local e, após publicar, a URL Netlify como Site URL e URLs de redirecionamento permitidas.
6. Para desenvolvimento, preencha `.env` com o Project URL e a chave **anon/publicable** de Settings → API Keys. Esses valores são públicos no bundle do frontend. A RLS limita cada operação a linhas cujo `user_id` corresponde a `auth.uid()`; as relações também impedem associar registros de proprietários diferentes. A chave `service_role` ignora RLS e nunca deve entrar no frontend, em `.env` versionado ou neste repositório.

O aplicativo não cria contas, e a tela de login não oferece cadastro. Para recuperar acesso, use o fluxo administrativo do Supabase; não compartilhe a senha do banco.

## Publicar no Netlify

O site publicado acessa o mesmo projeto Supabase configurado no build. Os registros já cadastrados continuam disponíveis ao entrar com a mesma conta Auth no computador e no tablet. O computador pode ficar desligado depois da publicação.

### Publicar a versão local pelo painel

1. Confira que `.env` contém a URL e a chave publicável do projeto que você já está usando.
2. Execute `npm run build`. O Vite compila os valores públicos em `.env` dentro dos arquivos de `dist`; não é necessário enviar o arquivo `.env` para publicar essa pasta.
3. Entre na sua conta em [Netlify Drop](https://app.netlify.com/drop). Use o plano gratuito, sem contratar complementos.
4. Arraste somente a pasta `dist` para a área de publicação. A pasta inclui `_redirects`, `_headers`, os ícones, manifesto e service worker. Se usar `atelie-netlify.zip`, extraia primeiro e envie a pasta que contém `index.html`.
5. Copie a URL HTTPS criada pelo Netlify e abra-a para conferir o login e seus registros.
6. No Supabase, em Authentication → URL Configuration, configure essa URL HTTPS como Site URL e adicione-a às Redirect URLs. Mantenha `http://localhost:5173/` e `http://127.0.0.1:5173/` se continuar desenvolvendo localmente. Essas URLs são usadas por confirmações e links de recuperação; o login direto por e-mail e senha usa o mesmo Supabase Auth.
7. Para atualizar o site, gere `dist` novamente e envie a pasta à área de deploys do **mesmo projeto Netlify**, preservando o endereço já instalado no tablet.

### Publicar a partir do Git

1. Envie este repositório para seu Git remoto.
2. Importe-o no Netlify. O `netlify.toml` define `npm run build`, diretório `dist`, Node.js 24 e fallback de rotas.
3. Cadastre `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` nas variáveis de ambiente de build do Netlify, usando os mesmos valores de `.env`. Use somente a chave pública. O `.env` local não é enviado ao Git e não configura o build remoto automaticamente.
4. Publique e adicione o domínio Netlify às URLs permitidas no Supabase Auth. O frontend não cria projeto, usuário nem serviço pago.

## Instalar no Android

No Galaxy Tab, abra a URL **HTTPS do Netlify** no Chrome, entre com o mesmo e-mail e senha e escolha **⋮ → Instalar app** ou **Adicionar à tela inicial → Instalar**. O endereço `localhost` serve apenas ao dispositivo no qual o servidor está rodando. Depois de instalar, abra o ícone Meu Ateliê e teste uma inclusão e uma edição. O computador pode estar desligado; a aplicação precisa de internet para login e operações com dados. O manifesto declara nome, ícones, cores e orientação adaptável. O cache do PWA cobre a interface estática, sem sincronização offline ou cache dos dados pessoais.

## Cópias de segurança e restauração

Não presuma que o plano contratado inclui backup automático. No estado atual da documentação do Supabase, projetos Free sem atividade suficiente podem ser pausados após sete dias e o plano Free não inclui backups automáticos diários; planos pagos têm políticas e retenções diferentes. Confira o painel e as condições atuais antes de guardar dados reais ([pausa de projetos Free](https://supabase.com/docs/guides/platform/free-project-pausing), [backups do banco](https://supabase.com/docs/guides/platform/backups)). Exporte regularmente, mantenha cópias criptografadas em local controlado e teste uma restauração em um projeto separado. Este MVP não usa Storage.

Procedimento manual para um projeto Free usando Supabase CLI e PostgreSQL. O CLI exclui esquemas gerenciados como `auth`; como há apenas uma conta, a restauração em outro projeto cria uma nova conta e remapeia o UUID do único proprietário nos dados exportados. Consulte também o [guia oficial de backup e restauração com CLI](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).

1. Em uma máquina confiável, instale Supabase CLI, Docker Desktop e `psql`. Copie a connection string do painel sem salvá-la no Git nem em logs.
2. Exporte os dados da aplicação: `supabase db dump --remote="CONNECTION_STRING" --file="data-AAAA-MM-DD.sql" --use-copy --data-only`. O schema está versionado em `supabase/migrations/`; mantenha também uma cópia do repositório e anote qual migração foi aplicada.
3. Crie um projeto de restauração separado. Aplique nele a migração mais recente pelo SQL Editor e crie uma nova conta Auth pelo Dashboard. Não teste sobre a única cópia.
4. No projeto original, obtenha o UUID do proprietário em `tailor_profiles.user_id` (ou em uma linha de `clients.user_id`). No projeto de teste, obtenha o novo UUID da conta em Authentication → Users. Em uma cópia do arquivo SQL, substitua somente o UUID antigo do proprietário pelo novo UUID, usando um editor de texto que preserve UTF-8 sem BOM. As IDs de clientes, pedidos e serviços permanecem as mesmas.
5. Restaure a cópia remapeada: `psql --single-transaction --variable ON_ERROR_STOP=1 --file="data-restaurados.sql" --dbname="CONNECTION_STRING_DO_TESTE"`. Guarde a string de conexão fora do histórico de comandos e dos logs.
6. Entre na aplicação de teste, configure as URLs e variáveis públicas para o novo projeto, confira perfil, clientes, serviços, pedidos, itens, valores e datas; confirme que o usuário consegue ler os próprios dados e que RLS está habilitado. Registre data, tamanho e resultado do ensaio.

Para planos com backups gerenciados, confira retenção, frequência, custo e passos de restauração no painel. Restaurar um backup gerenciado para o mesmo projeto é o caminho mais simples para preservar também o usuário Auth. Faça um ensaio periódico e mantenha o dump manual para portabilidade.

## Uso e decisões do MVP

- As datas usam o fuso do perfil (padrão `America/Manaus`) e são armazenadas como datas civis; valores monetários ficam em centavos inteiros.
- Uma conta nova começa sem dias de trabalho habilitados. Configure a agenda do perfil antes de esperar sugestões de prazo.
- A sugestão de prazo soma os minutos restantes de pedidos `Novo` e `Em andamento`, ordenados por prioridade e depois pela data/número do pedido. Cada dia útil usa os minutos configurados. A capacidade inteira de hoje conta como disponível, inclusive depois do início do expediente; datas fechadas e dias não úteis são ignorados. Status `Pronto`, `Entregue` e `Cancelado` não entram na fila. Ao editar um pedido, ele é excluído da fila antes de recalcular.
- Quando a agenda não tem capacidade, a tela informa a limitação e deixa a data em branco para preenchimento manual. A estimativa não é uma garantia e pode mudar ao editar a fila.
- Serviços podem ser inativados e opções de complexidade editadas ou removidas. Os itens dos pedidos mantêm nome, complexidade, preço unitário, quantidade e tempo como snapshots. A interface não oferece exclusão de pedidos; cancelados e entregues ficam no histórico.
- Mensagens de confirmação usam os dados salvos. A mensagem de retirada usa o pedido já salvo. Copiar ou abrir WhatsApp não envia a mensagem; o alfaiate revisa e envia manualmente. Cadastre Pix e telefone para incluir esses dados.
- Não há API WhatsApp, sincronização offline, criação pública de conta ou upload de arquivos.

## Verificações

Os testes unitários cobrem ajustes fixos e percentuais, arredondamento em centavos, quantidade, fila de trabalho, prioridade, fechamento de dias, ausência de capacidade, mensagens e codificação de URL do WhatsApp. As políticas RLS e chaves estrangeiras estão descritas na migration; uma verificação de isolamento entre usuários exige um projeto Supabase de teste com dois usuários e não é simulada em testes unitários.
