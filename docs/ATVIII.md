# ATVIII: refatoração da Cinebridge

Esta entrega continua a AV2-TPII, commit de origem `e274419a35a9f4d3544a223f8a06c2b228c9048f`. Mantém um único microsserviço e os padrões das atividades anteriores.

## Análise e mudanças

A AV2 já separava domínio, aplicação e infraestrutura. Não seria correto afirmar que possuía todos os anti-padrões citados na introdução do enunciado. Foram identificados estes limites e riscos de extensão:

| Limite ou risco | Refatoração |
|---|---|
| Lista plana não representa subpacotes, custos e prazos | Composite como fonte dos serviços; projeção de papéis para os algoritmos anteriores. |
| Integração direta espalharia detalhes específicos de provedor | Contratos Adapter na aplicação; tradução na infraestrutura. |
| Subclasses para cada combinação de funcionalidades multiplicariam classes | Decoradores compostos em tempo de execução. |
| Cache apenas por algoritmo permitiria resultados desatualizados ou de outro produtor | Chave com conteúdo do projeto e catálogo, incluindo produtor, família, parâmetros e política. |
| Cópia superficial compartilharia serviços entre protótipos | Serialização da árvore e reconstrução de objetos nas cópias. |

As integrações concretas são criadas na composição da aplicação e injetadas no `SistemaRecomendacao`. O domínio não importa SDKs externos. As simulações têm interfaces diferentes: S3 usa `putObject`, Google recebe base64, Stripe recebe centavos e PagSeguro recebe valor decimal em texto. Adaptadores traduzem chamadas, dados e estados.

## Composite

`Projeto.servicoPrincipal` expõe `ServicoProjeto`; `calcularCustoTotal` delega a ele. Folhas guardam nome, custo, prazo e requisito técnico. Pacotes recebem folhas ou outros pacotes pela mesma interface.

Custos são somados recursivamente. Serviços são paralelos, portanto o prazo é o máximo dos filhos. Dependências sequenciais não fazem parte deste modelo. O prazo deve caber no intervalo inclusivo entre início e fim do projeto. Custo declarado dos serviços e custo da equipe são verificações distintas contra o orçamento; não são somados, pois representam previsão e contratação da mesma prestação.

A validação rejeita árvores vazias, papéis inválidos ou repetidos, custos negativos, prazos não positivos, ciclos pela API de composição e mais de 16 níveis ou 100 nós. A API valida o formato antes de entrar no domínio. A árvore é persistida em JSONB e reidratada como objetos de serviço. A disponibilidade do pacote usa correspondência entre papéis e profissionais distintos, com reatribuição de escolhas quando necessário, inclusive entre subpacotes. Essa consulta avalia papéis, atividade e período; as demais restrições são aplicadas pela orquestração. O relatório detalha cada serviço e seu profissional.

A família calcula o ranking completo para preservar suas regras. A árvore distribui recursivamente os rankings entre os serviços pela mesma interface. A composição final mantém a alocação global da AV2, que impede usar o mesmo profissional em dois papéis e respeita o orçamento. Não se faz uma contratação independente e potencialmente conflitante por folha.

## Decorator

`RecomendadorBase` reaproveita os algoritmos originais. Os três decoradores implementam exatamente `RecomendacaoStrategy`: entrada de projeto e profissionais; saída `Map<Papel, Candidato[]>`.

O cache dura cinco segundos, tem até cem entradas e retorna cópias independentes. Sua chave contém o conteúdo do projeto e do catálogo. Mudanças de preço, disponibilidade, avaliações, parâmetros ou produtor produzem outra chave. O ID do projeto é ignorado: projetos equivalentes podem compartilhar o ranking. Não se compartilham recomendações entre produtores. Os contadores de acertos e consultas sem entrada válida são separados por produtor e podem ser consultados em `/metricas/cache`.

