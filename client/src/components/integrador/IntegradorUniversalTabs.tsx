import { useMemo, useState } from "react";
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  Database,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Server,
  Sparkles,
  Table2,
  Trash2,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  CAMPOS_CANONICOS_ATENDIMENTOS,
  type UniversalConexaoPublica,
  type UniversalEscopoConexao,
  type UniversalFrequencia,
  type UniversalModoCarga,
  type UniversalPerfilTls,
  type UniversalQueryPublica,
  type UniversalTipoBanco,
  type UniversalTipoUsoQuery,
} from "@shared/integradorUniversal";

type Props = {
  estabelecimentoId: number | null;
};

type FormConexao = {
  id?: number;
  escopo: UniversalEscopoConexao;
  nome: string;
  descricao: string;
  tipo: UniversalTipoBanco;
  host: string;
  porta: string;
  banco: string;
  usuario: string;
  senha: string;
  perfilTls: UniversalPerfilTls;
  caCertPem: string;
  ativo: boolean;
};

type FormQuery = {
  id?: number;
  conexaoId: string;
  nome: string;
  descricao: string;
  tipoUso: UniversalTipoUsoQuery;
  querySql: string;
  campoChave: string;
  tabelaBiSlug: string;
  modoCarga: UniversalModoCarga;
  origemSistema: string;
  inativarAusentes: boolean;
  limiteQuedaPercentual: string;
  frequencia: UniversalFrequencia;
  horarioBrasilia: string;
  mapeamentoColunas: Record<string, string>;
  ativo: boolean;
};

const PORTA_PADRAO: Record<UniversalTipoBanco, string> = {
  postgresql: "5432",
  oracle: "1521",
  sqlserver: "1433",
  mysql: "3306",
};

const ROTULO_USO: Record<UniversalTipoUsoQuery, string> = {
  busca_conta_direto: "Busca Direto (Conta / Atendimento)",
  atendimentos_sem_faturar: "Atendimentos sem Faturar",
  dataset_bi: "Dataset de BI",
  faturamento: "Faturamento / Conciliação",
};

function detectarParametrosSqlClient(sql: string): string[] {
  const encontrados = new Set<string>();
  const semStrings = sql.replace(/'(?:''|[^'])*'/g, " ").replace(/--[^\n]*/g, " ");
  const regex = /(^|[^:]):([A-Za-z_][A-Za-z0-9_]*)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(semStrings)) !== null) {
    if (match[2] !== "estabelecimento_id") {
      encontrados.add(match[2]);
    }
  }
  return Array.from(encontrados);
}

const ROTULO_FREQ: Record<UniversalFrequencia, string> = {
  manual: "Manual",
  "15min": "A cada 15 min",
  "30min": "A cada 30 min",
  "1hora": "A cada 1 hora",
  "6horas": "A cada 6 horas",
  "12horas": "A cada 12 horas",
  diario: "Diário",
};

function novaConexaoForm(): FormConexao {
  return {
    escopo: "estabelecimento",
    nome: "",
    descricao: "",
    tipo: "postgresql",
    host: "",
    porta: "5432",
    banco: "",
    usuario: "",
    senha: "",
    perfilTls: "rede_privada",
    caCertPem: "",
    ativo: true,
  };
}

function novaQueryForm(): FormQuery {
  return {
    conexaoId: "",
    nome: "",
    descricao: "",
    tipoUso: "busca_conta_direto",
    querySql: "",
    campoChave: "",
    tabelaBiSlug: "",
    modoCarga: "snapshot",
    origemSistema: "WARLEINE",
    inativarAusentes: true,
    limiteQuedaPercentual: "50",
    frequencia: "manual",
    horarioBrasilia: "07:00",
    mapeamentoColunas: {},
    ativo: true,
  };
}

