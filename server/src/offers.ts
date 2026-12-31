// Verificação de ofertas no Magalu, Mercado Livre e Amazon.
//
// Modos, sempre honestos na interface:
// - Com TAVILY_API_KEY (provedor principal) ou BRAVE_SEARCH_API_KEY
//   (alternativa): busca de verdade, filtra páginas de produto das três
//   lojas e grava as ofertas com data (preço só quando aparece claro no
//   trecho do resultado).
// - Sem nenhuma chave, ou se a API de busca falhar: nada é verificado nem
//   inventado — a aba mostra links de busca nas lojas, marcados como
//   "não verificado", sem preço.

import type { Db } from "./db";

export interface PerfumeLite {
  id: string;
  name: string;
  brand: string;
}

export interface Offer {
  store: string;
  title: string;
  price: number | null;
  url: string;
  checkedAt: string;
  verified: boolean;
}

const STORES: { label: string; domains: string[]; searchUrl: (q: string) => string }[] = [
  {
    label: "Magalu",
    domains: ["magazineluiza.com.br"],
    searchUrl: (q) => `https://www.magazineluiza.com.br/busca/${encodeURIComponent(q)}/`,
  },
  {
    label: "Mercado Livre",
    domains: ["mercadolivre.com.br"],
    searchUrl: (q) => `https://lista.mercadolivre.com.br/${encodeURIComponent(q.replace(/\s+/g, "-"))}`,
  },
  {
    label: "Amazon",
    domains: ["amazon.com.br"],
    searchUrl: (q) => `https://www.amazon.com.br/s?k=${encodeURIComponent(q)}`,
  },
];

export function searchLinksFor(perfume: PerfumeLite): Offer[] {
  const query = `perfume ${perfume.brand} ${perfume.name}`;
  return STORES.map((store) => ({
    store: store.label,
    title: `Buscar “${perfume.brand} ${perfume.name}” no ${store.label}`,
    price: null,
    url: store.searchUrl(query),
    checkedAt: new Date(0).toISOString(),
    verified: false,
  }));
}

function isProductUrl(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url);
    if (hostname.endsWith("magazineluiza.com.br")) return pathname.includes("/p/");
    if (hostname.endsWith("amazon.com.br")) return pathname.includes("/dp/") || pathname.includes("/gp/product/");
    if (hostname.endsWith("mercadolivre.com.br")) return /MLB-?\d+/i.test(pathname) || pathname.includes("/p/");
    return false;
  } catch {
    return false;
  }
}

function storeOf(url: string): string | null {
  try {
    const host = new URL(url).hostname;
    for (const store of STORES) {
      if (store.domains.some((d) => host === d || host.endsWith(`.${d}`))) return store.label;
    }
  } catch {
    return null;
  }
  return null;
}

// Preço só quando o trecho mostra um valor claro em reais; sem chute.
function priceFromSnippet(text: string): number | null {
  const match = text.match(/R\$\s?(\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:,\d{2})?)/);
  if (!match?.[1]) return null;
  const value = Number(match[1].replace(/\./g, "").replace(",", "."));
  return Number.isFinite(value) && value > 0 ? value : null;
}

interface SearchResult {
  title?: string;
  url?: string;
  snippet?: string;
}

interface SearchQuery {
  query: string;
  domains: string[];
}

// Chave colada no painel de hospedagem às vezes vem com aspas ao redor ou
// espaços/quebras de linha junto. Sem limpar, o header Authorization sai
// inválido (401, sem contabilizar crédito) ou o fetch nem sai (header com
// quebra de linha lança TypeError). Chaves Tavily/Brave não contêm espaços
// nem aspas, então remover é seguro.
export function sanitizeApiKey(raw: string | undefined): string {
  let key = (raw ?? "").trim();
  while (key.length >= 2 && /^(".*"|'.*')$/s.test(key)) {
    key = key.slice(1, -1).trim();
  }
  return key.replace(/\s+/g, "");
}

const MAX_ERROR_SAMPLE = 300;

// Amostra curta e segura do corpo de erro: sem a chave, sem headers.
function errorSample(text: string, apiKey: string): string {
  let sample = text.replace(/\s+/g, " ").trim();
  if (apiKey) sample = sample.split(apiKey).join("[chave omitida]");
  sample = sample.replace(/Bearer\s+\S+/gi, "Bearer [omitido]");
  return sample.length > MAX_ERROR_SAMPLE ? `${sample.slice(0, MAX_ERROR_SAMPLE)}…` : sample;
}

