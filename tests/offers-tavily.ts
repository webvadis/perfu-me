// Teste da verificação de ofertas via Tavily, sem chave real e sem rede
// externa: o fetch para api.tavily.com é mockado; o servidor HTTP e o
// Postgres embutido (PGlite) são os de verdade, como no smoke test.
//
// Uso: bun run build && bun run test:offers
// (precisa do cliente buildado, igual ao smoke)

import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { createFetchHandler } from "../server/src/app";
import { migrate, type Db } from "../server/src/db";
import { CATALOG_LITE } from "../server/src/catalog-lite";
import { offersKeyDiagnostic, sanitizeApiKey } from "../server/src/offers";

// Tavily é o provedor principal: mesmo com a Brave configurada, quem
// deve ser chamada é a Tavily. A chave vem com aspas e espaços, como às
// vezes acontece ao colar no painel de hospedagem: a leitura deve limpar.
process.env.TAVILY_API_KEY = '  "tvly-chave-de-teste"  ';
process.env.BRAVE_SEARCH_API_KEY = "brave-chave-de-teste";
process.env.CRON_SECRET = "segredo-de-teste";

const pg = new PGlite();
const db: Db = {
  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const result = await pg.query(sql, params as unknown[]);
    return result.rows as T[];
  },
};
await migrate(db);

const staticDir = join(import.meta.dir, "..", "client", "dist");
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: createFetchHandler(db, staticDir) });
const base = `http://127.0.0.1:${server.port}`;

let passed = 0;
function check(name: string, condition: boolean, extra?: unknown) {
  if (!condition) {
    console.error(`FALHOU: ${name}`, extra ?? "");
    process.exitCode = 1;
    throw new Error(name);
  }
  passed++;
  console.log(`ok - ${name}`);
}

const realFetch = globalThis.fetch;
let tavilyCalls: { headers: Record<string, string>; body: any }[] = [];
let braveCalls = 0;
let tavilyMode: "ok" | "unauthorized" | "network" = "ok";

globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = String(input?.url ?? input);
  if (url.includes("api.search.brave.com")) {
    braveCalls++;
    return new Response("{}", { status: 500 });
  }
  if (!url.includes("api.tavily.com")) return realFetch(input, init);
  const headers = Object.fromEntries(
    Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]),
  );
  const body = JSON.parse(String(init.body ?? "{}"));
  tavilyCalls.push({ headers, body });
  if (tavilyMode === "unauthorized") {
    return Response.json({ detail: { error: "Invalid API key" } }, { status: 401 });
  }
  if (tavilyMode === "network") {
    const cause = new Error("getaddrinfo ENOTFOUND api.tavily.com") as Error & { code: string };
    cause.code = "ENOTFOUND";
    throw new TypeError("fetch failed", { cause });
  }
  const domains: string[] = body.include_domains ?? [];
  const results: any[] = [];
  if (domains.includes("amazon.com.br")) {
    results.push({
      title: "Perfume Teste 100ml",
      url: "https://www.amazon.com.br/Perfume-Teste/dp/B012345678",
      content: "Perfume Teste 100ml por R$ 199,90 em até 3x sem juros.",
      score: 0.9,
    });
  }
  if (domains.includes("magazineluiza.com.br")) {
    results.push({
      title: "Perfume Teste 100ml - Magalu",
      url: "https://www.magazineluiza.com.br/perfume-teste/p/123456789/pf/perf/",
      content: "R$ 219,00 no Pix.",
      score: 0.8,
    });
    // Página que não é de produto: deve ser filtrada.
    results.push({
      title: "Busca no Magalu",
      url: "https://www.magazineluiza.com.br/busca/perfume-teste/",
      content: "R$ 1,00",
      score: 0.7,
    });
  }
  if (domains.includes("mercadolivre.com.br")) {
    results.push({
      title: "Perfume Teste 100ml - Mercado Livre",
      url: "https://produto.mercadolivre.com.br/MLB-123456789-perfume-teste-_JM",
      content: "R$ 189,99",
      score: 0.85,
    });
  }
  return Response.json({ query: body.query, results });
}) as typeof fetch;

