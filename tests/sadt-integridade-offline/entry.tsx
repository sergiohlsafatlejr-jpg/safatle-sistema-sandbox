import React, { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { httpLink } from '@trpc/client';
import superjson from 'superjson';
import { trpc } from '../../client/src/lib/trpc';
import Painel from '../../client/src/components/faturamento/PainelLotesSadtLimpeza';
import { Toaster } from 'sonner';

// Fronteira exclusiva: respostas HTTP são interceptadas pelo Puppeteer. Nenhum
// hook, componente ou callback de produto é substituído ou exportado pelo teste.
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false }, mutations: { retry: false } } });
const trpcClient = trpc.createClient({ links: [httpLink({ url: 'https://sadt-integridade.offline/api/trpc', transformer: superjson })] });
const hospitals = [{ id: 101, nome: 'Hospital Sintético A' }, { id: 202, nome: 'Hospital Sintético B' }, { id: 2160001, nome: 'Proprietário excluído' }];
const conventions = [{ id: 31, nome: 'Convênio Sintético A', estabelecimentoId: 101 }, { id: 32, nome: 'Convênio Sintético B', estabelecimentoId: 202 }];
function App() {
  const [action, setAction] = useState<any>(null);
  const [filter, setFilter] = useState<any>(null);
  const clear = useCallback(() => setAction(null), []);
  (window as any).sadtControl = {
    action: (conta: any, tipo: string) => setAction({ nonce: Date.now() + Math.random(), tipo, conta }),
    events: (window as any).sadtControl?.events || [],
  };
  return <trpc.Provider client={trpcClient} queryClient={queryClient}><QueryClientProvider client={queryClient}>
    <aside style={{ background: '#fff3cd', padding: 8 }}>PRÉVIA PRIVADA · DADOS SINTÉTICOS · HTTP 100% INTERCEPTADO · SEM DB/ERP/ENVIO REAL</aside>
    <Painel hospitais={hospitals} convenios={conventions} hospitalFiltro="todos" convenioFiltro="todos" competenciaFiltro="todas" filtroLoteAtivo={filter}
      onChangeFiltroLote={setFilter} onRecarregarEsteira={() => (window as any).sadtControl.events.push('recarregar')}
      acaoExternaLinha={action} onLimparAcaoExternaLinha={clear}
      onAbrirUploadIndividualFallback={conta => (window as any).sadtControl.events.push({ fallback: conta })} />
    <Toaster duration={30000}/>
  </QueryClientProvider></trpc.Provider>;
}
createRoot(document.getElementById('root')!).render(<App/>);
