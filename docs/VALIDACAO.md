# Validação da AV2 (histórico)

Os resultados atuais da AV3 estão em [VALIDACAO-AV3.md](VALIDACAO-AV3.md).

Atualizada para a versão 2.1 em 18/10/2026, sobre a continuação da base Git `8fc46330240b581036609901bd37dacf52768fc3` do repositório AV1-TPII.

## Resultados

| Verificação | Resultado |
|---|---|
| TypeScript (`npm run typecheck`) | Aprovado |
| Testes com PostgreSQL 18 (`npm run coverage`) | **55 aprovados, 0 falhas, 0 ignorados** |
| Demonstração das famílias (`npm run demo:familias`) | Documentário, animação e publicidade concluídos |
| Windows, Node.js 24.19.0 | Tipos, testes com banco e demonstração aprovados |
| Ubuntu 24.04.5 LTS em container, Node.js 24.21.0 | Tipos, 55 testes com banco, cobertura e demonstração aprovados |
| Integridade do diff (`git diff --check`) | Sem erros de whitespace |
| Demonstração HTTP real (`npm run verify:api`) | Três equipes confirmadas, relatórios e notificações conferidos; segunda execução retomada, no Windows e Ubuntu |
| Diagrama UML | Sintaxe validada e versões SVG/PNG geradas com PlantUML 1.2026.9 |

O ambiente Windows reportou versão NT `10.0.26300.0`. Não foi executada uma instalação física separada de Windows 10; a implementação utiliza recursos portáveis do Node.js 24 e PostgreSQL. O ambiente Ubuntu foi executado por Docker, com PostgreSQL 18 real em container separado. A imagem Ubuntu pertence à série 24.04 e se identifica como 24.04.5 LTS, posterior ao mínimo 24.04.3 solicitado.

## Cobertura medida

| Métrica | Resultado |
|---|---:|
| Linhas | 96,36% |
| Instruções | 96,36% |
| Funções | 96,77% |
| Ramificações | 97,44% |

Os percentuais foram medidos com bancos PostgreSQL novos; em bancos já migrados, as linhas da migração inicial não são executadas e a cobertura pode ser menor. Os percentuais incluem os arquivos de inicialização e CLI, que não são executados pela suíte de testes. Cobertura não é prova de ausência de defeitos: os testes verificam cenários concretos descritos abaixo. Os limites de cobertura da atividade anterior foram mantidos.

## Cenários verificados

- Clonagem profunda das três subclasses, preservando os métodos de projetos e profissionais.
- Independência dos dados aninhados: papéis, competências, restrições, especificações, equipe, avaliações e histórico.
- Registro de protótipos com cópias defensivas e criação com nova identidade.
- Validação, ranking, confirmação bilateral, relatórios e notificações por família.
- Troca da família sobre o mesmo catálogo altera a preferência conforme as competências específicas.
- Falta de competência obrigatória elimina o candidato e é detectada na confirmação.
- Rejeição de metadados inválidos, captação incompatível, duração publicitária acima do limite e tipos desconhecidos.
- Substituição explícita, recusa de convite e reavaliação preservam a família e seus metadados.
- Cadastro HTTP aceita os novos papéis e produz equipe parcial quando não existem candidatos.
- Quarta fábrica com limite de duração, preferência por competência VR e notificação própria, verificada pela API sem modificação no orquestrador.
- Listagem e cadastro por modelos via HTTP, novos IDs, ajustes parciais, proteção contra troca de família e cópias independentes.
- Papéis essenciais por família, preservação do projeto completo na substituição e manutenção dos requisitos em equipes parciais.
- Seed com nove profissionais e demonstração HTTP completa das três famílias, incluindo retomada sem novas reservas.
- Notificações com formato específico, repetição idempotente e reagendamento após falha.
- Migrações, HTTP, persistência dos três tipos e metadados em PostgreSQL, rollback, concorrência, reserva de agenda e outbox.
- Funcionalidades da ATVI: estratégias, orçamento, alocação, visitantes, eventos, catálogo resiliente e controle de versão.

## Reprodução

Saídas das execuções: [testes no Windows](evidencias/windows-testes.txt), [API no Windows](evidencias/windows-api.txt) e [validação no Ubuntu](evidencias/ubuntu-validacao.txt). Os seis arquivos JSON de exemplos também foram enviados à API em memória: todos retornaram 201 e equipe sugerida com o catálogo atualizado.

Siga os comandos do README com um banco descartável terminado em `_test`. O `Dockerfile.test` reproduz o ambiente Ubuntu. O workflow do GitHub está configurado, mas não foi publicado nem executado remotamente nesta entrega.
