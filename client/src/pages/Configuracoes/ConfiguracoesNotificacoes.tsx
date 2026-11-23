import React, { useEffect, useState } from "react";
import {
  CATALOGO_RELATORIOS_INTELIGENTES,
  type FrequenciaAssinaturaRelatorio,
  type TipoRelatorioInteligente,
} from "@shared/relatoriosInteligentes";
import { trpc } from "@/lib/trpc";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { useAuth } from "@/_core/hooks/useAuth";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import {
  Bell,
  CalendarClock,
  History,
  Loader2,
  Mail,
  Plus,
  Save,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";

const DIAS_SEMANA = [
  { valor: 0, nome: "Domingo" },
  { valor: 1, nome: "Segunda-feira" },
  { valor: 2, nome: "Terça-feira" },
  { valor: 3, nome: "Quarta-feira" },
  { valor: 4, nome: "Quinta-feira" },
  { valor: 5, nome: "Sexta-feira" },
  { valor: 6, nome: "Sábado" },
];

export default function ConfiguracoesNotificacoes() {
  const { estabelecimentoAtual } = useEstabelecimento();
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const estabelecimentoId = estabelecimentoAtual?.id ?? 0;

  // Estados de preferências gerais legadas preservadas
  const [notificacoes, setNotificacoes] = useState({
    sincronizacao: true,
    erros: true,
    alertas: true,
    relatorios: true,
    email: true,
    push: false,
  });
  const [isSavingPrefs, setIsSavingPrefs] = useState(false);

  // Estados de nova assinatura automática por e-mail
  const [destinatarioUserId, setDestinatarioUserId] = useState<string>("");
  const [tiposSelecionados, setTiposSelecionados] = useState<TipoRelatorioInteligente[]>([
    "book_fechamento_mensal",
  ]);
  const [frequencia, setFrequencia] = useState<FrequenciaAssinaturaRelatorio>("mensal");
  const [diaExecucao, setDiaExecucao] = useState<number>(5);
  const [horaExecucao, setHoraExecucao] = useState<number>(8);

  const catalogoQuery = trpc.relatoriosInteligentes.catalogoPermitido.useQuery(
    { estabelecimentoId },
    { enabled: estabelecimentoId > 0 },
  );

  const usuariosHospQuery = trpc.relatoriosInteligentes.listarUsuariosHospital.useQuery(
    { estabelecimentoId },
    { enabled: estabelecimentoId > 0 },
  );

  const assinaturasQuery = trpc.relatoriosInteligentes.listarAssinaturas.useQuery(
    { estabelecimentoId },
    { enabled: estabelecimentoId > 0 },
  );

  const logsQuery = trpc.relatoriosInteligentes.listarLogsEntrega.useQuery(
    { estabelecimentoId, limite: 20 },
    { enabled: estabelecimentoId > 0 },
  );

  useEffect(() => {
    if (user?.id && !destinatarioUserId) {
      setDestinatarioUserId(String(user.id));
    }
  }, [user?.id, destinatarioUserId]);

  const salvarAssinaturaMutation = trpc.relatoriosInteligentes.salvarAssinatura.useMutation({
    onSuccess: () => {
      toast.success("Agendamento automático por e-mail salvo com sucesso!");
      void utils.relatoriosInteligentes.listarAssinaturas.invalidate();
    },
    onError: (err) => toast.error(err.message || "Erro ao salvar assinatura automática."),
  });

  const excluirAssinaturaMutation = trpc.relatoriosInteligentes.excluirAssinatura.useMutation({
    onSuccess: () => {
      toast.success("Assinatura removida.");
      void utils.relatoriosInteligentes.listarAssinaturas.invalidate();
    },
    onError: (err) => toast.error(err.message || "Erro ao remover assinatura."),
  });

  const dispararTesteMutation = trpc.relatoriosInteligentes.dispararTesteAssinatura.useMutation({
    onSuccess: (res) => {
      if (res.erros.length > 0) {
        toast.warning(`Enviados: ${res.enviados}. Avisos: ${res.erros.join(" | ")}`);
      } else {
        toast.success(`${res.enviados} relatório(s) enviado(s) por e-mail com sucesso!`);
      }
      void utils.relatoriosInteligentes.listarLogsEntrega.invalidate();
      void utils.relatoriosInteligentes.listarAssinaturas.invalidate();
    },
    onError: (err) => toast.error(err.message || "Falha ao disparar teste."),
  });

  const toggleTipoRelatorio = (tipo: TipoRelatorioInteligente) => {
    setTiposSelecionados((prev) =>
      prev.includes(tipo) ? prev.filter((t) => t !== tipo) : [...prev, tipo],
    );
  };

  const handleToggle = (key: keyof typeof notificacoes) => {
    setNotificacoes((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const handleSavePrefs = async () => {
    setIsSavingPrefs(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 600));
      toast.success("Configurações de notificações salvas!");
    } catch {
      toast.error("Erro ao salvar configurações");
    } finally {
      setIsSavingPrefs(false);
    }
  };

  const relatoriosPermitidos = catalogoQuery.data?.relatorios || [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white mb-2">
          Notificações & Relatórios Inteligentes
        </h1>
        <p className="text-slate-600 dark:text-slate-400">
          Configure envios automáticos mensais/semanais de relatórios executivos por e-mail para cada hospital.
        </p>
      </div>

      {/* 1. Agendamento Automático por Hospital (E-mail) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-teal-700" />
            Envio Automático de Relatórios Executivos{" "}
            {estabelecimentoAtual ? `— ${estabelecimentoAtual.nome}` : ""}
          </CardTitle>
          <CardDescription>
            Programe o fechamento mensal ou acompanhamento semanal com variações, feedback de glosas e PDF executivo enviado por E-mail.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {!estabelecimentoAtual ? (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900">
              Selecione um hospital no topo da tela para configurar assinaturas automáticas daquela unidade.
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700">
                  <Sparkles className="h-4 w-4 text-amber-600" />
                  <span>Nova Regra de Envio Automático (E-mail)</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Destinatário Autorizado</Label>
                    <Select value={destinatarioUserId} onValueChange={setDestinatarioUserId}>
                      <SelectTrigger className="bg-white">
                        <SelectValue placeholder="Selecione o usuário" />
                      </SelectTrigger>
                      <SelectContent>
                        {(usuariosHospQuery.data || []).map((u) => (
                          <SelectItem key={u.id} value={String(u.id)}>
                            {u.name} {u.email ? `(${u.email})` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Canal de Entrega</Label>
                    <div className="h-9 px-3 rounded-md border border-slate-200 bg-white flex items-center gap-2 text-xs font-medium text-slate-700">
                      <Mail className="h-3.5 w-3.5 text-teal-700" />
                      <span>E-mail (HTML + PDF)</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Frequência</Label>
                    <Select
                      value={frequencia}
                      onValueChange={(v) => {
                        const nf = v as FrequenciaAssinaturaRelatorio;
                        setFrequencia(nf);
                        setDiaExecucao(nf === "mensal" ? 5 : 1);
                      }}
                    >
                      <SelectTrigger className="bg-white">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mensal">Mensal (Fechamento)</SelectItem>
                        <SelectItem value="semanal">Semanal (Acompanhamento)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs">
                        {frequencia === "mensal" ? "Dia do Mês" : "Dia Semana"}
                      </Label>
                      {frequencia === "mensal" ? (
                        <Input
                          type="number"
                          min={1}
                          max={28}
                          value={diaExecucao}
                          onChange={(e) => setDiaExecucao(Number(e.target.value) || 5)}
                          className="bg-white"
                        />
                      ) : (
                        <Select
                          value={String(diaExecucao)}
                          onValueChange={(v) => setDiaExecucao(Number(v))}
                        >
                          <SelectTrigger className="bg-white">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {DIAS_SEMANA.map((d) => (
                              <SelectItem key={d.valor} value={String(d.valor)}>
                                {d.nome}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">Hora (BRT)</Label>
                      <Input
                        type="number"
                        min={0}
                        max={23}
                        value={horaExecucao}
                        onChange={(e) => setHoraExecucao(Number(e.target.value) || 8)}
                        className="bg-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs">Relatórios Incluídos no Disparo</Label>
                  <div className="flex flex-wrap gap-2">
                    {relatoriosPermitidos.map((rel) => {
                      const marcado = tiposSelecionados.includes(rel.id);
                      return (
                        <button
                          key={rel.id}
                          type="button"
                          onClick={() => toggleTipoRelatorio(rel.id)}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                            marcado
                              ? "bg-slate-900 text-white border-slate-900"
                              : "bg-white text-slate-700 border-slate-200 hover:border-slate-400"
                          }`}
                        >
                          {rel.tituloCurto}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      tiposSelecionados.length === 0 || salvarAssinaturaMutation.isPending
                    }
                    onClick={() =>
                      salvarAssinaturaMutation.mutate({
                        estabelecimentoId,
                        targetUserId: Number(destinatarioUserId) || user?.id,
                        tiposRelatorios: tiposSelecionados,
                        canalEntrega: "email",
                        frequencia,
                        diaExecucao,
                        horaExecucao,
                        ativo: "sim",
                      })
                    }
                  >
                    {salvarAssinaturaMutation.isPending ? (
                      <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                    ) : (
                      <Plus className="h-4 w-4 mr-1.5" />
                    )}
                    Adicionar Agendamento
                  </Button>
                </div>
              </div>

              {/* Lista de Assinaturas Cadastradas */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Assinaturas Ativas nesta Unidade
                </h3>
                {!assinaturasQuery.data?.length ? (
                  <p className="text-xs text-slate-500 py-3">
                    Nenhum envio automático programado para {estabelecimentoAtual.nome} ainda.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white">
                    {assinaturasQuery.data.map((ass) => (
                      <div
                        key={ass.id}
                        className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="font-bold text-slate-900 flex flex-wrap items-center gap-2">
                            <span>{ass.nomeDestinatario}</span>
                            <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 uppercase text-[10px]">
                              E-mail
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px]">
                              {ass.frequencia === "mensal"
                                ? `Todo dia ${ass.diaExecucao} às ${String(ass.horaExecucao).padStart(2, "0")}:00`
                                : `${DIAS_SEMANA.find((d) => d.valor === ass.diaExecucao)?.nome || "Semanal"} às ${String(ass.horaExecucao).padStart(2, "0")}:00`}
                            </span>
                          </div>
                          <div className="text-slate-600">
                            Relatórios:{" "}
                            {ass.tiposRelatorios
                              .map((t) => CATALOGO_RELATORIOS_INTELIGENTES[t]?.tituloCurto || t)
                              .join(", ")}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            E-mail: {ass.emailDestinatario || "-"}
                            {ass.ultimaCompetenciaEnviada
                              ? ` • Última ref. enviada: ${ass.ultimaCompetenciaEnviada}`
                              : ""}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={dispararTesteMutation.isPending}
                            onClick={() =>
                              dispararTesteMutation.mutate({
                                assinaturaId: ass.id,
                                estabelecimentoId,
                              })
                            }
                            className="h-8 text-xs"
                          >
                            <Send className="h-3.5 w-3.5 mr-1.5 text-teal-700" />
                            Enviar Agora
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={excluirAssinaturaMutation.isPending}
                            onClick={() =>
                              excluirAssinaturaMutation.mutate({
                                id: ass.id,
                                estabelecimentoId,
                              })
                            }
                            className="h-8 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Log Recente de Entregas */}
              {logsQuery.data && logsQuery.data.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5" />
                    Últimas Entregas Auditadas
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2 text-left">Data/Hora</th>
                          <th className="px-3 py-2 text-left">Relatório</th>
                          <th className="px-3 py-2 text-left">Ref.</th>
                          <th className="px-3 py-2 text-left">Canal / Destino</th>
                          <th className="px-3 py-2 text-left">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {logsQuery.data.slice(0, 10).map((log) => (
                          <tr key={log.id}>
                            <td className="px-3 py-2 text-slate-500">
                              {new Date(log.createdAt).toLocaleString("pt-BR")}
                            </td>
                            <td className="px-3 py-2 font-medium text-slate-800">
                              {CATALOGO_RELATORIOS_INTELIGENTES[
                                log.tipoRelatorio as TipoRelatorioInteligente
                              ]?.tituloCurto || log.tipoRelatorio}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {log.competenciaReferencia}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {log.canal.toUpperCase()} • {log.destinoMascarado || "-"}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                  log.status === "enviado"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : log.status === "erro"
                                      ? "bg-rose-100 text-rose-800"
                                      : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {log.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* 2. Preferências Gerais do Sistema (Legado Preservado) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="w-5 h-5" />
            Alertas Operacionais do Sistema
          </CardTitle>
          <CardDescription>Escolha quais eventos operacionais deseja acompanhar</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex items-center justify-between p-4 border rounded-lg">
              <div>
                <Label className="font-medium text-slate-900 dark:text-white">
                  Sincronização de Dados
                </Label>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Receba alertas quando sincronizações forem concluídas
                </p>
              </div>
              <Switch
                checked={notificacoes.sincronizacao}
                onCheckedChange={() => handleToggle("sincronizacao")}
              />
            </div>

            <div className="flex items-center justify-between p-4 border rounded-lg">
              <div>
                <Label className="font-medium text-slate-900 dark:text-white">
                  Erros do Sistema
                </Label>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Receba alertas sobre erros críticos
                </p>
              </div>
              <Switch
                checked={notificacoes.erros}
                onCheckedChange={() => handleToggle("erros")}
              />
            </div>

            <div className="flex items-center justify-between p-4 border rounded-lg">
              <div>
                <Label className="font-medium text-slate-900 dark:text-white">
                  Alertas de Atendimentos
                </Label>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Receba alertas sobre atendimentos parados
                </p>
              </div>
              <Switch
                checked={notificacoes.alertas}
                onCheckedChange={() => handleToggle("alertas")}
              />
            </div>

            <div className="flex items-center justify-between p-4 border rounded-lg">
              <div>
                <Label className="font-medium text-slate-900 dark:text-white">
                  Alertas por E-mail (<Mail className="inline h-3.5 w-3.5" />)
                </Label>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Habilitar canal SMTP institucional
                </p>
              </div>
              <Switch
                checked={notificacoes.email}
                onCheckedChange={() => handleToggle("email")}
              />
            </div>
          </div>

          <div className="pt-2">
            <Button onClick={handleSavePrefs} disabled={isSavingPrefs} className="gap-2">
              <Save className="w-4 h-4" />
              {isSavingPrefs ? "Salvando..." : "Salvar Preferências Operacionais"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
