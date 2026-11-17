# Painel TV — diagnóstico de emissão e feedback imediato

Base: main `5be45c474adb61fa94062c4d0aa9352217bc1a14` (PR #201). Branch: `fix/painel-tv-emissao-feedback`.

## Problema e alcance da corretiva

A tela exibia uma falha genérica tanto para chave incompatível quanto para falha de validação, autorização ou emissão. O usuário confirmou que a falha persistiu após abrir uma sessão nova. Isso não confirma, por si só, qual falha ocorreu em produção.

Esta mudança permite ao administrador identificar a **fase que falhou** e fornece feedback visual imediato. Não rotaciona chaves, não resolve silenciosamente a configuração, não emite links em nome de usuários nem relaxa as permissões.

## Comportamento

- Sucesso: caixa verde, ícone e confirmação somente depois da resposta de emissão; link e validade permanecem abaixo.
- Falha: caixa vermelha acessível (`role=alert`) com mensagem fixa e código de diagnóstico.
- Configuração: `TV_CONFIGURACAO_INVALIDA`, sem divulgar o valor, tamanho observado ou digest do segredo.
- Entrada: `TV_ENTRADA_INVALIDA`.
- Autorização/escopo ativo negado: `TV_ACESSO_NEGADO`.
- Disponibilidade da validação: `TV_VALIDACAO_INDISPONIVEL`.
- Criação do token: `TV_EMISSAO_INDISPONIVEL`.
- Rejeição administrativa anterior ao serviço: aviso limitado `TV_SESSAO_OU_ACESSO`.
- Transporte/resposta desconhecida ou resposta genérica legada: `TV_FALHA_NAO_IDENTIFICADA`, sem atribuir causa específica.

As categorias descrevem a fase observada; indisponibilidade de validação não prova um erro SQL e acesso negado não prova qual permissão individual faltou.

## Segurança preservada

Somente administradores autenticados recebem as categorias do serviço. O tipo de erro interno é privado; uma exceção de provider que imite o texto da configuração não é encaminhada como diagnóstico confiável. A UI aceita somente mensagens fixas exatas conhecidas no envelope esperado e nunca imprime a exceção recebida.

O endpoint público de indicadores mantém a mensagem genérica e não informa a configuração. Preservados AES-256-GCM, versões v1/v2, separação de domínio, JWT de pelo menos 32 caracteres úteis, validade de 30 dias, hospital único ou Todos derivados no servidor, headers no-store/no-referrer/noindex, refresh de 30 segundos e ausência de retry automático.

Troca de hospital/competência, fechamento e perda de admin continuam descartando link, mensagens e respostas antigas. A confirmação da cópia também só aparece após resolução do clipboard.

## Testes e limites

Regressões de emissão, sanitização, leitura pública e DOM Chromium real usam banco/transportes sintéticos e rede externa bloqueada. Testes adicionais verificam fronteira de 32 caracteres, ausência de fallback, negação sem banco para não-admin, erros sem causa/stack sensível, parser, disponibilidade, imitação de mensagem e descarte de falha tardia.

Na primeira suíte nova, duas falhas da fixture foram preservadas: seu SELECT não respeitava hospital único e seu teste de duplicação não considerava a deduplicação já realizada pelo resolver real. A fixture foi alinhada ao filtro SQL real e o retorno de leitura malformado passou a ser reproduzido diretamente, sem mudar código fora da corretiva ou reduzir assertivas.

Sem DDL, migrações, alteração de configurações/segredos, banco real, dados individuais, novos endpoints, workers/crons, RPA/IA ou mudança no helper global de autenticação/LLM.

A promoção exige revisão exata e autorização de Sergio. Depois da publicação, o novo aviso permitirá conferir a configuração no runtime correto ou investigar a validação/autorização. Não declarar emissão funcional em produção até o fluxo real ser confirmado pelo usuário autorizado; não pedir token, cookie, HAR ou segredo em chat.

## Proteção adicional contra sucesso falso

O diálogo só mostra confirmação verde após resposta com token no formato e limite esperados e timestamp de validade inteiro e futuro. Respostas nulas, sem campos, token malformado ou expirado não exibem URL nem confirmação de sucesso; retornam o código neutro de falha não identificada. Essa proteção é de formato/validade, não uma verificação criptográfica do token no navegador.
