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

// --- Relevância: título/URL precisam falar deste perfume -----------------
// A Tavily devolve com frequência páginas da loja que não são do perfume
// (categoria, outro produto, vitrine). Sem este filtro, afrouxar o padrão
// de URL aceitaria oferta errada; com ele, dá para aceitar páginas de
// produto com URL fora do padrão clássico sem inventar relação.

const GENERIC_TOKENS = new Set([
  "perfume", "perfumes", "colonia", "eau", "de", "do", "da", "dos", "das",
  "toilette", "parfum", "masculino", "feminino", "masculina", "feminina",
  "ml", "comprar", "preco", "oferta", "ofertas", "promocao", "original",
  "o", "a", "e", "the", "for", "men", "women", "man", "woman",
  // Preposições/artigos e termos de concentração/apresentação que aparecem
  // em qualquer ficha e não distinguem um perfume do outro.
  "pour", "homme", "femme", "le", "la", "les", "el", "il", "di", "du",
  "des", "au", "aux", "em", "com", "para", "por", "by", "in", "on",
  "edp", "edt", "edc", "spray", "vaporisateur",
]);

function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

// Volume ("100ml", "3.4oz" vira "3"+"4oz") não distingue perfume nenhum.
function isVolumeToken(token: string): boolean {
  return /^\d+(ml|oz|l)$/.test(token);
}

function tokensOf(text: string): string[] {
  return normalizeText(text)
    .split(/[^a-z0-9]+/)
    .filter(
      (token) => token.length >= 2 && !GENERIC_TOKENS.has(token) && !isVolumeToken(token),
    );
}

// Tokens crus do nome, sem descartar curtos/genéricos: só para o fallback
// de nomes que não têm nenhum token distintivo (ver relevanceOf).
function rawNameTokens(name: string): string[] {
  return [
    ...new Set(
      normalizeText(name)
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 1 && !isVolumeToken(token)),
    ),
  ];
}

interface Relevance {
  nameHits: number;
  brandHits: number;
  score: number;
  relevant: boolean;
}

// --- Produto errado da mesma linha --------------------------------------
// Nome certo não basta: as linhas de perfume vendem shower gel, sabonete,
// pós-barba etc. com o mesmo nome. Caso real (31/12/2026): reverificando
// o Natura Homem Essence, o Mercado Livre casou com "Natura Homem
// Essence Showergel Cabelo Barba Rosto Corpo 100g" a R$ 31,90 — não é o
// perfume. Título/URL que indique outro tipo de produto é rejeitado,
// mesmo com o nome inteiro presente.
//
// Decisões de borda:
// - "Desodorante colônia" É perfume no Brasil (ex.: Malbec Desodorante
//   Colônia) e continua aceito. "Desodorante" só é rejeitado quando vem
//   com aerossol/antitranspirante/roll-on/creme, ou sem colônia/perfume
//   no título/URL (aí é desodorante corporal, não frasco).
// - Kit/coffret/combo só é rejeitado quando o título indica outro item
//   junto ("kit perfume + sabonete", "coffret com hidratante"): o preço
//   não é o do frasco. "Kit" ambíguo sozinho ("Kit Perfume X 100ml",
//   comum para embalagem presenteável do frasco só) continua aceito,
//   porque rejeitar perderia oferta legítima sem evidência de outro item.
const WRONG_PRODUCT_PATTERNS: RegExp[] = [
  /\bshower\s?gel\b/,
  /\bgel de banho\b/,
  /\bsabonete\b/,
  /\bshampoo\b/,
  /\bxampu\b/,
  /\bcondicionador\b/,
  /\bpos[-\s]?barba\b/,
  /\baftershave\b/,
  /\bbalm\b/,
  /\bcreme de barbear\b/,
  /\bespuma de barbear\b/,
  /\b(?:creme|locao|hidratante|oleo|leite) corporal\b/,
  /\bbody splash\b/,
  /\bsplash corporal\b/,
  /\bvela\b/,
  /\bdifusor\b/,
  /\brefil de ambiente\b/,
  /\baromatizador de ambiente\b/,
];

const KIT_OTHER_ITEM =
  /\b(?:sabonete|shower\s?gel|gel de banho|shampoo|xampu|condicionador|pos[-\s]?barba|aftershave|balm|hidratante|locao|creme|desodorante|necessaire|toalha|vela|difusor)\b|\+/;

