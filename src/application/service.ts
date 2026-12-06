import { runtime } from '../observability/config.ts';
import { metrics } from '../observability/telemetry.ts';
import { normalizarServicos } from '../domain/services.ts';
import { PoliticaDecoradores } from '../domain/decorators.ts';
import type { Adaptadores } from './adapters.ts';
import { FonteProfissionaisSincronizada } from './professional-source.ts';
import { CatalogoResiliente } from './ports.ts';
import { resumirServicos } from '../domain/service-report.ts';
import type { LinhaServico } from '../domain/service-report.ts';
import { randomUUID } from 'node:crypto';
import {
  ErroDominio,
  evento,
  Profissional,
  validarProfissional,
} from '../domain/model.ts';
import type {
  DadosProjeto,
  DadosProfissional,
  Papel,
  Recomendacao,
  MembroEquipe,
  EventoRecomendacao,
} from '../domain/model.ts';
import { RegistroFabricas, criarModelosPadrao } from '../domain/factories.ts';
import { OrquestradorPadrao } from '../domain/orchestrator.ts';
import {
  CalculadorCompatibilidade,
} from '../domain/visitors.ts';
import type { RegistroPrototipos } from '../domain/projects.ts';
import type { Catalogo, Repositorio } from './ports.ts';

export class SistemaRecomendacao {
  private integracoes?: Adaptadores;
  private politica = new PoliticaDecoradores();
  private pagamentos = new Map<string, { projetoId: string; adaptador: Adaptadores['pagamento'] }>();
  private operacoesPagamento = new Map<string, { assinatura: string; pagamentoId: Promise<string> }>();
  private fonteAtual?: FonteProfissionaisSincronizada;
  private geracaoFonte = 0;
  configurarAdaptadores(adaptadores: Adaptadores): void {
    if (this.integracoes?.profissional !== adaptadores.profissional) {
      const geracao = ++this.geracaoFonte;
      this.fonteAtual = new FonteProfissionaisSincronizada(adaptadores.profissional, this.repo, () => geracao === this.geracaoFonte);
      this.catalogo = new CatalogoResiliente(this.fonteAtual, Date.now, 1500);
    }
    this.integracoes = adaptadores;
  }
  private adaptadores(): Adaptadores {
    if (!this.integracoes) throw new ErroDominio('Configure os adaptadores antes de usar integrações.', 503);
    return this.integracoes;
  }
  auditoriaDecoradores(produtorId: string) { return this.politica.consultar(produtorId); }
  metricasCache(produtorId: string) { return this.politica.metricas(produtorId); }
  async salvarArquivo(id: string, atorId: string, conteudo: Buffer): Promise<string> {
    await this.obter(id, atorId);
    return this.adaptadores().armazenamento.salvarArquivo(conteudo, { projetoId: id });
  }
  async listarArquivos(id: string, atorId: string) {
    await this.obter(id, atorId); return this.adaptadores().armazenamento.listarArquivos(`${id}/`);
  }
  async recuperarArquivo(id: string, atorId: string, arquivoId: string) {
    await this.obter(id, atorId);
    if (!arquivoId.startsWith(`${id}/`)) throw new ErroDominio('Arquivo pertence a outro projeto.', 403);
    return this.adaptadores().armazenamento.recuperarArquivo(arquivoId);
  }
  async pagar(id: string, atorId: string, profissionalId: string, chaveOperacao?: string) {
    const estado = await this.obter(id, atorId);
    const membro = estado.equipe.membros.find(m => m.profissionalId === profissionalId);
    if (estado.equipe.status !== 'CONFIRMADA' || !membro) throw new ErroDominio('Pagamento exige membro de equipe confirmada.');
    if (chaveOperacao !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(chaveOperacao))
      throw new ErroDominio('Chave da operação inválida.', 400);
    const chave = JSON.stringify([id, chaveOperacao ?? profissionalId]);
    const assinatura = JSON.stringify([profissionalId, membro.custo]);
    let operacao = this.operacoesPagamento.get(chave);
    if (operacao && operacao.assinatura !== assinatura)
      throw new ErroDominio('Chave da operação já utilizada para outro pagamento.', 409);
    if (!operacao) {
      const adaptador = this.adaptadores().pagamento;
      // Registra a promessa antes de chamar o gateway: chamadas concorrentes
      // aguardam a mesma transação. Falhas ambíguas não provocam nova cobrança.
      const pagamentoId = Promise.resolve().then(async () => {
        const pago = await adaptador.efetuarPagamento(membro.custo, atorId, profissionalId);
        this.pagamentos.set(pago, { projetoId: id, adaptador });
        return pago;
      });
      operacao = { assinatura, pagamentoId };
      this.operacoesPagamento.set(chave, operacao);
    }
    const pagamentoId = await operacao.pagamentoId;
    return this.consultarPagamento(id, atorId, pagamentoId);
  }
  async consultarPagamento(id: string, atorId: string, pagamentoId: string, cancelar = false) {
    await this.obter(id, atorId);
    const pagamento = this.pagamentos.get(pagamentoId);
    if (!pagamento || pagamento.projetoId !== id) throw new ErroDominio('Pagamento não encontrado neste projeto.', 404);
    if (cancelar) await pagamento.adaptador.cancelarPagamento(pagamentoId);
    return { pagamentoId, status: await pagamento.adaptador.verificarPagamento(pagamentoId) };
  }
  async listarFonte(papel?: string) { return this.adaptadores().profissional.listarProfissionais({ papel }); }
  async importarProfissional(id: string, atorId: string) {
    return this.cadastrar(await this.adaptadores().profissional.detalharProfissional(id), atorId);
  }
  private repo: Repositorio;
  private catalogo: Catalogo;
  private fabricas: RegistroFabricas;
  private modelos: RegistroPrototipos;
  constructor(repo: Repositorio, catalogo: Catalogo, fabricas = new RegistroFabricas(), modelos = criarModelosPadrao()) {
    this.modelos = modelos;
    this.fabricas = fabricas;
    this.repo = repo;
    this.catalogo = catalogo;
  }
  listarModelos() { return this.modelos.listar(); }
  async criarDoModelo(nome: string, ajustes: Partial<DadosProjeto> & Pick<DadosProjeto, 'produtorId' | 'inicio' | 'prazo' | 'orcamento' | 'localizacao'>): Promise<Recomendacao> {
    const projeto = this.modelos.criar(nome, ajustes);
    return this.criar(projeto.dados);
  }
  async cadastrar(p: DadosProfissional, atorId: string): Promise<DadosProfissional> {
    validarProfissional(p);
    await this.repo.salvarProfissional(
      p,
      evento('PROFISSIONAL_CADASTRADO', { atorId, destinatarios: [p.id], profissionalId: p.id }),
    );
    this.catalogo.invalidar?.();
    return p;
  }
  private async montar(
    projeto: DadosProjeto,
    anterior?: Recomendacao,
    fixos: MembroEquipe[] = [],
    papelAfetado?: Papel,
  ): Promise<Recomendacao> {
    if (runtime.enabled && runtime.config.strategy === 'orcamento') projeto = { ...projeto, estrategia: 'orcamento' };
    projeto = normalizarServicos(projeto);
    const fabrica = this.fabricas.obter(projeto.tipo);
    projeto = fabrica.criarProjeto(projeto).dados;
    fabrica.criarValidador().validarDados(projeto);
    const { profissionais, degradado } = await this.catalogo.listar();
    const equipe = new OrquestradorPadrao(fabrica, base => this.politica.aplicar(base, projeto.decoradores ?? [])).orquestrar(
      projeto,
      profissionais,
      undefined,
      fixos,
      anterior?.excluidos,
      papelAfetado ? [papelAfetado] : undefined,
    );
    if (runtime.enabled && equipe.membros.length) metrics.score.observe({ algorithm: projeto.estrategia }, equipe.membros.reduce((sum,m)=>sum+m.nota,0)/equipe.membros.length);
    equipe.status = equipe.membros.length === projeto.requisitos.length ? 'SUGERIDA' : 'PARCIAL';
    const versao = (anterior?.versao ?? 0) + 1;
    const convites = (anterior?.convites ?? []).map((c) => ({
      ...c,
      status:
        fixos.some((m) => m.papel === c.papel && m.profissionalId === c.profissionalId) ||
        c.status === 'RECUSADO'
          ? c.status
          : ('CANCELADO' as const),
    }));
    for (const m of equipe.membros.filter((m) => !fixos.includes(m)))
      convites.push({
        id: randomUUID(),
        projetoId: projeto.id,
        papel: m.papel,
        profissionalId: m.profissionalId,
        versao,
        status: 'PENDENTE',
      });
    return {
      projeto,
      equipe,
      convites,
      versao,
      excluidos: anterior?.excluidos ?? {},
      avisos: [
        ...(degradado
          ? [
              'Catálogo indisponível. Resultado provisório; confirme novamente antes de fechar a equipe.',
            ]
          : []),
        ...(equipe.status === 'PARCIAL'
          ? ['Não foi possível preencher todos os papéis com as restrições informadas.']
          : []),
      ],
    };
  }
  private gerada(estado: Recomendacao, atorId: string, papel?: Papel): EventoRecomendacao {
    return evento('RECOMENDACAO_GERADA', {
      projetoId: estado.projeto.id,
      atorId,
      destinatarios: [
        estado.projeto.produtorId,
        ...estado.equipe.membros
          .filter((m) => !papel || m.papel === papel)
          .map((m) => m.profissionalId),
      ],
      versao: estado.versao,
      tipoProjeto: estado.projeto.tipo ?? 'padrao',
    });
  }
  async criar(p: DadosProjeto): Promise<Recomendacao> {
    return this.repo.alterar(p.id, async (atual) => {
      if (atual) throw new ErroDominio('Projeto já cadastrado.', 409);
      const estado = await this.montar(p);
      return { estado, eventos: [this.gerada(estado, p.produtorId)] };
    });
  }
  async obter(id: string, atorId: string): Promise<Recomendacao> {
    const atual = await this.repo.obter(id);
    if (!atual) throw new ErroDominio('Projeto não encontrado.', 404);
    if (atual.projeto.produtorId !== atorId)
      throw new ErroDominio('Projeto pertence a outro produtor.', 403);
    return atual;
  }
  private conferir(atual: Recomendacao | null, versao: number, produtorId?: string): Recomendacao {
    if (!atual) throw new ErroDominio('Projeto não encontrado.', 404);
    if (produtorId && atual.projeto.produtorId !== produtorId)
      throw new ErroDominio('Projeto pertence a outro produtor.', 403);
    if (atual.versao !== versao)
      throw new ErroDominio('A equipe mudou. Recarregue antes de tentar novamente.', 409);
    if (atual.equipe.status === 'CONFIRMADA') throw new ErroDominio('Equipe já confirmada.', 409);
    return atual;
  }
  async reavaliar(
    id: string,
    atorId: string,
    versao: number,
    mudancas: Partial<
      Pick<DadosProjeto, 'orcamento' | 'inicio' | 'prazo' | 'estrategia' | 'parametros' | 'decoradores'>
    >,
  ): Promise<Recomendacao> {
    return this.repo.alterar(id, async (atual) => {
      const antes = this.conferir(atual, versao, atorId);
      const estado = await this.montar({ ...antes.projeto, ...mudancas }, antes);
      return {
        estado,
        eventos: [
          evento('EQUIPE_REAVALIADA', {
            projetoId: id,
            atorId,
            destinatarios: antes.equipe.membros.map((m) => m.profissionalId),
          }),
          this.gerada(estado, atorId),
        ],
      };
    });
  }
  async decidir(
    id: string,
    atorId: string,
    versao: number,
    papel: Papel,
    acao: 'aceitar' | 'rejeitar' | 'substituir',
    profissionalId?: string,
  ): Promise<Recomendacao> {
    return this.repo.alterar(id, async (atual) => {
      const estado = this.conferir(atual, versao, atorId);
      const membro = estado.equipe.membros.find((m) => m.papel === papel);
      if (!membro) throw new ErroDominio('Papel sem membro para esta operação.', 404);
      if (acao === 'aceitar') {
        membro.aceitoProdutor = true;
        estado.versao++;
        return {
          estado,
          eventos: [
            evento('MEMBRO_ACEITO_PRODUTOR', {
              projetoId: id,
              atorId,
              destinatarios: [membro.profissionalId],
            }),
            ...(await this.confirmar(estado, atorId)),
          ],
        };
      }
      estado.excluidos[papel] = [
        ...new Set([...(estado.excluidos[papel] ?? []), membro.profissionalId]),
      ];
      const fixos = estado.equipe.membros.filter((m) => m.papel !== papel);
      if (profissionalId) {
        const catalogo = await this.catalogo.listar();
        if (catalogo.degradado)
          throw new ErroDominio('Não é possível validar a substituição agora.', 503);
        const candidato = catalogo.profissionais.find((f) => f.id === profissionalId);
        const isolado = new OrquestradorPadrao(this.fabricas.obter(estado.projeto.tipo)).orquestrar(
          estado.projeto,
          candidato ? [candidato] : [],
          undefined,
          fixos,
          estado.excluidos,
          [papel],
        );
        const substituto = isolado.membros.find((m) => m.papel === papel);
        if (!substituto || fixos.some((m) => m.profissionalId === profissionalId))
          throw new ErroDominio('Substituto não atende às restrições.');
        substituto.aceitoProdutor = true;
        fixos.push(substituto);
        estado.convites.push({
          id: randomUUID(),
          projetoId: id,
          profissionalId,
          papel,
          versao: estado.versao + 1,
          status: 'PENDENTE',
        });
      }
      const novo = await this.montar(estado.projeto, estado, fixos, papel);
      return {
        estado: novo,
        eventos: [
          evento('MEMBRO_REMOVIDO', {
            projetoId: id,
            atorId,
            destinatarios: [membro.profissionalId],
            papel,
          }),
          this.gerada(novo, atorId, papel),
        ],
      };
    });
  }
  async responder(
    id: string,
    conviteId: string,
    atorId: string,
    versao: number,
    aceitar: boolean,
  ): Promise<Recomendacao> {
    return this.repo.alterar(id, async (atual) => {
      const estado = this.conferir(atual, versao);
      const convite = estado.convites.find((c) => c.id === conviteId);
      if (!convite) throw new ErroDominio('Convite não encontrado.', 404);
      if (convite.profissionalId !== atorId)
        throw new ErroDominio('Convite pertence a outro profissional.', 403);
      if (convite.status !== 'PENDENTE')
        throw new ErroDominio('Convite já respondido ou cancelado.', 409);
      const membro = estado.equipe.membros.find(
        (m) => m.papel === convite.papel && m.profissionalId === atorId,
      );
      if (!membro) throw new ErroDominio('Convite desatualizado.', 409);
      convite.status = aceitar ? 'ACEITO' : 'RECUSADO';
      const eventos = [
        evento(aceitar ? 'CONVITE_ACEITO' : 'CONVITE_RECUSADO', {
          projetoId: id,
          atorId,
          destinatarios: [estado.projeto.produtorId],
          conviteId,
        }),
      ];
      if (aceitar) {
        membro.aceitoProfissional = true;
        estado.versao++;
        return { estado, eventos: [...eventos, ...(await this.confirmar(estado, atorId))] };
      }
      estado.excluidos[convite.papel] = [...(estado.excluidos[convite.papel] ?? []), atorId];
      const novo = await this.montar(
        estado.projeto,
        estado,
        estado.equipe.membros.filter((m) => m.papel !== convite.papel),
        convite.papel,
      );
      return { estado: novo, eventos: [...eventos, this.gerada(novo, atorId, convite.papel)] };
    });
  }
  private async confirmar(estado: Recomendacao, atorId: string): Promise<EventoRecomendacao[]> {
    if (
      estado.equipe.membros.length !== estado.projeto.requisitos.length ||
      !estado.equipe.membros.every((m) => m.aceitoProdutor && m.aceitoProfissional)
    )
      return [];
    // Confirmação exige leitura atual, nunca o fallback do catálogo.
    let profissionais: DadosProfissional[];
    try {
      profissionais = this.fonteAtual ? await this.fonteAtual.profissionais() : await this.repo.profissionais();
      if (this.fonteAtual && estado.equipe.membros.some(m => !profissionais.some(f => f.id === m.profissionalId)))
        throw new ErroDominio('Profissional ausente na fonte selecionada.');
    } catch (erro) {
      if (erro instanceof ErroDominio) throw erro;
      throw new ErroDominio('Catálogo indisponível para confirmar equipe.', 503);
    }
    const fabrica = this.fabricas.obter(estado.projeto.tipo);
    const arvore = fabrica.criarProjeto(
      estado.projeto,
      estado.equipe,
      profissionais
        .filter((p) => estado.equipe.membros.some((m) => m.profissionalId === p.id))
        .map((p) => new Profissional(p)),
    );
    const erros = arvore.aceitar(fabrica.criarValidador());
    if (erros.length) throw new ErroDominio(erros.join(' '));
    estado.equipe.status = 'CONFIRMADA';
    estado.equipe.dataFormacao = new Date().toISOString();
    estado.avisos = [];
    return [
      evento('EQUIPE_CONFIRMADA', {
        projetoId: estado.projeto.id,
        atorId,
        destinatarios: [
          estado.projeto.produtorId,
          ...estado.equipe.membros.map((m) => m.profissionalId),
        ],
        equipe: estado.equipe,
        destinosFuturos: ['gerenciamento-projetos', 'financeiro'],
        tipoProjeto: estado.projeto.tipo ?? 'padrao',
      }),
    ];
  }
  async relatorio(
    id: string,
    atorId: string,
  ): Promise<{ texto: string; compatibilidade: number; inconsistencias: string[]; servicos: LinhaServico[] }> {
    const estado = await this.obter(id, atorId);
    const profissionais = await this.repo.profissionais();
    const fabrica = this.fabricas.obter(estado.projeto.tipo);
    const arvore = fabrica.criarProjeto(
      estado.projeto,
      estado.equipe,
      profissionais
        .filter((p) => estado.equipe.membros.some((m) => m.profissionalId === p.id))
        .map((p) => new Profissional(p)),
    );
    return {
      texto: arvore.aceitar(fabrica.criarRelatorio()),
      compatibilidade: arvore.aceitar(new CalculadorCompatibilidade()),
      inconsistencias: arvore.aceitar(fabrica.criarValidador()),
      servicos: resumirServicos(arvore),
    };
  }
}
