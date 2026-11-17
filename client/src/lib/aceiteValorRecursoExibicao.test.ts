import { describe, expect, it } from 'vitest';
import { aceiteValorRecursoExibicao } from './aceiteValorRecursoExibicao';

describe('aceite / valor potencial — somente apresentação individual', () => {
  it.each([false, 0, '0', null, undefined])('decisão já importada aceitar com flag %s exibe zero sem mudar operação', glosaAceita => {
    const row = Object.freeze({ classificacaoGlosa: 'aceitar', glosaAceita, valorRecurso: 125.5 });
    expect(aceiteValorRecursoExibicao(row)).toEqual({ aceita: true, aceiteDecisao: true, aceiteOperacional: false,
      origem: 'Decisão da análise (Não)', valorRecurso: 0 });
    expect(row.valorRecurso).toBe(125.5);
    expect(row.glosaAceita).toBe(glosaAceita);
  });

  it.each(['recursar', null, undefined, 'auto_recursar', 'Aceitar', 'aceitar ', ' aceitar', 'Não', 'Sim', '', true, 1])(
    'classificação %s sem aceite operacional preserva valor e não vira aceite', classificacaoGlosa => {
      expect(aceiteValorRecursoExibicao({ classificacaoGlosa, glosaAceita: '0', valorRecurso: 87.25 })).toEqual({
        aceita: false, aceiteDecisao: false, aceiteOperacional: false, origem: null, valorRecurso: 87.25,
      });
    },
  );

  it.each([true, 1, '1'])('flag operacional explícita %s continua zero inclusive Sim / sem decisão', glosaAceita => {
    for (const classificacaoGlosa of ['recursar', undefined, 'invalida']) {
      const row = Object.freeze({ classificacaoGlosa, glosaAceita, valorRecurso: 87.25 });
      expect(aceiteValorRecursoExibicao(row)).toEqual({ aceita: true, aceiteDecisao: false, aceiteOperacional: true,
        origem: 'Aceite operacional', valorRecurso: 0 });
      expect(row.valorRecurso).toBe(87.25);
      expect(row.glosaAceita).toBe(glosaAceita);
    }
  });

  it.each(['false', 'true', '', ' 1 ', '01', 2, {}, []])('flag não explícita %s não usa Boolean/truthiness', glosaAceita => {
    expect(aceiteValorRecursoExibicao({ glosaAceita, valorRecurso: 17 }).aceita).toBe(false);
  });

  it('decisão aceitar tem proveniência de decisão mesmo com operação previamente marcada', () => {
    expect(aceiteValorRecursoExibicao({ classificacaoGlosa: 'aceitar', glosaAceita: true, valorRecurso: 100 })).toEqual({
      aceita: true, aceiteDecisao: true, aceiteOperacional: true, origem: 'Decisão da análise (Não)', valorRecurso: 0,
    });
  });

  it('mistos: não infere por filtro/URL, não zera grupo nem altera os dados recebidos', () => {
    const rows = Object.freeze([
      Object.freeze({ classificacaoGlosa: 'aceitar', glosaAceita: 0, valorRecurso: 100 }),
      Object.freeze({ classificacaoGlosa: 'recursar', glosaAceita: 0, valorRecurso: 200 }),
      Object.freeze({ classificacaoGlosa: null, glosaAceita: '0', valorRecurso: 300 }),
    ]);
    const before = JSON.stringify(rows);
    expect(rows.map(aceiteValorRecursoExibicao).map(r => r.valorRecurso)).toEqual([0, 200, 300]);
    expect(JSON.stringify(rows)).toBe(before);
    const fallback = { valorRecurso: 45, glosaAceita: 0, decisaoAnalise: 'aceitar', statusRecurso: 'Finalizado' };
    expect(aceiteValorRecursoExibicao(fallback).valorRecurso).toBe(45);
  });
});
