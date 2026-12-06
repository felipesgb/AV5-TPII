# Validação da AV5

Verificação local em 6 de dezembro de 2026, com Node 24, Docker Desktop em containers Linux e PostgreSQL real. A AV4 foi utilizada como código-base, sem importar o histórico Git.

| Verificação | Resultado |
|---|---|
| TypeScript | Sem erros |
| Windows com banco de teste PostgreSQL | 89 testes aprovados, nenhuma falha; grupo distribuído executado separadamente |
| Ubuntu 24.04 em container, com PostgreSQL | 89 testes aprovados, nenhuma falha; API legada e famílias também verificadas |
| Cobertura de linhas | 90,92% nos dois ambientes; módulos distribuídos seguem a exclusão de cobertura herdada |
| Novos testes locais da AV5 | 11 aprovados, incluídos no total acima |
| Integração distribuída herdada | Dez resultados aprovados: nove cenários e o grupo |
| Observabilidade | Cinco endpoints /metrics, targets, trace por quatro serviços e outbox, log Loki e dashboards confirmados |
| Consultas de dashboard | 25 expressões PromQL aceitas pela API real |
| Prometheus | Configuração e quatro regras aprovadas por promtool |
| Governança integrada | Configuração e auditoria reais; recomendação usa orçamento; criação, tráfego em duas instâncias e remoção reais |
| Persistência da observabilidade | Série histórica, log, trace Badger e dashboard recuperados após reiniciar os quatro backends |
| Recuperação da AV4 | Consumidor, RabbitMQ e quatro bancos reiniciados, com preservação dos dados |

O teste integrado de governança usa amostras e relógio controlados para percorrer os limiares de cinco e dez minutos; não é um teste de carga sustentada de dez minutos. A política e o executor são os mesmos da operação normal. Na operação normal, Prometheus fornece as métricas. O ensaio restaura a configuração anterior e remove a extra criada.

Os três dashboards foram inspecionados no navegador. Ajustes de apresentação incluem escala de 0 a 100% no cache, separação do TTL, labels legíveis e taxa de aceitação calculada mesmo quando ainda não houve recusa. Ausência de equipes confirmadas continua aparecendo como dado ausente, não como tempo inventado.

As verificações de integração usam dados de exemplo e serviços locais; não enviam e-mails nem realizam pagamentos externos. A receita potencial não representa cobrança. A pontuação média das equipes não representa precisão estatística com verdade rotulada.

As evidências desta AV estão em `docs/evidencias/av5-*`. Os arquivos históricos de AV3/AV4 foram preservados como referência; os números acima são específicos da AV5. O workflow do GitHub executa testes em Windows/Ubuntu, PostgreSQL e a stack completa em Ubuntu, incluindo evolução e persistência.

Dependências principais foram atualizadas para Node 24 e Fastify 5. O npm audit ainda aponta alertas moderados transitivos de glob/minimatch por ferramentas e TypeORM legado; não se aplicou uma migração automática incompatível do ORM apenas para suprimir esses avisos. A entrega mantém o escopo acadêmico local descrito no README.
