# Implementação da ATVV

Base: AV4-TPII. Escopo: atividade prática ATVV, professor Gerson Penha, fornecida como atv5.pdf.

| Requisito | Implementação | Verificação |
|---|---|---|
| Quatro serviços instrumentados | telemetry.ts, hooks HTTP, prom-client e processo | demo:av5 |
| Contadores, histogramas, payload, heap | /metrics com rotas normalizadas, método e status | Testes e scraping |
| Profissionais por especialidade e total | SQL no banco proprietário | Inteligência de Negócio |
| Projetos ativos por gênero | SQL exclui finalizados | Inteligência de Negócio |
| Tempo por algoritmo | Histograma da execução real, sem contar cache | Evolução Dinâmica |
| Entregas por canal | Entregas locais persistidas e derivada temporal | Teste distribuído e painel |
| JSON com serviço, severidade, timestamp, correlação | Pino stdout e IDs de trace/span | Loki pelo trace |
| HTTP e RabbitMQ rastreados | W3C, spans producer/consumer e headers | Trace pelos quatro serviços |
| Outbox após commit | Headers persistidos atomicamente com evento | Trace inclui outbox |
| Prometheus e exporter RabbitMQ | HTTP SD e plugin rabbitmq_prometheus | Targets up |
| Grafana, Loki e Jaeger | Compose e configurações provisionadas | APIs e dashboards |
| Persistência e rede comum | Volumes dos backends e cinebridge-net | Reinício e nova consulta |
| Três dashboards interativos | JSON provisionado | Consultas reais |
| Alertas visuais | Thresholds e regras de serviço, latência, erros e filas | Promtool e painel ALERTS |
| Governança por métricas | Consulta Prometheus a cada 15s e política sustentada | Testes unitários e integração |
| >2s por 5min | Estratégia efetiva muda antes da orquestração | Relógio controlado, configuração real |
| Cache <30% / >80% | TTL/capacidade, limites e cooldown | Decorator real e testes |
| CPU >70% por 10min / <30% | Docker API cria e remove somente extras | Réplica e tráfego reais |
| Rotação e compactação | Driver Docker, Loki compactor, Badger TTL/GC e arquivos gzip | Teste de compactação com leitura |
| Windows e Ubuntu | Compose e scripts multiplataforma | Windows local e Ubuntu 24.04 em container |

Na operação normal os limiares são os do enunciado. O ensaio integrado usa amostras sintéticas e relógio controlado; as ações usam componentes reais. Precisão estatística exige dados rotulados: o painel mostra pontuação média e aceitação observada, sem inventar uma medida de precisão. Receita é a soma de custos das equipes, em centavos.
