// Ações do perfu.me (contas, votos, comentários, favoritos, ofertas).
//
// Cada ação declara os schemas zod de entrada/saída e um handler que recebe
// o contexto ({ db, headers }) e os argumentos já validados. O cliente
// (client/src/api.ts) importa só os TIPOS daqui e chama POST /api/<ação>;
// o servidor (server/src/app.ts) valida, executa e responde em JSON.

import { z } from "zod";
import type { Db } from "./db";
import { CATALOG_LITE } from "./catalog-lite";
import { checkOffersFor, offersConfigured, searchLinksFor, type Offer } from "./offers";

export interface ActionContext {
  db: Db;
  headers: Headers;
}

export class ActionError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

interface ActionDef<ReqSchema extends z.ZodType, ResSchema extends z.ZodType> {
  request: ReqSchema;
  response: ResSchema;
  handler: (ctx: ActionContext, args: z.output<ReqSchema>) => Promise<z.output<ResSchema>>;
}

function defineAction<ReqSchema extends z.ZodType, ResSchema extends z.ZodType>(
  def: ActionDef<ReqSchema, ResSchema>,
): ActionDef<ReqSchema, ResSchema> {
  return def;
}

const perfumeId = z.string().min(1).max(120);
const tokenField = z.string().min(10).max(200);
const score = z.number().int().min(1).max(5).nullable().optional();

const userOut = z.object({ id: z.number(), name: z.string(), email: z.string() });
const statsOut = z.object({
  perfumeId: z.string(),
  ratingAvg: z.number().nullable(),
  ratingCount: z.number(),
  intensityAvg: z.number().nullable(),
  intensityCount: z.number(),
  projectionAvg: z.number().nullable(),
  projectionCount: z.number(),
  longevityAvg: z.number().nullable(),
  longevityCount: z.number(),
  commentCount: z.number(),
});
const offerOut = z.object({
  store: z.string(),
  title: z.string(),
  price: z.number().nullable(),
  url: z.string(),
  checkedAt: z.string(),
  // false = link de busca na loja, sem verificação de preço/disponibilidade.
  verified: z.boolean(),
});

interface UserRow {
  id: number;
  name: string;
  email: string;
  pass_hash: string;
  salt: string;
}

interface VoteRow {
  perfume_id: string;
  rating: number | null;
  intensity: number | null;
  projection: number | null;
  longevity: number | null;
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return hex(new Uint8Array(digest));
}

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const salt = Uint8Array.from(saltHex.match(/.{2}/g) ?? [], (h) => parseInt(h, 16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
    key,
    256,
  );
  return hex(new Uint8Array(bits));
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

async function createSession(db: Db, userId: number): Promise<string> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [
    await sha256(token),
    userId,
    new Date(Date.now() + 90 * 24 * 3600 * 1000),
  ]);
  return token;
}

async function requireUser(db: Db, token: string): Promise<UserRow> {
  const [session] = await db.query<{ user_id: number; expires_at: Date | string }>(
    "SELECT user_id::int AS user_id, expires_at FROM sessions WHERE token_hash = $1",
    [await sha256(token)],
  );
  if (!session || new Date(session.expires_at).getTime() < Date.now()) {
    throw new ActionError("Sua sessão expirou. Entre novamente para continuar.", 401);
  }
  const [user] = await db.query<UserRow>(
    "SELECT id::int AS id, name, email, pass_hash, salt FROM users WHERE id = $1",
    [session.user_id],
  );
  if (!user) throw new ActionError("Conta não encontrada. Entre novamente.", 401);
  return user;
}

async function optionalUser(db: Db, token: string | undefined): Promise<UserRow | null> {
  if (!token) return null;
  try {
    return await requireUser(db, token);
  } catch {
    return null;
  }
}

