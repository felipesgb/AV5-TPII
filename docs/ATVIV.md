# ATVIV — arquitetura e decisões

## Atendimento ao enunciado

| Etapa | Implementação |
|---|---|
| Ambiente multiplataforma | Docker Compose v2; comandos documentados para PowerShell e Ubuntu |
| Quatro Dockerfiles | servicos/api, profissionais, projetos e notificacoes, todos iniciados por node:18-alpine |
| Orquestração | docker-compose.yml, nove serviços, portas do diagrama, cinco volumes, dependências saudáveis |
| Comunicação assíncrona | amqplib; nenhuma chamada HTTP entre domínios |
| Consumidores | Consulta de profissionais, consulta/gravação de projetos, consulta de notificações e eventos-projetos |
| Health checks | HTTP com PostgreSQL + AMQP; pg_isready; rabbitmq-diagnostics check_port_connectivity |
| Execução completa | demo:av4, verify:av4, verify:recuperacao; workflow no Ubuntu |

## Propriedade dos dados

- profissionais-db: perfis completos, avaliações, competências, preços, agendas e reservas. Somente cinebridge-profissionais acessa esse banco.
- projetos-db: registro canônico do ciclo de vida, versão e finalização. Somente cinebridge-projetos acessa esse banco.
- recomendacoes-db: fotografia da recomendação, equipe, convites, controle de versão e auditoria. A cópia do projeto é a entrada histórica da recomendação, não acesso compartilhado à tabela do serviço de projetos.
- notificacoes-db: inbox de eventos processados e caixas por destinatário/canal. Somente cinebridge-notificacoes acessa esse banco.

Não há joins entre bancos, credenciais remotas entre domínios ou banco monolítico oculto. As tabelas e índices são criados por migrações iniciais idempotentes com CREATE TABLE IF NOT EXISTS. Evoluções futuras do esquema devem receber migrações versionadas.

## Fluxo

1. Cliente cria um projeto na API. O Adapter RepositorioDistribuido integra o domínio da AV3 à arquitetura distribuída.
2. A API publica consulta-profissionais com correlationId e replyTo. O consumidor consulta profissionais-db e responde na fila durável de retorno do solicitante.
3. O domínio preserva Strategy, Template Method, Visitor, Prototype, Factory Method, Abstract Factory, Adapter, Composite e Decorator da AV3.
4. A recomendação e a mensagem para projetos são gravadas juntas, numa transação local. O despachante lê a outbox, consulta o serviço de projetos por AMQP e só marca a entrega após a confirmação de processamento.
5. Projetos grava seu registro e sua própria outbox atomicamente e publica PROJETO_CRIADO, PROJETO_ATUALIZADO e os eventos de recomendação/convites em eventos-projetos. A finalização publica PROJETO_FINALIZADO, sem repetir o evento em chamadas equivalentes.
6. Notificações consome a fila, registra inbox e duas entregas locais numa mesma transação e só depois confirma a mensagem. Observer distribui o evento entre os canais email e interno e conserva as notificações específicas da família via Abstract Factory.

## Resiliência

Filas principais duráveis; mensagens persistent; publisher confirms; acknowledgements manuais; prefetch limitado; filas de respostas duráveis com expiração após inatividade; correlação por UUID; deadline e limpeza de consultas pendentes. A confirmação de publicação indica aceitação pelo broker, e não execução do consumidor. O RPC distingue esses dois momentos.

Outbox permite retomar eventos após falhas sem perder a gravação do domínio. Reentrega é esperada e não significa nova cobrança ou novo alerta: eventos têm identidade estável e a inbox elimina repetição. Projetos ignora fotografias antigas e o banco da API confere versões sob bloqueio. Reservas são serializadas por profissional e rejeitam períodos conflitantes entre projetos.

Se a conexão AMQP cair, o serviço encerra e o Compose o reinicia; entregas não confirmadas retornam à fila. A perda de conexão com PostgreSQL aparece no health check e o pool se recupera após o banco voltar. JSON inválido e eventos malformados vão para mensagens-invalidas. Falhas transitórias interrompem o consumo sem ACK, evitando descartar a mensagem.

Não há transação distribuída entre PostgreSQLs. A propagação usa consistência eventual. A reserva de profissionais é idempotente por projeto: se houver falha entre a reserva remota e o commit da recomendação, repita a confirmação do mesmo projeto e versão para concluir a operação. Isso conserva a reserva sem disponibilizar o profissional para uma confirmação concorrente. Não há liberação automática dessa reserva após uma falha ambígua.

## Rede e versões

cinebridge-net é bridge com internal: true. Toda comunicação entre serviços usa essa rede e nomes de serviço. Para que as portas publicadas também funcionem no Docker Engine utilizado na validação, cada container recebe uma segunda rede bridge exclusiva de acesso local; nenhuma dessas redes secundárias conecta dois serviços. Portas vinculadas a 127.0.0.1.

Os Dockerfiles compilam TypeScript com esbuild para Node 18 e iniciam dist/main.js como usuário node. O desenvolvimento e os testes herdados continuam em Node 24, que executa os arquivos TypeScript diretamente. Fastify 4 mantém compatibilidade com a base Node 18 exigida pelo PDF. As versões legadas do enunciado não devem ser usadas como base de uma implantação pública. Os avisos de engines de ferramentas de desenvolvimento durante o build não são apresentados como falhas de execução; o servidor compilado foi verificado dentro dos quatro containers Node 18.

Referências: [Compose e inicialização](https://docs.docker.com/compose/how-tos/startup-order/), [confirmações RabbitMQ](https://www.rabbitmq.com/docs/confirms), [API amqplib](https://amqp-node.github.io/amqplib/channel_api.html).
