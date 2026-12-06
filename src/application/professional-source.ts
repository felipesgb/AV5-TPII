import { isDeepStrictEqual } from 'node:util';
import { ErroDominio, evento, validarProfissional } from '../domain/model.ts';
import type { AdaptadorProfissional } from './adapters.ts';
import type { Repositorio } from './ports.ts';
import { comPrazo } from './timeout.ts';

export class FonteProfissionaisSincronizada {
  private adaptador: AdaptadorProfissional;
  private repo: Repositorio;
  private vigente: () => boolean;
  constructor(adaptador: AdaptadorProfissional, repo: Repositorio, vigente: () => boolean) {
    this.adaptador = adaptador; this.repo = repo; this.vigente = vigente;
  }
  async profissionais() {
    const profissionais = await comPrazo(() => this.adaptador.listarProfissionais(), 800);
    if (!this.vigente()) throw new ErroDominio('A fonte de profissionais mudou. Repita a consulta.', 409);
    if (new Set(profissionais.map(f => f.id)).size !== profissionais.length)
      throw new ErroDominio('A fonte retornou profissionais duplicados.', 503);
    profissionais.forEach(validarProfissional);
    const existentes = new Map((await this.repo.profissionais()).map(f => [f.id, f]));
    for (const f of profissionais) {
      if (!this.vigente()) throw new ErroDominio('A fonte de profissionais mudou. Repita a consulta.', 409);
      if (!isDeepStrictEqual(existentes.get(f.id), f))
        await this.repo.salvarProfissional(f, evento('PROFISSIONAL_SINCRONIZADO', {
          atorId: 'fonte-profissionais', destinatarios: [f.id], profissionalId: f.id,
        }));
    }
    // Somente a fonte selecionada oferece candidatos; o banco preserva seus perfis
    // para convites, referências, relatórios e a confirmação sob bloqueio.
    return profissionais;
  }
}