function aggregate(perfume: string, rows: VoteRow[], commentCount: number) {
  const avg = (pick: (r: VoteRow) => number | null) => {
    const vals = rows.map(pick).filter((v): v is number => v != null);
    return { avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, count: vals.length };
  };
  const rating = avg((r) => r.rating);
  const intensity = avg((r) => r.intensity);
  const projection = avg((r) => r.projection);
  const longevity = avg((r) => r.longevity);
  return {
    perfumeId: perfume,
    ratingAvg: rating.avg, ratingCount: rating.count,
    intensityAvg: intensity.avg, intensityCount: intensity.count,
    projectionAvg: projection.avg, projectionCount: projection.count,
    longevityAvg: longevity.avg, longevityCount: longevity.count,
    commentCount,
  };
}

async function storedOffers(db: Db, perfumeIdValue: string): Promise<Offer[]> {
  const rows = await db.query<{
    store: string;
    title: string;
    price: number | null;
    url: string;
    checked_at: Date | string;
  }>(
    "SELECT store, title, price, url, checked_at FROM offers WHERE perfume_id = $1 ORDER BY store ASC",
    [perfumeIdValue],
  );
  return rows.map((o) => ({
    store: o.store,
    title: o.title,
    // Preço não-finito gravado (NaN/Infinity) quebraria a validação da
    // resposta e derrubaria a ficha inteira; vira null (sem preço).
    price: o.price !== null && Number.isFinite(o.price) ? o.price : null,
    url: o.url,
    checkedAt: toIso(o.checked_at),
    verified: true,
  }));
}

