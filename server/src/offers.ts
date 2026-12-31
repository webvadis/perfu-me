// Verificação de ofertas no Magalu, Mercado Livre e Amazon.
//
// Dois modos, sempre honestos na interface:
// - Com BRAVE_SEARCH_API_KEY configurada: busca de verdade na Brave Search
//   API, filtra páginas de produto das três lojas e grava as ofertas com
//   data (preço só quando aparece claro no trecho do resultado).
// - Sem a chave: nada é verificado nem inventado — a aba mostra links de
//   busca nas lojas, marcados como "não verificado", sem preço.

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

interface BraveResult {
  title?: string;
  url?: string;
  description?: string;
}

async function braveSearch(apiKey: string, query: string): Promise<BraveResult[]> {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("country", "BR");
  url.searchParams.set("search_lang", "pt-br");
  url.searchParams.set("count", "20");
  const response = await fetch(url, {
    headers: { "X-Subscription-Token": apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Brave Search respondeu ${response.status}`);
  const data = (await response.json()) as { web?: { results?: BraveResult[] } };
  return data.web?.results ?? [];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function offersConfigured(): boolean {
  return Boolean(process.env.BRAVE_SEARCH_API_KEY?.trim());
}

// Busca ofertas reais, grava no banco (substituindo as anteriores do
// perfume) e retorna o que foi encontrado. Lança erro se a chave não
// estiver configurada — quem chama decide o fallback honesto.
export async function checkOffersFor(db: Db, perfume: PerfumeLite): Promise<Offer[]> {
  const apiKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (!apiKey) throw new Error("BRAVE_SEARCH_API_KEY não configurada");

  const queries = [
    `perfume ${perfume.brand} ${perfume.name} comprar preço Magalu Mercado Livre Amazon Brasil`,
    `perfume ${perfume.brand} ${perfume.name} site:amazon.com.br`,
    `perfume ${perfume.brand} ${perfume.name} site:magazineluiza.com.br`,
    `perfume ${perfume.brand} ${perfume.name} site:produto.mercadolivre.com.br`,
  ];
  const merged: BraveResult[] = [];
  const seenUrls = new Set<string>();
  for (const [index, query] of queries.entries()) {
    // O plano gratuito da Brave aceita ~1 requisição/segundo.
    if (index > 0) await sleep(1100);
    try {
      for (const result of await braveSearch(apiKey, query)) {
        if (!result.url || seenUrls.has(result.url)) continue;
        seenUrls.add(result.url);
        merged.push(result);
      }
    } catch {
      // Uma consulta falhando não invalida as outras.
    }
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
      price: priceFromSnippet(`${candidate.title ?? ""} ${candidate.description ?? ""}`),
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
