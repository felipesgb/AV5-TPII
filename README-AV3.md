# Cinebridge AV3-TPII

Microsserviço para recomendar profissionais e formar equipes de projetos audiovisuais. Continuação da AV2, com os padrões **Adapter, Composite e Decorator**. Mantém as famílias de documentário, animação e publicidade e os padrões das atividades anteriores.

## Tecnologias

Node.js 24, TypeScript, Fastify, TypeORM, PostgreSQL e EventEmitter. Testes com `node:test` e cobertura com c8.

## Executar

Requisitos: **Node.js 24.12.0 ou superior na série 24**, npm e **Docker com Compose v2** (containers Linux) ou PostgreSQL 18. Os comandos abaixo funcionam no PowerShell e no terminal do Ubuntu, salvo quando indicado. Mantenha o Docker em execução antes de iniciar o banco.

1. Clone o repositório e entre na pasta:

```sh
git clone https://github.com/felipesgb/AV3-TPII.git
cd AV3-TPII
```

Se baixou o ZIP, extraia todos os arquivos e abra o terminal na pasta que contém `package.json` e este README. Execute todos os comandos a partir dessa pasta.

2. Confira a versão do Node e instale as dependências:

```sh
node --version
npm ci
```

O Node deve mostrar `v24.x.x`, a partir de `v24.12.0`. Não é necessário instalar TypeScript globalmente nem compilar antes de iniciar.

3. Crie o arquivo de configuração:

```powershell
Copy-Item .env.example .env
```

No Linux, use `cp .env.example .env`. Se já tiver um `.env` configurado, preserve-o. Os valores fornecidos funcionam com o Compose do projeto:

```dotenv
DATABASE_URL=postgres://cinebridge:cinebridge@localhost:5432/cinebridge_atvi
PORT=3000
HOST=127.0.0.1
LOG_LEVEL=info
```

4. Inicie o PostgreSQL:

```sh
docker compose up -d --wait
docker compose ps
```

Aguarde o banco aparecer como `healthy`. O primeiro download da imagem pode demorar. O Compose inicia somente o banco; a API será iniciada no próximo passo.

Se usar PostgreSQL 18 sem Docker, crie um banco e um usuário, ajuste `DATABASE_URL` no `.env` e pule os comandos Docker. As migrações criam as tabelas, mas o banco precisa existir. O nome `cinebridge_atvi` foi mantido para permitir a continuidade da primeira atividade.

5. Prepare o banco e inicie a API:

```sh
npm run db:migrate
npm run db:seed
npm start
```

Execute na ordem e prossiga apenas se cada comando terminar sem erro. O seed cadastra nove profissionais, incluindo especialistas das três famílias. Em uma instalação anterior, execute-o novamente para adicionar os especialistas; seus IDs são estáveis.

**Mantenha este terminal aberto.** A API fica em `http://127.0.0.1:3000`. Este projeto não tem interface gráfica: a rota `/` não é uma página da aplicação.

6. Abra **outro terminal na mesma pasta** e confira a API:

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:3000/health
```

No Linux:

```sh
curl --fail http://127.0.0.1:3000/health
```

O retorno deve indicar `status: ok` (`{"status":"ok"}` no curl). Também é possível abrir essa URL no navegador.

7. Nesse segundo terminal, execute a demonstração da AV3:

```sh
npm run demo:av3
```

A demonstração confirma uma equipe, recupera um arquivo, simula e estorna um pagamento e verifica os serviços, o cache e a compressão. Deve aparecer:

```text
AV3: CONFIRMADA (2 profissionais).
Pagamento repetido: mesma transação, sem nova cobrança.
Relatório: 2 serviços com profissionais e disponibilidade.
```

A demonstração pode ser repetida e usa outubro de 2028, coberto pelo seed. Para reproduzir o resultado, utilize um banco sem reservas de outros projetos que disputem os mesmos profissionais nesse período. A demonstração das três famílias continua disponível com `npm run demo:api-familias`.

Para parar a API, pressione `Ctrl+C` no primeiro terminal. Para parar o banco preservando os dados, execute `docker compose stop`. Para retomar, execute `docker compose up -d --wait` e `npm start`.

## Testes

Depois de instalar as dependências, estes comandos não precisam da API em execução:

```sh
npm run typecheck
npm test
npm run demo:familias
npm run evaluate
```

Sem `TEST_DATABASE_URL`, o resultado esperado é **75 testes aprovados, 0 falhas e 1 ignorado**. Apenas o teste PostgreSQL é ignorado. `demo:familias` demonstra as três famílias em memória, sem cadastrar dados no banco. `evaluate` mantém a avaliação sintética da ATVI.

### Integração PostgreSQL e cobertura

Use um banco separado, descartável, cujo nome termine em `_test`. **O teste de integração limpa os dados desse banco.** Não use a conexão do banco da aplicação.

Crie um PostgreSQL isolado:

```sh
docker run -d --name cinebridge-av3-test-db -p 127.0.0.1:55440:5432 -e POSTGRES_USER=cinebridge -e POSTGRES_PASSWORD=cinebridge -e POSTGRES_DB=cinebridge_av3_test postgres:18
docker exec cinebridge-av3-test-db pg_isready -U cinebridge -d cinebridge_av3_test
```

Se a verificação ainda não mostrar `accepting connections`, aguarde alguns segundos e repita somente o segundo comando.

No PowerShell:

```powershell
$env:TEST_DATABASE_URL = 'postgres://cinebridge:cinebridge@127.0.0.1:55440/cinebridge_av3_test'
npm run coverage
npm run verify:api
```

No Linux:

```sh
export TEST_DATABASE_URL='postgres://cinebridge:cinebridge@127.0.0.1:55440/cinebridge_av3_test'
npm run coverage
npm run verify:api
```

O resultado esperado é **78 testes aprovados, 0 falhas e 0 ignorados**. O relatório de cobertura fica em `coverage/index.html`. `verify:api` inicia sua própria API em uma porta livre e verifica as três famílias e a AV3 duas vezes, incluindo a retomada. Não precisa de outro `npm start`.

`npm test` e `npm run coverage` leem `TEST_DATABASE_URL` do ambiente do terminal, não do `.env`. Ao terminar, limpe a variável com `Remove-Item Env:TEST_DATABASE_URL` no PowerShell ou `unset TEST_DATABASE_URL` no Linux. O container de teste pode ser parado com `docker stop cinebridge-av3-test-db` e retomado com `docker start cinebridge-av3-test-db`.

## Modelos e exemplos

- `GET /projetos/modelos`: lista os modelos `documentario`, `animacao` e `publicitario`.
- `POST /projetos/modelos/:modelo`: clona um modelo com nova identidade.
- `POST /projetos`: cadastra um projeto completo; omitir `tipo` mantém o comportamento da ATVI.

O cadastro por modelo exige `produtorId`, `inicio`, `prazo`, `orcamento` e `localizacao`. Os demais dados vêm do protótipo e podem ser ajustados. O ID é gerado quando omitido. Valores monetários são em **centavos** e durações em **minutos**.

Os arquivos da pasta [exemplos](exemplos) contêm corpos JSON prontos, incluindo [um projeto com serviços da AV3](exemplos/projeto-av3.json). Por exemplo, com a API rodando, no PowerShell:

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/projetos/modelos/animacao -ContentType 'application/json; charset=utf-8' -Body ([System.IO.File]::ReadAllText((Join-Path (Get-Location) 'exemplos/modelo-animacao.json')))
```

