# perfu.me — descubra seu perfume

App de perfumes compráveis no Brasil: **1.500 perfumes** (500 nacionais,
500 árabes e 500 designer, sem nicho), com busca, filtros por categoria,
marca, gênero, preço, acorde e nota, comparação de até 3 perfumes,
contas de usuário, favoritos, avaliações (nota, intensidade, projeção e
duração), comentários e aba "Onde comprar" (Magalu, Mercado Livre e
Amazon). Quatro temas: Malbec (padrão), Catppuccin Mocha, Botânico e
Âmbar.

Esta é a versão **standalone**: roda em qualquer hospedagem com Docker
(foi preparada para o Render) a partir deste repositório, sem depender
de nenhuma plataforma específica.

## Stack

- **Cliente**: React 19 + TypeScript + Tailwind CSS v4 (`client/`),
  buildado com `Bun.build` para `client/dist/`
- **Servidor**: Bun (`server/src/`), servindo o cliente buildado e a API
  das ações em `POST /api/<ação>` (validação zod, tipos compartilhados
  com o cliente via `client/src/api.ts`)
- **Banco**: Postgres via `DATABASE_URL` (ex.: Supabase). As tabelas são
  criadas de forma idempotente na subida do servidor — sem passo manual
  de migração. O DDL de referência está em
  `drizzle/0001_initial_postgres.sql`
- **Catálogo**: estático no cliente (`client/src/catalog.ts`). As fotos
  dos 1.500 frascos ficam consolidadas em 150 folhas de sprite
  (`client/src/assets/sprites/folha-00.jpg` a `folha-149.jpg`, 10
  frascos por folha em grade 5×2, na ordem do catálogo) para o pacote
  ficar com poucos arquivos
- **Ofertas**: com `TAVILY_API_KEY` configurada (provedor principal;
  plano gratuito de 1.000 buscas/mês, sem cartão), a verificação busca
  de verdade nas três lojas e grava preço e data. `BRAVE_SEARCH_API_KEY`
  funciona como alternativa. Sem nenhuma chave — ou se a API de busca
  falhar — a aba mostra links de busca nas lojas marcados como
  **não verificados**, sem inventar preço

## Estrutura

```
client/
  index.html          página e favicon
  build.mjs           build do cliente (Bun.build + Tailwind)
  src/
    App.tsx           interface inteira (catálogo, ficha, contas…)
    catalog.ts        os 1.500 perfumes + folhas de sprite
    api.ts            cliente RPC tipado (fetch POST /api/<ação>)
    theme.css         temas Malbec, Catppuccin, Botânico e Âmbar
    assets/sprites/   fotos dos frascos (150 folhas)
server/
  src/
    index.ts          entrada: env, migrações, Bun.serve em 0.0.0.0:$PORT
    app.ts            rotas HTTP (/healthz, /api/*, estáticos + SPA)
    actions.ts        contas, votos, comentários, favoritos, ofertas
    offers.ts         verificação de ofertas (Tavily/Brave) e links de busca
    db.ts             Postgres (driver pg) + migrações idempotentes
    catalog-lite.ts   id/nome/marca p/ a verificação de ofertas
drizzle/              DDL Postgres de referência
tests/smoke.ts        teste ponta a ponta com Postgres embutido (PGlite)
tests/offers-tavily.ts teste das ofertas via Tavily (fetch mockado)
Dockerfile            imagem oven/bun para o Render
render.yaml           Blueprint do Render (Web Service Docker, free)
DATA-PLAN.md          origem dos dados e decisões do catálogo
```

## Variáveis de ambiente

Veja `.env.example`. Resumo:

