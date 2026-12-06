# Validação da AV3

Verificação da revisão em 01/11/2026. Base: AV2-TPII, commit `e274419a35a9f4d3544a223f8a06c2b228c9048f`. Versão desta entrega: 3.1.0.

| Verificação | Resultado |
|---|---|
| TypeScript estrito | Aprovado |
| Windows, Node.js 24.19.0, PostgreSQL 18.4 | 78 testes aprovados, 0 falhas, 0 ignorados |
| Ubuntu 24.04.5 LTS em container, Node.js 24.21.0, PostgreSQL 18 | 78 testes aprovados, 0 falhas, 0 ignorados |
| Instalação limpa no Windows com LinkedIn simulado | npm ci, migrações, seed, npm start, health e demonstrações aprovados |
| HTTP real | Famílias da AV2 e AV3 executadas duas vezes, com retomada |
| Atualização de banco AV2 para AV3 | Projeto, requisitos e equipe anteriores preservados |
| Dependências | A consulta de 01/11 reportou três alertas moderados na cadeia glob/minimatch/TypeORM; a sugestão automática exige mudança incompatível de TypeORM e não foi aplicada nesta revisão |
| UML | PlantUML gerou SVG e PNG sem erro de sintaxe |

## Cobertura

Medida com banco novo em ambos os sistemas:

| Métrica | Resultado |
|---|---:|
| Linhas e instruções | 96,26% |
| Funções | 97,10% |
| Ramificações | 96,23% |

Em banco já migrado, as migrações iniciais não são executadas novamente e a cobertura pode ser menor. Inicialização e CLI participam do denominador mesmo quando não são exercitadas pela suíte. Cobertura não garante ausência de defeitos; os testes verificam cenários concretos.

## Cenários novos

Na revisão 3.1, foram acrescentadas as seguintes verificações:

- Disponibilidade em subpacotes exige profissionais distintos, ignora duplicações do mesmo ID e reatribui um candidato versátil quando há uma combinação completa.
- Fonte externa fornece candidatos sem importação manual, sincroniza os perfis no PostgreSQL e permite confirmação real com referências e bloqueios de agenda.
- Troca da fonte invalida o catálogo anterior; uma resposta atrasada da fonte substituída não é aceita.
- Remoção ou falha da fonte impede confirmação e preserva a versão e os convites; fallback é provisório e específico da mesma origem.
- Relatório por serviço apresenta caminho, custo, prazo, profissional e disponibilidade; trocar a fonte não apaga os perfis das equipes anteriores.
- Pagamentos repetidos, sequenciais ou simultâneos, criam uma única transação; chave com destinatário diferente retorna conflito.
- Falha na consulta de status permite recuperação sem refazer o pagamento; troca do gateway conserva a origem da transação.
- Falha ambígua de criação não é reenviada automaticamente; repetir uma operação estornada conserva o cancelamento.
- Contadores do cache são separados por produtor e expostos por uma rota que exige identificação.
- Instalação limpa com `FONTE_PROFISSIONAIS=linkedin`, execução da AV3 duas vezes e confirmação das três famílias anteriores.

Continuam cobertos os cenários da entrega original:

- Troca de S3/Stripe para Google Cloud/PagSeguro por injeção, mantendo o mesmo sistema e as mesmas operações de negócio.
- Upload e download binário sem perda de conteúdo; isolamento por projeto e produtor.
- Pagamento de membro confirmado, consulta, estorno e repetição do cancelamento.
- Consulta de pagamento pelo adaptador original mesmo após trocar a configuração.
- Conversão dos perfis LinkedIn, filtro por papel, avaliação e importação persistida no catálogo.
- Custos e prazos recursivos, pacote aninhado em dez níveis, validação de limites, papéis repetidos e prevenção de ciclos.
- Atributo de serviço do projeto e clonagem independente da árvore.
- Cache com expiração, mudanças no catálogo, isolamento por produtor, reutilização entre projetos equivalentes e cópias defensivas.
- Comparação de latência com carga controlada e verificação de que o acerto evita executar novamente a estratégia.
- Duas ordens de decoradores, auditoria de sucesso e falha, gzip sem perda do ranking e redução de bytes.
- HTTP com gzip negociado, incluindo recusa explícita `gzip;q=0`, rotas de arquivos, fontes e configuração dinâmica da política.
- Persistência JSONB da árvore e da política, reabertura da conexão, reconstrução dos objetos e reavaliação com nova política.
- Demonstração HTTP real: equipe confirmada, arquivo recuperado, pagamento simulado e estornado, auditoria e gzip.
- Preservação dos cenários anteriores de fábricas, protótipos, famílias, convites, concorrência, reservas e eventos.

## Evidências

- [Suíte no Windows](evidencias/av3-v31-windows-testes.txt)
- [HTTP real no Windows](evidencias/av3-v31-windows-api.txt)
- [Instalação limpa com LinkedIn](evidencias/av3-v31-instalacao-limpa.txt)
- [Suíte e HTTP no Ubuntu](evidencias/av3-v31-ubuntu.txt)

Os arquivos sem prefixo `av3-v31-` na pasta de evidências permanecem como histórico das entregas anteriores. O workflow do GitHub está configurado para Windows, Ubuntu e PostgreSQL; nesta entrega foi executada a verificação local descrita acima. Não foi executada uma instalação física separada do Windows 10. Os provedores externos são simulações, conforme o enunciado; não foi testado acesso a contas reais.
