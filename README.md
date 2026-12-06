# Cinebridge AV5-TPII

Continuação da AV4 com métricas Prometheus, logs JSON no Loki, traces OpenTelemetry no Jaeger, três dashboards Grafana e um quinto microsserviço de **governança autônoma**. Preserva os quatro serviços de negócio, seus bancos, RabbitMQ e os padrões anteriores. O histórico de Git desta AV começa do zero.

## Executar no Windows ou Ubuntu

Requisitos: Windows 10 ou superior com Docker Desktop em modo **containers Linux**, ou Ubuntu 24.04.3 ou superior e derivados com Docker Engine e Compose v2. Reserve preferencialmente 4 CPUs e 8 GB para o Docker. Node.js **24.12+ na série 24** e npm são necessários para os testes e demonstrações locais; os serviços são compilados dentro dos containers.

1. Clone e entre na pasta:

```sh
git clone https://github.com/felipesgb/AV5-TPII.git
cd AV5-TPII
docker info
docker compose version
```

Se recebeu o ZIP, extraia tudo e abra o terminal onde estão `package.json` e `docker-compose.yml`. Pare sua stack da AV4 antes: as portas locais são as mesmas, mas os volumes da AV5 são separados e não importam dados da AV4.

2. Crie a configuração no PowerShell:

```powershell
Copy-Item .env.example .env
```

No Ubuntu: `cp .env.example .env`. Preserve uma configuração existente. Os valores de exemplo funcionam sem alterações. Migrações e seed são automáticos e não apagam registros existentes.

3. Construa e inicie:

```sh
docker compose up -d --build --wait --wait-timeout 300
docker compose ps
```

São **16 containers** na configuração inicial. Os cinco serviços Node, bancos, RabbitMQ e gateway têm health checks; os demais devem estar em execução. A primeira instalação baixa imagens e pode demorar. Aguarde o comando terminar sem erro. Se exceder o prazo, consulte os logs e repita o comando, preservando os volumes.

4. Abra as ferramentas:

