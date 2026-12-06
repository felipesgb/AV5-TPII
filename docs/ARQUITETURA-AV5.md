# Arquitetura da AV5

```mermaid
flowchart LR
    Cliente --> Nginx
    Nginx --> API[cinebridge-api]
    Nginx --> Prof[cinebridge-profissionais]
    Nginx --> Proj[cinebridge-projetos]
    Nginx --> Not[cinebridge-notificacoes]
    API <--> MQ[RabbitMQ]
    Prof <--> MQ
    Proj <--> MQ
    Not <--> MQ
    API --> DB1[(recomendacoes)]
    Prof --> DB2[(profissionais)]
    Proj --> DB3[(projetos)]
    Not --> DB4[(notificacoes)]
    API & Prof & Proj & Not -->|OTLP| Jaeger
    API & Prof & Proj & Not -->|stdout JSON / Docker| Alloy
    Alloy --> Loki
    Prometheus -->|scrape| API & Prof & Proj & Not & MQ
    Governanca -->|consulta| Prometheus
    Governanca -->|fanout| MQ
    Governanca -->|Docker API| Replicas
    Nginx --> Replicas
    Grafana --> Prometheus & Loki & Jaeger
```

Chamadas de negócio entre serviços continuam AMQP. Coleta, inicialização da configuração, governança e cliente usam HTTP. Cada serviço mantém seu banco. O gateway não tem estado de negócio.

Configurações versionadas são persistidas e transmitidas a todos os processos. A outbox guarda traceparent junto com o evento; envios posteriores ao commit continuam o mesmo trace.

O escalonamento copia imagem e configuração do original, conecta a extra à cinebridge-net com o alias do serviço e não replica portas publicadas. O gateway resolve aliases periodicamente e Prometheus descobre instâncias individualmente. Extras têm limite de um núcleo, 512 MiB e labels próprias; a remoção não atinge outros containers.

CPU e memória vêm do Docker Engine, evitando caminhos de cgroups específicos do host Windows/WSL. CPU é a diferença de uso entre amostras dividida pelo tempo, em unidades de um núcleo. A média por serviço considera as instâncias em execução.
