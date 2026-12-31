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
import {
  displayTitle,
  offerSearchQueries,
  offersKeyDiagnostic,
  priceFromSnippet,
  sanitizeApiKey,
  selectOffers,
} from "../server/src/offers";
import { mergeCheckedOffers } from "../client/src/offers-display";
import { brl } from "../client/src/format";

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
let tavilyMode: "ok" | "unauthorized" | "network" | "empty" | "kaiak" = "ok";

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
  if (tavilyMode === "kaiak") {
    // Cenário do bug real (Natura Kaiak): Magalu e Amazon têm produto,
    // Mercado Livre só devolve listagem. Título com NUL incluído: não
    // pode derrubar a gravação depois do log de ofertas selecionadas.
    if (domains.includes("magazineluiza.com.br")) {
      results.push({
        title: "Perfume Kaiak Natura Masculino 100ml\u0000 - Magalu",
        url: "https://www.magazineluiza.com.br/perfume-kaiak-natura/p/987654321/pf/perf/",
        content: "R$ 139,90 no Pix.",
        score: 0.9,
      });
    }
    if (domains.includes("mercadolivre.com.br")) {
      results.push({
        title: "Perfume Kaiak Natura",
        url: "https://lista.mercadolivre.com.br/perfume-kaiak-natura",
        content: "R$ 129,90",
        score: 0.85,
      });
    }
    if (domains.includes("amazon.com.br")) {
      results.push({
        title: "Perfume Kaiak Natura Masculino 100ml",
        url: "https://www.amazon.com.br/Perfume-Kaiak-Natura/dp/B0KAIK1234",
        content: "Por R$ 149,90 em até 3x.",
        score: 0.9,
      });
    }
    return Response.json({ query: body.query, results });
  }
  if (tavilyMode === "empty") {
    // Busca funcionou, mas só vieram listagens/buscas das lojas: nada
    // pode virar oferta, e o diagnóstico deve registrar os rejeitados.
    if (domains.includes("magazineluiza.com.br")) {
      results.push({
        title: "Perfume Malbec Magnetic O Boticário - Magalu",
        url: "https://www.magazineluiza.com.br/busca/perfume-malbec-magnetic/?from=submit",
        content: "R$ 199,90",
        score: 0.9,
      });
    }
    if (domains.includes("mercadolivre.com.br")) {
      results.push({
        title: "Perfume Malbec Magnetic",
        url: "https://lista.mercadolivre.com.br/perfume-malbec-magnetic",
        content: "R$ 189,99",
        score: 0.85,
      });
    }
    if (domains.includes("amazon.com.br")) {
      results.push({
        title: "Amazon.com.br: perfume malbec magnetic",
        url: "https://www.amazon.com.br/s?k=perfume+malbec+magnetic",
        content: "R$ 209,90",
        score: 0.8,
      });
    }
    return Response.json({ query: body.query, results });
  }
  if (domains.includes("amazon.com.br")) {
    results.push({
      title: "Perfume Lily O Boticário 75ml",
      url: "https://www.amazon.com.br/Perfume-Lily-Boticario/dp/B012345678",
      content: "Perfume Lily O Boticário 75ml por R$ 199,90 em até 3x sem juros.",
      score: 0.9,
    });
  }
  if (domains.includes("magazineluiza.com.br")) {
    results.push({
      title: "Perfume Lily O Boticário 75ml - Magalu",
      url: "https://www.magazineluiza.com.br/perfume-lily-o-boticario/p/123456789/pf/perf/",
      content: "R$ 219,00 no Pix.",
      score: 0.8,
    });
    // Página que não é de produto: deve ser filtrada.
    results.push({
      title: "Busca no Magalu",
      url: "https://www.magazineluiza.com.br/busca/perfume-lily/",
      content: "R$ 1,00",
      score: 0.7,
    });
  }
  if (domains.includes("mercadolivre.com.br")) {
    results.push({
      title: "Perfume Lily O Boticário 75ml - Mercado Livre",
      url: "https://produto.mercadolivre.com.br/MLB-123456789-perfume-lily-boticario-_JM",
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

// 0) Seleção pura com URLs realistas e variadas (sem rede/banco):
// produto clássico, página relevante sem padrão clássico, listagens e
// resultado sem relação com o perfume.
const malbec = { id: "o-boticario-malbec", name: "Malbec", brand: "O Boticário" };
const varied = selectOffers(
  malbec,
  [
    // Magalu: página relevante sem /p/ (fallback) com preço.
    {
      title: "Perfume Malbec O Boticário 100ml",
      url: "https://www.magazineluiza.com.br/perfume-malbec-o-boticario-100ml/",
      snippet: "R$ 179,90 no Pix",
    },
    // Magalu: listagem relevante — rejeitada mesmo com preço.
    {
      title: "Perfume Malbec O Boticário em promoção",
      url: "https://www.magazineluiza.com.br/busca/perfume-malbec/",
      snippet: "R$ 99,90",
    },
    // Mercado Livre: página relevante com preço aparece antes, mas a URL
    // de produto clássica (sem preço) deve vencer na mesma loja.
    {
      title: "Perfume Malbec Boticário Original Lacrado",
      url: "https://www.mercadolivre.com.br/perfume-malbec-boticario-original-lacrado",
      snippet: "R$ 169,99",
    },
    {
      title: "Perfume Malbec O Boticário 100ml",
      url: "https://produto.mercadolivre.com.br/MLB-987654321-perfume-malbec-boticario-_JM",
      snippet: "Frete grátis",
    },
    // Amazon: /dp/ de outro perfume — rejeitado por irrelevância.
    {
      title: "Perfume Kaiak Natura Masculino 100ml",
      url: "https://www.amazon.com.br/Perfume-Kaiak-Natura/dp/B0KAIK1234",
      snippet: "R$ 129,90",
    },
    // Amazon: página relevante sem /dp/ (fallback) com preço.
    {
      title: "Malbec O Boticário Perfume Masculino 100ml",
      url: "https://www.amazon.com.br/malbec-boticario-perfume-masculino-100ml",
      snippet: "R$ 189,90",
    },
    // Outra loja/domínio: nunca aceita.
    {
      title: "Perfume Malbec O Boticário",
      url: "https://www.belezanaweb.com.br/perfume-malbec-boticario",
      snippet: "R$ 159,90",
    },
    // Busca/listagem genéricas das lojas: rejeitadas.
    {
      title: "Amazon.com.br: perfume malbec",
      url: "https://www.amazon.com.br/s?k=perfume+malbec",
      snippet: "R$ 1,00",
    },
    {
      title: "Perfume Malbec",
      url: "https://lista.mercadolivre.com.br/perfume-malbec",
      snippet: "R$ 1,00",
    },
  ],
  new Date(),
);
const variedByStore = new Map(varied.offers.map((o) => [o.store, o]));
check(
  "seleção variada: 1 oferta por loja, fallback relevante aceito",
  varied.offers.length === 3 &&
    variedByStore.get("Magalu")?.price === 179.9 &&
    variedByStore.get("Amazon")?.price === 189.9,
  varied.offers,
);
check(
  "seleção variada: URL de produto vence página com preço na mesma loja",
  variedByStore.get("Mercado Livre")?.url.includes("MLB-987654321") === true &&
    variedByStore.get("Mercado Livre")?.price === null,
  variedByStore.get("Mercado Livre"),
);
check(
  "diagnóstico da seleção: total, aceitos por loja e rejeitados sem query",
  varied.diagnostic.totalResults === 9 &&
    varied.diagnostic.acceptedByStore["Magalu"] === 1 &&
    varied.diagnostic.acceptedByStore["Mercado Livre"] === 2 &&
    varied.diagnostic.acceptedByStore["Amazon"] === 1 &&
    varied.diagnostic.rejectedSample.some((s) => s.includes("lista.mercadolivre.com.br")) &&
    varied.diagnostic.rejectedSample.every((s) => !s.includes("?")),
  varied.diagnostic,
);

// Entre produtos da mesma loja, quem tem preço no trecho vence.
const pricePreference = selectOffers(
  malbec,
  [
    {
      title: "Perfume Malbec O Boticário",
      url: "https://www.magazineluiza.com.br/perfume-malbec/p/111111111/pf/perf/",
      snippet: "Frete grátis",
    },
    {
      title: "Perfume Malbec O Boticário 100ml",
      url: "https://www.magazineluiza.com.br/produto/perfume-malbec-boticario-100ml/222222222",
      snippet: "R$ 174,90",
    },
  ],
  new Date(),
);
check(
  "seleção: /produto/ aceito e preço no trecho vence entre produtos",
  pricePreference.offers.length === 1 && pricePreference.offers[0]?.price === 174.9,
  pricePreference.offers,
);

// Só listagens/outro domínio: zero ofertas, com amostra de rejeitados.
const emptySelection = selectOffers(
  malbec,
  [
    {
      title: "Perfume Malbec O Boticário",
      url: "https://www.magazineluiza.com.br/busca/perfume-malbec/?from=submit",
      snippet: "R$ 179,90",
    },
    {
      title: "Perfume Malbec O Boticário",
      url: "https://www.epocacosmeticos.com.br/perfume-malbec/p",
      snippet: "R$ 179,90",
    },
  ],
  new Date(),
);
check(
  "seleção vazia: listagem e outro domínio rejeitados, amostra sem query",
  emptySelection.offers.length === 0 &&
    emptySelection.diagnostic.rejectedSample.length === 2 &&
    emptySelection.diagnostic.rejectedSample.every((s) => !s.includes("?")),
  emptySelection,
);

// Relevância apertada (bug real): buscando o Natura Kaiak clássico, o
// Magalu devolveu "Perfume Essencial Tradicional - Natura 100ml" — outro
// perfume da mesma marca, sem preço — e ele foi aceito pela regra antiga
// (marca + "perfume"). Agora é obrigatório token distintivo do nome.
const kaiakLite = { id: "natura-kaiak", name: "Kaiak", brand: "Natura" };
const kaiakRelevance = selectOffers(
  kaiakLite,
  [
    // Magalu: outro perfume da Natura, produto clássico, sem preço —
    // rejeitado mesmo sendo a única candidata "de produto" da loja...
    {
      title: "Perfume Essencial Tradicional - Natura 100ml",
      url: "https://www.magazineluiza.com.br/perfume-essencial-tradicional-natura-100ml/p/555555555/pf/perf/",
      snippet: "Frete grátis",
    },
    // ...e a variante com o nome (Kaiak Urbe) é aceita no lugar.
    {
      title: "Perfume Kaiak Urbe Natura Masculino 100ml - Magalu",
      url: "https://www.magazineluiza.com.br/perfume-kaiak-urbe-natura/p/666666666/pf/perf/",
      snippet: "R$ 119,90 no Pix",
    },
    // Mercado Livre: só marca + "perfume", sem o nome — rejeitado.
    {
      title: "Perfume Natura Masculino Original 100ml",
      url: "https://produto.mercadolivre.com.br/MLB-111222333-perfume-natura-masculino-_JM",
      snippet: "R$ 99,90",
    },
    // Amazon: o Kaiak clássico, com acento/caixa variando — aceito.
    {
      title: "KAIAK Natura Colônia Masculina 100ml",
      url: "https://www.amazon.com.br/Kaiak-Natura/dp/B0KAIK1234",
      snippet: "R$ 139,90",
    },
  ],
  new Date(),
);
const kaiakByStore = new Map(kaiakRelevance.offers.map((o) => [o.store, o]));
check(
  "relevância: Essencial Tradicional (mesma marca) rejeitado, Kaiak Urbe aceito",
  kaiakByStore.get("Magalu")?.title.includes("Kaiak Urbe") === true &&
    kaiakByStore.get("Magalu")?.price === 119.9 &&
    kaiakRelevance.diagnostic.acceptedByStore["Magalu"] === 1,
  kaiakRelevance,
);
check(
  "relevância: marca + perfume sem o nome não vira oferta; Kaiak clássico aceito",
  kaiakRelevance.offers.length === 2 &&
    !kaiakByStore.has("Mercado Livre") &&
    kaiakByStore.get("Amazon")?.price === 139.9,
  kaiakRelevance.offers,
);

// Fallback de nome genérico: "Pour Homme" não tem token distintivo, então
// exige todos os tokens do nome + a marca; outro Versace não entra.
const pourHomme = selectOffers(
  { id: "versace-pour-homme", name: "Pour Homme", brand: "Versace" },
  [
    {
      title: "Perfume Versace Eros Masculino 100ml",
      url: "https://www.magazineluiza.com.br/perfume-versace-eros/p/777777777/pf/perf/",
      snippet: "R$ 399,90",
    },
    {
      title: "Perfume Versace Pour Homme 100ml - Magalu",
      url: "https://www.magazineluiza.com.br/perfume-versace-pour-homme/p/888888888/pf/perf/",
      snippet: "R$ 379,90",
    },
  ],
  new Date(),
);
check(
  "relevância fallback: nome genérico exige nome completo + marca",
  pourHomme.offers.length === 1 && pourHomme.offers[0]?.price === 379.9,
  pourHomme.offers,
);

// Caso real Malbec X (31/12/2026): o token "x" era descartado por curto
// e a verificação aceitou o "Malbec Icon" (Mercado Livre) e o Malbec
// clássico (Amazon) como se fossem o Malbec X. Token curto/numérico do
// nome agora é obrigatório, e nome com 2 tokens distintivos exige os dois.
const malbecX = { id: "o-boticario-malbec-x", name: "Malbec X", brand: "O Boticário" };
const malbecXRelevance = selectOffers(
  malbecX,
  [
    // Mercado Livre: variante errada (Icon) — rejeitada.
    {
      title: "Colônia Malbec Icon 100ml - O Boticário Masculino | Frete grátis",
      url: "https://produto.mercadolivre.com.br/MLB-123456789-colonia-malbec-icon-100ml-_JM",
      snippet: "R$ 189,90",
    },
    // Amazon: Malbec clássico, sem o X — rejeitado.
    {
      title: "Malbec Desodorante Colônia 100ml Perfume Masculino O Boticário | Amazon.com.br",
      url: "https://www.amazon.com.br/Malbec-Desodorante-Colonia/dp/B0MALBEC01",
      snippet: "R$ 101,04",
    },
    // Magalu: o Malbec X de verdade — aceito.
    {
      title: "Perfume Malbec X O Boticário 100ml",
      url: "https://www.magazineluiza.com.br/perfume-malbec-x-o-boticario/p/999999999/pf/perf/",
      snippet: "R$ 229,90 no Pix",
    },
  ],
  new Date(),
);
check(
  "relevância Malbec X: Icon e clássico rejeitados, Malbec X aceito",
  malbecXRelevance.offers.length === 1 &&
    malbecXRelevance.offers[0]?.store === "Magalu" &&
    malbecXRelevance.offers[0]?.price === 229.9,
  malbecXRelevance.offers,
);
// E o inverso: buscando o Malbec Icon, título só "Malbec" não basta;
// nome longo (3+ tokens) aceita a loja omitir uma palavra.
const malbecIcon = selectOffers(
  { id: "o-boticario-malbec-icon", name: "Malbec Icon", brand: "O Boticário" },
  [
    {
      title: "Perfume Malbec O Boticário 100ml",
      url: "https://www.amazon.com.br/Malbec-Colonia/dp/B0MALBEC01",
      snippet: "R$ 101,04",
    },
    {
      title: "Colônia Malbec Icon 100ml O Boticário",
      url: "https://produto.mercadolivre.com.br/MLB-123456789-colonia-malbec-icon-_JM",
      snippet: "R$ 189,90",
    },
  ],
  new Date(),
);
check(
  "relevância 2 tokens: Malbec Icon exige os dois, Malbec puro não entra",
  malbecIcon.offers.length === 1 && malbecIcon.offers[0]?.store === "Mercado Livre",
  malbecIcon.offers,
);
const no5 = selectOffers(
  { id: "chanel-no-5", name: "No 5", brand: "Chanel" },
  [
    {
      title: "Perfume Chanel Coco Mademoiselle 100ml",
      url: "https://www.magazineluiza.com.br/perfume-chanel-coco/p/111111111/pf/perf/",
      snippet: "R$ 899,90",
    },
    {
      title: "Perfume Chanel Nº 5 Eau de Parfum 100ml",
      url: "https://www.amazon.com.br/Chanel-No-5/dp/B0CHANEL05",
      snippet: "R$ 949,90",
    },
  ],
  new Date(),
);
check(
  "relevância No 5: número obrigatório, Nº aceito, outro Chanel rejeitado",
  no5.offers.length === 1 && no5.offers[0]?.store === "Amazon",
  no5.offers,
);

// Caso real Homem Essence (31/12/2026): nome certo, produto errado — o
// Mercado Livre casou com o shower gel da linha a R$ 31,90. Outro
// produto da linha nunca é oferta do perfume; o parfum continua aceito.
const homemEssence = { id: "natura-homem-essence", name: "Homem Essence", brand: "Natura" };
const essenceWrongProduct = selectOffers(
  homemEssence,
  [
    {
      title: "Natura Homem Essence Showergel Cabelo Barba Rosto Corpo 100g",
      url: "https://produto.mercadolivre.com.br/MLB-987654321-natura-homem-essence-showergel-_JM",
      snippet: "R$ 31,90",
    },
    {
      title: "Sabonete Natura Homem Essence 90g",
      url: "https://www.magazineluiza.com.br/sabonete-natura-homem-essence/p/222222222/pf/perf/",
      snippet: "R$ 19,90",
    },
    {
      title: "Perfume Natura Homem Essence Deo Parfum 100ml",
      url: "https://www.amazon.com.br/Natura-Homem-Essence-Parfum/dp/B0ESSENCE1",
      snippet: "R$ 129,90",
    },
  ],
  new Date(),
);
check(
  "produto errado: shower gel e sabonete do Homem Essence rejeitados, parfum aceito",
  essenceWrongProduct.offers.length === 1 &&
    essenceWrongProduct.offers[0]?.store === "Amazon" &&
    essenceWrongProduct.offers[0]?.price === 129.9,
  essenceWrongProduct.offers,
);
// "Desodorante colônia" é perfume no Brasil e fica; aerossol e
// desodorante sem colônia/perfume saem. Kit com outro item sai; kit
// ambíguo sozinho fica (embalagem do frasco só).
const malbecClassic = { id: "o-boticario-malbec", name: "Malbec", brand: "O Boticário" };
const malbecProductTypes = selectOffers(
  malbecClassic,
  [
    {
      title: "Malbec Desodorante Aerossol Antitranspirante 75g O Boticário",
      url: "https://produto.mercadolivre.com.br/MLB-111222333-malbec-desodorante-aerossol-_JM",
      snippet: "R$ 39,90",
    },
    {
      title: "Kit Perfume Malbec 100ml + Sabonete O Boticário",
      url: "https://www.magazineluiza.com.br/kit-malbec-sabonete/p/333333333/pf/perf/",
      snippet: "R$ 199,90",
    },
    {
      title: "Malbec Desodorante Colônia 100ml Perfume Masculino O Boticário",
      url: "https://www.amazon.com.br/Malbec-Desodorante-Colonia/dp/B0MALBEC01",
      snippet: "R$ 101,04",
    },
  ],
  new Date(),
);
check(
  "produto errado: aerossol e kit com sabonete rejeitados, desodorante colônia aceito",
  malbecProductTypes.offers.length === 1 &&
    malbecProductTypes.offers[0]?.store === "Amazon" &&
    malbecProductTypes.offers[0]?.price === 101.04,
  malbecProductTypes.offers,
);
const malbecAmbiguousKit = selectOffers(
  malbecClassic,
  [
    {
      title: "Kit Perfume Malbec O Boticário 100ml",
      url: "https://www.amazon.com.br/Kit-Malbec/dp/B0MALBEC02",
      snippet: "R$ 149,90",
    },
  ],
  new Date(),
);
check(
  "kit ambíguo sozinho continua aceito (sem outro item no título)",
  malbecAmbiguousKit.offers.length === 1,
  malbecAmbiguousKit.offers,
);
// Formatação: oferta sempre com duas casas (R$ 31,90, nunca R$ 31,9);
// faixa de referência inteira segue sem centavos.
check(
  "formatação de preço: oferta com centavos, referência inteira sem",
  brl(31.9, true) === "R$ 31,90" &&
    brl(100, true) === "R$ 100,00" &&
    brl(101.04, true) === "R$ 101,04" &&
    brl(190) === "R$ 190" &&
    brl(31.9) === "R$ 31,90",
  [brl(31.9, true), brl(100, true), brl(190)],
);

// Caso real Lattafa Yara: a Tavily devolveu 16 resultados únicos e 0
// aceitos — listagem, buscas da Amazon, review de outro perfume e página
// de parceiro de outro perfume da marca. Todos continuam rejeitados, e
// review do perfume CERTO também não é página de compra.
const yara = { id: "lattafa-yara", name: "Yara", brand: "Lattafa" };
const yaraRejected = selectOffers(
  yara,
  [
    {
      title: "Perfume Lattafa Sereia",
      url: "https://lista.mercadolivre.com.br/perfume-lattafa-sereia",
      snippet: "R$ 189,90",
    },
    {
      title: "Amazon.com.br: perfume yara",
      url: "https://www.amazon.com.br/perfume-yara/s",
      snippet: "R$ 199,90",
    },
    {
      title: "Amazon.com.br: yara lattafa",
      url: "https://www.amazon.com.br/yara-lattafa/s",
      snippet: "R$ 199,90",
    },
    {
      title: "Avaliações Perfume Khaltaat Al Arab Lattafa",
      url: "https://www.magazineluiza.com.br/review/123456789/perfume-khaltaat-al-arab-lattafa/",
      snippet: "R$ 179,90",
    },
    {
      title: "Avaliações Perfume Lattafa Yara 100ml",
      url: "https://www.magazineluiza.com.br/review/987654321/perfume-lattafa-yara-100ml/",
      snippet: "R$ 219,90",
    },
    {
      title: "Perfume Lattafa Asad 100ml - Magalu",
      url: "https://clube.magazineluiza.com.br/parceiros/loja-parceira/perfume-lattafa-asad-100ml/p/123456789/",
      snippet: "R$ 229,90",
    },
  ],
  new Date(),
);
check(
  "yara: URLs reais rejeitadas (listagem, busca, review, parceiro de outro perfume)",
  yaraRejected.offers.length === 0 &&
    yaraRejected.diagnostic.acceptedByStore["Magalu"] === 0 &&
    yaraRejected.diagnostic.acceptedByStore["Mercado Livre"] === 0 &&
    yaraRejected.diagnostic.acceptedByStore["Amazon"] === 0,
  yaraRejected,
);

// Com a consulta reformulada, páginas de produto do Yara exato entram,
// uma por loja.
const yaraAccepted = selectOffers(
  yara,
  [
    {
      title: "Perfume Lattafa Yara Eau de Parfum 100ml - Magalu",
      url: "https://www.magazineluiza.com.br/perfume-lattafa-yara-eau-de-parfum-100ml/p/234567890/pf/perf/",
      snippet: "R$ 239,90 no Pix",
    },
    {
      title: "Perfume Lattafa Yara 100ml Original",
      url: "https://produto.mercadolivre.com.br/MLB-234567890-perfume-lattafa-yara-_JM",
      snippet: "R$ 219,99",
    },
    {
      title: "Lattafa Yara Perfume Feminino 100ml",
      url: "https://www.amazon.com.br/Lattafa-Yara-Perfume/dp/B0YARA1234",
      snippet: "Por R$ 249,90",
    },
  ],
  new Date(),
);
check(
  "yara: páginas de produto do perfume exato aceitas, 1 por loja",
  yaraAccepted.offers.length === 3 &&
    yaraAccepted.offers.every((o) => o.verified && o.price !== null),
  yaraAccepted.offers,
);

// Extração de preço conservadora (relato real 31/12/2026: site mostrou
// R$ 84,90 num produto de R$ 129,90 — a regex antiga pegava o primeiro
// "R$" do trecho). Preço errado é pior que nenhum preço.
const priceCases: [string, string, number | null][] = [
  ["preço único claro mantém", "Perfume Malbec 100ml R$ 129,90", 129.9],
  ["parcela antes do preço cheio é ignorada", "em até 3x de R$ 43,30 sem juros ou R$ 129,90 à vista", 129.9],
  ["preço cheio com parcela depois mantém o cheio", "Por R$ 129,90 em até 3x de R$ 43,30 sem juros", 129.9],
  ["só parcela não vira preço", "3x de R$ 43,30 sem juros", null],
  ["de/por exibe o por", "De R$ 129,90 por R$ 84,90", 84.9],
  ["Pix com preço cheio no cartão exibe o cheio", "R$ 84,90 no Pix ou R$ 129,90 no cartão", 129.9],
  ["Pix antes, cheio depois, exibe o cheio", "No Pix por R$ 84,90 ou R$ 129,90 em até 3x", 129.9],
  ["de/por no Pix com cheio no cartão exibe o cheio", "De R$ 149,90 por R$ 84,90 no Pix ou R$ 129,90 no cartão", 129.9],
  ["Pix sozinho continua valendo", "R$ 84,90 no Pix", 84.9],
  ["frete depois do preço é ignorado", "R$ 129,90 + frete de R$ 19,90", 129.9],
  ["frete antes do preço é ignorado", "Frete R$ 19,90. Perfume 100ml por R$ 129,90", 129.9],
  ["cashback não vira preço nem contamina", "R$ 129,90 com R$ 10,00 de cashback", 129.9],
  ["dois preços distintos sem contexto: null", "Perfume 100ml R$ 84,90. Veja também R$ 129,90", null],
  ["preço forte com outro valor sem explicação: null", "Por R$ 84,90. Outro produto R$ 129,90", null],
  ["a partir de não vira preço", "A partir de R$ 84,90", null],
  ["frasco menor com volume maior citado: null", "Perfume Malbec 100ml. Versão 30ml por R$ 84,90", null],
  ["dois volumes com preço: vale o maior", "30ml R$ 84,90 | 100ml R$ 129,90", 129.9],
  ["refil não vira preço da ficha", "Refil 100ml por R$ 84,90", null],
  ["preço repetido igual mantém", "R$ 129,90. Compre por R$ 129,90", 129.9],
  ["sem valor no trecho: null", "Frete grátis para todo o Brasil", null],
];
for (const [name, snippet, expected] of priceCases) {
  check(`preço: ${name}`, priceFromSnippet(snippet) === expected, {
    snippet,
    got: priceFromSnippet(snippet),
    expected,
  });
}
// E na seleção: oferta com trecho ambíguo entra sem preço, não com chute.
const ambiguousPrice = selectOffers(
  malbecClassic,
  [
    {
      title: "Perfume Malbec O Boticário 100ml",
      url: "https://www.magazineluiza.com.br/perfume-malbec-o-boticario/p/123456789/pf/perf/",
      snippet: "R$ 84,90 no Pix ou R$ 129,90 no cartão em até 3x de R$ 43,30",
    },
    {
      title: "Perfume Malbec O Boticário 100ml",
      url: "https://www.amazon.com.br/Malbec-Colonia/dp/B0MALBEC01",
      snippet: "R$ 84,90. Veja também R$ 129,90",
    },
  ],
  new Date(),
);
check(
  "preço na seleção: Pix+cheio exibe cheio; ambíguo entra sem preço",
  ambiguousPrice.offers.length === 2 &&
    ambiguousPrice.offers.find((o) => o.store === "Magalu")?.price === 129.9 &&
    ambiguousPrice.offers.find((o) => o.store === "Amazon")?.price === null,
  ambiguousPrice.offers,
);

// Formato das consultas: nome e marca entre aspas, termos de
// produto/preço, nome da loja na consulta por loja.
const yaraQueries = offerSearchQueries(yara);
check(
  "consultas: geral com aspas e as 3 lojas; por loja com nome da loja e domínio",
  yaraQueries.length === 4 &&
    yaraQueries[0]!.query ===
      '"Yara" "Lattafa" perfume produto preço comprar Magalu Mercado Livre Amazon' &&
    yaraQueries[0]!.domains.length === 3 &&
    yaraQueries[1]!.query === '"Yara" "Lattafa" perfume produto preço comprar Magalu' &&
    yaraQueries[1]!.domains.join() === "magazineluiza.com.br" &&
    yaraQueries[2]!.query.endsWith("Mercado Livre") &&
    yaraQueries[2]!.domains.join() === "mercadolivre.com.br" &&
    yaraQueries[3]!.query.endsWith("Amazon") &&
    yaraQueries[3]!.domains.join() === "amazon.com.br",
  yaraQueries,
);

// 1) Caminho feliz: Tavily responde com produtos e preços.
const offers = await action("checkOffers", { perfumeId: perfume.id });
check("checkOffers via Tavily retorna verified=true", offers.result?.verified === true, offers);
check("4 buscas Tavily (1 geral + 1 por loja)", tavilyCalls.length === 4, tavilyCalls.length);
check("Brave não foi chamada (Tavily tem prioridade)", braveCalls === 0, braveCalls);
check(
  "requisição Tavily: Bearer + basic + max_results 10 + include_domains",
  tavilyCalls.every(
    (c) =>
      c.headers.authorization === "Bearer tvly-chave-de-teste" &&
      c.body.search_depth === "basic" &&
      c.body.max_results === 10 &&
      Array.isArray(c.body.include_domains) &&
      c.body.include_domains.length >= 1,
  ),
  tavilyCalls[0],
);
check(
  "consultas no mock: aspas em nome/marca e nome da loja por consulta",
  tavilyCalls[0]!.body.query ===
    '"Lily" "O Boticário" perfume produto preço comprar Magalu Mercado Livre Amazon' &&
    tavilyCalls[1]!.body.query === '"Lily" "O Boticário" perfume produto preço comprar Magalu' &&
    tavilyCalls[2]!.body.query.endsWith("comprar Mercado Livre") &&
    tavilyCalls[3]!.body.query.endsWith("comprar Amazon"),
  tavilyCalls.map((c) => c.body.query),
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

// 4) Busca funcionou mas só vieram listagens: verified=true com zero
// ofertas, verificação registrada, detalhe com links de busca e data, e
// log de diagnóstico com rejeitados (sem query, sem chave).
tavilyMode = "empty";
tavilyCalls = [];
const infoLogs: string[] = [];
const realConsoleLog = console.log;
console.log = (...args: unknown[]) => infoLogs.push(args.map(String).join(" "));
let emptyCheck: Awaited<ReturnType<typeof action>>;
try {
  emptyCheck = await action("checkOffers", { perfumeId: CATALOG_LITE[3]!.id });
} finally {
  console.log = realConsoleLog;
}
check(
  "busca vazia: verified=true, zero ofertas, 4 buscas consumidas",
  emptyCheck.result?.verified === true &&
    emptyCheck.result?.offers?.length === 0 &&
    tavilyCalls.length === 4,
  emptyCheck,
);
check(
  "busca vazia: log de diagnóstico com aceitos por loja e rejeitados sem query/chave",
  infoLogs.some(
    (line) =>
      line.includes("ofertas: verificação via tavily") &&
      line.includes("0 oferta(s)") &&
      line.includes("Rejeitados (amostra):") &&
      line.includes("lista.mercadolivre.com.br") &&
      !line.includes("?") &&
      !line.includes("chave-de-teste"),
  ),
  infoLogs,
);
const emptyDetail = await action("perfumeDetail", { perfumeId: CATALOG_LITE[3]!.id });
check(
  "busca vazia: detalhe mantém data da verificação e links não verificados",
  emptyDetail.result?.offersCheckedAt !== null &&
    emptyDetail.result?.offers?.length === 3 &&
    emptyDetail.result.offers.every((o: any) => o.verified === false && o.price === null),
  emptyDetail.result,
);
const emptyStored = await db.query<{ n: number }>(
  "SELECT count(*)::int AS n FROM offer_checks WHERE perfume_id = $1",
  [CATALOG_LITE[3]!.id],
);
check("busca vazia: verificação registrada no banco", emptyStored[0]?.n === 1, emptyStored);

// 5) Bug real do Kaiak: ofertas selecionadas/gravadas não apareciam na
// aba, que seguia com links de busca e "ainda não verificamos". Sequência
// igual à da UI: detalhe antes, verificar, mesclar o resultado na tela
// (sem depender do refetch) e reabrir a ficha.
tavilyMode = "kaiak";
tavilyCalls = [];
const kaiak = CATALOG_LITE.find((p) => p.id === "natura-kaiak")!;
const kaiakBefore = await action("perfumeDetail", { perfumeId: kaiak.id });
check(
  "kaiak antes: links de busca e nenhuma verificação registrada",
  kaiakBefore.result?.offersCheckedAt === null &&
    kaiakBefore.result?.offers?.length === 3 &&
    kaiakBefore.result.offers.every((o: any) => o.verified === false),
  kaiakBefore.result,
);
const kaiakCheck = await action("checkOffers", { perfumeId: kaiak.id });
check(
  "kaiak verificar: 2 ofertas verificadas (Magalu e Amazon), ML sem oferta",
  kaiakCheck.result?.verified === true &&
    kaiakCheck.result?.offers?.length === 2 &&
    kaiakCheck.result.offers.every((o: any) => o.verified === true && o.price !== null) &&
    !kaiakCheck.result.offers.some((o: any) => o.store === "Mercado Livre"),
  kaiakCheck.result,
);
const kaiakShown = mergeCheckedOffers(kaiakBefore.result.offers, kaiakCheck.result);
check(
  "kaiak na tela sem refetch: ofertas com preço/data + link de busca no ML",
  kaiakShown !== null &&
    kaiakShown.length === 3 &&
    kaiakShown.find((o) => o.store === "Magalu")?.verified === true &&
    kaiakShown.find((o) => o.store === "Magalu")?.price === 139.9 &&
    kaiakShown.find((o) => o.store === "Amazon")?.verified === true &&
    kaiakShown.find((o) => o.store === "Amazon")?.price === 149.9 &&
    kaiakShown.find((o) => o.store === "Mercado Livre")?.verified === false &&
    kaiakShown.every((o) => !o.title.includes("\u0000")),
  kaiakShown,
);
const kaiakAfter = await action("perfumeDetail", { perfumeId: kaiak.id });
check(
  "kaiak reabrir a ficha: ofertas gravadas aparecem, ML vira link de busca, data presente",
  kaiakAfter.result?.offersCheckedAt !== null &&
    kaiakAfter.result?.offers?.length === 3 &&
    kaiakAfter.result.offers.find((o: any) => o.store === "Magalu")?.verified === true &&
    kaiakAfter.result.offers.find((o: any) => o.store === "Magalu")?.price === 139.9 &&
    kaiakAfter.result.offers.find((o: any) => o.store === "Amazon")?.verified === true &&
    kaiakAfter.result.offers.find((o: any) => o.store === "Mercado Livre")?.verified === false,
  kaiakAfter.result,
);
check(
  "mescla: verificação que não aconteceu (verified=false) não mexe na tela",
  mergeCheckedOffers(kaiakBefore.result.offers, {
    offers: kaiakBefore.result.offers,
    checkedAt: new Date().toISOString(),
    cached: false,
    verified: false,
  }) === null,
);
const kaiakEmptyShown = mergeCheckedOffers(kaiakAfter.result.offers, {
  offers: [],
  checkedAt: new Date().toISOString(),
  cached: false,
  verified: true,
});
check(
  "mescla: verificação vazia remove ofertas antigas e mantém links de busca",
  kaiakEmptyShown !== null &&
    kaiakEmptyShown.length === 1 &&
    kaiakEmptyShown[0]?.store === "Mercado Livre" &&
    kaiakEmptyShown.every((o) => o.verified === false),
  kaiakEmptyShown,
);

// Título de oferta como URL (relato real, 31/12/2026): título vazio ou
// igual à URL vira título legível do slug; título normal é preservado.
const essence = { id: "natura-homem-essence", name: "Homem Essence", brand: "Natura" };
const essenceUrl =
  "https://www.mercadolivre.com.br/natura-homem-essence-deo-parfum-100-ml/p/MLB23888860";
check(
  "título igual à URL vira título legível do slug",
  displayTitle(essence, "Mercado Livre", { title: essenceUrl, url: essenceUrl }) ===
    "Natura Homem Essence Deo Parfum 100 ml",
);
check(
  "título vazio ou sem letras também deriva do slug",
  displayTitle(essence, "Mercado Livre", { title: "", url: essenceUrl }) ===
    "Natura Homem Essence Deo Parfum 100 ml" &&
    displayTitle(essence, "Mercado Livre", { title: "12345", url: essenceUrl }) ===
      "Natura Homem Essence Deo Parfum 100 ml",
);
check(
  "título normal é preservado como veio",
  displayTitle(essence, "Mercado Livre", {
    title: "Natura Homem Essence Deo Parfum 100ml | Frete grátis",
    url: essenceUrl,
  }) === "Natura Homem Essence Deo Parfum 100ml | Frete grátis",
);
check(
  "slug sem ajuda cai para marca + nome + loja",
  displayTitle(essence, "Amazon", {
    title: "",
    url: "https://www.amazon.com.br/dp/B012345678",
  }) === "Natura Homem Essence na Amazon",
);

server.stop(true);
console.log(`\n${passed} verificações aprovadas (Tavily mockada, sem rede externa).`);