async function action(name: string, args: unknown, headers: Record<string, string> = {}) {
  const response = await realFetch(`${base}/api/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(args ?? {}),
  });
  const data = (await response.json()) as { result?: any; error?: string };
  return { status: response.status, ...data };
}

const perfume = CATALOG_LITE[0]!;
const other = CATALOG_LITE[1]!;
const third = CATALOG_LITE[2]!;

check(
  "sanitizeApiKey remove aspas e espaços da chave colada",
  sanitizeApiKey('  "tvly-abc def"\n') === "tvly-abcdef" && sanitizeApiKey(undefined) === "",
);
const diagnostic = offersKeyDiagnostic();
check(
  "diagnóstico de subida: formato e comprimento, sem o valor da chave",
  diagnostic.includes("tavily") &&
    diagnostic.includes("começa com tvly-: sim") &&
    diagnostic.includes(`comprimento ${"tvly-chave-de-teste".length}`) &&
    !diagnostic.includes("chave-de-teste"),
  diagnostic,
);

// 1) Caminho feliz: Tavily responde com produtos e preços.
const offers = await action("checkOffers", { perfumeId: perfume.id });
check("checkOffers via Tavily retorna verified=true", offers.result?.verified === true, offers);
check("4 buscas Tavily (1 geral + 1 por loja)", tavilyCalls.length === 4, tavilyCalls.length);
check("Brave não foi chamada (Tavily tem prioridade)", braveCalls === 0, braveCalls);
check(
  "requisição Tavily: Bearer + search_depth basic + include_domains",
  tavilyCalls.every(
    (c) =>
      c.headers.authorization === "Bearer tvly-chave-de-teste" &&
      c.body.search_depth === "basic" &&
      Array.isArray(c.body.include_domains) &&
      c.body.include_domains.length >= 1,
  ),
  tavilyCalls[0],
);
const byStore = new Map<string, any>((offers.result?.offers ?? []).map((o: any) => [o.store, o]));
check("3 ofertas verificadas (uma por loja)", byStore.size === 3, offers.result?.offers);
check("Amazon com preço extraído do conteúdo", byStore.get("Amazon")?.price === 199.9, byStore.get("Amazon"));
check("Magalu com preço extraído do conteúdo", byStore.get("Magalu")?.price === 219, byStore.get("Magalu"));
check(
  "Mercado Livre com preço extraído do conteúdo",
  byStore.get("Mercado Livre")?.price === 189.99,
  byStore.get("Mercado Livre"),
);
check(
  "ofertas marcadas verificadas e com data de conferência",
  [...byStore.values()].every((o) => o.verified === true && !Number.isNaN(Date.parse(o.checkedAt))),
  offers.result?.offers,
);

const detail = await action("perfumeDetail", { perfumeId: perfume.id });
check(
  "detalhe mostra as ofertas gravadas como verificadas",
  detail.result?.offersVerified === true &&
    detail.result?.offers?.length === 3 &&
    detail.result.offers.every((o: any) => o.verified === true),
  detail.result?.offers,
);
const stored = await db.query<{ n: number }>(
  "SELECT count(*)::int AS n FROM offers WHERE perfume_id = $1",
  [perfume.id],
);
check("ofertas gravadas no banco", stored[0]?.n === 3, stored);

// 2) Erro 401 da Tavily: cai para links não verificados, sem gravar nada,
// e o log de diagnóstico mostra status + amostra do erro, sem a chave.
tavilyMode = "unauthorized";
tavilyCalls = [];
const errorLogs: string[] = [];
const realConsoleError = console.error;
console.error = (...args: unknown[]) => errorLogs.push(args.map(String).join(" "));
let fallback: Awaited<ReturnType<typeof action>>;
try {
  fallback = await action("checkOffers", { perfumeId: other.id });
} finally {
  console.error = realConsoleError;
}
check(
  "401 da Tavily: log com provedor, status, amostra e resumo, sem a chave",
  errorLogs.length === 5 &&
    errorLogs.every((line) => line.includes("tavily") && !line.includes("chave-de-teste")) &&
    errorLogs[0]!.includes("HTTP 401") &&
    errorLogs[0]!.includes("Invalid API key") &&
    errorLogs[4]!.includes("todas as 4 buscas"),
  errorLogs,
);
check("401 da Tavily: checkOffers cai para verified=false", fallback.result?.verified === false, fallback);
check(
  "401 da Tavily: 3 links de busca sem preço",
  fallback.result?.offers?.length === 3 &&
    fallback.result.offers.every((o: any) => o.verified === false && o.price === null),
  fallback.result?.offers,
);
const storedOther = await db.query<{ n: number }>(
  "SELECT count(*)::int AS n FROM offers WHERE perfume_id = $1",
  [other.id],
);
const checksOther = await db.query<{ n: number }>(
  "SELECT count(*)::int AS n FROM offer_checks WHERE perfume_id = $1",
  [other.id],
);
check("401 da Tavily: nenhuma oferta falsa gravada", storedOther[0]?.n === 0, storedOther);
check("401 da Tavily: nenhuma verificação registrada", checksOther[0]?.n === 0, checksOther);

// 3) Erro de rede (DNS): mesmo fallback, log com nome/mensagem/causa.
tavilyMode = "network";
tavilyCalls = [];
errorLogs.length = 0;
console.error = (...args: unknown[]) => errorLogs.push(args.map(String).join(" "));
let networkFallback: Awaited<ReturnType<typeof action>>;
try {
  networkFallback = await action("checkOffers", { perfumeId: third.id });
} finally {
  console.error = realConsoleError;
}
check(
  "erro de rede: checkOffers cai para verified=false",
  networkFallback.result?.verified === false,
  networkFallback,
);
check(
  "erro de rede: log com nome, mensagem e causa ENOTFOUND, sem a chave",
  errorLogs.length === 5 &&
    errorLogs[0]!.includes("TypeError: fetch failed") &&
    errorLogs[0]!.includes("ENOTFOUND") &&
    errorLogs.every((line) => !line.includes("chave-de-teste")),
  errorLogs,
);

server.stop(true);
console.log(`\n${passed} verificações aprovadas (Tavily mockada, sem rede externa).`);
