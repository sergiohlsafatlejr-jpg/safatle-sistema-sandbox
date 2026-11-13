import { describe, expect, it } from 'vitest';
import { caminhoRecursoDecisoes, lerEntradaDecisaoAnalise, rotuloDecisaoRegistrada } from './decisaoAnaliseBridge';

describe('ponte somente leitura de decisões da análise', () => {
  it('transporta apenas enum e contexto hospital/convênio; não PKs de itens', () => {
    expect(caminhoRecursoDecisoes({ estabelecimentoId: 101, convenioId: 22, aplicados: 2, jaAplicados: 0 })).toBe('/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101&convenio=22');
    expect(caminhoRecursoDecisoes({ estabelecimentoId: 101, aplicados: 1, jaAplicados: 0 })).toBe('/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101');
  });
  it('não constrói caminho com contexto inválido', () => {
    expect(caminhoRecursoDecisoes({ estabelecimentoId: 0, aplicados: 1, jaAplicados: 0 })).toBeNull();
    expect(caminhoRecursoDecisoes({ estabelecimentoId: 101, convenioId: -1, aplicados: 1, jaAplicados: 0 })).toBeNull();
  });
  it('valida hospital corrente e permite somente Sim/Não explícitos', () => {
    expect(lerEntradaDecisaoAnalise('decisaoAnalise=recursar&hospital=101&convenio=22', 101)).toEqual({ filtro: 'recursar', convenio: '22', aviso: '' });
    expect(lerEntradaDecisaoAnalise('decisaoAnalise=aceitar&hospital=101', 101)).toEqual({ filtro: 'aceitar', convenio: 'todos', aviso: '' });
    expect(lerEntradaDecisaoAnalise('', 101)).toEqual({ filtro: 'legado', convenio: 'todos', aviso: '' });
  });
  it.each([
    'decisaoAnalise=recursar&hospital=202',
    'decisaoAnalise=recursar&hospital=101&convenio=-1',
    'decisaoAnalise=auto_recursar&hospital=101',
    'decisaoAnalise=recursar&hospital=101&convenio=NaN',
    'decisaoAnalise=recursar&hospital=101&hospital=101',
    'decisaoAnalise=recursar&decisaoAnalise=aceitar&hospital=101',
    'decisaoAnalise=recursar&hospital=9007199254740992',
    'decisaoAnalise=recursar',
  ])('falha fechado com entrada inválida %s', search => {
    const r = lerEntradaDecisaoAnalise(search, 101);
    expect(r.filtro).toBe('legado'); expect(r.convenio).toBe('todos'); expect(r.aviso).not.toBe('');
  });
  it('não rotula automático/pendente/fallback como decisão Sim ou Não', () => {
    expect(rotuloDecisaoRegistrada('recursar')).toBe('A recursar (Sim)');
    expect(rotuloDecisaoRegistrada('aceitar')).toBe('Glosa aceita (Não)');
    expect(rotuloDecisaoRegistrada('auto_recursar')).toBe('Sem decisão Sim/Não registrada');
    expect(rotuloDecisaoRegistrada('pendente')).toBe('Sem decisão Sim/Não registrada');
    expect(rotuloDecisaoRegistrada(undefined)).toBe('Decisão individual não disponível');
  });
});
