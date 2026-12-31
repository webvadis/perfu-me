// Mescla do resultado de "Verificar agora" com o que a ficha já mostra.
//
// A aba Onde comprar não pode depender só do refetch do detalhe depois da
// verificação: se o refetch atrasa ou falha, a tela fica com o estado
// anterior (links de busca e "ainda não verificamos") mesmo com ofertas
// já gravadas no servidor. O resultado da própria verificação é a fonte
// mais fresca e entra na tela/cache na hora; o refetch confirma depois.

export interface DisplayOffer {
  store: string;
  title: string;
  price: number | null;
  url: string;
  checkedAt: string;
  verified: boolean;
}

export interface CheckOffersResult {
  offers: DisplayOffer[];
  checkedAt: string;
  cached: boolean;
  verified: boolean;
}

const STORE_ORDER = ["Magalu", "Mercado Livre", "Amazon"];

// Retorna as ofertas para exibir após uma verificação bem-sucedida, ou
// null quando a verificação não aconteceu (verified=false: mantém o que
// a ficha já mostrava, sem fingir conferência).
export function mergeCheckedOffers(
  existing: DisplayOffer[],
  result: CheckOffersResult,
): DisplayOffer[] | null {
  if (!result.verified) return null;
  // Links de busca atuais ficam como base para as lojas sem oferta;
  // ofertas verificadas antigas saem (a verificação nova as substitui,
  // inclusive quando volta vazia).
  const byStore = new Map<string, DisplayOffer>();
  for (const offer of existing) {
    if (!offer.verified) byStore.set(offer.store, offer);
  }
  for (const offer of result.offers) {
    byStore.set(offer.store, offer);
  }
  return [...byStore.values()].sort(
    (a, b) => STORE_ORDER.indexOf(a.store) - STORE_ORDER.indexOf(b.store),
  );
}
