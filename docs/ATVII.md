# Análise e implementação da ATVII

## Continuidade

O enunciado, páginas 3 e 4, determina a evolução do microsserviço da primeira etapa. Esta entrega mantém a base TypeScript/Fastify/TypeORM/PostgreSQL, os casos de uso e os testes originais. Os três padrões criacionais complementam os quatro padrões comportamentais já implementados.

## Análise crítica da versão anterior

| Ponto identificado | Consequência diante dos novos requisitos | Refatoração |
|---|---|---|
| Serviço instanciava diretamente `Projeto`, validador e relatório genéricos | Novo tipo exigiria editar vários pontos, com risco de misturar componentes | Criação pela interface `FabricaProjeto` |
| `Projeto` não oferecia clonagem | Configurações complexas exigiriam reconstrução manual ou cópias rasas | Subclasses e `RegistroPrototipos` com cópia profunda |
| Orquestrador conhecia a validação genérica | Regras de gêneros tenderiam a virar condicionais no fluxo comum | Fábrica injetada, validação e recomendação por polimorfismo |
| Notificadores tinham formato único | Personalização exigiria alterar o barramento | Produtos específicos selecionados depois da gravação da outbox |
| HTTP aceitava somente seis papéis | Animação e publicidade não representariam funções próprias | Novos papéis e limite de requisitos sincronizado com o catálogo |

São pontos de rigidez para os requisitos novos, não defeitos presumidos no escopo anterior. Foram preservados: alocação sob orçamento, controle de versão, convites, reserva de agenda e entregas idempotentes.

## Mapeamento do enunciado

| Requisito | Implementação e evidência |
|---|---|
| Cópia profunda em cada subclasse | `ProjetoDocumentario.clonar`, `ProjetoAnimacao.clonar`, `ProjetoPublicitario.clonar`; testes alteram requisitos, restrições, equipe, avaliações e históricos do clone |
| Três fábricas de projeto, validador, recomendador e notificador | `FabricaDocumentario`, `FabricaAnimacao`, `FabricaPublicitario`, implementando `FabricaProjeto` |
| Factory Method | `criarFabrica()` abstrato no projeto especializado, implementado nas subclasses e utilizado em `demo:familias` |
| Fábrica no construtor do orquestrador | `new OrquestradorPadrao(fabrica)`, sem importação ou comparação dos nomes das famílias |
| Seleção no sistema | `RegistroFabricas.obter(projeto.tipo)`, na criação, substituição, reavaliação, confirmação e relatório |
| Testes de integração | `tests/families.test.ts` e ampliação de `tests/postgres.test.ts` |
| Extensão sem alterar orquestrador | Teste registra `FabricaVR`: rejeita duração acima de 30 minutos, prioriza competência VR e entrega notificação própria pela API, sem alterar o orquestrador |
| Preservar funcionalidades | Todos os testes originais continuam presentes |
| Windows e Ubuntu | Scripts npm portáveis, teste local e em container Ubuntu, workflow multiplataforma |

## Cooperação entre os padrões

1. O sistema recebe os dados e consulta o registro de fábricas.
2. A fábrica clona seu protótipo e aplica os ajustes, sem compartilhar objetos mutáveis.
3. O Template Method valida, normaliza, recomenda e compõe a equipe.
4. A Strategy de família utiliza o algoritmo escolhido na ATVI e acrescenta suas preferências.
5. A recomendação e seu evento são gravados na mesma transação.
6. O despachante publica o evento; `NotificadorPorProjeto` obtém o notificador adequado na fábrica e registra a mensagem.
7. Confirmação e relatórios usam Visitors da mesma família. A confirmação no PostgreSQL repete a validação sob proteção transacional.

Factory Method decide **qual fábrica a subclasse cria**. Abstract Factory fornece **uma família compatível de produtos**. Prototype cria **uma cópia independente de uma configuração complexa**. Nenhum deles substitui os padrões comportamentais anteriores.

## Clonagem e identidade

`clonar()` copia todo o estado e preserva IDs, como uma fotografia independente. Os objetos `Profissional` são reconstruídos para manter métodos: `structuredClone` sozinho não preserva protótipos de classes. Seus dados aninhados são copiados profundamente.

O registro faz cópia defensiva tanto ao registrar quanto ao devolver modelos. `criar(nome, ajustes)` significa novo projeto: gera outro ID por padrão, cria equipe vazia e remove profissionais da fotografia, evitando reutilizar aceites. Também aceita ID explícito. `clonar(nome)` preserva o estado completo.

Na v2.1, `GET /projetos/modelos` apresenta os modelos e `POST /projetos/modelos/:modelo` os utiliza no fluxo real. O serviço exige produtor, datas, orçamento e localização reais; os demais dados podem vir do protótipo. Ajustes parciais de especificações preservam os campos restantes. Testes verificam novos IDs, independência entre duas requisições e imutabilidade do modelo armazenado.

Os validadores agora exigem edição no documentário, animação/efeitos visuais na animação e redação/direção de arte na publicidade. São mínimos demonstrativos documentados. Para não rejeitar substituições legítimas, o orquestrador valida os requisitos completos e só depois limita a composição aos `papeisAlvo`; não há desativação da validação por tipo.

## Decisões de compatibilidade

- As assinaturas preservam candidatos com custo/nota da ATVI. Converter rankings em listas sem essas informações quebraria a seleção sob orçamento.
- Os atributos específicos ficam em `dados.especificacoes`, e os papéis em `dados.requisitos`, compatíveis com HTTP e persistência existentes.
- `tipo` é a família; `captacao` é a técnica. Publicidade pode ser animada. Ausência de `tipo` escolhe `padrao`, sem mudar cadastros antigos.
- O registro resolve solicitações externas. Para projetos já instanciados, `criarFabrica()` resolve a família por polimorfismo.
- Notificações específicas são produzidas para recomendação gerada e equipe confirmada, depois da transação. Os demais eventos preservam os observadores genéricos. O orquestrador não envia mensagens durante o cálculo.
- O enunciado não fixa fórmulas de pontuação nem todos os limites. Foram adotadas regras demonstrativas explícitas no README e verificadas pelos testes.
- A migração é incremental. Seu rollback remove as novas colunas e seus metadados, preservando as tabelas e projetos anteriores.

## Acrescentar uma família

Implemente `FabricaProjeto` com os produtos específicos e registre a instância em `src/main.ts`. Compartilhe o mesmo registro entre serviço/API, repositório e observador. Não altere `OrquestradorEquipe`. Se houver campos ou papéis inéditos, estenda os contratos de entrada correspondentes; isso não modifica o algoritmo do orquestrador.

## Roteiro de apresentação

1. Execute `npm run demo:familias`; compare relatórios e notificações.
2. Mostre `clonar()` e o teste que modifica o clone sem modificar o original.
3. Compare a interface `FabricaProjeto` com seus três conjuntos de produtos.
4. Mostre `criarFabrica()` nas subclasses e explique Factory Method versus Abstract Factory.
5. Mostre que o orquestrador conhece apenas a interface.
6. Execute `npm run typecheck` e `npm run coverage` com PostgreSQL de teste configurado.
7. Mostre o teste da quarta fábrica e a persistência das três famílias.
8. Com a API iniciada e o seed atualizado, execute `npm run demo:api-familias` para mostrar os três modelos chegando à confirmação e à notificação. Repita o comando para demonstrar retomada.

## Materiais de referência

- Enunciado fornecido: `atv2.pdf`, páginas 3 a 5.
- Diagrama fornecido: `diagrama-2.png`.
- Repositório original: https://github.com/felipesgb/AV1-TPII.