function isWrongProductType(perfume: PerfumeLite, title: string, pathname: string): boolean {
  const text = normalizeText(`${title} ${pathname.replace(/[/_-]+/g, " ")}`);
  const nameText = normalizeText(perfume.name);
  for (const pattern of WRONG_PRODUCT_PATTERNS) {
    // Se o termo faz parte do nome do perfume, não é produto errado.
    if (pattern.test(text) && !pattern.test(nameText)) return true;
  }
  if (/\bdesodorante\b/.test(text)) {
    const sprayOrCream = /\b(?:aerossol|aerosol|antitranspirante|roll[-\s]?on|creme)\b/.test(text);
    const isFragrance = /\b(?:colonia|perfume|parfum|eau)\b/.test(text);
    if (sprayOrCream || !isFragrance) return true;
  }
  if (/\b(?:kit|coffret|combo)\b/.test(text) && KIT_OTHER_ITEM.test(text)) return true;
  return false;
}

function relevanceOf(perfume: PerfumeLite, title: string, pathname: string): Relevance {
  const haystackText = `${title} ${pathname.replace(/[/_-]+/g, " ")}`;
  const haystack = new Set(tokensOf(haystackText));
  const nameTokens = [...new Set(tokensOf(perfume.name))];
  const brandTokens = [...new Set(tokensOf(perfume.brand))];
  const nameHits = nameTokens.filter((token) => haystack.has(token)).length;
  const brandHits = brandTokens.filter((token) => haystack.has(token)).length;
  // Regra apertada: marca + "perfume/colônia" NÃO bastam — isso aceitava
  // outro perfume da mesma marca (ex.: buscando o Natura Kaiak, entrava o
  // "Essencial Tradicional" do Magalu). E um token distintivo só também
  // não basta quando o nome tem mais: buscando o "Malbec X", o "x" era
  // descartado por curto e entravam o "Malbec Icon" e o Malbec clássico.
  // Agora:
  // - tokens curtos/numéricos distintivos do nome (x, 5, y, 212...) são
  //   obrigatórios no título ou na URL;
  // - com 1 ou 2 tokens distintivos, todos são obrigatórios ("Malbec
  //   Icon" não aceita título só "Malbec", e vice-versa);
  // - com 3+ tokens distintivos, todos menos um (a loja pode omitir uma
  //   palavra de nome longo, ex.: "Flower by Kenzo La Récolte
  //   Parisienne"), mas os curtos/numéricos continuam obrigatórios.
  // Variantes que contêm o nome inteiro ("Kaiak Urbe" para o Kaiak, que
  // tem um token só) continuam aceitas.
  const rawHaystack = new Set(
    normalizeText(haystackText)
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 1),
  );
  const shortTokens = rawNameTokens(perfume.name).filter(
    (token) =>
      !GENERIC_TOKENS.has(token) &&
      (token.length < 2 || /^\d+$/.test(token)),
  );
  const shortOk = shortTokens.every((token) => rawHaystack.has(token));
  // "No 5" também aparece como "Nº 5"/"N°5" nas lojas: o token "no"
  // conta como presente se o título/URL traz "n" ou "numero".
  const effectiveNameHits =
    nameTokens.includes("no") &&
    !haystack.has("no") &&
    (rawHaystack.has("n") || rawHaystack.has("numero"))
      ? nameHits + 1
      : nameHits;
  const requiredNameHits =
    nameTokens.length <= 2 ? nameTokens.length : nameTokens.length - 1;
  let relevant =
    nameTokens.length > 0 && effectiveNameHits >= requiredNameHits && shortOk;
  if (nameTokens.length === 0) {
    // Fallback: nome genérico/curto demais, sem token distintivo — ex.:
    // "Pour Homme" (Versace), "Y" (YSL), "Man" (Bvlgari).
    // Exige TODOS os tokens crus do nome no título/URL E a marca junto;
    // marca sozinha continua não bastando.
    const rawTokens = rawNameTokens(perfume.name);
    relevant =
      rawTokens.length > 0 &&
      rawTokens.every((token) => rawHaystack.has(token)) &&
      brandHits > 0;
  }
  // Outro produto da linha (shower gel, sabonete, aerossol...) nunca é
  // oferta do perfume, mesmo com o nome certo no título.
  if (relevant && isWrongProductType(perfume, title, pathname)) relevant = false;
  return { nameHits, brandHits, score: nameHits * 3 + brandHits, relevant };
}

// --- Classificação da página ----------------------------------------------
// "product": URL clássica de produto da loja.
// "page": página específica e relevante, fora do padrão clássico
//         (fallback, só entra se não houver "product" na loja).
// null: busca/listagem/categoria/home ou página sem relação — rejeitada.

