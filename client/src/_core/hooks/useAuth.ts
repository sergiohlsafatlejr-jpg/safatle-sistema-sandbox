import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { TRPCClientError } from "@trpc/client";
import { useCallback, useEffect, useMemo, useRef } from "react";

type UseAuthOptions = {
  redirectOnUnauthenticated?: boolean;
  redirectPath?: string;
};

export function useAuth(options?: UseAuthOptions) {
  const { redirectOnUnauthenticated = false, redirectPath } = options ?? {};
  const redirectStartedRef = useRef(false);
  const lastUserIdRef = useRef<number | null>(null);
  const utils = typeof trpc.useUtils === "function" ? trpc.useUtils() : null;

  const limparCachesIdentidade = useCallback(async () => {
    try {
      localStorage.removeItem("hospital_estabelecimento_id");
      localStorage.removeItem("manus-runtime-user-info");
    } catch {
      // Ambientes sem storage
    }
    if (!utils) return;
    if (typeof utils.permissoes?.invalidate === "function") {
      await utils.permissoes.invalidate().catch(() => {});
    }
    if (typeof utils.fabricaFaturamento?.invalidate === "function") {
      await utils.fabricaFaturamento.invalidate().catch(() => {});
    }
  }, [utils]);

  const meQuery = trpc.auth.me.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });

  const logoutMutation = trpc.auth.logout.useMutation({
    onSuccess: () => {
      utils?.auth?.me?.setData(undefined, null);
    },
  });

  const logout = useCallback(async () => {
    try {
      await logoutMutation.mutateAsync();
    } catch (error: unknown) {
      if (
        error instanceof TRPCClientError &&
        error.data?.code === "UNAUTHORIZED"
      ) {
        return;
      }
      throw error;
    } finally {
      utils?.auth?.me?.setData(undefined, null);
      if (typeof utils?.auth?.me?.invalidate === "function") {
        await utils.auth.me.invalidate().catch(() => {});
      }
      await limparCachesIdentidade();
    }
  }, [logoutMutation, utils, limparCachesIdentidade]);

  const state = useMemo(() => {
    localStorage.setItem(
      "manus-runtime-user-info",
      JSON.stringify(meQuery.data)
    );
    return {
      user: meQuery.data ?? null,
      loading: meQuery.isLoading || logoutMutation.isPending,
      error: meQuery.error ?? logoutMutation.error ?? null,
      isAuthenticated: Boolean(meQuery.data),
    };
  }, [
    meQuery.data,
    meQuery.error,
    meQuery.isLoading,
    logoutMutation.error,
    logoutMutation.isPending,
  ]);

  useEffect(() => {
    const currentId = state.user?.id ?? null;
    if (lastUserIdRef.current !== null && lastUserIdRef.current !== currentId) {
      void limparCachesIdentidade();
    }
    lastUserIdRef.current = currentId;
  }, [state.user?.id, limparCachesIdentidade]);

  useEffect(() => {
    if (state.user) {
      redirectStartedRef.current = false;
      return;
    }
    if (!redirectOnUnauthenticated) return;
    if (meQuery.isLoading || logoutMutation.isPending) return;
    if (typeof window === "undefined") return;
    if (redirectStartedRef.current) return;

    if (redirectPath) {
      const destinationUrl = new URL(redirectPath, window.location.origin);
      if (
        destinationUrl.origin === window.location.origin &&
        destinationUrl.pathname === window.location.pathname
      ) {
        return;
      }
    }

    redirectStartedRef.current = true;
    startLogin(redirectPath);
  }, [
    redirectOnUnauthenticated,
    redirectPath,
    logoutMutation.isPending,
    meQuery.isLoading,
    state.user,
  ]);

  return {
    ...state,
    refresh: () => meQuery.refetch(),
    logout,
  };
}