A auditoria registra produtor, projeto, duração e sucesso ou falha, inclusive quando a estratégia lança erro. Guarda até mil registros em memória, consultáveis pelo produtor. Eventos e auditoria da AV2 continuam no banco pelo fluxo original.

A compressão serializa o ranking como pares, aplica gzip e recupera o Map na saída para manter o contrato. O buffer e as medidas são observáveis nos testes. Na fronteira HTTP, a resposta JSON completa é transmitida em gzip quando a política inclui compressão, o cliente aceita gzip e há redução de tamanho. Conteúdos pequenos que crescem ao comprimir são enviados sem gzip.

A lista `decoradores` especifica a ordem de dentro para fora:

```text
[cache, auditoria, compressao]
Compressao(Auditoria(Cache(RecomendadorDaFamilia)))

[compressao, auditoria, cache]
Cache(Auditoria(Compressao(RecomendadorDaFamilia)))
```

Na primeira ordem, a auditoria observa todas as chamadas. Na segunda, um acerto termina no cache e não chega à auditoria interna. Os testes verificam essa diferença. A política é persistida por projeto e pode ser modificada na reavaliação.

## Adapter e limites das simulações

Há dois provedores por contrato: S3/Google Cloud, Stripe/PagSeguro e LinkedIn/interno. O adaptador interno usa o repositório existente; o LinkedIn converte perfis com URNs e campos externos. A fonte selecionada fornece diretamente os candidatos. `FonteProfissionaisSincronizada` valida os perfis e grava apenas os novos ou alterados no banco, preservando as referências usadas por convites e equipes. Uma troca de fonte cria outro catálogo e impede reaproveitar a fotografia da origem anterior. A confirmação faz uma leitura atual da fonte e continua sendo validada sob os bloqueios de agenda do repositório. Relatórios usam os perfis persistidos, sem perder os membros anteriores quando a fonte é trocada.

Arquivos e pagamentos exigem o produtor do projeto. Pagamentos exigem membro de equipe confirmada, pelo valor calculado na contratação. Cancelamentos repetidos preservam o estado cancelado. Cada pagamento guarda o adaptador que o criou, permitindo consultá-lo mesmo após trocar a configuração. A troca não migra arquivos entre provedores.

Na versão 3.1, pagamentos são identificados pelo projeto e uma chave de operação; na ausência de chave, pelo projeto e profissional. A promessa da criação é registrada antes de chamar o gateway: concorrentes aguardam o mesmo resultado. A chave fica vinculada ao profissional e valor, e seu uso com dados diferentes é rejeitado. Uma falha posterior ao criar a transação, durante a consulta de status, pode ser repetida sem outra cobrança. Uma falha ambígua na criação não é reenviada automaticamente. Novas operações intencionais precisam de chaves distintas. A proteção dura o processo atual, assim como os gateways simulados.

As APIs externas são simulações em memória: seus arquivos e transações se perdem ao reiniciar. Não há chamadas reais, credenciais ou dinheiro envolvido. A fonte LinkedIn padrão usa perfis fictícios do seed. O fluxo financeiro é demonstrativo. A identificação simplificada por `x-ator-id` permanece da AV2.

## Apresentação

1. Siga o README e execute `npm run demo:av3`.
2. Mostre os contratos de Adapter e as diferenças entre as APIs simuladas de pagamento.
3. Abra `src/domain/services.ts` e o exemplo JSON. Explique soma de custos, máximo dos prazos e delegação do projeto.
4. Abra `src/domain/decorators.ts`. Mostre que os decoradores possuem o mesmo contrato e recebem um objeto interno.
5. Execute `npm test`. Os testes estruturais demonstram troca de instâncias no mesmo sistema, duas ordens de decoradores, redução de tempo por cache e redução de bytes por gzip.
6. Com o banco de testes, execute `npm run coverage` e `npm run verify:api` para comprovar persistência e HTTP real.

`docs/ATVII.md` e `docs/VALIDACAO.md` são documentação histórica da AV2. Os resultados atuais ficam em `docs/VALIDACAO-AV3.md`.