| Ferramenta | Endereço | Acesso |
|---|---|---|
| API REST | [health](http://127.0.0.1:3000/health) | JSON com status ok |
| Grafana | [dashboards](http://127.0.0.1:3030/dashboards) | **admin / cinebridge-av5** |
| Prometheus | [targets](http://127.0.0.1:9090/targets) | Serviços e RabbitMQ |
| Loki | [ready](http://127.0.0.1:3100/ready) | Logs pelo Explore do Grafana |
| Jaeger | [traces](http://127.0.0.1:16686) | Selecione cinebridge-api |
| Governança | [configuração](http://127.0.0.1:3004/config) | Somente leitura |
| RabbitMQ | [management](http://127.0.0.1:15672) | **guest / guest** |

Se solicitado, altere a senha do Grafana após o primeiro login. A aplicação é uma API, sem interface de negócio na rota `/`. As portas são publicadas somente em `127.0.0.1`.

5. Gere atividade real:

```sh
npm ci
npm run demo:av4
npm run demo:av5
```

No PowerShell, se `npm.ps1` estiver bloqueado, use `npm.cmd`. A primeira demonstração gera projeto, recomendações, convites e notificações. A segunda verifica `/metrics` nos cinco serviços, targets do Prometheus, um trace atravessando os quatro serviços e a outbox, logs no Loki com o mesmo trace e os três dashboards. O resultado é **AV5: OBSERVABILIDADE APROVADA**, com o trace e o UUID do projeto. Pode ser repetida.

## Dashboards

Em Grafana > Dashboards > **Cinebridge AV5**, abra:

- **Saúde Operacional**: P50/P90/P99 por serviço, erros 5xx, CPU e memória por container, fila RabbitMQ, disponibilidade e alertas visuais.
- **Inteligência de Negócio**: recomendações/hora, aceitação entre convites respondidos, formação de equipes, projetos por gênero, profissionais por especialidade, entregas locais e receita potencial em centavos.
- **Evolução Dinâmica**: duração por algoritmo, acertos de cache, configuração aplicada, decisões, réplicas, CPU, compactação e auditoria. A pontuação média é um proxy de qualidade, não uma precisão estatística validada.

Compare os painéis no mesmo período para relacionar as mudanças com o desempenho. O filtro de serviço se aplica às séries HTTP. Escolha **últimos 15 minutos** após as demonstrações e aguarde duas coletas, aproximadamente 30 a 60 segundos, para taxas e histogramas. CPU 0,70 significa 70% de um núcleo. **No data** em aceitação ou formação indica ausência de respostas ou confirmações; não é taxa zero. O exemplo da AV4 aceita um convite, mas o tempo de formação exige confirmação de todos os membros.

Em Explore > Loki, consulte `{job="cinebridge"} | json`. Filtre por `trace_id` e use o link TraceID para abrir o Jaeger. Respostas HTTP também incluem `x-trace-id` e `x-instance-id`. UUIDs de projetos não viram labels das métricas HTTP.

## Governança automática

O serviço consulta Prometheus a cada 15 segundos, envia configurações por **fanout no RabbitMQ** e registra decisões em JSON e no volume de auditoria. Versões antigas não sobrescrevem novas; réplicas recebem a configuração e consultam a versão persistida ao iniciar.

| Condição | Ação |
|---|---|
| Tempo médio do algoritmo principal > 2 s por 5 min contínuos | Novas recomendações e reavaliações usam orçamento |
| Acerto do cache < 30%, com acessos observados | Duplica TTL e capacidade até 60 s e 1.000 entradas |
| Acerto do cache > 80% | Reduz TTL pela metade até 1 s |
| CPU média de um serviço > 70% por 10 min contínuos | Cria uma extra pela API do Docker, na mesma rede |
| CPU média < 30% | Encerra somente a extra, preservando o original |
| CPU da API alta / recuperada | Ajusta gzip para nível 1 / 6 |
| Auditoria ou exportação de traces atinge 1 MiB | Compacta com gzip; mantém até 14 arquivos compactados |

Há cooldown de cinco minutos para cache e escalonamento e limite de uma extra por serviço. Lacunas de métricas reiniciam a contagem; valores ausentes/NaN não são CPU zero. A troca para orçamento não tem retorno automático. Equipes já confirmadas não são alteradas.

Nginx acompanha o DNS do Docker e distribui tráfego entre originais e extras; RabbitMQ distribui consultas entre consumidores. Prometheus descobre cada instância. Os dashboards usam `max` por dimensão para gauges lidos do mesmo banco por duas réplicas, evitando duplicar contagens.

## Verificações

Com a stack saudável, execute **sequencialmente**:

```sh
npm run typecheck
npm test
npm run build
npm run verify:av4
npm run verify:evolucao
npm run verify:recuperacao
npm run verify:persistencia
npm run demo:av5
```

`npm test` ignora os grupos que precisam de infraestrutura sem suas variáveis. `verify:av4` testa bancos e AMQP reais. `verify:evolucao` pausa a governança periódica e executa a **mesma política e o mesmo executor** com amostras e relógio controlados, testando ações reais: fanout, configuração, auditoria, criação de réplica, tráfego em duas instâncias e remoção. Restaura a configuração anterior com versão nova e reinicia a governança.

**Esse ensaio não produz dez minutos de carga real:** usa relógio controlado para verificar as janelas longas, sem reduzir os limiares de produção. Na operação normal, as amostras vêm do Prometheus. `verify:recuperacao` interrompe e recupera consumidor, RabbitMQ e bancos da AV5 e confirma persistência. Não rode outros testes/demonstrações simultaneamente com evolução ou recuperação.

`verify:persistencia` reinicia Prometheus, Grafana, Loki e Jaeger e confirma que série histórica, log, trace e dashboard continuam disponíveis.

A integração PostgreSQL da AV3 permanece disponível via `TEST_DATABASE_URL`, em banco separado terminado em `_test`; limpa somente tabelas desse banco de teste. Veja [validação](docs/VALIDACAO-AV5.md), [requisitos](docs/ATVV.md), [arquitetura](docs/ARQUITETURA-AV5.md) e [instruções anteriores](README-AV4.md).

## Persistência e operação

Prometheus guarda até sete dias ou 512 MB. Loki mantém sete dias e usa compactor. Jaeger usa Badger persistente, TTL de 72 horas e manutenção/compactação nativa a cada minuto. O driver Docker `json-file` mantém até três arquivos de 5 MB por container, compactando os rotacionados. Alloy lê esse driver pela API do Docker e envia ao Loki, preservando posições em volume. A governança compacta **seus arquivos de auditoria e exportações JSON de traces**; não edita os arquivos ativos do Badger. Os dados usam volumes nomeados.

```sh
docker compose logs -f
docker compose stop
docker compose up -d --wait --wait-timeout 300
```

`Ctrl+C` encerra apenas a visualização dos logs; `stop` preserva dados. Para desmontar com extras, execute `npm run replicas:limpar` e depois `docker compose down`. A limpeza pausa a governança e remove somente extras desta stack. Não acrescente `-v` se quiser manter o histórico.

O socket Docker fica disponível à governança e ao coletor local. Ele permite controlar containers: use a stack acadêmica em máquina de desenvolvimento, sem publicar portas. `x-ator-id` continua sendo identificação, não autenticação. E-mail, arquivos e pagamentos mantêm as simulações anteriores; receita é potencial, não recebimento real. Node 24 e Fastify 5 atualizam as bases legadas. A AV4 não é modificada.

| Problema | Solução |
|---|---|
| Docker não responde | Abra Docker Desktop, selecione containers Linux e aguarde `docker info` |
| Porta ocupada | Pare a outra stack conhecida ou personalize portas e URLs dos scripts |
| Grafana vazio | Execute demonstrações, aguarde duas coletas e selecione últimos 15 min |
| Target down | Consulte o erro em Prometheus > Targets e os logs do serviço |
| Trace ainda ausente | Aguarde o envio em lote; `demo:av5` já espera a exportação |
| CPU não escala na hora | Exige dez minutos contínuos e cooldown; consulte `/audit` da governança |
| Serviço reiniciando | Confira banco, RabbitMQ, logs e memória do Docker |
| Senha alterada não conecta | Volumes existentes conservam a senha original; `.env` não altera usuários já criados |
