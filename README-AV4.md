# Cinebridge AV4-TPII

Continuação da AV3: plataforma distribuída em quatro microsserviços TypeScript, com RabbitMQ, quatro bancos PostgreSQL independentes e Docker Compose. Preserva as famílias de documentário, animação e publicidade, as recomendações, convites e os padrões de projeto anteriores.

## Executar no Windows ou Ubuntu

Requisitos: Docker Desktop com containers Linux no Windows 10 ou superior, ou Docker Engine com Compose v2 no Ubuntu 24.04.3 ou superior e derivados. O Docker precisa estar em execução. Para os testes e demonstrações pelo terminal, instale também Node.js 24.12+ na série 24 e npm. Os serviços nos containers usam Node 18 conforme o enunciado; não é preciso instalar essa versão no computador.

1. Clone e abra a pasta do projeto:

~~~sh
git clone https://github.com/felipesgb/AV4-TPII.git
cd AV4-TPII
~~~

Se recebeu o ZIP, extraia a pasta e abra o terminal onde estão este README e docker-compose.yml.

2. Confira o Docker:

~~~sh
docker --version
docker compose version
docker info
~~~

3. Crie a configuração no PowerShell:

~~~powershell
Copy-Item .env.example .env
~~~

No Ubuntu, use cp .env.example .env. Preserve um .env já configurado. Os valores de exemplo funcionam sem alterações. Migrações e seed são executados automaticamente, sem apagar registros existentes.

4. Construa e inicie todos os containers:

~~~sh
docker compose up -d --build --wait --wait-timeout 180
docker compose ps
~~~

São **nove containers**, todos com status healthy. O primeiro download e a compilação podem demorar. Se o primeiro início ultrapassar o prazo, veja os logs e repita o comando após a inicialização; não apague os volumes.

