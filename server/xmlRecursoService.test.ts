/**
 * Testes para o serviço de geração de XML de recurso de glosa
 * O XML inclui TODOS os itens da guia (pagos e glosados), com reserva oficial prévia obrigatória
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import Decimal from 'decimal.js';

const { mockExecute, mockSelectWhere, mockCriarLoteRecurso, mockDbObj } = vi.hoisted(() => {
  const mockExecute = vi.fn();
  const mockSelectWhere = vi.fn();
  const mockCriarLoteRecurso = vi.fn();
  const mockDbObj: any = {
    execute: (...args: any[]) => mockExecute(...args),
    select: () => ({
      from: () => ({
        where: (...args: any[]) => mockSelectWhere(...args),
      }),
    }),
    transaction: async (fn: any) => fn(mockDbObj),
  };
  return { mockExecute, mockSelectWhere, mockCriarLoteRecurso, mockDbObj };
});

vi.mock('./db', () => ({
  getDb: vi.fn().mockResolvedValue(mockDbObj),
  criarLoteRecurso: (...args: any[]) => mockCriarLoteRecurso(...args),
}));

vi.mock('./storage', () => ({
  storagePut: vi.fn().mockResolvedValue({
    url: 'https://storage.example.com/xml-recursos/test.xml',
    key: 'xml-recursos/test.xml',
  }),
}));

vi.mock('../drizzle/schema', () => ({
  convenioEstabelecimentoPrestador: {
    codigoPrestador: 'codigoPrestador',
    estabelecimentoId: 'estabelecimentoId',
  },
}));

import { storagePut } from './storage';
import { gerarXmlRecurso, guiasGlosadasDisponiveis, listarXmlsGerados, downloadXmlRecurso } from './xmlRecursoService';

// Os positivos antigos não podem continuar simulando apenas ACK. Adapter local
// materializa registro/flags/lote/audit e atende aos readbacks reais do serviço.
function materializarFinalizacao(itens: { id: number; numeroGuia: string; glosado: boolean }[]) {
  const dialect = new MySqlDialect();
  const rows = itens.map(r => ({ id: r.id, numeroGuia: r.numeroGuia, estabelecimentoId: 6, convenioId: 1,
    vinculadoAoId: null, glosaAceita: 0, statusConciliacao: r.glosado ? 'glosado' : 'conciliado',
    statusRecursoItem: r.glosado ? 'iniciado' : 'nao_iniciado', xmlRecursoLoteId: r.glosado ? 77 : null,
    xmlRecursoGerado: 0, xmlRecursoData: null as string | null }));
  const lote: any = { id: 77, estabelecimentoId: 6, convenioId: 1, userId: 42, numeroLote: 'L20261122001',
    status: 'pendente_envio', quantidadeItens: itens.filter(r => r.glosado).length,
    xmlUrl: null, xmlKey: null, xmlGeradoEm: null, dataEnvio: null };
  const registros: any[] = [], audits: any[] = [];
  const execute = async (query: any) => {
    const [originais] = await mockExecute.mock.results[0].value;
    const [tabelas] = await mockExecute.mock.results[2].value;
    rows.forEach(r => Object.assign(r, originais.find((o: any) => o.id === r.id), {
      xmlRecursoLoteId: r.xmlRecursoLoteId, xmlRecursoGerado: r.xmlRecursoGerado, xmlRecursoData: r.xmlRecursoData,
    }));
    const reservados = originais.filter((o: any) => itens.some(r => r.id === o.id && r.glosado));
    lote.valorTotalGlosado = reservados.reduce((s: Decimal, r: any) => s.plus(r.valorGlosa ?? 0), new Decimal(0)).toFixed(2);
    lote.valorTotalRecursado = reservados.reduce((s: Decimal, r: any) => s.plus(r.valorRecurso ?? r.valorGlosa ?? 0), new Decimal(0)).toFixed(2);
    const { sql: text, params: values } = dialect.sqlToQuery(query);
    if (/^\s*SELECT/i.test(text)) {
      if (/SELECT NOW\(\) AS finalizadoEm/.test(text)) return [[{ finalizadoEm: new Date('2026-11-23T12:00:00Z') }]];
      if (/FROM lotesRecurso/.test(text)) return [[{ ...lote }]];
      if (/FROM conciliados_automatico/.test(text)) return [rows.map(r => ({ ...r }))];
      if (/FROM faturamento_tiss/.test(text)) return [tabelas];
      if (/FROM xml_recursos_gerados/.test(text)) return [registros.map(r => ({ ...r }))];
      if (/FROM auditLog/.test(text)) return [audits.map(r => ({ ...r }))];
      if (/FROM demonstrativo|FROM recursosGlosa|FROM recursos_glosa_itens/.test(text)) return [[]];
    }
    if (/INSERT INTO xml_recursos_gerados/.test(text)) {
      const keys = ['estabelecimentoId', 'convenioId', 'convenioNome', 'guiasIncluidas', 'totalGuias', 'totalItens',
        'valorTotalGlosado', 'xmlUrl', 'xmlKey', 'nomeArquivo', 'tipo', 'userId'];
      const r: any = { id: 1 }; keys.forEach((k, i) => { r[k] = values[i]; }); registros.push(r);
      return [{ affectedRows: 1, insertId: 1 }];
    }
    if (/UPDATE conciliados_automatico/.test(text)) {
      rows.forEach(r => { r.xmlRecursoGerado = 1; r.xmlRecursoData = values[0] as any; });
      return [{ affectedRows: rows.length }];
    }
    if (/UPDATE lotesRecurso/.test(text)) {
      Object.assign(lote, { xmlUrl: values[0], xmlKey: values[1], xmlGeradoEm: values[2] });
      return [{ affectedRows: 1 }];
    }
    if (/INSERT INTO auditLog/.test(text)) {
      audits.push({ tabela: 'xml_recursos_gerados', registroId: values[0], tipoAcao: 'create', usuarioId: values[1],
        estabelecimentoId: values[2], valoresAnteriores: null, valoresNovos: values[3] });
      return [{ affectedRows: 1 }];
    }
    throw new Error('SQL inesperada no adapter XML positivo');
  };
  mockDbObj.transaction = async (fn: any) => fn({ execute });
  mockExecute.mockImplementation(execute);
}

describe('xmlRecursoService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExecute.mockReset();
    mockDbObj.transaction = async (fn: any) => fn(mockDbObj);
    mockSelectWhere.mockResolvedValue([]);
    mockCriarLoteRecurso.mockResolvedValue({ loteId: 77, numeroLote: 'L20261122001' });
  });

  describe('gerarXmlRecurso', () => {
    it('deve lançar erro quando não há itens encontrados sem executar reset/storage/reserva', async () => {
      mockExecute.mockResolvedValueOnce([[]]);

      await expect(
        gerarXmlRecurso({
          estabelecimentoId: 6,
          guias: ['99999999'],
          convenioId: 1,
          userId: 42,
        })
      ).rejects.toThrow('Nenhum item encontrado');
      expect(mockCriarLoteRecurso).not.toHaveBeenCalled();
      expect(storagePut).not.toHaveBeenCalled();
      expect(mockExecute).toHaveBeenCalledTimes(1);
    });

    it('deve gerar XML com TODOS os itens da guia (pagos e glosados) após reserva oficial confirmada', async () => {
      mockExecute
        .mockResolvedValueOnce([[
          {
            id: 1,
            numeroGuia: '18414424',
            codigoItem: '10101012',
            descricaoItem: 'CONSULTA MEDICA',
            tipoItem: 'Procedimento',
            dataExecucao: '2025-12-01',
            valorFaturado: 100.00,
            valorPago: 100.00,
            valorGlosa: 0,
            quantidade: 1,
            competencia: '2025-12',
            convenio: 'IPASGO',
            convenioId: 1,
            statusConciliacao: 'conciliado',
            codigoGlosa: null,
            motivoGlosa: null,
            pacienteNome: 'MARIA ABADIA DOS SANTOS',
            codigoPrestadorExecutante: null,
            glosaAceita: 0,
            xmlRecursoLoteId: null,
          },
          {
            id: 2,
            numeroGuia: '18414424',
            codigoItem: '30101012',
            descricaoItem: 'HEMOGRAMA',
            tipoItem: 'Procedimento',
            dataExecucao: '2025-12-01',
            valorFaturado: 50.00,
            valorPago: 0,
            valorGlosa: 50.00,
            quantidade: 1,
            competencia: '2025-12',
            convenio: 'IPASGO',
            convenioId: 1,
            statusConciliacao: 'glosado',
            codigoGlosa: '1015',
            motivoGlosa: 'Item não recebido no demonstrativo',
            pacienteNome: 'MARIA ABADIA DOS SANTOS',
            codigoPrestadorExecutante: null,
            glosaAceita: 0,
            xmlRecursoLoteId: null,
          },
          {
            id: 3,
            numeroGuia: '18414424',
            codigoItem: '20104294',
            descricaoItem: 'TERAPIA ONCOLOGICA',
            tipoItem: 'Procedimento',
            dataExecucao: '2025-12-01',
            valorFaturado: 200.00,
            valorPago: 200.00,
            valorGlosa: 0,
            quantidade: 1,
            competencia: '2025-12',
            convenio: 'IPASGO',
            convenioId: 1,
            statusConciliacao: 'conciliado',
            codigoGlosa: null,
            motivoGlosa: null,
            pacienteNome: 'MARIA ABADIA DOS SANTOS',
            codigoPrestadorExecutante: null,
            glosaAceita: 0,
            xmlRecursoLoteId: null,
          },
        ]])
        .mockResolvedValueOnce([[
          {
            numeroGuia: '18414424',
            numeroGuiaOperadora: '018414424',
            senha: 'ABC123',
            pacienteNome: 'MARIA ABADIA DOS SANTOS',
            carteiraBeneficiario: '0012345678',
            protocolo: 'PROT001',
            lotePrestador: 'LOTE001',
            dataInicioFat: '2025-12-01',
            dataFimFat: '2025-12-15',
          },
        ]])
        .mockResolvedValueOnce([[
          { numeroGuia: '18414424', codigoItem: '10101012', codigoTabela: '04' },
          { numeroGuia: '18414424', codigoItem: '30101012', codigoTabela: '04' },
          { numeroGuia: '18414424', codigoItem: '20104294', codigoTabela: '04' },
        ]])
        .mockResolvedValueOnce([[
          { nome: 'HEMOLABOR LTDA', cnpj: '01.234.567/0001-89' },
        ]])
        .mockResolvedValueOnce([[
          { nome: 'IPASGO', codigo: '346659' },
        ]])
        .mockResolvedValueOnce([[
          { codigoPrestador: 'PREST001' },
        ]])
        .mockResolvedValueOnce([[
          { lotePrestador: 'LOTE001' },
        ]]);
      materializarFinalizacao([
        { id: 1, numeroGuia: '18414424', glosado: false },
        { id: 2, numeroGuia: '18414424', glosado: true },
        { id: 3, numeroGuia: '18414424', glosado: false },
      ]);

      const result = await gerarXmlRecurso({
        estabelecimentoId: 6,
        guias: ['18414424'],
        convenioId: 1,
        registroANS: '346659',
        cnpjOperadora: '01234567000100',
        userId: 42,
      });

      expect(result.totalGuias).toBe(1);
      expect(result.totalItens).toBe(3);
      expect(result.totalItensGlosados).toBe(1);
      expect(result.valorTotalGlosado).toBe(50.00);
      expect(result.valorTotalFaturado).toBe(350.00);
      expect(result.xmlUrl).toBe('https://storage.example.com/xml-recursos/test.xml');
      expect(result.nomeArquivo).toContain('recurso_guia_18414424');
      expect(result.loteRecursoId).toBe(77);
      expect(result.numeroLote).toBe('L20261122001');
    });

    it('deve gerar XML em lote para múltiplas guias com todos os itens', async () => {
      mockExecute
        .mockResolvedValueOnce([[
          {
            id: 1, numeroGuia: '18414424', codigoItem: '10101012',
            descricaoItem: 'CONSULTA', tipoItem: 'Procedimento',
            dataExecucao: '2025-12-01', valorFaturado: 100, valorPago: 100,
            valorGlosa: 0, quantidade: 1, competencia: '2025-12',
            convenio: 'IPASGO', convenioId: 1, statusConciliacao: 'conciliado',
            codigoGlosa: null, motivoGlosa: null, pacienteNome: 'MARIA',
            codigoPrestadorExecutante: null, glosaAceita: 0, xmlRecursoLoteId: null,
          },
          {
            id: 2, numeroGuia: '18414424', codigoItem: '30101012',
            descricaoItem: 'HEMOGRAMA', tipoItem: 'Procedimento',
            dataExecucao: '2025-12-01', valorFaturado: 50, valorPago: 0,
            valorGlosa: 50, quantidade: 1, competencia: '2025-12',
            convenio: 'IPASGO', convenioId: 1, statusConciliacao: 'glosado',
            codigoGlosa: '1015', motivoGlosa: 'Item não recebido', pacienteNome: 'MARIA',
            codigoPrestadorExecutante: null, glosaAceita: 0, xmlRecursoLoteId: null,
          },
          {
            id: 3, numeroGuia: '18560945', codigoItem: '20101012',
            descricaoItem: 'EXAME', tipoItem: 'Procedimento',
            dataExecucao: '2025-12-05', valorFaturado: 80, valorPago: 0,
            valorGlosa: 80, quantidade: 1, competencia: '2025-12',
            convenio: 'IPASGO', convenioId: 1, statusConciliacao: 'glosado',
            codigoGlosa: '2001', motivoGlosa: 'Procedimento não autorizado', pacienteNome: 'JOAO',
            codigoPrestadorExecutante: null, glosaAceita: 0, xmlRecursoLoteId: null,
          },
        ]])
        .mockResolvedValueOnce([[
          { numeroGuia: '18414424', numeroGuiaOperadora: '018414424', senha: null, pacienteNome: 'MARIA', carteiraBeneficiario: null, protocolo: null, lotePrestador: 'LOTE1', dataInicioFat: '2025-12-01', dataFimFat: '2025-12-01' },
          { numeroGuia: '18560945', numeroGuiaOperadora: '018560945', senha: null, pacienteNome: 'JOAO', carteiraBeneficiario: null, protocolo: null, lotePrestador: 'LOTE1', dataInicioFat: '2025-12-05', dataFimFat: '2025-12-05' },
        ]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[ { nome: 'HEMOLABOR', cnpj: '01234567000189' } ]])
        .mockResolvedValueOnce([[ { nome: 'IPASGO', codigo: '346659' } ]])
        .mockResolvedValueOnce([[ { codigoPrestador: 'P001' } ]])
        .mockResolvedValueOnce([[ { lotePrestador: 'LOTE1' } ]]);
      materializarFinalizacao([
        { id: 1, numeroGuia: '18414424', glosado: false },
        { id: 2, numeroGuia: '18414424', glosado: true },
        { id: 3, numeroGuia: '18560945', glosado: true },
      ]);

      const result = await gerarXmlRecurso({
        estabelecimentoId: 6,
        guias: ['18414424', '18560945'],
        convenioId: 1,
        userId: 42,
      });

      expect(result.totalGuias).toBe(2);
      expect(result.totalItens).toBe(3);
      expect(result.totalItensGlosados).toBe(2);
      expect(result.valorTotalGlosado).toBe(130.00);
      expect(result.nomeArquivo).toContain('recurso_lote_2guias');
      expect(result.loteRecursoId).toBe(77);
    });

    it('rejeita reserva oficial falha antes de enviar para storage ou gravar flags', async () => {
      mockExecute
        .mockResolvedValueOnce([[
          {
            id: 2, numeroGuia: '18414424', codigoItem: '30101012',
            descricaoItem: 'HEMOGRAMA', tipoItem: 'Procedimento',
            dataExecucao: '2025-12-01', valorFaturado: 50, valorPago: 0,
            valorGlosa: 50, quantidade: 1, competencia: '2025-12',
            convenio: 'IPASGO', convenioId: 1, statusConciliacao: 'glosa_total',
            codigoGlosa: '1015', motivoGlosa: 'Item não recebido', pacienteNome: 'MARIA',
            codigoPrestadorExecutante: null, glosaAceita: 0, xmlRecursoLoteId: null,
          },
        ]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[ { nome: 'HEMOLABOR', cnpj: '01234567000189' } ]])
        .mockResolvedValueOnce([[ { nome: 'IPASGO', codigo: '346659' } ]])
        .mockResolvedValueOnce([[ { codigoPrestador: 'P001' } ]])
        .mockResolvedValueOnce([[]]);
      mockCriarLoteRecurso.mockRejectedValueOnce(new Error('RESERVA_INDISPONIVEL'));

      await expect(
        gerarXmlRecurso({
          estabelecimentoId: 6,
          guias: ['18414424'],
          convenioId: 1,
          userId: 42,
        })
      ).rejects.toThrow('RESERVA_INDISPONIVEL');
      expect(storagePut).not.toHaveBeenCalled();
    });
  });

  describe('guiasGlosadasDisponiveis', () => {
    it('deve retornar guias pagas com itens glosados incluindo totais de todos os itens', async () => {
      mockExecute
        .mockResolvedValueOnce([[{ total: 1 }]])
        .mockResolvedValueOnce([[
          {
            numeroGuia: '18414424',
            convenio: 'IPASGO',
            convenioId: 1,
            competencia: '2025-12',
            pacienteNome: 'MARIA',
            totalItens: 10,
            totalItensGlosados: 3,
            valorFaturado: 1000,
            valorPago: 700,
            valorGlosa: 300,
            xmlGerado: 0,
            xmlGeradoEm: null,
            xmlLoteId: null,
            loteXml: 'LOTE001',
            protocoloXml: 'PROT001',
            loteRetorno: null,
            protocoloRetorno: null,
            codigoPrestadorExecutante: null,
          },
        ]]);

      const result = await guiasGlosadasDisponiveis({
        estabelecimentoId: 6,
      });

      expect(result.total).toBe(1);
      expect(result.items).toHaveLength(1);
      expect(result.items[0].numeroGuia).toBe('18414424');
      expect(result.items[0].totalItens).toBe(10);
      expect(result.items[0].totalItensGlosados).toBe(3);
      expect(result.items[0].valorGlosa).toBe(300);
    });

    it('deve filtrar apenas não geradas quando solicitado', async () => {
      mockExecute
        .mockResolvedValueOnce([[{ total: 1 }]])
        .mockResolvedValueOnce([[
          {
            numeroGuia: '18414424', convenio: 'IPASGO', convenioId: 1,
            competencia: '2025-12', pacienteNome: 'MARIA', totalItens: 5,
            totalItensGlosados: 2, valorFaturado: 500, valorPago: 300,
            valorGlosa: 200, xmlGerado: 0, xmlGeradoEm: null, xmlLoteId: null,
            loteXml: null, protocoloXml: null, loteRetorno: null, protocoloRetorno: null,
            codigoPrestadorExecutante: null,
          },
        ]]);

      const result = await guiasGlosadasDisponiveis({
        estabelecimentoId: 6,
        apenasNaoGeradas: true,
      });

      expect(result.total).toBe(1);
      expect(result.items).toHaveLength(1);
      expect(result.items[0].numeroGuia).toBe('18414424');
    });
  });

  describe('listarXmlsGerados', () => {
    it('deve retornar lista de XMLs gerados', async () => {
      mockExecute
        .mockResolvedValueOnce([[ { total: 2 } ]])
        .mockResolvedValueOnce([[
          { id: 1, nomeArquivo: 'recurso_guia_123.xml', convenioNome: 'IPASGO', tipo: 'individual', totalGuias: 1, totalItens: 10, valorTotalGlosado: 500, createdAt: new Date() },
          { id: 2, nomeArquivo: 'recurso_lote_3guias.xml', convenioNome: 'IPASGO', tipo: 'lote', totalGuias: 3, totalItens: 30, valorTotalGlosado: 1500, createdAt: new Date() },
        ]]);

      const result = await listarXmlsGerados({
        estabelecimentoId: 6,
      });

      expect(result.total).toBe(2);
      expect(result.registros).toHaveLength(2);
      expect(result.registros[0].tipo).toBe('individual');
      expect(result.registros[1].tipo).toBe('lote');
    });
  });

  describe('downloadXmlRecurso', () => {
    it('deve retornar URL e nome do arquivo', async () => {
      mockExecute.mockResolvedValueOnce([[
        { xmlUrl: 'https://storage.example.com/test.xml', nomeArquivo: 'recurso_guia_123.xml' },
      ]]);

      const result = await downloadXmlRecurso(1);

      expect(result.url).toBe('https://storage.example.com/test.xml');
      expect(result.nomeArquivo).toBe('recurso_guia_123.xml');
    });

    it('deve lançar erro quando registro não encontrado', async () => {
      mockExecute.mockResolvedValueOnce([[]]);

      await expect(downloadXmlRecurso(999)).rejects.toThrow('Registro de XML não encontrado');
    });
  });
});