export class SearchProviderError extends Error {
  readonly provider: OffersProvider;
  readonly status: number | null;
  readonly detail: string;

  constructor(provider: OffersProvider, status: number | null, detail: string) {
    super(
      status === null
        ? `${provider}: ${detail}`
        : `${provider} respondeu HTTP ${status}${detail ? `: ${detail}` : ""}`,
    );
    this.name = "SearchProviderError";
    this.provider = provider;
    this.status = status;
    this.detail = detail;
  }
}

async function providerError(
  provider: OffersProvider,
  response: Response,
  apiKey: string,
): Promise<SearchProviderError> {
  let body = "";
  try {
    body = await response.text();
  } catch {
    // Corpo ilegível: o status sozinho já orienta o diagnóstico.
  }
  return new SearchProviderError(provider, response.status, errorSample(body, apiKey));
}

// Descrição segura de um erro qualquer para o log: nome, mensagem e causa
// (código de rede, ex.: ENOTFOUND, ECONNRESET, timeout) — nunca a chave.
export function describeSearchError(error: unknown, apiKey = ""): string {
  if (error instanceof SearchProviderError) return error.message;
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    let causeText = "";
    if (cause instanceof Error) {
      const code = (cause as { code?: unknown }).code;
      causeText = ` (causa: ${cause.name}${typeof code === "string" ? ` ${code}` : ""}: ${cause.message})`;
    } else if (cause !== undefined && cause !== null) {
      causeText = ` (causa: ${String(cause)})`;
    }
    return errorSample(`${error.name}: ${error.message}${causeText}`, apiKey);
  }
  return errorSample(String(error), apiKey);
}

async function tavilySearch(apiKey: string, { query, domains }: SearchQuery): Promise<SearchResult[]> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      query,
      search_depth: "basic",
      max_results: 5,
      include_domains: domains,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw await providerError("tavily", response, apiKey);
  const data = (await response.json()) as {
    results?: { title?: string; url?: string; content?: string }[];
  };
  return (data.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: r.content }));
}