export function IntegradorUniversalTabs({ estabelecimentoId }: Props) {
  const [aba, setAba] = useState("conexoes");
  const [aviso, setAviso] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);

  // Estado Conexões
  const [formConexao, setFormConexao] = useState<FormConexao>(novaConexaoForm);
  const [editandoConexao, setEditandoConexao] = useState(false);
  const [catalogoTabelas, setCatalogoTabelas] = useState<
    Array<{ schema: string; tabela: string; tipo: string }>
  >([]);

  // Estado Queries
  const [formQuery, setFormQuery] = useState<FormQuery>(novaQueryForm);
  const [editandoQuery, setEditandoQuery] = useState(false);
  const [paramsTesteTexto, setParamsTesteTexto] = useState<Record<string, string>>({});
  const [previewResultado, setPreviewResultado] = useState<{
    colunas: string[];
    linhas: Array<Record<string, unknown>>;
    totalLido: number;
    truncado: boolean;
    duracaoMs: number;
    parametrosDetectados: string[];
  } | null>(null);

  // Estado Busca de Conta Direto
  const [termoConta, setTermoConta] = useState("");
  const [queryContaId, setQueryContaId] = useState<string>("auto");
  const [resultadoConta, setResultadoConta] = useState<{
    queryNome: string;
    conexaoNome: string;
    colunas: string[];
    linhas: Array<Record<string, unknown>>;
    totalLido: number;
    truncado: boolean;
    duracaoMs: number;
    consultadoEm: string;
    emCache: boolean;
  } | null>(null);

  // Estado Datasets BI
  const [datasetSelecionadoId, setDatasetSelecionadoId] = useState<number | null>(null);
  const [paginaBi, setPaginaBi] = useState(1);

  const utils = trpc.useUtils();
  const enabled = Boolean(estabelecimentoId && estabelecimentoId > 0);
  const unitInput = { estabelecimentoId: estabelecimentoId ?? 1 };

  const permissoes = trpc.integradorUniversal.permissoes.useQuery(unitInput, {
    enabled,
  });
  const podeGerenciar = Boolean(permissoes.data?.podeGerenciar);
  const isAdminGlobal = Boolean(permissoes.data?.isAdminGlobal);

  const conexoesQuery = trpc.integradorUniversal.listarConexoes.useQuery(unitInput, {
    enabled: enabled && podeGerenciar,
  });
  const queriesQuery = trpc.integradorUniversal.listarQueries.useQuery(unitInput, {
    enabled: enabled && Boolean(permissoes.data?.podeUsar),
  });
  const templatesQuery = trpc.integradorUniversal.obterTemplatesErp.useQuery(
    undefined,
    { enabled: enabled && podeGerenciar }
  );
  const historicoQuery = trpc.integradorUniversal.listarHistoricoExecucoes.useQuery(
    { estabelecimentoId: estabelecimentoId ?? 1, limite: 30 },
    { enabled: enabled && podeGerenciar && aba === "bi" }
  );
  const datasetsBiQuery = trpc.integradorUniversal.listarDatasetsBi.useQuery(
    unitInput,
    { enabled: enabled && Boolean(permissoes.data?.podeUsar) && aba === "bi" }
  );
  const consultaBiQuery = trpc.integradorUniversal.consultarDatasetBi.useQuery(
    {
      estabelecimentoId: estabelecimentoId ?? 1,
      queryId: datasetSelecionadoId ?? 1,
      pagina: paginaBi,
      tamanhoPagina: 25,
    },
    { enabled: enabled && Boolean(datasetSelecionadoId) && aba === "bi" }
  );

  // Mutations
  const testarRascunhoMut = trpc.integradorUniversal.testarConexaoRascunho.useMutation({
    onSuccess: res => {
      setAviso({
        tipo: res.status === "conectado" ? "ok" : "erro",
        texto: `${res.mensagem} (${res.duracaoMs} ms)`,
      });
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const testarSalvaMut = trpc.integradorUniversal.testarConexaoSalva.useMutation({
    onSuccess: res => {
      setAviso({
        tipo: res.status === "conectado" ? "ok" : "erro",
        texto: `${res.mensagem} (${res.duracaoMs} ms)`,
      });
      utils.integradorUniversal.listarConexoes.invalidate();
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const salvarConexaoMut = trpc.integradorUniversal.salvarConexao.useMutation({
    onSuccess: () => {
      setAviso({ tipo: "ok", texto: "Conexão salva com credenciais cifradas no cofre." });
      setEditandoConexao(false);
      setFormConexao(novaConexaoForm());
      utils.integradorUniversal.listarConexoes.invalidate();
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const excluirConexaoMut = trpc.integradorUniversal.excluirConexao.useMutation({
    onSuccess: () => {
      setAviso({ tipo: "ok", texto: "Conexão removida." });
      utils.integradorUniversal.listarConexoes.invalidate();
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const listarCatalogoMut = trpc.integradorUniversal.listarCatalogoConexao.useMutation({
    onSuccess: rows => {
      setCatalogoTabelas(rows);
      setAviso({
        tipo: "ok",
        texto: `${rows.length} tabela(s)/view(s) detectada(s) na origem.`,
      });
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const testarQueryMut = trpc.integradorUniversal.testarQueryPreview.useMutation({
    onSuccess: res => {
      setPreviewResultado(res);
      setAviso({
        tipo: "ok",
        texto: `Prévia validada: ${res.totalLido} linha(s) lida(s) em ${res.duracaoMs} ms (${res.colunas.length} colunas).`,
      });
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const salvarQueryMut = trpc.integradorUniversal.salvarQuery.useMutation({
    onSuccess: () => {
      setAviso({ tipo: "ok", texto: "Query salva e validada no catálogo." });
      setEditandoQuery(false);
      setFormQuery(novaQueryForm());
      setPreviewResultado(null);
      utils.integradorUniversal.listarQueries.invalidate();
      utils.integradorUniversal.listarDatasetsBi.invalidate();
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const excluirQueryMut = trpc.integradorUniversal.excluirQuery.useMutation({
    onSuccess: () => {
      setAviso({ tipo: "ok", texto: "Query excluída." });
      utils.integradorUniversal.listarQueries.invalidate();
      utils.integradorUniversal.listarDatasetsBi.invalidate();
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const buscarContaMut = trpc.integradorUniversal.buscarContaDireto.useMutation({
    onSuccess: res => {
      setResultadoConta(res);
      setAviso(null);
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const executarAgoraMut = trpc.integradorUniversal.executarQueryAgora.useMutation({
    onSuccess: res => {
      setAviso({
        tipo: "ok",
        texto: res.apenasPrevia
          ? `Prévia: ${res.lidos} lido(s), ${res.inseridos} novo(s), ${res.atualizados} atualizado(s), ${res.inativados} a inativar (${res.duracaoMs} ms).`
          : `Execução concluída: ${res.lidos} lido(s), ${res.inseridos} inserido(s), ${res.atualizados} atualizado(s), ${res.inativados} inativado(s) em ${res.duracaoMs} ms.`,
      });
      utils.integradorUniversal.listarQueries.invalidate();
      utils.integradorUniversal.listarDatasetsBi.invalidate();
      utils.integradorUniversal.listarHistoricoExecucoes.invalidate();
      if (datasetSelecionadoId) {
        utils.integradorUniversal.consultarDatasetBi.invalidate();
      }
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const agendamentoMut = trpc.integradorUniversal.configurarAgendamento.useMutation({
    onSuccess: res => {
      setAviso({
        tipo: "ok",
        texto: res.agendamentoAtivo
          ? `Agendamento ativado (${ROTULO_FREQ[res.frequencia]} · ${res.horarioBrasilia} BRT).`
          : "Agendamento atualizado/pausado.",
      });
      utils.integradorUniversal.listarQueries.invalidate();
    },
    onError: err => setAviso({ tipo: "erro", texto: err.message }),
  });

  const queriesBuscaConta = useMemo(
    () =>
      (queriesQuery.data ?? []).filter(
        q => q.tipoUso === "busca_conta_direto" && q.ativo
      ),
    [queriesQuery.data]
  );

  if (!estabelecimentoId) {
    return (
      <Alert>
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Selecione um estabelecimento</AlertTitle>
        <AlertDescription>
          Escolha uma unidade no seletor superior (ex.: Hospital Urológico) para gerenciar conexões, queries, busca de conta e BI.
        </AlertDescription>
      </Alert>
    );
  }

  function editarConexao(c: UniversalConexaoPublica) {
    setFormConexao({
      id: c.id,
      escopo: c.escopo,
      nome: c.nome,
      descricao: c.descricao,
      tipo: c.tipo,
      host: c.host,
      porta: String(c.porta),
      banco: c.banco,
      usuario: c.usuario,
      senha: "",
      perfilTls: c.perfilTls,
      caCertPem: "",
      ativo: c.ativo,
    });
    setEditandoConexao(true);
  }

  function editarQuery(q: UniversalQueryPublica) {
    setFormQuery({
      id: q.id,
      conexaoId: String(q.conexaoId),
      nome: q.nome,
      descricao: q.descricao,
      tipoUso: q.tipoUso,
      querySql: q.querySql,
      campoChave: q.campoChave,
      tabelaBiSlug: q.tabelaBiSlug,
      modoCarga: q.modoCarga,
      origemSistema: q.origemSistema,
      inativarAusentes: q.inativarAusentes,
      limiteQuedaPercentual: String(q.limiteQuedaPercentual),
      frequencia: q.frequencia,
      horarioBrasilia: q.horarioBrasilia,
      mapeamentoColunas: { ...q.mapeamentoColunas },
      ativo: q.ativo,
    });
    setPreviewResultado(null);
    setEditandoQuery(true);
  }

  function montarPayloadConexao() {
    return {
      id: formConexao.id,
      estabelecimentoId: estabelecimentoId!,
      escopo: formConexao.escopo,
      nome: formConexao.nome,
      descricao: formConexao.descricao,
      tipo: formConexao.tipo,
      host: formConexao.host,
      porta: Number(formConexao.porta) || 5432,
      banco: formConexao.banco,
      usuario: formConexao.usuario,
      senha: formConexao.senha,
      perfilTls: formConexao.perfilTls,
      caCertPem: formConexao.caCertPem,
      ativo: formConexao.ativo,
    };
  }

  return (
    <Card className="border-primary/20">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Server className="h-5 w-5 text-primary" />
              Integrador Universal Multi-Hospital
            </CardTitle>
            <CardDescription>
              Conexões diretas multi-banco (PostgreSQL, Oracle, SQL Server, MySQL), queries parametrizadas somente leitura, Busca de Conta ao vivo, Atendimentos sem Faturar e Datasets de BI.
            </CardDescription>
          </div>
          <Badge variant="outline" className="text-xs">
            IP de saída: 187.77.250.29
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {aviso && (
          <Alert variant={aviso.tipo === "erro" ? "destructive" : "default"}>
            {aviso.tipo === "erro" ? (
              <AlertCircle className="h-4 w-4" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            )}
            <AlertDescription>{aviso.texto}</AlertDescription>
          </Alert>
        )}

        <Tabs value={aba} onValueChange={setAba}>
          <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4">
            <TabsTrigger value="conexoes" disabled={!podeGerenciar}>
              <Database className="mr-1.5 h-4 w-4" />
              Conexões
            </TabsTrigger>
            <TabsTrigger value="queries" disabled={!podeGerenciar}>
              <Sparkles className="mr-1.5 h-4 w-4" />
              Queries & De-Para
            </TabsTrigger>
            <TabsTrigger value="busca_conta">
              <Search className="mr-1.5 h-4 w-4" />
              Busca Conta Direto
            </TabsTrigger>
            <TabsTrigger value="bi">
              <BarChart3 className="mr-1.5 h-4 w-4" />
              BI & Execuções
            </TabsTrigger>
          </TabsList>

          {/* ==================== ABA 1: CONEXÕES ==================== */}
          <TabsContent value="conexoes" className="space-y-4 pt-3">
            {conexoesQuery.data && !conexoesQuery.data.chaveCofreDisponivel && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  Chave de cofre EASYLOCAL_CONNECTION_ENCRYPTION_KEY não configurada no servidor. Configure no .env para salvar novas conexões.
                </AlertDescription>
              </Alert>
            )}

            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                Cadastre bancos diretos deste hospital ou utilize conexões compartilhadas (ex.: EASYLocal).
              </p>
              <Button
                size="sm"
                onClick={() => {
                  setFormConexao(novaConexaoForm());
                  setEditandoConexao(true);
                }}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Nova Conexão
              </Button>
            </div>

            {editandoConexao && (
              <Card className="bg-muted/30">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">
                    {formConexao.id ? "Editar Conexão" : "Nova Conexão de Banco"}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-3 md:grid-cols-3">
                    <div>
                      <Label>Nome da Conexão</Label>
                      <Input
                        placeholder="Ex.: Banco Hospital Urológico"
                        value={formConexao.nome}
                        onChange={e =>
                          setFormConexao(prev => ({ ...prev, nome: e.target.value }))
                        }
                      />
                    </div>
                    <div>
                      <Label>Banco de Dados (Motor)</Label>
                      <Select
                        value={formConexao.tipo}
                        onValueChange={v => {
                          const tipo = v as UniversalTipoBanco;
                          setFormConexao(prev => ({
                            ...prev,
                            tipo,
                            porta: PORTA_PADRAO[tipo],
                          }));
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="postgresql">PostgreSQL (Warleine / EASYLocal)</SelectItem>
                          <SelectItem value="oracle">Oracle (Tasy / SoulMV)</SelectItem>
                          <SelectItem value="sqlserver">SQL Server (Omni / Gesthor)</SelectItem>
                          <SelectItem value="mysql">MySQL / MariaDB</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>Perfil de Rede / TLS</Label>
                      <Select
                        value={formConexao.perfilTls}
                        onValueChange={v =>
                          setFormConexao(prev => ({
                            ...prev,
                            perfilTls: v as UniversalPerfilTls,
                          }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="rede_privada">Rede Privada / IP Fixo (Allowlist/VPN)</SelectItem>
                          <SelectItem value="sistema">TLS Público (DNS + CA Sistema)</SelectItem>
                          <SelectItem value="ca_privada">TLS CA Privada (DNS + PEM)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-4">
                    <div className="md:col-span-2">
                      <Label>Host (IP ou DNS)</Label>
                      <Input
                        placeholder="Ex.: 187.x.x.x ou db.hospital.com.br"
                        value={formConexao.host}
                        onChange={e =>
                          setFormConexao(prev => ({ ...prev, host: e.target.value }))
                        }
                      />
                    </div>
                    <div>
                      <Label>Porta</Label>
                      <Input
                        type="number"
                        value={formConexao.porta}
                        onChange={e =>
                          setFormConexao(prev => ({ ...prev, porta: e.target.value }))
                        }
                      />
                    </div>
                    <div>
                      <Label>Banco / Service Name</Label>
                      <Input
                        placeholder="Ex.: warleine ou ORCL"
                        value={formConexao.banco}
                        onChange={e =>
                          setFormConexao(prev => ({ ...prev, banco: e.target.value }))
                        }
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-3">
                    <div>
                      <Label>Usuário (Somente Leitura)</Label>
                      <Input
                        value={formConexao.usuario}
                        onChange={e =>
                          setFormConexao(prev => ({ ...prev, usuario: e.target.value }))
                        }
                      />
                    </div>
                    <div>
                      <Label>
                        Senha {formConexao.id ? "(em branco mantém atual)" : ""}
                      </Label>
                      <Input
                        type="password"
                        value={formConexao.senha}
                        onChange={e =>
                          setFormConexao(prev => ({ ...prev, senha: e.target.value }))
                        }
                      />
                    </div>
                    <div>
                      <Label>Escopo</Label>
                      <Select
                        value={formConexao.escopo}
                        disabled={!isAdminGlobal}
                        onValueChange={v =>
                          setFormConexao(prev => ({
                            ...prev,
                            escopo: v as UniversalEscopoConexao,
                          }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="estabelecimento">Somente este estabelecimento</SelectItem>
                          {isAdminGlobal && (
                            <SelectItem value="compartilhada">Compartilhada (Multi-Hospital)</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {formConexao.perfilTls === "ca_privada" && (
                    <div>
                      <Label>Certificado CA (PEM)</Label>
                      <Textarea
                        rows={4}
                        placeholder="-----BEGIN CERTIFICATE-----..."
                        value={formConexao.caCertPem}
                        onChange={e =>
                          setFormConexao(prev => ({
                            ...prev,
                            caCertPem: e.target.value,
                          }))
                        }
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={testarRascunhoMut.isPending}
                      onClick={() => testarRascunhoMut.mutate(montarPayloadConexao())}
                    >
                      <RefreshCw className="mr-1.5 h-4 w-4" />
                      Testar Conexão
                    </Button>
                    <Button
                      type="button"
                      disabled={salvarConexaoMut.isPending}
                      onClick={() => salvarConexaoMut.mutate(montarPayloadConexao())}
                    >
                      <Save className="mr-1.5 h-4 w-4" />
                      Salvar no Cofre
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setEditandoConexao(false)}
                    >
                      Cancelar
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            <div className="space-y-2">
              {(conexoesQuery.data?.conexoes ?? []).length === 0 ? (
                <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                  Nenhuma conexão universal cadastrada ainda. Clique em <strong>Nova Conexão</strong> para cadastrar o banco do Hospital Urológico.
                </p>
              ) : (
                (conexoesQuery.data?.conexoes ?? []).map(c => (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{c.nome}</span>
                        <Badge variant="secondary">{c.tipo.toUpperCase()}</Badge>
                        <Badge variant="outline">
                          {c.escopo === "compartilhada" ? "Compartilhada" : "Unidade"}
                        </Badge>
                        <Badge
                          variant={
                            c.statusConexao === "ok"
                              ? "default"
                              : c.statusConexao === "erro"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {c.statusConexao === "ok"
                            ? "Conectado"
                            : c.statusConexao === "erro"
                              ? "Erro"
                              : "Não testado"}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {c.host}:{c.porta} / {c.banco} · Usuário: {c.usuario} · TLS: {c.perfilTls}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={testarSalvaMut.isPending}
                        onClick={() =>
                          testarSalvaMut.mutate({
                            estabelecimentoId,
                            conexaoId: c.id,
                          })
                        }
                      >
                        Testar
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={listarCatalogoMut.isPending}
                        onClick={() =>
                          listarCatalogoMut.mutate({
                            estabelecimentoId,
                            conexaoId: c.id,
                          })
                        }
                      >
                        <Table2 className="mr-1 h-3.5 w-3.5" />
                        Catálogo
                      </Button>
                      {(isAdminGlobal || c.escopo !== "compartilhada") && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => editarConexao(c)}
                          >
                            Editar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              excluirConexaoMut.mutate({
                                estabelecimentoId,
                                conexaoId: c.id,
                              })
                            }
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {catalogoTabelas.length > 0 && (
              <div className="rounded-md border p-3">
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  Tabelas/Views detectadas na origem ({catalogoTabelas.length}):
                </p>
                <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                  {catalogoTabelas.slice(0, 80).map((t, i) => (
                    <Badge key={`${t.schema}.${t.tabela}.${i}`} variant="secondary" className="font-mono text-xs">
                      {t.schema ? `${t.schema}.${t.tabela}` : t.tabela}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </TabsContent>

          {/* ==================== ABA 2: QUERIES & DE-PARA ==================== */}
          <TabsContent value="queries" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                Cadastre queries SELECT somente leitura para Busca de Conta, Atendimentos sem Faturar ou Datasets de BI.
              </p>
              <Button
                size="sm"
                onClick={() => {
                  const firstConn = conexoesQuery.data?.conexoes?.[0];
                  setFormQuery({
                    ...novaQueryForm(),
                    conexaoId: firstConn ? String(firstConn.id) : "",
                  });
                  setPreviewResultado(null);
                  setEditandoQuery(true);
                }}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Nova Query
              </Button>
            </div>

            {editandoQuery && (
              <Card className="bg-muted/30">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">
                    {formQuery.id ? "Editar Query" : "Cadastrar Nova Query"}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Templates prontos */}
                  {(templatesQuery.data ?? []).length > 0 && (
                    <div>
                      <Label className="text-xs text-muted-foreground">
                        Aplicar Template Pronto por ERP (opcional)
                      </Label>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {(templatesQuery.data ?? []).map(tpl => (
                          <Button
                            key={tpl.id}
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setFormQuery(prev => ({
                                ...prev,
                                nome: tpl.nome,
                                descricao: tpl.descricao,
                                tipoUso: tpl.tipoUso,
                                querySql: tpl.querySql,
                                campoChave: tpl.campoChave,
                                mapeamentoColunas: { ...tpl.mapeamentoSugerido },
                              }))
                            }
                          >
                            {tpl.nome}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid gap-3 md:grid-cols-3">
                    <div>
                      <Label>Nome da Query</Label>
                      <Input
                        placeholder="Ex.: Busca Conta Urológico"
                        value={formQuery.nome}
                        onChange={e =>
                          setFormQuery(prev => ({ ...prev, nome: e.target.value }))
                        }
                      />
                    </div>
                    <div>
                      <Label>Conexão de Origem</Label>
                      <Select
                        value={formQuery.conexaoId}
                        onValueChange={v =>
                          setFormQuery(prev => ({ ...prev, conexaoId: v }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione uma conexão" />
                        </SelectTrigger>
                        <SelectContent>
                          {(conexoesQuery.data?.conexoes ?? []).map(c => (
                            <SelectItem key={c.id} value={String(c.id)}>
                              {c.nome} ({c.tipo})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>Finalidade (Domínio)</Label>
                      <Select
                        value={formQuery.tipoUso}
                        onValueChange={v =>
                          setFormQuery(prev => ({
                            ...prev,
                            tipoUso: v as UniversalTipoUsoQuery,
                          }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="busca_conta_direto">1. Busca de Conta Direto (Tempo Real)</SelectItem>
                          <SelectItem value="atendimentos_sem_faturar">2. Atendimentos sem Faturar</SelectItem>
                          <SelectItem value="dataset_bi">3. Relatórios / Dataset de BI</SelectItem>
                          <SelectItem value="faturamento">4. Faturamento / Conciliação</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div>
                    <Label>
                      Consulta SQL (Somente SELECT / WITH · Use parâmetros como{" "}
                      <code>:numero_conta</code> ou <code>:estabelecimento_id</code>)
                    </Label>
                    <Textarea
                      rows={8}
                      className="font-mono text-xs"
                      placeholder="SELECT ... FROM ... WHERE ..."
                      value={formQuery.querySql}
                      onChange={e =>
                        setFormQuery(prev => ({ ...prev, querySql: e.target.value }))
                      }
                    />
                  </div>

                  <div className="grid gap-3 md:grid-cols-4">
                    <div>
                      <Label>Campo Chave (Upsert)</Label>
                      <Input
                        placeholder="Ex.: numatend ou chave_bi"
                        value={formQuery.campoChave}
                        onChange={e =>
                          setFormQuery(prev => ({
                            ...prev,
                            campoChave: e.target.value,
                          }))
                        }
                      />
                    </div>
                    {formQuery.tipoUso === "dataset_bi" && (
                      <div>
                        <Label>Slug da Tabela BI</Label>
                        <Input
                          placeholder="Ex.: faturamento_mensal"
                          value={formQuery.tabelaBiSlug}
                          onChange={e =>
                            setFormQuery(prev => ({
                              ...prev,
                              tabelaBiSlug: e.target.value,
                            }))
                          }
                        />
                      </div>
                    )}
                    {formQuery.tipoUso !== "busca_conta_direto" && (
                      <>
                        <div>
                          <Label>Modo de Carga</Label>
                          <Select
                            value={formQuery.modoCarga}
                            onValueChange={v =>
                              setFormQuery(prev => ({
                                ...prev,
                                modoCarga: v as UniversalModoCarga,
                              }))
                            }
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="snapshot">Snapshot Completo</SelectItem>
                              <SelectItem value="incremental">Incremental (Upsert)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Origem Sistema</Label>
                          <Input
                            placeholder="Ex.: WARLEINE ou TASY"
                            value={formQuery.origemSistema}
                            onChange={e =>
                              setFormQuery(prev => ({
                                ...prev,
                                origemSistema: e.target.value,
                              }))
                            }
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {/* Teste de parâmetros + prévia */}
                  {(() => {
                    const paramsDetectados = detectarParametrosSqlClient(formQuery.querySql);
                    const usaPosicional =
                      paramsDetectados.length === 0 &&
                      formQuery.tipoUso === "busca_conta_direto";
                    const listaParams = usaPosicional
                      ? ["numero_conta"]
                      : paramsDetectados;
                    if (listaParams.length === 0) return null;
                    return (
                      <div className="grid gap-3 md:grid-cols-3">
                        {listaParams.map(param => (
                          <div key={param}>
                            <Label className="text-xs">
                              {usaPosicional
                                ? "Valor de teste (Nº Conta / Atendimento)"
                                : `Valor de teste para :${param}`}
                            </Label>
                            <Input
                              placeholder="Ex.: 12345"
                              value={paramsTesteTexto[param] ?? ""}
                              onChange={e =>
                                setParamsTesteTexto(prev => ({
                                  ...prev,
                                  [param]: e.target.value,
                                  ...(usaPosicional
                                    ? {
                                        numero_atendimento: e.target.value,
                                        termo: e.target.value,
                                      }
                                    : {}),
                                }))
                              }
                            />
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  {/* De-Para visual para Atendimentos sem Faturar */}
                  {formQuery.tipoUso === "atendimentos_sem_faturar" && (
                    <div className="rounded-md border bg-background p-3 space-y-2">
                      <p className="text-xs font-semibold">
                        De-Para de Colunas (Origem → Atendimentos Unificados)
                      </p>
                      <div className="grid gap-2 md:grid-cols-3">
                        {CAMPOS_CANONICOS_ATENDIMENTOS.slice(0, 12).map(c => {
                          const colAtual =
                            Object.entries(formQuery.mapeamentoColunas).find(
                              ([, dest]) => dest === c.campo
                            )?.[0] ?? "";
                          return (
                            <div key={c.campo}>
                              <Label className="text-xs">
                                {c.rotulo} {c.obrigatorio ? "*" : ""}
                              </Label>
                              <Input
                                className="h-8 text-xs font-mono"
                                placeholder={`Coluna SQL → ${c.campo}`}
                                value={colAtual}
                                onChange={e => {
                                  const novoNome = e.target.value.trim();
                                  setFormQuery(prev => {
                                    const next = { ...prev.mapeamentoColunas };
                                    for (const [k, v] of Object.entries(next)) {
                                      if (v === c.campo) delete next[k];
                                    }
                                    if (novoNome) next[novoNome] = c.campo;
                                    return { ...prev, mapeamentoColunas: next };
                                  });
                                }}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {previewResultado && (
                    <div className="rounded-md border bg-background p-3 space-y-2">
                      <p className="text-xs font-medium">
                        Prévia ({previewResultado.totalLido} linhas · {previewResultado.duracaoMs} ms)
                      </p>
                      <div className="max-h-52 overflow-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b text-left">
                              {previewResultado.colunas.map(col => (
                                <th key={col} className="p-1.5 font-mono">
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {previewResultado.linhas.map((row, idx) => (
                              <tr key={idx} className="border-b">
                                {previewResultado.colunas.map(col => (
                                  <td key={col} className="p-1.5">
                                    {String(row[col] ?? "")}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={testarQueryMut.isPending || !formQuery.conexaoId}
                      onClick={() =>
                        testarQueryMut.mutate({
                          estabelecimentoId,
                          conexaoId: Number(formQuery.conexaoId),
                          querySql: formQuery.querySql,
                          parametrosTeste: paramsTesteTexto,
                        })
                      }
                    >
                      <Play className="mr-1.5 h-4 w-4" />
                      Testar Query (Prévia 10 linhas)
                    </Button>
                    <Button
                      type="button"
                      disabled={salvarQueryMut.isPending || !formQuery.conexaoId}
                      onClick={() =>
                        salvarQueryMut.mutate({
                          id: formQuery.id,
                          estabelecimentoId,
                          conexaoId: Number(formQuery.conexaoId),
                          nome: formQuery.nome,
                          descricao: formQuery.descricao,
                          tipoUso: formQuery.tipoUso,
                          querySql: formQuery.querySql,
                          parametros: [],
                          mapeamentoColunas: formQuery.mapeamentoColunas,
                          campoChave: formQuery.campoChave,
                          tabelaBiSlug: formQuery.tabelaBiSlug,
                          modoCarga: formQuery.modoCarga,
                          origemSistema: formQuery.origemSistema,
                          inativarAusentes: formQuery.inativarAusentes,
                          limiteQuedaPercentual:
                            Number(formQuery.limiteQuedaPercentual) || 50,
                          frequencia: formQuery.frequencia,
                          horarioBrasilia: formQuery.horarioBrasilia,
                          ativo: formQuery.ativo,
                        })
                      }
                    >
                      <Save className="mr-1.5 h-4 w-4" />
                      Salvar Query
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setEditandoQuery(false)}
                    >
                      Cancelar
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            <div className="space-y-2">
              {(queriesQuery.data ?? []).length === 0 ? (
                <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                  Nenhuma query cadastrada para esta unidade. Clique em <strong>Nova Query</strong> e use um dos templates prontos.
                </p>
              ) : (
                (queriesQuery.data ?? []).map(q => (
                  <div
                    key={q.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{q.nome}</span>
                        <Badge variant="secondary">{ROTULO_USO[q.tipoUso]}</Badge>
                        <Badge variant="outline">{q.conexaoNome || `Conexão #${q.conexaoId}`}</Badge>
                        {q.agendamentoAtivo && (
                          <Badge className="bg-emerald-600 text-white">
                            <Clock className="mr-1 h-3 w-3" />
                            {ROTULO_FREQ[q.frequencia]} ({q.horarioBrasilia} BRT)
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {q.tabelaBiFisica ? `Tabela BI: ${q.tabelaBiFisica} · ` : ""}
                        Última carga: {q.ultimaSincronizacao ? new Date(q.ultimaSincronizacao).toLocaleString("pt-BR") : "Nunca"} · Registros: {q.totalRegistrosImportados}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {q.tipoUso !== "busca_conta_direto" && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={executarAgoraMut.isPending}
                            onClick={() =>
                              executarAgoraMut.mutate({
                                estabelecimentoId,
                                queryId: q.id,
                                apenasPrevia: true,
                              })
                            }
                          >
                            Prévia
                          </Button>
                          <Button
                            size="sm"
                            disabled={executarAgoraMut.isPending}
                            onClick={() =>
                              executarAgoraMut.mutate({
                                estabelecimentoId,
                                queryId: q.id,
                                apenasPrevia: false,
                              })
                            }
                          >
                            <Play className="mr-1 h-3.5 w-3.5" />
                            Executar Agora
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={agendamentoMut.isPending}
                            onClick={() =>
                              agendamentoMut.mutate({
                                estabelecimentoId,
                                queryId: q.id,
                                acao: q.agendamentoAtivo ? "pausar" : "ativar",
                                frequencia:
                                  q.frequencia === "manual" ? "diario" : q.frequencia,
                                horarioBrasilia: q.horarioBrasilia || "07:00",
                              })
                            }
                          >
                            <Clock className="mr-1 h-3.5 w-3.5" />
                            {q.agendamentoAtivo ? "Pausar Cron" : "Agendar Diário"}
                          </Button>
                        </>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => editarQuery(q)}
                      >
                        Editar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          excluirQueryMut.mutate({
                            estabelecimentoId,
                            queryId: q.id,
                          })
                        }
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </TabsContent>

          {/* ==================== ABA 3: BUSCA CONTA DIRETO ==================== */}
          <TabsContent value="busca_conta" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-64">
                <Label>Query de Busca</Label>
                <Select value={queryContaId} onValueChange={setQueryContaId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Padrão ativa da unidade</SelectItem>
                    {queriesBuscaConta.map(q => (
                      <SelectItem key={q.id} value={String(q.id)}>
                        {q.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1 min-w-[220px]">
                <Label>Nº da Conta, Atendimento ou Guia</Label>
                <Input
                  placeholder="Digite o número e pressione Buscar..."
                  value={termoConta}
                  onChange={e => setTermoConta(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && termoConta.trim()) {
                      buscarContaMut.mutate({
                        estabelecimentoId,
                        queryId:
                          queryContaId === "auto" ? undefined : Number(queryContaId),
                        termo: termoConta.trim(),
                        forcarAtualizacao: false,
                      });
                    }
                  }}
                />
              </div>
              <Button
                disabled={buscarContaMut.isPending || !termoConta.trim()}
                onClick={() =>
                  buscarContaMut.mutate({
                    estabelecimentoId,
                    queryId:
                      queryContaId === "auto" ? undefined : Number(queryContaId),
                    termo: termoConta.trim(),
                    forcarAtualizacao: false,
                  })
                }
              >
                <Search className="mr-1.5 h-4 w-4" />
                Buscar no Hospital
              </Button>
              {resultadoConta && (
                <Button
                  variant="outline"
                  disabled={buscarContaMut.isPending || !termoConta.trim()}
                  onClick={() =>
                    buscarContaMut.mutate({
                      estabelecimentoId,
                      queryId:
                        queryContaId === "auto" ? undefined : Number(queryContaId),
                      termo: termoConta.trim(),
                      forcarAtualizacao: true,
                    })
                  }
                >
                  <RefreshCw className="mr-1.5 h-4 w-4" />
                  Atualizar Agora
                </Button>
              )}
            </div>

            {resultadoConta && (
              <div className="space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    <strong>{resultadoConta.queryNome}</strong> · Origem: {resultadoConta.conexaoNome} · {resultadoConta.totalLido} registro(s) ({resultadoConta.duracaoMs} ms)
                  </span>
                  <Badge variant={resultadoConta.emCache ? "secondary" : "default"}>
                    {resultadoConta.emCache ? "Cache (60s)" : "Tempo Real"}
                  </Badge>
                </div>
                {resultadoConta.linhas.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    Nenhum registro encontrado para este número na origem.
                  </p>
                ) : (
                  <div className="max-h-96 overflow-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 text-left">
                          {resultadoConta.colunas.map(col => (
                            <th key={col} className="p-2 font-mono">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {resultadoConta.linhas.map((row, idx) => (
                          <tr key={idx} className="border-b hover:bg-muted/20">
                            {resultadoConta.colunas.map(col => (
                              <td key={col} className="p-2 whitespace-nowrap">
                                {String(row[col] ?? "")}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          {/* ==================== ABA 4: DATASETS BI & HISTÓRICO ==================== */}
          <TabsContent value="bi" className="space-y-4 pt-3">
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Datasets de BI Gerenciados</h3>
              {(datasetsBiQuery.data ?? []).length === 0 ? (
                <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
                  Nenhum dataset de BI cadastrado. Crie uma query com finalidade <strong>Relatórios / Dataset de BI</strong>.
                </p>
              ) : (
                (datasetsBiQuery.data ?? []).map(ds => (
                  <div
                    key={ds.queryId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                  >
                    <div>
                      <p className="font-medium text-sm">{ds.nome}</p>
                      <p className="text-xs text-muted-foreground font-mono">
                        {ds.tabelaFisica} · {ds.totalRegistros} registro(s) · Última carga:{" "}
                        {ds.ultimaSincronizacao
                          ? new Date(ds.ultimaSincronizacao).toLocaleString("pt-BR")
                          : "Nunca"}
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDatasetSelecionadoId(ds.queryId);
                          setPaginaBi(1);
                        }}
                      >
                        Visualizar Dados
                      </Button>
                      {podeGerenciar && (
                        <Button
                          size="sm"
                          disabled={executarAgoraMut.isPending}
                          onClick={() =>
                            executarAgoraMut.mutate({
                              estabelecimentoId,
                              queryId: ds.queryId,
                              apenasPrevia: false,
                            })
                          }
                        >
                          Atualizar Dataset
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {datasetSelecionadoId && consultaBiQuery.data && (
              <div className="space-y-2 rounded-md border p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">
                    {consultaBiQuery.data.nome} ({consultaBiQuery.data.total} registros)
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={paginaBi <= 1}
                      onClick={() => setPaginaBi(p => Math.max(1, p - 1))}
                    >
                      Anterior
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        paginaBi * consultaBiQuery.data.tamanhoPagina >=
                        consultaBiQuery.data.total
                      }
                      onClick={() => setPaginaBi(p => p + 1)}
                    >
                      Próxima
                    </Button>
                  </div>
                </div>
                <div className="max-h-72 overflow-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b bg-muted/40 text-left">
                        {consultaBiQuery.data.colunas.map(col => (
                          <th key={col} className="p-1.5 font-mono">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {consultaBiQuery.data.linhas.map((row, idx) => (
                        <tr key={idx} className="border-b">
                          {consultaBiQuery.data.colunas.map(col => (
                            <td key={col} className="p-1.5 whitespace-nowrap">
                              {String(row[col] ?? "")}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {podeGerenciar && (
              <div className="space-y-2 pt-2">
                <h3 className="text-sm font-semibold">Histórico de Execuções Recentes</h3>
                <div className="max-h-60 overflow-auto rounded-md border">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b bg-muted/40 text-left">
                        <th className="p-2">Query</th>
                        <th className="p-2">Status</th>
                        <th className="p-2">Lidos</th>
                        <th className="p-2">Inseridos</th>
                        <th className="p-2">Atualizados</th>
                        <th className="p-2">Duração</th>
                        <th className="p-2">Início</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(historicoQuery.data ?? []).map(h => (
                        <tr key={h.id} className="border-b">
                          <td className="p-2 font-medium">{h.queryNome}</td>
                          <td className="p-2">
                            <Badge
                              variant={
                                h.status === "sucesso"
                                  ? "default"
                                  : h.status === "erro"
                                    ? "destructive"
                                    : "secondary"
                              }
                            >
                              {h.status}
                            </Badge>
                          </td>
                          <td className="p-2">{h.registrosLidos}</td>
                          <td className="p-2">{h.registrosInseridos}</td>
                          <td className="p-2">{h.registrosAtualizados}</td>
                          <td className="p-2">{h.duracaoMs ? `${h.duracaoMs} ms` : "-"}</td>
                          <td className="p-2">
                            {h.iniciadoEm
                              ? new Date(h.iniciadoEm).toLocaleString("pt-BR")
                              : "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
