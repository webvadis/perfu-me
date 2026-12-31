// Servidor HTTP do perfu.me: API das ações + cliente buildado.
//
// Rotas:
//   GET  /healthz        -> { ok: true } (health check do Render)
//   POST /api/<ação>     -> executa a ação de server/src/actions.ts
//   GET  /*              -> arquivos de client/dist, com fallback SPA

import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import { z } from "zod";
import { ActionError, Actions } from "./actions";
import type { Db } from "./db";

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "SAMEORIGIN",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...SECURITY_HEADERS },
  });
}

async function handleAction(db: Db, name: string, request: Request): Promise<Response> {
  const action = (Actions as Record<string, (typeof Actions)[keyof typeof Actions] | undefined>)[name];
  if (!action) return json({ error: "Ação não encontrada." }, 404);

  let args: unknown;
  try {
    args = await request.json();
  } catch {
    args = {};
  }

  try {
    const parsed = action.request.parse(args ?? {});
    const result = await action.handler({ db, headers: request.headers }, parsed as never);
    return json({ result: action.response.parse(result) });
  } catch (error) {
    if (error instanceof ActionError) return json({ error: error.message }, error.status);
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      const field = issue?.path.join(".");
      return json(
        { error: field ? `Dados inválidos (${field}): ${issue?.message}` : "Dados inválidos." },
        400,
      );
    }
    // Nunca vaza stack trace nem detalhe interno para o cliente.
    console.error(`[perfu.me] erro na ação ${name}:`, error);
    return json({ error: "Algo deu errado no servidor. Tente de novo em instantes." }, 500);
  }
}

export function createFetchHandler(db: Db, staticDir: string) {
  const indexHtml = join(staticDir, "index.html");

  return async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);

    if (path === "/healthz") {
      try {
        await db.query("SELECT 1");
        return json({ ok: true });
      } catch {
        return json({ ok: false, error: "banco indisponível" }, 503);
      }
    }

    if (path.startsWith("/api/")) {
      if (request.method !== "POST") return json({ error: "Método não permitido." }, 405);
      return handleAction(db, path.slice("/api/".length), request);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "Método não permitido." }, 405);
    }

    // Arquivo estático (bundle, folhas de sprite) ou fallback SPA.
    const relative = normalize(path).replace(/^(\.\.[/\\])+/, "").replace(/^\//, "");
    const filePath = join(staticDir, relative);
    if (relative && filePath.startsWith(staticDir) && existsSync(filePath)) {
      const isHtml = filePath.endsWith(".html");
      return new Response(Bun.file(filePath), {
        headers: {
          ...SECURITY_HEADERS,
          // Assets têm hash no nome; o HTML nunca fica em cache.
          "cache-control": isHtml ? "no-cache" : "public, max-age=31536000, immutable",
        },
      });
    }
    if (existsSync(indexHtml)) {
      return new Response(Bun.file(indexHtml), {
        headers: { ...SECURITY_HEADERS, "cache-control": "no-cache" },
      });
    }
    return json({ error: "Cliente não buildado. Rode `bun run build`." }, 503);
  };
}