async function braveSearch(apiKey: string, query: string): Promise<SearchResult[]> {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("country", "BR");
  url.searchParams.set("search_lang", "pt-br");
  url.searchParams.set("count", "20");
  const response = await fetch(url, {
    headers: { "X-Subscription-Token": apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw await providerError("brave", response, apiKey);
  const data = (await response.json()) as {
    web?: { results?: { title?: string; url?: string; description?: string }[] };
  };
  return (data.web?.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: r.description }));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type OffersProvider = "tavily" | "brave";

// Prioridade: Tavily (gratuita, sem cartão) primeiro; Brave como
// alternativa; nenhuma chave = links de busca não verificados.
export function offersProvider(): OffersProvider | null {
  if (sanitizeApiKey(process.env.TAVILY_API_KEY)) return "tavily";
  if (sanitizeApiKey(process.env.BRAVE_SEARCH_API_KEY)) return "brave";
  return null;
}

function providerApiKey(provider: OffersProvider): string {
  return sanitizeApiKey(
    provider === "tavily" ? process.env.TAVILY_API_KEY : process.env.BRAVE_SEARCH_API_KEY,
  );
}

// Diagnóstico seguro para o log de subida: confirma se a chave carregou e
// se o formato é o esperado, sem expor nenhum trecho do valor.
export function offersKeyDiagnostic(): string {
  const provider = offersProvider();
  if (!provider) {
    return "sem TAVILY_API_KEY/BRAVE_SEARCH_API_KEY: aba Onde comprar mostra links de busca não verificados.";
  }
  const raw =
    provider === "tavily" ? process.env.TAVILY_API_KEY! : process.env.BRAVE_SEARCH_API_KEY!;
  const key = providerApiKey(provider);
  const format =
    provider === "tavily"
      ? `começa com tvly-: ${key.startsWith("tvly-") ? "sim" : "NÃO"}`
      : "formato livre (Brave)";
  const cleaned = raw !== key ? "; aspas/espaços removidos na leitura" : "";
  return `verificação de ofertas via ${provider}: chave presente (${format}, comprimento ${key.length}${cleaned}).`;
}

export function offersConfigured(): boolean {
  return offersProvider() !== null;
}

// Busca ofertas reais, grava no banco (substituindo as anteriores do
// perfume) e retorna o que foi encontrado. Lança erro se a chave não
// estiver configurada — quem chama decide o fallback honesto.
export async function checkOffersFor(db: Db, perfume: PerfumeLite): Promise<Offer[]> {
  const provider = offersProvider();
  if (!provider) throw new Error("Nenhuma chave de busca configurada (TAVILY_API_KEY ou BRAVE_SEARCH_API_KEY)");
  const apiKey = providerApiKey(provider);

  const base = `perfume ${perfume.brand} ${perfume.name} comprar preço Brasil`;
  const allDomains = STORES.flatMap((store) => store.domains);
  const queries: SearchQuery[] = [
    { query: `${base} Magalu Mercado Livre Amazon`, domains: allDomains },
    ...STORES.map((store) => ({ query: base, domains: store.domains })),
  ];
  const merged: SearchResult[] = [];
  const seenUrls = new Set<string>();
  let failures = 0;
  let lastError: unknown = null;
  for (const [index, searchQuery] of queries.entries()) {
    // A Brave aceita ~1 requisição/segundo no plano de entrada; a Tavily
    // basic também fica confortável nesse ritmo (4 buscas por perfume).
    if (index > 0) await sleep(1100);
    try {
      const results =
        provider === "tavily"
          ? await tavilySearch(apiKey, searchQuery)
          : await braveSearch(
              apiKey,
              searchQuery.domains.length === 1
                ? `${searchQuery.query} site:${searchQuery.domains[0]}`
                : searchQuery.query,
            );
      for (const result of results) {
        if (!result.url || seenUrls.has(result.url)) continue;
        seenUrls.add(result.url);
        merged.push(result);
      }
    } catch (error) {
      // Uma consulta falhando não invalida as outras; se TODAS falharem,
      // quem chama cai para os links não verificados (sem gravar nada).
      // O fallback é silencioso na interface, então o log é o único lugar
      // onde a causa aparece: provedor, status HTTP e amostra do erro, ou
      // nome/mensagem/causa do erro de rede. Nunca a chave nem headers.
      failures++;
      lastError = error;
      console.error(
        `[perfu.me] ofertas: busca ${index + 1}/${queries.length} via ${provider} falhou ` +
          `(perfume ${perfume.id}, domínios ${searchQuery.domains.join(",")}): ` +
          describeSearchError(error, apiKey),
      );
    }
  }
  if (failures === queries.length) {
    console.error(
      `[perfu.me] ofertas: todas as ${queries.length} buscas via ${provider} falharam ` +
        `(perfume ${perfume.id}); caindo para links não verificados. Último erro: ` +
        describeSearchError(lastError, apiKey),
    );
    throw lastError instanceof Error ? lastError : new Error("Busca de ofertas indisponível");
  }
  if (failures > 0) {
    console.error(
      `[perfu.me] ofertas: ${failures}/${queries.length} buscas via ${provider} falharam ` +
        `(perfume ${perfume.id}); seguindo com os resultados das demais.`,
    );
  }

  const now = new Date();
  const seenStores = new Set<string>();
  const offers: Offer[] = [];
  for (const candidate of merged) {
    if (!candidate.url || !isProductUrl(candidate.url)) continue;
    const store = storeOf(candidate.url);
    if (!store || seenStores.has(store)) continue;
    seenStores.add(store);
    offers.push({
      store,
      title: candidate.title ?? `${perfume.brand} ${perfume.name}`,
      price: priceFromSnippet(`${candidate.title ?? ""} ${candidate.snippet ?? ""}`),
      url: candidate.url,
      checkedAt: now.toISOString(),
      verified: true,
    });
  }

  await db.query("DELETE FROM offers WHERE perfume_id = $1", [perfume.id]);
  for (const offer of offers) {
    await db.query(
      "INSERT INTO offers (perfume_id, store, title, price, url, checked_at) VALUES ($1, $2, $3, $4, $5, $6)",
      [perfume.id, offer.store, offer.title, offer.price, offer.url, now],
    );
  }
  await db.query(
    `INSERT INTO offer_checks (perfume_id, checked_at) VALUES ($1, $2)
     ON CONFLICT (perfume_id) DO UPDATE SET checked_at = EXCLUDED.checked_at`,
    [perfume.id, now],
  );
  return offers;
}