type PageKind = "product" | "page";

const LISTING_SEGMENTS = new Set([
  "busca", "search", "s", "categoria", "categorias", "departamento",
  "departamentos", "selecao", "vitrine", "loja", "lojas", "stores",
  "store", "b", "l", "ofertas", "promocoes", "mais-vendidos",
  "resultados", "listagem", "catalogo",
  // Review/avaliação não é página de compra, nem do perfume certo.
  "review", "reviews", "avaliacao", "avaliacoes",
]);

function classifyPage(store: string, url: URL): PageKind | null {
  const host = url.hostname;
  const path = url.pathname.toLowerCase();
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return null; // home da loja
  if (host.startsWith("lista.")) return null; // listagem do Mercado Livre
  if (segments.some((segment) => LISTING_SEGMENTS.has(segment))) return null;
  // Busca disfarçada: /s?k=..., ?q=... em caminho curto/genérico.
  if (url.searchParams.has("k") || url.searchParams.has("search")) return null;

  const isProduct =
    store === "Magalu"
      ? segments.includes("p") ||
        segments.includes("produto") ||
        segments.some((segment) => /^\d{6,}$/.test(segment))
      : store === "Amazon"
        ? /\/(dp|gp\/product|gp\/aw\/d)\/[a-z0-9]{10}/i.test(path) ||
          segments.includes("dp")
        : /mlb-?\d+/i.test(path) || segments.includes("p") || host.startsWith("produto.");
  if (isProduct) return "product";

  // Fallback: slug específico (várias palavras) sugere página de um item,
  // não vitrine. A relevância ao perfume é exigida por quem chama.
  const slugWords = segments.join("-").split("-").filter((word) => word.length >= 3);
  return slugWords.length >= 3 ? "page" : null;
}

export interface OffersDiagnostic {
  totalResults: number;
  acceptedByStore: Record<string, number>;
  rejectedSample: string[];
}

interface Candidate {
  store: string;
  kind: PageKind;
  relevance: Relevance;
  price: number | null;
  result: SearchResult;
  index: number;
}

// Seleção pura (testável sem rede/banco): 1 oferta por loja, preferindo
// URL de produto, depois preço no trecho, depois relevância e ordem.
export function selectOffers(
  perfume: PerfumeLite,
  results: SearchResult[],
  now: Date,
): { offers: Offer[]; diagnostic: OffersDiagnostic } {
  const acceptedByStore: Record<string, number> = Object.fromEntries(
    STORES.map((store) => [store.label, 0]),
  );
  const rejected: string[] = [];
  const candidates: Candidate[] = [];

  results.forEach((result, index) => {
    if (!result.url) return;
    const store = storeOf(result.url);
    let parsed: URL | null = null;
    try {
      parsed = new URL(result.url);
    } catch {
      parsed = null;
    }
    const kind = store && parsed ? classifyPage(store, parsed) : null;
    const relevance =
      store && parsed ? relevanceOf(perfume, result.title ?? "", parsed.pathname) : null;
    if (!store || !parsed || !kind || !relevance?.relevant) {
      if (parsed) {
        // Amostra segura para diagnóstico: host + caminho, sem query.
        const sample = `${parsed.hostname}${parsed.pathname}`.slice(0, 120);
        if (!rejected.includes(sample)) rejected.push(sample);
      }
      return;
    }
    acceptedByStore[store] = (acceptedByStore[store] ?? 0) + 1;
    candidates.push({
      store,
      kind,
      relevance,
      price: priceFromSnippet(`${result.title ?? ""} ${result.snippet ?? ""}`),
      result,
      index,
    });
  });

  const offers: Offer[] = [];
  for (const store of STORES) {
    const mine = candidates
      .filter((candidate) => candidate.store === store.label)
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "product" ? -1 : 1;
        if ((a.price !== null) !== (b.price !== null)) return a.price !== null ? -1 : 1;
        if (a.relevance.score !== b.relevance.score) return b.relevance.score - a.relevance.score;
        return a.index - b.index;
      });
    const best = mine[0];
    if (!best?.result.url) continue;
    offers.push({
      store: store.label,
      // Título/URL vêm da API de busca: caracteres de controle (em
      // especial NUL) fazem o Postgres recusar o INSERT depois do log
      // de "ofertas selecionadas", e a oferta some sem aparecer.
      title: displayTitle(perfume, store.label, best.result),
      price: best.price !== null && Number.isFinite(best.price) ? best.price : null,
      url: cleanText(best.result.url),
      checkedAt: now.toISOString(),
      verified: true,
    });
  }

  return {
    offers,
    diagnostic: {
      totalResults: results.length,
      acceptedByStore,
      rejectedSample: rejected.slice(0, 8),
    },
  };
}

