import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";
import { CATALOG_LITE } from "./catalog-lite";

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
});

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

async function createSession(ctx: Ctx, userId: number): Promise<string> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await ctx.db<typeof schema>().insert(schema.sessions).values({
    tokenHash: await sha256(token),
    userId,
    expiresAt: new Date(Date.now() + 90 * 24 * 3600 * 1000),
  });
  return token;
}

async function requireUser(ctx: Ctx, token: string) {
  const db = ctx.db<typeof schema>();
  const [session] = await db.select().from(schema.sessions).where(eq(schema.sessions.tokenHash, await sha256(token)));
  if (!session || session.expiresAt.getTime() < Date.now()) {
    throw new Error("Sua sessão expirou. Entre novamente para continuar.");
  }
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, session.userId));
  if (!user) throw new Error("Conta não encontrada. Entre novamente.");
  return user;
}

async function optionalUser(ctx: Ctx, token: string | undefined) {
  if (!token) return null;
  try {
    return await requireUser(ctx, token);
  } catch {
    return null;
  }
}

type VoteRow = typeof schema.votes.$inferSelect;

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

const STORES: { label: string; domains: string[] }[] = [
  { label: "Magalu", domains: ["magazineluiza.com.br"] },
  { label: "Mercado Livre", domains: ["mercadolivre.com.br"] },
  { label: "Amazon", domains: ["amazon.com.br"] },
];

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

async function checkOffersFor(ctx: Ctx, perfume: { id: string; name: string; brand: string }) {
  const db = ctx.db<typeof schema>();
  const searchSchema = z.object({
    results: z.array(
      z.object({
        title: z.string(),
        url: z.string().nullable(),
        snippet: z.string().nullable().optional(),
        is_index_page: z.boolean().optional(),
      }),
    ),
  });
  const queries = [
    `perfume ${perfume.brand} ${perfume.name} comprar preço Magalu Mercado Livre Amazon Brasil`,
    `perfume ${perfume.brand} ${perfume.name} site:amazon.com.br`,
    `perfume ${perfume.brand} ${perfume.name} site:magazineluiza.com.br`,
    `perfume ${perfume.brand} ${perfume.name} site:produto.mercadolivre.com.br`,
  ];
  const searches = await Promise.all(
    queries.map((q) =>
      ctx.tool
        .web_search(q, { language_code: "pt" })
        .then((r) => searchSchema.parse(r.content).results)
        .catch(() => []),
    ),
  );
  const seenUrls = new Set<string>();
  const merged = searches.flat().filter((r) => {
    if (!r.url || seenUrls.has(r.url)) return false;
    seenUrls.add(r.url);
    return true;
  });
  const candidates = merged
    .filter((r): r is typeof r & { url: string } => !!r.url && storeOf(r.url) != null && !r.is_index_page && isProductUrl(r.url))
    .slice(0, 12);

  // Extrai preço/disponibilidade dos trechos, sempre referenciando o resultado pelo índice:
  // a URL salva é a do resultado, nunca uma construída.
  let prices = new Map<number, number | null>();
  if (candidates.length) {
    try {
      const extracted = await ctx.inference.complete(
        `Estes são resultados de busca de ofertas do perfume "${perfume.brand} ${perfume.name}" em lojas brasileiras. ` +
          `Para cada resultado, informe o preço em reais (BRL) do frasco padrão quando o trecho mostrar um preço claro da oferta; ` +
          `se não houver preço claro, ou o trecho for de outro produto, responda null para esse índice.\n\n` +
          candidates.map((c, i) => `[${i}] ${c.title}\n${(c.snippet ?? "").slice(0, 600)}`).join("\n\n"),
        {
          schema: z.object({
            offers: z.array(z.object({ index: z.number().int(), priceBrl: z.number().positive().nullable() })),
          }),
        },
      );
      prices = new Map(extracted.offers.map((o) => [o.index, o.priceBrl]));
    } catch {
      prices = new Map();
    }
  }

  const now = new Date();
  const seenStores = new Set<string>();
  const rows: (typeof schema.offers.$inferInsert)[] = [];
  candidates.forEach((c, i) => {
    const store = storeOf(c.url);
    if (!store || seenStores.has(store)) return;
    seenStores.add(store);
    rows.push({
      perfumeId: perfume.id,
      store,
      title: c.title,
      price: prices.get(i) ?? null,
      url: c.url,
      checkedAt: now,
    });
  });

  await db.delete(schema.offers).where(eq(schema.offers.perfumeId, perfume.id));
  if (rows.length) await db.insert(schema.offers).values(rows);
  await db
    .insert(schema.offerChecks)
    .values({ perfumeId: perfume.id, checkedAt: now })
    .onConflictDoUpdate({ target: schema.offerChecks.perfumeId, set: { checkedAt: now } });
  return rows.map((r) => ({
    store: r.store,
    title: r.title,
    price: r.price ?? null,
    url: r.url,
    checkedAt: now.toISOString(),
  }));
}

