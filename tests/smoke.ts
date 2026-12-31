// Teste de fumaça ponta a ponta, sem tocar em nenhum banco real:
// sobe o servidor HTTP de verdade contra um Postgres embutido e
// descartável (PGlite, só devDependency) e exercita a API via fetch.
//
// Uso: bun run build && bun run test:smoke
// (precisa do cliente buildado para conferir a página inicial)

import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { createFetchHandler } from "../server/src/app";
import { migrate, type Db } from "../server/src/db";
import { CATALOG_LITE } from "../server/src/catalog-lite";

// Garante o modo "sem verificação de ofertas" e um CRON_SECRET conhecido.
delete process.env.BRAVE_SEARCH_API_KEY;
delete process.env.TAVILY_API_KEY;
process.env.CRON_SECRET = "segredo-de-teste";

const pg = new PGlite();
const db: Db = {
  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const result = await pg.query(sql, params as unknown[]);
    return result.rows as T[];
  },
};
await migrate(db);
// Idempotência: migrar de novo não pode quebrar.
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

async function action(name: string, args: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}/api/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(args ?? {}),
  });
  const data = (await response.json()) as { result?: any; error?: string };
  return { status: response.status, ...data };
}

const perfume = CATALOG_LITE[0]!;
check("catálogo lite tem perfumes", CATALOG_LITE.length === 1500, CATALOG_LITE.length);

// healthz e página inicial
const health = await fetch(`${base}/healthz`);
check("GET /healthz 200 ok", health.status === 200 && (await health.json()).ok === true);
const home = await fetch(`${base}/`);
const homeHtml = await home.text();
check("GET / serve o cliente buildado", home.status === 200 && homeHtml.includes("perfu.me"), home.status);
const spa = await fetch(`${base}/qualquer/rota`);
check("fallback SPA serve index.html", spa.status === 200 && (await spa.text()).includes("perfu.me"));
// URL própria por perfume: abrir /perfume/<slug> direto serve o HTML
// do app (a ficha é montada no cliente a partir do slug), e /healthz
// e /api continuam intocados (conferidos neste mesmo teste).
const perfumePage = await fetch(`${base}/perfume/natura-homem-essence`);
const perfumeHtml = await perfumePage.text();
check(
  "GET /perfume/<slug> serve o HTML do app",
  perfumePage.status === 200 && perfumeHtml.includes("perfu.me"),
  perfumePage.status,
);
const healthAfter = await fetch(`${base}/healthz`);
check("GET /healthz continua ok após a rota do perfume", healthAfter.status === 200 && (await healthAfter.json()).ok === true);
// Foto do frasco: o bundle precisa pedir a folha de sprite em
// /assets/folha-... com caminho ABSOLUTO. Sem a pasta, o fallback SPA
// devolve HTML e a caixa da foto fica em branco; com caminho relativo
// (./assets/...), na ficha /perfume/<slug> o navegador pediria
// /perfume/assets/... e quebraria do mesmo jeito. O HTML servido na
// rota do perfume também precisa referenciar bundle/CSS absolutos.
const bundlePath = homeHtml.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
const bundle = bundlePath ? await (await fetch(`${base}${bundlePath}`)).text() : "";
const sheetPath = bundle.match(/\/assets\/folha-\d+-[a-z0-9]+\.jpg/)?.[0];
const sheet = sheetPath ? await fetch(`${base}${sheetPath}`) : null;
check(
  "folha de sprite referenciada em /assets/ absoluto e servida como JPEG",
  !!sheetPath && sheet?.status === 200 && (sheet.headers.get("content-type") ?? "").includes("image"),
  { bundlePath, sheetPath, status: sheet?.status, type: sheet?.headers.get("content-type") },
);
check(
  "HTML da ficha referencia bundle absoluto (não ./assets)",
  perfumeHtml.includes('src="/assets/') && !perfumeHtml.includes('src="./assets/'),
  perfumeHtml.match(/<script[^>]*>/)?.[0],
);

// conta: criar, duplicar, login errado, login certo, me
const registered = await action("register", {
  name: "Teste Fumaça",
  email: "teste@exemplo.com",
  password: "senha-de-teste",
});
check("register cria conta e devolve token", registered.status === 200 && typeof registered.result?.token === "string", registered);
const token: string = registered.result.token;
check("register devolve usuário sem senha", registered.result.user.email === "teste@exemplo.com" && !("pass_hash" in registered.result.user));

const duplicate = await action("register", {
  name: "Outro",
  email: "teste@exemplo.com",
  password: "outra-senha",
});
check("register duplicado é recusado (409)", duplicate.status === 409, duplicate);

const badLogin = await action("login", { email: "teste@exemplo.com", password: "errada" });
check("login com senha errada é recusado (401)", badLogin.status === 401, badLogin);