// Título exibido da oferta: o resultado da busca às vezes vem sem título
// aproveitável e a interface mostrava a própria URL (relato real,
// 31/12/2026: Mercado Livre do Natura Homem Essence). Título vazio,
// igual à URL, com cara de URL ou sem letras vira título legível
// derivado do slug do caminho; se o slug não ajudar, "<marca> <nome>
// na <loja>". Título normal é preservado como veio.
export function displayTitle(
  perfume: PerfumeLite,
  storeLabel: string,
  result: SearchResult,
): string {
  const title = cleanText(result.title ?? "");
  const url = cleanText(result.url ?? "");
  const looksLikeUrl =
    title === url || /^https?:\/\//i.test(title) || title.includes("://");
  if (title && !looksLikeUrl && /[a-zà-ÿ]/i.test(title)) return title;

  let pathname = "";
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = "";
  }
  const segments = pathname
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .filter(Boolean);
  // Segmento do slug: o mais longo com hífens e letras, fora códigos
  // (MLB123, ASIN, numéricos) e palavras de rota.
  const slug = segments
    .filter(
      (segment) =>
        /[a-zà-ÿ]/i.test(segment) &&
        segment.includes("-") &&
        !/^(p|produto|produtos|dp|gp|item)$/i.test(segment),
    )
    .sort((a, b) => b.length - a.length)[0];
  const words = (slug ?? "")
    .split("-")
    .filter(
      (word) =>
        word &&
        !/^mlb\d+$/i.test(word) &&
        !/^\d{6,}$/.test(word) &&
        !(/^[a-z0-9]{10}$/i.test(word) && /\d/.test(word)),
    )
    .map((word) =>
      /^(ml|oz|l)$/i.test(word)
        ? word.toLowerCase()
        : word.charAt(0).toUpperCase() + word.slice(1),
    );
  if (words.length >= 2 && words.some((word) => /[a-zà-ÿ]/i.test(word))) {
    return words.join(" ");
  }
  return `${perfume.brand} ${perfume.name} na ${storeLabel}`;
}

function cleanText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

// Preço só quando o trecho mostra um valor claro em reais; sem chute.
// Preço errado é pior que nenhum preço (relato real, 31/12/2026: o site
// mostrou R$ 84,90 num produto de R$ 129,90 — a regex antiga pegava o
// PRIMEIRO "R$" do título+trecho, que pode ser parcela, preço no Pix,
// frasco menor, frete ou valor de outro produto citado no trecho).
//
// Regra conservadora, por candidato "R$ ..." classificado pelo contexto:
// - Ignora parcela ("3x de R$...", "em até 3x de R$...", "R$.../mês"),
//   frete/entrega, valor de desconto/cupom/cashback, "a partir de R$..."
//   (preço inicial, pode ser da menor variante) e preço colado em
//   refil/miniatura/decant/amostra ou em volume menor que outro volume
//   citado no texto (ex.: título 100ml, trecho "30ml por R$ 84,90").
// - "de R$ 129,90 por R$ 84,90": o "de" é preço antigo e sai; vale o
//   "por". Mas se o trecho também traz o preço cheio (cartão/à vista/
//   "em até Nx" depois do valor), o cheio vence o preço no Pix — a
//   interface não rotula "no Pix", então exibir o Pix como se fosse o
//   preço gera exatamente o relato acima. Pix sozinho no trecho, sem
//   preço cheio para comparar, continua valendo (é o preço pagável).
// - Sobrando um único valor distinto, ele é o preço. Sobrando vários
//   valores distintos sem contexto que explique a diferença, devolve
//   null: a oferta aparece sem preço e a conferência é na loja.
interface PriceCandidate {
  value: number;
  pix: boolean;
  old: boolean;
  strong: boolean;
  volumeMl: number | null;
}

// Minúsculas sem acento, preservando o comprimento (índices alinhados
// com o texto original, para recortar o contexto de cada candidato).
function foldText(text: string): string {
  return [...text]
    .map((char) => char.normalize("NFD")[0]?.toLowerCase() ?? char)
    .join("");
}

