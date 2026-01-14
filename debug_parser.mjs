import * as fs from 'fs';
import { parseXML, toProcedimentoInsert } from './server/parsers.ts';

const xmlPath = '/home/ubuntu/upload/00000000000130086213_1ec17e35f2dea04f79f8dec13b5cfadf.xml';
const content = fs.readFileSync(xmlPath);

parseXML(content).then(result => {
  console.log('Total procedimentos:', result.procedimentos.length);
  
  // Mostrar procedimentos com médico
  const comMedico = result.procedimentos.filter(p => p.nomeMedico);
  console.log('Com médico:', comMedico.length);
  
  // Converter para insert e verificar
  for (const proc of comMedico) {
    const insert = toProcedimentoInsert(proc, 1);
    console.log('\n--- Procedimento com médico ---');
    console.log('Código:', insert.codigo);
    console.log('nomeMedico:', insert.nomeMedico);
    console.log('crmMedico:', insert.crmMedico);
  }
}).catch(err => console.error(err));
