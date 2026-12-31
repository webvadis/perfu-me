// Testes da lógica de rotas (URL própria por perfume), sem rede:
// parse da URL, montagem do caminho e resolução do slug contra ids
// no formato real do catálogo.
//
// Uso: bun run test:routes

import { parseRoute, pathForRoute, perfumePath, resolveSlug } from "../client/src/routes";

let passed = 0;
function check(name: string, condition: boolean, extra?: unknown) {
  if (!condition) {
    console.error(`FALHOU: ${name}`, extra ?? "");
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${name}`);
}

const IDS = [
  "natura-homem-essence",
  "natura-homem",
  "o-boticario-malbec",
  "o-boticario-malbec-x",
  "lattafa-yara",
  "lattafa-yara-moi",
  "avon-essence",
  "jequiti-essence",
];

// caminho canônico
check("perfumePath monta /perfume/<slug>", perfumePath("natura-homem-essence") === "/perfume/natura-homem-essence");
check("pathForRoute catálogo é a raiz", pathForRoute({ kind: "catalog" }) === "/");
check("pathForRoute detalhe", pathForRoute({ kind: "detail", slug: "lattafa-yara" }) === "/perfume/lattafa-yara");

// parse
check("parse / é catálogo", parseRoute("/").kind === "catalog");
const detail = parseRoute("/perfume/natura-homem-essence");
check("parse /perfume/<slug> é detalhe", detail.kind === "detail" && detail.slug === "natura-homem-essence", detail);
const trailing = parseRoute("/perfume/natura-homem-essence/");
check("barra no fim é aceita", trailing.kind === "detail" && trailing.slug === "natura-homem-essence", trailing);
const upper = parseRoute("/Perfume/Natura-Homem-Essence");
check("caixa alta é normalizada", upper.kind === "detail" && upper.slug === "natura-homem-essence", upper);
check("parse /favoritos", parseRoute("/favoritos").kind === "favorites");
check("parse /comparar", parseRoute("/comparar").kind === "compare");
check("parse /conta", parseRoute("/conta").kind === "account");
check("rota desconhecida é not-found", parseRoute("/qualquer/coisa").kind === "not-found");
check("/perfume sem slug é not-found", parseRoute("/perfume").kind === "not-found");
check("/perfume/<a>/<b> é not-found", parseRoute("/perfume/a/b").kind === "not-found");

// resolução do slug
check("slug exato resolve", resolveSlug("natura-homem-essence", IDS) === "natura-homem-essence");
check(
  "sem a marca, sufixo único resolve para o canônico",
  resolveSlug("homem-essence", IDS) === "natura-homem-essence",
);
check("sufixo ambíguo não resolve", resolveSlug("essence", IDS) === null);
check("grafia errada não resolve", resolveSlug("homen-essence", IDS) === null);
check("slug inexistente não resolve", resolveSlug("nao-existe", IDS) === null);
check(
  "apelido único resolve para o clássico, não para a variante",
  resolveSlug("malbec", IDS) === "o-boticario-malbec" &&
    resolveSlug("malbec-x", IDS) === "o-boticario-malbec-x",
);

console.log(`\n${passed} verificações passaram.`);
