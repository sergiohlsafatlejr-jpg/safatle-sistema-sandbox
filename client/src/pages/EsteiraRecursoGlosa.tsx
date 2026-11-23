import { useLocation } from "wouter";
import DashboardLayout from "@/components/DashboardLayout";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { trpc } from "@/lib/trpc";
import { EsteiraRecursoGlosaNav } from "@/components/recurso-glosa/EsteiraRecursoGlosaNav";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Database,
  FileCode2,
  FileSpreadsheet,
  Gavel,
  Link2,
  Package,
  Scale,
  Send,
  Sparkles,
  Stethoscope,
} from "lucide-react";

const LABELS_TIPO_MAT_MED: Record<string, string> = {
  hibrida: "Híbrida (Própria + Brasíndice/Simpro)",
  tabela_propria: "Tabela Própria do Convênio",
  brasindice_simpro: "Brasíndice + Simpro (Base Global)",
  somente_brasindice: "Somente Brasíndice (Base Global)",
  somente_simpro: "Somente Simpro (Base Global)",
};

function formatCurrency(val: number | string | null | undefined) {
  const num = Number(val) || 0;
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(num);
}

export default function EsteiraRecursoGlosa() {
  const [, navigate] = useLocation();
  const { estabelecimentoAtual } = useEstabelecimento();
  const estabelecimentoId = estabelecimentoAtual?.id || 0;

  const { data: convenios } = trpc.convenios.list.useQuery(
    {
      ativo: "sim",
      estabelecimentoId: estabelecimentoId > 0 ? estabelecimentoId : undefined,
    },
    { enabled: estabelecimentoId > 0 },
  );

  const { data: demoGlosas } = trpc.faturamentoUnificado.itensGlosadosDemonstrativo.useQuery(
    {
      estabelecimentoId,
      competencias: [],
      datasPagto: [],
      agrupamento: "guia",
      page: 1,
      pageSize: 10,
    },
    { enabled: estabelecimentoId > 0 },
  );

  const { data: concGlosas } = trpc.faturamentoUnificado.itensGlosadosParaRecurso.useQuery(
    {
      estabelecimentoId,
      agrupamento: "guia",
      apenasNaoRecursados: false,
      limit: 10,
    },
    { enabled: estabelecimentoId > 0 },
  );

  const { data: resumoLotes } = trpc.recursos.resumoLotes.useQuery(
    { estabelecimentoId },
    { enabled: estabelecimentoId > 0 },
  );

  const glosaTotalDemo = Number(demoGlosas?.resumo?.totalValorGlosa || 0);
  const glosaTotalConc = Number(concGlosas?.resumo?.totalValorGlosa || 0);
  const naoTrabalhado = Math.max(
    Number(demoGlosas?.resumo?.totalValorNaoTrabalhado || 0),
    Number(concGlosas?.resumo?.totalValorNaoTrabalhado || 0),
  );
  const totalEmLotes = Number((resumoLotes as any)?.valorTotalRecursado || 0);
  const totalRecuperado = Number((resumoLotes as any)?.valorTotalRecuperado || 0);

  const etapasFunil = [
    {
      etapa: "Etapa 1",
      titulo: "Conciliação Cruzada",
      subtitulo: "Faturado × Demonstrativo / Excel",
      descricao:
        "Cruza automaticamente contas faturadas (ERP/XML) contra o retorno da operadora, isolando Pago Integral, Glosa Parcial, Glosa Total e Sem Retorno.",
      icone: Link2,
      cor: "border-indigo-200 bg-indigo-50/50 dark:border-indigo-900 dark:bg-indigo-950/20",
      rota: "/conciliacao-cruzada",
      acao: "Abrir Conciliação",
    },
    {
      etapa: "Etapa 2",
      titulo: "Triagem & Tabelas",
      subtitulo: "Separação Automática por Tipo de Glosa",
      descricao:
        "Confronta cada item glosado com a Tabela Própria (IPASGO/Vivacom/Unimed) e Base Global (Brasíndice UF/ICMS + Simpro + % contrato), separando Preço × Prontuário.",
      icone: Scale,
      cor: "border-emerald-200 bg-emerald-50/50 dark:border-emerald-900 dark:bg-emerald-950/20",
      rota: "/recurso-glosa-demonstrativo",
      acao: "Triar Demonstrativo",
      rotaSecundaria: "/recurso-glosa-conciliacao",
      acaoSecundaria: "Triar Conciliação",
    },
    {
      etapa: "Etapa 3",
      titulo: "Montagem do Lote",
      subtitulo: "Geração Alinhada de XML TISS & Excel",
      descricao:
        "Consolida os itens fundamentados por convênio/data de pagamento e gera o XML TISS de Recurso e a Planilha Espelho padronizados por operadora.",
      icone: Package,
      cor: "border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20",
      rota: "/envio-recursos-lote",
      acao: "Gerar Lote / XML / Excel",
    },
    {
      etapa: "Etapa 4",
      titulo: "Protocolo & Acompanhamento",
      subtitulo: "Controle de Envio e SLA da Operadora",
      descricao:
        "Registra o protocolo de envio junto ao convênio, anexa espelhos PDF e monitora os lotes em análise até o prazo de resposta.",
      icone: Send,
      cor: "border-blue-200 bg-blue-50/50 dark:border-blue-900 dark:bg-blue-950/20",
      rota: "/acompanhamento-recursos",
      acao: "Acompanhar Lotes",
    },
    {
      etapa: "Etapa 5",
      titulo: "Retorno & Baixa Financeira",
      subtitulo: "Conciliação de Deferidos vs. Mantidos",
      descricao:
        "Importa o retorno de análise do recurso, apura o valor efetivamente recuperado e sinaliza glosas mantidas indevidamente para 2ª instância.",
      icone: FileCode2,
      cor: "border-purple-200 bg-purple-50/50 dark:border-purple-900 dark:bg-purple-950/20",
      rota: "/retornos-recursos",
      acao: "Conciliar Retornos",
    },
  ];

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
              <Gavel className="h-7 w-7 text-primary" />
              Esteira Única de Recurso de Glosa
            </h1>
            <p className="text-muted-foreground text-sm">
              Fluxo completo centralizado: da Conciliação Cruzada e confronto automático de Tabelas
              (Própria + Brasíndice/Simpro UF) até a exportação XML/Excel e baixa do retorno.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate("/aceite-automatico-glosa")}>
              Regras de Aceite Automático
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate("/vinculacoes-padrao")}>
              De-Para de Códigos
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate("/tabelas-preco")}>
              <Database className="h-4 w-4 mr-1.5" />
              Tabelas &amp; Brasíndice/Simpro
            </Button>
          </div>
        </div>

        {/* Barra de navegação rápida da esteira */}
        <EsteiraRecursoGlosaNav etapaAtiva="visao_geral" />

        {/* KPIs Executivos da Esteira */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card>
            <CardContent className="pt-5">
              <p className="text-xs font-medium text-muted-foreground">
                Glosa Identificada (Demonstrativo / Conciliação)
              </p>
              <p className="text-2xl font-bold text-red-600 mt-1">
                {formatCurrency(Math.max(glosaTotalDemo, glosaTotalConc))}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                Dem: {formatCurrency(glosaTotalDemo)} · Conc: {formatCurrency(glosaTotalConc)}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <p className="text-xs font-medium text-muted-foreground">
                Saldo Pendente de Triagem
              </p>
              <p className="text-2xl font-bold text-amber-600 mt-1">
                {formatCurrency(naoTrabalhado)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                Aguardando Via Expressa (Tabela) ou Prontuário
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <p className="text-xs font-medium text-muted-foreground">
                Total Empacotado em Lotes (XML / Excel)
              </p>
              <p className="text-2xl font-bold text-blue-600 mt-1">
                {formatCurrency(totalEmLotes)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                Prontos para envio ou em análise na operadora
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <p className="text-xs font-medium text-muted-foreground">
                Receita Recuperada Confirmada
              </p>
              <p className="text-2xl font-bold text-emerald-600 mt-1">
                {formatCurrency(totalRecuperado)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                Deferido e pago nos retornos de recurso
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Funil Visual das 5 Etapas */}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-3">
          {etapasFunil.map((item) => {
            const Icon = item.icone;
            return (
              <Card key={item.etapa} className={`flex flex-col justify-between border ${item.cor}`}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <Badge variant="secondary" className="text-[11px]">
                      {item.etapa}
                    </Badge>
                    <Icon className="h-5 w-5 text-primary" />
                  </div>
                  <CardTitle className="text-base mt-2">{item.titulo}</CardTitle>
                  <CardDescription className="text-xs font-medium text-foreground/80">
                    {item.subtitulo}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 pt-0">
                  <p className="text-xs text-muted-foreground leading-relaxed">{item.descricao}</p>
                  <div className="flex flex-col gap-1.5">
                    <Button
                      size="sm"
                      className="w-full justify-between text-xs"
                      onClick={() => navigate(item.rota)}
                    >
                      <span>{item.acao}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                    {item.rotaSecundaria && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full justify-between text-xs bg-background"
                        onClick={() => navigate(item.rotaSecundaria!)}
                      >
                        <span>{item.acaoSecundaria}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        {/* As 4 Filas Operacionais por Tipo de Glosa */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              Separação Inteligente por Tipo de Glosa (Ativa na Triagem)
            </CardTitle>
            <CardDescription>
              Cada item glosado já é classificado automaticamente em uma das 4 filas abaixo para
              não travar o faturamento esperando prontuário quando a divergência é puramente de
              tabela/preço.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 dark:bg-emerald-950/20 p-3 space-y-1">
              <div className="font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                <Scale className="h-4 w-4" />
                1. Via Expressa · Tabela / Preço
              </div>
              <p className="text-muted-foreground">
                Cruza Tabela Própria (IPASGO Cat. A–D, Vivacom, Unimed) + Base Global (Brasíndice
                UF/ICMS + Simpro + % contrato). Fundamentação em 1 clique sem abrir prontuário.
              </p>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50/50 dark:bg-amber-950/20 p-3 space-y-1">
              <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <Stethoscope className="h-4 w-4" />
                2. Fila Técnica · Prontuário
              </div>
              <p className="text-muted-foreground">
                Glosas clínicas (checagem de enfermagem, evolução, folha de sala, OPME, laudo).
                Indica automaticamente qual documento do prontuário anexar.
              </p>
            </div>

            <div className="rounded-lg border border-sky-200 bg-sky-50/50 dark:bg-sky-950/20 p-3 space-y-1">
              <div className="font-semibold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                <ClipboardCheck className="h-4 w-4" />
                3. Senha / Guia / Elegibilidade
              </div>
              <p className="text-muted-foreground">
                Divergências cadastrais, número de carteira, validade de senha ou assinatura de guia
                para correção administrativa rápida.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 dark:bg-slate-900/40 p-3 space-y-1">
              <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" />
                4. Ajuste Contratual Legítimo
              </div>
              <p className="text-muted-foreground">
                Quando o valor pago já equivale a 100% da tabela acordada. Evita retrabalho de
                recurso improcedente e sinaliza ajuste no ERP.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Matriz de Alinhamento de Tabelas & Exportação XML / Excel por Convênio */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              Alinhamento de Tabelas, Prazos e Pacotes de Saída (XML / Excel) por Convênio
            </CardTitle>
            <CardDescription>
              Parametrização pronta por operadora deste hospital ({estabelecimentoAtual?.nome || "Selecione um hospital"}
              {estabelecimentoAtual ? ` · UF ${((estabelecimentoAtual as any).uf || "GO").toUpperCase()}` : ""})
              para geração padronizada de XML e Excel — estruturada para futura automação completa.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!convenios?.length ? (
              <p className="text-sm text-muted-foreground py-4 text-center">
                Nenhum convênio ativo encontrado para este estabelecimento.
              </p>
            ) : (
              <div className="rounded-md border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Convênio</TableHead>
                      <TableHead>Regra Mat/Med</TableHead>
                      <TableHead>Categoria Hospital</TableHead>
                      <TableHead>Prazo de Recurso</TableHead>
                      <TableHead>Saídas Padronizadas (Lote)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {convenios.map((c: any) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-medium">
                          {c.nome}
                          {c.registroAns && (
                            <span className="ml-2 text-xs text-muted-foreground font-mono">
                              ANS {c.registroAns}
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">
                            {LABELS_TIPO_MAT_MED[c.tipoTabelaMatMed || "hibrida"] ||
                              c.tipoTabelaMatMed}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {c.categoriaHospitalPadrao ? (
                            <Badge variant="secondary">Cat. {c.categoriaHospitalPadrao}</Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">Padrão</span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          <strong>{c.prazoRecursoGlosa || 30} dias</strong> corridos
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1.5">
                            <Badge variant="outline" className="text-[11px] gap-1">
                              <FileCode2 className="h-3 w-3 text-blue-600" />
                              XML TISS Recurso
                            </Badge>
                            <Badge variant="outline" className="text-[11px] gap-1">
                              <FileSpreadsheet className="h-3 w-3 text-emerald-600" />
                              Planilha Espelho Excel
                            </Badge>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