No Linux:

```sh
curl --fail -X POST http://127.0.0.1:3000/projetos/modelos/animacao -H 'Content-Type: application/json' --data-binary @exemplos/modelo-animacao.json
```

Os cadastros completos têm IDs fixos: use outro UUID ao repeti-los. Os exemplos `modelo-*.json` geram novos IDs. Equipes podem ser parciais quando não há candidatos disponíveis para todos os papéis.

## Padrões de projeto

| Padrão | Aplicação |
|---|---|
| Adapter | Integrações simuladas de armazenamento, pagamento e profissionais. |
| Composite | Pacotes e serviços com custos, prazos e validação recursivos. |
| Decorator | Cache, auditoria e compressão configuráveis. |
| Prototype | Clonagem profunda dos projetos e registro de modelos. |
| Factory Method | Criação da fábrica pela subclasse de projeto e métodos sobrescritos nas fábricas concretas. |
| Abstract Factory | Famílias de recomendadores, validadores e notificadores compatíveis. |
| Strategy | Algoritmos de recomendação originais e específicos das famílias. |
| Template Method | Orquestração comum com fábrica injetada. |
| Observer | Eventos, outbox e notificações específicas. |
| Visitor | Validação e relatórios dos projetos e profissionais. |

Detalhes: [refatoração e regras](docs/ATVIII.md), [diagrama UML](diagrama.svg), [fonte do diagrama](diagrama.puml) e [resultados da validação](docs/VALIDACAO-AV3.md). O workflow em [.github/workflows/tests.yml](.github/workflows/tests.yml) configura testes no Windows, Ubuntu e com PostgreSQL.

## Problemas comuns

| Problema | Solução |
|---|---|
| `npm.ps1` bloqueado no PowerShell | Use `npm.cmd` em lugar de `npm`, sem alterar a política do Windows. |
| `package.json` não encontrado | Entre na pasta extraída ou clonada que contém este README. |
| Docker indisponível | Inicie o Docker, aguarde ficar pronto e repita o comando do Compose. |
| Porta 5432 ocupada | Use seu PostgreSQL ou altere a porta publicada no Compose para `127.0.0.1:55432:5432` e a porta em `DATABASE_URL` para `55432`. |
| Porta 3000 ocupada | No `.env`, defina `PORT=3001` e acrescente `API_URL=http://127.0.0.1:3001`. Reinicie a API e use a nova porta nas URLs. |
| Conexão recusada | Confira se o banco está saudável e mantenha `npm start` aberto no primeiro terminal. |
| Senha do banco inválida | Confira `DATABASE_URL`. Alterar as variáveis do Compose não altera credenciais já gravadas em um volume existente. |
| Equipe parcial na demonstração | Execute o seed antes de criar os projetos e evite reservas conflitantes. O seed não recalcula projetos parciais existentes; para uma avaliação limpa, use um banco novo com migrações e seed. |
| Nome do container de teste já existe | Retome o container criado acima com `docker start cinebridge-av3-test-db` e confira sua prontidão. |

Os provedores externos são simulados, sem contas ou chaves. Arquivos e pagamentos ficam em memória. As notificações são locais, sem envio externo de e-mail. O cabeçalho `x-ator-id` identifica o responsável, mas não implementa autenticação.
