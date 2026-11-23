import { useState, useMemo } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import EsteiraAmbulatorialPanel from "@/components/EsteiraAmbulatorialPanel";
import { trpc } from "@/lib/trpc";
import { useLocation } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Layers,
  Hospital,
  Building2,
  RefreshCw,
  ArrowRight,
  ShieldCheck,
  Zap,
  Activity,
  FileText,
} from "lucide-react";

export default function EsteiraAmbulatorial() {
  const [, setLocation] = useLocation();

  const [hospitalFiltro, setHospitalFiltro] = useState<string>("todos");
  const [convenioFiltro, setConvenioFiltro] = useState<string>("todos");

  const {
    data: auxData,
    isLoading: loadingAux,
    refetch: refetchAux,
  } = trpc.fabricaFaturamento.dadosAuxiliares.useQuery(undefined, {
    retry: false,
  });

  const hospitais = auxData?.hospitais || [];
  const convenios = auxData?.convenios || [];

  const conveniosFiltrados = useMemo(() => {
    if (hospitalFiltro === "todos") return convenios;
    return convenios.filter(
      (c: any) =>
        !c.estabelecimentoId || Number(c.estabelecimentoId) === Number(hospitalFiltro)
    );
  }, [convenios, hospitalFiltro]);

  const recarregarTudo = () => {
    refetchAux();
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* ============================================================
            CABEÇALHO DA ESTEIRA AMBULATORIAL & PRONTO SOCORRO
           ============================================================ */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="p-2 rounded-xl bg-indigo-600 text-white shadow-sm">
                <Layers className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-2xl font-bold tracking-tight">
                    Esteira Ambulatorial & Pronto Socorro
                  </h1>
                  <Badge className="bg-indigo-100 text-indigo-800 border-indigo-300">
                    Alto Volume • SADT + PS + Consultas
                  </Badge>
                  <Badge variant="outline" className="text-emerald-700 border-emerald-300 bg-emerald-50">
                    <Zap className="h-3 w-3 mr-1" />
                    Fast-Track Automático
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground mt-0.5">
                  Processamento de lotes XML em massa, validação de regras de convênio (TISS + Tabela + Gabaritos) e envio ágil sem travar a internação.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              onClick={() => setLocation("/fabrica-faturamento")}
              className="gap-2 border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
            >
              <Hospital className="h-4 w-4 text-primary" />
              Ir para Esteira Hospitalar (Internação)
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={recarregarTudo}
              title="Atualizar dados"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* ============================================================
            FILTROS GLOBAIS DE HOSPITAL E CONVÊNIO
           ============================================================ */}
        <Card className="shadow-xs bg-muted/20 border">
          <CardContent className="p-3.5">
            <div className="grid sm:grid-cols-2 md:grid-cols-4 gap-3 items-center">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5" />
                  Hospital (Estabelecimento)
                </span>
                <Select value={hospitalFiltro} onValueChange={(val) => {
                  setHospitalFiltro(val);
                  setConvenioFiltro("todos");
                }}>
                  <SelectTrigger className="h-9 bg-background">
                    <SelectValue placeholder="Todos os Hospitais" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Hospitais</SelectItem>
                    {hospitais.map((h: any) => (
                      <SelectItem key={h.id} value={String(h.id)}>
                        {h.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <span className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5" />
                  Convênio
                </span>
                <Select value={convenioFiltro} onValueChange={setConvenioFiltro}>
                  <SelectTrigger className="h-9 bg-background">
                    <SelectValue placeholder="Todos os Convênios" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Convênios</SelectItem>
                    {conveniosFiltrados.map((c: any) => (
                      <SelectItem key={c.id} value={String(c.id)}>
                        {c.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="sm:col-span-2 flex items-center justify-end text-xs text-muted-foreground pt-4">
                <span>
                  💡 As guias de <strong>Pronto Socorro</strong> e <strong>SADT</strong> são processadas em bloco para não poluir as métricas e prazos de fechamento das contas cirúrgicas e de UTI.
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ============================================================
            PAINEL PRINCIPAL DA ESTEIRA AMBULATORIAL (LOTES + REGRAS + GUIAS)
           ============================================================ */}
        <EsteiraAmbulatorialPanel
          hospitais={hospitais}
          convenios={convenios}
          hospitalFiltroGlobal={hospitalFiltro}
          convenioFiltroGlobal={convenioFiltro}
          onRecarregarEsteiraGeral={recarregarTudo}
        />
      </div>
    </DashboardLayout>
  );
}
