import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { criarLinkLeiturasDemonstrativo } from "@/lib/demonstrativoTransport";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import { redirectToLoginIfUnauthorized } from "./lib/authRedirect";
import { isPainelTvPublicoPath } from "./lib/painelTvPublico";
import PainelTvPublico from "./pages/PainelTvPublico";
import { EstabelecimentoProvider } from "./contexts/EstabelecimentoContext";
import "./index.css";

/**
 * Patch global para proteger contra erros de extensões de navegador
 * que modificam o DOM (Google Translate, Grammarly, etc.)
 * Isso previne o NotFoundError: Failed to execute 'removeChild' on 'Node'
 */
if (typeof window !== "undefined") {
  const originalRemoveChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(child: T): T {
    if (child.parentNode !== this) {
      console.warn(
        "[DOM Patch] Attempted to remove a child that is not a direct child of this node. " +
        "This is likely caused by a browser extension modifying the DOM."
      );
      // If the child has a parent, remove it from its actual parent
      if (child.parentNode) {
        return child.parentNode.removeChild(child) as T;
      }
      // If the child has no parent, just return it (already removed)
      return child;
    }
    return originalRemoveChild.call(this, child) as T;
  };

  const originalInsertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(newNode: T, referenceNode: Node | null): T {
    if (referenceNode && referenceNode.parentNode !== this) {
      console.warn(
        "[DOM Patch] Attempted to insert before a reference node that is not a child. " +
        "This is likely caused by a browser extension modifying the DOM."
      );
      // Just append at the end instead
      return originalInsertBefore.call(this, newNode, null) as T;
    }
    return originalInsertBefore.call(this, newNode, referenceNode) as T;
  };
}

const paginaTvPublica = isPainelTvPublicoPath(window.location.pathname);
const queryClient = new QueryClient({ defaultOptions: paginaTvPublica
  ? { queries: { retry: false }, mutations: { retry: false, gcTime: 0 } } : undefined });

queryClient.getQueryCache().subscribe(event => {
  if (paginaTvPublica) return; // Nunca logar payload/chave nem iniciar login nesta página.
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (paginaTvPublica || event.mutation?.options.mutationKey?.some(part =>
    Array.isArray(part) && part[0] === "fabricaPainelTvPublico")) return;
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Mutation Error]", error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    criarLinkLeiturasDemonstrativo({
      url: "/api/trpc",
      transformer: superjson,
      fetch(input, init) {
        return globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: paginaTvPublica ? "omit" : "include",
          ...(paginaTvPublica ? { referrerPolicy: "no-referrer" as const } : {}),
        });
      },
    }),
  ],
});

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      {paginaTvPublica ? <PainelTvPublico /> : (
        <EstabelecimentoProvider>
          <App />
        </EstabelecimentoProvider>
      )}
    </QueryClientProvider>
  </trpc.Provider>
);
