// Ponto de entrada do servidor standalone do perfu.me (Render ou local).
//
// Variáveis de ambiente:
//   DATABASE_URL          (obrigatória) Postgres — ex.: Supabase.
//   PORT                  porta HTTP (o Render injeta; padrão local 3000).
//   TAVILY_API_KEY        (opcional) verificação real de ofertas (principal).
//   BRAVE_SEARCH_API_KEY  (opcional) verificação de ofertas (alternativa).
//   CRON_SECRET           (opcional) segredo da atualização em lote.

import { join } from "node:path";
import { createFetchHandler } from "./app";
import { createPgDb, migrate } from "./db";

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error(
    "[perfu.me] DATABASE_URL não configurada. Defina a variável com a URL do Postgres " +
      "(ex.: a connection string do Supabase) e suba de novo. Veja .env.example e o README.",
  );
  process.exit(1);
}

const db = createPgDb(databaseUrl);
await migrate(db);

const port = Number(process.env.PORT ?? 3000);
// server/src/index.ts e server/dist/index.js estão à mesma profundidade:
// a raiz do projeto é dois níveis acima, e o cliente buildado fica em
// client/dist.
const staticDir = join(import.meta.dir, "..", "..", "client", "dist");

const server = Bun.serve({
  port,
  hostname: "0.0.0.0",
  fetch: createFetchHandler(db, staticDir),
});

console.log(`[perfu.me] ouvindo em http://0.0.0.0:${server.port}`);
if (!process.env.TAVILY_API_KEY?.trim() && !process.env.BRAVE_SEARCH_API_KEY?.trim()) {
  console.log("[perfu.me] Sem TAVILY_API_KEY/BRAVE_SEARCH_API_KEY: aba Onde comprar mostra links de busca não verificados.");
}
