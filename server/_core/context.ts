import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { sdk, type AuthenticatedUser } from "./sdk";
import { contemConsultaPublicaTv } from "../painelTvPublicoContext";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: AuthenticatedUser | null;
  estabelecimentoId?: number;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: AuthenticatedUser | null = null;

  if (contemConsultaPublicaTv(opts.req.path)) {
    opts.res.setHeader("Cache-Control", "no-store");
    opts.res.setHeader("Referrer-Policy", "no-referrer");
    opts.res.setHeader("X-Robots-Tag", "noindex,nofollow");
    return { req: opts.req, res: opts.res, user: null };
  }

  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    // Authentication is optional for public procedures.
    user = null;
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
    estabelecimentoId: (user as any)?.estabelecimentoId,
  };
}