export const Actions = {
  register: defineAction({
    description: "Cria uma conta de usuário para avaliar e comentar perfumes.",
    request: z.object({
      name: z.string().trim().min(2).max(60),
      email: z.string().trim().toLowerCase().email().max(120),
      password: z.string().min(6).max(100),
    }),
    response: z.object({ token: z.string(), user: userOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, args.email));
      if (existing) throw new Error("Já existe uma conta com esse e-mail. Tente entrar.");
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      const [user] = await db
        .insert(schema.users)
        .values({ name: args.name, email: args.email, salt, passHash: await hashPassword(args.password, salt) })
        .returning();
      if (!user) throw new Error("Não foi possível criar a conta. Tente de novo.");
      return { token: await createSession(ctx, user.id), user: { id: user.id, name: user.name, email: user.email } };
    },
  }),

  login: defineAction({
    description: "Entra numa conta existente de usuário.",
    request: z.object({
      email: z.string().trim().toLowerCase().email().max(120),
      password: z.string().min(1).max(100),
    }),
    response: z.object({ token: z.string(), user: userOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [user] = await db.select().from(schema.users).where(eq(schema.users.email, args.email));
      if (!user || (await hashPassword(args.password, user.salt)) !== user.passHash) {
        throw new Error("E-mail ou senha incorretos.");
      }
      return { token: await createSession(ctx, user.id), user: { id: user.id, name: user.name, email: user.email } };
    },
  }),

  logout: defineAction({
    description: "Encerra a sessão do usuário.",
    request: z.object({ token: tokenField }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().delete(schema.sessions).where(eq(schema.sessions.tokenHash, await sha256(args.token)));
      return { ok: true };
    },
  }),

  me: defineAction({
    description: "Retorna o usuário da sessão atual, se houver.",
    request: z.object({ token: tokenField.optional() }),
    response: z.object({ user: userOut.nullable() }),
    async handler(ctx, args) {
      const user = await optionalUser(ctx, args.token);
      return { user: user ? { id: user.id, name: user.name, email: user.email } : null };
    },
  }),

  perfumeStats: defineAction({
    description: "Médias de avaliação e desempenho votadas pelos usuários, por perfume.",
    request: z.object({}),
    response: z.object({ stats: z.array(statsOut) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const voteRows = await db.select().from(schema.votes);
      const commentRows = await db.select({ perfumeId: schema.comments.perfumeId }).from(schema.comments);
      const byPerfume = new Map<string, VoteRow[]>();
      for (const row of voteRows) {
        const list = byPerfume.get(row.perfumeId) ?? [];
        list.push(row);
        byPerfume.set(row.perfumeId, list);
      }
      const commentCounts = new Map<string, number>();
      for (const row of commentRows) commentCounts.set(row.perfumeId, (commentCounts.get(row.perfumeId) ?? 0) + 1);
      const ids = new Set([...byPerfume.keys(), ...commentCounts.keys()]);
      return {
        stats: [...ids].map((id) => aggregate(id, byPerfume.get(id) ?? [], commentCounts.get(id) ?? 0)),
      };
    },
  }),

  perfumeDetail: defineAction({
    description: "Votos, comentários e ofertas verificadas de um perfume.",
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
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await optionalUser(ctx, args.token);
      const voteRows = await db.select().from(schema.votes).where(eq(schema.votes.perfumeId, args.perfumeId));
      const commentRows = await db
        .select({
          id: schema.comments.id,
          author: schema.users.name,
          authorId: schema.comments.userId,
          body: schema.comments.body,
          createdAt: schema.comments.createdAt,
        })
        .from(schema.comments)
        .innerJoin(schema.users, eq(schema.users.id, schema.comments.userId))
        .where(eq(schema.comments.perfumeId, args.perfumeId))
        .orderBy(desc(schema.comments.id))
        .limit(200);
      const offerRows = await db
        .select()
        .from(schema.offers)
        .where(eq(schema.offers.perfumeId, args.perfumeId))
        .orderBy(asc(schema.offers.store));
      const [check] = await db
        .select()
        .from(schema.offerChecks)
        .where(eq(schema.offerChecks.perfumeId, args.perfumeId));
      const mine = user ? voteRows.find((r) => r.userId === user.id) : undefined;
      return {
        stats: aggregate(args.perfumeId, voteRows, commentRows.length),
        myVote: mine
          ? { rating: mine.rating, intensity: mine.intensity, projection: mine.projection, longevity: mine.longevity }
          : null,
        comments: commentRows.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
        offers: offerRows.map((o) => ({
          store: o.store, title: o.title, price: o.price, url: o.url, checkedAt: o.checkedAt.toISOString(),
        })),
        offersCheckedAt: check ? check.checkedAt.toISOString() : null,
      };
    },
  }),

  vote: defineAction({
    description: "Registra ou atualiza o voto do usuário num perfume (nota, intensidade, projeção, duração).",
    request: z.object({
      token: tokenField,
      perfumeId,
      rating: score,
      intensity: score,
      projection: score,
      longevity: score,
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const [mine] = await db
        .select()
        .from(schema.votes)
        .where(and(eq(schema.votes.userId, user.id), eq(schema.votes.perfumeId, args.perfumeId)));
      const values = {
        rating: args.rating !== undefined ? args.rating : (mine?.rating ?? null),
        intensity: args.intensity !== undefined ? args.intensity : (mine?.intensity ?? null),
        projection: args.projection !== undefined ? args.projection : (mine?.projection ?? null),
        longevity: args.longevity !== undefined ? args.longevity : (mine?.longevity ?? null),
        updatedAt: new Date(),
      };
      if (mine) {
        await db.update(schema.votes).set(values).where(eq(schema.votes.id, mine.id));
      } else {
        await db.insert(schema.votes).values({ userId: user.id, perfumeId: args.perfumeId, ...values });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addComment: defineAction({
    description: "Publica um comentário do usuário num perfume.",
    request: z.object({ token: tokenField, perfumeId, body: z.string().trim().min(1).max(1000) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      const [row] = await ctx
        .db<typeof schema>()
        .insert(schema.comments)
        .values({ userId: user.id, perfumeId: args.perfumeId, body: args.body })
        .returning();
      if (!row) throw new Error("Não foi possível publicar o comentário.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteComment: defineAction({
    description: "Apaga um comentário do próprio usuário.",
    request: z.object({ token: tokenField, commentId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const [comment] = await db.select().from(schema.comments).where(eq(schema.comments.id, args.commentId));
      if (!comment || comment.userId !== user.id) throw new Error("Você só pode apagar os seus comentários.");
      await db.delete(schema.comments).where(eq(schema.comments.id, args.commentId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  myFavorites: defineAction({
    description: "Lista os perfumes favoritados pelo usuário da sessão, do mais recente para o mais antigo.",
    request: z.object({ token: tokenField.optional() }),
    response: z.object({ perfumeIds: z.array(z.string()) }),
    async handler(ctx, args) {
      const user = await optionalUser(ctx, args.token);
      if (!user) return { perfumeIds: [] };
      const rows = await ctx
        .db<typeof schema>()
        .select({ perfumeId: schema.favorites.perfumeId })
        .from(schema.favorites)
        .where(eq(schema.favorites.userId, user.id))
        .orderBy(desc(schema.favorites.id));
      return { perfumeIds: rows.map((r) => r.perfumeId) };
    },
  }),

  setFavorite: defineAction({
    description: "Favorita ou desfavorita um perfume na conta do usuário.",
    request: z.object({ token: tokenField, perfumeId, favorite: z.boolean() }),
    response: z.object({ perfumeId: z.string(), favorite: z.boolean() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      if (!CATALOG_LITE.some((p) => p.id === args.perfumeId)) {
        throw new Error("Perfume não encontrado no catálogo.");
      }
      const db = ctx.db<typeof schema>();
      if (args.favorite) {
        await db
          .insert(schema.favorites)
          .values({ userId: user.id, perfumeId: args.perfumeId })
          .onConflictDoNothing();
      } else {
        await db
          .delete(schema.favorites)
          .where(and(eq(schema.favorites.userId, user.id), eq(schema.favorites.perfumeId, args.perfumeId)));
      }
      ctx.invalidateQueries();
      return { perfumeId: args.perfumeId, favorite: args.favorite };
    },
  }),

  checkOffers: defineAction({
    description: "Verifica agora a disponibilidade e o preço de um perfume no Magalu, Mercado Livre e Amazon.",
    request: z.object({ perfumeId }),
    response: z.object({ offers: z.array(offerOut), checkedAt: z.string(), cached: z.boolean() }),
    async handler(ctx, args) {
      const perfume = CATALOG_LITE.find((p) => p.id === args.perfumeId);
      if (!perfume) throw new Error("Perfume não encontrado no catálogo.");
      const db = ctx.db<typeof schema>();
      const [check] = await db
        .select()
        .from(schema.offerChecks)
        .where(eq(schema.offerChecks.perfumeId, args.perfumeId));
      if (check && Date.now() - check.checkedAt.getTime() < 3600 * 1000) {
        const rows = await db.select().from(schema.offers).where(eq(schema.offers.perfumeId, args.perfumeId));
        return {
          offers: rows.map((o) => ({
            store: o.store, title: o.title, price: o.price, url: o.url, checkedAt: o.checkedAt.toISOString(),
          })),
          checkedAt: check.checkedAt.toISOString(),
          cached: true,
        };
      }
      const offers = await checkOffersFor(ctx, perfume);
      ctx.invalidateQueries();
      return { offers, checkedAt: new Date().toISOString(), cached: false };
    },
  }),

  refreshOffersBatch: defineAction({
    description: "Atualização diária: verifica preços e disponibilidade dos perfumes há mais tempo sem verificação.",
    request: z.object({ limit: z.number().int().min(1).max(16).default(8) }),
    response: z.object({ checked: z.array(z.string()), failed: z.array(z.string()) }),
    async handler(ctx, args) {
      // Só o agendamento diário do dono pode disparar a atualização em lote.
      // Visitantes, contas do app e chamadas manuais usam "Verificar agora"
      // (checkOffers), que verifica um perfume por vez com cache de 1 hora.
      const viewer = ctx.viewer;
      if (!viewer || viewer.source !== "local" || !viewer.isOwner || viewer.delegate !== "schedule") {
        throw new Error("A atualização diária de ofertas roda apenas pelo agendamento do perfu.me.");
      }
      const db = ctx.db<typeof schema>();
      const checks = await db.select().from(schema.offerChecks);
      const lastChecked = new Map(checks.map((c) => [c.perfumeId, c.checkedAt.getTime()]));
      const queue = [...CATALOG_LITE]
        .sort((a, b) => (lastChecked.get(a.id) ?? 0) - (lastChecked.get(b.id) ?? 0))
        .slice(0, args.limit);
      const checked: string[] = [];
      const failed: string[] = [];
      for (const perfume of queue) {
        try {
          await checkOffersFor(ctx, perfume);
          checked.push(perfume.id);
        } catch {
          failed.push(perfume.id);
        }
      }
      ctx.invalidateQueries();
      return { checked, failed };
    },
  }),
} satisfies ActionsModule;