const login = await action("login", { email: "teste@exemplo.com", password: "senha-de-teste" });
check("login correto devolve token", login.status === 200 && typeof login.result?.token === "string", login);

const me = await action("me", { token });
check("me reconhece a sessão", me.result?.user?.email === "teste@exemplo.com", me);
const meAnon = await action("me", {});
check("me sem token devolve null", meAnon.result?.user === null, meAnon);

// favorito
const fav = await action("setFavorite", { token, perfumeId: perfume.id, favorite: true });
check("setFavorite favorita", fav.result?.favorite === true, fav);
const favs = await action("myFavorites", { token });
check("myFavorites lista o favorito", favs.result?.perfumeIds?.includes(perfume.id), favs);
const unfav = await action("setFavorite", { token, perfumeId: perfume.id, favorite: false });
check("setFavorite desfavorita", unfav.result?.favorite === false, unfav);
const favNoAuth = await action("setFavorite", { token: "token-invalido-123", perfumeId: perfume.id, favorite: true });
check("favoritar sem sessão válida é recusado (401)", favNoAuth.status === 401, favNoAuth);

// voto (estrelas + desempenho) e estatísticas
const vote = await action("vote", {
  token,
  perfumeId: perfume.id,
  rating: 5,
  intensity: 4,
  projection: 3,
  longevity: 4,
});
check("vote registra avaliação e desempenho", vote.result?.ok === true, vote);
const stats = await action("perfumeStats", {});
const stat = stats.result?.stats?.find((s: any) => s.perfumeId === perfume.id);
check(
  "perfumeStats agrega médias",
  stat?.ratingAvg === 5 && stat?.intensityAvg === 4 && stat?.projectionAvg === 3 && stat?.longevityAvg === 4,
  stat,
);

// comentário: publicar, listar no detalhe, apagar o próprio
const comment = await action("addComment", { token, perfumeId: perfume.id, body: "Projeção ótima nas primeiras horas." });
check("addComment publica", typeof comment.result?.id === "number", comment);
const detail = await action("perfumeDetail", { perfumeId: perfume.id, token });
check(
  "perfumeDetail traz comentário, meu voto e stats",
  detail.result?.comments?.length === 1 &&
    detail.result?.myVote?.rating === 5 &&
    detail.result?.stats?.commentCount === 1,
  detail.result,
);
check(
  "perfumeDetail sem chave de busca: links não verificados, sem preço",
  detail.result?.offersVerified === false &&
    detail.result?.offers?.length === 3 &&
    detail.result.offers.every((o: any) => o.verified === false && o.price === null),
  detail.result?.offers,
);
const removed = await action("deleteComment", { token, commentId: comment.result.id });
check("deleteComment apaga o próprio comentário", removed.result?.ok === true, removed);

// ofertas sem chave: links de busca não verificados
const offers = await action("checkOffers", { perfumeId: perfume.id });
check(
  "checkOffers sem chave de busca devolve busca não verificada",
  offers.result?.verified === false &&
    offers.result?.offers?.length === 3 &&
    offers.result.offers.every((o: any) => o.verified === false && o.price === null && o.url.startsWith("https://")),
  offers.result,
);

// lote protegido por segredo
const batchNoSecret = await action("refreshOffersBatch", { limit: 2 });
check("refreshOffersBatch sem segredo é recusado (401)", batchNoSecret.status === 401, batchNoSecret);
const batchWrongSecret = await action("refreshOffersBatch", { limit: 2 }, { "x-cron-secret": "errado" });
check("refreshOffersBatch com segredo errado é recusado (401)", batchWrongSecret.status === 401, batchWrongSecret);
const batchNoKey = await action("refreshOffersBatch", { limit: 2 }, { "x-cron-secret": "segredo-de-teste" });
check(
  "refreshOffersBatch com segredo mas sem chave de busca avisa (503)",
  batchNoKey.status === 503,
  batchNoKey,
);

// validações e erros sem stack trace
const invalid = await action("register", { name: "X", email: "nao-e-email", password: "123" });
check("validação zod recusa dados inválidos (400)", invalid.status === 400 && typeof invalid.error === "string", invalid);
check("erro não vaza stack trace", !JSON.stringify(invalid).includes("at ") && !JSON.stringify(invalid).includes(".ts:"));
const unknown = await action("acaoQueNaoExiste", {});
check("ação desconhecida devolve 404", unknown.status === 404, unknown);

// logout encerra a sessão
const logout = await action("logout", { token });
check("logout ok", logout.result?.ok === true, logout);
const meAfter = await action("me", { token });
check("sessão encerrada não autentica mais", meAfter.result?.user === null, meAfter);

server.stop(true);
await pg.close();
console.log(`\n${passed} verificações passaram.`);
