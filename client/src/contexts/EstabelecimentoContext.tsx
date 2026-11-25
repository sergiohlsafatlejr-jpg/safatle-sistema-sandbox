import { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { trpc } from '@/lib/trpc';
import { useAuth } from '@/_core/hooks/useAuth';

export interface Estabelecimento {
  id: number;
  nome: string;
  cnpj: string | null;
  endereco: string | null;
  ativo: string;
}

// Estabelecimento virtual para "Todos"
export const TODOS_ESTABELECIMENTOS: Estabelecimento = {
  id: 0,
  nome: 'Todos os Estabelecimentos',
  cnpj: null,
  endereco: null,
  ativo: 'sim',
};

// Tipo para permissões de módulo
export type ModuloPermissao = 
  | "dashboard" 
  | "arquivos" 
  | "comparacoes" 
  | "faturamento" 
  | "tabelasPreco" 
  | "analiseGlosa" 
  | "dicionarioGlosas" 
  | "recursosGlosa" 
  | "convenios" 
  | "regrasNegocio" 
  | "produtividade" 
  | "estabelecimentos" 
  | "permissoes"
  | "importacaoTasy"
  | "contasFaturadas"
  | "relatoriosTasy"
  | "relatoriosBi"
  | "conciliacaoContasPagas"
  | "recebimentosXml"
  | "recebimentosExcel"
  | "demonstrativo"
  | "contaConvenio"
  | "recursos"
  | "atendimentos"
  | "atendimentosFaturar"
  // Permissões granulares por relatório
  | "relFaturadoRecebido"
  | "relPrevisaoPagamentosImec"
  | "relLaboratorio"
  | "relUltrassom"
  | "relVisitaHospitalar"
  | "relVisitasFaturadasXml"
  | "relOxUti"
  | "relOxUtiFaturado"
  | "relResumoPacienteOxUti"
  | "relFisioterapia"
  | "relComparativoMesAMes"
  | "relRecebimentoGeral"
  | "relFaturamento"
  | "relAtendimentos"
  | "relCustos"
  | "relatoriosGlosasBi"
  | "relNaoRecebidos"
  | "relPrevisaoGlosa"
  | "faturamentoExterno"
  // Módulos Safatle
  | "painelExecutivo"
  | "visaoGeral"
  | "financeiro"
  | "contratos"
  | "propostas"
  | "recursosHumanos"
  | "atendimentosConsolidados"
  | "nfseConsolidado";

interface PermissoesModulo {
  acessoDashboard: "sim" | "nao";
  acessoArquivos: "sim" | "nao";
  acessoComparacoes: "sim" | "nao";
  acessoFaturamento: "sim" | "nao";
  acessoTabelasPreco: "sim" | "nao";
  acessoAnaliseGlosa: "sim" | "nao";
  acessoDicionarioGlosas: "sim" | "nao";
  acessoRecursosGlosa: "sim" | "nao";
  acessoConvenios: "sim" | "nao";
  acessoRegrasNegocio: "sim" | "nao";
  acessoProdutividade: "sim" | "nao";
  acessoEstabelecimentos: "sim" | "nao";
  acessoPermissoes: "sim" | "nao";
  acessoImportacaoTasy: "sim" | "nao";
  acessoContasFaturadas: "sim" | "nao";
  acessoRelatoriosTasy: "sim" | "nao";
  acessoRelatoriosBi: "sim" | "nao";
  acessoConciliacaoContasPagas: "sim" | "nao";
  acessoRecebimentosXml: "sim" | "nao";
  acessoRecebimentosExcel: "sim" | "nao";
  acessoDemonstrativo: "sim" | "nao";
  acessoContaConvenio: "sim" | "nao";
  acessoRecursos: "sim" | "nao";
  acessoAtendimentos: "sim" | "nao";
  acessoAtendimentosFaturar: "sim" | "nao";
  // Permissões granulares por relatório
  acessoRelFaturadoRecebido: "sim" | "nao";
  acessoRelPrevisaoPagamentosImec: "sim" | "nao";
  acessoRelLaboratorio: "sim" | "nao";
  acessoRelUltrassom: "sim" | "nao";
  acessoRelVisitaHospitalar: "sim" | "nao";
  acessoRelVisitasFaturadasXml: "sim" | "nao";
  acessoRelOxUti: "sim" | "nao";
  acessoRelOxUtiFaturado: "sim" | "nao";
  acessoRelResumoPacienteOxUti: "sim" | "nao";
  acessoRelFisioterapia: "sim" | "nao";
  acessoRelComparativoMesAMes: "sim" | "nao";
  acessoRelRecebimentoGeral: "sim" | "nao";
  acessoRelFaturamento: "sim" | "nao";
  acessoRelAtendimentos: "sim" | "nao";
  acessoRelCustos: "sim" | "nao";
  acessoRelatoriosGlosasBi: "sim" | "nao";
  acessoRelNaoRecebidos: "sim" | "nao";
  acessoRelPrevisaoGlosa: "sim" | "nao";
  acessoFaturamentoExterno: "sim" | "nao";
  // Módulos Safatle
  acessoPainelExecutivo: "sim" | "nao";
  acessoVisaoGeral: "sim" | "nao";
  acessoFinanceiro: "sim" | "nao";
  acessoContratos: "sim" | "nao";
  acessoPropostas: "sim" | "nao";
  acessoRecursosHumanos: "sim" | "nao";
  acessoAtendimentosConsolidados: "sim" | "nao";
  acessoNfseConsolidado: "sim" | "nao";
  grupoServico: string | null;
}

interface EstabelecimentoContextType {
  estabelecimentos: Estabelecimento[];
  estabelecimentosOperacionais: Estabelecimento[];
  estabelecimentoAtual: Estabelecimento | null;
  setEstabelecimentoAtual: (estabelecimento: Estabelecimento | null) => void;
  isLoading: boolean;
  selecionado: boolean;
  visualizandoTodos: boolean;
  podeVerTodosEstabelecimentos: boolean;
  isGestor: boolean;
  // Novas propriedades para permissões
  permissoesModulo: PermissoesModulo | null;
  temAcessoModulo: (modulo: ModuloPermissao) => boolean;
  temAcessoModuloNoEstabelecimento: (modulo: ModuloPermissao, estabelecimentoId: number) => boolean;
  grupoServico: string | null;
}

const EstabelecimentoContext = createContext<EstabelecimentoContextType | undefined>(undefined);

const STORAGE_KEY = 'hospital_estabelecimento_id';

// Mapeamento de módulo para campo de permissão
const moduloParaCampo: Record<ModuloPermissao, keyof PermissoesModulo> = {
  dashboard: "acessoDashboard",
  arquivos: "acessoArquivos",
  comparacoes: "acessoComparacoes",
  faturamento: "acessoFaturamento",
  tabelasPreco: "acessoTabelasPreco",
  analiseGlosa: "acessoAnaliseGlosa",
  dicionarioGlosas: "acessoDicionarioGlosas",
  recursosGlosa: "acessoRecursosGlosa",
  convenios: "acessoConvenios",
  regrasNegocio: "acessoRegrasNegocio",
  produtividade: "acessoProdutividade",
  estabelecimentos: "acessoEstabelecimentos",
  permissoes: "acessoPermissoes",
  importacaoTasy: "acessoImportacaoTasy",
  contasFaturadas: "acessoContasFaturadas",
  relatoriosTasy: "acessoRelatoriosTasy",
  relatoriosBi: "acessoRelatoriosBi",
  conciliacaoContasPagas: "acessoConciliacaoContasPagas",
  recebimentosXml: "acessoRecebimentosXml",
  recebimentosExcel: "acessoRecebimentosExcel",
  demonstrativo: "acessoDemonstrativo",
  contaConvenio: "acessoContaConvenio",
  recursos: "acessoRecursos",
  atendimentos: "acessoAtendimentos",
  atendimentosFaturar: "acessoAtendimentosFaturar",
  // Permissões granulares por relatório
  relFaturadoRecebido: "acessoRelFaturadoRecebido",
  relPrevisaoPagamentosImec: "acessoRelPrevisaoPagamentosImec",
  relLaboratorio: "acessoRelLaboratorio",
  relUltrassom: "acessoRelUltrassom",
  relVisitaHospitalar: "acessoRelVisitaHospitalar",
  relVisitasFaturadasXml: "acessoRelVisitasFaturadasXml",
  relOxUti: "acessoRelOxUti",
  relOxUtiFaturado: "acessoRelOxUtiFaturado",
  relResumoPacienteOxUti: "acessoRelResumoPacienteOxUti",
  relFisioterapia: "acessoRelFisioterapia",
  relComparativoMesAMes: "acessoRelComparativoMesAMes",
  relRecebimentoGeral: "acessoRelRecebimentoGeral",
  relFaturamento: "acessoRelFaturamento",
  relAtendimentos: "acessoRelAtendimentos",
  relCustos: "acessoRelCustos",
  relatoriosGlosasBi: "acessoRelatoriosGlosasBi",
  relNaoRecebidos: "acessoRelNaoRecebidos",
  relPrevisaoGlosa: "acessoRelPrevisaoGlosa",
  faturamentoExterno: "acessoFaturamentoExterno",
  // Módulos Safatle
  painelExecutivo: "acessoPainelExecutivo",
  visaoGeral: "acessoVisaoGeral",
  financeiro: "acessoFinanceiro",
  contratos: "acessoContratos",
  propostas: "acessoPropostas",
  recursosHumanos: "acessoRecursosHumanos",
  atendimentosConsolidados: "acessoAtendimentosConsolidados",
  nfseConsolidado: "acessoNfseConsolidado",
};

export function EstabelecimentoProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userIdAtual = user?.id ?? null;
  const lastUserIdRef = useRef<number | null>(userIdAtual);
  const [estabelecimentoAtual, setEstabelecimentoAtualState] = useState<Estabelecimento | null>(null);
  const [selecionado, setSelecionado] = useState(false);

  // Limpa imediatamente o estabelecimento selecionado em logout ou troca de usuário
  // para evitar reaproveitar unidade/permissão de identidade anterior.
  useEffect(() => {
    if (lastUserIdRef.current !== userIdAtual) {
      lastUserIdRef.current = userIdAtual;
      setEstabelecimentoAtualState(null);
      setSelecionado(false);
      if (userIdAtual === null) {
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch {
          // ignore
        }
      }
    }
  }, [userIdAtual]);

  // Buscar estabelecimentos permitidos para navegação (exclui vínculos somenteEsteira)
  const { data: estabelecimentosPermitidosRaw = [], isLoading: loadingPermitidos } =
    trpc.permissoes.estabelecimentosPermitidos.useQuery(undefined, {
      enabled: !!userIdAtual,
    });

  // Buscar todos os estabelecimentos operacionais (inclui hospitais operados via Esteira SAFATLE)
  const { data: estabelecimentosOperacionaisRaw = [] } =
    trpc.permissoes.estabelecimentosOperacionais.useQuery(undefined, {
      enabled: !!userIdAtual,
    });

  // Verificar se é gestor
  const { data: isGestorRaw = false, isLoading: loadingGestor } =
    trpc.permissoes.verificarGestor.useQuery(undefined, {
      enabled: !!userIdAtual,
    });

  // Buscar permissões do usuário
  const { data: minhasPermissoesRaw = [], isLoading: loadingPermissoes } =
    trpc.permissoes.minhasPermissoes.useQuery(undefined, {
      enabled: !!userIdAtual,
    });

  const estabelecimentosPermitidos = userIdAtual ? estabelecimentosPermitidosRaw : [];
  const estabelecimentosOperacionaisData = userIdAtual ? estabelecimentosOperacionaisRaw : [];
  const isGestor = userIdAtual ? isGestorRaw : false;
  const minhasPermissoes = userIdAtual ? minhasPermissoesRaw : [];

  // Usar estabelecimentos permitidos para navegação e operacionais para filtros internos da Central
  const estabelecimentos = estabelecimentosPermitidos;
  const estabelecimentosOperacionais =
    estabelecimentosOperacionaisData.length > 0
      ? estabelecimentosOperacionaisData
      : estabelecimentosPermitidos;
  const isLoading = loadingPermitidos || loadingGestor || loadingPermissoes;
  const podeVerTodosEstabelecimentos =
    estabelecimentos.length > 1 && (user?.role === "admin" || isGestor);

  // Obter permissões do estabelecimento atual
  const permissoesModulo: PermissoesModulo | null = (() => {
    if (!estabelecimentoAtual || estabelecimentoAtual.id === 0) {
      // Apenas administrador do sistema recebe acesso global sem unidade selecionada.
      if (user?.role === "admin") {
        return {
          acessoDashboard: "sim",
          acessoArquivos: "sim",
          acessoComparacoes: "sim",
          acessoFaturamento: "sim",
          acessoTabelasPreco: "sim",
          acessoAnaliseGlosa: "sim",
          acessoDicionarioGlosas: "sim",
          acessoRecursosGlosa: "sim",
          acessoConvenios: "sim",
          acessoRegrasNegocio: "sim",
          acessoProdutividade: "sim",
          acessoEstabelecimentos: "sim",
          acessoPermissoes: "sim",
          acessoImportacaoTasy: "sim",
          acessoContasFaturadas: "sim",
          acessoRelatoriosTasy: "sim",
          acessoRelatoriosBi: "sim",
          acessoConciliacaoContasPagas: "sim",
          acessoRecebimentosXml: "sim",
          acessoRecebimentosExcel: "sim",
          acessoDemonstrativo: "sim",
          acessoContaConvenio: "sim",
          acessoRecursos: "sim",
          acessoAtendimentos: "sim",
          acessoAtendimentosFaturar: "sim",
          acessoRelFaturadoRecebido: "sim",
          acessoRelPrevisaoPagamentosImec: "sim",
          acessoRelLaboratorio: "sim",
          acessoRelUltrassom: "sim",
          acessoRelVisitaHospitalar: "sim",
          acessoRelVisitasFaturadasXml: "sim",
          acessoRelOxUti: "sim",
          acessoRelOxUtiFaturado: "sim",
          acessoRelResumoPacienteOxUti: "sim",
          acessoRelFisioterapia: "sim",
          acessoRelComparativoMesAMes: "sim",
          acessoRelRecebimentoGeral: "sim",
          acessoRelFaturamento: "sim",
          acessoRelAtendimentos: "sim",
          acessoRelCustos: "sim",
          acessoRelatoriosGlosasBi: "sim",
          acessoRelNaoRecebidos: "sim",
          acessoRelPrevisaoGlosa: "sim",
          acessoFaturamentoExterno: "sim",
          // Módulos Safatle
          acessoPainelExecutivo: "sim",
          acessoVisaoGeral: "sim",
          acessoFinanceiro: "sim",
          acessoContratos: "sim",
          acessoPropostas: "sim",
          acessoRecursosHumanos: "sim",
          acessoAtendimentosConsolidados: "sim",
          acessoNfseConsolidado: "sim",
          grupoServico: "administrador",
        };
      }

      return null;
    }

    // Buscar permissão específica do estabelecimento
    const permissao = minhasPermissoes.find(
      (p: any) => p.estabelecimentoId === estabelecimentoAtual.id
    );

    if (!permissao) {
      // Se não tem permissão específica mas é admin, dar acesso total
      if (user?.role === "admin") {
        return {
          acessoDashboard: "sim",
          acessoArquivos: "sim",
          acessoComparacoes: "sim",
          acessoFaturamento: "sim",
          acessoTabelasPreco: "sim",
          acessoAnaliseGlosa: "sim",
          acessoDicionarioGlosas: "sim",
          acessoRecursosGlosa: "sim",
          acessoConvenios: "sim",
          acessoRegrasNegocio: "sim",
          acessoProdutividade: "sim",
          acessoEstabelecimentos: "sim",
          acessoPermissoes: "sim",
          acessoImportacaoTasy: "sim",
          acessoContasFaturadas: "sim",
          acessoRelatoriosTasy: "sim",
          acessoRelatoriosBi: "sim",
          acessoConciliacaoContasPagas: "sim",
          acessoRecebimentosXml: "sim",
          acessoRecebimentosExcel: "sim",
          acessoDemonstrativo: "sim",
          acessoContaConvenio: "sim",
          acessoRecursos: "sim",
          acessoAtendimentos: "sim",
          acessoAtendimentosFaturar: "sim",
          acessoRelFaturadoRecebido: "sim",
          acessoRelPrevisaoPagamentosImec: "sim",
          acessoRelLaboratorio: "sim",
          acessoRelUltrassom: "sim",
          acessoRelVisitaHospitalar: "sim",
          acessoRelVisitasFaturadasXml: "sim",
          acessoRelOxUti: "sim",
          acessoRelOxUtiFaturado: "sim",
          acessoRelResumoPacienteOxUti: "sim",
          acessoRelFisioterapia: "sim",
          acessoRelComparativoMesAMes: "sim",
          acessoRelRecebimentoGeral: "sim",
          acessoRelFaturamento: "sim",
          acessoRelAtendimentos: "sim",
          acessoRelCustos: "sim",
          acessoRelatoriosGlosasBi: "sim",
          acessoRelNaoRecebidos: "sim",
          acessoRelPrevisaoGlosa: "sim",
          acessoFaturamentoExterno: "sim",
          // Módulos Safatle
          acessoPainelExecutivo: "sim",
          acessoVisaoGeral: "sim",
          acessoFinanceiro: "sim",
          acessoContratos: "sim",
          acessoPropostas: "sim",
          acessoRecursosHumanos: "sim",
          acessoAtendimentosConsolidados: "sim",
          acessoNfseConsolidado: "sim",
          grupoServico: "administrador",
        };
      }
      return null;
    }

    return {
      acessoDashboard: permissao.acessoDashboard || "nao",
      acessoArquivos: permissao.acessoArquivos || "nao",
      acessoComparacoes: permissao.acessoComparacoes || "nao",
      acessoFaturamento: permissao.acessoFaturamento || "nao",
      acessoTabelasPreco: permissao.acessoTabelasPreco || "nao",
      acessoAnaliseGlosa: permissao.acessoAnaliseGlosa || "nao",
      acessoDicionarioGlosas: permissao.acessoDicionarioGlosas || "nao",
      acessoRecursosGlosa: permissao.acessoRecursosGlosa || "nao",
      acessoConvenios: permissao.acessoConvenios || "nao",
      acessoRegrasNegocio: permissao.acessoRegrasNegocio || "nao",
      acessoProdutividade: permissao.acessoProdutividade || "nao",
      acessoEstabelecimentos: permissao.acessoEstabelecimentos || "nao",
      acessoPermissoes: permissao.acessoPermissoes || "nao",
      acessoImportacaoTasy: permissao.acessoImportacaoTasy || "nao",
      acessoContasFaturadas: permissao.acessoContasFaturadas || "nao",
      acessoRelatoriosTasy: permissao.acessoRelatoriosTasy || "nao",
      acessoRelatoriosBi: permissao.acessoRelatoriosBi || "nao",
      acessoConciliacaoContasPagas: permissao.acessoConciliacaoContasPagas || "nao",
      acessoRecebimentosXml: permissao.acessoRecebimentosXml || "nao",
      acessoRecebimentosExcel: permissao.acessoRecebimentosExcel || "nao",
      acessoDemonstrativo: permissao.acessoDemonstrativo || "nao",
      acessoContaConvenio: permissao.acessoContaConvenio || "nao",
      acessoRecursos: permissao.acessoRecursos || "nao",
      acessoAtendimentos: (permissao as any).acessoAtendimentos || "nao",
      acessoAtendimentosFaturar: (permissao as any).acessoAtendimentosFaturar || "nao",
      acessoRelFaturadoRecebido: (permissao as any).acessoRelFaturadoRecebido || "nao",
      acessoRelPrevisaoPagamentosImec: (permissao as any).acessoRelPrevisaoPagamentosImec || "nao",
      acessoRelLaboratorio: (permissao as any).acessoRelLaboratorio || "nao",
      acessoRelUltrassom: (permissao as any).acessoRelUltrassom || "nao",
      acessoRelVisitaHospitalar: (permissao as any).acessoRelVisitaHospitalar || "nao",
      acessoRelVisitasFaturadasXml: (permissao as any).acessoRelVisitasFaturadasXml || "nao",
      acessoRelOxUti: (permissao as any).acessoRelOxUti || "nao",
      acessoRelOxUtiFaturado: (permissao as any).acessoRelOxUtiFaturado || "nao",
      acessoRelResumoPacienteOxUti: (permissao as any).acessoRelResumoPacienteOxUti || "nao",
      acessoRelFisioterapia: (permissao as any).acessoRelFisioterapia || "nao",
      acessoRelComparativoMesAMes: (permissao as any).acessoRelComparativoMesAMes || "nao",
      acessoRelRecebimentoGeral: (permissao as any).acessoRelRecebimentoGeral || "nao",
      acessoRelFaturamento: (permissao as any).acessoRelFaturamento || "nao",
      acessoRelAtendimentos: (permissao as any).acessoRelAtendimentos || "nao",
      acessoRelCustos: (permissao as any).acessoRelCustos || "nao",
      acessoRelatoriosGlosasBi: (permissao as any).acessoRelatoriosGlosasBi || "nao",
      acessoRelNaoRecebidos: (permissao as any).acessoRelNaoRecebidos || "nao",
      acessoRelPrevisaoGlosa: (permissao as any).acessoRelPrevisaoGlosa || "nao",
      acessoFaturamentoExterno: (permissao as any).acessoFaturamentoExterno || "nao",
      // Módulos Safatle
      acessoPainelExecutivo: (permissao as any).acessoPainelExecutivo || "nao",
      acessoVisaoGeral: (permissao as any).acessoVisaoGeral || "nao",
      acessoFinanceiro: (permissao as any).acessoFinanceiro || "nao",
      acessoContratos: (permissao as any).acessoContratos || "nao",
      acessoPropostas: (permissao as any).acessoPropostas || "nao",
      acessoRecursosHumanos: (permissao as any).acessoRecursosHumanos || "nao",
      acessoAtendimentosConsolidados: (permissao as any).acessoAtendimentosConsolidados || "nao",
      acessoNfseConsolidado: (permissao as any).acessoNfseConsolidado || "nao",
      grupoServico: permissao.grupoServico || null,
    };
  })();

  // Campos de relatórios BI individuais
  const camposRelatoriosBiIndividuais: (keyof PermissoesModulo)[] = [
    "acessoRelFaturadoRecebido",
    "acessoRelPrevisaoPagamentosImec",
    "acessoRelLaboratorio",
    "acessoRelUltrassom",
    "acessoRelVisitaHospitalar",
    "acessoRelVisitasFaturadasXml",
    "acessoRelOxUti",
    "acessoRelOxUtiFaturado",
    "acessoRelResumoPacienteOxUti",
    "acessoRelFisioterapia",
    "acessoRelComparativoMesAMes",
    "acessoRelRecebimentoGeral",
    "acessoRelFaturamento",
    "acessoRelAtendimentos",
    "acessoRelCustos",
    "acessoRelatoriosGlosasBi",
    "acessoRelNaoRecebidos",
    "acessoRelPrevisaoGlosa",
  ];

  // Verificar a permissão de um módulo em um estabelecimento físico.
  // Esta função não altera o estabelecimento selecionado e é usada para montar
  // com segurança as telas agregadas de seleção.
  const temAcessoModuloNoEstabelecimento = (
    modulo: ModuloPermissao,
    estabelecimentoId: number
  ): boolean => {
    if (user?.role === "admin") return true;

    const permissao = minhasPermissoes.find(
      (item: any) => item.estabelecimentoId === estabelecimentoId
    ) as any;
    if (!permissao) return false;

    if (modulo === "relatoriosBi") {
      if (permissao.acessoRelatoriosBi === "sim") return true;
      if (
        camposRelatoriosBiIndividuais.some(
          campo => permissao[campo] === "sim"
        )
      ) {
        return true;
      }
      if (permissao.acessoRelatoriosBi === "nao") return false;
      return permissao.grupoServico === "administrador";
    }

    const campo = moduloParaCampo[modulo];
    const valorPermissao = permissao[campo];
    if (valorPermissao === "sim") return true;
    if (valorPermissao === "nao") return false;

    return permissao.grupoServico === "administrador";
  };

  // No modo "Todos", liberar especificamente a entrada da Conciliação Cruzada
  // quando houver acesso em ao menos um estabelecimento. Os demais módulos
  // mantêm o comportamento anterior até que suas telas sejam auditadas para não
  // consultar o backend com estabelecimentoId = 0.
  const temAcessoModulo = (modulo: ModuloPermissao): boolean => {
    if (user?.role === "admin") return true;
    if (!estabelecimentoAtual) return false;

    if (estabelecimentoAtual.id === 0) {
      if (modulo !== "conciliacaoContasPagas") return false;
      return estabelecimentos.some((estabelecimento: Estabelecimento) =>
        temAcessoModuloNoEstabelecimento(modulo, estabelecimento.id)
      );
    }

    return temAcessoModuloNoEstabelecimento(modulo, estabelecimentoAtual.id);
  };

  // Carregar estabelecimento salvo do localStorage ou selecionar automaticamente quando há apenas 1 unidade navegável
  useEffect(() => {
    if (isLoading) return;

    if (estabelecimentos.length === 0) {
      setEstabelecimentoAtualState(null);
      setSelecionado(false);
      localStorage.removeItem(STORAGE_KEY);
      return;
    }

    // Se o usuário só tem 1 estabelecimento navegável (ex.: operador exclusivo Central SAFATLE),
    // entra automaticamente nele e limpa qualquer seleção antiga de hospital oculto.
    if (estabelecimentos.length === 1) {
      const unico = estabelecimentos[0];
      setEstabelecimentoAtualState(unico);
      localStorage.setItem(STORAGE_KEY, unico.id.toString());
      setSelecionado(true);
      return;
    }

    const savedId = localStorage.getItem(STORAGE_KEY);
    if (savedId) {
      if (savedId === '0') {
        if (podeVerTodosEstabelecimentos) {
          setEstabelecimentoAtualState(TODOS_ESTABELECIMENTOS);
          setSelecionado(true);
        } else {
          localStorage.removeItem(STORAGE_KEY);
          setEstabelecimentoAtualState(null);
          setSelecionado(false);
        }
      } else {
        const found = estabelecimentos.find((e: Estabelecimento) => e.id === parseInt(savedId, 10));
        if (found) {
          setEstabelecimentoAtualState(found);
          setSelecionado(true);
        } else {
          localStorage.removeItem(STORAGE_KEY);
          setEstabelecimentoAtualState(null);
          setSelecionado(false);
        }
      }
    }
  }, [estabelecimentos, isLoading, podeVerTodosEstabelecimentos]);

  const setEstabelecimentoAtual = (estabelecimento: Estabelecimento | null) => {
    if (estabelecimento?.id === 0 && !podeVerTodosEstabelecimentos) {
      return;
    }
    setEstabelecimentoAtualState(estabelecimento);
    if (estabelecimento) {
      localStorage.setItem(STORAGE_KEY, estabelecimento.id.toString());
      setSelecionado(true);
    } else {
      localStorage.removeItem(STORAGE_KEY);
      setSelecionado(false);
    }
  };

  const visualizandoTodos = estabelecimentoAtual?.id === 0;
  const grupoServico = permissoesModulo?.grupoServico || null;

  return (
    <EstabelecimentoContext.Provider
      value={{
        estabelecimentos,
        estabelecimentosOperacionais,
        estabelecimentoAtual,
        setEstabelecimentoAtual,
        isLoading,
        selecionado,
        visualizandoTodos,
        podeVerTodosEstabelecimentos,
        isGestor,
        permissoesModulo,
        temAcessoModulo,
        temAcessoModuloNoEstabelecimento,
        grupoServico,
      }}
    >
      {children}
    </EstabelecimentoContext.Provider>
  );
}

export function useEstabelecimento() {
  const context = useContext(EstabelecimentoContext);
  if (context === undefined) {
    throw new Error('useEstabelecimento must be used within an EstabelecimentoProvider');
  }
  return context;
}
