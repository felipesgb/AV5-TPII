import { randomUUID } from 'node:crypto';
import { ErroDominio, Projeto, Profissional } from './model.ts';
import type { DadosProjeto, Equipe } from './model.ts';
import { FabricaAnimacao, FabricaDocumentario, FabricaPublicitario } from './factories.ts';
import type { FabricaProjeto } from './factories.ts';

export abstract class ProjetoEspecializado extends Projeto {
  // Factory Method: a subclasse decide qual família de componentes fabricar.
  abstract criarFabrica(): FabricaProjeto;
  protected copiarPara<T extends Projeto>(destino: T): T {
    destino.dados = this.copiarDados();
    destino.equipe = structuredClone(this.equipe);
    destino.profissionais = this.profissionais.map((p) => new Profissional(structuredClone(p.dados)));
    return destino;
  }
}
export class ProjetoDocumentario extends ProjetoEspecializado {
  override clonar(): ProjetoDocumentario {
    return this.copiarPara(new ProjetoDocumentario(this.dados, this.equipe, []));
  }
  criarFabrica(): FabricaProjeto { return new FabricaDocumentario(this); }
}
export class ProjetoAnimacao extends ProjetoEspecializado {
  override clonar(): ProjetoAnimacao {
    return this.copiarPara(new ProjetoAnimacao(this.dados, this.equipe, []));
  }
  criarFabrica(): FabricaProjeto { return new FabricaAnimacao(this); }
}
export class ProjetoPublicitario extends ProjetoEspecializado {
  override clonar(): ProjetoPublicitario {
    return this.copiarPara(new ProjetoPublicitario(this.dados, this.equipe, []));
  }
  criarFabrica(): FabricaProjeto { return new FabricaPublicitario(this); }
}

export const equipeVazia = (): Equipe => ({
  id: randomUUID(), status: 'PARCIAL', dataFormacao: null, membros: [],
});

// O registro protege o modelo tanto de alterações do autor quanto do consumidor.
export class RegistroPrototipos {
  private modelos = new Map<string, Projeto>();
  listar(): { nome: string; tipo: string; requisitos: DadosProjeto['requisitos']; especificacoes: DadosProjeto['especificacoes'] }[] {
    return [...this.modelos].map(([nome, projeto]) => ({ nome,
      tipo: projeto.dados.tipo ?? 'padrao',
      requisitos: structuredClone(projeto.dados.requisitos),
      especificacoes: structuredClone(projeto.dados.especificacoes),
    }));
  }
  registrar(nome: string, projeto: Projeto): void {
    if (!nome.trim()) throw new ErroDominio('Nome do protótipo obrigatório.');
    this.modelos.set(nome, projeto.clonar());
  }
  clonar(nome: string): Projeto {
    const modelo = this.modelos.get(nome);
    if (!modelo) throw new ErroDominio(`Protótipo não encontrado: ${nome}.`, 404);
    return modelo.clonar();
  }
  criar(nome: string, ajustes: Partial<DadosProjeto> = {}): Projeto {
    const copia = this.clonar(nome);
    if (ajustes.tipo !== undefined && ajustes.tipo !== copia.dados.tipo)
      throw new ErroDominio('Um protótipo não pode mudar de família.');
    const dados = structuredClone(ajustes);
    copia.dados = { ...copia.dados, ...dados, id: dados.id ?? randomUUID(),
      especificacoes: { ...copia.dados.especificacoes, ...dados.especificacoes },
      restricoes: { ...copia.dados.restricoes, ...dados.restricoes },
      parametros: { ...copia.dados.parametros, ...dados.parametros },
    };
    // Clonar preserva o estado; criar um NOVO projeto reinicia a equipe e a identidade.
    copia.equipe = equipeVazia();
    copia.profissionais = [];
    return copia;
  }
}