export const Actions = {
  register: defineAction({
    request: z.object({
      name: z.string().trim().min(2).max(60),
      email: z.string().trim().toLowerCase().email().max(120),
      password: z.string().min(6).max(100),
    }),
    response: z.object({ token: z.string(), user: userOut }),
    async handler({ db }, args) {
      const [existing] = await db.query("SELECT id FROM users WHERE email = $1", [args.email]);
      if (existing) throw new ActionError("Já existe uma conta com esse e-mail. Tente entrar.", 409);
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      const [user] = await db.query<{ id: number; name: string; email: string }>(
        "INSERT INTO users (name, email, salt, pass_hash) VALUES ($1, $2, $3, $4) RETURNING id::int AS id, name, email",
        [args.name, args.email, salt, await hashPassword(args.password, salt)],
      );
      if (!user) throw new ActionError("Não foi possível criar a conta. Tente de novo.", 500);
      return { token: await createSession(db, user.id), user };
    },
  }),

  login: defineAction({
    request: z.object({
      email: z.string().trim().toLowerCase().email().max(120),
      password: z.string().min(1).max(100),
    }),
    response: z.object({ token: z.string(), user: userOut }),
    async handler({ db }, args) {
      const [user] = await db.query<UserRow>(
        "SELECT id::int AS id, name, email, pass_hash, salt FROM users WHERE email = $1",
        [args.email],
      );
      if (!user || (await hashPassword(args.password, user.salt)) !== user.pass_hash) {
        throw new ActionError("E-mail ou senha incorretos.", 401);
      }
      return {
        token: await createSession(db, user.id),
        user: { id: user.id, name: user.name, email: user.email },
      };
    },
  }),

  logout: defineAction({
    request: z.object({ token: tokenField }),
    response: z.object({ ok: z.boolean() }),
    async handler({ db }, args) {
      await db.query("DELETE FROM sessions WHERE token_hash = $1", [await sha256(args.token)]);
      return { ok: true };
    },
  }),

  me: defineAction({
    request: z.object({ token: tokenField.optional() }),
    response: z.object({ user: userOut.nullable() }),
    async handler({ db }, args) {
      const user = await optionalUser(db, args.token);
      return { user: user ? { id: user.id, name: user.name, email: user.email } : null };
    },
  }),

  perfumeStats: defineAction({
    request: z.object({}),
    response: z.object({ stats: z.array(statsOut) }),
    async handler({ db }) {
      const voteRows = await db.query<VoteRow>(
        "SELECT perfume_id, rating, intensity, projection, longevity FROM votes",
      );
      const commentRows = await db.query<{ perfume_id: string }>("SELECT perfume_id FROM comments");
      const byPerfume = new Map<string, VoteRow[]>();
      for (const row of voteRows) {
        const list = byPerfume.get(row.perfume_id) ?? [];
        list.push(row);
        byPerfume.set(row.perfume_id, list);
      }
      const commentCounts = new Map<string, number>();
      for (const row of commentRows) {
        commentCounts.set(row.perfume_id, (commentCounts.get(row.perfume_id) ?? 0) + 1);
      }
      const ids = new Set([...byPerfume.keys(), ...commentCounts.keys()]);
      return {
        stats: [...ids].map((id) => aggregate(id, byPerfume.get(id) ?? [], commentCounts.get(id) ?? 0)),
      };
    },
  }),

  perfumeDetail: defineAction({
    request: z.object({ perfumeId, token: tokenField.optional() }),
    response: z.object({
      stats: statsOut,
      myVote: z
        .object({
          rating: z.number().nullable(),
          intensity: z.number().nullable(),
          projection: z.number().nullable(),
          longevity: z.number().nullable(),
        })
        .nullable(),
      comments: z.array(
        z.object({
          id: z.number(),
          author: z.string(),
          authorId: z.number(),
          body: z.string(),
          createdAt: z.string(),
        }),
      ),
      offers: z.array(offerOut),
      offersCheckedAt: z.string().nullable(),
      // false quando a verificação automática não está configurada no
      // servidor (sem TAVILY_API_KEY nem BRAVE_SEARCH_API_KEY): as
      // "ofertas" são só links de busca nas lojas, sem preço conferido.
      offersVerified: z.boolean(),
    }),
    async handler({ db }, args) {
      const user = await optionalUser(db, args.token);
      const voteRows = await db.query<VoteRow & { user_id: number }>(
        "SELECT user_id::int AS user_id, perfume_id, rating, intensity, projection, longevity FROM votes WHERE perfume_id = $1",
        [args.perfumeId],
      );
      const commentRows = await db.query<{
        id: number;
        author: string;
        author_id: number;
        body: string;
        created_at: Date | string;
      }>(
        `SELECT c.id::int AS id, u.name AS author, c.user_id::int AS author_id, c.body, c.created_at
           FROM comments c
           JOIN users u ON u.id = c.user_id
          WHERE c.perfume_id = $1
          ORDER BY c.id DESC
          LIMIT 200`,
        [args.perfumeId],
      );
      const offers = await storedOffers(db, args.perfumeId);
      const [check] = await db.query<{ checked_at: Date | string }>(
        "SELECT checked_at FROM offer_checks WHERE perfume_id = $1",
        [args.perfumeId],
      );
      const perfume = CATALOG_LITE.find((p) => p.id === args.perfumeId);
      const mine = user ? voteRows.find((r) => r.user_id === user.id) : undefined;
      return {
        stats: aggregate(args.perfumeId, voteRows, commentRows.length),
        myVote: mine
          ? { rating: mine.rating, intensity: mine.intensity, projection: mine.projection, longevity: mine.longevity }
          : null,
        comments: commentRows.map((c) => ({
          id: c.id,
          author: c.author,
          authorId: c.author_id,
          body: c.body,
          createdAt: toIso(c.created_at),
        })),
        // Mescla por loja: oferta verificada gravada onde houver; nas
        // lojas sem oferta, link de busca marcado como não verificado
        // (nunca preço inventado). Assim reabrir a ficha mostra o que
        // está gravado sem esconder as demais lojas.
        offers: perfume
          ? searchLinksFor(perfume).map(
              (link) => offers.find((o) => o.store === link.store) ?? link,
            )
          : offers,
        offersCheckedAt: check ? toIso(check.checked_at) : null,
        offersVerified: offersConfigured(),
      };
    },
  }),

  vote: defineAction({
    request: z.object({
      token: tokenField,
      perfumeId,
      rating: score,
      intensity: score,
      projection: score,
      longevity: score,
    }),
    response: z.object({ ok: z.boolean() }),
    async handler({ db }, args) {
      const user = await requireUser(db, args.token);
      const [mine] = await db.query<VoteRow>(
        "SELECT perfume_id, rating, intensity, projection, longevity FROM votes WHERE user_id = $1 AND perfume_id = $2",
        [user.id, args.perfumeId],
      );
      const values = {
        rating: args.rating !== undefined ? args.rating : (mine?.rating ?? null),
        intensity: args.intensity !== undefined ? args.intensity : (mine?.intensity ?? null),
        projection: args.projection !== undefined ? args.projection : (mine?.projection ?? null),
        longevity: args.longevity !== undefined ? args.longevity : (mine?.longevity ?? null),
      };
      await db.query(
        `INSERT INTO votes (user_id, perfume_id, rating, intensity, projection, longevity, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (user_id, perfume_id) DO UPDATE SET
           rating = EXCLUDED.rating,
           intensity = EXCLUDED.intensity,
           projection = EXCLUDED.projection,
           longevity = EXCLUDED.longevity,
           updated_at = now()`,
        [user.id, args.perfumeId, values.rating, values.intensity, values.projection, values.longevity],
      );
      return { ok: true };
    },
  }),

  addComment: defineAction({
    request: z.object({ token: tokenField, perfumeId, body: z.string().trim().min(1).max(1000) }),
    response: z.object({ id: z.number() }),
    async handler({ db }, args) {
      const user = await requireUser(db, args.token);
      const [row] = await db.query<{ id: number }>(
        "INSERT INTO comments (user_id, perfume_id, body) VALUES ($1, $2, $3) RETURNING id::int AS id",
        [user.id, args.perfumeId, args.body],
      );
      if (!row) throw new ActionError("Não foi possível publicar o comentário.", 500);
      return { id: row.id };
    },
  }),

  deleteComment: defineAction({
    request: z.object({ token: tokenField, commentId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler({ db }, args) {
      const user = await requireUser(db, args.token);
      const [comment] = await db.query<{ user_id: number }>(
        "SELECT user_id::int AS user_id FROM comments WHERE id = $1",
        [args.commentId],
      );
      if (!comment || comment.user_id !== user.id) {
        throw new ActionError("Você só pode apagar os seus comentários.", 403);
      }
      await db.query("DELETE FROM comments WHERE id = $1", [args.commentId]);
      return { ok: true };
    },
  }),

  myFavorites: defineAction({
    request: z.object({ token: tokenField.optional() }),
    response: z.object({ perfumeIds: z.array(z.string()) }),
    async handler({ db }, args) {
      const user = await optionalUser(db, args.token);
      if (!user) return { perfumeIds: [] };
      const rows = await db.query<{ perfume_id: string }>(
        "SELECT perfume_id FROM favorites WHERE user_id = $1 ORDER BY id DESC",
        [user.id],
      );
      return { perfumeIds: rows.map((r) => r.perfume_id) };
    },
  }),

  setFavorite: defineAction({
    request: z.object({ token: tokenField, perfumeId, favorite: z.boolean() }),
    response: z.object({ perfumeId: z.string(), favorite: z.boolean() }),
    async handler({ db }, args) {
      const user = await requireUser(db, args.token);
      if (!CATALOG_LITE.some((p) => p.id === args.perfumeId)) {
        throw new ActionError("Perfume não encontrado no catálogo.", 404);
      }
      if (args.favorite) {
        await db.query(
          "INSERT INTO favorites (user_id, perfume_id) VALUES ($1, $2) ON CONFLICT (user_id, perfume_id) DO NOTHING",
          [user.id, args.perfumeId],
        );
      } else {
        await db.query("DELETE FROM favorites WHERE user_id = $1 AND perfume_id = $2", [
          user.id,
          args.perfumeId,
        ]);
      }
      return { perfumeId: args.perfumeId, favorite: args.favorite };
    },
  }),

  checkOffers: defineAction({
    request: z.object({ perfumeId }),
    response: z.object({
      offers: z.array(offerOut),
      checkedAt: z.string(),
      cached: z.boolean(),
      verified: z.boolean(),
    }),
    async handler({ db }, args) {
      const perfume = CATALOG_LITE.find((p) => p.id === args.perfumeId);
      if (!perfume) throw new ActionError("Perfume não encontrado no catálogo.", 404);
      if (!offersConfigured()) {
        // Sem chave de busca não há verificação: devolve os links de busca
        // marcados como não verificados, sem gravar nada como "conferido".
        return {
          offers: searchLinksFor(perfume),
          checkedAt: new Date().toISOString(),
          cached: false,
          verified: false,
        };
      }
      const [check] = await db.query<{ checked_at: Date | string }>(
        "SELECT checked_at FROM offer_checks WHERE perfume_id = $1",
        [args.perfumeId],
      );
      if (check) {
        const stored = await storedOffers(db, args.perfumeId);
        // Cache de 1h quando há oferta; verificação que voltou vazia só
        // segura 5 minutos, para uma nova tentativa (ex.: depois de
        // ajuste na extração) não ficar presa no resultado vazio.
        const cacheMs = stored.length > 0 ? 3600 * 1000 : 5 * 60 * 1000;
        if (Date.now() - new Date(check.checked_at).getTime() < cacheMs) {
          return {
            offers: stored,
            checkedAt: toIso(check.checked_at),
            cached: true,
            verified: true,
          };
        }
      }
      try {
        const offers = await checkOffersFor(db, perfume);
        return { offers, checkedAt: new Date().toISOString(), cached: false, verified: true };
      } catch {
        // API de busca indisponível (chave inválida, limite, rede): cai
        // para os links de busca não verificados, sem gravar oferta falsa
        // e sem quebrar a aba.
        return {
          offers: searchLinksFor(perfume),
          checkedAt: new Date().toISOString(),
          cached: false,
          verified: false,
        };
      }
    },
  }),

  refreshOffersBatch: defineAction({
    request: z.object({ limit: z.number().int().min(1).max(16).default(8) }),
    response: z.object({ checked: z.array(z.string()), failed: z.array(z.string()) }),
    async handler(ctx, args) {
      // Só quem tem o CRON_SECRET dispara a atualização em lote (ex.: um
      // agendador externo chamando POST /api/refreshOffersBatch com o
      // header x-cron-secret). Visitantes e contas do app usam
      // "Verificar agora" (checkOffers), um perfume por vez com cache.
      const secret = process.env.CRON_SECRET?.trim();
      const provided =
        ctx.headers.get("x-cron-secret") ??
        ctx.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
        "";
      if (!secret || provided !== secret) {
        throw new ActionError("A atualização em lote de ofertas exige o segredo do agendador (CRON_SECRET).", 401);
      }
      if (!offersConfigured()) {
        throw new ActionError("Nenhuma chave de busca configurada (TAVILY_API_KEY ou BRAVE_SEARCH_API_KEY): não há como verificar ofertas em lote.", 503);
      }
      const checks = await ctx.db.query<{ perfume_id: string; checked_at: Date | string }>(
        "SELECT perfume_id, checked_at FROM offer_checks",
      );
      const lastChecked = new Map(checks.map((c) => [c.perfume_id, new Date(c.checked_at).getTime()]));
      const queue = [...CATALOG_LITE]
        .sort((a, b) => (lastChecked.get(a.id) ?? 0) - (lastChecked.get(b.id) ?? 0))
        .slice(0, args.limit);
      const checked: string[] = [];
      const failed: string[] = [];
      for (const perfume of queue) {
        try {
          await checkOffersFor(ctx.db, perfume);
          checked.push(perfume.id);
        } catch {
          failed.push(perfume.id);
        }
      }
      return { checked, failed };
    },
  }),
};

export type Actions = typeof Actions;
