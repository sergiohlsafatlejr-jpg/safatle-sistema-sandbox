# Recepção manual sem Busca Conta automática

Base: `879ff64aaa1da6a869b41514c6d23d64660c56e4`. Branch: `fix/recepcao-manual-sem-busca-automatica`.

## Correção

O cadastro manual permanece disponível para hospitais sem conexão/mapeamento do Integrador. Informar número hospitalar ou guia não autoriza acesso ao banco do hospital: `sincronizarItensDoBanco` começa desligado tanto no servidor quanto no formulário.

Selecionar o hospital não equivale a configurar ou ativar integração. O hospital continua sendo obrigatório como proprietário da conta e sujeito às mesmas guardas de acesso e setor.

A consulta remota ocorre somente ao clicar em **Buscar Conta**. Para importar itens ao salvar, o operador deve marcar a opção após uma prévia válida com itens no escopo e identidade atuais. A opção começa desmarcada; nova busca, mudança dos dados identificadores, falha, sucesso ou início do cadastro descartam a prévia e a autorização anterior. A escolha válida é capturada antes do descarte ao enviar a mutation.

Uma sugestão de paciente preenche apenas o nome escolhido. Não troca automaticamente hospital, convênio, tipo ou número do atendimento pelos valores históricos. **Manter Hospital/Convênio para digitação rápida em lote** começa desmarcado e só mantém essas seleções se o operador o habilitar.

## Integração explícita preservada

Se a API recebe `sincronizarItensDoBanco: true`, mantém as regras estritas: número da conta hospitalar obrigatório, exatamente um mapeamento ativo do hospital, origem autorizada, consulta parametrizada somente leitura e cadastro/snapshot/histórico transacionais. Ausência, conflito, indisponibilidade ou autorização negada não geram fallback manual silencioso. Nenhum mapeamento, conexão ou consulta é criado por esta corretiva.

A busca consulta os dados atuais do mapeamento configurado, sem exigir testes manuais repetitivos. Não foram alterados conectores, TLS, credenciais ou a persistência da configuração.

## Validação e limites

As regressões usam o router real via `createCaller` e a página React/Radix real em Chromium com autenticação/transporte sintéticos. As provas são offline e não cadastram contas de produção nem consultam ERP. A captura entregue usa somente hospitais/pacientes fictícios.

O cadastro manual preserva seu caminho transacional existente. Não é uma reforma de idempotência, concorrência ou recuperação do fluxo manual. A integração continua sujeita à disponibilidade da origem quando explicitamente solicitada.

Zero DDL, migrações, mudanças de banco/configuração reais, segredos, automações ou correções de contas já cadastradas. Aprovação da PR e autorização de produção cabem exclusivamente a Sergio. Esta entrega não corrige a configuração de chave da TV.
