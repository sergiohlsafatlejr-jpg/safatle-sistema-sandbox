# Fixtures OCR local de documentos existentes

PDFs sintéticos raster, sem contrato real, dados de paciente, storage remoto ou IA. Criados pelo gerador de testes do agente engine (`server/contratosOcrLocal.fixture.py`) e copiados para este diretório isolado do serviço.

- `tabela-3-paginas.pdf`: três páginas sintéticas em português, códigos/valores impressos, incluindo código com zeros à esquerda e valor zero.
- `pagina-ilegivel.pdf`: duas páginas de tabela e terceira página vazia; o serviço deve falhar sem devolver texto parcial.
- `protegido.pdf`: três páginas sob senha exclusivamente sintética; nenhuma persistência é admitida.

A contagem `itensIdentificados` usa o extrator determinístico histórico, que restringe padrões e deduplica códigos; não representa a quantidade total de linhas impressas, validação clínica, preço publicado ou alteração financeira.
