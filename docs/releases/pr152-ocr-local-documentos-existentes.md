# Reconciliação da PR #152 — OCR local de contratos já importados

## Escopo e autorização

Sergio autorizou em 19/11/2026 preparar a reconciliação da PR #152 com OCR local sob demanda para documentos existentes, sem merge/publicação, banco ou IA reais. A nova branch parte da main `f160c9da6b08f21a5a85872b25bc2cb423646dc9`, preservando as entregas anteriores, incluindo a Onda 1 corrigida e a correção do carregamento do Demonstrativo. Não integra literalmente a base antiga da #152 nem seu Dockerfile anterior.

A PR original permanece aberta até deliberação de Sergio sobre sua substituição. Este documento não autoriza merge, publicação, processamento de contratos, preços, banco ou integrações reais.

## Entrega

No modal de documentos já importados, a ação **OCR local nos pendentes** processa o lote elegível; no detalhe, **Executar OCR local** atua sobre o documento existente. São rotas dedicadas, sem upload/reimportação, chamada automática ao abrir a tela, fallback para IA ou envio do documento ao modelo. O PDF original no storage não é reescrito. As ações de IA continuam separadas e com seus limites próprios.

Documentos elegíveis: `ocr_necessario` ou `concluido` com texto aparado menor que 80 caracteres. A listagem disponibiliza apenas um booleano adicional de pendência; não passa a expor o texto contratual. Estados em processamento, erro e documentos já legíveis não são elegíveis pela ação local.

O motor usa Poppler e Tesseract com os idiomas português/inglês, em sequência sobre todas as páginas admitidas. Reconstrói o texto literal e a disposição das linhas/colunas a partir de TSV, sem fabricar ou corrigir códigos, descrições e valores. A contagem de itens usa o indexador determinístico existente e significa **candidatos**, não todos os itens impressos, preços conferidos ou preços publicados.

## Controles preservados

Permissão de gerenciamento, vínculo estrito hospital/contrato/documento, namespace de storage, tamanho/MIME/hash dos bytes e versões são conferidos antes do processamento. As transações continuam com locks, comparação de versões, UPDATE restrito, confirmação de uma linha, readback e reconhecimento de COMMIT. Gravação incerta permanece em quarentena compartilhada com a IA; não se transforma em sucesso ou retry automático.

Frontend congela hospital, contrato, documento, lista, método e operação, usa os locks existentes e revoga callbacks tardios. Falha, ilegibilidade, parcialidade, cancelamento, resultado divergente ou COMMIT incerto não anunciam OCR integral salvo. Texto de resposta antiga não é aplicado ao cache de outro recorte.

Zero delta em schema/migrações, upload/Poppler existentes, serviço de dossiê, modal de dossiê, helper global LLM, RPA, dependências npm e lockfile. O Docker atual recebe apenas Tesseract e seus idiomas, preservando Python/Playwright/Chromium/Poppler/prlimit/pnpm/build completos.

## Limites de admissão

| Controle | OCR local |
|---|---:|
| PDF | 32 MiB e 25 páginas |
| Lote | 3 PDFs, 32 MiB e 25 páginas no total |
| Prazo documento/lote | 75 s / 150 s |
| Concorrência local | Um motor e uma reserva de aquisição de bytes por processo |
| Taxa do motor | Até três admissões por 150 s, sem fila |

Os limites não prometem capacidade, acurácia ou sucesso para qualquer arquivo nesse tamanho. Subprocessos têm limites de endereço virtual/CPU/arquivo/descritores; ambientes mínimos sem segredos, streaming com saída limitada e temporários privados removidos antes de liberar o slot. Cancelamento encerra subprocessos e aguarda fechamento; não reescreve nem desfaz efeitos já confirmados.

O motor limita endereço virtual dos filhos a 256 MiB; a contagem independente do serviço reutiliza o executor Poppler legado com 512 MiB de endereço virtual e PDF temporário 0600. Não estender o limite de 256 MiB/arquivo readonly 0400 do motor a todo o pipeline. Nenhum desses tetos equivale a medição RSS/cgroup agregada dentro do container de produção.

## Limitações relevantes

O sucesso mecânico e a confiança do Tesseract **não provam fidelidade semântica**. Pode haver troca ou omissão de tokens mesmo com alta confiança. Conferir no PDF original os códigos, descrições e valores antes de usar a tabela contratual é obrigatório. Zero candidatos não demonstra ausência de itens no PDF.

O verificador estrutural admite um subconjunto conservador de PDFs com xref clássico. Xref stream/comprimido/híbrido, PDFs protegidos, reparos, metadados ambíguos e layouts ilegíveis são recusados; não há reparo automático nem bypass. Páginas vazias/sem texto suficiente ou abaixo das guardas de qualidade impedem declarar o documento inteiro concluído. Não foram implementados deskew/orientação automática ou reconhecimento semântico de tabelas complexas.

Slots, taxa e quarentena são locais ao processo, não distribuídos. O limite de endereço virtual dos subprocessos não comprova consumo agregado aplicação + temporários + Chromium/RPA dentro de 512 MiB. A operação deve permanecer manual, com janela/carga controladas; a validação da imagem no sandbox não equivale a certificação do envelope de produção ou do orçamento Cloud Build.

## Validação e piloto

As provas usam exclusivamente PDFs digitalizados sintéticos, banco/transporte/auth sintéticos, rede bloqueada e sem iniciar backend. Incluem tabelas em português, códigos com zeros iniciais, decimais/separadores, três páginas completas, página ilegível, PDF protegido, reparo silencioso de xref, timeout/cancelamento, isolamento, CAS/readback/COMMIT incerto e DOM real offline.

A baseline atual tem 151 diagnósticos TypeScript e falhas de fixtures preexistentes. Os resultados finais devem comparar a nova revisão com essa baseline, registrar qualquer regressão e distinguir build, tipos, unitários, DOM e smoke OCI. Não declarar `tsc` global limpo nem somar reconfirmações às contagens dos testes.

O PDF Cotefi/Bradesco não foi acessado ou processado. Quantidade de páginas, tamanho, estrutura do PDF e qualidade física da leitura desse documento continuam não confirmados. Um piloto real exige autorização específica separada; sua ausência não deve ser substituída por alegação de caso real resolvido.
