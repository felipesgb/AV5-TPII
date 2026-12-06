# Validação da AV4

Verificação executada em 22/11/2026. Base: felipesgb/AV3-TPII, commit 0b2c86ec8753b6188add167ee706e21b42c5e27b. Histórico Git desta AV reiniciado, conforme solicitado.

## Resultados observados

| Verificação | Resultado |
|---|---|
| Instalação limpa com package-lock | Concluída |
| TypeScript estrito | Sem erros |
| Testes locais sem integração | 75 aprovados, 0 falhas, 2 grupos de integração ignorados |
| Legado com PostgreSQL real no Windows | 78 aprovados, 0 falhas; somente grupo distribuído ignorado |
| Cobertura do legado no Windows | 96,26% linhas, 96,32% ramificações, 97,10% funções |
| Legado em Ubuntu 24.04, dentro de container | 78 aprovados, 0 falhas; somente grupo distribuído ignorado |
| Cobertura do legado em Ubuntu | 93,92% linhas, 96,22% ramificações, 96,46% funções |
| Build dos quatro microsserviços | Concluído; execução Node v18.20.8 |
| Compose | Nove containers saudáveis, portas acessíveis pelo host |
| Demonstração completa AV4 | Aprovada |
| Integração distribuída real | Nove cenários aprovados; dez resultados incluindo o grupo, sem falhas ou ignorados |
| AV3 contra a nova API distribuída | Equipe confirmada, Composite, cache, auditoria, gzip, arquivo, pagamento e estorno aprovados |
| Três famílias contra a nova API distribuída | Documentário, animação e publicidade confirmados; notificações específicas persistidas |
| Retomada do legado | Demonstrações executadas duas vezes com PostgreSQL real no Windows e Ubuntu |
| Recuperação distribuída | Consumidor parado, retorno do consumidor, queda/retorno do RabbitMQ e reinício dos quatro bancos aprovados |
| Filas e interface RabbitMQ | Interface HTTP acessível e filas principais duráveis verificadas |

Os testes de integração verificam correlação de 20 consultas AMQP simultâneas, timeout sem perda da conexão, isolamento dos esquemas, persistência do projeto, concorrência otimista com conflito 409, fotografias fora de ordem, entrega duplicada, reserva conflitante e notificação da Abstract Factory.

## Evidências

- av4-testes-windows.txt: testes sem infraestrutura.
- av4-integracao.txt: cenários distribuídos com RabbitMQ/PostgreSQL reais.
- av4-demo.txt: fluxo completo da atividade.
- av4-recuperacao.txt: falhas temporárias e persistência.
- av4-cobertura-windows.txt e av4-ubuntu.txt: suíte herdada com PostgreSQL e cobertura.
- av4-api-legada.txt: retomada dos fluxos antigos.
- av4-av3-distribuida.txt e av4-familias-distribuidas.txt: fluxos antigos executados contra os novos containers.
- av4-containers.json: estado dos nove containers no fim da validação.

Arquivos em docs/evidencias. O comando coverage mede somente o código herdado: src/distributed é excluído desse percentual e recebe os testes reais de verify:av4 e verify:recuperacao. O percentual do legado não representa a cobertura dos microsserviços distribuídos.

## Limites conhecidos

As bases antigas exigidas pelo PDF foram mantidas. npm audit identifica sete alertas nas dependências (dois altos e cinco moderados), incluindo Fastify 4, necessário para executar essa versão do servidor com Node 18. Corrigir esses alertas exige atualização de versões com mudanças incompatíveis com a base legada. Não se declara esta configuração pronta para exposição pública. As portas locais, as credenciais demonstrativas e os provedores simulados estão descritos no README.

Não foi realizada implantação em Windows 10 físico ou Ubuntu nativo: a verificação foi no Windows deste computador e no Ubuntu 24.04 em container Linux. A configuração do workflow do GitHub está incluída; este documento não afirma que uma execução remota desse workflow já ocorreu.

Cada banco possui volume próprio e somente o serviço proprietário o acessa no código. Não existe atomicidade entre bancos: o registro de projetos e as notificações são eventualmente consistentes, e reservas após falha ambígua exigem repetir a confirmação do mesmo projeto, como explicado em ATVIV.md.
