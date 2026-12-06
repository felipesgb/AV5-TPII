import type { Projeto } from './model.ts';
import type { ServicoProjeto } from './services.ts';

export interface LinhaServico {
  caminho: string[];
  nome: string;
  papel: string;
  custoPrevisto: number;
  prazoDias: number;
  profissionalId: string | null;
  profissional: string | null;
  disponivel: boolean | null;
}

export function resumirServicos(projeto: Projeto): LinhaServico[] {
  const percorrer = (s: ServicoProjeto, caminho: string[]): LinhaServico[] => {
    const dados = s.serializar();
    const atual = [...caminho, dados.nome];
    if (dados.tipo === 'pacote') return s.listarSubservicos().flatMap(f => percorrer(f, atual));
    const membro = projeto.equipe.membros.find(m => m.papel === dados.requisito.papel);
    const f = projeto.profissionais.find(p => p.dados.id === membro?.profissionalId)?.dados;
    return [{ caminho: atual, nome: dados.nome, papel: dados.requisito.papel,
      custoPrevisto: s.calcularCusto(), prazoDias: s.obterPrazo(),
      profissionalId: membro?.profissionalId ?? null, profissional: f?.nome ?? null,
      disponivel: f ? f.ativo && f.papeis.includes(dados.requisito.papel) &&
        f.disponivelDe <= projeto.dados.inicio && f.disponivelAte >= projeto.dados.prazo &&
        (f.remoto || f.localizacao.trim().toLocaleLowerCase('pt-BR') === projeto.dados.localizacao.trim().toLocaleLowerCase('pt-BR')) : null,
    }];
  };
  return percorrer(projeto.servicoPrincipal, []);
}

export function formatarServicos(projeto: Projeto): string[] {
  return resumirServicos(projeto).map(s =>
    `Serviço ${s.caminho.join(' > ')} (${s.papel}): previsto R$ ${(s.custoPrevisto / 100).toFixed(2)}; ` +
    `prazo ${s.prazoDias} dias; profissional ${s.profissional ?? '(em aberto)'}; ` +
    `disponível ${s.disponivel === null ? 'não verificado' : s.disponivel ? 'sim' : 'não'}`);
}