5. Confira a API no navegador: [health](http://127.0.0.1:3000/health). Deve retornar status ok. A aplicação é uma API REST e não tem tela na rota raiz.

6. Instale as ferramentas locais e execute a demonstração:

~~~sh
npm ci
npm run demo:av4
~~~

O retorno final deve ser **AV4: APROVADA**, acompanhado do UUID do projeto. A demonstração consulta profissionais via RabbitMQ, cria a recomendação, confere sua persistência no serviço de projetos, aceita um convite, finaliza o projeto e verifica notificações nos dois canais. Cada execução usa um novo projeto e pode ser repetida. Os dados de exemplo cobrem 2027 e 2028.

## Serviços e portas

| Serviço | Porta local | Persistência / responsabilidade |
|---|---|---|
| cinebridge-api | 3000 | Recomendações e convites; recomendacoes-db |
| cinebridge-profissionais | 3001 | Cadastro, competências, avaliações, disponibilidade e reservas; profissionais-db |
| cinebridge-projetos | 3002 | Registro, atualização e finalização dos projetos; projetos-db |
| cinebridge-notificacoes | 3003 | Consumo de eventos e caixas de notificações; notificacoes-db |
| profissionais-db | 5432 | PostgreSQL 15 |
| projetos-db | 5433 | PostgreSQL 15 |
| recomendacoes-db | 5434 | PostgreSQL 15 |
| notificacoes-db | 5435 | PostgreSQL 15 |
| cinebridge-mq | 5672 / 15672 | AMQP / interface de gerenciamento |

Todos os serviços HTTP expõem /health e verificam seu próprio banco e RabbitMQ. Bancos e broker também têm verificações próprias. As portas são publicadas somente em 127.0.0.1.

Abra [RabbitMQ Management](http://127.0.0.1:15672) com **guest / guest**. Consulte a aba Queues and Streams para observar consulta-profissionais, consulta-projetos, eventos-projetos e filas de resposta. As consultas são rápidas; filas vazias após a demonstração indicam consumo concluído. Mensagens inválidas são encaminhadas para mensagens-invalidas.

## Verificação

Com a stack saudável:

~~~sh
npm run typecheck
npm test
npm run build
npm run verify:av4
npm run verify:recuperacao
~~~

verify:av4 usa bancos e RabbitMQ reais e verifica isolamento, correlação de 20 consultas paralelas, timeout, recomendações, controle de versão, mensagens fora de ordem, notificações duplicadas e conflitos de reserva. verify:recuperacao para temporariamente o consumidor, reinicia RabbitMQ e os quatro bancos **desta stack**, confere recuperação e persistência e não remove volumes. Não execute a demonstração ou outros testes simultaneamente com esse teste de recuperação.

Sem variáveis de integração, npm test executa 75 testes herdados, com dois grupos de integração ignorados. npm run verify:av4 habilita os nove cenários distribuídos (dez resultados aprovados contando o grupo). A integração PostgreSQL da AV3 permanece opcional via TEST_DATABASE_URL, em banco separado terminado em _test; os detalhes estão no README-AV3.md.

## Endpoints principais

| Serviço | Método e rota | Uso |
|---|---|---|
| API :3000 | POST /projetos | Cria projeto e gera recomendação |
| API :3000 | POST /projetos/modelos/:modelo | Usa os protótipos documentario, animacao e publicitario |
| API :3000 | GET /projetos/:id | Recupera a recomendação e seus convites |
| API :3000 | POST /projetos/:id/reavaliar | Reavalia com controle de versão |
| API :3000 | POST /projetos/:id/membros | Aceita, rejeita ou substitui um membro |
| API :3000 | POST /projetos/:id/convites/:conviteId/resposta | Profissional aceita ou recusa convite |
| API :3000 | GET /notificacoes | Consulta serviço de notificações por AMQP |
| Profissionais :3001 | GET /profissionais | Lista os nove perfis iniciais |
| Profissionais :3001 | POST /profissionais | Cadastra ou atualiza um perfil completo |
| Projetos :3002 | GET /projetos/:id | Consulta registro do projeto |
| Projetos :3002 | POST /projetos/:id/finalizar | Finaliza e publica evento, uma única vez |
| Notificações :3003 | GET /notificacoes | Consulta a caixa do responsável |

Nas consultas privadas e decisões, informe o UUID em x-ator-id. O produtor de demonstração é 00000000-0000-4000-8000-000000000002. Valores monetários são inteiros em centavos; durações, em minutos. Exemplos de corpos estão em [exemplos](exemplos). O cadastro e a geração da recomendação entram pela API; o serviço de projetos recebe as gravações por AMQP e gerencia a finalização. HTTP é usado pelo cliente e pelos health checks; não é usado para chamadas entre microsserviços.

As gravações são propagadas com consistência eventual: a recomendação pode aparecer na API antes de o registro em projetos e as notificações estarem disponíveis. A demonstração aguarda essa propagação.

## Operação e problemas comuns

~~~sh
docker compose logs -f
docker compose stop
docker compose up -d --wait --wait-timeout 180
~~~

Ctrl+C encerra apenas a visualização dos logs. stop mantém os dados. down remove containers e redes, preservando os volumes; **não acrescente -v** se quiser preservar os dados.

| Problema | Solução |
|---|---|
| Docker não responde | Abra o Docker Desktop, selecione containers Linux e aguarde docker info funcionar. |
| npm.ps1 bloqueado | Use npm.cmd no PowerShell, sem mudar a política do Windows. |
| Porta ocupada | Pare apenas a outra aplicação que você reconhece ou altere a porta do host no Compose. Ajuste as URLs do teste se mudar portas. |
| Serviço unhealthy | Consulte docker compose logs NOME-DO-SERVICO e aguarde banco e broker. |
| Senha alterada com volume existente | Use as credenciais com as quais o volume foi criado; mudar .env não altera a senha já persistida. |
| Projeto não aparece imediatamente em :3002 | Aguarde a outbox; confira logs e a fila consulta-projetos. |
| Catálogo indisponível | Confira profissionais-db, cinebridge-profissionais e RabbitMQ. O catálogo pode retornar resultado provisório; a confirmação exige uma consulta atual. |

Use senhas com letras e números no .env; caracteres especiais nas URLs precisam de codificação. DB_PASSWORD é a senha local dos quatro usuários PostgreSQL, em instâncias isoladas. Ao personalizar as credenciais para testes, exporte também as variáveis no terminal: os scripts de teste não carregam .env automaticamente.

## Arquitetura e limites

Veja o [diagrama fornecido](diagrama-4.png), a [implementação da ATVIV](docs/ATVIV.md), os [resultados verificados](docs/VALIDACAO-AV4.md) e o [README histórico da AV3](README-AV3.md).

As versões node:18-alpine, postgres:15-alpine e rabbitmq:3-management-alpine seguem literalmente o enunciado. Node 18 e a linha Fastify 4 são legados e possuem alertas de segurança; esta entrega é um ambiente acadêmico local, e não uma implantação pública de produção. Uma implantação pública exige atualizar as bases, o servidor HTTP e as dependências, além de autenticação e gestão de segredos.

Os canais de e-mail são caixas locais persistentes, sem envio a endereços reais. Armazenamento de arquivos e gateways de pagamento continuam simulados e em memória, como na AV3. x-ator-id identifica o responsável e não autentica usuários. O histórico de commits desta AV começa do zero; o código da AV3 foi usado como base.
