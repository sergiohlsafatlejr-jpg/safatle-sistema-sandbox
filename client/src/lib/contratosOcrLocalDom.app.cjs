'use strict';
// Apenas DTOs próprios locais e controles de auditoria sintéticos. Página,
// React, Radix, Tanstack e controlador do produto continuam reais.
const base = require('./contratosOcrIssue188Dom.app.cjs');
module.exports = base.replace('(window as any).audit=audit;', String.raw`
const legacyResult=audit.result;
audit.result=(name:string,overrides:any={})=>{
 if(!name.startsWith('executarOcrLocal'))return legacyResult(name,overrides);
 const common=legacyResult(name,{metodo:'local',itensIdentificados:3});
 if(name==='executarOcrLocalContrato')return {...common,totalPendentesOcr:1,permanecemOcr:0,documentos:[common],...overrides};
 return {...common,...overrides};
};
(window as any).audit=audit;
`);