| Variável | Obrigatória | Para quê |
| --- | --- | --- |
| `DATABASE_URL` | **sim** | Postgres (contas, sessões, votos, comentários, favoritos, ofertas). Sem ela o servidor não sobe, com erro claro no log |
| `PORT` | não | Porta HTTP; o Render injeta. Padrão local: 3000 |
| `TAVILY_API_KEY` | não | Verificação real de ofertas via [Tavily](https://tavily.com) — provedor principal. Plano gratuito: 1.000 buscas/mês, sem cartão (~250 verificações de perfume/mês, a 4 buscas cada) |
| `BRAVE_SEARCH_API_KEY` | não | Alternativa à Tavily via [Brave Search API](https://brave.com/search/api/); exige cartão, com crédito mensal de ~1.000 buscas. Sem nenhuma das duas: links de busca não verificados |
| `CRON_SECRET` | não | Segredo exigido no header `x-cron-secret` para a atualização em lote de ofertas (`POST /api/refreshOffersBatch`). Sem segredo certo, a chamada é recusada |

Senhas de usuário são hasheadas (PBKDF2, 100 mil iterações) e as
sessões ficam no banco (token hasheado, validade de 90 dias). Nenhum
segredo vai para o repositório.

## Deploy no Render

Pré-requisitos: este repositório no GitHub e um Postgres acessível pela
internet — o caminho usado aqui é um projeto **Supabase** (gratuito):
em *Project Settings → Database → Connection string*, copie a URI do
**pooler** (modo transaction, porta 6543) e troque `[YOUR-PASSWORD]`
pela senha do banco. Essa é a sua `DATABASE_URL`.

### Opção A — Blueprint (recomendada)

1. No painel do Render: **New → Blueprint**.
2. Conecte o GitHub e escolha o repositório `webvadis/perfu-me`
   (branch `main`). O Render lê o `render.yaml`: Web Service Docker,
   plano free, health check em `/healthz`.
3. Preencha as variáveis pedidas: `DATABASE_URL` (obrigatória) e,
   se quiser, `TAVILY_API_KEY` (recomendada; gratuita, sem cartão),
   `BRAVE_SEARCH_API_KEY` (alternativa) e `CRON_SECRET` (gere um valor
   longo e aleatório para este último).
4. **Apply / Deploy**. O Render builda a imagem (instala dependências,
   builda cliente e servidor) e sobe o serviço; na primeira subida o
   servidor cria as tabelas no Postgres automaticamente.
5. O endereço fica `https://perfu-me.onrender.com` (ou o nome que o
   Render atribuir). Cada push na `main` republica sozinho.

### Opção B — Web Service manual

1. **New → Web Service**, conecte o repositório `webvadis/perfu-me`.
2. Runtime: **Docker** (o `Dockerfile` da raiz é detectado), branch
   `main`, plano **Free**.
3. Em **Environment**, adicione `DATABASE_URL` (e as opcionais acima).
4. Health check path: `/healthz`. **Create Web Service**.

Comandos equivalentes, para referência: build `bun run build`,
start `bun run start` (dentro da imagem Docker com Bun).

### Limitações do plano gratuito do Render

- O serviço **dorme após ~15 minutos sem visitas**; a primeira abertura
  depois disso demora alguns segundos para acordar. O plano pago
  elimina o sono.
- O banco **não** fica no Render: fica no Supabase (gratuito), então os
  dados sobrevivem a redeploys e ao sono do serviço. (O Postgres
  gratuito do próprio Render expira; por isso não é usado aqui.)
- Sem `TAVILY_API_KEY` nem `BRAVE_SEARCH_API_KEY`, não há verificação
  automática de preços: a aba "Onde comprar" mostra links de busca
  marcados como não verificados (o mesmo acontece se a API de busca
  falhar). Com uma chave, o botão "Verificar agora" confere um perfume
  por vez (cache de 1 hora; 4 buscas por verificação — no plano
  gratuito da Tavily, 1.000 buscas/mês cobrem ~250 verificações) e um
  agendador externo pode chamar `POST /api/refreshOffersBatch` com o
  header `x-cron-secret` para a atualização em lote.

## Rodar localmente

Pré-requisitos: [Bun](https://bun.sh) 1.3+ e um Postgres (local ou
Supabase).

```sh
bun install
cp .env.example .env   # preencha a DATABASE_URL
bun run build          # cliente (client/dist) + servidor (server/dist)
bun run start          # http://localhost:3000
```

Desenvolvimento: `bun run dev` sobe o servidor com watch (o cliente
precisa de `bun run build:client` após mudanças na interface).

Testes: `bun run build && bun run test:smoke` exercita a API de ponta a
ponta (conta, login, favorito, voto, comentário, ofertas sem chave,
lote sem segredo recusado) contra um Postgres embutido e descartável
(PGlite) — não toca em nenhum banco real. `bun run test:offers` testa a
verificação via Tavily com fetch mockado (oferta verificada com preço e
queda para links não verificados em erro 401), sem chave real nem rede
externa. `bun run typecheck` checa cliente e servidor.

## Dados e privacidade

- O banco começa **vazio**: contas, votos, comentários e favoritos são
  criados pelos usuários desta cópia. Nada de dados de outra cópia é
  importado.
- As faixas de preço do catálogo são referência; ofertas verificadas
  (quando a chave de busca está configurada) têm data e vêm de
  resultados reais de busca nas lojas. Links de busca não verificados
  são rotulados como tal e não mostram preço.
- As fotos dos frascos são imagens de produto das marcas/lojas,
  consolidadas em folhas para uso editorial dentro do app. Antes de
  um uso comercial, confira os direitos de imagem.

## Origem

O perfu.me nasceu como um app dentro do Muse; esta cópia foi adaptada
para rodar de forma independente (servidor próprio, Postgres e busca de
ofertas substituível), mantendo catálogo, fotos, temas e regras de
contas/avaliações. `DATA-PLAN.md` registra a origem dos dados do
catálogo.