export function priceFromSnippet(text: string): number | null {
  const folded = foldText(text);
  const volumes = [...folded.matchAll(/(\d+(?:[.,]\d+)?)\s*ml\b/g)].map((m) =>
    Number(m[1]!.replace(",", ".")),
  );
  const maxVolume = volumes.length > 0 ? Math.max(...volumes) : null;

  const candidates: PriceCandidate[] = [];
  const pricePattern = /r\$\s?(\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:,\d{2})?)/g;
  for (const match of folded.matchAll(pricePattern)) {
    const value = Number(match[1]!.replace(/\./g, "").replace(",", "."));
    // Abaixo de R$ 10 não é preço de perfume: é frete, cupom ou troco
    // que escapou da classificação de contexto.
    if (!Number.isFinite(value) || value < 10) continue;
    const start = match.index;
    const end = start + match[0].length;
    // Contexto recortado no preço vizinho: o "no Pix" do valor anterior
    // não pode contaminar este, nem o "3x de" do próximo.
    let before = folded.slice(Math.max(0, start - 56), start);
    const prevPrice = before.lastIndexOf("r$");
    if (prevPrice >= 0) before = before.slice(prevPrice + 2);
    let after = folded.slice(end, end + 56);
    const nextPrice = after.indexOf("r$");
    if (nextPrice >= 0) after = after.slice(0, nextPrice);

    const installment =
      /(?:em\s+ate\s+|ate\s+|em\s+)?\d{1,2}\s*x\s*(?:de\s*)?$/.test(before) ||
      /(?:parcela|parcelado|mensalidade)[^0-9]{0,16}$/.test(before) ||
      /^\s*(?:\/\s*mes|por\s+mes|ao\s+mes|mensais)\b/.test(after);
    const freight =
      /(?:frete|entrega)[^a-z0-9]{0,14}(?:de\s*)?$/.test(before) ||
      /^\s*(?:de\s+)?(?:frete|entrega)\b/.test(after);
    const discountAmount =
      /(?:desconto|cupom|cashback|economize|ganhe|bonus)[^0-9]{0,20}$/.test(before) ||
      /^\s*(?:de\s+)?(?:desconto|cashback|bonus|off)\b/.test(after);
    const startingPrice = /a\s+partir\s+de\s*$/.test(before);
    const smallVariant = /\b(?:refil|miniatura|decant|amostra)\b/.test(`${before} ${after}`);
    if (installment || freight || discountAmount || startingPrice || smallVariant) continue;

    // Volume colado neste preço (antes ou depois, o mais próximo:
    // "30ml R$ 84,90 | 100ml R$ 129,90" associa cada preço ao seu
    // volume, não ao do vizinho).
    let volumeMl: number | null = null;
    let volumeDistance = Infinity;
    for (const volumeMatch of before.matchAll(/(\d+(?:[.,]\d+)?)\s*ml\b/g)) {
      const distance = before.length - (volumeMatch.index + volumeMatch[0].length);
      if (distance < volumeDistance) {
        volumeDistance = distance;
        volumeMl = Number(volumeMatch[1]!.replace(",", "."));
      }
    }
    for (const volumeMatch of after.matchAll(/(\d+(?:[.,]\d+)?)\s*ml\b/g)) {
      const distance = volumeMatch.index;
      if (distance < volumeDistance) {
        volumeDistance = distance;
        volumeMl = Number(volumeMatch[1]!.replace(",", "."));
      }
    }
    // Preço do frasco menor quando o texto cita um volume maior: não é
    // o preço do produto da ficha.
    if (volumeMl !== null && maxVolume !== null && volumeMl < maxVolume) continue;

    const pix =
      /\b(?:no|via|pelo)\s+pix\b/.test(after.slice(0, 36)) ||
      /\bpix\b[^a-z0-9]{0,14}(?:por\s+|de\s+|:)?$/.test(before);
    const old =
      /(?:^|[\s(])(?:de|era|antes|preco\s+antigo)\s*:?\s*$/.test(before) &&
      !/(?:em\s+ate|ate|em)\s+\d{1,2}\s*x\s*de\s*$/.test(before);
    const strong =
      /\bpor\s+(?:apenas\s+)?$/.test(before) ||
      /\b(?:agora|pague|apenas)\s*:?\s*$/.test(before) ||
      /\b(?:no|pelo|via)\s+cartao\b/.test(after.slice(0, 36)) ||
      /\bcartao\b[^a-z0-9]{0,14}(?:por\s+|de\s+|:)?$/.test(before) ||
      /^\s*em\s+ate\s+\d{1,2}\s*x\b/.test(after) ||
      /\ba\s+vista\b/.test(`${before.slice(-24)} ${after.slice(0, 24)}`);
    candidates.push({ value, pix, old, strong, volumeMl });
  }
  if (candidates.length === 0) return null;

  // Preço antigo ("de/era/antes") sai quando há um preço atual menor
  // para comparar; sozinho, ele não prova preço nenhum.
  const current = candidates.filter((c) => !c.old);
  const pool = current.length > 0 ? current : [];
  if (pool.length === 0) return null;

  const distinct = [...new Set(pool.map((c) => c.value))];
  if (distinct.length === 1) return distinct[0]!;

  // Pix + preço cheio no mesmo trecho: vale o cheio (sem rótulo na
  // interface, o Pix exibido sozinho parece preço errado).
  const nonPix = [...new Set(pool.filter((c) => !c.pix).map((c) => c.value))];
  if (pool.some((c) => c.pix) && nonPix.length === 1) return nonPix[0]!;

  // Um único valor com contexto forte ("por", "agora", cartão, à vista)
  // e o resto explicado como Pix/antigo: vale o forte. Valor distinto
  // sem explicação (outro produto no trecho?) torna tudo ambíguo.
  const strongValues = [...new Set(pool.filter((c) => c.strong && !c.pix).map((c) => c.value))];
  const unexplained = pool.filter((c) => !c.strong && !c.pix);
  if (strongValues.length === 1 && unexplained.length === 0) return strongValues[0]!;

  return null;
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
      // basic = 1 crédito/busca (4 por verificação, ~250/mês no plano
      // gratuito). max_results não muda o custo: 10 resultados dão mais
      // chance de uma página de produto entre listagens/reviews.
      search_depth: "basic",
      max_results: 10,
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

// Consultas desenhadas para página de PRODUTO do perfume exato: nome e
// marca entre aspas (sem depender da ordem marca→nome do título da loja,
// ex.: "Malbec" "O Boticário"), termos de produto/preço em português e,
// na consulta por loja, o nome da loja além do include_domains. A versão
// anterior ("perfume <marca> <nome> comprar preço Brasil") devolvia
// listagens, buscas, reviews e outros perfumes da marca (caso real:
// Lattafa Yara, 16 resultados únicos, 0 aceitos).
export function offerSearchQueries(perfume: PerfumeLite): SearchQuery[] {
  const name = perfume.name.trim();
  const brand = perfume.brand.trim();
  const exact = normalizeText(name).includes(normalizeText(brand))
    ? `"${name}"`
    : `"${name}" "${brand}"`;
  const base = `${exact} perfume produto preço comprar`;
  const allDomains = STORES.flatMap((store) => store.domains);
  return [
    { query: `${base} Magalu Mercado Livre Amazon`, domains: allDomains },
    ...STORES.map((store) => ({ query: `${base} ${store.label}`, domains: store.domains })),
  ];
}

// Busca ofertas reais, grava no banco (substituindo as anteriores do
// perfume) e retorna o que foi encontrado. Lança erro se a chave não
// estiver configurada — quem chama decide o fallback honesto.
export async function checkOffersFor(db: Db, perfume: PerfumeLite): Promise<Offer[]> {
  const provider = offersProvider();
  if (!provider) throw new Error("Nenhuma chave de busca configurada (TAVILY_API_KEY ou BRAVE_SEARCH_API_KEY)");
  const apiKey = providerApiKey(provider);

  const queries = offerSearchQueries(perfume);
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
  const { offers, diagnostic } = selectOffers(perfume, merged, now);
  // Diagnóstico de cada verificação: se voltar vazio, o log mostra quantos
  // resultados vieram, quantos passaram por loja e uma amostra dos
  // caminhos rejeitados (host + caminho, sem query string e sem a chave).
  const accepted = STORES.map(
    (store) => `${store.label}: ${diagnostic.acceptedByStore[store.label] ?? 0}`,
  ).join(", ");
  console.log(
    `[perfu.me] ofertas: verificação via ${provider} (perfume ${perfume.id}): ` +
      `${diagnostic.totalResults} resultado(s) único(s), aceitos por loja [${accepted}], ` +
      `${offers.length} oferta(s) selecionada(s).` +
      (offers.length === 0 && diagnostic.rejectedSample.length > 0
        ? ` Rejeitados (amostra): ${diagnostic.rejectedSample.join(" | ")}`
        : ""),
  );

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
