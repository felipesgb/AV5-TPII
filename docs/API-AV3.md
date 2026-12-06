# Rotas da AV3

As rotas anteriores continuam disponíveis. Use `Content-Type: application/json` ao enviar JSON e `x-ator-id` com o UUID do produtor nas consultas e alterações de seu projeto. Não envie Content-Type em DELETE sem corpo.

| Método e rota | Entrada e comportamento |
|---|---|
| `POST /projetos` | Aceita `servicoPrincipal` no lugar de `requisitos` e `decoradores` opcional. |
| `POST /projetos/:id/reavaliar` | `versao` atual e ajustes de orçamento, cronograma, algoritmo, parâmetros ou decoradores. |
| `GET /projetos/:id/relatorio` | Texto e lista `servicos`: caminho, nome, papel, custo previsto em centavos, prazo em dias, profissional e disponibilidade. |
| `POST /projetos/:id/arquivos` | `{ "conteudoBase64": "cm90ZWlybw==" }`; retorna `arquivoId`. Até 100 mil caracteres base64. |
| `GET /projetos/:id/arquivos` | Lista arquivos do projeto no provedor ativo. |
| `GET /projetos/:id/arquivo?arquivoId=...` | Recupera bytes. Codifique a chave com encodeURIComponent. |
| `POST /projetos/:id/pagamentos` | `{ "profissionalId": "UUID", "chaveOperacao": "pedido-1" }`; chave opcional; exige equipe confirmada; retorna `pagamentoId` e `status`. |
| `GET /projetos/:id/pagamentos/:pagamentoId` | Consulta pagamento simulado. |
| `DELETE /projetos/:id/pagamentos/:pagamentoId` | Estorna pagamento simulado; sem corpo. |
| `GET /fontes/profissionais?papel=EDITOR` | Lista a fonte configurada; papel opcional. Exige `x-ator-id`. |
| `POST /fontes/profissionais/:id/importar` | Importa perfil para o cadastro persistido. Exige `x-ator-id`. |
| `GET /auditoria/decoradores` | Registros do produtor identificado, mantidos no processo atual. |
| `GET /metricas/cache` | Contadores `acertos`, `falhas` (consultas sem entrada válida), `ttlMs` e `limiteEntradas`, por produtor. |

A fonte de profissionais configurada alimenta diretamente a recomendação. Perfis novos ou alterados são sincronizados no banco; não é preciso chamar a rota de importação antes de recomendar. A confirmação lê a fonte novamente sem usar o catálogo provisório. Relatórios de projetos existentes consultam os perfis persistidos, mesmo após trocar de fonte.

Repetir um pagamento devolve a transação existente e consulta seu estado atual. Sem `chaveOperacao`, a operação é identificada pelo projeto e membro. Com chave explícita, ela é vinculada ao projeto, profissional e valor: reutilizá-la para outro pagamento retorna 409. Chamadas simultâneas aguardam a mesma transação. Chaves aceitam de 1 a 100 letras, números, `_` ou `-`. Para uma nova operação intencional, use outra chave. As chaves ficam em memória, assim como os gateways simulados, e não sobrevivem ao reinício da API.

Para gzip, envie `Accept-Encoding: gzip`. O servidor informa `Content-Encoding: gzip` e `Vary: Accept-Encoding` quando comprime. A ausência de Content-Encoding significa que não houve negociação, a política não inclui compressão ou não houve economia.

Cada folha possui `tipo=atomico`, `nome`, `custo`, `prazo` e `requisito`. Cada pacote possui `tipo=pacote`, `nome` e `servicos` recursivos. Custos são centavos; prazos são dias corridos em paralelo. Papéis repetidos são rejeitados. A hierarquia prevalece sobre `requisitos`, quando ambos são enviados.

Para cadastrar o exemplo pelo PowerShell, com a API iniciada:

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/projetos -ContentType 'application/json; charset=utf-8' -Body ([System.IO.File]::ReadAllText((Join-Path (Get-Location) 'exemplos/projeto-av3.json')))
```

No Ubuntu:

```sh
curl --fail -X POST http://127.0.0.1:3000/projetos -H 'Content-Type: application/json' --data-binary @exemplos/projeto-av3.json
```

O exemplo usa UUID fixo: altere-o ao criar outro projeto. A demonstração automática usa outro UUID e retoma sua própria execução.
