import type { DadosProfissional, DadosProjeto } from '../domain/model.ts';
export const produtorDemo = '00000000-0000-4000-8000-000000000002';
export const profissionaisDemo: DadosProfissional[] = [
  {
    id: '00000000-0000-4000-8000-000000000003',
    nome: 'Ana Costa',
    email: 'ana@example.com',
    papeis: ['DIRETOR'],
    competencias: { direcao: 10, edicao: 0 },
    precoMinimo: 80000,
    precoMedio: 100000,
    precoMaximo: 120000,
    disponivelDe: '2027-01-01',
    disponivelAte: '2028-12-31',
    localizacao: 'São Paulo',
    remoto: false,
    ativo: true,
    avaliacoes: [],
    historico: [
      { projetoId: '20000000-0000-4000-8000-000000000001', genero: 'drama', papel: 'DIRETOR' },
    ],
  },
  {
    id: '00000000-0000-4000-8000-000000000004',
    nome: 'Bruno Lima',
    email: 'bruno@example.com',
    papeis: ['DIRETOR'],
    competencias: { direcao: 8, edicao: 6 },
    precoMinimo: 20000,
    precoMedio: 30000,
    precoMaximo: 50000,
    disponivelDe: '2027-01-01',
    disponivelAte: '2028-12-31',
    localizacao: 'São Paulo',
    remoto: false,
    ativo: true,
    avaliacoes: [
      {
        produtorId: produtorDemo,
        genero: 'drama',
        nota: 5,
        comentario: 'Cumpriu o cronograma.',
        data: '2026-08-01',
      },
    ],
    historico: [],
  },
  {
    id: '00000000-0000-4000-8000-000000000005',
    nome: 'Carla Reis',
    email: 'carla@example.com',
    papeis: ['EDITOR'],
    competencias: { edicao: 10 },
    precoMinimo: 50000,
    precoMedio: 60000,
    precoMaximo: 90000,
    disponivelDe: '2027-01-01',
    disponivelAte: '2028-12-31',
    localizacao: 'Curitiba',
    remoto: true,
    ativo: true,
    avaliacoes: [],
    historico: [],
  },
];
export const projetoDemo: DadosProjeto = {
  id: '10000000-0000-4000-8000-000000000001',
  produtorId: produtorDemo,
  genero: 'drama',
  duracao: 20,
  orcamento: 200000,
  inicio: '2027-03-01',
  prazo: '2027-04-01',
  captacao: 'ficcao',
  localizacao: 'São Paulo',
  estrategia: 'cosseno',
  parametros: { tecnico: 1, historico: 3 },
  requisitos: [
    { papel: 'DIRETOR', peso: 2, competencias: { direcao: 10 } },
    { papel: 'EDITOR', peso: 1, competencias: { edicao: 10 } },
  ],
};

// Catálogo adicional da ATVII; os três registros e cenários da ATVI permanecem intactos.
const perfisFamilias: Pick<DadosProfissional, 'nome' | 'papeis' | 'competencias'>[] = [
  { nome: 'Dora Montagem', papeis: ['EDITOR'], competencias: { edicao: 10, pesquisa: 10, entrevista: 10 } },
  { nome: 'Eva Animação', papeis: ['ANIMADOR', 'EFEITOS_VISUAIS'], competencias: { animacao_3d: 10, animacao_2d: 10, modelagem_3d: 10, blender: 10 } },
  { nome: 'Fábio Modelagem', papeis: ['MODELADOR_3D'], competencias: { modelagem_3d: 10, blender: 10 } },
  { nome: 'Gabi Arte', papeis: ['DIRETOR_ARTE'], competencias: { publicidade: 10, storytelling: 10 } },
  { nome: 'Henrique Redação', papeis: ['REDATOR'], competencias: { publicidade: 10, storytelling: 10 } },
  { nome: 'Ivo Pesquisa', papeis: ['DIRETOR'], competencias: { direcao: 10, pesquisa: 10, entrevista: 10 } },
];
export const profissionaisFamiliasDemo: DadosProfissional[] = perfisFamilias.map<DadosProfissional>((perfil, i) => ({
  ...perfil, id: `00000000-0000-4000-8000-${String(i + 10).padStart(12, '0')}`,
  email: `familia${i + 1}@example.com`, precoMinimo: 20000, precoMedio: 30000, precoMaximo: 50000,
  disponivelDe: '2027-01-01', disponivelAte: '2028-12-31', localizacao: 'São Paulo',
  remoto: true, ativo: true, avaliacoes: [],
  historico: perfil.papeis.includes('DIRETOR') ? [{
    projetoId: '20000000-0000-4000-8000-000000000090', genero: 'documentario', papel: 'DIRETOR',
  }] : [],
}));
