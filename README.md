# perfu.me — descubra seu perfume

App de perfumes compráveis no Brasil: **1.500 perfumes** (500 nacionais,
500 árabes e 500 designer, sem nicho), com busca, filtros por categoria,
marca, gênero, preço, acorde e nota, comparação de até 3 perfumes,
contas de usuário, favoritos, avaliações (nota, intensidade, projeção e
duração), comentários e verificação de ofertas no Magalu, Mercado Livre
e Amazon. Quatro temas: Malbec (padrão), Catppuccin Mocha, Botânico e
Âmbar.

## Stack

- **Cliente**: React 19 + TypeScript + Tailwind CSS v4 (`client/`)
- **Servidor**: ações tipadas em TypeScript (`server/src/actions.ts`),
  com Drizzle ORM sobre SQLite
- **Banco**: SQLite (`app.db`, criado pela plataforma — **não** vai para
  o repositório; ver `.gitignore`). As migrações ficam em `drizzle/`
- **Catálogo**: estático no cliente (`client/src/catalog.ts`). As fotos
  dos 1.500 frascos ficam consolidadas em 150 folhas de sprite
  (`client/src/assets/sprites/folha-00.jpg` a `folha-149.jpg`, 10
  frascos por folha em grade 5×2, na ordem do catálogo) para o pacote
  ficar com poucos arquivos
- **Runtime**: o app foi construído como um *Space* do Muse e usa o
  pacote `@hatch/space-sdk` (cliente RPC tipado, banco, busca web e
  inferência para a verificação de ofertas)

## Estrutura

```
client/
  index.html          página e favicon
  build.mjs           build do cliente
  src/
    App.tsx           interface inteira (catálogo, ficha, contas…)
    catalog.ts        os 1.500 perfumes + folhas de sprite
    api.ts            cliente RPC tipado das ações do servidor
    theme.css         temas Malbec, Catppuccin, Botânico e Âmbar
    assets/sprites/   fotos dos frascos (150 folhas)
server/
  src/
    actions.ts        contas, votos, comentários, favoritos, ofertas
    schema.ts         tabelas (usuários, sessões, votos, comentários…)
    catalog-lite.ts   id/nome/marca p/ a verificação de ofertas
drizzle/              migrações SQL do banco
space.json            metadados do Space (nome, descrição, entrada)
DATA-PLAN.md          origem dos dados e decisões do catálogo
```

## Como rodar

### No Muse (forma original)

Importe esta pasta como um Space TypeScript: a plataforma instala as
dependências, aplica as migrações de `drizzle/`, cria o `app.db` e
serve `client/dist/index.html` com as ações de `server/src/actions.ts`.

### Localmente (desenvolvimento)

Pré-requisito: [Bun](https://bun.sh) 1.3+.

```sh
bun install
bun run typecheck   # checa cliente e servidor
bun run build       # gera server/dist/actions.js e client/dist/
```

> **Atenção ao `@hatch/space-sdk`**: no `package.json` ele aponta para
> um caminho local da plataforma (`file:/opt/.../space-sdk.tgz`), que
> não existe fora do Muse. Para rodar 100% fora da plataforma é
> preciso substituir o SDK: o cliente usa `createActionClient`
> (`client/src/api.ts`) e o servidor usa `defineAction`, `ctx.db`,
> `ctx.tool.web_search` e `ctx.inference` (`server/src/actions.ts`).
> Sem o runtime do Muse, as telas do catálogo funcionam, mas contas,
> avaliações, comentários e a verificação de ofertas precisam de um
> backend próprio equivalente (ex.: um servidor HTTP que exponha as
> mesmas ações sobre o mesmo schema Drizzle/SQLite).

## Variáveis de ambiente

Nenhuma. O app não lê variáveis próprias nem guarda chaves no código:
senhas de usuário são hasheadas (PBKDF2) e as sessões ficam no banco.
O `.env.example` documenta isso; se um dia entrar uma integração com
chave, ela vai no `.env` (ignorado pelo git), nunca no repositório.

## Dados e privacidade

- `app.db` (contas, e-mails, hashes de senha, votos, comentários,
  favoritos e ofertas verificadas) **não** faz parte desta cópia e está
  no `.gitignore` — quem clonar começa com o banco vazio, criado pelas
  migrações.
- As faixas de preço do catálogo são referência; as ofertas verificadas
  têm data e vêm de resultados reais de busca nas lojas.
- As fotos dos frascos são imagens de produto das marcas/lojas,
  consolidadas em folhas para uso editorial dentro do app. Antes de
  um uso comercial fora daqui, confira os direitos de imagem.

## Como publicar no GitHub

1. Crie um repositório vazio no GitHub (ex.: `perfu-me`), sem README
   nem `.gitignore` iniciais.
2. Nesta pasta, rode:

   ```sh
   git init
   git add .
   git commit -m "perfu.me: catálogo com 1.500 perfumes"
   git branch -M main
   git remote add origin https://github.com/SEU-USUARIO/perfu-me.git
   git push -u origin main
   ```

   Troque `SEU-USUARIO` pelo seu usuário do GitHub. O primeiro `push`
   pede autenticação (token pessoal ou login pelo navegador, conforme
   o seu git estiver configurado).

3. Alternativa com a CLI oficial (`gh`), que cria o repositório e já
   faz o push:

   ```sh
   gh repo create perfu-me --private --source=. --push
   ```

   Use `--public` se quiser o repositório público.

Para atualizar depois: `git add .`, `git commit -m "descrição"` e
`git push`.
