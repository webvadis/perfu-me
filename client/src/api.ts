// Cliente RPC tipado das ações do servidor.
//
// Os tipos vêm direto de `server/src/actions.ts` (import só de tipos, nada
// do servidor entra no bundle). Cada chamada vira POST /api/<ação> com os
// argumentos em JSON; o servidor valida com zod e responde { result } ou
// { error }.

import type { z } from "zod";
import type { Actions } from "../../server/src/actions";

// Aceita tanto o cliente (`typeof api`, funções) quanto o mapa de ações
// do servidor (schemas zod).
export type ApiRequest<Api, Name extends keyof Api> = Api[Name] extends (
  args: infer Args,
) => unknown
  ? Args
  : Api[Name] extends { request: infer R }
    ? R extends z.ZodType
      ? z.input<R>
      : never
    : never;

export type ApiResponse<Api, Name extends keyof Api> = Api[Name] extends (
  ...args: never[]
) => Promise<infer Result>
  ? Result
  : Api[Name] extends { response: infer R }
    ? R extends z.ZodType
      ? z.output<R>
      : never
    : never;

type ApiClient = {
  [Name in keyof Actions]: (args: ApiRequest<Actions, Name>) => Promise<ApiResponse<Actions, Name>>;
};

async function call(name: string, args: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`/api/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args ?? {}),
    });
  } catch {
    throw new Error("Sem conexão com o servidor. Confira sua internet e tente de novo.");
  }
  const data = (await response.json().catch(() => null)) as
    | { result?: unknown; error?: string }
    | null;
  if (!response.ok || !data || "error" in data) {
    throw new Error(data?.error ?? "Algo deu errado. Tente de novo em instantes.");
  }
  return data.result;
}

export const api = new Proxy({} as ApiClient, {
  get(_target, prop) {
    if (typeof prop !== "string") return undefined;
    return (args: unknown) => call(prop, args);
  },
});
