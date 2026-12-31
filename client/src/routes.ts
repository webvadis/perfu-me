// Rotas do perfu.me (URL própria por perfume).
//
// O slug canônico de cada perfume é o id já existente no catálogo
// (ex.: Natura Homem Essence -> /perfume/natura-homem-essence). Não há
// apelidos inventados por perfume; o único atalho é genérico: um slug
// sem a marca que case com exatamente um id do catálogo
// (/perfume/homem-essence) resolve para o canônico. Se casar com mais
// de um, não resolve — melhor "não encontrado" honesto que perfume errado.

export type Route =
  | { kind: "catalog" }
  | { kind: "detail"; slug: string }
  | { kind: "favorites" }
  | { kind: "compare" }
  | { kind: "account" }
  | { kind: "not-found"; path: string };

export function perfumePath(slug: string): string {
  return `/perfume/${encodeURIComponent(slug)}`;
}

export function pathForRoute(route: Route): string {
  switch (route.kind) {
    case "catalog":
      return "/";
    case "detail":
      return perfumePath(route.slug);
    case "favorites":
      return "/favoritos";
    case "compare":
      return "/comparar";
    case "account":
      return "/conta";
    case "not-found":
      return route.path;
  }
}

export function parseRoute(pathname: string): Route {
  // Normaliza: sem barra final (exceto raiz) e caixa baixa nos segmentos
  // fixos; o slug em si é resolvido contra o catálogo depois.
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (path === "/" || path === "") return { kind: "catalog" };
  const lower = path.toLowerCase();
  if (lower === "/favoritos") return { kind: "favorites" };
  if (lower === "/comparar") return { kind: "compare" };
  if (lower === "/conta") return { kind: "account" };
  const match = path.match(/^\/perfume\/([^/]+)$/i);
  if (match) {
    let slug = match[1]!;
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // Slug com escape inválido: usa como veio; não vai casar com nada.
    }
    return { kind: "detail", slug: slug.toLowerCase() };
  }
  return { kind: "not-found", path };
}

// Resolve o slug da URL para um id do catálogo: exato, ou sufixo único
// sem a marca. Devolve null quando não existe ou é ambíguo.
export function resolveSlug(slug: string, ids: readonly string[]): string | null {
  if (ids.includes(slug)) return slug;
  const suffix = `-${slug}`;
  const candidates = ids.filter((id) => id.endsWith(suffix));
  return candidates.length === 1 ? candidates[0]! : null;
}
